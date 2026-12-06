// ============================================
// POI 搜索统一适配层（主源腾讯 → 备源高德自动切换）
// 设计约定：任一源失败（含日配额耗尽 status 121）自动 failover；
// 双源均失败抛错由调用方静默降级（攻略坐标保留 LLM 值/置空）；
// 坐标缓存 + 负缓存（确定性无结果）+ 同 key 请求去重降低配额消耗；
// 单接口当日配额耗尽后熔断（geoCache，接口×方式粒度），跳过该接口直至次日；
// 限速下沉到 qqmap.ts/amap.ts 源函数内——缓存命中不占令牌；
// verifyGuideCoords 并发 4 + 滑动窗口限速（接口 QPS 上限 5/s，限 4 留余量）
// ============================================
import Taro from '@tarojs/taro';
import {
  placeSearch as qqmapPlaceSearch,
  suggest as qqmapSuggest,
  searchPlaces as qqmapSearchPlaces,
  qqmapNearby,
  districtSearch as qqmapDistrictSearch,
  districtChildren as qqmapDistrictChildren,
  reverseGeocode as qqmapRegeo,
  type PlaceHit,
  type SuggestHit
} from './qqmap';
import {
  amapPlaceSearch,
  amapCityMeta,
  amapSuggest,
  amapSearchPlaces,
  amapNearby,
  amapRegeo
} from './amap';
import { haversineDistance } from './geo';
import { POI_CATEGORY_MAP } from './constants';
import {
  isTencentBlocked,
  isAmapBlocked,
  handleTencentError,
  handleAmapError,
  amapSearchBudgetExceeded,
  consumeAmapSearchBudget,
  readCoord,
  writeCoord,
  readRegeo,
  writeRegeo,
  withInFlight,
  normalizeKeyword
} from './geoCache';
import type { CityGeoContext, SearchCandidate } from '../types';

// ---------- 城市地理上下文（区县接地，S5；缓存 30 天） ----------

const CITY_DISTRICTS_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * 城市名 → { adcode, center, districts[] }：
 * 主源腾讯 search → getchildren（实测 T9/P12；search 按 level ≤ 2 过滤同名干扰）；
 * 备源高德 v3 区划（仅中心点，districts 为空——提示词退化为无区县约束）；
 * 双源失败抛错由调用方回退现有链路
 */
export async function fetchCityDistricts(city: string): Promise<CityGeoContext> {
  const key = `districts:${city}`;
  try {
    const v = Taro.getStorageSync(key);
    if (
      v &&
      typeof v.adcode === 'string' &&
      Array.isArray(v.districts) &&
      Date.now() - v.at < CITY_DISTRICTS_TTL_MS
    ) {
      return v as CityGeoContext;
    }
  } catch (e) {
    // 无缓存：继续请求
  }
  let ctx: CityGeoContext | null = null;
  try {
    const cityHit = await qqmapDistrictSearch(city);
    const districts = await qqmapDistrictChildren(cityHit.adcode);
    ctx = {
      adcode: cityHit.adcode,
      center: { lat: cityHit.lat, lng: cityHit.lng },
      districts
    };
  } catch (e: any) {
    console.warn('[fetchCityDistricts] 腾讯区划失败，降级高德:', e?.message || String(e));
  }
  if (!ctx || ctx.districts.length === 0) {
    try {
      const meta = await amapCityMeta(city);
      if (meta.center) {
        ctx = { adcode: meta.adcode || (ctx ? ctx.adcode : ''), center: meta.center, districts: [] };
      }
    } catch (e: any) {
      console.error('[fetchCityDistricts] 高德区划也失败:', e?.message || String(e));
    }
  }
  if (!ctx) throw new Error('城市区划不可用');
  try {
    Taro.setStorageSync(key, { ...ctx, at: Date.now() });
  } catch (e) {
    // 存储失败：仅本次不缓存
  }
  return ctx;
}

export type { PlaceHit };

/** 确定性「无结果」判定（网络/配额/超时不算） */
function isNoResultError(e: any): boolean {
  return String(e?.message ?? e ?? '').includes('无结果');
}

