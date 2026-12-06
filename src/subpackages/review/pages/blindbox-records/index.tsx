import React, { useEffect, useState } from 'react';
import { View, Text } from '@tarojs/components';
import Taro from '@tarojs/taro';
import dayjs from 'dayjs';
import Button from '@/components/Button';
import Empty from '@/components/Empty';
import Icon from '@/components/Icon';
import { aiApi } from '@/services/api';
import type { BlindboxConstraints, BlindboxRecord } from '@/types/blindbox';
import styles from './index.module.scss';

/** 约束兜底：存量盒子 constraints 缺失时也能渲染（降级可辨识） */
const FALLBACK_CONSTRAINTS: BlindboxConstraints = {
  budget: '不限预算',
  days: 0,
  season: '不限',
  excludes: []
};

const BlindboxRecordsPage: React.FC = () => {
  const [records, setRecords] = useState<BlindboxRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const list = await aiApi.myBlindboxes();
      setRecords(list);
    } catch (e: any) {
      console.error('[blindbox-records] 加载失败:', e?.message || e);
      Taro.showToast({ title: e?.message || '加载失败，请重试', icon: 'none' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openReveal = (id: string) => {
    // 记录续开：不带 budget/days 参数，揭晓页从 reveal 返回体回填 constraints
    Taro.navigateTo({ url: `/pages/blindbox/reveal?blindboxId=${id}` });
  };

  const goDraw = () => {
    Taro.navigateTo({ url: '/pages/blindbox/draw' });
  };

  if (loading) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在翻找你的盲盒…</Text>
        </View>
      </View>
    );
  }

  if (records.length === 0) {
    return (
      <View className={styles.page}>
        <Empty
          icon='gift'
          title='没有待开启的盲盒'
          desc='抽一个盲盒，目的地由手气决定'
          actionText='去抽盲盒'
          onAction={goDraw}
        />
      </View>
    );
  }

  return (
    <View className={styles.page}>
      <View className={styles.header}>
        <Text className={styles.title}>盲盒记录</Text>
        <Text className={styles.sub}>还没打开的盒子都在这里，随时继续揭晓</Text>
      </View>
      <View className={styles.list}>
        {records.map((r) => {
          const c = r.constraints || FALLBACK_CONSTRAINTS;
          return (
            <View key={r._id} className={styles.card}>
              <View className={styles.cardTop}>
                <View className={styles.badge}>
                  <Icon name='gift' size={36} color='#B98E5F' />
                </View>
                <View className={styles.cardTitleWrap}>
                  <Text className={styles.cardTitle}>待开启的盲盒</Text>
                  <Text className={styles.cardTime}>
                    抽取于 {r.createdAt ? dayjs(r.createdAt).format('YYYY-MM-DD HH:mm') : '—'}
                  </Text>
                </View>
              </View>
              <View className={styles.meta}>
                <Text className={styles.metaText}>
                  {c.budget} · {c.days > 0 ? `${c.days} 天` : '天数不限'} · {c.season}
                </Text>
                {c.departure && (
                  <Text className={styles.metaText}>从 {c.departure} 出发</Text>
                )}
                {c.excludes.length > 0 && (
                  <Text className={styles.metaText}>避开：{c.excludes.join('、')}</Text>
                )}
              </View>
              <Button
                type='accent'
                size='md'
                block
                icon='sparkles'
                onClick={() => openReveal(r._id)}
              >
                去开盒
              </Button>
            </View>
          );
        })}
      </View>
    </View>
  );
};

export default BlindboxRecordsPage;
