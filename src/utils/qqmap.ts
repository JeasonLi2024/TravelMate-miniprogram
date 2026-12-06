// ============================================
// 腾讯位置服务 WebService 薄封装（qqmap-wx-jssdk 同源接口直连）
// 设计约定：POI 搜索/逆解析/路线规划走 https://apis.map.qq.com，
// KEY 前端常量 + 小程序后台 request 域名白名单防盗用；
// 任一接口失败均静默降级（调用方兜底直线距离等本地估算）
// 备源：高德官方 wx SDK 已接入（amap.ts + poisearch.ts/routematrix.ts 统一适配层，
// POI 搜索与路径距离矩阵均自动 failover）
// ============================================
import Taro from '@tarojs/taro';
import { qqmapLimiter } from './ratelimit';
import { noteSourceSuccess, noteSourceTimeout, type QuotaApi, type RouteMode } from './geoCache';
import type { RoutePath } from './geoCache';
import type { SearchCandidate } from '../types';

/** 腾讯位置服务 KEY：构建期由根目录 .env 的 TARO_APP_QQMAP_KEY 注入（Taro 自动读取并定义
 *  process.env.TARO_APP_*，源码不留明文；仍属前端常量，配合域名白名单使用）；
 *  未配置时为空串，请求层直接拒绝（见 requestJson），由统一适配层切备源 / 静默降级 */
export const QQMAP_KEY = process.env.TARO_APP_QQMAP_KEY || '';

const BASE = 'https://apis.map.qq.com/ws';

/**
 * 确定性「无路线」状态码（官方「参数错误（非系统错误）」类，重试不会有不同结论）：
 * 326 起终点距离过近、327 附近无公交站、328 无可达公交路线、329 无可达火车路线、
 * 335 不支持该城市的公交查询、344 附近无火车站（公交）、
 * 377 / 378 / 379 / 384 提供的起终点无法规划出导航 / 步行 / 公交 / 骑行线路。
 * 注意（2026-12-02 大理实测）：腾讯现把具体原因并入 348「参数错误」的 message 返回
 * （如 status=348 + message「参数错误，附近没有公交站」），具体码 327/329 反而不再出现——
 * 该形态经 isTencentNoRoute 按 message 关键词补充判定，避免误伤真正的参数错误
 */
export const QQMAP_NO_ROUTE_STATUS = new Set([326, 327, 328, 329, 335, 344, 377, 378, 379, 384]);

/** 无路线类 message 关键词（配合 status 348 使用，见上） */
const QQMAP_NO_ROUTE_MESSAGE_RE = /公交站|公交路线|火车路线|公交方案|公交查询|火车站|无法规划出/;

/** 腾讯错误是否为确定性「无路线」结果（状态码白名单，或 348 + 无方案类 message） */
export function isTencentNoRoute(e: any): boolean {
  if (QQMAP_NO_ROUTE_STATUS.has(e?.status)) return true;
  if (
    e?.status === 348 &&
    typeof e?.message === 'string' &&
    QQMAP_NO_ROUTE_MESSAGE_RE.test(e.message)
  ) {
    return true;
  }
  return false;
}

export interface DistanceSeg {
  /** 距离（米） */
  distance: number;
  /** 时长（分钟） */
  duration: number;
}

/** 请求并返回完整响应体（place/v1/search 等接口的点位数组在顶层 data 字段）
 *  meta：接口族与方式——写入错误对象供熔断定位；成功/超时上报 geoCache 冷却计数；
 *  status 120（QPS）或 5xx 退避 1 秒重试 1 次，不熔断 */
