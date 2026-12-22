// ============================================
// 出发前体检「行程判官」规则引擎（R5 §6.4，G-19）
// 纯端侧计算：无 LLM 调用、无网络请求（体检本身不新增 ai_usage，spec 验收 ③）
// 输入：行程 + 行程项 + 偏好档案 + 可选路线矩阵结果 + 可选天气提示
// 输出：TripCheckReport（总分 / 六维度剩余分 / 定位到天的问题列表）
// ============================================
import { normalizeBudgetLevel } from './constants';
import { haversineDistance } from './geo';
import type { SegmentInfo } from './routematrix';
import type {
  Trip,
  TravelProfile,
  TripCheckIssue,
  TripCheckReport,
  TripCheckSeverity
} from '../types';

/** 体检输入的行程项（攻略草稿 GuideItem 与已写入 ItineraryItem 的公共子集） */
export interface TripCheckItem {
  dayIndex: number;
  timeSlot?: string;
  seq?: number;
  poiName: string;
  poiType?: string;
  lat?: number;
  lng?: number;
  estMinutes?: number;
  costEstimate?: string;
  note?: string;
}

export interface TripCheckInput {
  /** 行程骨架（startDate/endDate 算天数与定位天气日；travelStyle 决定通勤告警口径；budget 缺省） */
  trip: Pick<Trip, 'startDate' | 'endDate' | 'travelStyle'> & { budget?: number };
  itineraries: TripCheckItem[];
  /** 偏好档案：companion 收紧强度/通勤阈值；budgetLevel 驱动预算规则；缺省跳过预算规则 */
  travelProfile?: TravelProfile;
  /** 调用方已有的路线矩阵结果（顺序与「按天升序 × 时段 × seq」的相邻对一致）；缺省按直线估算 */
  segments?: SegmentInfo[];
  /** 出发日天气提示（调用方已取得预报时传入）；缺省跳过天气规则 */
  weatherHint?: { date: string; rainy: boolean };
}

// ---------- 评分与阈值常量（R5 §6.4 输出口径） ----------

/** 扣分：起步 100，warn -8、fail -20、remind -3 */
const SCORE_DEDUCT: Record<TripCheckSeverity, number> = { warn: 8, fail: 20, remind: 3 };
const SCORE_FLOOR = 0;

/** 强度：单日 sight ≥5 warn / ≥6 fail；亲子/老人 ≥4 warn（fail 线不变） */
const SIGHT_WARN = 5;
const SIGHT_FAIL = 6;
const SIGHT_WARN_FAMILY = 4;

/** 通勤：同日相邻两点直线 >15km warn（折返/三角）；单段非自驾 >60min warn / >90min fail；
 *  亲子/老人收紧为 >45min warn；单日通勤合计 >120min warn */
const COMMUTE_KM_WARN = 15;
const COMMUTE_MIN_WARN = 60;
const COMMUTE_MIN_WARN_FAMILY = 45;
const COMMUTE_MIN_FAIL = 90;
const COMMUTE_DAY_TOTAL_WARN = 120;

/** 时间：单日 estMinutes + 通勤 > 600 分钟 warn */
const DAY_TOTAL_MINUTES_WARN = 600;

/** 预算：住宿单晚估算与展示标签（trip 无 budget 字段时按档位估算） */
export function hotelPerNightForBudget(budgetLevel?: string): { price: number; label: string } {
  const level = normalizeBudgetLevel(budgetLevel, budgetLevel || '');
  switch (level) {
    case '极限特种兵':
      return { price: 80, label: '青旅拼房' };
    case '学生穷游':
      return { price: 120, label: '青旅/平价民宿' };
    case '经济穷游':
      return { price: 200, label: '经济住宿' };
    default:
      return { price: 300, label: '住宿' };
  }
}

/** 预算档位（src/utils/constants BUDGET_LEVELS）desc 标注的是「人均全程」区间上界；
 *  历史档位「轻奢度假 / 不设上限」经 normalizeBudgetLevel 统一映射到「舒适出行」 */
