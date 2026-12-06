// ============================================
// 高德 Web 服务 REST 直调（主源腾讯 + 备源高德 的备源实现）
// 2026-11-28 S4 迁移：微信小程序 SDK（amap-wx.js + platform=WXJS）→ Web 服务 Key 直调。
// 路线走 v5（/v5/direction/*），搜索走 v5（/v5/place/*），区划走 v3（/v3/config/district）。
// 实测依据（A1~A14，docs/superpowers/specs/2026-11-28-map-api-call-reference.md §3.3）：
//  - Web Key 携带 platform=WXJS 会报 10009 → 裸参数直调，禁带 SDK 标识参数
//  - v5 耗时：driving/walking 在 paths[0].cost.duration；bicycling/electrobike 在顶层 duration
//  - v5 transit 段内 steps[].polyline / buslines[].polyline 为 {polyline:"lng,lat;..."} 包裹对象
//  - show_fields 未设置不返回耗时与点串 → 路线固定 show_fields=cost[,polyline]
//  - QPS=3 次/秒（A14 连发第 5 次即 10021）→ amapLimiter(2) 留余量；10021 系瞬时失败不熔断
//  - 搜索组个人月配额 5,000（约 166/日）→ geoCache 搜索日预算（120 次/日）保护
// ============================================
import Taro from '@tarojs/taro';
import { amapLimiter } from './ratelimit';
import { NoRouteError } from './geoCache';
import type { AmapGroup, RouteMode, RoutePath } from './geoCache';

/** 高德 key（Web 服务类型；控制台设置：IP 白名单留空、数字签名关闭）：
 *  构建期由根目录 .env 的 TARO_APP_AMAP_KEY 注入（Taro 自动读取并定义 process.env.TARO_APP_*，源码不留明文）；
 *  未配置时为空串，请求层直接拒绝（见 amapRequest），由统一适配层静默降级 */
export const AMAP_KEY = process.env.TARO_APP_AMAP_KEY || '';

/** 公交路线必需的城市上下文（统一层传城市名，适配层解析 citycode） */
export interface CityCtx {
  city: string;
}

/** 业务错误（携带 infocode 供熔断查表；infocode 见官方错误码页） */
export class AmapApiError extends Error {
  infocode: string;
  info: string;
  endpoint: string;
  group: AmapGroup;
  network?: boolean;

  constructor(endpoint: string, group: AmapGroup, info: string, infocode: string) {
    super(`amap ${endpoint} 失败: ${info || infocode || '未知错误'}`);
    this.name = 'AmapApiError';
    this.endpoint = endpoint;
    this.group = group;
    this.info = info;
    this.infocode = infocode;
  }
}

export interface PlaceHit {
  id: string;
  title: string;
  address: string;
  lat: number;
  lng: number;
}

export interface PlaceCandidate {
  id: string;
  title: string;
  address: string;
  lat: number;
  lng: number;
  typecode?: string;
  adcode?: string;
  district?: string;
  distanceM?: number;
}

export interface RouteSeg {
  /** 距离（米） */
  distance: number;
  /** 时长（分钟） */
  duration: number;
}

/** QPS / 频率类瞬时 infocode（不熔断，请求层退避重试 1 次） */
const TRANSIENT_INFOCODES = ['10021', '10020', '10019', '10004', '10015'];

