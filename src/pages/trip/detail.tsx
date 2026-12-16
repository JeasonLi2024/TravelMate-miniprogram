import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { View, Text, Image, Button as TaroButton } from '@tarojs/components';
import Taro, { useRouter, useShareAppMessage, useDidShow } from '@tarojs/taro';
import Button from '@/components/Button';
import StatusBadge from '@/components/StatusBadge';
import WeatherBar from '@/components/WeatherBar';
import RateSheet from '@/components/RateSheet';
import TrustDrawer from '@/components/TrustDrawer';
import PlanBDrawer from '@/components/PlanBDrawer';
import ReportDrawer from '@/components/ReportDrawer';
import CheckReport from '@/components/CheckReport';
import TaskSection from '@/components/TaskSection';
import CommentSheet, { type ItemCommentRow } from '@/components/CommentSheet';
import Icon, { type IconName } from '@/components/Icon';
import MemberName from '@/components/MemberName';
import type { BookingRow } from '@/components/BookingCard';
import { trustMetaOf } from '@/utils/trust';
import { tripApi, checklistApi, billApi, checkinApi, statsApi, reminderApi, weatherApi } from '@/services/api';
import { callFunction } from '@/services/cloud';
import { runTripCheck, type TripCheckItem } from '@/utils/tripCheck';
import { requestSubscribes } from '@/utils/subscribe';
import { saveTripCache, readTripCache, cacheAgeMinutes } from '@/utils/offlineCache';
import { useUserStore } from '@/stores/user';
import { useTripStore } from '@/stores/trip';
import {
  tripCover,
  TRIP_STATUS_META,
  findCampusTemplate
} from '@/utils/constants';
import { formatDate, formatDateRange, diffDays, countdownText, minutesToText, timeSlotText, poiTypeMeta } from '@/utils/format';
import { fmtAmount } from '@/utils/billSettle';
import type { ReportTarget } from '@/types/report';
import type { Trip, Vote, ItineraryItem, Checklist, Checkin, TripStats, Reminder, PlanBPlan, TripCheckReport } from '@/types';
import styles from './detail.module.scss';

type TabKey =
  | 'prep'
  | 'vote'
  | 'guide'
  | 'member'
  | 'itinerary'
  | 'bills'
  | 'feed'
  | 'review'
  | 'stats'
  | 'map';

type Stage = 'before' | 'during' | 'after';

const STAGE_TABS: Record<Stage, { key: TabKey; label: string; icon: IconName }[]> = {
  before: [
    { key: 'prep', label: '准备', icon: 'backpack' },
    { key: 'vote', label: '投票', icon: 'vote' },
    { key: 'guide', label: '攻略', icon: 'compass' },
    { key: 'member', label: '成员', icon: 'users' }
  ],
  during: [
    { key: 'itinerary', label: '行程', icon: 'clipboard' },
    { key: 'bills', label: '账本', icon: 'wallet' },
    { key: 'feed', label: '动态', icon: 'camera' },
    { key: 'member', label: '成员', icon: 'users' }
  ],
  after: [
    { key: 'review', label: '回顾', icon: 'film' },
    { key: 'stats', label: '统计', icon: 'chart' },
    { key: 'map', label: '地图', icon: 'map' },
    { key: 'member', label: '成员', icon: 'users' }
  ]
};

const STAGE_LABELS: { key: Stage; label: string }[] = [
  { key: 'before', label: '行前' },
  { key: 'during', label: '行中' },
  { key: 'after', label: '行后' }
];

const stageOf = (status: Trip['status']): Stage =>
  status === 'ongoing' ? 'during' : status === 'finished' ? 'after' : 'before';

const defaultTabOf = (trip: Trip): TabKey => {
  if (trip.status === 'voting') return 'vote';
  return stageOf(trip.status) === 'during'
    ? 'itinerary'
    : stageOf(trip.status) === 'after'
      ? 'review'
      : 'prep';
};

const SLOT_ORDER: ('morning' | 'afternoon' | 'evening')[] = ['morning', 'afternoon', 'evening'];

/** 体检时间展示：M/D HH:mm */
const formatCheckTime = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
};

const TripDetailPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';
  const meOpenid = useUserStore((s) => s.user?._openid);
  const ensureLogin = useUserStore((s) => s.ensureLogin);
  const travelProfile = useUserStore((s) => s.user?.travelProfile);
  const { patchTrip } = useTripStore();

  const [trip, setTrip] = useState<Trip | null>(null);
  const [tab, setTab] = useState<TabKey>('prep');
  const [opLoading, setOpLoading] = useState(false);
  /** 出发前体检（R5 §6.4）：端侧纯计算报告 + 抽屉；关闭时保存到 trips.checkReport */
  const [checkOpen, setCheckOpen] = useState(false);
  const [checkReport, setCheckReport] = useState<TripCheckReport | null>(null);
  const [savingCheck, setSavingCheck] = useState(false);

  // 阶段化数据（按阶段惰性加载）
  const [checklist, setChecklist] = useState<Checklist | null>(null);
  const [billTotal, setBillTotal] = useState<{ total: number; count: number } | null>(null);
  const [recentCheckins, setRecentCheckins] = useState<Checkin[]>([]);
  const [stats, setStats] = useState<TripStats | null>(null);
  const [bannerReminder, setBannerReminder] = useState<Reminder | null>(null);
  const [rateSheetOpen, setRateSheetOpen] = useState(false);
  const [trustOpenid, setTrustOpenid] = useState<string>('');
  const [planBPlan, setPlanBPlan] = useState<PlanBPlan | null>(null);
  const [planBDrawerOpen, setPlanBDrawerOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);

  /** 预订与票据（R5 §6.2）：行前摘要，失败静默隐藏 */
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  /** 点位评论数（切到行程 Tab 拉取一次，不逐行轮询；R5 §6.3） */
  const [commentCounts, setCommentCounts] = useState<Record<string, number>>({});
  const [commentTarget, setCommentTarget] = useState<{
    itineraryId: string;
    poiName: string;
  } | null>(null);
  /** 分工区 onShow 刷新信号 */
  const [taskRefreshKey, setTaskRefreshKey] = useState(0);
  const shownOnce = useRef(false);
  /** 离线行程包（R5 §6.5）：请求失败读缓存兜底时展示「离线数据 · N 分钟前」 */
  const [offlineInfo, setOfflineInfo] = useState<{ minutesAgo: number } | null>(null);

  /** 待互评成员（行程结束后）：排除自己与已评 */
  const pendingRatees = useMemo(() => {
    if (!trip || trip.status !== 'finished') return [];
    const rated = new Set(trip.myRatedOpenids || []);
    return (trip.members || []).filter(
      (m) => m.openid !== meOpenid && !rated.has(m.openid)
    );
  }, [trip, meOpenid]);

  // ---- 安全确认（出发前 48h 至出发日有效，与云函数 confirmSafety 窗口一致） ----
  const safetyWindow = useMemo(() => {
    if (!trip || stageOf(trip.status) !== 'before') return false;
    const startMs = new Date(`${trip.startDate}T00:00:00`).getTime();
    if (!Number.isFinite(startMs)) return false;
    const nowMs = Date.now();
    return nowMs >= startMs - 48 * 3600 * 1000 && nowMs < startMs + 24 * 3600 * 1000;
  }, [trip]);

  const safetyConfirmed = trip?.safetyConfirm?.openids || [];
  const safetyMine = safetyWindow && !!meOpenid && safetyConfirmed.includes(meOpenid);
  const safetyDone = trip
    ? safetyConfirmed.filter((o) => trip.memberOpenids.includes(o)).length
    : 0;
  const safetyTotal = trip?.memberCount || trip?.memberOpenids.length || 0;

  /** 应急卡目的地天气一句话（失败降级为占位符） */
  const [emergencyWeather, setEmergencyWeather] = useState<string>('');
  useEffect(() => {
    if (!trip || !safetyWindow) return;
    const city = trip.destination;
    weatherApi
      .getForecast({ name: city.city, lat: city.lat, lng: city.lng })
      .then((f) => {
        const d0 = f?.days?.[0];
        if (d0) setEmergencyWeather(`${d0.text} ${d0.tempMin}~${d0.tempMax}°`);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?._id, safetyWindow]);

  const handleConfirmSafety = useCallback(async () => {
    // 订阅授权须在点击手势上下文内最先调用（模板未配置时静默跳过）
    await requestSubscribes(['tripRemind']);
    if (!trip || safetyMine || opLoading) return;
    setOpLoading(true);
    try {
      const res = await tripApi.confirmSafety(trip._id);
      setTrip({
        ...trip,
        safetyConfirm: { openids: res.openids, updatedAt: new Date().toISOString() }
      });
      Taro.showToast({ title: res.already ? '已确认过' : '已确认', icon: 'success' });
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '确认失败', icon: 'none' });
    } finally {
      setOpLoading(false);
    }
  }, [trip, safetyMine, opLoading]);

  const loadTrip = useCallback(async () => {
    if (!tripId) return;
    try {
      await ensureLogin();
      const t = await tripApi.getTrip(tripId);
      setTrip(t);
      setOfflineInfo(null);
      // 离线行程包（R5 §6.5）：getTrip 成功即落本地缓存（版本 = updatedAt；恢复网络后覆盖旧版本即为刷新）
      saveTripCache(tripId, { trip: t, itineraries: t.itineraries || [], votes: t.votes || [] });
      // 雨天 Plan B 建议（before 阶段拉取，无则静默）
      tripApi
        .getPlanB(t._id)
        .then((p) => setPlanBPlan(p || null))
        .catch(() => undefined);
      setTab((prev) => {
        const keys = STAGE_TABS[stageOf(t.status)].map((x) => x.key);
        return keys.includes(prev) ? prev : defaultTabOf(t);
      });
      loadStageData(t);
    } catch (e: any) {
      console.error('[TripDetail.loadTrip]', e);
      // 离线兜底（R5 §6.5）：请求失败读本地缓存，顶部展示「离线数据 · N 分钟前」；无缓存维持原提示
      const cached = readTripCache(tripId);
      if (cached) {
        const d = cached.data;
        const cachedTrip: Trip = {
          ...d.trip,
          itineraries: d.itineraries || d.trip.itineraries || [],
          votes: d.votes || d.trip.votes || []
        };
        setTrip(cachedTrip);
        setBookings(d.bookings || []);
        setOfflineInfo({ minutesAgo: cacheAgeMinutes(cached.cachedAt) });
        setTab((prev) => {
          const keys = STAGE_TABS[stageOf(cachedTrip.status)].map((x) => x.key);
          return keys.includes(prev) ? prev : defaultTabOf(cachedTrip);
        });
      } else {
        Taro.showToast({ title: e?.message || '加载失败', icon: 'none' });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  /** 加入出行（非成员，T29）：订阅授权须在点击手势上下文内最先调用（模板未配置时静默跳过） */
  const handleJoinTrip = async () => {
    if (!tripId || !meOpenid || opLoading) return;
    setOpLoading(true);
    try {
      await requestSubscribes(['tripRemind']);
      await tripApi.joinTrip(tripId);
      Taro.showToast({ title: '已加入出行', icon: 'success' });
      await loadTrip();
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '加入失败', icon: 'none' });
    } finally {
      setOpLoading(false);
    }
  };

  /** 按阶段拉取扩展数据（失败静默） */
  const loadStageData = (t: Trip) => {
    const stage = stageOf(t.status);
    // 三阶段均开放 AA 账本：统一拉取账单摘要（失败静默）
    billApi
      .list(t._id)
      .then((list) =>
        setBillTotal({
          total: list.reduce((s, b) => s + b.amount, 0),
          count: list.length
        })
      )
      .catch(() => undefined);
    if (stage === 'before') {
      checklistApi
        .getMy(t._id)
        .then(setChecklist)
        .catch(() => undefined);
      // 预订与票据摘要（R5 §6.2）：失败静默降级为隐藏
      callFunction<BookingRow[]>('trips', {
        action: 'listBookings',
        payload: { tripId: t._id }
      })
        .then((list) => {
          const arr = Array.isArray(list) ? list : [];
          setBookings(arr);
          // 离线行程包（R5 §6.5）：页面加载了 bookings，拉到后并入缓存（版本不变）
          saveTripCache(t._id, {
            trip: t,
            itineraries: t.itineraries || [],
            votes: t.votes || [],
            bookings: arr
          });
        })
        .catch((e) => {
          console.error('[TripDetail.listBookings]', e);
          setBookings([]);
        });
    } else if (stage === 'during') {
      checkinApi
        .listCheckins(t._id, 3)
        .then(setRecentCheckins)
        .catch(() => undefined);
      reminderApi
        .list(t._id)
        .then((list) => {
          const unread = list.find(
            (r) => !meOpenid || !r.readBy.includes(meOpenid)
          );
          setBannerReminder(unread || null);
        })
        .catch(() => undefined);
    } else {
      statsApi
        .getTripStats(t._id)
        .then(setStats)
        .catch(() => undefined);
    }
  };

  useEffect(() => {
    loadTrip();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  useDidShow(() => {
    if (trip) loadTrip();
    // 首次进入由 TaskSection 挂载自拉，其后每次回到页面都刷新分工列表
    if (shownOnce.current) setTaskRefreshKey((k) => k + 1);
    shownOnce.current = true;
  });

  useShareAppMessage(() => ({
    title: `邀请你加入「${trip?.title || '出行'}」`,
    path: `/pages/trip/detail?tripId=${tripId}&join=1`
  }));

  const isCreator = !!(trip && meOpenid && trip.creatorOpenid === meOpenid);
  const isMember = !!(trip && meOpenid && trip.memberOpenids.includes(meOpenid));
  /** 非成员（分享卡进入且已登录）展示加入条：创建者与已有成员不展示 */
  const showJoinBar = !!trip && !!meOpenid && !isMember && !isCreator;

  /** 状态流转 */
  const changeStatus = async (action: 'startTrip' | 'finishTrip', confirmText: string) => {
    // 开始出行的订阅授权须在点击手势上下文内最先调用（模板未配置时静默跳过）
    if (action === 'startTrip') await requestSubscribes(['tripRemind']);
    if (!trip) return;
    Taro.showModal({
      title: confirmText,
      content:
        action === 'startTrip'
          ? '开始后成员将进入行中打卡模式'
          : '结束后将解锁统计与回顾功能',
      confirmColor: '#2E4B3F',
      success: async (res) => {
        if (!res.confirm) return;
        setOpLoading(true);
        try {
          const updated =
            action === 'startTrip'
              ? await tripApi.startTrip(trip._id)
              : await tripApi.finishTrip(trip._id);
          setTrip(updated);
          patchTrip(updated._id, { status: updated.status });
          Taro.showToast({ title: '已更新', icon: 'success' });
        } catch (e: any) {
          Taro.showToast({ title: e?.message || '操作失败', icon: 'none' });
        } finally {
          setOpLoading(false);
        }
      }
    });
  };

  /** 删除出行（创建人；软删除 30 天，行中删除的弹窗即二次确认 → confirmOngoing） */
  const handleDeleteTrip = () => {
    if (!trip || opLoading) return;
    const ongoing = trip.status === 'ongoing';
    Taro.showModal({
      title: '删除出行',
      content: ongoing
        ? '出行正在进行中，此操作不可撤销。30 天内可在历史中恢复，确认要删除吗？'
        : '删除后 30 天内可在历史中恢复，到期将彻底清除。确认删除吗？',
      confirmColor: '#2E4B3F',
      success: async (res) => {
        if (!res.confirm) return;
        setOpLoading(true);
        try {
          await tripApi.deleteTrip(trip._id, ongoing);
          Taro.showToast({ title: '已删除', icon: 'success' });
          // 页面栈只有 1 层时 navigateBack 会报错，改回首页
          if (Taro.getCurrentPages().length > 1) Taro.navigateBack();
          else Taro.reLaunch({ url: '/pages/index/index' });
        } catch (e: any) {
          console.error('[TripDetail.deleteTrip]', e);
          Taro.showToast({ title: e?.message || '删除失败', icon: 'none' });
        } finally {
          setOpLoading(false);
        }
      }
    });
  };

  /** 恢复出行（创建人重开自己软删除的行程时展示） */
  const handleRestoreTrip = async () => {
    if (!trip || opLoading) return;
    setOpLoading(true);
    try {
      const updated = await tripApi.restoreTrip(trip._id);
      setTrip(updated);
      patchTrip(updated._id, { status: updated.status });
      Taro.showToast({ title: '已恢复', icon: 'success' });
    } catch (e: any) {
      console.error('[TripDetail.restoreTrip]', e);
      Taro.showToast({ title: e?.message || '恢复失败', icon: 'none' });
    } finally {
      setOpLoading(false);
    }
  };

  // ---------- 出发前体检（R5 §6.4，端侧纯计算，不产生 ai_usage） ----------

  /** 已写入行程项 → 体检输入（costEstimate 由攻略写入落库，预算规则可解析） */
  const buildCheckItems = (list: ItineraryItem[]): TripCheckItem[] =>
    list.map((it) => ({
      dayIndex: it.dayIndex,
      timeSlot: it.timeSlot,
      seq: it.seq,
      poiName: it.poiName,
      poiType: it.poiType,
      lat: it.lat,
      lng: it.lng,
      estMinutes: it.estMinutes,
      costEstimate: it.costEstimate,
      note: it.note
    }));

  /** 立即体检：以当前 getTrip 行程项跑规则引擎并打开报告抽屉 */
  const handleRunCheck = () => {
    if (!trip) return;
    const items = buildCheckItems(trip.itineraries || []);
    if (items.length === 0) {
      Taro.showToast({ title: '还没有行程项，先写入攻略再检查', icon: 'none' });
      return;
    }
    const report = runTripCheck({
      trip: { startDate: trip.startDate, endDate: trip.endDate, travelStyle: trip.travelStyle },
      itineraries: items,
      travelProfile: travelProfile || undefined
    });
    setCheckReport(report);
    setCheckOpen(true);
  };

  /** 报告抽屉关闭即保存（成员专属；saveCheckReport 校验分数/条数/文案长度） */
  const handleCheckClose = async () => {
    setCheckOpen(false);
    const report = checkReport;
    if (!report || !trip || !isMember || savingCheck) return;
    if (trip.checkReport && trip.checkReport.checkedAt === report.checkedAt) return;
    setSavingCheck(true);
    try {
      const saved = await callFunction<TripCheckReport>('trips', {
        action: 'saveCheckReport',
        payload: { tripId: trip._id, report }
      });
      setTrip({ ...trip, checkReport: saved });
    } catch (e: any) {
      console.error('[TripDetail.saveCheckReport]', e);
      Taro.showToast({ title: e?.message || '检查报告保存失败', icon: 'none' });
    } finally {
      setSavingCheck(false);
    }
  };

  /** 一键修复（已写入态无端内 refine 通道）：指令复制到剪贴板，带回攻略草稿页粘贴调整 */
  const handleCheckFix = async (directive: string) => {
    try {
      await Taro.setClipboardData({ data: directive });
      Taro.showToast({ title: '指令已复制，可在攻略草稿页粘贴调整', icon: 'none' });
    } catch (e) {
      console.error('[TripDetail.checkFix]', e);
      Taro.showToast({ title: '复制失败，请手动记录指令', icon: 'none' });
    }
  };

  const goVoteCreate = () =>
    Taro.navigateTo({ url: `/pages/vote/create?tripId=${tripId}` });
  const goVoteDetail = (v: Vote) =>
    Taro.navigateTo({ url: `/pages/vote/detail?voteId=${v._id}&tripId=${tripId}` });
  const goGuideGenerate = () =>
    Taro.navigateTo({
      url: `/pages/guide/generate?tripId=${tripId}&destination=${encodeURIComponent(trip!.destination.city)}`
    });
  const goGuideView = () =>
    Taro.navigateTo({ url: `/pages/guide/view?tripId=${tripId}&mode=view` });
  const goTimeline = () =>
    Taro.navigateTo({ url: `/pages/checkin/timeline?tripId=${tripId}` });
  const goStats = () =>
    Taro.navigateTo({ url: `/pages/stats/index?tripId=${tripId}` });
  const goStageMap = (stage: 'planning' | 'ongoing' | 'finished') =>
    Taro.navigateTo({ url: `/subpackages/review/pages/map/index?tripId=${tripId}&stage=${stage}` });
  const goSubPage = (path: string) =>
    Taro.navigateTo({ url: `/subpackages/review/pages/${path}?tripId=${tripId}` });

  const handleCopyInvite = () => {
    if (!trip) return;
    const base =
      typeof window !== 'undefined' && window.location
        ? `${window.location.origin}${window.location.pathname}`
        : '';
    const link = base
      ? `${base}#/pages/trip/detail?tripId=${trip._id}&join=1`
      : `/pages/trip/detail?tripId=${trip._id}&join=1`;
    const inviteText = `邀请你加入出行「${trip.title}」（${trip.destination.city} · ${formatDateRange(trip.startDate, trip.endDate)}），点开链接即可加入：${link}`;
    Taro.setClipboardData({ data: inviteText })
      .then(() => {
        Taro.showToast({ title: '已复制邀请口令与链接', icon: 'success' });
      })
      .catch(() => {
        Taro.showToast({ title: '复制失败，请手动分享链接', icon: 'none' });
      });
  };

  const openVotes = (trip?.votes || []).filter((v) => v.status === 'open');
  const closedVotes = (trip?.votes || []).filter((v) => v.status === 'closed');
  const itineraries = trip?.itineraries || [];
  /** 最近一次已保存的体检报告（未体检为 null） */
  const savedCheck = trip?.checkReport || null;

  /** 票据按类型计数（R5 §6.2 准备 Tab 摘要） */
  const bookingCounts = useMemo(() => {
    const c = { hotel: 0, transport: 0, ticket: 0 };
    for (const b of bookings) {
      if (b.kind === 'hotel' || b.kind === 'transport' || b.kind === 'ticket') c[b.kind] += 1;
    }
    return c;
  }, [bookings]);
  const bookingTotal = bookings.length;

  /** 点位评论数：切到行程 Tab 后按 itineraryId 各拉一次，失败计 0 */
  const loadCommentCounts = useCallback(async () => {
    if (!trip) return;
    const ids = (trip.itineraries || []).map((i) => i._id);
    if (ids.length === 0) return;
    const entries = await Promise.all(
      ids.map(async (id) => {
        try {
          const list = await callFunction<ItemCommentRow[]>('trips', {
            action: 'listComments',
            payload: { itineraryId: id }
          });
          return [id, Array.isArray(list) ? list.length : 0] as const;
        } catch (e) {
          console.error('[TripDetail.listComments]', e);
          return [id, 0] as const;
        }
      })
    );
    setCommentCounts(Object.fromEntries(entries));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?._id]);

  useEffect(() => {
    if (tab === 'itinerary') loadCommentCounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, trip?._id, loadCommentCounts]);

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
      console.error('[TripDetail.refreshCommentCount]', e);
    }
  };

  // 按天分组行程项
  const days = new Set(itineraries.map((i) => i.dayIndex));
  const dayList = [...days].sort((a, b) => a - b);

  const renderVoteRow = (v: Vote) => {
    const total = v.options.reduce((s, o) => s + o.voteCount, 0);
    const top = [...v.options].sort((a, b) => b.voteCount - a.voteCount)[0];
    return (
      <View key={v._id} className={styles.voteRow} onClick={() => goVoteDetail(v)}>
        <View className={styles.voteRowHead}>
          <Text className={styles.voteRowTitle}>{v.title}</Text>
          <Text
            className={`${styles.voteStatus} ${v.status === 'open' ? styles.voteStatusOpen : ''}`}
          >
            {v.status === 'open' ? countdownText(v.deadline) : '已落锁'}
          </Text>
        </View>
        <View className={styles.voteBarBg}>
          <View
            className={styles.voteBarFill}
            style={{
              width: `${total ? Math.round((top.voteCount / total) * 100) : 0}%`
            }}
          />
        </View>
        <View className={styles.voteRowFoot}>
          <Text className={styles.voteMeta}>
            {total} 票 · {v.options.length} 个选项
          </Text>
          {v.status === 'closed' && v.resultOptionId && (
            <Text className={styles.voteResult}>
              {v.options.find((o) => o.id === v.resultOptionId)?.label} 胜出
            </Text>
          )}
        </View>
      </View>
    );
  };

  /** 行程分组渲染；withComments 时行尾带评论入口（仅行中「行程」Tab） */
  const renderItineraryGroups = (withComments = false) => (
    <View>
      {dayList.length === 0 && (
        <View className={styles.emptyBox}>
          <Text className={styles.emptyText}>行程还是空的</Text>
        </View>
      )}
      {dayList.map((di) => {
        const date = trip && trip.startDate
          ? formatDate(
              new Date(new Date(trip.startDate).getTime() + (di - 1) * 86400000)
            )
          : '';
        return (
          <View key={di} className={styles.dayCard}>
            <View className={styles.dayHead}>
              <Text className={styles.dayTitle}>第 {di} 天</Text>
              <Text className={styles.dayDate}>{date}</Text>
            </View>
            {SLOT_ORDER.map((slot) => {
              const items = itineraries.filter(
                (i) => i.dayIndex === di && i.timeSlot === slot
              );
              if (items.length === 0) return null;
              return (
                <View key={slot} className={styles.slotBlock}>
                  <Text className={styles.slotLabel}>{timeSlotText(slot)}</Text>
                  {items
                    .sort((a, b) => a.seq - b.seq)
                    .map((it: ItineraryItem) => {
                      const meta = poiTypeMeta(it.poiType);
                      return (
                        <View key={it._id} className={styles.itemRow}>
                          <Icon name={meta.icon} size={32} color='#B98E5F' className={styles.itemIcon} />
                          <View className={styles.itemBody}>
                            <Text className={styles.itemName}>{it.poiName}</Text>
                            <Text className={styles.itemMeta}>
                              {meta.label} · {minutesToText(it.estMinutes)}
                            </Text>
                          </View>
                          {(it.checkedInAvatars || []).length > 0 && (
                            <View className={styles.checkedAvatars}>
                              {it.checkedInAvatars!.slice(0, 3).map((a, i) => (
                                <Image key={i} className={styles.checkedAvatar} src={a} />
                              ))}
                            </View>
                          )}
                          {withComments && (
                            <View
                              className={styles.itemComment}
                              onClick={() =>
                                setCommentTarget({
                                  itineraryId: it._id,
                                  poiName: it.poiName
                                })
                              }
                            >
                              <Icon name='edit' size={22} color='#B98E5F' />
                              <Text className={styles.itemCommentText}>
                                {commentCounts[it._id]
                                  ? `评论 ${commentCounts[it._id]}`
                                  : '评论'}
                              </Text>
                            </View>
                          )}
                        </View>
                      );
                    })}
                </View>
              );
            })}
          </View>
        );
      })}
    </View>
  );

  if (!trip) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在打开出行…</Text>
        </View>
      </View>
    );
  }

  const statusMeta = TRIP_STATUS_META[trip.status];
  const sceneTpl = findCampusTemplate(trip.sourceType, trip.sourceRefId);
  const stage = stageOf(trip.status);
  const tabs = STAGE_TABS[stage];
  const checkTotal = checklist?.items.length || 0;
  const checkDone = checklist?.items.filter((i) => i.checked).length || 0;

  return (
    <View className={`${styles.page} ${showJoinBar ? styles.pageJoinBar : ''}`}>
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

      {/* 头部 */}
      <View className={styles.hero}>
        <Image className={styles.heroCover} src={tripCover(trip.destination.city, trip.title.length)} mode='aspectFill' />
        <View className={styles.heroBody}>
          <View className={styles.heroTitleRow}>
            <Text className={styles.heroTitle}>{trip.title}</Text>
            <StatusBadge status={trip.status} />
          </View>
          {sceneTpl && (
            <View className={styles.heroSceneRow}>
              <View className={styles.heroSceneBadge}>
                <Icon name={sceneTpl.icon} size={22} color='#B98E5F' />
                <Text className={styles.heroSceneText}>校园场景 · {sceneTpl.label}</Text>
              </View>
            </View>
          )}
          <View className={styles.heroMeta}>
            <Icon name='pin' size={24} color='#8B857A' />
            <Text className={styles.heroMetaText}>
              {trip.destination.name || trip.destination.city} · {diffDays(trip.startDate, trip.endDate)} 天
            </Text>
          </View>
          <View className={styles.heroMeta}>
            <Icon name='calendar' size={24} color='#8B857A' />
            <Text className={styles.heroMetaText}>
              {formatDateRange(trip.startDate, trip.endDate)} · {statusMeta.label}
            </Text>
          </View>
        </View>
      </View>

      {/* 安全要素确认卡（出发前 48h 至出发日；D-2 提醒触达后引导确认） */}
      {trip && safetyWindow && (
        <View className={styles.safetyCard}>
          <View className={styles.safetyHead}>
            <View className={styles.safetyTitle}>
              <Icon name='shield' size={30} color='#2E4B3F' />
              <Text className={styles.safetyTitleText}>出发前安全确认</Text>
            </View>
            <Text className={styles.safetyProgress}>
              {safetyDone}/{safetyTotal} 人已确认
            </Text>
          </View>
          <Text className={styles.safetyDesc}>
            {trip.startDate} · {trip.destination.name || trip.destination.city} ·{' '}
            {diffDays(trip.startDate, trip.endDate)} 天行程。请确认时间、集合地点与关键行程点无误，并留意应急信息。
          </Text>
          <View className={styles.emergencyGrid}>
            <View className={styles.emergencyCell}>
              <Text className={styles.emergencyNum}>12308</Text>
              <Text className={styles.emergencyLabel}>全球领保热线</Text>
            </View>
            <View className={styles.emergencyCell}>
              <Text className={styles.emergencyNum}>110 · 120</Text>
              <Text className={styles.emergencyLabel}>报警 · 急救</Text>
            </View>
            <View className={styles.emergencyCell}>
              <Text className={styles.emergencyNum} numberOfLines={1}>
                {emergencyWeather || '—'}
              </Text>
              <Text className={styles.emergencyLabel}>目的地天气</Text>
            </View>
          </View>
          <Button
            type='primary'
            size='md'
            block
            disabled={safetyMine || opLoading}
            onClick={handleConfirmSafety}
          >
            {safetyMine ? '已确认' : '我已确认'}
          </Button>
        </View>
      )}

      {/* 天气条（行前/行中展示，点击展开预报抽屉；失败静默隐藏） */}
      {stage !== 'after' && (
        <WeatherBar
          city={{
            name: trip.destination.city,
            lat: trip.destination.lat,
            lng: trip.destination.lng
          }}
        />
      )}

      {/* 行中提醒条 */}
      {stage === 'during' && bannerReminder && (
        <View
          className={styles.reminderBanner}
          onClick={() => {
            reminderApi
              .markRead({ ids: [bannerReminder._id] })
              .catch(() => undefined);
            setBannerReminder(null);
            goTimeline();
          }}
        >
          <Text className={styles.reminderBannerText}>
            {bannerReminder.title}，点击打卡
          </Text>
          <Icon name='chevron-right' size={28} color='#B98E5F' className={styles.reminderBannerArrow} />
        </View>
      )}

      {/* 互评引导条（行程结束后，存在待评成员时展示） */}
      {stage === 'after' && pendingRatees.length > 0 && (
        <View className={styles.reminderBanner} onClick={() => setRateSheetOpen(true)}>
          <Icon name='star-fill' size={28} color='#B98E5F' className={styles.reminderBannerIcon} />
          <Text className={styles.reminderBannerText}>
            给同行搭子打个分吧 · {pendingRatees.length} 位待评
          </Text>
          <Icon name='chevron-right' size={28} color='#B98E5F' className={styles.reminderBannerArrow} />
        </View>
      )}

      {/* 行程透明卡入口（报平安 · 对外脱敏只读） */}
      {trip && (
        <View
          className={styles.reminderBanner}
          onClick={() =>
            Taro.navigateTo({ url: `/pages/trip/sharecard?tripId=${trip._id}` })
          }
        >
          <Icon name='shield' size={28} color='#B98E5F' className={styles.reminderBannerIcon} />
          <Text className={styles.reminderBannerText}>报平安 · 行程透明卡</Text>
          <Icon name='chevron-right' size={28} color='#B98E5F' className={styles.reminderBannerArrow} />
        </View>
      )}

      {/* 雨天 Plan B 提醒条（before 阶段，AI 有替换建议时展示） */}
      {stage === 'before' && planBPlan && (
        <View className={styles.reminderBanner} onClick={() => setPlanBDrawerOpen(true)}>
          <Icon name='rain' size={28} color='#B98E5F' className={styles.reminderBannerIcon} />
          <Text className={styles.reminderBannerText}>
            雨天 Plan B · {planBPlan.suggestions.length} 条室内替换建议，点击查看并发起投票
          </Text>
          <Icon name='chevron-right' size={28} color='#B98E5F' className={styles.reminderBannerArrow} />
        </View>
      )}

      {/* 三段进度条：行前 → 行中 → 行后 */}
      <View className={styles.stageBar}>
        {STAGE_LABELS.map((s) => (
          <View key={s.key} className={styles.stageSeg}>
            <View
              className={`${styles.stageTrack} ${
                s.key === stage ? styles.stageTrackOn : ''
              }`}
            >
              {s.key === stage && <View className={styles.stageDot} />}
            </View>
            <Text
              className={`${styles.stageLabel} ${
                s.key === stage ? styles.stageLabelOn : ''
              }`}
            >
              {s.label}
            </Text>
          </View>
        ))}
      </View>

      {/* Tab 栏 */}
      <View className={styles.tabBar}>
        {tabs.map((t) => (
          <View
            key={t.key}
            className={`${styles.tabItem} ${tab === t.key ? styles.tabItemActive : ''}`}
            onClick={() => setTab(t.key)}
          >
            <Icon
              name={t.icon}
              size={28}
              color={tab === t.key ? '#FFFFFF' : '#8B857A'}
              className={styles.tabIcon}
            />
            <Text className={tab === t.key ? styles.tabTextActive : styles.tabText}>
              {t.label}
            </Text>
          </View>
        ))}
      </View>

      <View className={styles.tabContent}>
        {/* ---- 准备 Tab（行前默认） ---- */}
        {tab === 'prep' && (
          <View>
            {/* 目的地地图入口 */}
            <View className={styles.entryCard} onClick={() => goStageMap('planning')}>
              <Icon name='map' size={44} color='#2E4B3F' className={styles.entryIcon} />
              <View className={styles.entryBody}>
                <Text className={styles.entryTitle}>查看目的地地图</Text>
                <Text className={styles.entryDesc}>
                  {itineraries.length > 0
                    ? '全部行程点位分布 · 点位间步行/驾车耗时'
                    : '行程确定后在地图上看点位分布'}
                </Text>
              </View>
              <Icon name='chevron-right' size={28} color='#B0A89A' className={styles.entryArrow} />
            </View>

            {/* 出发前体检卡（R5 §6.4）：最近一次报告摘要 + 立即体检 */}
            {isMember && (
              <View className={styles.checkCard}>
                <View className={styles.checkCardHead}>
                  <Icon name='clipboard' size={44} color='#2E4B3F' className={styles.entryIcon} />
                  <View className={styles.entryBody}>
                    <Text className={styles.entryTitle}>出发前行程检查</Text>
                    <Text className={styles.entryDesc}>
                      {savedCheck
                        ? `上次检查 ${savedCheck.score} 分 · ${formatCheckTime(savedCheck.checkedAt)} · ${savedCheck.issues.length} 条建议`
                        : '未检查 · 一键检查强度、通勤、时间、预算与预约'}
                    </Text>
                  </View>
                  {savedCheck && (
                    <View className={styles.checkScoreBadge}>
                      <Text className={styles.checkScoreNum}>{savedCheck.score}</Text>
                    </View>
                  )}
                </View>
                <View className={styles.checkCardAction}>
                  <Button type='secondary' size='md' block onClick={handleRunCheck}>
                    {savedCheck ? '再检查一次' : '立即检查'}
                  </Button>
                </View>
              </View>
            )}

            {/* 预订与票据摘要（R5 §6.2）：类型计数 + 去管理 */}
            {isMember && (
              <View className={styles.bookingCard}>
                <View className={styles.bookingHead}>
                  <Icon name='ticket' size={44} color='#2E4B3F' className={styles.entryIcon} />
                  <View className={styles.entryBody}>
                    <Text className={styles.entryTitle}>预订与票据</Text>
                    <Text className={styles.entryDesc}>
                      {bookingTotal > 0
                        ? `共 ${bookingTotal} 条预订，出发前核对时间与凭证码`
                        : '还没有预订记录，车票、酒店与门票都能在这里管理'}
                    </Text>
                  </View>
                </View>
                <View className={styles.bookingKindRow}>
                  <View className={styles.bookingKindChip}>
                    <Icon name='hotel' size={24} color='#B98E5F' />
                    <Text className={styles.bookingKindText}>
                      住宿 {bookingCounts.hotel}
                    </Text>
                  </View>
                  <View className={styles.bookingKindChip}>
                    <Icon name='train' size={24} color='#B98E5F' />
                    <Text className={styles.bookingKindText}>
                      交通 {bookingCounts.transport}
                    </Text>
                  </View>
                  <View className={styles.bookingKindChip}>
                    <Icon name='ticket' size={24} color='#B98E5F' />
                    <Text className={styles.bookingKindText}>
                      门票 {bookingCounts.ticket}
                    </Text>
                  </View>
                </View>
                <View className={styles.bookingAction}>
                  <Button
                    type='secondary'
                    size='md'
                    block
                    onClick={() => goSubPage('bookings/index')}
                  >
                    去管理
                  </Button>
                </View>
              </View>
            )}

            {/* AA 账本快捷入口（三阶段开放：行前预算/分摊） */}
            <View className={styles.entryCard} onClick={() => goSubPage('bills/index')}>
              <Icon name='wallet' size={44} color='#2E4B3F' className={styles.entryIcon} />
              <View className={styles.entryBody}>
                <Text className={styles.entryTitle}>AA 账本（预算/结算）</Text>
                <Text className={styles.entryDesc}>
                  {billTotal && billTotal.count > 0
                    ? `共同支出 ${fmtAmount(billTotal.total)} · ${billTotal.count} 笔，含结清建议`
                    : '提前记一笔门票或车宿预算，分摊一目了然'}
                </Text>
              </View>
              <Icon name='chevron-right' size={28} color='#B0A89A' className={styles.entryArrow} />
            </View>

            {/* 行程分工（R5 §6.3）：自适应模板任务 + 指派 + 完成 */}
            {isMember && (
              <TaskSection
                tripId={tripId}
                members={trip.members || []}
                meOpenid={meOpenid}
                refreshKey={taskRefreshKey}
                sceneKey={sceneTpl?.key}
              />
            )}

            {/* 打包清单入口 */}
            <View className={styles.entryCard} onClick={() => goSubPage('checklist/index')}>
              <Icon name='suitcase' size={44} color='#2E4B3F' className={styles.entryIcon} />
              <View className={styles.entryBody}>
                <Text className={styles.entryTitle}>打包清单</Text>
                <Text className={styles.entryDesc}>
                  {checklist
                    ? `已备好 ${checkDone} / ${checkTotal} 件${
                        checkTotal > 0 && checkDone === checkTotal ? ' · 全部就绪' : ''
                      }`
                    : '按场景 × 天数 × 兴趣一键生成'}
                </Text>
              </View>
              {checklist && checkTotal > 0 && (
                <View className={styles.entryBadge}>
                  {checkTotal - checkDone > 0 ? (
                    <Text className={styles.entryBadgeText}>{checkTotal - checkDone} 项待备</Text>
                  ) : (
                    <Icon name='check' size={24} color='#B98E5F' />
                  )}
                </View>
              )}
              <Icon name='chevron-right' size={28} color='#B0A89A' className={styles.entryArrow} />
            </View>

            {trip.status === 'planning' && (
              <View className={styles.guideCard}>
                <Text className={styles.guideCardTitle}>目的地还没定？</Text>
                <Text className={styles.guideCardDesc}>
                  发起投票让搭子们决定，或先生成一份攻略
                </Text>
                <View className={styles.guideCardBtns}>
                  <View className={styles.outlineBtn} onClick={goVoteCreate}>
                    <Text className={styles.outlineText}>发起投票</Text>
                  </View>
                  <View className={styles.solidBtn} onClick={goGuideGenerate}>
                    <Text className={styles.solidText}>生成攻略</Text>
                  </View>
                </View>
              </View>
            )}

            {trip.status === 'voting' && (
              <View className={styles.bannerCard}>
                <Icon name='vote' size={36} color='#C99143' className={styles.bannerIcon} />
                <Text className={styles.bannerText}>
                  投票进行中 · 去投票页看看实时票数
                </Text>
              </View>
            )}

            {renderItineraryGroups()}
          </View>
        )}

        {/* ---- 投票 Tab ---- */}
        {tab === 'vote' && (
          <View>
            {(trip.status === 'planning' || trip.status === 'voting') && (
              <View className={styles.sectionAction}>
                <Button type='primary' size='md' block onClick={goVoteCreate}>
                  发起投票
                </Button>
              </View>
            )}
            {openVotes.length > 0 && (
              <View>
                <Text className={styles.sectionLabel}>进行中</Text>
                {openVotes.map(renderVoteRow)}
              </View>
            )}
            {closedVotes.length > 0 && (
              <View>
                <Text className={styles.sectionLabel}>历史投票</Text>
                {closedVotes.map(renderVoteRow)}
              </View>
            )}
            {trip.votes?.length === 0 && (
              <View className={styles.emptyBox}>
                <Text className={styles.emptyText}>还没有投票</Text>
              </View>
            )}
          </View>
        )}

        {/* ---- 攻略 Tab ---- */}
        {tab === 'guide' && (
          <View>
            <View className={styles.sectionAction}>
              <Button
                type='primary'
                size='md'
                block
                onClick={itineraries.length > 0 ? goGuideView : goGuideGenerate}
              >
                {itineraries.length > 0 ? '查看 / 编辑攻略' : '生成 AI 攻略'}
              </Button>
            </View>
            {renderItineraryGroups()}
          </View>
        )}

        {/* ---- 行程 Tab（行中默认） ---- */}
        {tab === 'itinerary' && (
          <View>
            <View className={styles.mapCapsule} onClick={() => goStageMap('ongoing')}>
              <View className={styles.mapCapsuleLead}>
                <Icon name='map' size={28} color='#FFFFFF' />
                <Text className={styles.mapCapsuleText}>打开地图 · 看今日路线与同伴位置</Text>
              </View>
              <Icon name='chevron-right' size={28} color='rgba(255, 255, 255, 0.7)' className={styles.mapCapsuleArrow} />
            </View>
            <View className={styles.timelineEntry} onClick={goTimeline}>
              <View>
                <Text className={styles.timelineTitle}>行中时间轴</Text>
                <Text className={styles.timelineDesc}>打卡当前行程项，记录此刻</Text>
              </View>
              <Icon name='chevron-right' size={28} color='rgba(255, 255, 255, 0.9)' className={styles.timelineArrow} />
            </View>
            {renderItineraryGroups(true)}
          </View>
        )}

        {/* ---- 账本 Tab ---- */}
        {tab === 'bills' && (
          <View>
            <View className={styles.entryCard} onClick={() => goSubPage('bills/index')}>
              <Icon name='wallet' size={44} color='#2E4B3F' className={styles.entryIcon} />
              <View className={styles.entryBody}>
                <Text className={styles.entryTitle}>AA 账本</Text>
                <Text className={styles.entryDesc}>
                  {billTotal && billTotal.count > 0
                    ? `共同支出 ${fmtAmount(billTotal.total)} · ${billTotal.count} 笔，含结清建议`
                    : '记一笔，自动算出谁该给谁转多少'}
                </Text>
              </View>
              <Icon name='chevron-right' size={28} color='#B0A89A' className={styles.entryArrow} />
            </View>
          </View>
        )}

        {/* ---- 动态 Tab ---- */}
        {tab === 'feed' && (
          <View>
            <View className={styles.timelineEntry} onClick={goTimeline}>
              <View>
                <Text className={styles.timelineTitle}>打卡时间轴</Text>
                <Text className={styles.timelineDesc}>查看全部打卡与照片</Text>
              </View>
              <Icon name='chevron-right' size={28} color='rgba(255, 255, 255, 0.9)' className={styles.timelineArrow} />
            </View>
            {recentCheckins.length === 0 ? (
              <View className={styles.emptyBox}>
                <Text className={styles.emptyText}>还没有动态，去打卡记录此刻吧</Text>
              </View>
            ) : (
              recentCheckins.map((c) => (
                <View key={c._id} className={styles.feedRow} onClick={goTimeline}>
                  <View className={styles.feedPoi}>
                    <Icon name='pin' size={24} color='#B98E5F' />
                    <Text className={styles.feedPoiText}>{c.poiName}</Text>
                  </View>
                  <Text className={styles.feedMeta}>
                    {c.nickname || '搭子'} · {(c.photos || []).length} 张照片
                    {c.note ? ` · ${c.note}` : ''}
                  </Text>
                </View>
              ))
            )}
          </View>
        )}

        {/* ---- 回顾 Tab（行后默认） ---- */}
        {tab === 'review' && (
          <View>
            <View className={styles.reviewCard}>
              <Text className={styles.reviewTitle}>旅程回顾</Text>
              <View className={styles.reviewGrid}>
                <View className={styles.reviewCell} onClick={() => goSubPage('story/view')}>
                  <Icon name='book' size={40} color='#B98E5F' className={styles.reviewIcon} />
                  <Text className={styles.reviewLabel}>照片故事</Text>
                </View>
                <View className={styles.reviewCell} onClick={() => goSubPage('videopack/view')}>
                  <Icon name='film' size={40} color='#B98E5F' className={styles.reviewIcon} />
                  <Text className={styles.reviewLabel}>视频素材包</Text>
                </View>
                <View className={styles.reviewCell} onClick={() => goSubPage('checklist/index')}>
                  <Icon name='suitcase' size={40} color='#B98E5F' className={styles.reviewIcon} />
                  <Text className={styles.reviewLabel}>返程清单</Text>
                </View>
                <View className={styles.reviewCell} onClick={() => goSubPage('poster/index')}>
                  <Icon name='image' size={40} color='#B98E5F' className={styles.reviewIcon} />
                  <Text className={styles.reviewLabel}>回顾海报</Text>
                </View>
              </View>
            </View>
            <View className={styles.entryCard} onClick={() => goSubPage('bills/index')}>
              <Icon name='wallet' size={44} color='#2E4B3F' className={styles.entryIcon} />
              <View className={styles.entryBody}>
                <Text className={styles.entryTitle}>AA 账本（预算/结算）</Text>
                <Text className={styles.entryDesc}>
                  {billTotal && billTotal.count > 0
                    ? `共同支出 ${fmtAmount(billTotal.total)} · ${billTotal.count} 笔，查看群结算单`
                    : '核对共同支出 · 一键生成群结算清单'}
                </Text>
              </View>
              <Icon name='chevron-right' size={28} color='#B0A89A' className={styles.entryArrow} />
            </View>
          </View>
        )}

        {/* ---- 统计 Tab ---- */}
        {tab === 'stats' && (
          <View>
            <View className={styles.statsCard}>
              <View className={styles.statsRow}>
                <View className={styles.statsCell}>
                  <Text className={styles.statsNum}>{stats?.checkinCount ?? '—'}</Text>
                  <Text className={styles.statsLabel}>打卡</Text>
                </View>
                <View className={styles.statsCell}>
                  <Text className={styles.statsNum}>{stats?.photoCount ?? '—'}</Text>
                  <Text className={styles.statsLabel}>照片</Text>
                </View>
                <View className={styles.statsCell}>
                  <Text className={styles.statsNum}>{stats?.mileageKm ?? '—'}</Text>
                  <Text className={styles.statsLabel}>里程 km</Text>
                </View>
                <View className={styles.statsCell}>
                  <Text className={styles.statsNum}>{stats?.days ?? '—'}</Text>
                  <Text className={styles.statsLabel}>天数</Text>
                </View>
              </View>
              <View className={styles.sectionAction}>
                <Button type='secondary' size='md' block onClick={goStats}>
                  查看完整统计
                </Button>
              </View>
            </View>
          </View>
        )}

        {/* ---- 地图 Tab ---- */}
        {tab === 'map' && (
          <View>
            <View className={styles.entryCard} onClick={() => goStageMap('finished')}>
              <Icon name='map' size={44} color='#2E4B3F' className={styles.entryIcon} />
              <View className={styles.entryBody}>
                <Text className={styles.entryTitle}>回顾地图</Text>
                <Text className={styles.entryDesc}>
                  全程路线 · 打卡照片点位 · 里程统计
                </Text>
              </View>
              <Icon name='chevron-right' size={28} color='#B0A89A' className={styles.entryArrow} />
            </View>
            <View className={styles.entryCard} onClick={() => goSubPage('map/marauders')}>
              <Icon name='play' size={44} color='#2E4B3F' className={styles.entryIcon} />
              <View className={styles.entryBody}>
                <Text className={styles.entryTitle}>活点地图回放</Text>
                <Text className={styles.entryDesc}>按时间轴逐点回放足迹</Text>
              </View>
              <Icon name='chevron-right' size={28} color='#B0A89A' className={styles.entryArrow} />
            </View>
          </View>
        )}

        {/* ---- 成员 Tab ---- */}
        {tab === 'member' && (
          <View>
            <View className={styles.memberCard}>
              {(trip.members || []).map((m) => {
                const meta = trustMetaOf(m.trustProfile);
                return (
                  <View
                    key={m.openid}
                    className={styles.memberRow}
                    onClick={() => setTrustOpenid(m.openid)}
                  >
                    <Image
                      className={styles.memberAvatar}
                      src={m.avatarUrl || ''}
                      onLongPress={() => {
                        // 长按他人头像发起举报（自己不弹）
                        if (m.openid === meOpenid) return;
                        setReportTarget({
                          type: 'user',
                          id: m.openid,
                          tripId: trip._id,
                          label: m.nickname
                        });
                      }}
                    />
                    <MemberName
                      nickname={m.nickname}
                      identity={m.identity}
                      iconSize={26}
                      className={styles.memberName}
                    />
                    {m.isCreator && <Text className={styles.memberBadge}>发起人</Text>}
                    {(trip.myRatedOpenids || []).includes(m.openid) && (
                      <View className={styles.memberRatedBadge}>
                        <Text>已互评</Text>
                        <Icon name='check' size={22} color='#B98E5F' />
                      </View>
                    )}
                    <Text
                      className={`${styles.memberTrust} ${meta.rated ? styles.memberTrustOn : ''}`}
                    >
                      {meta.label}
                    </Text>
                  </View>
                );
              })}
            </View>
            <Text className={styles.memberHint}>点按查看靠谱档案，长按头像可举报搭子</Text>

            <View className={styles.sectionAction}>
              {process.env.TARO_ENV === 'weapp' ? (
                <TaroButton className={styles.shareInviteBtn} openType='share'>
                  <Icon name='users' size={26} color='#2E4B3F' />
                  <Text className={styles.shareInviteText}>邀请搭子加入</Text>
                </TaroButton>
              ) : (
                <Button
                  type='secondary'
                  size='md'
                  block
                  icon='users'
                  onClick={handleCopyInvite}
                >
                  邀请搭子加入
                </Button>
              )}
            </View>

            {isCreator && (
              <View className={styles.sectionAction}>
                {trip.status === 'planning' || trip.status === 'voting' ? (
                  <Button
                    type='primary'
                    size='md'
                    block
                    loading={opLoading}
                    onClick={() => changeStatus('startTrip', '开始出行')}
                  >
                    开始出行
                  </Button>
                ) : trip.status === 'ongoing' ? (
                  <Button
                    type='danger'
                    size='md'
                    block
                    loading={opLoading}
                    onClick={() => changeStatus('finishTrip', '结束出行')}
                  >
                    结束出行
                  </Button>
                ) : null}
                {trip.deletedAt ? (
                  <View className={styles.manageRow}>
                    <Button
                      type='primary'
                      size='md'
                      block
                      icon='refresh'
                      loading={opLoading}
                      onClick={handleRestoreTrip}
                    >
                      恢复出行
                    </Button>
                  </View>
                ) : (
                  <View className={styles.manageRow}>
                    <Button
                      type='secondary'
                      size='md'
                      block
                      icon='trash'
                      loading={opLoading}
                      onClick={handleDeleteTrip}
                    >
                      删除出行
                    </Button>
                  </View>
                )}
              </View>
            )}
          </View>
        )}
      </View>

      {/* 非成员加入条（T29）：显式点击加入，订阅授权在点击手势上下文内最先发起 */}
      {showJoinBar && (
        <View className={styles.joinBar}>
          <Button
            type='primary'
            size='lg'
            block
            loading={opLoading}
            disabled={opLoading}
            onClick={handleJoinTrip}
          >
            加入出行
          </Button>
        </View>
      )}

      {/* 互评半屏抽屉 */}
      {rateSheetOpen && (
        <RateSheet
          tripId={tripId}
          members={pendingRatees}
          onClose={() => setRateSheetOpen(false)}
          onDone={async () => {
            setRateSheetOpen(false);
            await loadTrip();
          }}
        />
      )}

      {/* 靠谱档案抽屉 */}
      {trustOpenid && (
        <TrustDrawer
          member={trip.members!.find((m) => m.openid === trustOpenid)!}
          summary={trip.ratingSummaries?.[trustOpenid]}
          onClose={() => setTrustOpenid('')}
        />
      )}

      {/* 雨天 Plan B 抽屉 */}
      {planBDrawerOpen && planBPlan && trip && (
        <PlanBDrawer
          tripId={trip._id}
          plan={planBPlan}
          onClose={() => setPlanBDrawerOpen(false)}
        />
      )}

      {/* 举报抽屉（长按成员头像触发） */}
      {reportTarget && (
        <ReportDrawer
          visible
          target={reportTarget}
          onClose={() => setReportTarget(null)}
        />
      )}

      {/* 点位评论抽屉（行程 Tab 行内「评论」触发；打开期间 10s 轮询） */}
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

      {/* 出发前体检报告抽屉：关闭即保存 trips.checkReport */}
      {checkOpen && checkReport && (
        <CheckReport
          visible={checkOpen}
          report={checkReport}
          onFix={handleCheckFix}
          onClose={handleCheckClose}
        />
      )}
    </View>
  );
};

export default TripDetailPage;