function toPlaceHit(h: SuggestHit): PlaceHit {
  return { id: h.id, title: h.title, address: h.address, lat: h.lat, lng: h.lng };
}

/** 清洗 poiQuery 的城市后缀（「洪崖洞 重庆」→「洪崖洞」），供输入提示与消歧比较 */
function cleanKeyword(query: string, city: string): string {
  const q = query.trim();
  const c = city.trim();
  if (c && q.endsWith(c)) {
    const stripped = q.slice(0, -c.length).trim();
    if (stripped) return stripped;
  }
  return q;
}

/**
 * 多候选消歧（roadmap §4-S3，防同名误配）：
 * ① 首条已包含关键词（归一化后）→ 采信排序首位——腾讯输入提示把官方主 POI 排在最前，
 *    可避免同名其它类目（如「洪崖洞」票务代售点与景点同名同址）被精确匹配误选；
 * ② 否则存在精确同名候选 → 取之；
 * ③ 否则若提供上下文坐标（当日其它点位）→ 取与上下文最近的一条；
 * ④ 兜底取首条。无候选返回 null。
 */
function pickCandidate(
  name: string,
  hits: SuggestHit[],
  context?: { lat: number; lng: number }[]
): SuggestHit | null {
  if (hits.length === 0) return null;
  const target = normalizeKeyword(name);
  const first = hits[0];
  const firstTitle = normalizeKeyword(first.title);
  if (firstTitle === target || firstTitle.includes(target)) return first;
  const exact = hits.find((h) => normalizeKeyword(h.title) === target);
  if (exact) return exact;
  if (context && context.length > 0) {
    let best = first;
    let bestDist = Infinity;
    for (const h of hits) {
      for (const c of context) {
        const d = haversineDistance(h.lat, h.lng, c.lat, c.lng);
        if (d < bestDist) {
          bestDist = d;
          best = h;
        }
      }
    }
    return best;
  }
  return first;
}

/** 单次 POI 搜索：缓存优先 → 输入提示优先 → 地点搜索兜底 → 高德备源；context 供同名消歧 */
export async function poiSearch(
  keyword: string,
  city: string,
  context?: { lat: number; lng: number }[]
): Promise<PlaceHit> {
  // 1. 坐标缓存优先（命中/负命中均不占限速令牌）
  const cached = readCoord(city, keyword);
  if (cached) {
    if (cached.hit) return cached.hit;
    throw new Error('POI 搜索无结果');
  }
  // 2. 同 key 并发请求复用同一 Promise
  return withInFlight(`poi:${city}:${normalizeKeyword(keyword)}`, () =>
    rawPoiSearch(keyword, city, context)
  );
}

