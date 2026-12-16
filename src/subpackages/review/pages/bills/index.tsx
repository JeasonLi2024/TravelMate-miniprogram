import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Image, Input } from '@tarojs/components';
import Taro, { useRouter, useDidShow } from '@tarojs/taro';
import dayjs from 'dayjs';
import Button from '@/components/Button';
import Empty from '@/components/Empty';
import Icon, { type IconName } from '@/components/Icon';
import MemberName from '@/components/MemberName';
import { tripApi, billApi } from '@/services/api';
import { useUserStore } from '@/stores/user';
import {
  computeMemberNets,
  suggestSettlements,
  computeCategoryBreakdown,
  formatGroupSettlementText,
  settlementKey,
  fmtAmount
} from '@/utils/billSettle';
import type { Trip, Bill, BillCategory, UserIdentity } from '@/types';
import styles from './index.module.scss';

const CATEGORIES: { value: BillCategory; icon: IconName }[] = [
  { value: '餐饮', icon: 'food' },
  { value: '住宿', icon: 'hotel' },
  { value: '交通', icon: 'train' },
  { value: '门票', icon: 'ticket' },
  { value: '其他', icon: 'receipt' }
];

const CATEGORY_BAR_COLORS: Record<BillCategory, string> = {
  餐饮: '#D4B48C',
  住宿: '#8BB89F',
  交通: '#8FB3CC',
  门票: '#E09F7D',
  其他: '#C8C0B2'
};

const SETTLED_STORAGE_PREFIX = 'travelbuddy_bills_settled:';

function readSettledKeys(tripId: string): Set<string> {
  if (!tripId) return new Set();
  try {
    const raw = Taro.getStorageSync(SETTLED_STORAGE_PREFIX + tripId);
    if (!raw) return new Set();
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === 'string'));
    }
    return new Set();
  } catch (e) {
    console.error('[bills] readSettledKeys error:', e);
    return new Set();
  }
}

const BillsPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';
  const user = useUserStore((s) => s.user);

  const [trip, setTrip] = useState<Trip | null>(null);
  const [bills, setBills] = useState<Bill[]>([]);
  const [loading, setLoading] = useState(true);

  const [formOpen, setFormOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<BillCategory>('餐饮');
  const [involved, setInvolved] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [settledKeys, setSettledKeys] = useState<Set<string>>(() => readSettledKeys(tripId));

  const load = async (silent = false) => {
    try {
      const [t, list] = await Promise.all([
        tripApi.getTrip(tripId),
        billApi.list(tripId)
      ]);
      setTrip(t);
      setBills(list);
    } catch (e: any) {
      if (!silent) Taro.showToast({ title: e?.message || '加载失败', icon: 'none' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSettledKeys(readSettledKeys(tripId));
    if (tripId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  useDidShow(() => {
    if (!loading && tripId) load(true);
  });

  const memberIdentityMap = useMemo(() => {
    const map = new Map<string, UserIdentity>();
    for (const m of trip?.members || []) {
      if (m.openid && m.identity) map.set(m.openid, m.identity);
    }
    if (user?._openid && user?.identity && !map.has(user._openid)) {
      map.set(user._openid, user.identity);
    }
    return map;
  }, [trip?.members, user?._openid, user?.identity]);

  const nets = trip ? computeMemberNets(trip, bills) : [];
  const settlements = suggestSettlements(nets);
  const totalSpend = bills.reduce((s, b) => s + b.amount, 0);
  const memberCount = trip?.members?.length || trip?.memberCount || 1;
  const perCapita = memberCount > 0 ? totalSpend / memberCount : 0;
  const breakdown = computeCategoryBreakdown(bills);

  const toggleSettled = (key: string) => {
    setSettledKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      if (tripId) {
        try {
          Taro.setStorageSync(SETTLED_STORAGE_PREFIX + tripId, JSON.stringify(Array.from(next)));
        } catch (e) {
          console.error('[bills] persist settledKeys error:', e);
        }
      }
      return next;
    });
  };

  const copyGroupSettlement = () => {
    if (!trip) return;
    const text = formatGroupSettlementText({
      tripTitle: trip.title,
      totalSpend,
      perCapita,
      memberCount,
      nets,
      settlements,
      settledKeys
    });
    Taro.setClipboardData({ data: text })
      .then(() => Taro.showToast({ title: '已复制群结算单', icon: 'success' }))
      .catch((e) => {
        console.error('[bills] copyGroupSettlement error:', e);
        Taro.showToast({ title: '复制失败', icon: 'none' });
      });
  };

  const openForm = () => {
    setAmount('');
    setTitle('');
    setCategory('餐饮');
    setInvolved((trip?.memberOpenids || []).slice());
    setFormOpen(true);
  };

  const toggleInvolved = (openid: string) => {
    setInvolved((prev) =>
      prev.includes(openid)
        ? prev.filter((o) => o !== openid)
        : [...prev, openid]
    );
  };

  const submit = async () => {
    const amt = Number(amount);
    if (!(amt > 0)) {
      Taro.showToast({ title: '请输入正确金额', icon: 'none' });
      return;
    }
    if (!title.trim()) {
      Taro.showToast({ title: '请填写事项', icon: 'none' });
      return;
    }
    if (involved.length === 0) {
      Taro.showToast({ title: '请选择参与人', icon: 'none' });
      return;
    }
    setSubmitting(true);
    try {
      await billApi.add({
        tripId,
        amount: amt,
        title: title.trim(),
        category,
        involvedOpenids: involved
      });
      setFormOpen(false);
      Taro.showToast({ title: '已记一笔', icon: 'success' });
      load(true);
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '保存失败', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  const removeBill = (bill: Bill) => {
    Taro.showModal({
      title: '删除账单',
      content: `删除「${bill.title} ¥${bill.amount}」？线下结清后请及时删改`,
      confirmColor: '#2E4B3F',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await billApi.delete(bill._id);
          Taro.showToast({ title: '已删除', icon: 'success' });
          load(true);
        } catch (e: any) {
          Taro.showToast({ title: e?.message || '删除失败', icon: 'none' });
        }
      }
    });
  };

  if (loading) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在翻开账本…</Text>
        </View>
      </View>
    );
  }

  if (!trip) {
    return (
      <View className={styles.page}>
        <Empty icon='wallet' title='出行不存在' desc='请从行程详情进入 AA 账本' />
      </View>
    );
  }

  return (
    <View className={styles.page}>
      {/* 顶部总览 */}
      <View className={styles.hero}>
        <View className={styles.heroCols}>
          <View className={styles.heroCol}>
            <Text className={styles.heroLabel}>本次行程共同支出</Text>
            <Text className={styles.heroAmount}>{fmtAmount(totalSpend)}</Text>
          </View>
          <View className={styles.heroDivider} />
          <View className={styles.heroCol}>
            <Text className={styles.heroLabel}>估算人均花费</Text>
            <Text className={styles.heroAmount}>{fmtAmount(perCapita)}</Text>
          </View>
        </View>
        <Text className={styles.heroSub}>
          共 {bills.length} 笔 · {memberCount} 人参与
        </Text>
        {breakdown.length > 0 && (
          <View className={styles.catSummary}>
            <View className={styles.catBar}>
              {breakdown.map((item) => {
                const segStyle = {
                  flexGrow: item.amount,
                  backgroundColor: CATEGORY_BAR_COLORS[item.category]
                };
                return (
                  <View
                    key={item.category}
                    className={styles.catBarSeg}
                    style={segStyle}
                  />
                );
              })}
            </View>
            <View className={styles.catLegend}>
              {breakdown.map((item) => {
                const dotStyle = { backgroundColor: CATEGORY_BAR_COLORS[item.category] };
                return (
                  <View key={item.category} className={styles.catLegendItem}>
                    <View className={styles.catLegendDot} style={dotStyle} />
                    <Text className={styles.catLegendText}>
                      {item.category} {fmtAmount(item.amount)} ({item.percent}%)
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        )}
      </View>

      {/* 结清建议卡 */}
      <View className={styles.settleCard}>
        <View className={styles.settleHead}>
          <View className={styles.settleTitle}>
            <Icon name='scale' size={28} color='#8A6B3F' />
            <Text>结清建议</Text>
          </View>
          <View className={styles.copySettleBtn} onClick={copyGroupSettlement}>
            <Icon name='clipboard' size={24} color='#2E4B3F' />
            <Text className={styles.copySettleText}>复制群结算单</Text>
          </View>
        </View>
        {settlements.length === 0 ? (
          <View className={styles.settleEmpty}>
            <Text>账目已两清，无需转账</Text>
            <Icon name='party' size={24} color='#C99143' />
          </View>
        ) : (
          settlements.map((s) => {
            const key = settlementKey(s);
            const done = settledKeys.has(key);
            return (
              <View
                key={key}
                className={`${styles.settleRow} ${done ? styles.settleRowDone : ''}`}
                onClick={() => toggleSettled(key)}
              >
                <View className={styles.settleText}>
                  <MemberName
                    nickname={s.fromNickname}
                    identity={memberIdentityMap.get(s.fromOpenid)}
                    iconSize={22}
                    textClassName={done ? styles.settleStrike : styles.settleNameText}
                  />
                  <Icon
                    name='arrow-right'
                    size={22}
                    color={done ? '#B0A89A' : '#8A6B3F'}
                    className={styles.settleArrow}
                  />
                  <MemberName
                    nickname={s.toNickname}
                    identity={memberIdentityMap.get(s.toOpenid)}
                    iconSize={22}
                    textClassName={done ? styles.settleStrike : styles.settleNameText}
                  />
                </View>
                <View className={styles.settleRight}>
                  <Text className={`${styles.settleAmount} ${done ? styles.settleAmountDone : ''}`}>
                    {fmtAmount(s.amount)}
                  </Text>
                  <View className={`${styles.settleCheck} ${done ? styles.settleCheckDone : ''}`}>
                    {done && <Icon name='check' size={20} color='#FFFFFF' />}
                  </View>
                  <Text className={`${styles.settleTag} ${done ? styles.settleTagDone : ''}`}>
                    {done ? '已结清' : '结清'}
                  </Text>
                </View>
              </View>
            );
          })
        )}
        <Text className={styles.settleNote}>
          点按建议可标记已结清，无需删除账单即可保留完整消费记录
        </Text>
      </View>

      {/* 成员净额条 */}
      <View className={styles.netsCard}>
        <Text className={styles.netsTitle}>成员净额（+ 应收 / − 应付）</Text>
        {nets.map((m) => (
          <View key={m.openid} className={styles.netRow}>
            <Image className={styles.netAvatar} src={m.avatarUrl || ''} mode='aspectFill' />
            <MemberName
              nickname={m.nickname}
              identity={memberIdentityMap.get(m.openid)}
              iconSize={24}
              className={styles.netName}
              textClassName={styles.netNameText}
            />
            <Text
              className={`${styles.netValue} ${
                m.net > 0.005
                  ? styles.netPos
                  : m.net < -0.005
                    ? styles.netNeg
                    : styles.netZero
              }`}
            >
              {m.net > 0.005 ? '+' : m.net < -0.005 ? '−' : ''}
              {fmtAmount(Math.abs(m.net))}
            </Text>
          </View>
        ))}
      </View>

      {/* 流水列表 */}
      <View className={styles.flowHead}>
        <Text className={styles.flowTitle}>账目流水</Text>
        <Button type='primary' size='sm' icon='plus' onClick={openForm}>
          记一笔
        </Button>
      </View>
      {bills.length === 0 ? (
        <Empty icon='receipt' title='还没有账单' desc='点击「记一笔」开始共同记账' />
      ) : (
        bills.map((b) => (
          <View key={b._id} className={styles.bill}>
            <Image className={styles.billAvatar} src={b.payerAvatar || ''} mode='aspectFill' />
            <View className={styles.billMain}>
              <View className={styles.billLine1}>
                <Text className={styles.billTitle}>{b.title}</Text>
                <Text className={styles.billAmount}>{fmtAmount(b.amount)}</Text>
              </View>
              <View className={styles.billLine2}>
                <View className={styles.billCategory}>
                  <Icon
                    name={
                      CATEGORIES.find((c) => c.value === b.category)?.icon ||
                      'receipt'
                    }
                    size={22}
                    color='#8A6B3F'
                  />
                  <Text>{b.category}</Text>
                </View>
                <Text className={styles.billMeta}>
                  {b.payerNickname} 垫付 · {b.involvedOpenids.length} 人均摊 ·{' '}
                  {dayjs(b.createdAt).format('MM-DD HH:mm')}
                </Text>
              </View>
            </View>
            {b.payerOpenid === user?._openid && (
              <View
                className={styles.billDelete}
                onClick={() => removeBill(b)}
              >
                <Text className={styles.billDeleteText}>删除</Text>
              </View>
            )}
          </View>
        ))
      )}

      {/* 记一笔抽屉 */}
      {formOpen && (
        <View className={styles.mask} onClick={() => setFormOpen(false)}>
          <View className={styles.sheet} onClick={(e) => e.stopPropagation()}>
            <Text className={styles.sheetTitle}>记一笔</Text>

            <View className={styles.field}>
              <Text className={styles.fieldLabel}>金额</Text>
              <Input
                className={styles.input}
                type='digit'
                placeholder='0.00'
                value={amount}
                onInput={(e) => setAmount(e.detail.value)}
              />
            </View>
            <View className={styles.field}>
              <Text className={styles.fieldLabel}>事项</Text>
              <Input
                className={styles.input}
                placeholder='如：晚饭 / 打车 / 门票'
                value={title}
                maxlength={20}
                onInput={(e) => setTitle(e.detail.value)}
              />
            </View>
            <View className={styles.field}>
              <Text className={styles.fieldLabel}>类别</Text>
              <View className={styles.catRow}>
                {CATEGORIES.map((c) => (
                  <View
                    key={c.value}
                    className={`${styles.catChip} ${
                      category === c.value ? styles.catChipOn : ''
                    }`}
                    onClick={() => setCategory(c.value)}
                  >
                    <View className={styles.catInner}>
                      <Icon name={c.icon} size={22} color='#8A6B3F' />
                      <Text className={styles.catText}>{c.value}</Text>
                    </View>
                  </View>
                ))}
              </View>
            </View>
            <View className={styles.field}>
              <Text className={styles.fieldLabel}>
                参与人（{involved.length} 人均摊）
              </Text>
              <View className={styles.catRow}>
                {(trip.members || []).map((m) => (
                  <View
                    key={m.openid}
                    className={`${styles.catChip} ${
                      involved.includes(m.openid) ? styles.catChipOn : ''
                    }`}
                    onClick={() => toggleInvolved(m.openid)}
                  >
                    <Text className={styles.catText}>{m.nickname}</Text>
                  </View>
                ))}
              </View>
            </View>

            <Button
              type='primary'
              size='lg'
              onClick={submit}
              disabled={submitting}
            >
              {submitting ? '保存中…' : '保存账单'}
            </Button>
            <View
              className={styles.sheetCancel}
              onClick={() => setFormOpen(false)}
            >
              <Text className={styles.sheetCancelText}>取消</Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
};

export default BillsPage;