/** 唯一请求出口：业务参数 + key（无任何 SDK 标识参数），8 秒超时；status !== "1" 抛 AmapApiError */
function amapRequest<T>(
  endpoint: string,
  params: Record<string, string>,
  group: AmapGroup
): Promise<T> {
  if (!AMAP_KEY) {
    // 未配置 KEY：不发请求，按业务失败形态拒绝（空 infocode → 不熔断、非 NoRouteError → 不写负缓存），
    // 统一适配层按既有路径静默降级
    return Promise.reject(new AmapApiError(endpoint, group, '未配置 KEY（TARO_APP_AMAP_KEY）', ''));
  }
  const query = Object.entries({ ...params, key: AMAP_KEY })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  const attempt = (): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      Taro.request({
        url: `https://restapi.amap.com${endpoint}?${query}`,
        method: 'GET',
        timeout: 8000,
        success: (res) => {
          const body = res.data as { status?: string; info?: string; infocode?: string };
          if (body && body.status === '1') {
            resolve(body as unknown as T);
            return;
          }
          reject(
            new AmapApiError(endpoint, group, String(body?.info ?? ''), String(body?.infocode ?? ''))
          );
        },
        fail: (e) => {
          const err = new AmapApiError(endpoint, group, e.errMsg || '网络失败', '');
          err.network = true;
          reject(err);
        }
      });
    });
  return attempt().catch((err: AmapApiError) => {
    if (!TRANSIENT_INFOCODES.includes(err.infocode)) throw err;
    console.warn(`[amap] ${endpoint} ${err.infocode} 瞬时拒绝，500ms 后重试 1 次`);
    return new Promise<T>((resolve, reject) =>
      setTimeout(() => attempt().then(resolve).catch(reject), 500)
    );
  });
}

/** 坐标：经度在前，小数点后 6 位（v5 要求） */
function fmt(lat: number, lng: number): string {
  return `${lng.toFixed(6)},${lat.toFixed(6)}`;
}

/** v5 耗时（秒）：driving/walking 在 cost.duration；bicycling/electrobike 在顶层 duration */
function pathDurationSeconds(path: any): number {
  const v = Number(path?.cost?.duration ?? path?.duration);
  return Number.isFinite(v) ? v : NaN;
}

/** v5 点串：普通模式 steps[].polyline 为字符串；transit 段内是 {polyline:"..."} 包裹对象 */
function polylineText(p: any): string {
  if (!p) return '';
  if (typeof p === 'string') return p;
  return String(p.polyline || '');
}

/** 把 "lng,lat;lng,lat" 拆分并入点串（去掉相邻重复点） */
function appendPolyline(
  points: { latitude: number; longitude: number }[],
  text: string
): void {
  if (!text) return;
  for (const pair of text.split(';')) {
    const [lngStr, latStr] = pair.split(',');
    const lng = Number(lngStr);
    const lat = Number(latStr);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const last = points[points.length - 1];
    if (last && last.latitude === lat && last.longitude === lng) continue;
    points.push({ latitude: lat, longitude: lng });
  }
}

// ---------- 城市元数据（公交 citycode 必需；v3 区划接口，缓存 30 天） ----------

const CITY_META_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface CityMeta {
  citycode: string;
  adcode: string;
  center: { lat: number; lng: number } | null;
}

function readStoreRaw<T>(key: string): T | null {
  try {
    const v = Taro.getStorageSync(key);
    return v === '' || v === undefined || v === null ? null : (v as T);
  } catch (e) {
    return null;
  }
}

function writeStoreRaw(key: string, value: unknown): void {
  try {
    Taro.setStorageSync(key, value);
  } catch (e) {
    // 存储不可用：静默降级为每次直查
  }
}

/** 城市名 → citycode / adcode / 中心点（v3 /config/district；缓存 30 天） */
export async function amapCityMeta(cityName: string): Promise<CityMeta> {
  const key = `amap:citymeta:${cityName}`;
  const cached = readStoreRaw<CityMeta & { at: number }>(key);
  if (cached && cached.citycode && Date.now() - cached.at < CITY_META_TTL_MS) {
    return { citycode: cached.citycode, adcode: cached.adcode, center: cached.center };
  }
  await amapLimiter.acquire();
  const body = await amapRequest<{ districts?: any[] }>(
    '/v3/config/district',
    { keywords: cityName, subdistrict: '0', extensions: 'base' },
    'lbs'
  );
  const d = (body.districts || [])[0];
  const citycode = String(d?.citycode || '');
  if (!citycode) throw new Error('城市 citycode 获取失败');
  const [lngStr, latStr] = String(d?.center || '').split(',');
  const lng = Number(lngStr);
  const lat = Number(latStr);
  const meta: CityMeta = {
    citycode,
    adcode: String(d?.adcode || ''),
    center: Number.isFinite(lng) && Number.isFinite(lat) ? { lat, lng } : null
  };
  writeStoreRaw(key, { ...meta, at: Date.now() });
  return meta;
}

