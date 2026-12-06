// ============================================
// AA 账本结算计算：成员净额 + 最少转账建议（贪心）
// 纯前端计算，不落库；成员线下转账后自行删改账目
// ============================================
import type { Bill, Trip, TripMember } from '@/types';

/** 一笔账单中每人应付（均摊，精确到分） */
function shareOf(bill: Bill): number {
  const n = bill.involvedOpenids.length || 1;
  return Math.round((bill.amount / n) * 100) / 100;
}

export interface MemberNet {
  openid: string;
  nickname: string;
  avatarUrl?: string;
  /** 净额 = 已付 − 应付，>0 应收（绿），<0 应付（红） */
  net: number;
}

/** 成员净额（含未参与任何账单的成员，净额 0） */
export function computeMemberNets(trip: Trip, bills: Bill[]): MemberNet[] {
  const nets = new Map<string, number>();
  const meta = new Map<string, { nickname: string; avatarUrl?: string }>();
  (trip.members || []).forEach((m: TripMember) => {
    nets.set(m.openid, 0);
    meta.set(m.openid, { nickname: m.nickname, avatarUrl: m.avatarUrl });
  });
  // 兜底：账单里出现但 members 缺失的 openid
  bills.forEach((b) => {
    if (!nets.has(b.payerOpenid)) {
      nets.set(b.payerOpenid, 0);
      meta.set(b.payerOpenid, { nickname: b.payerNickname, avatarUrl: b.payerAvatar });
    }
    b.involvedOpenids.forEach((o) => {
      if (!nets.has(o)) {
        nets.set(o, 0);
        meta.set(o, { nickname: o.slice(0, 6) });
      }
    });
  });
  bills.forEach((b) => {
    const share = shareOf(b);
    nets.set(b.payerOpenid, (nets.get(b.payerOpenid) || 0) + b.amount);
    b.involvedOpenids.forEach((o) => {
      nets.set(o, (nets.get(o) || 0) - share);
    });
  });
  return Array.from(nets.entries())
    .map(([openid, net]) => ({
      openid,
      net: Math.round(net * 100) / 100,
      nickname: meta.get(openid)?.nickname || openid.slice(0, 6),
      avatarUrl: meta.get(openid)?.avatarUrl
    }))
    .sort((a, b) => b.net - a.net);
}

export interface Settlement {
  fromOpenid: string;
  fromNickname: string;
  toOpenid: string;
  toNickname: string;
  amount: number;
}

/** 最少转账建议：债务人 → 债权人贪心匹配 */
export function suggestSettlements(nets: MemberNet[]): Settlement[] {
  const creditors = nets
    .filter((m) => m.net > 0.005)
    .map((m) => ({ ...m }))
    .sort((a, b) => b.net - a.net);
  const debtors = nets
    .filter((m) => m.net < -0.005)
    .map((m) => ({ ...m, net: -m.net }))
    .sort((a, b) => b.net - a.net);

  const result: Settlement[] = [];
  let ci = 0;
  let di = 0;
  while (ci < creditors.length && di < debtors.length) {
    const c = creditors[ci];
    const d = debtors[di];
    const amount = Math.min(c.net, d.net);
    if (amount > 0.005) {
      result.push({
        fromOpenid: d.openid,
        fromNickname: d.nickname,
        toOpenid: c.openid,
        toNickname: c.nickname,
        amount: Math.round(amount * 100) / 100
      });
    }
    c.net -= amount;
    d.net -= amount;
    if (c.net <= 0.005) ci++;
    if (d.net <= 0.005) di++;
  }
  return result;
}

/** 金额显示：去掉多余的 0 */
export function fmtAmount(n: number): string {
  return `¥${n.toFixed(2).replace(/\.?0+$/, '') || '0'}`;
}
