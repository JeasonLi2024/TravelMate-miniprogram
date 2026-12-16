import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Input } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import Tag from '@/components/Tag';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import {
  SEASON_OPTIONS,
  BUDGET_LEVELS,
  BLINDBOX_EXCLUDES,
  CAMPUS_HOT_CITIES,
  MAX_TRIP_DAYS
} from '@/utils/constants';
import { aiApi } from '@/services/api';
import { useUserStore } from '@/stores/user';
import type { User } from '@/types';
import styles from './draw.module.scss';

/** 按当前月份推算默认季节（3-5 春、6-8 夏、9-11 秋、12-2 冬） */
function getDefaultSeason(): string {
  const month = new Date().getMonth() + 1;
  if (month >= 3 && month <= 5) return SEASON_OPTIONS[0].label;
  if (month >= 6 && month <= 8) return SEASON_OPTIONS[1].label;
  if (month >= 9 && month <= 11) return SEASON_OPTIONS[2].label;
  return SEASON_OPTIONS[3].label;
}

const DAY_QUICK_MARKS = [1, 2, 3, 5, 7];

function resolveDefaultBudget(u: User | null): string {
  const p = u?.travelProfile;
  if (p && BUDGET_LEVELS.some((b) => b.label === p.budgetLevel)) {
    return p.budgetLevel;
  }
  return u?.identity === 'public' ? BUDGET_LEVELS[2].label : BUDGET_LEVELS[1].label;
}

function resolveDefaultDeparture(u: User | null): string {
  return u?.travelProfile?.campusCity || u?.socialProfile?.homeCity || '';
}

const BlindboxDrawPage: React.FC = () => {
  const user = useUserStore((s) => s.user);
  const ensureLogin = useUserStore((s) => s.ensureLogin);
  const isPublic = user?.identity === 'public';

  const departureTouchedRef = useRef(false);
  const budgetTouchedRef = useRef(false);
  const excludesTouchedRef = useRef(false);

  // 预算/排除项/出发城市默认带入偏好档案与身份画像；未手动覆盖前随登录态实时同步
  const [budget, setBudget] = useState(() => resolveDefaultBudget(useUserStore.getState().user));
  const [days, setDays] = useState(2);
  const [season, setSeason] = useState(() => getDefaultSeason());
  const [departure, setDeparture] = useState(() =>
    resolveDefaultDeparture(useUserStore.getState().user)
  );
  const [excludes, setExcludes] = useState<string[]>(() => {
    const p = useUserStore.getState().user?.travelProfile;
    return p ? Array.from(new Set((p.avoid || []).filter((x) => BLINDBOX_EXCLUDES.includes(x)))) : [];
  });
  const [drawing, setDrawing] = useState(false);

  useDidShow(() => {
    ensureLogin().catch((err) => {
      console.error('[blindbox/draw] ensureLogin 失败:', err);
    });
  });

  useEffect(() => {
    if (!user) return;
    if (!departureTouchedRef.current) {
      setDeparture(resolveDefaultDeparture(user));
    }
    if (!budgetTouchedRef.current) {
      setBudget(resolveDefaultBudget(user));
    }
    if (!excludesTouchedRef.current) {
      const p = user.travelProfile;
      setExcludes(
        p ? Array.from(new Set((p.avoid || []).filter((x) => BLINDBOX_EXCLUDES.includes(x)))) : []
      );
    }
  }, [user]);

  const toggleExclude = (label: string) => {
    excludesTouchedRef.current = true;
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
        <View className={styles.identityHintPill}>
          <Icon name={isPublic ? 'briefcase' : 'graduation'} size={24} color='#2E4B3F' />
          <Text className={styles.identityHintText}>
            {isPublic
              ? '已按社会出行默认带入常住城与预算'
              : '已按高校档案默认带入出发城与学生预算'}
          </Text>
        </View>
      </View>

      {/* 出发城市 */}
      <View className={styles.section}>
        <Text className={styles.label}>
          {isPublic ? '常住出发城市' : '高校出发城市'}
        </Text>
        <View className={styles.inputWrap}>
          <Input
            className={styles.input}
            placeholder={isPublic ? '如：上海 / 成都' : '如：南京 / 成都'}
            placeholderClass={styles.placeholder}
            value={departure}
            maxlength={12}
            onInput={(e) => {
              departureTouchedRef.current = true;
              setDeparture(e.detail.value);
            }}
          />
        </View>
        <View className={styles.hotCities}>
          {CAMPUS_HOT_CITIES.map((city) => {
            const active = departure.trim() === city;
            return (
              <View
                key={city}
                className={`${styles.cityChip} ${active ? styles.cityChipActive : ''}`}
                onClick={() => {
                  departureTouchedRef.current = true;
                  setDeparture(city);
                }}
              >
                <Text className={active ? styles.cityChipTextActive : styles.cityChipText}>
                  {city}
                </Text>
              </View>
            );
          })}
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
              onClick={() => {
                budgetTouchedRef.current = true;
                setBudget(b.label);
              }}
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
            {DAY_QUICK_MARKS.map((n) => (
              <View
                key={n}
                className={styles.stepMarkWrap}
                onClick={() => setDays(n)}
              >
                <View className={days === n ? styles.stepMarkActive : styles.stepMark} />
                <Text className={days === n ? styles.stepMarkLabelActive : styles.stepMarkLabel}>
                  {n}天
                </Text>
              </View>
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