/** 城市名 → citycode（公交路线必需） */
async function cityCodeOf(cityName: string): Promise<string> {
  return (await amapCityMeta(cityName)).citycode;
}

// ---------- 搜索 ----------

/**
 * 输入提示备源（/v3/assistant/inputtips；腾讯 suggestion 被熔断时使用）。
 * city 限定 + citylimit；部分 tips 无坐标（跳过）；实测算 A 组结构（P15）
 */
export async function amapSuggest(
  keyword: string,
  opts: { city?: string; cityLimit?: boolean; pageSize?: number } = {}
): Promise<PlaceCandidate[]> {
  await amapLimiter.acquire();
  const body = await amapRequest<{ tips?: any[] }>(
    '/v3/assistant/inputtips',
    {
      keywords: keyword.slice(0, 80),
      ...(opts.city ? { city: opts.city } : {}),
      ...(opts.cityLimit ? { citylimit: 'true' } : {})
    },
    'search'
  );
  const out: PlaceCandidate[] = [];
  for (const tip of Array.isArray(body.tips) ? body.tips : []) {
    const [lngStr, latStr] = String(tip?.location || '').split(',');
    const lng = Number(lngStr);
    const lat = Number(latStr);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    out.push({
      id: String(tip.id || ''),
      title: String(tip.name || ''),
      address: typeof tip.address === 'string' ? tip.address : '',
      lat,
      lng,
      typecode: tip.typecode !== undefined ? String(tip.typecode) : undefined,
      adcode: tip.adcode !== undefined ? String(tip.adcode) : undefined,
      district: typeof tip.district === 'string' ? tip.district : undefined
    });
    if (opts.pageSize && out.length >= opts.pageSize) break;
  }
  return out;
}

/**
 * POI 名称 → 坐标（签名不变，内部改调 /v5/place/text）
 * region 支持城市名 / adcode；city_limit 严格限定；返回首个含有效坐标的结果
 */
export async function amapPlaceSearch(keyword: string, city: string): Promise<PlaceHit> {
  await amapLimiter.acquire();
  const body = await amapRequest<{ pois?: any[] }>(
    '/v5/place/text',
    {
      keywords: keyword.slice(0, 80),
      region: city,
      city_limit: 'true',
      page_size: '5'
    },
    'search'
  );
  const pois = Array.isArray(body.pois) ? body.pois : [];
  for (const poi of pois) {
    const [lngStr, latStr] = String(poi?.location || '').split(',');
    const lng = Number(lngStr);
    const lat = Number(latStr);
    if (Number.isFinite(lng) && Number.isFinite(lat) && lng !== 0 && lat !== 0) {
      return {
        id: String(poi.id || ''),
        title: String(poi.name || ''),
        address: typeof poi.address === 'string' ? poi.address : '',
        lat,
        lng
      };
    }
  }
  throw new Error('POI 搜索无结果');
}

export interface AmapSearchOptions {
  keywords?: string;
  /** 高德 typecode，多个用 | 分隔 */
  types?: string;
  /** citycode / adcode / 城市名 */
  region?: string;
  cityLimit?: boolean;
  location?: { lat: number; lng: number };
  radius?: number;
  sortrule?: 'distance' | 'weight';
  /** polygon 搜索："左上|右下" 两个顶点（矩形简写） */
  polygon?: string;
  pageSize?: number;
  pageNum?: number;
  showFields?: string;
}

/**
 * 多候选搜索（S7 校准与候选池使用）：
 * 按 opts 自动路由 /v5/place/{text|around|polygon}
 */