async function rawPoiSearch(
  keyword: string,
  city: string,
  context?: { lat: number; lng: number }[]
): Promise<PlaceHit> {
  let attempts = 0;
  let noResultCount = 0;
  const clean = cleanKeyword(keyword, city);

  // 3. 腾讯输入提示优先（6,000 次/日；区级 region 与分类 filter 已实测可用 P9~P11）
  if (!isTencentBlocked('place.suggestion')) {
    attempts++;
    try {
      const candidates = await qqmapSuggest(clean, {
        region: city,
        regionFix: true,
        pageSize: 5
      });
      const picked = pickCandidate(clean, candidates, context);
      if (picked) {
        const hit = toPlaceHit(picked);
        writeCoord(city, keyword, hit);
        return hit;
      }
      noResultCount++;
      console.warn('[poiSearch] 输入提示无候选:', clean.slice(0, 20));
    } catch (e: any) {
      if (isNoResultError(e)) noResultCount++;
      handleTencentError(e, 'place.suggestion');
      console.warn(
        '[poiSearch] 输入提示失败:',
        clean.slice(0, 20),
        e?.message || String(e)
      );
    }
  } else {
    console.warn(
      '[poiSearch] 腾讯输入提示已熔断（place.suggestion），跳过:',
      clean.slice(0, 20)
    );
  }

  // 4. 腾讯地点搜索兜底（200 次/日额度稀缺，仅输入提示无候选/熔断时使用）
  if (!isTencentBlocked('place.search')) {
    attempts++;
    try {
      const hit = await qqmapPlaceSearch(clean, city);
      writeCoord(city, keyword, hit);
      return hit;
    } catch (e: any) {
      if (isNoResultError(e)) noResultCount++;
      handleTencentError(e, 'place.search');
      console.warn(
        '[poiSearch] 地点搜索失败:',
        clean.slice(0, 20),
        e?.message || String(e)
      );
    }
  } else {
    console.warn('[poiSearch] 腾讯地点搜索已熔断（place.search），跳过:', clean.slice(0, 20));
  }

  // 5. 高德备源（该服务组未熔断且搜索日预算未用尽才发起；预算保护个人月配额 5,000）
  if (!isAmapBlocked('search') && !amapSearchBudgetExceeded()) {
    attempts++;
    try {
      consumeAmapSearchBudget();
      const hit = await amapPlaceSearch(clean, city);
      writeCoord(city, keyword, hit);
      return hit;
    } catch (e: any) {
      if (isNoResultError(e)) noResultCount++;
      handleAmapError(e, 'search');
      console.warn(
        '[poiSearch] 高德源也失败:',
        clean.slice(0, 20),
        e?.message || String(e)
      );
    }
  } else {
    console.warn('[poiSearch] 高德搜索兜底不可用（熔断或日预算用尽）:', clean.slice(0, 20));
  }

  // 6. 仅当所有实际尝试均为确定性「无结果」时写负缓存
  if (attempts > 0 && noResultCount === attempts) {
    writeCoord(city, keyword, null);
  }
  throw new Error('POI 双源均失败');
}

/**
 * 攻略坐标混合校验（设计文档 §5）：
 * 逐点（poiQuery/poiName）POI 搜索 → LLM 坐标与搜索结果距离 ≤800m 采信 LLM，
 * 否则用搜索坐标；搜索失败保留 LLM 坐标（如有）；
 * 4 worker 并发；限速已下沉到源函数（缓存命中不占令牌）；
 * context 为可选的消歧上下文（当日其它点位坐标，同名不同区县时取最近）；
 * H5 端 WebService 跨域受限（CORS），直接跳过校验返回原值
 */
export async function verifyGuideCoords<
  T extends { poiName: string; poiQuery?: string; lat?: number; lng?: number }
>(
  items: T[],
  city: string,
  context?: { lat: number; lng: number }[]
): Promise<T[]> {
  if (process.env.TARO_ENV !== 'weapp') return items;
  console.warn('[verifyGuideCoords] start:', items.length, 'items, city:', city);
  const out = [...items];
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      // 同步段先占位再 await——防止多 worker 在 await 间推过 cursor 导致 idx 越界
      const idx = cursor++;
      const it = items[idx];
      if (!it) continue;
      const query = (it.poiQuery || it.poiName || '').trim();
      if (!query) continue;
      try {
        // 消歧上下文排除当前项自身坐标（避免自身错误坐标参与「最近」判定）
        const itemContext = context?.filter(
          (c) =>
            !(
              typeof it.lat === 'number' &&
              typeof it.lng === 'number' &&
              c.lat === it.lat &&
              c.lng === it.lng
            )
        );
        const hit = await poiSearch(query.slice(0, 30), city, itemContext);
        if (typeof it.lat === 'number' && typeof it.lng === 'number') {
          const d = haversineDistance(it.lat, it.lng, hit.lat, hit.lng);
          if (d > 800) {
            out[idx] = { ...it, lat: hit.lat, lng: hit.lng };
          }
        } else {
          out[idx] = { ...it, lat: hit.lat, lng: hit.lng };
        }
      } catch (e: any) {
        // 单点失败静默保留原值（error 日志供端侧诊断）
        console.error(
          '[verifyGuideCoords] search failed:',
          query.slice(0, 30),
          e?.message || String(e)
        );
      }
    }
  };
  try {
    await Promise.all([worker(), worker(), worker(), worker()]);
  } catch (e: any) {
    // worker 级异常（如限速器/模块问题）不应导致整体静默失败——记录并返回已处理部分
    console.error('[verifyGuideCoords] batch failed:', e?.message || String(e), e?.stack?.slice(0, 200));
  }
  return out;
}

