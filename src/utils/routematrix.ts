// ============================================
// 路径距离矩阵 / 真实路线 polyline 统一适配层（主源腾讯 → 备源高德自动切换）
// 设计约定：腾讯矩阵按「计算次数」计量且并发按每秒对数计（个人开发者 5）——只发单对请求；
// 高德（Web 服务 v5 直调）为单对起终点——备源逐对请求（amapRouteSeg 内建 amapLimiter 限速）；
// 结果缓存（距离矩阵整体数组 / 真实路线点串）+ 同 key 请求去重降低配额消耗；
// 单接口当日配额耗尽后熔断（geoCache，接口×方式粒度）跳过该接口；
// 双源均失败：distanceMatrix 抛错由调用方静默降级（直线距离估算）；
// routePolyline 返回 null 由调用方降级；确定性无方案（双源均明确「无方案」）
// 写 24h 负缓存（geoCache.writeRouteNoResult），并经 routePolylineEx().noRoute 供降级判定
// ============================================
import {
  distanceMatrix as qqmapDistanceMatrix,
  routePolyline as qqmapRoutePolyline,
  isTencentNoRoute,
  type DistanceSeg
} from './qqmap';
import { amapRouteSeg, routePolyline as amapRoutePolyline } from './amap';
import {
  isTencentBlocked,
  isAmapBlocked,
  handleTencentError,
  handleAmapError,
  readRoute,
  writeRoute,
  writeRouteNoResult,
  NoRouteError,
  readMatrix,
  writeMatrix,
  withInFlight,
  type RouteMode
} from './geoCache';
import { haversineDistance } from './geo';
import { SEGMENT_MODE_RULES } from './constants';
import type { TravelStyle } from '../types';
import type { RoutePath } from './geoCache';

export type { DistanceSeg };
export type { RoutePath };
export type { RouteMode };

/** 路段方式标签 */
export const SEGMENT_MODE_LABEL: Record<RouteMode, string> = {
  walking: '步行',
  bicycling: '骑行',
  ebicycling: '电动车',
  transit: '公交',
  driving: '驾车'
};

/** 路段方式判定结果（细化设计 §5.1） */
export interface SegmentInfo {
  mode: RouteMode;
  /** 距离（米） */
  distance: number;
  /** 时长（分钟，选定方式） */
  duration: number;
  /** true = 数据缺失时直线估算，界面需可辨识 */
  estimated: boolean;
  /** 备选方式（仅行前且直线 ≥ altModeFromMeters 时计算） */
  alt?: { mode: RouteMode; duration: number };
  /** 非自驾且公交双源确定性无方案：已按地图服务细化设计 §5.7 降为驾车估算 */
  noTransit?: boolean;
}

/** 方式判定结果缓存（同 key 的并发去重） */
const decideInFlight = new Map<string, Promise<SegmentInfo[]>>();

/** 直线估算速度（米 / 分钟）：步行 80、驾车 500、骑行 / 公交等其他 200 */
const EST_SPEED_M_PER_MIN = { walking: 80, driving: 500, other: 200 } as const;

/** 指定方式直线耗时估算（公交无方案降驾车、方式判定缺失兜底共用同一速度口径） */
function estimateByMode(mode: RouteMode, meters: number): SegmentInfo {
  const speed =
    mode === 'walking'
      ? EST_SPEED_M_PER_MIN.walking
      : mode === 'driving'
        ? EST_SPEED_M_PER_MIN.driving
        : EST_SPEED_M_PER_MIN.other;
  return {
    mode,
    distance: meters,
    duration: Math.max(1, Math.round(meters / speed)),
    estimated: true
  };
}

/** 直线估算兜底：方式按直线距离粗分（非自驾 步行/骑行/公交；自驾 步行/驾车） */
function straightEstimate(style: TravelStyle, meters: number): SegmentInfo {
  let mode: RouteMode;
  if (style === 'self_drive') {
    mode = meters < SEGMENT_MODE_RULES.selfDrive.walkUnderMeters ? 'walking' : 'driving';
  } else if (meters <= 1500) {
    mode = 'walking';
  } else if (meters <= 5000) {
    mode = SEGMENT_MODE_RULES.carFree.rideMode;
  } else {
    mode = 'transit';
  }
  return estimateByMode(mode, meters);
}

