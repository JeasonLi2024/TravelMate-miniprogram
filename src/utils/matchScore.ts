// ============================================
// 搭子 5 维契合度纯端侧计算引擎（零网络请求、零 LLM 调用）
// ============================================
import type { SleepStyle, TrustProfile, UserIdentity } from '../types';
import { normalizeBudgetLevel } from './constants';

export const SLEEP_STYLE_LABELS: Record<SleepStyle, string> = {
  early: '早起型',
  balanced: '均衡型',
  late: '夜猫子'
};

export interface MatchSubject {
  identity?: UserIdentity;
  sleepStyle?: SleepStyle;
  budgetLevel?: string;
  interestTags?: string[];
  university?: string;
  schoolDisplay?: string;
  homeCity?: string;
  campusCity?: string;
  trustProfile?: TrustProfile;
}

export type MatchDimensionKey = 'sleep' | 'budget' | 'interest' | 'geo' | 'trust';

export interface MatchDimensionItem {
  key: MatchDimensionKey;
  label: string;
  score: number;
  weight: number;
}

export interface MatchScoreResult {
  total: number;
  dimensions: MatchDimensionItem[];
  highlights: string[];
  cautions: string[];
}

const SLEEP_RANK: Record<SleepStyle, number> = {
  early: 0,
  balanced: 1,
  late: 2
};

/** 现行 4 档预算序数（历史档位经 normalizeBudgetLevel 自动映射到「舒适出行」） */
const BUDGET_RANK: Record<string, number> = {
  极限特种兵: 0,
  学生穷游: 1,
  经济穷游: 2,
  舒适出行: 3
};

function hasOwn(obj: Record<string, number>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function normalizeTags(tags?: string[]): Set<string> {
  const result = new Set<string>();
  if (!Array.isArray(tags)) return result;
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (trimmed) result.add(trimmed);
  }
  return result;
}

function scoreSleep(
  viewer: MatchSubject | null | undefined,
  target: MatchSubject | null | undefined,
  highlights: string[],
  cautions: string[]
): number {
  const vSleep = viewer?.sleepStyle;
  const tSleep = target?.sleepStyle;
  if (!vSleep || !tSleep || !hasOwn(SLEEP_RANK, vSleep) || !hasOwn(SLEEP_RANK, tSleep)) {
    return 78;
  }
  const diff = Math.abs(SLEEP_RANK[vSleep] - SLEEP_RANK[tSleep]);
  if (diff === 0) {
    highlights.push('作息步调一致');
    return 100;
  }
  if (diff === 1) {
    return 76;
  }
  cautions.push('作息一早一晚，建议行前约定起床与熄灯时间');
  return 48;
}

function scoreBudget(
  viewer: MatchSubject | null | undefined,
  target: MatchSubject | null | undefined,
  highlights: string[],
  cautions: string[]
): number {
  const vBudget = normalizeBudgetLevel(viewer?.budgetLevel, '');
  const tBudget = normalizeBudgetLevel(target?.budgetLevel, '');
  if (!vBudget || !tBudget || !hasOwn(BUDGET_RANK, vBudget) || !hasOwn(BUDGET_RANK, tBudget)) {
    return 78;
  }
  const diff = Math.abs(BUDGET_RANK[vBudget] - BUDGET_RANK[tBudget]);
  if (diff === 0) {
    highlights.push('预算档位一致');
    return 100;
  }
  if (diff === 1) return 84;
  if (diff === 2) return 64;
  cautions.push('预算档位跨度较大，建议提前对齐住宿与餐饮 AA 区间');
  return 42;
}

function scoreInterest(
  viewer: MatchSubject | null | undefined,
  target: MatchSubject | null | undefined,
  highlights: string[],
  cautions: string[]
): number {
  const vTags = normalizeTags(viewer?.interestTags);
  const tTags = normalizeTags(target?.interestTags);
  if (vTags.size === 0 || tTags.size === 0) {
    return 72;
  }
  let overlap = 0;
  vTags.forEach((tag) => {
    if (tTags.has(tag)) overlap += 1;
  });
  if (overlap >= 3) {
    highlights.push('共同兴趣多');
    return 96;
  }
  if (overlap === 2) {
    highlights.push('有共同兴趣标签');
    return 88;
  }
  if (overlap === 1) {
    return 76;
  }
  cautions.push('兴趣偏好差异较大，可约定部分时段自由活动');
  return 52;
}

function scoreGeo(
  viewer: MatchSubject | null | undefined,
  target: MatchSubject | null | undefined,
  highlights: string[]
): number {
  const vSchool = (viewer?.schoolDisplay || viewer?.university || '').trim();
  const tSchool = (target?.schoolDisplay || target?.university || '').trim();
  // 隐私脱敏校名以「高校」结尾（如「南京高校」），不视为精确同校
  if (
    vSchool.length > 0 &&
    tSchool.length > 0 &&
    !vSchool.endsWith('高校') &&
    !tSchool.endsWith('高校') &&
    vSchool === tSchool
  ) {
    highlights.push('同校搭子');
    return 100;
  }

  const vCity = (viewer?.homeCity || viewer?.campusCity || '').trim();
  const tCity = (target?.homeCity || target?.campusCity || '').trim();
  if (vCity.length > 0 && tCity.length > 0 && vCity === tCity) {
    highlights.push('同城出发便捷');
    return 86;
  }

  if (viewer?.identity === 'student' && target?.identity === 'student') {
    return 70;
  }
  return 60;
}

function scoreTrust(
  target: MatchSubject | null | undefined,
  highlights: string[]
): number {
  const trust = target?.trustProfile;
  const completedTrips = Math.max(0, trust?.completedTrips ?? 0);
  const ratings = trust?.ratings;

  if (ratings && ratings.count > 0) {
    const avg = ratings.sum / ratings.count;
    if (avg >= 4.7) {
      highlights.push('历史履约靠谱');
    }
    return Math.min(100, Math.round(avg * 18 + Math.min(10, completedTrips * 2)));
  }

  if (completedTrips > 0) {
    return 80;
  }
  return 72;
}

/** 计算查看者与目标搭子的 5 维契合度 */
export function computeMatchScore(
  viewer?: MatchSubject | null,
  target?: MatchSubject | null
): MatchScoreResult {
  const highlights: string[] = [];
  const cautions: string[] = [];

  const dimensions: MatchDimensionItem[] = [
    { key: 'sleep', label: '作息契合', score: scoreSleep(viewer, target, highlights, cautions), weight: 0.25 },
    { key: 'budget', label: '预算同频', score: scoreBudget(viewer, target, highlights, cautions), weight: 0.25 },
    { key: 'interest', label: '兴趣重合', score: scoreInterest(viewer, target, highlights, cautions), weight: 0.25 },
    { key: 'geo', label: '同校/同城', score: scoreGeo(viewer, target, highlights), weight: 0.15 },
    { key: 'trust', label: '履约靠谱', score: scoreTrust(target, highlights), weight: 0.10 }
  ];

  const weightedSum = dimensions.reduce((sum, item) => sum + item.score * item.weight, 0);
  const total = Math.max(0, Math.min(100, Math.round(weightedSum)));

  return {
    total,
    dimensions,
    highlights,
    cautions
  };
}