// ============================================
// S7：统一搜索 API（校准搜索框 / 候选列表；双源能力对等路由）
// suggest：腾讯输入提示（6,000/日）优先 ↔ 高德 inputtips 备源
// searchPlaces：腾讯三类 boundary ↔ 高德 text/around
// 校准是用户手动低频操作，不接搜索日预算闸门（预算只保护 AI 批量路径）——
// 但高德 suggest 路径按请求次数计入预算，与 AI 批量共享月配额保护
// ============================================

/** qqmap suggest 结果 → 统一候选 */
function toCandidate(h: SuggestHit): SearchCandidate {
  return {
    id: h.id,
    title: h.title,
    address: h.address,
    lat: h.lat,
    lng: h.lng,
    category: h.category,
    categoryCode: h.categoryCode,
    adcode: h.adcode,
    district: h.district
  };
}

export interface SuggestOptions {
  city: string;
  regionFix?: boolean;
  pageSize?: number;
  /** 分类过滤：category=名称或编码（≤5 个，实测 P10/P11 名称与编码等效） */
  filter?: string;
  /** 区级 region 名称（候选池按「区县×类别」检索用；缺省用 city） */
  region?: string;
}

/**
 * 关键词输入提示（多候选，供校准搜索框下拉 / 候选池检索）：
 * 腾讯 suggestion 优先 → 高德 inputtips 兜底；双源均不可用抛错（调用方提示地图点选）
 */
export async function suggest(
  keyword: string,
  opts: SuggestOptions
): Promise<SearchCandidate[]> {
  if (!isTencentBlocked('place.suggestion')) {
    try {
      const hits = await qqmapSuggest(keyword, {
        region: opts.region || opts.city,
        regionFix: opts.regionFix !== false,
        filter: opts.filter,
        pageSize: opts.pageSize || 8
      });
      return hits.map(toCandidate);
    } catch (e: any) {
      handleTencentError(e, 'place.suggestion');
      console.warn('[suggest] 腾讯输入提示失败，切高德:', e?.message || String(e));
    }
  } else {
    console.warn('[suggest] 腾讯输入提示已熔断，走高德');
  }
  if (!isAmapBlocked('search') && !amapSearchBudgetExceeded()) {
    try {
      consumeAmapSearchBudget();
      const hits = await amapSuggest(keyword, { city: opts.region || opts.city, cityLimit: true, pageSize: opts.pageSize || 8 });
      if (hits.length) return hits;
      throw new Error('输入提示无结果');
    } catch (e: any) {
      handleAmapError(e, 'search');
      console.warn('[suggest] 高德输入提示也失败:', e?.message || String(e));
    }
  }
  throw new Error('输入提示双源均失败');
}

export interface UnifiedSearchOptions {
  keyword: string;
  city: string;
  /** 区县 adcode：提供时走 region(adcode,2) 区县级限定（P7 实测，候选池兜底用） */
  adcode?: string;
  /** 分类过滤：category=编码（腾讯）；高德侧转 types */
  filter?: string;
  /** 参考点（周边搜索圆心，或 region 附带的 _distance 计算点） */
  near?: { lat: number; lng: number };
  /** 周边半径（米，≤1000）；提供 near+radius 时走周边搜索 */
  radius?: number;
  /** 区县过滤（本地按候选 district 字段过滤，boundary 保持城市级避免区名 boundary 兼容风险） */
  district?: string;
  /** 视野内搜索（S9）：矩形两角；腾讯 rectangle / 高德 polygon 左上|右下 */
  viewport?: { swLat: number; swLng: number; neLat: number; neLng: number };
  pageSize?: number;
  pageNum?: number;
}

/** amap/amapSearchPlaces/qqmap searchPlaces 结果 → 统一候选（字段名归一） */
function normalizeCandidate(c: {
  id: string;
  title: string;
  address: string;
  lat: number;
  lng: number;
  typecode?: string;
  category?: string;
  categoryCode?: string;
  adcode?: string;
  district?: string;
  distanceM?: number;
}): SearchCandidate {
  return {
    id: c.id,
    title: c.title,
    address: c.address,
    lat: c.lat,
    lng: c.lng,
    category: c.category,
    categoryCode: c.categoryCode ?? c.typecode,
    adcode: c.adcode,
    district: c.district,
    distanceM: c.distanceM
  };
}

