// ============================================
// 地理工具：Haversine 距离、坐标投影
// ============================================

const EARTH_RADIUS_M = 6371000;

/**
 * Haversine 两点球面距离（米）
 */
export function haversineDistance(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/**
 * 打卡半径校验：是否已在打卡点（≤500m）
 */
export function isWithinCheckinRadius(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  radiusM = 500
): boolean {
  return haversineDistance(lat1, lng1, lat2, lng2) <= radiusM;
}

/**
 * 最近邻贪心排序（顺路优化，设计文档 §5）：
 * 输入坐标点列表与可选起点，返回排序后的**原下标顺序**
 * 未提供起点时以第一个点为起点；O(n²) 适合 ≤20 点
 */
export function nearestNeighborOrder(
  points: { lat: number; lng: number }[],
  start?: { lat: number; lng: number }
): number[] {
  if (points.length === 0) return [];
  const remaining = points.map((_, i) => i);
  const order: number[] = [];
  let cur = start || null;
  // 起点未指定时固定第一个点
  const first = cur ? null : remaining.shift();
  if (first != null) {
    order.push(first);
    cur = points[first];
  }
  while (remaining.length > 0) {
    let best = 0;
    let bestDist = Infinity;
    for (let k = 0; k < remaining.length; k++) {
      const p = points[remaining[k]];
      const d = cur ? haversineDistance(cur.lat, cur.lng, p.lat, p.lng) : 0;
      if (d < bestDist) {
        bestDist = d;
        best = k;
      }
    }
    const next = remaining.splice(best, 1)[0];
    order.push(next);
    cur = points[next];
  }
  return order;
}

/**
 * 开放路径 2-opt 局部优化（B2-2，补全设计文档 §5.3 S6 承诺）：
 * 在直线代价上反复反转子段 [i..j] 消除路径交叉，直至无改进（≤20 点毫秒级，零配额）。
 * 起点固定为 order[0]（承接上一时段末点的语义由调用方将其排在首位表达）。
 */
export function twoOptImproveOrder(
  points: { lat: number; lng: number }[],
  order: number[],
  maxRounds = 50
): number[] {
  if (order.length < 3) return order.slice();
  const dist = (a: number, b: number) =>
    haversineDistance(points[a].lat, points[a].lng, points[b].lat, points[b].lng);
  const cur = order.slice();
  for (let round = 0; round < maxRounds; round++) {
    let improved = false;
    for (let i = 1; i < cur.length - 1; i++) {
      for (let j = i + 1; j < cur.length; j++) {
        // 反转 [i..j]：比较新边 (cur[i-1],cur[j]) 与旧边 (cur[i-1],cur[i])，含尾边变化
        const a = cur[i - 1];
        const b = cur[i];
        const c = cur[j];
        const tail = j + 1 < cur.length ? cur[j + 1] : -1;
        const oldCost = dist(a, b) + (tail >= 0 ? dist(c, tail) : 0);
        const newCost = dist(a, c) + (tail >= 0 ? dist(b, tail) : 0);
        if (newCost + 1e-9 < oldCost) {
          let lo = i;
          let hi = j;
          while (lo < hi) {
            const t = cur[lo];
            cur[lo] = cur[hi];
            cur[hi] = t;
            lo++;
            hi--;
          }
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return cur;
}

/**
 * 折线抽稀：等间隔抽样并严格保留首尾，控制 polyline 点数（真实路线点串可达数千）
 */
export function simplifyPath<T extends { latitude: number; longitude: number }>(
  points: T[],
  maxPoints = 280
): T[] {
  if (points.length <= maxPoints || maxPoints < 2) return points;
  const step = (points.length - 1) / (maxPoints - 1);
  const out: T[] = [];
  for (let i = 0; i < maxPoints; i++) {
    out.push(points[Math.round(i * step)]);
  }
  // 浮点取整兜底：保证首尾点不被抽样偏移
  out[0] = points[0];
  out[out.length - 1] = points[points.length - 1];
  return out;
}

/**
 * 打卡坐标投影到画布坐标（等距圆柱近似，用于活点地图）
 * 输入点集与画布尺寸，返回 0-1 归一化坐标 + 包围盒
 */
export interface ProjectedPoint {
  x: number;
  y: number;
  lat: number;
  lng: number;
}

export function projectPoints(
  points: { lat: number; lng: number }[],
  padding = 0.12
): { projected: ProjectedPoint[]; widthRatio: number; heightRatio: number } {
  if (points.length === 0) {
    return { projected: [], widthRatio: 1, heightRatio: 1 };
  }
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  // 包围盒 + padding
  const latSpan = Math.max(maxLat - minLat, 0.001);
  const lngSpan = Math.max(maxLng - minLng, 0.001);
  const padLat = latSpan * padding;
  const padLng = lngSpan * padding;
  const loLat = minLat - padLat;
  const hiLat = maxLat + padLat;
  const loLng = minLng - padLng;
  const hiLng = maxLng + padLng;
  const spanLat = hiLat - loLat;
  const spanLng = hiLng - loLng;
  const projected = points.map((p) => ({
    x: (p.lng - loLng) / spanLng,
    y: 1 - (p.lat - loLat) / spanLat, // 纬度向上
    lat: p.lat,
    lng: p.lng
  }));
  return { projected, widthRatio: spanLng, heightRatio: spanLat };
}