const BUDGET_LEVEL_TRIP_CAP: Record<string, number> = {
  极限特种兵: 300,
  学生穷游: 800,
  经济穷游: 1500,
  舒适出行: 4000
};
/** 预算超 20% warn / 超 50% fail */
const BUDGET_WARN_RATIO = 1.2;
const BUDGET_FAIL_RATIO = 1.5;
/** 学生证景点门票半价豁免词（已注记半价/免票则不重复折算） */
const STUDENT_DISCOUNT_HINT = /学生|半价|免票|免费/;

/** 预约：名称命中关键词且 note 未提示预约 → remind */
const BOOKING_KEYWORDS = /博物馆|博物院|纪念馆|美术馆|科技馆|高校|大学/;
const BOOKING_NOTE_HINT = /预约/;

/** 天气：出发日有雨且当日户外项（sight）> 2 → remind */
const RAINY_OUTDOOR_MIN = 2;

/** 问题条数上限（与服务端 saveCheckReport 校验一致） */
const MAX_ISSUES = 30;

/** 时段排序（同一天内相邻连线的顺序口径，与地图页一致） */
const SLOT_ORDER: Record<string, number> = { morning: 0, afternoon: 1, evening: 2 };

/** 维度展示名（CheckReport 组件共用） */
export const CHECK_DIMENSION_LABEL: Record<string, string> = {
  strength: '强度',
  commute: '通勤',
  time: '时间',
  budget: '预算',
  booking: '预约',
  weather: '天气'
};

/** 维度固定顺序（条形渲染用） */
export const CHECK_DIMENSION_ORDER = [
  'strength',
  'commute',
  'time',
  'budget',
  'booking',
  'weather'
] as const;

// ---------- 小工具 ----------

/** 解析「约 180 元」类预算备注（攻略 costEstimate / 行程项 costEstimate） */
function parseCostYuan(text?: string): number {
  if (!text) return 0;
  const m = /约?\s*(\d+)\s*元/.exec(text);
  return m ? Number(m[1]) : 0;
}

/** 行程天数：优先 startDate/endDate，非法时回退最大 dayIndex */
function tripDayCount(
  trip: TripCheckInput['trip'],
  itineraries: TripCheckItem[]
): number {
  const start = new Date(`${trip.startDate}T00:00:00`).getTime();
  const end = new Date(`${trip.endDate}T00:00:00`).getTime();
  if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
    return Math.round((end - start) / 86400000) + 1;
  }
  let maxDay = 0;
  for (const it of itineraries) maxDay = Math.max(maxDay, it.dayIndex);
  return Math.max(maxDay, 1);
}

/** 按天分组并按时段 × seq 排序 */
function groupByDay(itineraries: TripCheckItem[]): Map<number, TripCheckItem[]> {
  const byDay = new Map<number, TripCheckItem[]>();
  for (const it of itineraries) {
    if (!byDay.has(it.dayIndex)) byDay.set(it.dayIndex, []);
    byDay.get(it.dayIndex)!.push(it);
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => {
      const sa = SLOT_ORDER[a.timeSlot || ''] ?? 3;
      const sb = SLOT_ORDER[b.timeSlot || ''] ?? 3;
      if (sa !== sb) return sa - sb;
      return (a.seq ?? 0) - (b.seq ?? 0);
    });
  }
  return byDay;
}

/** 同日相邻且都带坐标的连线对（供通勤规则与 segments 顺序对齐） */
interface CommutePair {
  dayIndex: number;
  from: TripCheckItem;
  to: TripCheckItem;
  meters: number;
}

function collectPairs(byDay: Map<number, TripCheckItem[]>): CommutePair[] {
  const pairs: CommutePair[] = [];
  const days = [...byDay.keys()].sort((a, b) => a - b);
  for (const dayIndex of days) {
    const items = byDay.get(dayIndex)!;
    for (let i = 1; i < items.length; i++) {
      const from = items[i - 1];
      const to = items[i];
      if (
        typeof from.lat !== 'number' ||
        typeof from.lng !== 'number' ||
        typeof to.lat !== 'number' ||
        typeof to.lng !== 'number'
      ) {
        continue;
      }
      pairs.push({
        dayIndex,
        from,
        to,
        meters: haversineDistance(from.lat, from.lng, to.lat, to.lng)
      });
    }
  }
  return pairs;
}

