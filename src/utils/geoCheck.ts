// ============================================
// 可达性校验与程序化重排（S5 近似版）：
// R1 相邻路段时长上限 / R2 同日区县 / R3 日移动合计 / R4 日内包围盒 / R5 顺序合理性
// 近似口径：R1/R3 的矩阵按出行方式取步行（car_free）或驾车（self_drive）——
// 骑行/公交的完整路段判定在 S6 的 decideSegmentModes 落地后切换；
// S5 只做 R5 重排修复 + 违规标注（剔除/替换在 S8/S9 的修复闭环处理）
// ============================================
import { haversineDistance, nearestNeighborOrder, twoOptImproveOrder } from './geo';
import { distanceMatrix, decideSegmentModes, SEGMENT_MODE_LABEL, type SegmentInfo } from './routematrix';
import { SEGMENT_MODE_RULES } from './constants';
import type { CityGeoContext, DistrictInfo, GuideDay, TravelStyle } from '../types';

export interface GeoViolation {
  dayIndex: number;
  rule: 'R1' | 'R2' | 'R3' | 'R4' | 'R5';
  detail: string;
  /** R1：超限路段索引（pts[i]→pts[i+1] 的 i） */
  segIndex?: number;
  /** R1/R3：建议替换/剔除的点位索引（距当日中心更远者） */
  farIndex?: number;
}

export interface GeoCheckResult {
  days: GuideDay[];
  violationsBefore: number;
  violationsAfter: number;
  notes: string[];
  estimated: boolean;
  /** 结构化违规（S9 程序化修复用：R1 带路段索引，R1/R3 带建议替换/剔除点索引） */
  structured: GeoViolation[];
}

/** 当日点位重心（R1/R3 的「较远点」判定基准） */
function centroidOf(pts: DayPt[]): { lat: number; lng: number } {
  const lat = pts.reduce((a, p) => a + p.lat, 0) / pts.length;
  const lng = pts.reduce((a, p) => a + p.lng, 0) / pts.length;
  return { lat, lng };
}

interface DayPt {
  name: string;
  lat: number;
  lng: number;
}

function rulesFor(style: TravelStyle) {
  return style === 'self_drive' ? SEGMENT_MODE_RULES.selfDrive : SEGMENT_MODE_RULES.carFree;
}

