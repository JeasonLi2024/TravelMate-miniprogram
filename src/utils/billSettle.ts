// ============================================
// AA 账本结算计算：成员净额 + 最少转账建议（贪心）+ 分类统计 + 群结算单
// 纯前端计算，不落库；支持本地标记已结清
// ============================================
import type { Bill, BillCategory, Trip, TripMember } from '@/types';

const BILL_CATEGORIES: BillCategory[] = ['餐饮', '住宿', '交通', '门票', '其他'];

export interface MemberNet {
  openid: string;
  nickname: string;
  avatarUrl?: string;
  /** 净额 = 已付 − 应付，>0 应收（绿），<0 应付（红） */
  net: number;
}

/** 成员净额（整数分计算 + 余数分配，净额之和恒为 0；含未参与任何账单的成员） */
export function computeMemberNets(trip: Trip, bills: Bill[]): MemberNet[] {
  const netCentsMap = new Map<string, number>();
  const meta = new Map<string, { nickname: string; avatarUrl?: string }>();
  (trip.members || []).forEach((m: TripMember) => {
    netCentsMap.set(m.openid, 0);
    meta.set(m.openid, { nickname: m.nickname, avatarUrl: m.avatarUrl });
  });
  // 兜底：账单里出现但 members 缺失的 openid
  bills.forEach((b) => {
    if (!netCentsMap.has(b.payerOpenid)) {
      netCentsMap.set(b.payerOpenid, 0);
      meta.set(b.payerOpenid, { nickname: b.payerNickname, avatarUrl: b.payerAvatar });
    }
    b.involvedOpenids.forEach((o) => {
      if (!netCentsMap.has(o)) {
        netCentsMap.set(o, 0);
        meta.set(o, { nickname: o.slice(0, 6) });
      }
    });
  });
  bills.forEach((b) => {
    const totalCents = Math.round(b.amount * 100);
    netCentsMap.set(b.payerOpenid, (netCentsMap.get(b.payerOpenid) || 0) + totalCents);
    const participants = b.involvedOpenids.length > 0 ? b.involvedOpenids : [b.payerOpenid];
    const n = participants.length;
    const base = Math.floor(totalCents / n);
    const rem = totalCents % n;
    participants.forEach((o, idx) => {
      const shareCents = base + (idx < rem ? 1 : 0);
      netCentsMap.set(o, (netCentsMap.get(o) || 0) - shareCents);
    });
  });
  return Array.from(netCentsMap.entries())
    .map(([openid, cents]) => ({
      openid,
      net: cents === 0 ? 0 : cents / 100,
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

/** 结清状态持久化键 */
export function settlementKey(s: Settlement): string {
  return `${s.fromOpenid}->${s.toOpenid}:${Math.round(s.amount * 100)}`;
}

/** 最少转账建议：债务人 → 债权人贪心匹配（整数分防误差） */
export function suggestSettlements(nets: MemberNet[]): Settlement[] {
  const creditors = nets
    .map((m) => ({ ...m, cents: Math.round(m.net * 100) }))
    .filter((m) => m.cents > 0)
    .sort((a, b) => b.cents - a.cents);
  const debtors = nets
    .map((m) => ({ ...m, cents: Math.round(-m.net * 100) }))
    .filter((m) => m.cents > 0)
    .sort((a, b) => b.cents - a.cents);

  const result: Settlement[] = [];
  let ci = 0;
  let di = 0;
  while (ci < creditors.length && di < debtors.length) {
    const c = creditors[ci];
    const d = debtors[di];
    const cents = Math.min(c.cents, d.cents);
    if (cents > 0) {
      result.push({
        fromOpenid: d.openid,
        fromNickname: d.nickname,
        toOpenid: c.openid,
        toNickname: c.nickname,
        amount: cents / 100
      });
    }
    c.cents -= cents;
    d.cents -= cents;
    if (c.cents <= 0) ci++;
    if (d.cents <= 0) di++;
  }
  return result;
}

export interface CategoryBreakdownItem {
  category: BillCategory;
  amount: number;
  percent: number;
}

/** 按 餐饮 / 住宿 / 交通 / 门票 / 其他 汇总金额与百分比（降序过滤 >0 项） */
export function computeCategoryBreakdown(bills: Bill[]): CategoryBreakdownItem[] {
  const centsMap = new Map<BillCategory, number>();
  BILL_CATEGORIES.forEach((cat) => centsMap.set(cat, 0));

  let totalCents = 0;
  bills.forEach((b) => {
    const cents = Math.round(b.amount * 100);
    if (cents <= 0) return;
    const cat: BillCategory = BILL_CATEGORIES.includes(b.category) ? b.category : '其他';
    centsMap.set(cat, (centsMap.get(cat) || 0) + cents);
    totalCents += cents;
  });

  if (totalCents <= 0) return [];

  return BILL_CATEGORIES
    .map((category) => {
      const cents = centsMap.get(category) || 0;
      return {
        category,
        cents,
        amount: cents / 100,
        percent: Math.round((cents / totalCents) * 100)
      };
    })
    .filter((item) => item.cents > 0)
    .sort((a, b) => b.cents - a.cents)
    .map(({ category, amount, percent }) => ({ category, amount, percent }));
}

/** 生成可发到宿舍/社团微信群的纯文本 AA 结算单（严禁 emoji） */
export function formatGroupSettlementText(params: {
  tripTitle: string;
  totalSpend: number;
  perCapita: number;
  memberCount: number;
  nets: MemberNet[];
  settlements: Settlement[];
  settledKeys?: Set<string>;
}): string {
  const { tripTitle, totalSpend, perCapita, memberCount, nets, settlements, settledKeys } = params;
  const lines: string[] = [
    `【AA 结算单】${tripTitle || '出行账本'}`,
    `共同支出：${fmtAmount(totalSpend)}（${memberCount} 人参与 · 人均约 ${fmtAmount(perCapita)}）`,
    ''
  ];

  if (settlements.length === 0) {
    lines.push('转账清单：账目已两清，无需转账');
  } else {
    lines.push('转账清单：');
    settlements.forEach((s, idx) => {
      const settled = settledKeys ? settledKeys.has(settlementKey(s)) : false;
      const suffix = settled ? '（已结清）' : '';
      lines.push(`${idx + 1}. ${s.fromNickname} -> ${s.toNickname}：${fmtAmount(s.amount)}${suffix}`);
    });
  }

  if (nets.length > 0) {
    lines.push('');
    lines.push('成员净额（+应收 / -应付）：');
    nets.forEach((m) => {
      const sign = m.net > 0.005 ? '+' : m.net < -0.005 ? '-' : '';
      lines.push(`- ${m.nickname}：${sign}${fmtAmount(Math.abs(m.net))}`);
    });
  }

  return lines.join('\n');
}

/** 金额显示：去掉多余的 0 */
export function fmtAmount(n: number): string {
  return `¥${n.toFixed(2).replace(/\.?0+$/, '') || '0'}`;
}
