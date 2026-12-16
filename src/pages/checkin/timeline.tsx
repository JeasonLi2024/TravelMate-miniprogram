import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { View, Text, Image, ScrollView } from '@tarojs/components';
import Taro, { useRouter, useDidShow } from '@tarojs/taro';
import { tripApi, checkinApi } from '@/services/api';
import { callFunction } from '@/services/cloud';
import Icon from '@/components/Icon';
import MemberName from '@/components/MemberName';
import UploadQueueBanner from '@/components/UploadQueueBanner';
import ReportDrawer from '@/components/ReportDrawer';
import BookingCard, { type BookingRow } from '@/components/BookingCard';
import CommentSheet, { type ItemCommentRow } from '@/components/CommentSheet';
import NearbySheet from '@/components/NearbySheet';
import { useUserStore } from '@/stores/user';
import { flushUploadQueue, useUploadQueueStore } from '@/stores/uploadQueue';
import { VOTE_POLL_INTERVAL } from '@/utils/constants';
import { saveTripCache, readTripCache, cacheAgeMinutes } from '@/utils/offlineCache';
import { formatDate, minutesToText, timeSlotText, poiTypeMeta } from '@/utils/format';
import type { ReportTarget } from '@/types/report';
import type { Trip, Checkin, UserIdentity } from '@/types';
import styles from './timeline.module.scss';

const SLOT_ORDER: ('morning' | 'afternoon' | 'evening')[] = ['morning', 'afternoon', 'evening'];

/** 票据归属天：startAt 日期 − 出发日 + 1（clamp ≥1；R5 §6.2 时间轴穿插） */
const bookingDayIndex = (startAt: string, startDate: string): number => {
  const b = new Date(startAt.replace(' ', 'T'));
  const s = new Date(`${startDate}T00:00:00`);
  if (Number.isNaN(b.getTime()) || Number.isNaN(s.getTime())) return 1;
  const bDay = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
  const sDay = new Date(s.getFullYear(), s.getMonth(), s.getDate()).getTime();
  const diff = Math.round((bDay - sDay) / 86400000);
  return Math.max(1, diff + 1);
};