/** 矩阵单对查询（失败返回 null，不抛错） */
async function matrixOne(
  mode: 'walking' | 'driving' | 'bicycling',
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): Promise<{ distance: number; duration: number } | null> {
  try {
    const segs = await distanceMatrix(mode, { lat: a.lat, lng: a.lng }, [{ lat: b.lat, lng: b.lng }]);
    if (segs[0]) return { distance: segs[0].distance, duration: segs[0].duration };
  } catch (e) {
    // 降级为估算
  }
  return null;
}

/** 腾讯矩阵 mode 扩展：bicycling 已支持；straight 用本地直线计算替代（零请求，实测 T3 straight 无 duration） */
async function decideOne(
  style: TravelStyle,
  a: { lat: number; lng: number; name?: string },
  b: { lat: number; lng: number; name?: string },
  ctx?: { city: string },
  withAlt?: boolean
): Promise<SegmentInfo> {
  const meters = haversineDistance(a.lat, a.lng, b.lat, b.lng);
  if (meters < SEGMENT_MODE_RULES.skipUnderMeters) {
    return { mode: 'walking', distance: 0, duration: 0, estimated: false };
  }
  // B2-4/N2：非自驾短段免矩阵——直线 < shortWalkMeters 直接步行直估并标 estimated
  // （500m 步行 6±2 分钟，R1 阈值 60min 余量充足；省生成/地图页的短段矩阵请求）
  if (style !== 'self_drive' && meters < SEGMENT_MODE_RULES.shortWalkMeters) {
    return {
      mode: 'walking',
      distance: meters,
      duration: Math.max(1, Math.round(meters / 80)),
      estimated: true
    };
  }

  if (style === 'self_drive') {
    if (meters < SEGMENT_MODE_RULES.selfDrive.walkUnderMeters) {
      const walk = await matrixOne('walking', a, b);
      if (walk) return { mode: 'walking', ...walk, estimated: false };
      const est = straightEstimate(style, meters);
      return { ...est, mode: 'walking' };
    }
    const drive = await matrixOne('driving', a, b);
    const base: SegmentInfo = drive
      ? { mode: 'driving', ...drive, estimated: false }
      : { ...straightEstimate(style, meters), mode: 'driving' };
    if (withAlt && meters >= SEGMENT_MODE_RULES.altModeFromMeters) {
      const altWalk = await matrixOne('walking', a, b);
      if (altWalk) base.alt = { mode: 'walking', duration: altWalk.duration };
    }
    return base;
  }

  // 非自驾：步行 → 骑行类 → 公交（细化设计 §5.1）
  const walk = await matrixOne('walking', a, b);
  if (walk && walk.duration <= SEGMENT_MODE_RULES.carFree.walkMaxMinutes) {
    const base: SegmentInfo = { mode: 'walking', ...walk, estimated: false };
    if (withAlt && meters >= SEGMENT_MODE_RULES.altModeFromMeters) {
      const altDrive = await matrixOne('driving', a, b);
      if (altDrive) base.alt = { mode: 'driving', duration: altDrive.duration };
    }
    return base;
  }
  if (SEGMENT_MODE_RULES.carFree.allowRide) {
    const ride = await matrixOne('bicycling', a, b);
    if (ride && ride.duration <= SEGMENT_MODE_RULES.carFree.rideMaxMinutes) {
      const base: SegmentInfo = {
        mode: SEGMENT_MODE_RULES.carFree.rideMode,
        ...ride,
        estimated: false
      };
      if (withAlt && meters >= SEGMENT_MODE_RULES.altModeFromMeters) {
        const altDrive = await matrixOne('driving', a, b);
        if (altDrive) base.alt = { mode: 'driving', duration: altDrive.duration };
      }
      return base;
    }
  }
  // 公交（direction transit；腾讯不需要城市参数，高德备源需要 ctx）
  const routeRes = await routePolylineEx(
    'transit',
    { lat: a.lat, lng: a.lng },
    { lat: b.lat, lng: b.lng },
    ctx
  );
  if (routeRes.path) {
    return {
      mode: 'transit',
      distance: routeRes.path.distance,
      duration: routeRes.path.duration,
      estimated: false
    };
  }
  if (routeRes.noRoute) {
    // spec §5.7：公交双源确定性无方案（腾讯 327/328/329/335 等、高德空方案）→ 降为驾车估算，
    // 标 noTransit 供列表「暂无公交方案」文案与 geoCheck notes（需打车/包车）使用
    return { ...estimateByMode('driving', meters), noTransit: true };
  }
  // 瞬态失败（网络 / 配额 / 单源未应答）：直线估算，方式按距离兜底，负缓存未写、可重试
  return straightEstimate(style, meters);
}

