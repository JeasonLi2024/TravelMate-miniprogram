import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Empty from '@/components/Empty';
import { callFunction } from '@/services/cloud';
import { nearbySearch, type NearbyPoi } from '@/utils/poisearch';
import styles from './index.module.scss';

const isWeapp = process.env.TARO_ENV === 'weapp';

interface Props {
  /** 受控显隐（父级条件渲染，关闭即卸载并重置状态） */
  visible: boolean;
  tripId: string;
  /** 加入的目标天（行中 = 今天） */
  dayIndex: number;
  /** 出发日期（头部「第 N 天 · 日期」展示用） */
  tripStartDate?: string;
  /** 推荐圆心（父级决定：地图视野中心 / 今日首点 / 目的地中心） */
  origin?: { lat: number; lng: number };
  /** 已在行程中的点位名（精确同名排除） */
  existingPoiNames: string[];
  /** 加入成功后回调（父级刷新行程数据） */
  onAdded?: () => void;
  onClose: () => void;
}

/** 每人每日推荐次数（本地计数，日期为键；腾讯 place-search 个人 Key 200 次/日，必须收紧） */
const DAILY_LIMIT = 10;
/** 负缓存：记住最近 3 次成功推荐返回过的点（按出行隔离） */
const SEEN_GEN_MAX = 3;
const SEEN_ID_MAX = 30;
const NEARBY_RADIUS = 1500;

type Phase = 'loading' | 'done' | 'error' | 'quota' | 'noOrigin';

/** 本地时区 YYYY-MM-DD（配额计数键） */
const todayKey = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
};

function readStore<T>(key: string): T | null {
  try {
    const v = Taro.getStorageSync(key);
    return v === '' || v === undefined || v === null ? null : (v as T);
  } catch (e) {
    return null;
  }
}

function writeStore(key: string, value: unknown): void {
  try {
    Taro.setStorageSync(key, value);
  } catch (e) {
    // 存储不可用：降级为不记忆
  }
}

/** 时段类目（上午 ≤11 点咖啡 / 正餐 11-16 美食 / 夜间 ≥17 夜市；写入时段与类目同口径） */
const slotBucket = (): {
  slot: 'morning' | 'afternoon' | 'evening';
  keyword: string;
  label: string;
} => {
  const h = new Date().getHours();
  if (h <= 11) return { slot: 'morning', keyword: '咖啡', label: '咖啡' };
  if (h <= 16) return { slot: 'afternoon', keyword: '美食', label: '美食' };
  return { slot: 'evening', keyword: '夜市', label: '夜市' };
};