/**
 * 多候选搜索（校准候选列表）：
 * near+radius → 周边搜索（腾讯 nearby + orderby=_distance ↔ 高德 place/around）；
 * 否则城市级关键字搜索（腾讯 region(city,0[,near]) ↔ 高德 place/text）。
 * opts.district 为本地过滤（候选展示层仍显示全部，方便跨区县校准）。
 * 双源均不可用抛错（调用方提示「搜索暂不可用，请在地图上点选」）
 */
export async function searchPlaces(
  opts: UnifiedSearchOptions
): Promise<SearchCandidate[]> {
  let list: SearchCandidate[] = [];
  if (!isTencentBlocked('place.search')) {
    try {
      const boundary = opts.viewport
        ? `rectangle(${opts.viewport.swLat.toFixed(6)},${opts.viewport.swLng.toFixed(6)},${opts.viewport.neLat.toFixed(6)},${opts.viewport.neLng.toFixed(6)})`
        : opts.near && opts.radius
          ? `nearby(${opts.near.lat.toFixed(6)},${opts.near.lng.toFixed(6)},${Math.min(1000, opts.radius)},1)`
          : opts.adcode
            ? `region(${opts.adcode},2)`
            : opts.near
              ? `region(${opts.city},0,${opts.near.lat.toFixed(6)},${opts.near.lng.toFixed(6)})`
              : `region(${opts.city},0)`;
      list = await qqmapSearchPlaces({
        boundary,
        keyword: opts.keyword,
        filter: opts.filter,
        pageSize: opts.pageSize || 10,
        pageNum: opts.pageNum,
        orderByDistance: !!(opts.near && opts.radius)
      });
    } catch (e: any) {
      handleTencentError(e, 'place.search');
      console.warn('[searchPlaces] 腾讯搜索失败，切高德:', e?.message || String(e));
    }
  } else {
    console.warn('[searchPlaces] 腾讯地点搜索已熔断，走高德');
  }
  if (list.length === 0 && !isAmapBlocked('search') && !amapSearchBudgetExceeded()) {
    try {
      consumeAmapSearchBudget();
      const amapTypes = opts.filter
        ? opts.filter
            .split(',')
            .map((s) => {
              // 腾讯分类编码 → 高德大类（POI_CATEGORY_MAP 反查）
              for (const [, v] of Object.entries(POI_CATEGORY_MAP)) {
                if (v.tencent.includes(s)) return v.amap.join('|');
              }
              return s;
            })
            .join('|')
        : undefined;
      const hits = await amapSearchPlaces({
        keywords: opts.keyword,
        types: amapTypes,
        region: opts.adcode || opts.city,
        cityLimit: true,
        polygon: opts.viewport
          ? `${opts.viewport.neLat.toFixed(6)},${opts.viewport.swLng.toFixed(6)}|${opts.viewport.swLat.toFixed(6)},${opts.viewport.neLng.toFixed(6)}`
          : undefined,
        location: opts.near && opts.radius ? opts.near : undefined,
        radius: opts.near && opts.radius ? opts.radius : undefined,
        sortrule: opts.near && opts.radius ? 'distance' : undefined,
        pageSize: opts.pageSize || 10,
        pageNum: opts.pageNum
      });
      list = hits.map(normalizeCandidate);
    } catch (e: any) {
      handleAmapError(e, 'search');
      console.warn('[searchPlaces] 高德搜索也失败:', e?.message || String(e));
    }
  }
  if (opts.district) {
    list = list.filter((c) => c.district && c.district.includes(opts.district!));
  }
  if (list.length === 0) {
    throw new Error('搜索无结果（双源）');
  }
  return list;
}

