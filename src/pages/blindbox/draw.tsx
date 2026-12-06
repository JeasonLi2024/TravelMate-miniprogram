import React, { useState } from 'react';
import { View, Text, Input } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Tag from '@/components/Tag';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import {
  SEASON_OPTIONS,
  BUDGET_LEVELS,
  BLINDBOX_EXCLUDES,
  MAX_TRIP_DAYS
} from '@/utils/constants';
import { aiApi } from '@/services/api';
import { useUserStore } from '@/stores/user';
import styles from './draw.module.scss';

const BlindboxDrawPage: React.FC = () => {
  // 预算/排除项默认带入偏好档案（挂载即预填，先于任何交互；无档案时用原默认）
  const [budget, setBudget] = useState(() => {
    const p = useUserStore.getState().user?.travelProfile;
    // budgetLevel 与本页同源 BUDGET_LEVELS.label，精确命中；未命中保持默认档
    return p && BUDGET_LEVELS.some((b) => b.label === p.budgetLevel)
      ? p.budgetLevel
      : BUDGET_LEVELS[1].label;
  });
  const [days, setDays] = useState(3);
  const [season, setSeason] = useState(SEASON_OPTIONS[1].label);
  const [departure, setDeparture] = useState('');
  const [excludes, setExcludes] = useState<string[]>(() => {
    const p = useUserStore.getState().user?.travelProfile;
    return p ? Array.from(new Set((p.avoid || []).filter((x) => BLINDBOX_EXCLUDES.includes(x)))) : [];
  });
  const [drawing, setDrawing] = useState(false);

  const toggleExclude = (label: string) => {
    setExcludes((prev) =>
      prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]
    );
  };

  const onDraw = async () => {
    if (!departure.trim()) {
      Taro.showToast({ title: '填写出发城市，好算距离', icon: 'none' });
      return;
    }
    setDrawing(true);
    try {
      const res = await aiApi.blindbox({
        budget,
        days,
        season,
        departure: departure.trim(),
        excludes
      });
      Taro.redirectTo({
        url: `/pages/blindbox/reveal?blindboxId=${res.blindboxId}&budget=${encodeURIComponent(budget)}&days=${days}`
      });
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '抽取失败，请重试', icon: 'none' });
    } finally {
      setDrawing(false);
    }
  };

  return (
    <View className={styles.page}>
      <View className={styles.header}>
        <Text className={styles.title}>先定约束，再开盒子</Text>
        <Text className={styles.sub}>
          三个盒子，一个目的地 · 抽中前谁也不知道结果
        </Text>
      </View>

      {/* 出发城市 */}
      <View className={styles.section}>
        <Text className={styles.label}>出发城市</Text>
        <View className={styles.inputWrap}>
          <Input
            className={styles.input}
            placeholder='如：成都'
            placeholderClass={styles.placeholder}
            value={departure}
            maxlength={12}
            onInput={(e) => setDeparture(e.detail.value)}
          />
        </View>
      </View>

      {/* 预算 */}
      <View className={styles.section}>
        <Text className={styles.label}>预算档位</Text>
        <View className={styles.grid2}>
          {BUDGET_LEVELS.map((b) => (
            <View
              key={b.label}
              className={`${styles.opt} ${budget === b.label ? styles.optActive : ''}`}
              onClick={() => setBudget(b.label)}
            >
              <Text className={budget === b.label ? styles.optTextActive : styles.optText}>
                {b.label}
              </Text>
              <Text className={styles.optDesc}>{b.desc}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* 天数 */}
      <View className={styles.section}>
        <View className={styles.labelRow}>
          <Text className={styles.label}>出行天数</Text>
          <Text className={styles.daysNum}>{days} 天</Text>
        </View>
        <View className={styles.stepper}>
          <View className={styles.stepBtn} onClick={() => setDays(Math.max(1, days - 1))}>
            <Icon name='minus' size={28} color='#2E4B3F' />
          </View>
          <View className={styles.stepBar}>
            {[1, 3, 5, 7, MAX_TRIP_DAYS].map((n) => (
              <View
                key={n}
                className={days === n ? styles.stepMarkActive : styles.stepMark}
                onClick={() => setDays(n)}
              />
            ))}
          </View>
          <View className={styles.stepBtn} onClick={() => setDays(Math.min(MAX_TRIP_DAYS, days + 1))}>
            <Icon name='plus' size={28} color='#2E4B3F' />
          </View>
        </View>
      </View>

      {/* 季节 */}
      <View className={styles.section}>
        <Text className={styles.label}>偏好季节</Text>
        <View className={styles.chipRow}>
          {SEASON_OPTIONS.map((s) => (
            <Tag
              key={s.label}
              label={s.label}
              icon={s.icon}
              selected={season === s.label}
              onClick={() => setSeason(s.label)}
            />
          ))}
        </View>
      </View>

      {/* 排除项 */}
      <View className={styles.section}>
        <Text className={styles.label}>不想出现</Text>
        <View className={styles.chipRow}>
          {BLINDBOX_EXCLUDES.map((x) => (
            <Tag
              key={x}
              label={x}
              selected={excludes.includes(x)}
              onClick={() => toggleExclude(x)}
            />
          ))}
        </View>
      </View>

      <View className={styles.footer}>
        <Button type='accent' size='lg' block loading={drawing} icon='gift' onClick={onDraw}>
          抽取盲盒
        </Button>
        <Text className={styles.notice}>盲盒结果为灵感推荐，不构成消费承诺</Text>
      </View>
    </View>
  );
};

export default BlindboxDrawPage;