/** 非自驾段耗时直线估算：max(15, 距离 ÷ 50km/h) 分钟（与路线矩阵 estimated 口径互补） */
function estimateSegmentMinutes(meters: number): number {
  return Math.max(15, Math.round((meters / 50000) * 60));
}

// ---------- 六维度规则 ----------

function checkStrength(
  byDay: Map<number, TripCheckItem[]>,
  isFamily: boolean,
  familyLabel: string,
  push: (issue: TripCheckIssue) => void,
  companion?: TravelProfile['companion']
) {
  const warnLine = isFamily ? SIGHT_WARN_FAMILY : SIGHT_WARN;
  const isClub = companion === 'club';
  const dayCounts: { dayIndex: number; count: number }[] = [];
  const days = [...byDay.keys()].sort((a, b) => a - b);
  for (const dayIndex of days) {
    const count = byDay
      .get(dayIndex)!
      .filter((it) => it.poiType === 'sight').length;
    if (count === 0) continue;
    dayCounts.push({ dayIndex, count });
    if (count >= SIGHT_FAIL) {
      push({
        dimension: 'strength',
        severity: 'fail',
        dayIndex,
        message: `第 ${dayIndex} 天安排了 ${count} 个景点，严重超载，务必删减到 ${warnLine - 1} 个以内`
      });
    } else if (count >= warnLine) {
      if (isFamily) {
        push({
          dimension: 'strength',
          severity: 'warn',
          dayIndex,
          message: `第 ${dayIndex} 天安排了 ${count} 个景点，带${familyLabel}建议不超过 ${warnLine - 1} 个`
        });
      } else {
        const clubHint = isClub ? '；社团集体出行建议留足集合与破冰时间' : '';
        push({
          dimension: 'strength',
          severity: 'warn',
          dayIndex,
          message: `第 ${dayIndex} 天安排了 ${count} 个景点，节奏偏紧，建议减到 ${warnLine - 1} 个以内${clubHint}`
        });
      }
    }
  }
  // 连续 2 天高强度（任一日达 warn 线）→ 一条 warn（只报首对，避免刷屏）
  for (let i = 1; i < dayCounts.length; i++) {
    const prev = dayCounts[i - 1];
    const cur = dayCounts[i];
    if (cur.dayIndex === prev.dayIndex + 1 && prev.count >= warnLine && cur.count >= warnLine) {
      push({
        dimension: 'strength',
        severity: 'warn',
        dayIndex: prev.dayIndex,
        message: `第 ${prev.dayIndex}、${cur.dayIndex} 天连续高强度，注意体力分配`
      });
      break;
    }
  }
}

function checkCommute(
  pairs: CommutePair[],
  segments: SegmentInfo[] | undefined,
  byDay: Map<number, TripCheckItem[]>,
  isSelfDrive: boolean,
  isFamily: boolean,
  push: (issue: TripCheckIssue) => void
): Map<number, number> {
  // 单日通勤合计（分钟），供时间维度复用
  const dayCommute = new Map<number, number>();
  const warnMin = isFamily ? COMMUTE_MIN_WARN_FAMILY : COMMUTE_MIN_WARN;
  pairs.forEach((pair, idx) => {
    // 调用方传入矩阵结果时按序消费；长度不足的尾部回退直线估算
    const seg = segments && idx < segments.length ? segments[idx] : undefined;
    const minutes = seg ? seg.duration : estimateSegmentMinutes(pair.meters);
    dayCommute.set(pair.dayIndex, (dayCommute.get(pair.dayIndex) || 0) + minutes);
    const km = Math.round(pair.meters / 100) / 10;
    const route = `${pair.from.poiName} → ${pair.to.poiName}`;
    if (pair.meters > COMMUTE_KM_WARN * 1000) {
      push({
        dimension: 'commute',
        severity: 'warn',
        dayIndex: pair.dayIndex,
        poiName: pair.from.poiName,
        message: `第 ${pair.dayIndex} 天 ${route} 直线约 ${km} 公里，疑似折返/跨城`
      });
    }
    // 单段时长告警仅针对非自驾（R5 §6.4 口径）
    if (!isSelfDrive && minutes > COMMUTE_MIN_FAIL) {
      push({
        dimension: 'commute',
        severity: 'fail',
        dayIndex: pair.dayIndex,
        poiName: pair.from.poiName,
        message: `第 ${pair.dayIndex} 天 ${route} 单程约 ${minutes} 分钟，通勤过长`
      });
    } else if (!isSelfDrive && minutes > warnMin) {
      push({
        dimension: 'commute',
        severity: 'warn',
        dayIndex: pair.dayIndex,
        poiName: pair.from.poiName,
        message: `第 ${pair.dayIndex} 天 ${route} 单程约 ${minutes} 分钟，通勤偏长`
      });
    }
  });
  for (const [dayIndex, total] of dayCommute) {
    if (total > COMMUTE_DAY_TOTAL_WARN) {
      push({
        dimension: 'commute',
        severity: 'warn',
        dayIndex,
        message: `第 ${dayIndex} 天通勤合计约 ${total} 分钟，超过 2 小时`
      });
    }
  }
  // 保证每天有键（时间维度求和用）
  for (const dayIndex of byDay.keys()) {
    if (!dayCommute.has(dayIndex)) dayCommute.set(dayIndex, 0);
  }
  return dayCommute;
}

