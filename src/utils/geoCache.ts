// ============================================
// 地图服务数据层公共设施：日配额熔断 + 结果缓存 + 请求去重
// 背景：腾讯/高德日配额有限（腾讯 status 121、高德配额类错误），
// POI 坐标与路线结果短期稳定 → 本地缓存显著降低真实调用量；
// 当日配额耗尽后熔断该源，避免全天持续发起注定失败的请求；
// storage 异常一律静默降级（不阻断地图功能）
// ============================================
import Taro from '@tarojs/taro';
import type { PlaceHit } from './qqmap';

export type MapSource = 'tencent' | 'amap';

/** 真实路线（统一结构，供 qqmap/amap/routematrix 共用） */
export interface RoutePath {
  points: { latitude: number; longitude: number }[];
  /** 距离（米） */
  distance: number;
  /** 时长（分钟） */
  duration: number;
  /** 公交换乘摘要（线路名序列；仅 transit 方式） */
  transit?: { lines: string[] };
}

/** 路段级出行方式（与地图接口 mode 对齐；ebicycling 在高德侧映射为 electrobike 端点） */
export type RouteMode = 'driving' | 'walking' | 'bicycling' | 'ebicycling' | 'transit';

/**
 * 确定性「无路线」业务错误：源明确返回无方案（高德空方案；腾讯 3xx 数据类状态码由
 * QQMAP_NO_ROUTE_STATUS 判定），区别于网络 / 配额 / 鉴权类瞬态失败（AmapApiError、
 * err.network、status 121/113）。供 routematrix 做 §5.7 降级判定与无结果负缓存
 */
export class NoRouteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NoRouteError';
  }
}