// ============================================
// R5 §6.6 行中「附近惊喜」：周边推荐统一入口（腾讯主源 → 高德备源）
// 结果缓存 30 分钟（key = lat/lng 取整 3 位 + 归一化关键词）：周边结果变化低频，
// 但比坐标缓存（24h）短——避免把「刚打烊/刚换招牌」的点推太久；
// 熔断沿用 place.search（腾讯）/ search（高德）既有表项，不新增 api 名；
// 同 key 并发去重复用 withInFlight；空结果同样缓存 30 分钟省配额
// ============================================

/** 周边推荐点（统一结构；poiId 供调用方做「最近推荐过」负缓存，location 供写行程坐标） */
export interface NearbyPoi {
  poiId: string;
  title: string;
  address: string;
  /** 分类名/编码（腾讯 category；高德为 typecode，仅展示参考） */
  category?: string;
  location: { lat: number; lng: number };
  /** 距圆心距离（米；源未返回时缺省） */
  distance?: number;
}

export interface NearbySearchOptions {
  lat: number;
  lng: number;
  /** 周边半径（米），缺省 1500；腾讯 nearby 半径实测上限 1000，源内截断，高德完整查询 */
  radiusMeters?: number;
  /** 时段类目关键词（咖啡 / 美食 / 夜市） */
  keyword: string;
}

/** 周边结果缓存 TTL：30 分钟 */
const NEARBY_TTL_MS = 30 * 60 * 1000;
const NEARBY_RADIUS_DEFAULT = 1500;
/**
 * 距离展示钳制上限（消除 R5 记录的 157870m 源异常值）。
 * 源半径语义：结果必在请求半径内，超出即源异常值——腾讯 nearby 实测上限 1000（源内截断）、
 * 高德 place/around 上限 1500；正常值不受影响，两个组装点可区分来源，按源各自钳制
 */
const NEARBY_DISTANCE_CAP_TENCENT = 1000;
const NEARBY_DISTANCE_CAP_AMAP = 1500;

/** 类目词 → 源侧分类过滤（关键词仍保留，双保险；「美食」名匹配太窄，补分类兜全餐饮） */
const NEARBY_CATEGORY_FILTERS: Record<string, { tencent?: string; amap?: string }> = {
  美食: { tencent: 'category=美食', amap: '050000' }
};

function nearbyCacheKey(lat: number, lng: number, keyword: string): string {
  return `nearby:${lat.toFixed(3)}:${lng.toFixed(3)}:${normalizeKeyword(keyword)}`;
}

/** qqmap SearchCandidate / amap PlaceCandidate → 统一 NearbyPoi（字段名归一；maxDistanceM 为源半径上限，超出按源异常值钳制） */
function toNearbyPoi(
  c: {
    id: string;
    title: string;
    address: string;
    lat: number;
    lng: number;
    category?: string;
    typecode?: string;
    distanceM?: number;
  },
  maxDistanceM?: number
): NearbyPoi {
  return {
    poiId: String(c.id || ''),
    title: String(c.title || ''),
    address: String(c.address || ''),
    category: c.category ?? c.typecode,
    location: { lat: c.lat, lng: c.lng },
    // 距离按源半径钳制：源返回结果必在请求半径内，超出即源异常值（R5 记录的 157870m 即此类），正常值不受影响
    distance:
      typeof c.distanceM === 'number' && maxDistanceM !== undefined && c.distanceM > maxDistanceM
        ? maxDistanceM
        : c.distanceM
  };
}

/**
 * 周边搜索：腾讯主源（place.search nearby boundary）→ 高德备源（place/around）。
 * 双源都未实际应答（网络失败 / 配额熔断 / 双源抛错）抛错——调用方按「离线/不可用」
 * 空态静默降级（AGENTS 1.8），不弹错误打断；双源应答但 0 结果返回 []（一并缓存）
 */