function checkTime(
  byDay: Map<number, TripCheckItem[]>,
  dayCommute: Map<number, number>,
  push: (issue: TripCheckIssue) => void,
  dormCurfew?: string
) {
  for (const [dayIndex, items] of byDay) {
    let stay = 0;
    let pending = 0;
    let eveningCount = 0;
    let eveningMinutes = 0;
    for (const it of items) {
      if (typeof it.estMinutes === 'number' && it.estMinutes > 0) {
        stay += it.estMinutes;
      } else {
        pending += 1;
      }
      if (it.timeSlot === 'evening') {
        eveningCount += 1;
        if (typeof it.estMinutes === 'number' && it.estMinutes > 0) {
          eveningMinutes += it.estMinutes;
        }
      }
    }
    const total = stay + (dayCommute.get(dayIndex) || 0);
    if (total > DAY_TOTAL_MINUTES_WARN) {
      push({
        dimension: 'time',
        severity: 'warn',
        dayIndex,
        message: `第 ${dayIndex} 天总时长约 ${(total / 60).toFixed(1)} 小时，偏紧`
      });
    }
    // estMinutes 缺失/为 0：每天一条 remind，附数量
    if (pending > 0) {
      push({
        dimension: 'time',
        severity: 'remind',
        dayIndex,
        message: `第 ${dayIndex} 天有 ${pending} 个点位待估停留时长`
      });
    }
    // 宿舍门禁提醒：晚间点位 >= 2 或晚间停留时长 >= 150 分钟
    if (dormCurfew && dormCurfew !== 'none' && (eveningCount >= 2 || eveningMinutes >= 150)) {
      push({
        dimension: 'time',
        severity: 'remind',
        dayIndex,
        message: `第 ${dayIndex} 天晚间安排较满，注意 ${dormCurfew} 宿舍门禁，提前预留返校时间`
      });
    }
  }
}