/**
 * 路段级出行方式判定（S6）：按实际路线时长细分，取代「直线 3km」阈值。
 * 非自驾：步行 ≤25 分钟 → 骑行类 ≤25 分钟 → 公交；自驾：直线 <300 米步行 → 驾车。
 * 数据缺失时直线估算并标记 estimated。
 */
export async function decideSegmentModes(
  style: TravelStyle,
  pts: { lat: number; lng: number; name?: string }[],
  ctx?: { city: string },
  opts?: { withAlt?: boolean }
): Promise<SegmentInfo[]> {
  if (pts.length < 2) return [];
  const key = `${style}:${ctx?.city || ''}:${opts?.withAlt ? 1 : 0}:${pts
    .map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`)
    .join('|')}`;
  const cached = decideInFlight.get(key);
  if (cached) return cached;
  const p = (async () => {
    const out: SegmentInfo[] = [];
    for (let i = 1; i < pts.length; i++) {
      out.push(await decideOne(style, pts[i - 1], pts[i], ctx, opts?.withAlt));
    }
    return out;
  })();
  decideInFlight.set(key, p);
  try {
    return await p;
  } finally {
    decideInFlight.delete(key);
  }
}

/** 坐标 5 位小数签名（缓存/去重 key 一致性） */
function coordSig(p: { lat: number; lng: number }): string {
  return `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
}

/**
 * 路径距离矩阵：from 单点 → to 单点（腾讯矩阵按「每秒计算的对数」计量，多终点直接抛错——见 qqmap.ts N8）；
 * 高德备源逐对请求。返回与 to 顺序一致的数组
 */
export async function distanceMatrix(
  mode: 'walking' | 'driving' | 'bicycling',
  from: { lat: number; lng: number },
  toList: { lat: number; lng: number }[]
): Promise<DistanceSeg[]> {
  const cached = readMatrix(mode, from, toList);
  if (cached) return cached;

  const dedupeKey = `matrix:${mode}:${coordSig(from)}->${toList.map(coordSig).join('|')}`;
  return withInFlight(dedupeKey, async () => {
    const again = readMatrix(mode, from, toList);
    if (again) return again;

    let segs: DistanceSeg[] | null = null;
    if (!isTencentBlocked('distance', mode)) {
      try {
        segs = await qqmapDistanceMatrix(mode, from, toList);
      } catch (e: any) {
        handleTencentError(e, 'distance', mode);
        console.warn(
          '[distanceMatrix] 腾讯源失败，切换高德:',
          mode,
          e?.message || String(e)
        );
      }
    } else {
      console.warn('[distanceMatrix] 腾讯源已熔断（distance', mode, '），跳过');
    }

    // 保持现有语义：腾讯失败后逐对切高德；高德任一失败即抛错由调用方降级
    if (!segs) {
      const out: DistanceSeg[] = [];
      for (const to of toList) {
        if (isAmapBlocked('lbs')) throw new Error('路径规划高德源已熔断（lbs 组）');
        try {
          const seg = await amapRouteSeg(mode, from, to);
          out.push({ distance: seg.distance, duration: seg.duration });
        } catch (e: any) {
          handleAmapError(e, 'lbs');
          console.warn(
            '[distanceMatrix] 高德源失败:',
            mode,
            e?.message || String(e)
          );
          throw e;
        }
      }
      segs = out;
    }

    writeMatrix(mode, from, toList, segs);
    return segs;
  });
}