export async function nearbySearch(opts: NearbySearchOptions): Promise<NearbyPoi[]> {
  const radius = opts.radiusMeters || NEARBY_RADIUS_DEFAULT;
  const keyword = (opts.keyword || '').trim() || '美食';
  const key = nearbyCacheKey(opts.lat, opts.lng, keyword);
  // 缓存优先（命中不占限速令牌）
  try {
    const v = Taro.getStorageSync(key) as { list: NearbyPoi[]; at: number } | '' | null;
    if (v && Array.isArray(v.list) && Date.now() - v.at < NEARBY_TTL_MS) {
      return v.list;
    }
  } catch (e) {
    // 无缓存：继续请求
  }
  return withInFlight(`nearby:${key}`, async () => {
    let list: NearbyPoi[] = [];
    let answered = false;
    const cat = NEARBY_CATEGORY_FILTERS[keyword] || {};
    // 1. 腾讯主源（place.search 接口族；熔断态跳过）
    if (!isTencentBlocked('place.search')) {
      try {
        const hits = await qqmapNearby({
          lat: opts.lat,
          lng: opts.lng,
          radiusMeters: radius,
          keyword,
          filter: cat.tencent
        });
        answered = true;
        list = hits.map((h) => toNearbyPoi(h, NEARBY_DISTANCE_CAP_TENCENT));
      } catch (e: any) {
        handleTencentError(e, 'place.search');
        console.warn('[nearbySearch] 腾讯周边失败:', e?.message || String(e));
      }
    } else {
      console.warn('[nearbySearch] 腾讯地点搜索已熔断（place.search），走高德');
    }
    // 2. 高德备源（该服务组未熔断且搜索日预算未用尽才发起）
    if (list.length === 0 && !isAmapBlocked('search') && !amapSearchBudgetExceeded()) {
      try {
        consumeAmapSearchBudget();
        const hits = await amapNearby({
          lat: opts.lat,
          lng: opts.lng,
          radiusMeters: radius,
          keywords: keyword,
          types: cat.amap
        });
        answered = true;
        list = hits.map((h) => toNearbyPoi(h, NEARBY_DISTANCE_CAP_AMAP));
      } catch (e: any) {
        handleAmapError(e, 'search');
        console.warn('[nearbySearch] 高德周边也失败:', e?.message || String(e));
      }
    }
    // 3. 双源都未应答（含熔断跳过）：抛错由调用方走「离线/不可用」空态
    if (!answered) {
      throw new Error('附近推荐暂不可用（双源失败）');
    }
    try {
      Taro.setStorageSync(key, { list, at: Date.now() });
    } catch (e) {
      // 存储失败：仅本次不缓存
    }
    return list;
  });
}

// ============================================
// 逆地址解析（approx 成员区县名，R5 §5.7）
// 主源腾讯 geocoder → 备源高德 regeo；缓存 24h（仅正结果）；并发去重；
// 双源失败抛错，调用方回退「区县级」文案，不打断地图（AGENTS 1.8）
// ============================================

export interface RegeoHit {
  /** 区县名 */
  district: string;
  city?: string;
  province?: string;
}

/**
 * 坐标 → 区县名（统一适配层）。传入坐标必须是服务端已按隐私策略处理的
 * （approx 为 2 位小数），本函数只用于展示、不回写任何数据。
 */
export async function reverseGeocode(lat: number, lng: number): Promise<RegeoHit> {
  const cached = readRegeo(lat, lng);
  if (cached) return { district: cached };
  const dedupeKey = `regeo:${lat.toFixed(5)},${lng.toFixed(5)}`;
  return withInFlight(dedupeKey, async () => {
    const again = readRegeo(lat, lng);
    if (again) return { district: again };
    let hit: RegeoHit | null = null;
    if (!isTencentBlocked('geocoder')) {
      try {
        hit = await qqmapRegeo(lat, lng);
      } catch (e: any) {
        handleTencentError(e, 'geocoder');
        console.warn('[reverseGeocode] 腾讯源失败，切换高德:', e?.message || String(e));
      }
    } else {
      console.warn('[reverseGeocode] 腾讯 geocoder 已熔断，跳过');
    }
    if (!hit && !isAmapBlocked('lbs')) {
      try {
        hit = await amapRegeo(lat, lng);
      } catch (e: any) {
        handleAmapError(e, 'lbs');
        console.warn('[reverseGeocode] 高德源也失败:', e?.message || String(e));
      }
    }
    if (!hit) throw new Error('逆地址解析双源均失败');
    writeRegeo(lat, lng, hit.district);
    return hit;
  });
}