function checkBudget(
  byDay: Map<number, TripCheckItem[]>,
  input: TripCheckInput,
  dayCount: number,
  push: (issue: TripCheckIssue) => void
) {
  // 无偏好档案或缺预算档位 → 跳过预算规则（不误报）
  const profile = input.travelProfile;
  if (!profile || !profile.budgetLevel) return;
  const tripBudget =
    typeof input.trip.budget === 'number' ? input.trip.budget : null;
  // trip 有 budget 字段时视为已含住宿；否则按预算档位对应的单晚住宿估算
  const nights = Math.max(0, dayCount - 1);
  const hotel = hotelPerNightForBudget(profile.budgetLevel);
  const hotelCost = tripBudget != null ? 0 : nights * hotel.price;
  const normalizedBudget = normalizeBudgetLevel(profile.budgetLevel, '');
  const cap =
    tripBudget != null
      ? tripBudget
      : normalizedBudget
        ? BUDGET_LEVEL_TRIP_CAP[normalizedBudget]
        : undefined;
  // 未识别的档位标签 → 跳过
  if (typeof cap !== 'number' || cap <= 0) return;

  let total = 0;
  let studentSaved = 0;
  for (const items of byDay.values()) {
    for (const it of items) {
      const cost = parseCostYuan(it.costEstimate);
      total += cost;
      if (
        profile.hasStudentId === true &&
        it.poiType === 'sight' &&
        cost > 0 &&
        !STUDENT_DISCOUNT_HINT.test(it.costEstimate || '') &&
        !STUDENT_DISCOUNT_HINT.test(it.note || '')
      ) {
        const saved = Math.round(cost * 0.5);
        total -= saved;
        studentSaved += saved;
      }
    }
  }
  total += hotelCost;
  if (total <= 0) return;
  const ratio = total / cap;
  const pct = Math.round((ratio - 1) * 100);
  const base = `行程花费估算约 ${total} 元（含${hotel.label} ${hotelCost} 元）`;
  const studentSuffix = studentSaved > 0 ? `（已按学生证半价省约 ${studentSaved} 元）` : '';
  if (ratio >= BUDGET_FAIL_RATIO) {
    push({
      dimension: 'budget',
      severity: 'fail',
      message: `${base}，超出「${profile.budgetLevel}」预算 ${pct}%，建议压缩${studentSuffix}`
    });
  } else if (ratio >= BUDGET_WARN_RATIO) {
    push({
      dimension: 'budget',
      severity: 'warn',
      message: `${base}，超出「${profile.budgetLevel}」预算 ${pct}%${studentSuffix}`
    });
  }
}

function checkBooking(
  byDay: Map<number, TripCheckItem[]>,
  push: (issue: TripCheckIssue) => void,
  hasStudentId?: boolean
) {
  const studentHint = hasStudentId === true ? '（携带学生证可享优惠或核验）' : '';
  for (const [dayIndex, items] of byDay) {
    for (const it of items) {
      if (!BOOKING_KEYWORDS.test(it.poiName)) continue;
      if (it.note && BOOKING_NOTE_HINT.test(it.note)) continue;
      push({
        dimension: 'booking',
        severity: 'remind',
        dayIndex,
        poiName: it.poiName,
        message: `${it.poiName}需提前预约，建议设分工任务${studentHint}`
      });
    }
  }
}

function checkWeather(
  input: TripCheckInput,
  byDay: Map<number, TripCheckItem[]>,
  push: (issue: TripCheckIssue) => void
) {
  const hint = input.weatherHint;
  if (!hint || !hint.rainy) return;
  // 天气日 → dayIndex（按 startDate 推算；推不出来则跳过，不误报）
  const start = new Date(`${input.trip.startDate}T00:00:00`).getTime();
  const day = new Date(`${hint.date}T00:00:00`).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(day)) return;
  const offset = Math.round((day - start) / 86400000);
  const dayIndex = offset + 1;
  const items = byDay.get(dayIndex);
  if (!items) return;
  const outdoor = items.filter((it) => it.poiType === 'sight').length;
  if (outdoor > RAINY_OUTDOOR_MIN) {
    push({
      dimension: 'weather',
      severity: 'remind',
      dayIndex,
      message: `出发日有雨，户外项 ${outdoor} 个，可生成 Plan B`
    });
  }
}

// ---------- 主入口 ----------

/** 维度展示顺序（问题列表排序用） */
const DIM_RANK: Record<string, number> = {
  strength: 0,
  commute: 1,
  time: 2,
  budget: 3,
  booking: 4,
  weather: 5
};

/**
 * 运行出发前体检（纯计算，无 LLM / 无网络）。
 * 分数 = 100 − 8×warn − 20×fail − 3×remind（下限 0）；
 * dimensionScores 为各维度剩余分（100 − 该维度扣分，下限 0），供纯 CSS 条形渲染。
 */