function requestJson<T>(
  path: string,
  params: Record<string, string>,
  meta?: { api: QuotaApi; mode?: string }
): Promise<T> {
  if (!QQMAP_KEY) {
    // 未配置 KEY：不发请求，按业务失败形态拒绝（不带 status → 不熔断、不算「无路线」、不写负缓存），
    // 统一适配层按既有路径切高德备源 / 静默降级
    const err: any = new Error(`qqmap ${path} 失败：未配置 KEY（TARO_APP_QQMAP_KEY）`);
    err.api = meta?.api;
    err.mode = meta?.mode;
    return Promise.reject(err);
  }
  const query = Object.entries({ ...params, key: QQMAP_KEY })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  const attempt = (): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      Taro.request({
        url: `${BASE}${path}?${query}`,
        method: 'GET',
        timeout: 8000,
        success: (res) => {
          const body = res.data as { status: number; message: string };
          if (body && body.status === 0) {
            if (meta?.api) noteSourceSuccess(meta.api, meta.mode);
            resolve(body as unknown as T);
            return;
          }
          const err: any = new Error(body?.message || `qqmap ${path} 失败`);
          // 保留业务状态码（121=日配额耗尽、113=未授权、120=QPS），供上层熔断决策
          if (body && typeof body.status === 'number') err.status = body.status;
          err.api = meta?.api;
          err.mode = meta?.mode;
          reject(err);
        },
        fail: (e) => {
          const err: any = new Error(e.errMsg || `qqmap ${path} 网络失败`);
          err.api = meta?.api;
          err.mode = meta?.mode;
          err.network = true;
          if (/timeout/i.test(e.errMsg || '') && meta?.api) {
            noteSourceTimeout(meta.api, meta.mode);
          }
          reject(err);
        }
      });
    });
  return attempt().catch((err: any) => {
    const status = err?.status;
    const retriable = status === 120 || (typeof status === 'number' && status >= 500);
    if (!retriable) throw err;
    console.warn(`[qqmap] ${meta?.api || path} status=${status}，1 秒后重试 1 次`);
    return new Promise<T>((resolve, reject) =>
      setTimeout(() => attempt().then(resolve).catch(reject), 1000)
    );
  });
}

function getJson<T>(
  path: string,
  params: Record<string, string>,
  meta?: { api: QuotaApi; mode?: string }
): Promise<T> {
  // 距离矩阵 / 路线规划等接口：业务数据在 body.result
  return requestJson<{ result: T }>(path, params, meta).then((body) => body.result);
}

/**
 * 路径距离矩阵：from → to（单对）。
 * 计量：每对起终点计 1 次「计算次数」；并发量按「每秒计算的对数」计，个人开发者仅 5
 * —— 一次 1→N 请求就是 N 的并发会超限，因此只发单对请求（toList 多于 1 个时截断并 warn）。
 * 返回 result.rows[0].elements[0]：distance 米、duration 秒（此处转分钟）；
 * elements[].status === 4 表示附近无路（distance 为直线且无 duration），按无数据处理。
 */
export async function distanceMatrix(
  mode: 'walking' | 'driving' | 'bicycling',
  from: { lat: number; lng: number },
  toList: { lat: number; lng: number }[]
): Promise<DistanceSeg[]> {
  if (!toList.length) throw new Error('distance matrix 缺少终点');
  // N8 防御：腾讯矩阵按「每秒计算的对数」计量（个人开发者并发 5），仅支持单终点；
  // 多终点静默截断会让调用方把单元素结果按多终点 key 写缓存（长度不匹配的脏缓存）——直接抛错（当前全链路均为单对请求）
  if (toList.length > 1) {
    throw new Error(`distance matrix 仅支持单终点（收到 ${toList.length} 个）`);
  }
  const to = toList[0];
  await qqmapLimiter.acquire();
  const result = await getJson<{
    rows?: {
      elements?: { distance: number; duration?: number; status?: number }[];
    }[];
  }>('/distance/v1/matrix', {
    mode,
    from: `${from.lat},${from.lng}`,
    to: `${to.lat},${to.lng}`
  }, { api: 'distance', mode });
  const cell = result.rows?.[0]?.elements?.[0];
  if (!cell || cell.status === 4 || typeof cell.duration !== 'number') {
    throw new Error('distance matrix 无可用结果');
  }
  return [
    {
      distance: cell.distance,
      duration: Math.max(1, Math.round(cell.duration / 60))
    }
  ];
}

export interface PlaceHit {
  id: string;
  title: string;
  address: string;
  lat: number;
  lng: number;
}

/**
 * POI 关键词搜索：点位名 → 坐标（取第一条）
 * 失败抛错由调用方静默降级（保留 LLM 坐标/置空）
 */
