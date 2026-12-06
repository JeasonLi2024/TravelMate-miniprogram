import React, { useMemo, useState } from 'react';
import { View, Text, Input } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Icon from '@/components/Icon';
import { tripApi } from '@/services/api';
import type { TripMember } from '@/types';
import styles from './index.module.scss';

interface Props {
  tripId: string;
  /** 待评成员（已排除自己与已评） */
  members: TripMember[];
  onDone: () => void;
  onClose: () => void;
}

interface DimState {
  punctual: number;
  friendly: number;
  safety: number;
  comment: string;
}

const DIM_LABELS: { key: keyof Omit<DimState, 'comment'>; label: string }[] = [
  { key: 'punctual', label: '准点靠谱' },
  { key: 'friendly', label: '好相处' },
  { key: 'safety', label: '安全意识' }
];

const defaultDim = (): DimState => ({ punctual: 5, friendly: 5, safety: 5, comment: '' });

/** 星级选择行（1-5 可点；描边↔实心 crossfade 形变，morphicons 思路的 CSS 实现） */
const StarRow: React.FC<{
  label: string;
  value: number;
  onChange: (v: number) => void;
}> = ({ label, value, onChange }) => (
  <View className={styles.starRow}>
    <Text className={styles.starLabel}>{label}</Text>
    <View className={styles.stars}>
      {[1, 2, 3, 4, 5].map((i) => (
        <View key={i} className={styles.star} onClick={() => onChange(i)}>
          <Icon name='star' size={40} color='#D8D2C4' />
          <Icon
            name='star-fill'
            size={40}
            color='#B98E5F'
            className={i <= value ? styles.starFillOn : styles.starFillOff}
          />
        </View>
      ))}
    </View>
    <Text className={styles.starVal}>{value} 分</Text>
  </View>
);

/** 行程互评半屏抽屉：行程结束后给同行搭子打分 */
const RateSheet: React.FC<Props> = ({ tripId, members, onDone, onClose }) => {
  const [dims, setDims] = useState<Record<string, DimState>>({});
  const [submitting, setSubmitting] = useState(false);

  const dimOf = (openid: string): DimState => dims[openid] || defaultDim();
  const setDim = (openid: string, patch: Partial<DimState>) =>
    setDims((prev) => ({ ...prev, [openid]: { ...defaultDim(), ...prev[openid], ...patch } }));

  const targets = useMemo(() => members, [members]);

  const submit = async () => {
    if (submitting || targets.length === 0) return;
    setSubmitting(true);
    try {
      const ratings = targets.map((m) => {
        const d = dimOf(m.openid);
        return {
          toOpenid: m.openid,
          punctual: d.punctual,
          friendly: d.friendly,
          safety: d.safety,
          comment: d.comment.trim() || undefined
        };
      });
      const res = await tripApi.rateTripmates(tripId, ratings);
      const { written } = res || { written: 0 };
      if (written > 0) {
        Taro.showToast({ title: `已评价 ${written} 位搭子`, icon: 'success' });
      }
      onDone();
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '提交失败，稍后重试', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  if (targets.length === 0) {
    return (
      <View className={styles.mask} onClick={onClose}>
        <View className={styles.drawer} onClick={(e) => e.stopPropagation()}>
          <View className={styles.head}>
            <Text className={styles.title}>互评</Text>
            <View className={styles.close} onClick={onClose}>
              <Icon name='close' size={28} color='#8B857A' />
            </View>
          </View>
          <View className={styles.emptyBox}>
            <Text className={styles.emptyText}>本行程的搭子都已互评过啦</Text>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View className={styles.mask} onClick={onClose}>
      <View className={styles.drawer} onClick={(e) => e.stopPropagation()}>
        <View className={styles.head}>
          <Text className={styles.title}>给同行搭子打个分</Text>
          <View className={styles.close} onClick={onClose}>
            <Icon name='close' size={28} color='#8B857A' />
          </View>
        </View>

        <View className={styles.list}>
          {targets.map((m) => {
            const d = dimOf(m.openid);
            return (
              <View key={m.openid} className={styles.memberCard}>
                <View className={styles.memberHead}>
                  <Text className={styles.memberName}>{m.nickname}</Text>
                  <Text className={styles.memberHint}>仅同行成员可见</Text>
                </View>
                {DIM_LABELS.map((dim) => (
                  <StarRow
                    key={dim.key}
                    label={dim.label}
                    value={d[dim.key]}
                    onChange={(v) => setDim(m.openid, { [dim.key]: v } as Partial<DimState>)}
                  />
                ))}
                <Input
                  className={styles.commentInput}
                  placeholder='一句话评价（可选）'
                  value={d.comment}
                  maxlength={100}
                  onInput={(e) => setDim(m.openid, { comment: e.detail.value })}
                />
              </View>
            );
          })}
        </View>

        <View className={`${styles.submitBtn} ${submitting ? styles.submitting : ''}`} onClick={submit}>
          <Text className={styles.submitText}>{submitting ? '提交中…' : `提交 ${targets.length} 位搭子的评价`}</Text>
        </View>
        <Text className={styles.foot}>评分将沉淀到搭子的靠谱档案，提交后不可修改</Text>
      </View>
    </View>
  );
};

export default RateSheet;