/** 行中「附近惊喜」半屏抽屉（R5 §6.6）：时段类目推荐 + 加入当天行程 */
const NearbySheet: React.FC<Props> = ({
  visible,
  tripId,
  dayIndex,
  tripStartDate,
  origin,
  existingPoiNames,
  onAdded,
  onClose
}) => {
  const [phase, setPhase] = useState<Phase>('loading');
  const [pois, setPois] = useState<NearbyPoi[]>([]);
  const [addingId, setAddingId] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [bucket] = useState(slotBucket);

  /** 头部日期（出发日 + dayIndex - 1） */
  const dayDate = useMemo(() => {
    if (!tripStartDate) return '';
    const t = new Date(
      new Date(`${tripStartDate}T00:00:00`).getTime() + (dayIndex - 1) * 86400000
    );
    return Number.isNaN(t.getTime()) ? '' : `${t.getMonth() + 1}月${t.getDate()}日`;
  }, [tripStartDate, dayIndex]);

  /** 负缓存：追加一代推荐（返回过的 poiId；滚动保留最近 3 代，总量 ≤30） */
  const recordSeen = useCallback(
    (ids: string[]) => {
      const key = `travelbuddy_nearby_seen:${tripId}`;
      const store = readStore<{ gens: { at: number; ids: string[] }[] }>(key) || { gens: [] };
      const gens = [...store.gens, { at: Date.now(), ids: ids.slice(0, 20) }].slice(
        -SEEN_GEN_MAX
      );
      let total = gens.reduce((s, g) => s + g.ids.length, 0);
      while (total > SEEN_ID_MAX && gens.length > 1) {
        total -= gens[0].ids.length;
        gens.shift();
      }
      writeStore(key, { gens });
    },
    [tripId]
  );

  /** 读取负缓存：最近 3 代推荐过的 poiId 并集 */
  const readSeenIds = useCallback((): Set<string> => {
    const store = readStore<{ gens: { ids: string[] }[] }>(
      `travelbuddy_nearby_seen:${tripId}`
    );
    const set = new Set<string>();
    (store?.gens || []).forEach((g) => (g.ids || []).forEach((id) => set.add(id)));
    return set;
  }, [tripId]);

  // 打开即拉取：配额检查 → 周边搜索 → 排除（已在行程 + 近 3 次推荐过）→ 展示
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    (async () => {
      // 配额：每人每日 ≤10 次（本地计数，日期为键），达限直接空态不发请求
      const quotaKey = `travelbuddy_nearby_quota:${todayKey()}`;
      const used = readStore<{ count: number }>(quotaKey)?.count || 0;
      if (used >= DAILY_LIMIT) {
        if (!cancelled) setPhase('quota');
        return;
      }
      if (!origin || typeof origin.lat !== 'number' || typeof origin.lng !== 'number') {
        if (!cancelled) setPhase('noOrigin');
        return;
      }
      if (!cancelled) setPhase('loading');
      try {
        const list: NearbyPoi[] = isWeapp
          ? await nearbySearch({
              lat: origin.lat,
              lng: origin.lng,
              radiusMeters: NEARBY_RADIUS,
              keyword: bucket.keyword
            })
          : [
              {
                poiId: `h5_${bucket.slot}_1`,
                title: `路口独立咖啡馆（学生友好）`,
                address: '步行约 5 分钟 · 凭学生证享饮品优惠',
                distance: 320,
                location: { lat: origin.lat + 0.002, lng: origin.lng + 0.001 }
              },
              {
                poiId: `h5_${bucket.slot}_2`,
                title: `老字号平价${bucket.label}铺`,
                address: '人均 25 元 · 营业至 22:30',
                distance: 540,
                location: { lat: origin.lat - 0.001, lng: origin.lng + 0.003 }
              },
              {
                poiId: `h5_${bucket.slot}_3`,
                title: `地铁口便利店与小吃集`,
                address: '近地铁口 · 补给与夜宵一站搞定',
                distance: 780,
                location: { lat: origin.lat + 0.003, lng: origin.lng - 0.002 }
              },
              {
                poiId: `h5_${bucket.slot}_4`,
                title: `口碑豆花与${bucket.label}小馆`,
                address: '步行约 12 分钟 · 适合多人拼桌',
                distance: 960,
                location: { lat: origin.lat - 0.002, lng: origin.lng - 0.002 }
              }
            ];
        if (cancelled) return;
        // 成功一次记一次配额
        writeStore(quotaKey, { count: used + 1 });
        // 先读历史负缓存并完成排除，再把本次返回记入负缓存（顺序错误会导致自我排除、列表恒为空）
        const seenIds = readSeenIds();
        const nameSet = new Set(existingPoiNames.map((n) => String(n || '').trim()));
        const filtered = list.filter(
          (p) =>
            !!p.poiId && !seenIds.has(p.poiId) && !nameSet.has(String(p.title || '').trim())
        );
        // 负缓存记录本次返回过的点（记录 API 返回全量，含被排除项，便于跨天去重）
        recordSeen(list.map((p) => p.poiId));
        setPois(filtered.slice(0, 10));
        setPhase('done');
      } catch (e: any) {
        // 离线 / 双源失败：可辨识空态（AGENTS 1.8），不弹错误打断
        console.error('[NearbySheet.fetch]', e?.message || String(e));
        if (!cancelled) setPhase('error');
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, tripId, origin?.lat, origin?.lng, reloadTick]);

  /** 加入当天行程：追加到目标天目标时段末尾（服务端 seq 续起，不重排） */
  const handleAdd = useCallback(
    async (p: NearbyPoi) => {
      if (addingId) return;
      setAddingId(p.poiId);
      try {
        await callFunction('trips', {
          action: 'addItineraryItem',
          payload: {
            tripId,
            dayIndex,
            timeSlot: bucket.slot,
            poiName: p.title,
            poiType: 'food',
            poiId: p.poiId,
            lat: p.location.lat,
            lng: p.location.lng,
            address: p.address
          }
        });
        Taro.showToast({ title: '已加入当天行程', icon: 'success' });
        onAdded?.();
        onClose();
      } catch (e: any) {
        console.error('[NearbySheet.addItineraryItem]', e?.message || String(e));
        Taro.showToast({ title: e?.message || '加入失败', icon: 'none' });
      } finally {
        setAddingId('');
      }
    },
    [addingId, tripId, dayIndex, bucket, onAdded, onClose]
  );

  if (!visible) return null;

  return (
    <View className={styles.mask} onClick={onClose}>
      <View className={styles.drawer} onClick={(e) => e.stopPropagation()}>
        <View className={styles.head}>
          <View className={styles.titleRow}>
            <Icon name='gift' size={32} color='#2E4B3F' />
            <Text className={styles.title}>附近惊喜</Text>
          </View>
          <View className={styles.close} onClick={onClose}>
            <Icon name='close' size={28} color='#8B857A' />
          </View>
        </View>

        <View className={styles.hintRow}>
          <Text className={styles.hintText}>
            {`附近 1.5km · 此刻推荐「${bucket.label}」${
              dayDate ? ` · 第 ${dayIndex} 天 ${dayDate}` : ''
            }`}
          </Text>
        </View>

        <ScrollView scrollY className={styles.list}>
          {phase === 'loading' && (
            <Text className={styles.listStatus}>正在看看附近有什么…</Text>
          )}
          {phase === 'error' && (
            <Empty
              icon='cloud'
              title='当前离线，无法获取附近推荐'
              desc='恢复网络后再试试'
              actionText='重试'
              onAction={() => setReloadTick((t) => t + 1)}
            />
          )}
          {phase === 'quota' && (
            <Empty icon='clock' title='今天的附近推荐次数用完了，明天再来' />
          )}
          {phase === 'noOrigin' && (
            <Empty
              icon='pin'
              title='暂时无法确定位置'
              desc='在地图页上报位置后再来发现惊喜'
            />
          )}
          {phase === 'done' && pois.length === 0 && (
            <Empty
              icon='pin'
              title='附近暂时没有合适的推荐'
              desc='最近推荐过的点先放一放，稍后再看看'
            />
          )}
          {phase === 'done' &&
            pois.map((p) => (
              <View key={p.poiId} className={styles.poiRow}>
                <View className={styles.poiBody}>
                  <Text className={styles.poiTitle}>{p.title}</Text>
                  <View className={styles.poiMetaRow}>
                    <Text className={styles.poiAddr}>{p.address || '暂无地址'}</Text>
                    {typeof p.distance === 'number' && (
                      <Text className={styles.poiDist}>{Math.round(p.distance)}m</Text>
                    )}
                  </View>
                </View>
                <View className={styles.addWrap}>
                  <Button
                    type='primary'
                    size='sm'
                    loading={addingId === p.poiId}
                    onClick={() => handleAdd(p)}
                  >
                    加入今天
                  </Button>
                </View>
              </View>
            ))}
        </ScrollView>

        <Text className={styles.foot}>每天最多看 10 次，最近推荐过的点不再重复</Text>
      </View>
    </View>
  );
};

export default NearbySheet;
