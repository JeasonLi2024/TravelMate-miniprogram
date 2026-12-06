// ============================================
// 行程透明卡（报平安 · 免登录脱敏只读，设计文档 §6）
// weapp：tripApi.getTripPublicCard（登录态调用，云端不校验）
// H5：@cloudbase/js-sdk 匿名登录 → callFunction（需控制台开启匿名登录）
// 降级：数据通道失败 → 封面区 +「行程详情请向分享人了解」静态提示卡
// ============================================
import React, { useEffect, useState } from 'react';
import { View, Text, Image } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Icon from '@/components/Icon';
import { tripApi } from '@/services/api';
import { TRIP_STATUS_META } from '@/utils/constants';
import { formatDateRange } from '@/utils/format';
import type { TripPublicCard } from '@/types';
import styles from './sharecard.module.scss';

declare global {
  interface Window {
    cloudbase?: {
      init: (opts: { env: string }) => any;
    };
  }
}

const CLOUD_ENV_ID = 'cloud1-d3gzdlhfm7897bdd6';

/** H5 通道：匿名登录（未开启则降级为未登录模式直调）→ 云函数 */
async function fetchViaCloudBase(tripId: string): Promise<TripPublicCard> {
  if (!window.cloudbase) throw new Error('SDK 未加载');
  const app = window.cloudbase.init({ env: CLOUD_ENV_ID });
  try {
    // 优先匿名登录（控制台「认证管理 → 登录方式 → 匿名登录」开启时生效）
    const auth = app.auth({ persistence: 'local' });
    const state = await auth.getLoginState();
    if (!state) {
      await auth.anonymousAuthProvider().signIn();
    }
  } catch (e) {
    // 匿名登录未开启（100007）等：降级为「未登录用户访问」模式直调（需控制台开启未登录访问权限）
    console.warn('[sharecard] 匿名登录不可用，尝试未登录模式:', e);
  }
  const res = await app.callFunction({
    name: 'publiccard',
    data: { tripId }
  });
  const r = res.result;
  if (!r || r.code !== 0) throw new Error(r?.message || '加载失败');
  return r.data as TripPublicCard;
}

const TrustCardPage: React.FC = () => {
  const tripId = Taro.getCurrentInstance().router?.params?.tripId || '';
  const [card, setCard] = useState<TripPublicCard | null>(null);
  const [degraded, setDegraded] = useState(false);

  useEffect(() => {
    if (!tripId) {
      setDegraded(true);
      return;
    }
    const fetcher =
      process.env.TARO_ENV === 'weapp'
        ? tripApi.getTripPublicCard(tripId)
        : fetchViaCloudBase(tripId);
    fetcher
      .then(setCard)
      .catch(() => setDegraded(true));
  }, [tripId]);

  const statusMeta = card ? TRIP_STATUS_META[card.status] : null;

  const memberLabel = (m: TripPublicCard['members'][number]) => {
    if (m.isNewcomer) return '新搭子';
    if (m.star == null) return '暂无评价';
    return `${m.star} 星 · ${m.completedTrips} 次同行`;
  };

  const handleCopyLink = () => {
    const base =
      process.env.TARO_ENV === 'h5'
        ? window.location.origin + window.location.pathname
        : '';
    const url = `${base}#/pages/trip/sharecard?tripId=${tripId}`;
    Taro.setClipboardData({ data: url }).catch(() => undefined);
  };

  return (
    <View className={styles.page}>
      <View className={styles.wrap}>
        {/* 1. 封面区（全卡唯一深色块） */}
        <View className={styles.cover}>
          <View className={styles.coverTopRow}>
            <Text className={styles.coverCity}>
              {card ? card.destination.city || '—' : '旅行中'}
            </Text>
            <Text className={styles.coverBadge}>
              {statusMeta ? statusMeta.label : '行程卡'}
            </Text>
          </View>
          <Text className={styles.coverName}>
            {card ? card.destination.name || card.title : '出行搭子'}
          </Text>
          <Text className={styles.coverMeta}>
            {card
              ? `${formatDateRange(card.startDate, card.endDate)} · ${
                  card.dayProgress.total
                } 天`
              : '行程透明卡'}
          </Text>
        </View>

        {/* 2. 信誉墙（视觉焦点） */}
        {card && card.members.length > 0 && (
          <View className={styles.wall}>
            <Text className={styles.wallTitle}>同行搭子 · 信誉墙</Text>
            {card.members.map((m, i) => (
              <View key={i} className={styles.wallRow}>
                {m.avatarUrl ? (
                  <Image className={styles.avatar} src={m.avatarUrl} />
                ) : (
                  <View className={styles.avatarFallback}>
                    <Text className={styles.avatarFallbackText}>
                      {(m.nickname || '?').slice(0, 1)}
                    </Text>
                  </View>
                )}
                <Text className={styles.nickname}>{m.nickname}</Text>
                <Text className={styles.trust}>{memberLabel(m)}</Text>
              </View>
            ))}
          </View>
        )}

        {/* 3. 进度 + 应急 */}
        {card && (
          <>
            <View className={styles.progressCard}>
              <View className={styles.progressCol}>
                <Text className={styles.progressNum}>
                  {card.dayProgress.total > 0
                    ? `第 ${Math.max(card.dayProgress.day, 0)} 天`
                    : '未开始'}
                </Text>
                <Text className={styles.progressLabel}>行程进度</Text>
              </View>
              <View className={styles.progressCol}>
                <Text className={styles.progressNum}>{card.checkinCount}</Text>
                <Text className={styles.progressLabel}>打卡</Text>
              </View>
              <View className={styles.progressCol}>
                <Text className={styles.progressNum}>{card.photoCount}</Text>
                <Text className={styles.progressLabel}>照片</Text>
              </View>
            </View>

            <View className={styles.emergencyBar}>
              <View className={styles.emergencyCell}>
                <Text className={styles.emergencyNum}>{card.emergency.consular}</Text>
                <Text className={styles.emergencyLabel}>全球领保</Text>
              </View>
              <View className={styles.emergencyCell}>
                <Text className={styles.emergencyNum}>
                  {card.emergency.police}·{card.emergency.medical}
                </Text>
                <Text className={styles.emergencyLabel}>报警·急救</Text>
              </View>
              <View className={styles.emergencyCell}>
                <Text className={styles.emergencyNum} numberOfLines={1}>
                  {card.weather
                    ? `${card.weather.text} ${card.weather.tempMin}~${card.weather.tempMax}°`
                    : '—'}
                </Text>
                <Text className={styles.emergencyLabel}>目的地天气</Text>
              </View>
            </View>
          </>
        )}

        {/* 降级提示卡（匿名登录不可用/数据缺失） */}
        {degraded && (
          <View className={styles.degradedCard}>
            <View className={styles.degradedTitle}>
              <Icon name='shield' size={32} color='#B98E5F' />
              <Text>这是一张行程透明卡</Text>
            </View>
            <Text className={styles.degradedDesc}>
              行程详情请向分享人了解。透明卡仅展示脱敏信息，不含成员联系方式与实时位置。
            </Text>
          </View>
        )}

        {/* 操作行（weapp 预览页提供复制链接；H5 亦可用） */}
        {!degraded && (
          <View className={styles.actionRow} onClick={handleCopyLink}>
            <View className={styles.actionText}>
              <Icon name='link' size={24} color='#B98E5F' />
              <Text>复制卡片链接</Text>
            </View>
          </View>
        )}

        {/* 4. 品牌脚标 */}
        <Text className={styles.footer}>出行搭子 · 透明行程卡</Text>
      </View>
    </View>
  );
};

export default TrustCardPage;