export async function amapSearchPlaces(opts: AmapSearchOptions): Promise<PlaceCandidate[]> {
  const params: Record<string, string> = {};
  if (opts.keywords) params.keywords = opts.keywords.slice(0, 80);
  if (opts.types) params.types = opts.types;
  if (opts.region) params.region = opts.region;
  if (opts.cityLimit) params.city_limit = 'true';
  if (opts.location) params.location = fmt(opts.location.lat, opts.location.lng);
  if (opts.radius !== undefined) params.radius = String(opts.radius);
  if (opts.sortrule) params.sortrule = opts.sortrule;
  if (opts.polygon) params.polygon = opts.polygon;
  if (opts.pageSize !== undefined) params.page_size = String(opts.pageSize);
  if (opts.pageNum !== undefined) params.page_num = String(opts.pageNum);
  if (opts.showFields) params.show_fields = opts.showFields;
  await amapLimiter.acquire();
  const endpoint = opts.polygon
    ? '/v5/place/polygon'
    : opts.location
      ? '/v5/place/around'
      : '/v5/place/text';
  const body = await amapRequest<{ pois?: any[] }>(endpoint, params, 'search');
  const out: PlaceCandidate[] = [];
  for (const poi of Array.isArray(body.pois) ? body.pois : []) {
    const [lngStr, latStr] = String(poi?.location || '').split(',');
    const lng = Number(lngStr);
    const lat = Number(latStr);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const dist = Number(poi?.distance);
    out.push({
      id: String(poi.id || ''),
      title: String(poi.name || ''),
      address: typeof poi.address === 'string' ? poi.address : '',
      lat,
      lng,
      typecode: poi.typecode !== undefined ? String(poi.typecode) : undefined,
      adcode: poi.adcode !== undefined ? String(poi.adcode) : undefined,
      district: typeof poi.adname === 'string' ? poi.adname : undefined,
      distanceM: Number.isFinite(dist) ? dist : undefined
    });
  }
  return out;
}

/** 周边搜索入参（行中「附近惊喜」R5 §6.6，由 poisearch.nearbySearch 统一调度） */
export interface NearbyQuery {
  lat: number;
  lng: number;
  radiusMeters: number;
  keywords: string;
  /** 高德 typecode（多个 | 分隔；类目词名匹配太窄时补类型过滤，keywords 保留双保险） */
  types?: string;
}

/**
 * 周边搜索（/v5/place/around：location + radius，按距离排序）：
 * 熔断沿用 search 服务组（geoCache 既有表项），限速在 amapSearchPlaces 内；
 * 高德 around 半径上限 50000 米，1500 直接透传
 */
export async function amapNearby(q: NearbyQuery): Promise<PlaceCandidate[]> {
  return amapSearchPlaces({
    keywords: q.keywords,
    types: q.types,
    location: { lat: q.lat, lng: q.lng },
    radius: Math.max(100, Math.min(50000, Math.round(q.radiusMeters))),
    sortrule: 'distance',
    pageSize: 10
  });
}

// ---------- 路线 ----------

function routeParams(from: { lat: number; lng: number }, to: { lat: number; lng: number }, showFields: string): Record<string, string> {
  return {
    origin: fmt(from.lat, from.lng),
    destination: fmt(to.lat, to.lng),
    show_fields: showFields
  };
}

/** 公交参数（city1=city2=citycode；只要一条方案减小响应体） */
async function withTransitCity(
  params: Record<string, string>,
  ctx?: CityCtx
): Promise<void> {
  if (!ctx?.city) throw new Error('公交路线需要城市上下文');
  const cc = await cityCodeOf(ctx.city);
  params.city1 = cc;
  params.city2 = cc;
  params.AlternativeRoute = '1';
}

/**
 * 单对起终点耗时（距离矩阵备源：show_fields=cost）
 * driving/walking 耗时在 cost.duration；bicycling/electrobike 在顶层 duration；transit 在 transits[0].cost.duration
 */
export async function amapRouteSeg(
  mode: RouteMode,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  ctx?: CityCtx
): Promise<RouteSeg> {
  await amapLimiter.acquire();
  if (mode === 'transit') {
    const params = routeParams(from, to, 'cost');
    await withTransitCity(params, ctx);
    const data = await amapRequest<any>('/v5/direction/transit/integrated', params, 'lbs');
    const t0 = (data?.route?.transits || [])[0];
    const seconds = Number(t0?.cost?.duration);
    const distance = Number(t0?.distance);
    if (!t0 || !Number.isFinite(seconds)) throw new NoRouteError('公交方案无结果');
    return {
      distance: Number.isFinite(distance) ? distance : 0,
      duration: Math.max(1, Math.round(seconds / 60))
    };
  }
  const endpoint = `/v5/direction/${mode === 'ebicycling' ? 'electrobike' : mode}`;
  const data = await amapRequest<any>(endpoint, routeParams(from, to, 'cost'), 'lbs');
  const path = (data?.route?.paths || [])[0];
  const distance = Number(path?.distance);
  const seconds = pathDurationSeconds(path);
  if (!path || !Number.isFinite(distance) || !Number.isFinite(seconds)) {
    throw new NoRouteError('路径规划缺项');
  }
  return { distance, duration: Math.max(1, Math.round(seconds / 60)) };
}