/** 点位归属区县：取最近区县中心（近似，区县边界不做多边形判定） */
function nearestDistrict(pt: DayPt, geo: CityGeoContext): DistrictInfo | null {
  let best: DistrictInfo | null = null;
  let bestDist = Infinity;
  for (const d of geo.districts) {
    const dist = haversineDistance(pt.lat, pt.lng, d.lat, d.lng);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

const pairMinutesCache = new Map<string, { minutes: number; estimated: boolean; mode: string }>();

/** 相邻点对耗时（按出行方式选矩阵；失败退回直线估算并标记 estimated） */
async function pairMinutes(
  style: TravelStyle,
  a: DayPt,
  b: DayPt
): Promise<{ minutes: number; estimated: boolean; mode: string }> {
  const key = `${style}:${a.lat.toFixed(5)},${a.lng.toFixed(5)}->${b.lat.toFixed(5)},${b.lng.toFixed(5)}`;
  const cached = pairMinutesCache.get(key);
  if (cached) return cached;
  const mode = style === 'self_drive' ? 'driving' : 'walking';
  let out: { minutes: number; estimated: boolean; mode: string };
  try {
    const segs = await distanceMatrix(
      style === 'self_drive' ? 'driving' : 'walking',
      { lat: a.lat, lng: a.lng },
      [{ lat: b.lat, lng: b.lng }]
    );
    if (segs[0]) {
      out = { minutes: segs[0].duration, estimated: false, mode };
    } else {
      throw new Error('empty');
    }
  } catch (e) {
    const meters = haversineDistance(a.lat, a.lng, b.lat, b.lng);
    out = {
      minutes: Math.max(1, Math.round(meters / (style === 'self_drive' ? 500 : 80))),
      estimated: true,
      mode
    };
  }
  pairMinutesCache.set(key, out);
  return out;
}

function bboxDiagKm(pts: DayPt[]): number {
  const lats = pts.map((p) => p.lat);
  const lngs = pts.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  return haversineDistance(minLat, minLng, maxLat, maxLng) / 1000;
}

/**
 * 对整份攻略做地理校验与 R5 重排。
 * 输入 days 已含坐标（verifyGuideCoords 之后调用）；返回带 geoViolations / travelSummary 的天数组。
 * S6 起 R1/R3/R4 摘要使用 decideSegmentModes 的完整路段判定（步行/骑行/公交/驾车）；
 * R5 重排仍用步行/驾车矩阵近似（顺序优化对比已足够，避免逐段二次请求）。
 */
export async function runGeoCheck(
  days: GuideDay[],
  style: TravelStyle,
  geo: CityGeoContext | null,
  ctx?: { city: string }
): Promise<GeoCheckResult> {
  const rules = rulesFor(style);
  const notes: string[] = [];
  const structured: GeoViolation[] = [];
  let violationsBefore = 0;
  let violationsAfter = 0;
  let estimatedAny = false;
  const outDays: GuideDay[] = [];
  // 跨天索引对齐：structured 的 dayIndex 用原始 day.dayIndex
  const dayIndexBase = new Map<GuideDay, number>();
  days.forEach((d) => dayIndexBase.set(d, d.dayIndex));

  for (const day of days) {
    const pts: DayPt[] = [];
    for (const slot of day.slots) {
      for (const it of slot.items) {
        if (typeof it.lat === 'number' && typeof it.lng === 'number') {
          pts.push({ name: it.poiName, lat: it.lat, lng: it.lng });
        }
      }
    }
    const violations: string[] = [];
    let summaryMinutes = 0;
    let dayEstimated = false;
    let summaryModes: string[] = [];

    if (pts.length >= 2) {
      // R4 日内包围盒对角线
      const diagKm = bboxDiagKm(pts);
      if (diagKm > rules.bboxMaxKm) {
        violations.push(`R4 日内直线跨度约 ${diagKm.toFixed(1)} 公里（建议 ≤ ${rules.bboxMaxKm}）`);
      }

      // R2 同日区县（有区县数据时）：任意两区县中心距超阈值
      if (geo && geo.districts.length > 0) {
        const used: DistrictInfo[] = [];
        for (const p of pts) {
          const d = nearestDistrict(p, geo);
          if (d && !used.some((u) => u.adcode === d.adcode)) used.push(d);
        }
        if (used.length > 1) {
          let maxKm = 0;
          let pairName = '';
          for (let i = 0; i < used.length; i++) {
            for (let j = i + 1; j < used.length; j++) {
              const km =
                haversineDistance(used[i].lat, used[i].lng, used[j].lat, used[j].lng) / 1000;
              if (km > maxKm) {
                maxKm = km;
                pairName = `${used[i].name}↔${used[j].name}`;
              }
            }
          }
          if (maxKm > rules.districtMaxKm) {
            violations.push(
              `R2 跨区县 ${pairName}（中心距约 ${maxKm.toFixed(0)} 公里，建议 ≤ ${rules.districtMaxKm}）`
            );
          }
        }
      }

      // R1 / R3：相邻段耗时（S6 完整版：按出行方式逐段判定，缺数据直线估算）
      let segInfos: SegmentInfo[] = [];
      try {
        segInfos = await decideSegmentModes(style, pts, ctx);
      } catch (e: any) {
        console.error('[geoCheck] decideSegmentModes 失败，本日跳过路段校验:', e?.message || String(e));
      }
      if (segInfos.length) {
        const centroid = centroidOf(pts);
        const noTransitLegs: string[] = [];
        for (let i = 0; i < segInfos.length; i++) {
          const si = segInfos[i];
          if (si.duration <= 0) continue; // 重合段
          if (si.estimated) dayEstimated = true;
          if (si.noTransit) {
            // 公交双源确定性无方案（routematrix §5.7 降为驾车估算）：notes 提示需打车/包车
            noTransitLegs.push(`${pts[i].name}→${pts[i + 1].name}`);
          }
          if (si.duration > rules.segMaxMinutes) {
            const detail = `R1 ${pts[i].name}→${pts[i + 1].name} ${SEGMENT_MODE_LABEL[si.mode]}约 ${si.duration} 分钟（建议 ≤ ${rules.segMaxMinutes}）`;
            violations.push(detail);
            // 较远端点（替换/剔除目标）
            const farIdx =
              haversineDistance(pts[i].lat, pts[i].lng, centroid.lat, centroid.lng) >=
              haversineDistance(pts[i + 1].lat, pts[i + 1].lng, centroid.lat, centroid.lng)
                ? i
                : i + 1;
            structured.push({
              dayIndex: day.dayIndex,
              rule: 'R1',
              segIndex: i,
              farIndex: farIdx,
              detail
            });
          }
        }
        if (noTransitLegs.length > 0) {
          const shown = noTransitLegs.slice(0, 3).join('、');
          notes.push(
            `第 ${day.dayIndex} 天 ${noTransitLegs.length} 段无公交方案（${shown}${
              noTransitLegs.length > 3 ? '等' : ''
            }），按驾车估算，需打车/包车`
          );
        }
        summaryMinutes = segInfos.reduce((a, s) => a + s.duration, 0);
        summaryModes = [...new Set(segInfos.filter((s) => s.duration > 0).map((s) => s.mode))];
        const total = summaryMinutes;
        if (total > rules.dayMaxMinutes) {
          const detail = `R3 日移动合计约 ${total} 分钟（建议 ≤ ${rules.dayMaxMinutes}）`;
          violations.push(detail);
          // 最远点（剔除目标）
          let farIdx = 0;
          let farKm = -1;
          pts.forEach((p, k) => {
            const km = haversineDistance(p.lat, p.lng, centroid.lat, centroid.lng);
            if (km > farKm) {
              farKm = km;
              farIdx = k;
            }
          });
          structured.push({ dayIndex: day.dayIndex, rule: 'R3', farIndex: farIdx, detail });
        }
      }

      // R5 顺序合理性：矩阵可用时比较模型顺序 vs 最近邻顺序（近似，步行/驾车矩阵）
      if (!dayEstimated) {
        const order = nearestNeighborOrder(pts.map((p) => ({ lat: p.lat, lng: p.lng })));
        const orderedPts = order.map((k) => pts[k]);
        const nnMinutes: number[] = [];
        for (let i = 1; i < orderedPts.length; i++) {
          const r = await pairMinutes(style, orderedPts[i - 1], orderedPts[i]);
          nnMinutes.push(r.minutes);
        }
        const nnTotal = nnMinutes.reduce((a, b) => a + b, 0);
        if (nnTotal + 1 < summaryMinutes && summaryMinutes > nnTotal * 1.3) {
          // 采用最近邻顺序重建 slots（时段内点位数量保持不变；无坐标项留在原时段尾部）
          let cursor = 0;
          const newSlots = day.slots.map((slot) => {
            const positioned = slot.items.filter(
              (it) => typeof it.lat === 'number' && typeof it.lng === 'number'
            );
            const rest = slot.items.filter(
              (it) => !(typeof it.lat === 'number' && typeof it.lng === 'number')
            );
            const taken = positioned.map(() => pts[cursor++]);
            const newItems = positioned.map((it) => {
              const p = taken.shift();
              return p ? { ...it, lat: p.lat, lng: p.lng } : it;
            });
            return { ...slot, items: [...newItems, ...rest] };
          });
          violations.push('R5 已按顺路重排当日点位顺序');
          notes.push(
            `第 ${day.dayIndex} 天已按顺路重排（原顺序移动约 ${summaryMinutes} 分钟 → ${nnTotal} 分钟）`
          );
          outDays.push({
            ...day,
            slots: newSlots,
            travelSummary: {
              totalMinutes: nnTotal,
              modes: summaryModes.length ? summaryModes : [style === 'self_drive' ? 'driving' : 'walking'],
              estimated: false
            }
          });
          violationsBefore += violations.length;
          violationsAfter += violations.length - 1;
          if (dayEstimated) estimatedAny = true;
          continue;
        }
      }

      summaryMinutes = summaryMinutes || 0;
    }

    violationsBefore += violations.length;
    violationsAfter += violations.length;
    if (dayEstimated) estimatedAny = true;
    outDays.push({
      ...day,
      geoViolations: violations.length ? violations : undefined,
      travelSummary: pts.length >= 2
        ? {
            totalMinutes: summaryMinutes,
            modes: summaryModes.length ? summaryModes : [style === 'self_drive' ? 'driving' : 'walking'],
            estimated: dayEstimated
          }
        : { totalMinutes: 0, modes: [], estimated: false }
    });
  }

  if (estimatedAny) {
    notes.push('部分路段耗时为直线估算（矩阵暂不可用或无公交方案），界面以「约 N 分」标识');
  }
  return { days: outDays, violationsBefore, violationsAfter, notes, estimated: estimatedAny, structured };
}

/**
 * 矩阵时长最近邻（S9：顺路优化从直线改为实际路线耗时；B2-2/F5 两段式改造）：
 * ① 直线 NN 粗排 → ② 2-opt 直线优化（两步均零配额）→ ③ 矩阵精排——每步仅在
 * 「2-opt 顺序的下一候选 + 直线最近 nnRefineTopK 个」内按矩阵耗时取优，
 * 矩阵请求 O(n×topK) 替代逐步全量 O(n²/2)；耗时查距离矩阵（72h 缓存共享），
 * 失败退回直线估算；first 为可选的链上起点（草稿排序承接上一时段末点）
 */
export async function nearestNeighborOrderByMatrix(
  style: TravelStyle,
  pts: { lat: number; lng: number }[],
  first?: { lat: number; lng: number }
): Promise<number[]> {
  const mode = style === 'self_drive' ? 'driving' : 'walking';
  if (pts.length === 0) return [];
  // ① 直线 NN 粗排 + ② 2-opt（零配额）
  const coarse = nearestNeighborOrder(pts, first);
  const improved = twoOptImproveOrder(pts, coarse);
  /** ③ 精排：候选集 = 2-opt 顺序的下一候选 ∪ 直线最近 nnRefineTopK */
  const costTo = async (
    from: { lat: number; lng: number },
    p: { lat: number; lng: number }
  ): Promise<number> => {
    try {
      const segs = await distanceMatrix(mode, from, [p]);
      return segs[0]
        ? segs[0].duration
        : haversineDistance(from.lat, from.lng, p.lat, p.lng) / (mode === 'driving' ? 500 : 80);
    } catch (e) {
      return haversineDistance(from.lat, from.lng, p.lat, p.lng) / (mode === 'driving' ? 500 : 80);
    }
  };
  const inRemaining = new Set<number>(improved);
  const queued = improved.slice(); // 2-opt 顺序作为每步「保送候选」的读取队列
  const order: number[] = [];
  let current: { lat: number; lng: number } | null = first || null;
  if (!current) {
    const head = queued.shift();
    if (head === undefined) return [];
    inRemaining.delete(head);
    order.push(head);
    current = pts[head];
  }
  const nextQueued = (): number => {
    while (queued.length) {
      const c = queued.shift()!;
      if (inRemaining.has(c)) return c;
    }
    return -1;
  };
  while (inRemaining.size > 0) {
    const cur = current!;
    const byDist = [...inRemaining].sort(
      (x, y) =>
        haversineDistance(cur.lat, cur.lng, pts[x].lat, pts[x].lng) -
        haversineDistance(cur.lat, cur.lng, pts[y].lat, pts[y].lng)
    );
    const pick = new Set<number>(byDist.slice(0, SEGMENT_MODE_RULES.nnRefineTopK));
    const queuedNext = nextQueued();
    if (queuedNext >= 0) pick.add(queuedNext);
    let bestIdx = -1;
    let bestCost = Infinity;
    for (const cand of pick) {
      const cost = await costTo(cur, pts[cand]);
      if (cost < bestCost) {
        bestCost = cost;
        bestIdx = cand;
      }
    }
    if (bestIdx < 0) bestIdx = byDist[0]; // 兜底（理论不可达）
    inRemaining.delete(bestIdx);
    order.push(bestIdx);
    current = pts[bestIdx];
  }
  return order;
}