export async function placeSearch(keyword: string, city: string): Promise<PlaceHit> {
  await qqmapLimiter.acquire();
  // place/v1/search 响应：点位数组在顶层 data 字段（非 result）
  const body = await requestJson<{
    data?: { id: string; title: string; address: string; location: { lat: number; lng: number } }[];
  }>('/place/v1/search/', {
    keyword,
    boundary: `region(${city},0)`,
    page_size: '1',
    page: '1'
  }, { api: 'place.search' });
  const hit = (body.data || [])[0];
  if (!hit || typeof hit.location?.lat !== 'number') throw new Error('POI 搜索无结果');
  return {
    id: hit.id,
    title: hit.title,
    address: hit.address,
    lat: hit.location.lat,
    lng: hit.location.lng
  };
}

export interface SuggestHit {
  id: string;
  title: string;
  address: string;
  lat: number;
  lng: number;
  category?: string;
  categoryCode?: string;
  adcode?: string;
  district?: string;
}

/**
 * 关键词输入提示（/ws/place/v1/suggestion，个人开发者 6,000 次/日，是地点搜索的 30 倍额度）。
 * region 支持区县级名称；filter 支持「category=名称或编码」（≤5 个，实测两者结果一致）。
 * 仅返回带坐标的候选（部分提示无坐标，跳过）。
 */
export async function suggest(
  keyword: string,
  opts: { region?: string; regionFix?: boolean; filter?: string; pageSize?: number } = {}
): Promise<SuggestHit[]> {
  await qqmapLimiter.acquire();
  const body = await requestJson<{
    data?: {
      id: string;
      title: string;
      address?: string;
      category?: string;
      category_code?: number;
      location?: { lat: number; lng: number };
      adcode?: string;
      district?: string;
    }[];
  }>(
    '/place/v1/suggestion',
    {
      keyword,
      ...(opts.region ? { region: opts.region } : {}),
      ...(opts.regionFix ? { region_fix: '1' } : {}),
      ...(opts.filter ? { filter: opts.filter } : {}),
      ...(opts.pageSize ? { page_size: String(opts.pageSize), page_index: '1' } : {})
    },
    { api: 'place.suggestion' }
  );
  return (body.data || [])
    .filter(
      (d) =>
        typeof d.location?.lat === 'number' && typeof d.location?.lng === 'number'
    )
    .map((d) => ({
      id: d.id,
      title: d.title,
      address: d.address || '',
      lat: d.location!.lat,
      lng: d.location!.lng,
      category: d.category,
      categoryCode:
        d.category_code !== undefined ? String(d.category_code) : undefined,
      adcode: d.adcode,
      district: d.district
    }));
}

export interface DistrictBasic {
  adcode: string;
  name: string;
  lat: number;
  lng: number;
}

/**
 * 城市名 → adcode + 中心点（/ws/district/v1/search）
 * 同名干扰项（如长春「重庆街道」）按 level ≤ 2 过滤（实测 P12）
 */
export async function districtSearch(
  keyword: string
): Promise<DistrictBasic & { fullname: string }> {
  await qqmapLimiter.acquire();
  const body = await requestJson<{
    result?: {
      id: string;
      name?: string;
      fullname?: string;
      level?: number;
      location?: { lat: number; lng: number };
    }[][];
  }>('/district/v1/search', { keyword }, { api: 'district' });
  const flat = (body.result || []).flat();
  const hit = flat.find(
    (d) => typeof d.level === 'number' && d.level <= 2 && typeof d.location?.lat === 'number'
  );
  if (!hit) throw new Error('区划查询无结果');
  return {
    adcode: hit.id,
    name: hit.name || hit.fullname || '',
    fullname: hit.fullname || hit.name || '',
    lat: hit.location!.lat,
    lng: hit.location!.lng
  };
}

/** adcode → 下级区县列表（/ws/district/v1/getchildren，含中心点，实测 T9） */
export async function districtChildren(id: string): Promise<DistrictBasic[]> {
  await qqmapLimiter.acquire();
  const body = await requestJson<{
    result?: {
      id: string;
      name?: string;
      fullname?: string;
      location?: { lat: number; lng: number };
    }[][];
  }>('/district/v1/getchildren', { id }, { api: 'district' });
  const list = (body.result || []).flat();
  return list
    .filter((d) => typeof d.location?.lat === 'number')
    .map((d) => ({
      adcode: d.id,
      name: d.fullname || d.name || '',
      lat: d.location!.lat,
      lng: d.location!.lng
    }));
}

