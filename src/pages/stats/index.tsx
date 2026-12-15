import React, { useEffect, useState } from 'react';
import { View, Text } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import Empty from '@/components/Empty';
import SectionTitle from '@/components/SectionTitle';
import Icon, { type IconName } from '@/components/Icon';
import { statsApi } from '@/services/api';
import { minutesToText } from '@/utils/format';
import type { TripStats } from '@/types';
import styles from './index.module.scss';

const REVIEW_ENTRIES: { icon: IconName; label: string; path: string }[] = [
  { icon: 'map', label: '活点地图', path: 'map/marauders' },
  { icon: 'book', label: '照片故事', path: 'story/view' },
  { icon: 'film', label: '视频素材包', path: 'videopack/view' }
];

const StatsPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';
  const [stats, setStats] = useState<TripStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    statsApi
      .getTripStats(tripId)
      .then(setStats)
      .catch(() => Taro.showToast({ title: '加载失败', icon: 'none' }))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  if (loading || !stats) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在统计…</Text>
        </View>
      </View>
    );
  }

  const maxMinutes = Math.max(...stats.poiRanking.map((p) => p.minutes), 1);
  const hasEnough = stats.checkinCount >= 2;

  const cards: { value: string; unit: string; label: string; icon: IconName }[] = [
    { value: `${stats.days}`, unit: '天', label: '旅程天数', icon: 'calendar' },
    { value: `${stats.checkinCount}`, unit: '次', label: '打卡次数', icon: 'pin' },
    { value: `${stats.photoCount}`, unit: '张', label: '照片总数', icon: 'camera' },
    {
      value: hasEnough ? `${minutesToText(stats.totalStayMinutes)}` : '—',
      unit: '',
      label: '总停留时长',
      icon: 'clock'
    }
  ];

  return (
    <View className={styles.page}>
      <SectionTitle title='旅程总结' subtitle='数据来自大家的打卡记录' />

      {/* 数据卡 2×2 */}
      <View className={styles.statGrid}>
        {cards.map((c) => (
          <View key={c.label} className={styles.statCard}>
            <Icon name={c.icon} size={40} color='#B98E5F' className={styles.statIcon} />
            <View className={styles.statValueRow}>
              <Text className={styles.statValue}>{c.value}</Text>
              {c.unit && <Text className={styles.statUnit}>{c.unit}</Text>}
            </View>
            <Text className={styles.statLabel}>{c.label}</Text>
          </View>
        ))}
      </View>

      {/* 里程估算 */}
      <View className={styles.mileageCard}>
        <Text className={styles.mileageLabel}>足迹里程（估算）</Text>
        <Text className={styles.mileageValue}>
          {hasEnough ? `${stats.mileageKm} km` : '—'}
        </Text>
        {!hasEnough && (
          <Text className={styles.mileageHint}>打卡少于 2 次，暂无法估算</Text>
        )}
      </View>

      {/* POI 停留排行 */}
      <SectionTitle title='最流连的地方' subtitle='按停留时长排序' />
      <View className={styles.rankCard}>
        {stats.poiRanking.length === 0 && (
          <Text className={styles.rankEmpty}>还没有打卡记录</Text>
        )}
        {stats.poiRanking.map((p, i) => (
          <View key={p.poiName} className={styles.rankRow}>
            <Text className={`${styles.rankNum} ${i < 3 ? styles.rankNumTop : ''}`}>
              {i + 1}
            </Text>
            <View className={styles.rankBody}>
              <View className={styles.rankNameRow}>
                <Text className={styles.rankName}>{p.poiName}</Text>
                <Text className={styles.rankMinutes}>
                  {minutesToText(p.minutes)} · {p.photoCount} 张照片
                </Text>
              </View>
              <View className={styles.rankBarBg}>
                <View
                  className={styles.rankBarFill}
                  style={{ width: `${Math.round((p.minutes / maxMinutes) * 100)}%` }}
                />
              </View>
            </View>
          </View>
        ))}
      </View>

      {/* 回顾聚合入口 */}
      <SectionTitle title='旅程回顾' subtitle='把回忆再刷一遍' />
      <View className={styles.reviewGrid}>
        {REVIEW_ENTRIES.map((r) => (
          <View
            key={r.path}
            className={styles.reviewCard}
            onClick={() =>
              Taro.navigateTo({
                url: `/subpackages/review/pages/${r.path}?tripId=${tripId}`
              })
            }
          >
            <Icon name={r.icon} size={44} color='#2E4B3F' className={styles.reviewIcon} />
            <Text className={styles.reviewLabel}>{r.label}</Text>
            <Icon name='chevron-right' size={24} color='#B0A89A' className={styles.reviewArrow} />
          </View>
        ))}
      </View>

      <View className={styles.shareWrap}>
        <View
          className={styles.shareBtn}
          onClick={() =>
            Taro.navigateTo({ url: `/subpackages/review/pages/poster/index?tripId=${tripId}` })
          }
        >
          <Text className={styles.shareText}>生成回顾海报</Text>
        </View>
      </View>
    </View>
  );
};

export default StatsPage;