/** 路径距离分段（与 DistanceSeg 结构一致，避免循环依赖不回引 routematrix） */
export interface MatrixSeg {
  /** 距离（米） */
  distance: number;
  /** 时长（分钟） */
  duration: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const COORD_TTL_MS = DAY_MS;
const ROUTE_TTL_MS = 3 * DAY_MS;
/** 无结果负缓存 24h（仅双源确定性无方案写入，见 writeRouteNoResult） */
const ROUTE_NEG_TTL_MS = DAY_MS;
const MATRIX_TTL_MS = 3 * DAY_MS;
const ROUTE_INDEX_KEY = 'route:__index';
const ROUTE_INDEX_MAX = 80;
const MATRIX_INDEX_KEY = 'matrix:__index';
const MATRIX_INDEX_MAX = 200;
const ROUTE_POINT_MAX = 400;

// ---------- storage 封装（全部 try/catch 静默降级） ----------

function readStore<T>(key: string): T | null {
  try {
    const v = Taro.getStorageSync(key);
    return v === '' || v === undefined || v === null ? null : (v as T);
  } catch (e) {
    return null;
  }
}

function writeStore(key: string, value: unknown): void {
  try {
    Taro.setStorageSync(key, value);
  } catch (e) {
    // 存储满/不可用：静默降级为无缓存
  }
}

function removeStore(key: string): void {
  try {
    Taro.removeStorageSync(key);
  } catch (e) {
    // ignore
  }
}

/** 本地时区的 yyyyMMdd */
function todayKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

// ---------- 日配额熔断（v2：接口 × 方式 粒度） ----------

/** 腾讯接口族（与控制台配额项一一对应） */
export type QuotaApi =
  | 'place.search'
  | 'place.suggestion'
  | 'distance'
  | 'direction'
  | 'district'
  | 'geocoder'
  | 'weather';

/** 高德服务组（配额按组共享计量：基础搜索 / 基础 LBS / 天气） */
export type AmapGroup = 'search' | 'lbs' | 'weather';

/** 熔断类别：daily=当日额度耗尽（次日恢复）；unauthorized=未授权（跨日持续）；permanent=配置异常 */
type QuotaKind = 'daily' | 'unauthorized' | 'permanent';

/** 熔断记录（落盘供调试） */
interface QuotaState {
  source: MapSource;
  api: string;
  mode?: string;
  status?: number;
  reason?: string;
  at: number;
  kind: QuotaKind;
}

const QUOTA_V2_PREFIX = 'quota:v2';

// ---------- 熔断态内存 memo（B2-5/N5：isTencentBlocked/isAmapBlocked 高频调用免重复 storage 同步读） ----------

const blockedMemo = new Map<string, { at: number; blocked: boolean }>();
const BLOCKED_MEMO_TTL_MS = 5000;
/** 旧版 quota key 的惰性迁移只跑一次（原先每次 isBlocked 调用都会读一次旧 key） */
const migratedSources = new Set<MapSource>();

function memoGet(key: string): boolean | undefined {
  const m = blockedMemo.get(key);
  if (!m) return undefined;
  if (Date.now() - m.at >= BLOCKED_MEMO_TTL_MS) {
    blockedMemo.delete(key);
    return undefined;
  }
  return m.blocked;
}

function memoSet(key: string, blocked: boolean): void {
  blockedMemo.set(key, { at: Date.now(), blocked });
}

function quotaToken(kind: QuotaKind): string {
  return kind === 'daily' ? todayKey() : kind;
}

function tencentQuotaKey(api: QuotaApi, mode: string | undefined, kind: QuotaKind): string {
  return `${QUOTA_V2_PREFIX}:tencent:${api}${mode ? `:${mode}` : ''}:${quotaToken(kind)}`;
}

function amapQuotaKey(group: AmapGroup, kind: QuotaKind): string {
  return `${QUOTA_V2_PREFIX}:amap:${group}:${quotaToken(kind)}`;
}

function writeQuotaState(state: QuotaState, key: string): void {
  writeStore(key, state);
  // B2-5/N5：熔断写入即刻失效内存 memo（下次 isXxxBlocked 立即读到新状态）
  blockedMemo.clear();
  console.warn(
    `[geoCache] 熔断: ${state.source} ${state.api}${state.mode ? ` ${state.mode}` : ''} ${state.kind} (status=${state.status ?? '-'}) ${state.reason || ''}`
  );
}

/** 迁移旧版源级熔断 key（quota:{source}:{date}）→ 按接口 × 方式写入后删除 */
function migrateLegacyQuota(source: MapSource): void {
  const legacyKey = `quota:${source}:${todayKey()}`;
  if (readStore(legacyKey) === null) return;
  removeStore(legacyKey);
  console.warn('[geoCache] 迁移旧版熔断 key → v2（按接口×方式写入）:', source);
  const at = Date.now();
  if (source === 'tencent') {
    const entries: [QuotaApi, string | undefined][] = [
      ['place.search', undefined],
      ['place.suggestion', undefined],
      ['distance', 'walking'],
      ['distance', 'driving'],
      ['direction', 'walking'],
      ['direction', 'driving']
    ];
    entries.forEach(([api, mode]) =>
      writeStore(tencentQuotaKey(api, mode, 'daily'), {
        source,
        api,
        mode,
        status: 121,
        reason: '旧版源级熔断迁移',
        at,
        kind: 'daily'
      } satisfies QuotaState)
    );
  } else {
    (['search', 'lbs'] as AmapGroup[]).forEach((group) =>
      writeStore(amapQuotaKey(group, 'daily'), {
        source,
        api: group,
        reason: '旧版源级熔断迁移',
        at,
        kind: 'daily'
      } satisfies QuotaState)
    );
  }
}

// 同接口连续超时的内存冷却（不落盘）：连续 3 次超时 → 5 分钟内不再请求
const TIMEOUT_STREAK_LIMIT = 3;
const TIMEOUT_COOLDOWN_MS = 5 * 60 * 1000;
const timeoutStreak = new Map<string, { count: number; cooldownUntil: number }>();

function timeoutKey(api: string, mode?: string): string {
  return `tencent:${api}:${mode || ''}`;
}

/** 网络超时上报（qqmap 请求失败且为超时时调用；成功时 noteSourceSuccess 清零） */
export function noteSourceTimeout(api: string, mode?: string): void {
  const key = timeoutKey(api, mode);
  const s = timeoutStreak.get(key) || { count: 0, cooldownUntil: 0 };
  if (s.cooldownUntil > Date.now()) return;
  s.count += 1;
  if (s.count >= TIMEOUT_STREAK_LIMIT) {
    s.cooldownUntil = Date.now() + TIMEOUT_COOLDOWN_MS;
    s.count = 0;
    console.warn(`[geoCache] 连续 ${TIMEOUT_STREAK_LIMIT} 次超时，5 分钟内跳过: ${key}`);
  }
  timeoutStreak.set(key, s);
  // B2-5/N5：超时状态变化即刻失效对应 memo（冷却启动/计数变化会影响 isBlocked 结果）
  blockedMemo.delete(`t:${api}:${mode || ''}`);
}

/** 请求成功上报：清零超时计数 */
export function noteSourceSuccess(api: string, mode?: string): void {
  timeoutStreak.delete(timeoutKey(api, mode));
  blockedMemo.delete(`t:${api}:${mode || ''}`);
}

/** 腾讯某「接口 × 方式」是否已熔断（当日 / 跨日 / 超时冷却；B2-5：结果内存 memo 5s） */
export function isTencentBlocked(api: QuotaApi, mode?: string): boolean {
  const memoKey = `t:${api}:${mode || ''}`;
  const memo = memoGet(memoKey);
  if (memo !== undefined) return memo;
  if (!migratedSources.has('tencent')) {
    migrateLegacyQuota('tencent');
    migratedSources.add('tencent');
  }
  const blocked =
    readStore(tencentQuotaKey(api, mode, 'daily')) !== null ||
    readStore(tencentQuotaKey(api, mode, 'unauthorized')) !== null ||
    readStore(tencentQuotaKey(api, mode, 'permanent')) !== null;
  const s = timeoutStreak.get(timeoutKey(api, mode));
  const result = blocked || !!(s && s.cooldownUntil > Date.now());
  memoSet(memoKey, result);
  return result;
}

/** 高德某服务组是否已熔断（判定来源 S4 切换为 infocode 查表；B2-5：结果内存 memo 5s） */
export function isAmapBlocked(group: AmapGroup): boolean {
  const memoKey = `a:${group}`;
  const memo = memoGet(memoKey);
  if (memo !== undefined) return memo;
  if (!migratedSources.has('amap')) {
    migrateLegacyQuota('amap');
    migratedSources.add('amap');
  }
  const result =
    readStore(amapQuotaKey(group, 'daily')) !== null ||
    readStore(amapQuotaKey(group, 'unauthorized')) !== null ||
    readStore(amapQuotaKey(group, 'permanent')) !== null;
  memoSet(memoKey, result);
  return result;
}

/**
 * 腾讯错误处置决策表：
 * 121 → 当日熔断；113 → 未授权跨日；120 / 5xx / 数据类（3xx）/ 网络失败 → 不熔断。
 * 返回 true 表示已标记熔断。
 */
export function handleTencentError(e: any, api: QuotaApi, mode?: string): boolean {
  const status = e?.status;
  if (status === 121) {
    writeQuotaState(
      {
        source: 'tencent',
        api,
        mode,
        status,
        reason: String(e?.message || ''),
        at: Date.now(),
        kind: 'daily'
      },
      tencentQuotaKey(api, mode, 'daily')
    );
    return true;
  }
  if (status === 113) {
    writeQuotaState(
      {
        source: 'tencent',
        api,
        mode,
        status,
        reason: '此功能未被授权',
        at: Date.now(),
        kind: 'unauthorized'
      },
      tencentQuotaKey(api, mode, 'unauthorized')
    );
    return true;
  }
  return false;
}

/**
 * 高德错误处置（S4 起：amapRequest 抛出带 infocode 的 AmapApiError，按表判定）：
 * 10003/10044 → 该服务组当日熔断；40000 → permanent；10002/10012 → unauthorized（跨日）；
 * 10009 → 整源（两组）permanent；10021 系 QPS/频率类 → 瞬时失败不熔断（请求层已退避重试）。
 * 返回 true 表示已标记熔断。
 */
export function handleAmapError(e: any, group: AmapGroup): boolean {
  const infocode = String(e?.infocode ?? '');
  if (!infocode) return false;
  if (TRANSIENT_AMAP_INFOCODES.includes(infocode)) return false;
  if (infocode === '10003' || infocode === '10044') {
    writeQuotaState(
      { source: 'amap', api: group, status: undefined, reason: `infocode ${infocode}`, at: Date.now(), kind: 'daily' },
      amapQuotaKey(group, 'daily')
    );
    return true;
  }
  if (infocode === '40000') {
    writeQuotaState(
      { source: 'amap', api: group, reason: `infocode ${infocode} 余额耗尽`, at: Date.now(), kind: 'permanent' },
      amapQuotaKey(group, 'permanent')
    );
    return true;
  }
  if (infocode === '10002' || infocode === '10012') {
    writeQuotaState(
      { source: 'amap', api: group, reason: `infocode ${infocode} 无服务权限`, at: Date.now(), kind: 'unauthorized' },
      amapQuotaKey(group, 'unauthorized')
    );
    return true;
  }
  if (infocode === '10009') {
    // Key 与平台不符（整源配置错误）：两组都标 permanent
    (['search', 'lbs'] as AmapGroup[]).forEach((g) =>
      writeQuotaState(
        { source: 'amap', api: g, reason: 'infocode 10009 Key 平台不匹配', at: Date.now(), kind: 'permanent' },
        amapQuotaKey(g, 'permanent')
      )
    );
    return true;
  }
  return false;
}

/** QPS / 频率类瞬时 infocode（不熔断） */
const TRANSIENT_AMAP_INFOCODES = ['10021', '10020', '10019', '10014', '10004', '10015'];

// ---------- 高德搜索日预算（基础搜索个人月配额 5,000 ≈ 166/日，腾讯搜索熔断时兜底防打爆） ----------

const AMAP_SEARCH_DAILY_BUDGET = 120;

/** 搜索日预算是否已用尽（用尽后不再请求高德搜索，走本地兜底） */
export function amapSearchBudgetExceeded(): boolean {
  const v = readStore<{ count: number }>(`amap:search:${todayKey()}`);
  return !!v && v.count >= AMAP_SEARCH_DAILY_BUDGET;
}

/** 记一次高德搜索消耗（仅在实际发起请求前调用） */
export function consumeAmapSearchBudget(): void {
  const key = `amap:search:${todayKey()}`;
  const v = readStore<{ count: number }>(key) || { count: 0 };
  v.count += 1;
  writeStore(key, v);
  if (v.count === AMAP_SEARCH_DAILY_BUDGET) {
    console.warn(`[geoCache] 高德搜索日预算已用满 ${AMAP_SEARCH_DAILY_BUDGET} 次，今日不再请求高德搜索`);
  }
}

/** 清除熔断（供调试）：清旧 key 与全部已知 v2 组合 */
export function clearQuotaBlocked(source?: MapSource): void {
  const tencentEntries: [QuotaApi, string | undefined][] = [
    ['place.search', undefined],
    ['place.suggestion', undefined],
    ['geocoder', undefined],
    ['distance', 'walking'],
    ['distance', 'driving'],
    ['direction', 'walking'],
    ['direction', 'driving'],
    ['district', undefined]
  ];
  const amapGroups: AmapGroup[] = ['search', 'lbs', 'weather'];
  const kinds: QuotaKind[] = ['daily', 'unauthorized', 'permanent'];
  const sources: MapSource[] = source ? [source] : ['tencent', 'amap'];
  sources.forEach((s) => {
    removeStore(`quota:${s}:${todayKey()}`);
    if (s === 'tencent') {
      tencentEntries.forEach(([api, mode]) =>
        kinds.forEach((k) => removeStore(tencentQuotaKey(api, mode, k)))
      );
    } else {
      amapGroups.forEach((g) => kinds.forEach((k) => removeStore(amapQuotaKey(g, k))));
    }
  });
}

// ---------- 坐标缓存 ----------

/** 关键词归一化：trim + 连续空白折叠 + 小写 */
export function normalizeKeyword(keyword: string): string {
  return String(keyword || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function coordKey(city: string, keyword: string): string {
  return `geo:${city}:${normalizeKeyword(keyword)}`;
}

/**
 * 读坐标缓存：未命中返回 null；命中返回 { hit }（hit === null 为负缓存）
 */
export function readCoord(city: string, keyword: string): { hit: PlaceHit | null } | null {
  const key = coordKey(city, keyword);
  const v = readStore<{ hit: PlaceHit | null; at: number }>(key);
  if (!v || typeof v.at !== 'number') return null;
  if (Date.now() - v.at > COORD_TTL_MS) {
    removeStore(key);
    return null;
  }
  return { hit: v.hit ?? null };
}

/** 写坐标缓存（hit 传 null 表示确定性无结果的负缓存） */
export function writeCoord(city: string, keyword: string, hit: PlaceHit | null): void {
  writeStore(coordKey(city, keyword), { hit: hit ?? null, at: Date.now() });
}

// ---------- 逆地址解析缓存（approx 成员区县名，24h；仅正结果） ----------

const REGEO_TTL_MS = DAY_MS;

function regeoKey(lat: number, lng: number): string {
  return `regeo:${round5(lat)},${round5(lng)}`;
}

/** 读逆地址解析缓存（区县名；未命中 / 过期 / 空返回 null） */
export function readRegeo(lat: number, lng: number): string | null {
  const key = regeoKey(lat, lng);
  const v = readStore<{ district: string; at: number }>(key);
  if (!v || typeof v.at !== 'number' || !v.district) return null;
  if (Date.now() - v.at > REGEO_TTL_MS) {
    removeStore(key);
    return null;
  }
  return v.district;
}

/** 写逆地址解析缓存（仅正结果；确定性「无区县」不缓存，下次重试） */
export function writeRegeo(lat: number, lng: number, district: string): void {
  const name = String(district || '').trim();
  if (!name) return;
  writeStore(regeoKey(lat, lng), { district: name, at: Date.now() });
}

// ---------- 路线缓存 ----------

function round5(n: number): string {
  return Number(n).toFixed(5);
}

function routeKey(
  mode: RouteMode,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): string {
  return `route:${mode}:${round5(from.lat)},${round5(from.lng)}->${round5(to.lat)},${round5(to.lng)}`;
}

/** 点串超限时按等间隔抽样（保留首尾） */
function downsamplePoints(
  points: { latitude: number; longitude: number }[]
): { latitude: number; longitude: number }[] {
  const n = points.length;
  if (n <= ROUTE_POINT_MAX) return points;
  const out: { latitude: number; longitude: number }[] = [];
  for (let i = 0; i < ROUTE_POINT_MAX; i++) {
    const idx = Math.round((i * (n - 1)) / (ROUTE_POINT_MAX - 1));
    out.push(points[idx]);
  }
  return out;
}

/**
 * 维护最近写入 key 列表（超出上限淘汰最旧并删 key），避免 storage 膨胀。
 * 路线与矩阵分开计数：矩阵条目小且多，共用一个上限会把刚写入的路线挤掉
 * （一次 18 点行程 = 17 条路线 + 20 余条矩阵，共用 30 的上限时路线只剩 3 条）
 */
function touchIndex(indexKey: string, key: string, max: number): void {
  const list = readStore<string[]>(indexKey) || [];
  const next = list.filter((k) => k !== key);
  next.push(key);
  while (next.length > max) {
    const old = next.shift();
    if (old) removeStore(old);
  }
  writeStore(indexKey, next);
}

/**
 * 读路线缓存：未命中 / 过期返回 null；命中返回 { hit }（hit === null 为无结果负缓存）
 */
export function readRoute(
  mode: RouteMode,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): { hit: RoutePath | null } | null {
  const key = routeKey(mode, from, to);
  const v = readStore<{ path: RoutePath | null; at: number; negative?: boolean }>(key);
  if (!v || typeof v.at !== 'number') return null;
  const ttl = v.negative ? ROUTE_NEG_TTL_MS : ROUTE_TTL_MS;
  if (Date.now() - v.at > ttl) {
    removeStore(key);
    return null;
  }
  return { hit: v.path || null };
}

/** 写路线缓存（仅正结果；path 为 null 属网络 / 配额等瞬态失败，不缓存） */
export function writeRoute(
  mode: RouteMode,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  path: RoutePath | null
): void {
  if (!path) return;
  const key = routeKey(mode, from, to);
  const slim: RoutePath = {
    points: downsamplePoints(path.points),
    distance: path.distance,
    duration: path.duration,
    transit: path.transit
  };
  writeStore(key, { path: slim, at: Date.now() });
  touchIndex(ROUTE_INDEX_KEY, key, ROUTE_INDEX_MAX);
}

/**
 * 写无结果负缓存（24h）：仅双源都实际请求且都给出确定性「无方案」时调用
 * （腾讯 QQMAP_NO_ROUTE_STATUS 数据类状态、高德 NoRouteError 空方案）；
 * 网络 / 配额 / 鉴权等瞬态失败或单源未应答不缓存，留待下次重试
 */
export function writeRouteNoResult(
  mode: RouteMode,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): void {
  const key = routeKey(mode, from, to);
  writeStore(key, { path: null, at: Date.now(), negative: true });
  touchIndex(ROUTE_INDEX_KEY, key, ROUTE_INDEX_MAX);
}

// ---------- 距离矩阵缓存（整体数组） ----------

function matrixKey(
  mode: RouteMode,
  from: { lat: number; lng: number },
  toList: { lat: number; lng: number }[]
): string {
  const fromStr = `${round5(from.lat)},${round5(from.lng)}`;
  const toStr = toList.map((p) => `${round5(p.lat)},${round5(p.lng)}`).join('|');
  return `matrix:${mode}:${fromStr}->${toStr}`;
}

/** 读距离矩阵缓存：未命中/过期返回 null */
export function readMatrix(
  mode: RouteMode,
  from: { lat: number; lng: number },
  toList: { lat: number; lng: number }[]
): MatrixSeg[] | null {
  const key = matrixKey(mode, from, toList);
  const v = readStore<{ segs: MatrixSeg[] | null; at: number }>(key);
  if (!v || typeof v.at !== 'number' || !Array.isArray(v.segs)) return null;
  if (Date.now() - v.at > MATRIX_TTL_MS) {
    removeStore(key);
    return null;
  }
  return v.segs;
}

/** 写距离矩阵缓存 */
export function writeMatrix(
  mode: RouteMode,
  from: { lat: number; lng: number },
  toList: { lat: number; lng: number }[],
  segs: MatrixSeg[]
): void {
  if (!Array.isArray(segs) || segs.length === 0) return;
  const key = matrixKey(mode, from, toList);
  writeStore(key, { segs, at: Date.now() });
  touchIndex(MATRIX_INDEX_KEY, key, MATRIX_INDEX_MAX);
}

// ---------- 请求去重 ----------

const inflight = new Map<string, Promise<any>>();

/**
 * 同 key 并发请求复用同一 Promise；finally 清理（失败不缓存 Promise）
 */
export function withInFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;
  const p = fn().finally(() => {
    if (inflight.get(key) === p) inflight.delete(key);
  });
  inflight.set(key, p);
  return p;
}