/**
 * 真实路线 polyline 带原因：path 为 null 时，noRoute 表示「确定性无方案」——
 * 所有实际请求过的源都明确返回无方案（腾讯 QQMAP_NO_ROUTE_STATUS 数据类 / 高德 NoRouteError 空方案），
 * 此时可安全按 spec §5.7 降级（公交 → 驾车估算）；其余 null 均为瞬态（网络 / 配额 / 单源被熔断未应答）
 */
export async function routePolylineEx(
  mode: RouteMode,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  ctx?: { city: string }
): Promise<{ path: RoutePath | null; noRoute: boolean }> {
  const cached = readRoute(mode, from, to);
  if (cached) return { path: cached.hit, noRoute: cached.hit === null };

  const dedupeKey = `route:${mode}:${coordSig(from)}->${coordSig(to)}`;
  return withInFlight(dedupeKey, async () => {
    const again = readRoute(mode, from, to);
    if (again) return { path: again.hit, noRoute: again.hit === null };

    let path: RoutePath | null = null;
    let tencentAsked = false;
    let tencentNoRoute = false;
    let amapAsked = false;
    let amapNoRoute = false;

    if (!isTencentBlocked('direction', mode)) {
      tencentAsked = true;
      try {
        path = await qqmapRoutePolyline(mode, from, to);
      } catch (e: any) {
        handleTencentError(e, 'direction', mode);
        if (isTencentNoRoute(e)) {
          // 数据类确定性无方案：不 warn 刷屏（成败结论见末尾汇总 info），不重试
          tencentNoRoute = true;
        } else {
          console.warn(
            '[routePolyline] 腾讯源失败，切换高德:',
            mode,
            e?.message || String(e)
          );
        }
      }
    } else {
      console.warn('[routePolyline] 腾讯源已熔断（direction', mode, '），跳过');
    }

    if (!path && isAmapBlocked('lbs')) {
      console.warn('[routePolyline] 高德源已熔断（lbs 组），跳过:', mode);
    } else if (!path && mode === 'transit' && !ctx?.city) {
      // 高德公交需要 citycode（来自城市上下文），拿不到时不请求，按「暂无公交方案」降级
      console.warn('[routePolyline] 公交缺少城市上下文，跳过高德公交');
    } else if (!path) {
      amapAsked = true;
      try {
        path = await amapRoutePolyline(mode, from, to, ctx);
      } catch (e: any) {
        handleAmapError(e, 'lbs');
        if (e instanceof NoRouteError) {
          amapNoRoute = true;
        } else {
          console.warn(
            '[routePolyline] 高德源也失败:',
            mode,
            e?.message || String(e)
          );
        }
      }
    }

    if (path) {
      writeRoute(mode, from, to, path);
      return { path, noRoute: false };
    }

    // 确定性判定：所有实际请求过的源都明确「无方案」→ 降级安全；
    // 负缓存更严格——双源都实际请求且都确定性无方案才写 24h（单源未应答留待重试）
    const noRoute =
      (tencentAsked ? tencentNoRoute : true) && (amapAsked ? amapNoRoute : true);
    if (tencentAsked && amapAsked && tencentNoRoute && amapNoRoute) {
      writeRouteNoResult(mode, from, to);
      console.info(
        '[routePolyline] 双源确定性无方案，已负缓存 24h:',
        mode,
        `${coordSig(from)}->${coordSig(to)}`
      );
    }
    return { path: null, noRoute };
  });
}

/**
 * 真实路线 polyline：缓存（含无结果负缓存）优先 → 腾讯未熔断先试 → 失败切高德（未熔断）；
 * ctx 为可选城市上下文（高德公交 citycode 解析必需；无 ctx 的公交不请求高德，直接降级）；
 * 双源均失败返回 null（不抛错），调用方降级直线连线；确定性无方案语义见 routePolylineEx
 */
export async function routePolyline(
  mode: RouteMode,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  ctx?: { city: string }
): Promise<RoutePath | null> {
  const res = await routePolylineEx(mode, from, to, ctx);
  return res.path;
}