/**
 * 真实路线 polyline（show_fields=cost,polyline）
 * 普通方式拼 steps[].polyline；公交拼 segments[].walking.steps / bus.buslines（对象需 unwrap）；
 * duration 秒 → 分钟；方案列表为空按「无结果」抛错（不熔断不缓存，由调用方降级）
 */
export async function routePolyline(
  mode: RouteMode,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  ctx?: CityCtx
): Promise<RoutePath> {
  await amapLimiter.acquire();
  const points: { latitude: number; longitude: number }[] = [];
  let distance = 0;
  let seconds = NaN;

  if (mode === 'transit') {
    const params = routeParams(from, to, 'cost,polyline');
    await withTransitCity(params, ctx);
    const data = await amapRequest<any>('/v5/direction/transit/integrated', params, 'lbs');
    const t0 = (data?.route?.transits || [])[0];
    if (!t0) throw new NoRouteError('公交方案无结果');
    for (const seg of Array.isArray(t0.segments) ? t0.segments : []) {
      for (const st of Array.isArray(seg?.walking?.steps) ? seg.walking.steps : []) {
        appendPolyline(points, polylineText(st?.polyline));
      }
      for (const bl of Array.isArray(seg?.bus?.buslines) ? seg.bus.buslines : []) {
        appendPolyline(points, polylineText(bl?.polyline));
      }
      // railway 段（跨城火车）当前业务不涉及，略过其点串
    }
    distance = Number(t0.distance);
    seconds = Number(t0?.cost?.duration);
  } else {
    const endpoint = `/v5/direction/${mode === 'ebicycling' ? 'electrobike' : mode}`;
    const data = await amapRequest<any>(endpoint, routeParams(from, to, 'cost,polyline'), 'lbs');
    const path = (data?.route?.paths || [])[0];
    if (!path) throw new NoRouteError('路径规划无结果');
    for (const step of Array.isArray(path.steps) ? path.steps : []) {
      appendPolyline(points, polylineText(step?.polyline));
    }
    distance = Number(path.distance);
    seconds = pathDurationSeconds(path);
  }

  if (points.length === 0) throw new NoRouteError('路径规划无坐标');
  return {
    points,
    distance: Number.isFinite(distance) ? distance : 0,
    duration: Number.isFinite(seconds) ? Math.max(1, Math.round(seconds / 60)) : 1
  };
}

export interface RegeoHit {
  /** 区县名（approx 成员只显示到区县，R5 §5.7） */
  district: string;
  city?: string;
  province?: string;
}

/**
 * 逆地理编码（v3 geocode/regeo）→ 区县名。extensions=base 只取行政区；
 * 高德在直辖市/自治州场景下 district 或 city 可能为空数组，逐级回退 district → city → province。
 * 失败抛错由适配层切回/降级；本函数只做源内解析
 */
export async function amapRegeo(lat: number, lng: number): Promise<RegeoHit> {
  await amapLimiter.acquire();
  const body = await amapRequest<{ regeocode?: { addressComponent?: Record<string, any> } }>(
    '/v3/geocode/regeo',
    { location: fmt(lat, lng), extensions: 'base' },
    'lbs'
  );
  const c = (body.regeocode && body.regeocode.addressComponent) || {};
  const asText = (v: any): string => (typeof v === 'string' ? v.trim() : '');
  const province = asText(c.province);
  const city = asText(c.city);
  const district = String(asText(c.district) || city || province || '').trim();
  if (!district) throw new Error('逆地理编码无区县');
  return {
    district,
    city: city || undefined,
    province: province || undefined
  };
}
