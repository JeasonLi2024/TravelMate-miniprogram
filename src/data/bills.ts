// ============================================
// Mock：bills 云函数（addBill / listBills / deleteBill）
// ============================================
import dayjs from 'dayjs';
import { BILLS, TRIPS, ME } from './_db';
import type { Bill } from '@/types';

const ME_OPENID = 'mock_me';

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 300): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

export default function billsHandler(data: Payload) {
  const action = data?.action;
  const p = data?.payload || {};

  switch (action) {
    case 'addBill': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (!trip.memberOpenids.includes(ME_OPENID)) {
        throw new Error('仅行程成员可操作账本');
      }
      if (!(Number(p.amount) > 0) || !p.title) throw new Error('参数不完整');
      const involved: string[] = Array.isArray(p.involvedOpenids)
        ? p.involvedOpenids.filter((o: string) => trip.memberOpenids.includes(o))
        : [...trip.memberOpenids];
      if (involved.length === 0) throw new Error('参与人不能为空');
      const bill: Bill = {
        _id: `b_${Date.now()}`,
        tripId: p.tripId,
        payerOpenid: ME_OPENID,
        payerNickname: ME.nickname,
        payerAvatar: ME.avatarUrl,
        amount: Math.round(Number(p.amount) * 100) / 100,
        title: String(p.title).slice(0, 20),
        category: ['餐饮', '住宿', '交通', '门票', '其他'].includes(p.category)
          ? p.category
          : '其他',
        involvedOpenids: involved,
        createdAt: dayjs().toISOString()
      };
      BILLS.unshift(bill);
      return delay({ ...bill });
    }

    case 'listBills': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (!trip.memberOpenids.includes(ME_OPENID)) {
        throw new Error('仅行程成员可操作账本');
      }
      const list = BILLS.filter((b) => b.tripId === p.tripId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((b) => ({ ...b }));
      return delay(list);
    }

    case 'deleteBill': {
      const idx = BILLS.findIndex((b) => b._id === p.billId);
      if (idx === -1) throw new Error('账单不存在');
      if (BILLS[idx].payerOpenid !== ME_OPENID) {
        throw new Error('仅付款人可删除');
      }
      BILLS.splice(idx, 1);
      return delay({ deleted: p.billId });
    }

    default:
      throw new Error(`未知 action: ${action}`);
  }
}
