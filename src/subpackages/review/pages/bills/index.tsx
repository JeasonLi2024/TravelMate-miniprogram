import React, { useEffect, useState } from 'react';
import { View, Text, Image, Input } from '@tarojs/components';
import Taro, { useRouter, useDidShow } from '@tarojs/taro';
import dayjs from 'dayjs';
import Button from '@/components/Button';
import Empty from '@/components/Empty';
import Icon, { type IconName } from '@/components/Icon';
import { tripApi, billApi } from '@/services/api';
import { useUserStore } from '@/stores/user';
import {
  computeMemberNets,
  suggestSettlements,
  fmtAmount
} from '@/utils/billSettle';
import type { Trip, Bill, BillCategory } from '@/types';
import styles from './index.module.scss';

const CATEGORIES: { value: BillCategory; icon: IconName }[] = [
  { value: '餐饮', icon: 'food' },
  { value: '住宿', icon: 'hotel' },
  { value: '交通', icon: 'train' },
  { value: '门票', icon: 'ticket' },
  { value: '其他', icon: 'receipt' }
];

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
    if (tripId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  useDidShow(() => {
    if (!loading && tripId) load(true);
  });

  const nets = trip ? computeMemberNets(trip, bills) : [];
  const settlements = suggestSettlements(nets);
  const totalSpend = bills.reduce((s, b) => s + b.amount, 0);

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
        <Text className={styles.heroLabel}>本次行程共同支出</Text>
        <Text className={styles.heroAmount}>{fmtAmount(totalSpend)}</Text>
        <Text className={styles.heroSub}>
          共 {bills.length} 笔 · {trip.members?.length || trip.memberCount} 人参与
        </Text>
      </View>

      {/* 结清建议卡 */}
      <View className={styles.settleCard}>
        <View className={styles.settleTitle}>
          <Icon name='scale' size={28} color='#8A6B3F' />
          <Text>结清建议</Text>
        </View>
        {settlements.length === 0 ? (
          <View className={styles.settleEmpty}>
            <Text>账目已两清，无需转账</Text>
            <Icon name='party' size={24} color='#C99143' />
          </View>
        ) : (
          settlements.map((s, i) => (
            <View key={i} className={styles.settleRow}>
              <View className={styles.settleText}>
                <Text>{s.fromNickname}</Text>
                <Icon name='arrow-right' size={22} color='#B0A89A' />
                <Text>{s.toNickname}</Text>
              </View>
              <Text className={styles.settleAmount}>{fmtAmount(s.amount)}</Text>
            </View>
          ))
        )}
        <Text className={styles.settleNote}>实时计算不落库，线下转账后请删改账目</Text>
      </View>

      {/* 成员净额条 */}
      <View className={styles.netsCard}>
        <Text className={styles.netsTitle}>成员净额（+ 应收 / − 应付）</Text>
        {nets.map((m) => (
          <View key={m.openid} className={styles.netRow}>
            <Image className={styles.netAvatar} src={m.avatarUrl} mode='aspectFill' />
            <Text className={styles.netName}>{m.nickname}</Text>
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
            <Image className={styles.billAvatar} src={b.payerAvatar} mode='aspectFill' />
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