export interface PlaceSearchOptions {
  boundary: string;
  /** 分类过滤：category=名称或编码，≤5 个（实测 P8 编码有效） */
  filter?: string;
  keyword?: string;
  pageSize?: number;
  pageNum?: number;
  /** 按距离排序（仅周边搜索有效，实测 T7） */
  orderByDistance?: boolean;
}

/**
 * 地点搜索（/ws/place/v1/search/，个人开发者 200 次/日——校准与低频场景用）：
 * boundary 由调用方拼好（region(city|adcode[,0|1|2][,lat,lng]) / nearby(lat,lng,r[,auto_extend]) /
 * rectangle(西南,东北)），统一解析为 SearchCandidate；added_fields=category_code 固定携带
 */
export async function searchPlaces(opts: PlaceSearchOptions): Promise<SearchCandidate[]> {
  await qqmapLimiter.acquire();
  const params: Record<string, string> = {
    boundary: opts.boundary,
    page_size: String(Math.min(20, Math.max(1, opts.pageSize || 10))),
    page_index: String(Math.max(1, opts.pageNum || 1)),
    added_fields: 'category_code'
  };
  if (opts.keyword) params.keyword = opts.keyword.slice(0, 80);
  if (opts.filter) params.filter = opts.filter;
  if (opts.orderByDistance) params.orderby = '_distance';
  const body = await requestJson<{
    count?: number;
    data?: {
      id: string;
      title: string;
      address?: string;
      category?: string;
      category_code?: number;
      location?: { lat: number; lng: number };
      ad_info?: { adcode?: string; district?: string };
      _distance?: number;
    }[];
  }>('/place/v1/search/', params, { api: 'place.search' });
  const out: SearchCandidate[] = [];
  for (const d of Array.isArray(body.data) ? body.data : []) {
    const loc = d?.location;
    if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') continue;
    out.push({
      id: String(d.id || ''),
      title: String(d.title || ''),
      address: typeof d.address === 'string' ? d.address : '',
      lat: loc.lat,
      lng: loc.lng,
      category: d.category,
      categoryCode: d.category_code !== undefined ? String(d.category_code) : undefined,
      adcode: d.ad_info?.adcode,
      district: d.ad_info?.district,
      distanceM:
        typeof d._distance === 'number' ? d._distance : undefined
    });
  }
  return out;
}

/** 周边搜索入参（行中「附近惊喜」R5 §6.6，由 poisearch.nearbySearch 统一调度） */
export interface NearbyQuery {
  lat: number;
  lng: number;
  radiusMeters: number;
  keyword: string;
  /** 分类过滤（category=名称或编码；类目词名匹配太窄时补分类过滤，关键词保留双保险） */
  filter?: string;
}

/**
 * 周边搜索：复用 /ws/place/v1/search/ 的 nearby boundary 形式（现有实现最贴合，
 * 不另接 explore——同一接口族共享 place.search 的限速与日配额熔断表项）。
 * boundary=nearby(lat,lng,r,auto_extend) 按距离排序；周边半径实测上限 1000 米（P7），
 * 传入 1500 时截断为 1000（auto_extend=1 会在结果过稀时自动扩大），高德侧按完整 1500 查
 */
export async function qqmapNearby(q: NearbyQuery): Promise<SearchCandidate[]> {
  const r = Math.max(100, Math.min(1000, Math.round(q.radiusMeters)));
  return searchPlaces({
    boundary: `nearby(${q.lat.toFixed(6)},${q.lng.toFixed(6)},${r},1)`,
    keyword: q.keyword,
    filter: q.filter,
    pageSize: 10,
    orderByDistance: true
  });
}

/**
 * 真实路线 polyline（direction/v1/{walking|driving|bicycling|ebicycling|transit}）
 * 普通方式：routes[0].polyline 为整条差分压缩扁平数组（lat,lng 交替），
 *   coors[i] = coors[i-2] + coors[i]/1e6（i 从 2 开始）
 * transit：没有整体 polyline（实测 T4），点串分散在 routes[0].steps[].polyline，
 *   每个 step 是独立差分片段（首两个数为绝对坐标）；换乘线路名收进 transit.lines；
 * duration 单位为分钟（腾讯 direction 接口天然如此）
 */