const TimelinePage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';
  const user = useUserStore((s) => s.user);
  const meOpenid = user?._openid;

  const [trip, setTrip] = useState<Trip | null>(null);
  const [checkins, setCheckins] = useState<Checkin[]>([]);
  /** 票据（R5 §6.2）：加载失败静默隐藏穿插区 */
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  /** 点位评论数（每次进入拉取一次，不逐行轮询；R5 §6.3） */
  const [commentCounts, setCommentCounts] = useState<Record<string, number>>({});
  const [commentTarget, setCommentTarget] = useState<{
    itineraryId: string;
    poiName: string;
  } | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  /** 离线行程包（R5 §6.5）：请求失败读缓存兜底时展示「离线数据 · N 分钟前」 */
  const [offlineInfo, setOfflineInfo] = useState<{ minutesAgo: number } | null>(null);
  const queueCount = useUploadQueueStore((s) => s.queue.length);
  const prevQueueCount = useRef(queueCount);

  const load = useCallback(async (silent = false) => {
    try {
      const [t, list, bookingList] = await Promise.all([
        tripApi.getTrip(tripId),
        // 打卡列表失败不阻断行程加载：保留已渲染的打卡，checkins 保持网络加载不入离线包
        checkinApi.listCheckins(tripId).catch((e) => {
          console.error('[Timeline.listCheckins]', e);
          return null as Checkin[] | null;
        }),
        // 票据失败静默降级为空（AGENTS 1.8）
        callFunction<BookingRow[]>('trips', {
          action: 'listBookings',
          payload: { tripId }
        }).catch((e) => {
          console.error('[Timeline.listBookings]', e);
          return [] as BookingRow[];
        })
      ]);
      setTrip(t);
      if (list) setCheckins(list);
      const bookingsArr = Array.isArray(bookingList) ? bookingList : [];
      setBookings(bookingsArr);
      setOfflineInfo(null);
      // 离线行程包（R5 §6.5）：getTrip 成功即落本地缓存（版本 = updatedAt；恢复网络后覆盖旧版本即为刷新）
      saveTripCache(tripId, { trip: t, itineraries: t.itineraries || [], bookings: bookingsArr });
    } catch (e: any) {
      console.error('[Timeline.load]', e);
      // 离线兜底（R5 §6.5）：请求失败读本地缓存，顶部展示「离线数据 · N 分钟前」；无缓存维持原提示
      const cached = readTripCache(tripId);
      if (cached) {
        const d = cached.data;
        setTrip({
          ...d.trip,
          itineraries: d.itineraries || d.trip.itineraries || []
        });
        setBookings(d.bookings || []);
        setOfflineInfo({ minutesAgo: cacheAgeMinutes(cached.cachedAt) });
      } else if (!silent) {
        Taro.showToast({ title: e?.message || '加载失败', icon: 'none' });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  useEffect(() => {
    load();
    const timer = setInterval(() => load(true), VOTE_POLL_INTERVAL);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  // 页面显示时续传待上传的离线打卡
  useDidShow(() => {
    void flushUploadQueue();
  });

  // 队列有项被移除（续传成功 / 丢弃）后静默刷新，让新打卡立即出现在动态流
  useEffect(() => {
    if (prevQueueCount.current > queueCount) load(true);
    prevQueueCount.current = queueCount;
  }, [queueCount, load]);

  /** 点位评论数：进入页面后按 itineraryId 各拉一次（不逐行轮询），失败计 0 */
  const loadCommentCounts = useCallback(async (itinIds: string[]) => {
    if (itinIds.length === 0) return;
    const entries = await Promise.all(
      itinIds.map(async (id) => {
        try {
          const list = await callFunction<ItemCommentRow[]>('trips', {
            action: 'listComments',
            payload: { itineraryId: id }
          });
          return [id, Array.isArray(list) ? list.length : 0] as const;
        } catch (e) {
          console.error('[Timeline.listComments]', e);
          return [id, 0] as const;
        }
      })
    );
    setCommentCounts(Object.fromEntries(entries));
  }, []);

  useEffect(() => {
    loadCommentCounts((trip?.itineraries || []).map((i) => i._id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?._id, loadCommentCounts]);

  /** 发布评论后刷新单个点位的评论数角标 */
  const refreshCommentCount = async (itineraryId: string) => {
    try {
      const list = await callFunction<ItemCommentRow[]>('trips', {
        action: 'listComments',
        payload: { itineraryId }
      });
      setCommentCounts((prev) => ({
        ...prev,
        [itineraryId]: Array.isArray(list) ? list.length : 0
      }));
    } catch (e) {
      console.error('[Timeline.refreshCommentCount]', e);
    }
  };

  /** 票据按天分组（同日按 startAt 排序；跨出发行程的天 clamp 到首日之后） */
  const bookingsByDay = useMemo(() => {
    const map = new Map<number, BookingRow[]>();
    if (!trip?.startDate) return map;
    for (const b of bookings) {
      const di = bookingDayIndex(b.startAt, trip.startDate);
      const arr = map.get(di) || [];
      arr.push(b);
      map.set(di, arr);
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.startAt.localeCompare(b.startAt));
    }
    return map;
  }, [bookings, trip?.startDate]);

  const memberIdentityMap = useMemo(() => {
    const map = new Map<string, UserIdentity>();
    for (const m of trip?.members || []) {
      if (m.openid && m.identity) map.set(m.openid, m.identity);
    }
    if (meOpenid && user?.identity && !map.has(meOpenid)) {
      map.set(meOpenid, user.identity);
    }
    return map;
  }, [trip?.members, meOpenid, user?.identity]);

  const myCheckin = (itineraryId: string) =>
    checkins.find(
      (c) => c.itineraryId === itineraryId && c._openid === meOpenid
    );

  const anyCheckin = (itineraryId: string) =>
    checkins.filter((c) => c.itineraryId === itineraryId);

  const latestCheckins = checkins.slice(0, 3);

  const goPublish = (itineraryId: string, poiName: string, lat?: number, lng?: number) => {
    Taro.navigateTo({
      url: `/pages/checkin/publish?tripId=${tripId}&itineraryId=${itineraryId}&poiName=${encodeURIComponent(poiName)}&lat=${lat ?? ''}&lng=${lng ?? ''}`
    });
  };

  const goFreePublish = () => {
    Taro.navigateTo({
      url: `/pages/checkin/publish?tripId=${tripId}&poiName=&lat=&lng=`
    });
  };

  // 打卡进度：有行程项的打卡数 / 行程项总数
  const items = (trip?.itineraries || []).filter((i) => i.poiType !== 'transport');
  const done = items.filter((i) => (i.checkedInOpenids || []).length > 0).length;

  // R5 §6.6 行中「附近惊喜」：时间轴缺定位能力，圆心用目的地坐标；无坐标时隐藏入口
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const todayIdx = useMemo(() => {
    if (!trip?.startDate) return 1;
    const startMs = new Date(`${trip.startDate}T00:00:00`).getTime();
    if (!Number.isFinite(startMs)) return 1;
    const n = new Date();
    const todayMs = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
    return Math.max(1, Math.round((todayMs - startMs) / 86400000) + 1);
  }, [trip]);
  const nearbyOrigin = useMemo(() => {
    const d = trip?.destination;
    return d && typeof d.lat === 'number' && typeof d.lng === 'number'
      ? { lat: d.lat, lng: d.lng }
      : null;
  }, [trip]);
  const existingPoiNames = useMemo(
    () => (trip?.itineraries || []).map((i) => String(i.poiName || '')),
    [trip]
  );

  if (!trip) {
    return (
      <View className={styles.page}>
        <UploadQueueBanner />
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在打开时间轴…</Text>
        </View>
      </View>
    );
  }

  // 按天分组：行程项的天 ∪ 票据归属的天（只有票据的日期也要出卡）
  const dayIndexes = [
    ...new Set([
      ...(trip.itineraries || []).map((i) => i.dayIndex),
      ...bookings.map((b) => bookingDayIndex(b.startAt, trip.startDate))
    ])
  ].sort((a, b) => a - b);

  return (
    <View className={styles.page}>
      {/* 待上传的离线打卡（队列空时不渲染） */}
      <UploadQueueBanner />

      {/* 离线数据提示条（R5 §6.5）：请求失败读缓存兜底的可辨识降级态（AGENTS 1.8） */}
      {offlineInfo && (
        <View className={styles.offlineBanner}>
          {/* color 与 $color-accent 同值（Icon 组件属性无法引用 SCSS 变量） */}
          <Icon name='clock' size={32} color='#B98E5F' />
          <Text className={styles.offlineBannerText}>
            离线数据 · {offlineInfo.minutesAgo} 分钟前
          </Text>
        </View>
      )}

      {/* 头部（行中且有目的地坐标时带「附近惊喜」入口） */}
      <View className={styles.head}>
        <View className={styles.headMain}>
          <Text className={styles.title}>{trip.title}</Text>
          <Text className={styles.progress}>
            今日 {done}/{items.length} 个点位已打卡
          </Text>
        </View>
        {trip.status === 'ongoing' && nearbyOrigin && (
          <View
            className={styles.nearbyBtn}
            onClick={() => setNearbyOpen(true)}
            aria-label='附近惊喜'
          >
            <Icon name='gift' size={26} color='#FFFFFF' />
            <Text className={styles.nearbyBtnText}>附近</Text>
          </View>
        )}
      </View>

      {/* 进度条 */}
      <View className={styles.progressBarBg}>
        <View
          className={styles.progressBarFill}
          style={{ width: `${items.length ? Math.round((done / items.length) * 100) : 0}%` }}
        />
      </View>

      {/* 成员动态流（轮询 10s） */}
      <View className={styles.feedSection}>
        <Text className={styles.sectionLabel}>成员动态</Text>
        <ScrollView scrollX enhanced showScrollbar={false} className={styles.feedScroll}>
          {latestCheckins.map((c) => (
            <View key={c._id} className={styles.feedCard}>
              <Image className={styles.feedAvatar} src={c.avatarUrl || ''} />
              <MemberName
                nickname={c.nickname || '搭子'}
                identity={memberIdentityMap.get(c._openid)}
                iconSize={22}
                className={styles.feedName}
                textClassName={styles.feedNameText}
              />
              <Text className={styles.feedPoi} numberOfLines={1}>
                {c.poiName}
              </Text>
              <Image
                className={styles.feedThumb}
                src={(c.photoUrls && c.photoUrls[0]) || c.photos[0] || ''}
                mode='aspectFill'
              />
              {/* 其他搭子的打卡可举报（自己的不弹） */}
              {c._openid !== meOpenid && (
                <View
                  className={styles.feedMore}
                  onClick={() =>
                    setReportTarget({ type: 'checkin', id: c._id, tripId, label: c.poiName })
                  }
                >
                  <Icon name='more' size={28} color='#8B857A' />
                </View>
              )}
            </View>
          ))}
          {latestCheckins.length === 0 && (
            <Text className={styles.feedEmpty}>还没有动态，第一个打卡吧</Text>
          )}
        </ScrollView>
        <View className={styles.freeEntry} onClick={goFreePublish}>
          <Icon name='pin' size={24} color='#B98E5F' />
          <Text className={styles.freeText}>自由打卡（不在行程内也可以记）</Text>
        </View>
      </View>

      {/* 按天时间轴 */}
      <View className={styles.timeline}>
        {dayIndexes.map((di, dayIdx) => {
          const date = new Date(new Date(trip.startDate).getTime() + (di - 1) * 86400000);
          return (
            <View key={di} className={styles.dayGroup}>
              <View className={styles.dayHeader}>
                <View className={styles.dayDot} />
                <Text className={styles.dayLabel}>
                  第 {di} 天 · {formatDate(date)}
                </Text>
              </View>
              <View className={styles.dayBody}>
                {/* 票据穿插（R5 §6.2）：当天块头部、行程行之前，同宽独立行不重叠 */}
                {(bookingsByDay.get(di) || []).map((b) => (
                  <View key={b._id} className={styles.bookingRow}>
                    <BookingCard booking={b} />
                  </View>
                ))}
                {SLOT_ORDER.map((slot) => {
                  const itemsInSlot = (trip.itineraries || [])
                    .filter((i) => i.dayIndex === di && i.timeSlot === slot)
                    .sort((a, b) => a.seq - b.seq);
                  if (itemsInSlot.length === 0) return null;
                  return itemsInSlot.map((it) => {
                    const meta = poiTypeMeta(it.poiType);
                    const mine = myCheckin(it._id);
                    const all = anyCheckin(it._id);
                    return (
                      <View key={it._id} className={styles.itemRow}>
                        <View
                          className={`${styles.nodeDot} ${mine ? styles.nodeDotDone : ''}`}
                        />
                        <View className={styles.itemContent}>
                          <View className={styles.itemHead}>
                            <Icon
                              name={meta.icon}
                              size={28}
                              color='#B98E5F'
                              className={styles.itemIcon}
                            />
                            <Text className={styles.itemPoi}>{it.poiName}</Text>
                            <Text className={styles.itemSlot}>{timeSlotText(slot)}</Text>
                          </View>
                          <Text className={styles.itemMeta}>
                            {meta.label} · {minutesToText(it.estMinutes)}
                          </Text>
                          {all.length > 0 && (
                            <View className={styles.checkinInfo}>
                              <View className={styles.checkinAvatars}>
                                {all.slice(0, 4).map((c, i) => (
                                  <Image
                                    key={i}
                                    className={styles.checkinAvatar}
                                    src={c.avatarUrl || ''}
                                  />
                                ))}
                              </View>
                              {all[0].photoUrls && all[0].photoUrls.length > 0 && (
                                <Image
                                  className={styles.checkinThumb}
                                  src={all[0].photoUrls[0]}
                                  mode='aspectFill'
                                />
                              )}
                            </View>
                          )}
                          {/* 行尾：打卡动作 + 评论入口（R5 §6.3） */}
                          <View className={styles.itemFoot}>
                            {mine ? (
                              <View className={styles.doneMark}>
                                <Icon name='check' size={22} color='#4A7B5C' />
                                <Text>已打卡</Text>
                              </View>
                            ) : (
                              <View
                                className={styles.checkinBtn}
                                onClick={() => goPublish(it._id, it.poiName, it.lat, it.lng)}
                              >
                                <Text className={styles.checkinBtnText}>打卡</Text>
                              </View>
                            )}
                            <View
                              className={styles.commentChip}
                              onClick={() =>
                                setCommentTarget({
                                  itineraryId: it._id,
                                  poiName: it.poiName
                                })
                              }
                            >
                              <Icon name='edit' size={22} color='#B98E5F' />
                              <Text className={styles.commentChipText}>
                                {commentCounts[it._id]
                                  ? `评论 ${commentCounts[it._id]}`
                                  : '评论'}
                              </Text>
                            </View>
                          </View>
                        </View>
                      </View>
                    );
                  });
                })}
              </View>
              {dayIdx === dayIndexes.length - 1 && (
                <View className={styles.timelineEnd}>
                  <Text className={styles.timelineEndText}>— 旅程继续 —</Text>
                </View>
              )}
            </View>
          );
        })}
      </View>

      {/* 点位评论抽屉（行内「评论」触发；打开期间 10s 轮询） */}
      {commentTarget && (
        <CommentSheet
          visible
          tripId={tripId}
          itineraryId={commentTarget.itineraryId}
          poiName={commentTarget.poiName}
          onClose={() => setCommentTarget(null)}
          onAdded={() => refreshCommentCount(commentTarget.itineraryId)}
        />
      )}

      {/* 举报抽屉（动态流「…」触发） */}
      {reportTarget && (
        <ReportDrawer
          visible
          target={reportTarget}
          onClose={() => setReportTarget(null)}
        />
      )}

      {/* 附近惊喜抽屉（R5 §6.6，行中）：加入成功后静默刷新行程 */}
      {nearbyOpen && (
        <NearbySheet
          visible
          tripId={tripId}
          dayIndex={todayIdx}
          tripStartDate={trip.startDate}
          origin={nearbyOrigin ?? undefined}
          existingPoiNames={existingPoiNames}
          onAdded={() => load(true)}
          onClose={() => setNearbyOpen(false)}
        />
      )}
    </View>
  );
};

export default TimelinePage;
