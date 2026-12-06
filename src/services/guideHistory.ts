// ============================================
// AI 攻略历史版本（guide_history 集合）
// 设计：生成/追问成功后端侧落库，每行程保留最近 10 版；
// 恢复入口在攻略草稿页（防丢版本 + 回看对比）；
// 未登录/库缺失/无权限均静默跳过（不影响主流程）；H5 走内存演示
// ============================================
import { getDatabase } from './cloud';
import type { GuideData } from '@/types';

const isWeapp = process.env.TARO_ENV === 'weapp';
const COL = 'guide_history';
const MAX_PER_TRIP = 10;

export interface GuideHistoryItem {
  _id: string;
  tripId: string;
  guide: GuideData;
  /** 来源：ai=生成 refine=追问调整 import=攻略文本导入（R5 §6.1） */
  source: 'ai' | 'refine' | 'import';
  directive?: string;
  createdAt: string;
}

// H5 内存演示缓存（不落库）
const MEM_CACHE = new Map<string, GuideHistoryItem[]>();

/** 落库一版（fire-and-forget，静默失败） */
export async function saveGuideHistory(
  tripId: string,
  guide: GuideData,
  source: 'ai' | 'refine' | 'import',
  directive?: string
): Promise<void> {
  const item: GuideHistoryItem = {
    _id: `h_${Date.now()}`,
    tripId,
    guide,
    source,
    directive: directive || '',
    createdAt: new Date().toISOString()
  };
  if (!isWeapp) {
    const list = MEM_CACHE.get(tripId) || [];
    list.unshift(item);
    MEM_CACHE.set(tripId, list.slice(0, MAX_PER_TRIP));
    return;
  }
  try {
    const db = getDatabase();
    if (!db) return;
    await db.collection(COL).add({
      data: {
        tripId,
        guide,
        source,
        directive: directive || '',
        createdAt: item.createdAt
      }
    });
    // 裁剪：仅保留最近 MAX_PER_TRIP 版
    const cnt = await db.collection(COL).where({ tripId }).count();
    const over = (cnt.total || 0) - MAX_PER_TRIP;
    if (over > 0) {
      const olds = await db
        .collection(COL)
        .where({ tripId })
        .orderBy('createdAt', 'asc')
        .limit(over)
        .get();
      for (const doc of olds.data) {
        // remove({})：typings 要求显式 options（Promise 重载），运行时与无参调用等价
        await db.collection(COL).doc((doc as any)._id).remove({});
      }
    }
  } catch (e: any) {
    console.warn('[guideHistory] save failed:', e?.message || String(e));
  }
}

/** 拉取历史版本（最新在前） */
export async function fetchGuideHistory(tripId: string): Promise<GuideHistoryItem[]> {
  if (!isWeapp) {
    return MEM_CACHE.get(tripId) || [];
  }
  try {
    const db = getDatabase();
    if (!db) return [];
    const res = await db
      .collection(COL)
      .where({ tripId })
      .orderBy('createdAt', 'desc')
      .limit(MAX_PER_TRIP)
      .get();
    return res.data as GuideHistoryItem[];
  } catch (e: any) {
    console.warn('[guideHistory] fetch failed:', e?.message || String(e));
    return [];
  }
}