export async function routePolyline(
  mode: RouteMode,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): Promise<RoutePath> {
  if (
    mode !== 'walking' &&
    mode !== 'driving' &&
    mode !== 'bicycling' &&
    mode !== 'ebicycling' &&
    mode !== 'transit'
  ) {
    throw new Error('路线方式暂不支持');
  }
  await qqmapLimiter.acquire();
  if (mode === 'transit') {
    const result = await getJson<{
      routes?: {
        distance: number;
        duration: number;
        steps?: {
          mode?: string;
          polyline?: number[];
          lines?: { title?: string }[];
        }[];
      }[];
    }>(
      '/direction/v1/transit/',
      { from: `${from.lat},${from.lng}`, to: `${to.lat},${to.lng}`, policy: 'LEAST_TIME' },
      { api: 'direction', mode }
    );
    const route = (result.routes || [])[0];
    if (!route) throw new Error('路线规划无结果');
    const points: { latitude: number; longitude: number }[] = [];
    const lines: string[] = [];
    for (const step of Array.isArray(route.steps) ? route.steps : []) {
      const coors = Array.isArray(step?.polyline) ? step.polyline.slice() : [];
      for (let i = 2; i < coors.length; i++) {
        coors[i] = coors[i - 2] + coors[i] / 1e6;
      }
      for (let i = 0; i + 1 < coors.length; i += 2) {
        points.push({ latitude: coors[i], longitude: coors[i + 1] });
      }
      if (step?.mode === 'TRANSIT') {
        for (const ln of Array.isArray(step.lines) ? step.lines : []) {
          if (ln?.title) lines.push(String(ln.title));
        }
      }
    }
    if (points.length === 0) throw new Error('路线规划无坐标');
    return {
      points,
      distance: Number(route.distance) || 0,
      duration: Number(route.duration) || 0,
      transit: lines.length ? { lines } : undefined
    };
  }
  const result = await getJson<{
    routes?: { distance: number; duration: number; polyline?: number[] }[];
  }>(`/direction/v1/${mode}/`, {
    from: `${from.lat},${from.lng}`,
    to: `${to.lat},${to.lng}`
  }, { api: 'direction', mode });
  const route = (result.routes || [])[0];
  if (!route) throw new Error('路线规划无结果');
  const coors = Array.isArray(route.polyline) ? route.polyline.slice() : [];
  for (let i = 2; i < coors.length; i++) {
    coors[i] = coors[i - 2] + coors[i] / 1e6;
  }
  const points: { latitude: number; longitude: number }[] = [];
  for (let i = 0; i + 1 < coors.length; i += 2) {
    points.push({ latitude: coors[i], longitude: coors[i + 1] });
  }
  if (points.length === 0) throw new Error('路线规划无坐标');
  return {
    points,
    distance: Number(route.distance) || 0,
    duration: Number(route.duration) || 0
  };
}

export interface RegeoHit {
  /** 区县名（approx 成员只显示到区县，R5 §5.7） */
  district: string;
  city?: string;
  province?: string;
}

/**
 * 逆地址解析：坐标 → 区县名（/ws/geocoder/v1/，个人开发者 2000 次/日）
 * get_poi=0 不返回周边 POI；区县取 ad_info.district，缺失回退 address_component。
 * 失败抛错由适配层（poisearch.reverseGeocode）切高德；本函数只做源内解析
 */
export async function reverseGeocode(lat: number, lng: number): Promise<RegeoHit> {
  await qqmapLimiter.acquire();
  const result = await getJson<{
    address_component?: { province?: string; city?: string; district?: string };
    ad_info?: { province?: string; city?: string; district?: string };
  }>(
    '/geocoder/v1/',
    { location: `${lat},${lng}`, get_poi: '0' },
    { api: 'geocoder' }
  );
  const comp = (result && result.address_component) || {};
  const ad = (result && result.ad_info) || {};
  const district = String(ad.district || comp.district || '').trim();
  if (!district) throw new Error('逆地址解析无区县');
  return {
    district,
    city: String(ad.city || comp.city || '').trim() || undefined,
    province: String(ad.province || comp.province || '').trim() || undefined
  };
}

