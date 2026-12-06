// ============================================
// 靠谱档案展示口径（与设计文档 §8 保护规则一致）
// ============================================
import type { TrustProfile } from '@/types';

export interface TrustMeta {
  /** 摘要文案：4.7 星 · 3 次同行 / 新搭子 / 暂无评价 */
  label: string;
  /** 总均分（null 表示不展示星级） */
  star: number | null;
  isNewcomer: boolean;
  /** 是否有有效互评 */
  rated: boolean;
}

/**
 * 档案摘要口径：
 * - completedTrips < 2 → 「新搭子」（防误伤，不展示星级）
 * - 无互评 → 「暂无评价」
 * - 其余 → 总分(1 位小数) 星 · N 次同行
 */
export function trustMetaOf(profile?: TrustProfile): TrustMeta {
  const completed = profile?.completedTrips || 0;
  const sum = profile?.ratings?.sum || 0;
  const count = profile?.ratings?.count || 0;
  if (completed < 2) {
    return { label: '新搭子', star: null, isNewcomer: true, rated: false };
  }
  if (count === 0) {
    return { label: '暂无评价', star: null, isNewcomer: false, rated: false };
  }
  const star = Math.round((sum / count) * 10) / 10;
  return { label: `${star} 星 · ${completed} 次同行`, star, isNewcomer: false, rated: true };
}