export function runTripCheck(input: TripCheckInput): TripCheckReport {
  const issues: TripCheckIssue[] = [];
  const push = (issue: TripCheckIssue) => {
    if (issues.length < MAX_ISSUES) issues.push(issue);
  };

  const byDay = groupByDay(input.itineraries);
  const companion = input.travelProfile?.companion;
  const isFamily = companion === 'family_kids' || companion === 'family_elder';
  const familyLabel = companion === 'family_kids' ? '娃' : '长辈';
  const isSelfDrive = input.trip.travelStyle === 'self_drive';
  const dayCount = tripDayCount(input.trip, input.itineraries);

  const pairs = collectPairs(byDay);
  const dayCommute = checkCommute(
    pairs,
    input.segments,
    byDay,
    isSelfDrive,
    isFamily,
    push
  );
  checkStrength(byDay, isFamily, familyLabel, push, companion);
  checkTime(byDay, dayCommute, push, input.travelProfile?.dormCurfew);
  checkBudget(byDay, input, dayCount, push);
  checkBooking(byDay, push, input.travelProfile?.hasStudentId);
  checkWeather(input, byDay, push);

  // 展示排序：无 dayIndex（行程级）在前，其余按天升序 × 维度固定顺序
  issues.sort((a, b) => {
    const da = a.dayIndex ?? 0;
    const dbb = b.dayIndex ?? 0;
    if (da !== dbb) return da - dbb;
    return (DIM_RANK[a.dimension] ?? 9) - (DIM_RANK[b.dimension] ?? 9);
  });

  // 各维度剩余分（100 − 扣分，下限 0），条形渲染直接可用
  const dimensionScores: Record<string, number> = {};
  for (const dim of CHECK_DIMENSION_ORDER) dimensionScores[dim] = 100;
  for (const issue of issues) {
    dimensionScores[issue.dimension] = Math.max(
      SCORE_FLOOR,
      (dimensionScores[issue.dimension] || 100) - SCORE_DEDUCT[issue.severity]
    );
  }

  const totalDeduct = issues.reduce((s, it) => s + SCORE_DEDUCT[it.severity], 0);
  return {
    score: Math.max(SCORE_FLOOR, 100 - totalDeduct),
    issues,
    checkedAt: new Date().toISOString(),
    dimensionScores: dimensionScores as TripCheckReport['dimensionScores']
  };
}

// ---------- 一键修复：问题 → aiGuideRefine 指令 ----------

/** 单条问题的修复指令（强度/通勤/预约/晚间门禁可映射，其余维度无端内修复通道返回 null） */
export function directiveForIssue(issue: TripCheckIssue): string | null {
  if (issue.dimension === 'strength' && issue.dayIndex) {
    return `让第 ${issue.dayIndex} 天轻松一点，减到 4 个景点以内`;
  }
  if (issue.dimension === 'commute' && issue.dayIndex) {
    return `把第 ${issue.dayIndex} 天的点按顺路重排，减少折返`;
  }
  if (issue.dimension === 'time' && issue.dayIndex && issue.message.includes('门禁')) {
    return `精简第 ${issue.dayIndex} 天晚间行程，确保宿舍门禁前顺利返校`;
  }
  if (issue.dimension === 'booking' && issue.poiName) {
    return issue.dayIndex
      ? `请为第 ${issue.dayIndex} 天的 ${issue.poiName} 标注预约提醒`
      : `请为 ${issue.poiName} 标注预约提醒`;
  }
  return null;
}

/** 报告 → 去重后的修复指令列表（一键修复/主动追问共用） */
export function buildRefineDirectives(report: TripCheckReport): string[] {
  const out: string[] = [];
  for (const issue of report.issues) {
    const d = directiveForIssue(issue);
    if (d && !out.includes(d)) out.push(d);
  }
  return out;
}

// ---------- 已写入态一键修复（R5 收尾 Task 6）：端侧可执行的修复参数 ----------

/** 已写入态端侧删减景点的每日上限：强度规则 warn 线减一（非亲子 4 / 亲子老人 3），
 *  保证修复后复检分数一定上升；与 directiveForIssue 指令文案「减到 4 个景点以内」同源 */
export function sightFixCap(isFamily: boolean): number {
  return (isFamily ? SIGHT_WARN_FAMILY : SIGHT_WARN) - 1;
}
