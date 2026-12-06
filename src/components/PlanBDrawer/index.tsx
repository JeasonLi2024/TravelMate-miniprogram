import React, { useState } from 'react';
import { View, Text } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import { tripApi } from '@/services/api';
import type { PlanBPlan } from '@/types';
import styles from './index.module.scss';

interface Props {
  tripId: string;
  plan: PlanBPlan;
  onClose: () => void;
}

const TIME_SLOT_LABEL: Record<string, string> = {
  morning: '上午',
  afternoon: '下午',
  evening: '晚上'
};

/** 雨天 Plan B 半屏抽屉：替换建议勾选 → 发起投票（≤3 条） */
const PlanBDrawer: React.FC<Props> = ({ tripId, plan, onClose }) => {
  const [picked, setPicked] = useState<number[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const toggle = (idx: number) => {
    setPicked((prev) =>
      prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]
    );
  };

  const submit = async () => {
    if (picked.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const res = await tripApi.createPlanBVote({
        tripId,
        planBId: plan._id,
        pickedIndexes: picked
      });
      Taro.showToast({
        title: res.already ? '该建议已发起过投票' : `已发起 ${res.created} 个投票`,
        icon: 'success'
      });
      onClose();
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '发起失败', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  const f = plan.forecast;

  return (
    <View className={styles.mask} onClick={onClose}>
      <View className={styles.drawer} onClick={(e) => e.stopPropagation()}>
        <View className={styles.head}>
          <View className={styles.titleRow}>
            <Icon name='rain' size={32} color='#2E4B3F' />
            <Text className={styles.title}>雨天 Plan B</Text>
          </View>
          <View className={styles.close} onClick={onClose}>
            <Icon name='close' size={28} color='#8B857A' />
          </View>
        </View>

        <View className={styles.forecastCard}>
          <Text className={styles.forecastText}>
            {f.date} 预报：{f.text} {f.tempMin}~{f.tempMax}°
          </Text>
          <Text className={styles.forecastHint}>
            AI 已为不适合雨天的点位准备室内替换方案，勾选后一键发起投票
          </Text>
        </View>

        <View className={styles.suggestList}>
          {plan.suggestions.map((s, idx) => {
            const on = picked.includes(idx);
            return (
              <View
                key={idx}
                className={`${styles.suggestRow} ${on ? styles.suggestRowOn : ''}`}
                onClick={() => toggle(idx)}
              >
                <View className={styles.checkbox}>
                  <Icon
                    name='check'
                    size={26}
                    color='#B98E5F'
                    className={on ? styles.checkboxMark : styles.checkboxMarkOff}
                  />
                </View>
                <View className={styles.suggestBody}>
                  <Text className={styles.suggestRoute}>
                    第 {s.dayIndex} 天 {TIME_SLOT_LABEL[s.timeSlot] || s.timeSlot} · {s.originalPoi}
                  </Text>
                  <View className={styles.suggestArrow}>
                    <Icon name='arrow-down' size={22} color='#B98E5F' />
                    <Text className={styles.suggestArrowText}>改去</Text>
                  </View>
                  <Text className={styles.suggestPoi}>{s.suggestPoi}</Text>
                  <Text className={styles.suggestReason}>{s.reason}</Text>
                </View>
              </View>
            );
          })}
        </View>

        <Button
          type='primary'
          size='lg'
          block
          loading={submitting}
          disabled={picked.length === 0}
          onClick={submit}
        >
          {picked.length > 0 ? `发起 ${picked.length} 个投票` : '勾选建议后发起投票'}
        </Button>
      </View>
    </View>
  );
};

export default PlanBDrawer;
