// ============================================
// Mock：login 云函数（login / saveTags / updateProfile）
// ============================================
import { ME, USERS } from './_db';
import type { User } from '@/types';

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 300): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

export default function loginHandler(data: Payload) {
  const action = data?.action || 'login';
  const payload = data?.payload || {};

  if (action === 'saveTags') {
    ME.interestTags = (payload.tags as string[]) || [];
    ME.customTags = Array.isArray(payload.customTags) ? (payload.customTags as string[]) : [];
    return delay({ ...ME });
  }

  if (action === 'updateProfile') {
    ME.nickname = payload.nickname || ME.nickname;
    ME.avatarUrl = payload.avatarUrl || ME.avatarUrl;
    return delay({ ...ME });
  }

  if (action === 'updateTravelProfile') {
    ME.travelProfile = {
      ...(ME.travelProfile || {
        pace: 'moderate',
        budgetLevel: '舒适出行',
        travelStyle: 'car_free',
        dietary: [],
        avoid: [],
        updatedAt: new Date().toISOString()
      }),
      ...payload,
      updatedAt: new Date().toISOString()
    };
    return delay({ ...ME });
  }

  // 拉黑 / 取消拉黑（内存维护 blockedOpenids，上限 100，不能拉黑自己）
  if (action === 'blockUser' || action === 'unblockUser') {
    const target = typeof payload.targetOpenid === 'string' ? payload.targetOpenid.trim() : '';
    if (!target) throw new Error('缺少 targetOpenid');
    if (target === ME._openid) throw new Error('不能拉黑自己');
    const prev = Array.isArray(ME.blockedOpenids) ? ME.blockedOpenids : [];
    const blockedOpenids =
      action === 'blockUser'
        ? prev.includes(target)
          ? prev
          : [...prev, target].slice(-100)
        : prev.filter((o) => o !== target);
    ME.blockedOpenids = blockedOpenids;
    return delay({ ...ME });
  }

  // 默认 login
  return delay<User>({ ...ME, interestTags: [...ME.interestTags] }, 500);
}

// 供其它 mock 引用
export { USERS };
