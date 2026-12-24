import React, { useState, useCallback, useEffect, useRef } from 'react';
import { View, Text, ScrollView } from '@tarojs/components';
import type { CommonEvent, ITouchEvent } from '@tarojs/components';
import Taro, { useDidShow, usePullDownRefresh } from '@tarojs/taro';
import TripCard from '@/components/TripCard';
import Button from '@/components/Button';
import Empty from '@/components/Empty';
import Icon, { type IconName } from '@/components/Icon';
import { useTripStore } from '@/stores/trip';
import { useUserStore } from '@/stores/user';
import { TRIP_STATUS_META, CAMPUS_TRIP_TEMPLATES, type TemplateKey } from '@/utils/constants';
import { checklistApi, reminderApi } from '@/services/api';
import {
  guessScene,
  tripDays,
  generateChecklistItems
} from '@/utils/checklistTemplates';
import dayjs from 'dayjs';
import type { Trip, TripStatus, Reminder } from '@/types';
import styles from './index.module.scss';

const FILTERS: { key: 'all' | TripStatus; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'planning', label: TRIP_STATUS_META.planning.label },
  { key: 'voting', label: TRIP_STATUS_META.voting.label },
  { key: 'ongoing', label: TRIP_STATUS_META.ongoing.label },
  { key: 'finished', label: TRIP_STATUS_META.finished.label }
];

const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];

// —— FAB 拖拽参数 ——
/** 吸附边距:左右缘留白(同 $page-padding 32rpx,与 FAB 默认停靠位一致) */
const FAB_EDGE_RPX = 32;
/** 顶部安全界(px):避开胶囊/导航栏;取不到胶囊时兜底 */
const FAB_TOP_FALLBACK_PX = 88;
/** 底部安全界(px):weapp windowHeight 已剔除原生 tabBar,留 12px 即可;H5 标签栏覆盖在窗口内,需多留 */
const FAB_BOTTOM_SAFE_PX = process.env.TARO_ENV === 'weapp' ? 12 : 64;
const FAB_POS_KEY = 'fab:pos:v1';

interface FabPos {
  side: 'left' | 'right';
  top: number;
}

/** 拖拽可动范围(px):按窗口尺寸换算,坐标统一 client 坐标系 */
const getFabBounds = (fabWidth: number, fabHeight: number) => {
  const win = Taro.getWindowInfo();
  const margin = (win.windowWidth * FAB_EDGE_RPX) / 750;
  let minTop = FAB_TOP_FALLBACK_PX;
  if (process.env.TARO_ENV === 'weapp') {
    try {
      const capsule = Taro.getMenuButtonBoundingClientRect();
      if (capsule && capsule.bottom > 0) minTop = capsule.bottom + 8;
    } catch (e) {
      console.error('fab capsule rect failed', e);
    }
  }
  return {
    win,
    minLeft: margin,
    maxLeft: win.windowWidth - fabWidth - margin,
    minTop,
    maxTop: win.windowHeight - fabHeight - FAB_BOTTOM_SAFE_PX
  };
};

/** 提醒类型 → 图标（AGENTS 1.4：UI 零 emoji） */
const REMINDER_ICONS: Record<string, IconName> = {
  trip_start: 'clock',
  trip_end: 'suitcase',
  vote_deadline: 'vote',
  itinerary_slot: 'pin',
  safety_confirm: 'shield',
  plan_b: 'rain',
  recruit_apply: 'users',
  recruit_approved: 'check',
  recruit_rejected: 'shield'
};

/** 社会身份首页横向快捷入口 */
const PUBLIC_QUICK_ENTRIES: {
  key: string;
  label: string;
  icon: IconName;
  meta: string;
  url: string;
}[] = [
  { key: 'create', label: '自由创建', icon: 'plus', meta: '新行程', url: '/pages/trip/create' },
  {
    key: 'square',
    label: '社会搭子圈',
    icon: 'users',
    meta: '找搭子',
    url: '/subpackages/social/pages/square/index?scope=public'
  },
  { key: 'blindbox', label: '旅游盲盒', icon: 'gift', meta: '抽灵感', url: '/pages/blindbox/draw' },
  {
    key: 'roadtrip',
    label: '自驾公路',
    icon: 'compass',
    meta: '4日',
    url: `/pages/trip/create?city=${encodeURIComponent('成都')}&days=4&title=${encodeURIComponent('自驾公路 · 成都4日')}`
  },
  {
    key: 'food_weekend',
    label: '美食周末',
    icon: 'food',
    meta: '2日',
    url: `/pages/trip/create?city=${encodeURIComponent('泉州')}&days=2&title=${encodeURIComponent('美食周末 · 泉州2日')}`
  }
];

const IndexPage: React.FC = () => {
  const { trips, loading, fetchTrips } = useTripStore();
  const ensureLogin = useUserStore((s) => s.ensureLogin);
  const user = useUserStore((s) => s.user);
  const isPublic = user?.identity === 'public';
  const [filter, setFilter] = useState<'all' | TripStatus>('all');
  const [entering, setEntering] = useState(true);
  const [badges, setBadges] = useState<
    Record<string, { icon: IconName; text: string }>
  >({});
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [onboardingBannerDismissed, setOnboardingBannerDismissed] = useState(false);

  // 我的提醒（铃铛角标 + 抽屉）
  const loadReminders = useCallback(async () => {
    try {
      const list = await reminderApi.list();
      setReminders(list);
    } catch {
      // 静默失败，不打扰首页
    }
  }, []);

  const meOpenid = user?._openid || '';
  const unreadCount = reminders.filter(
    (r) => !r.readBy.includes(meOpenid)
  ).length;

  const openDrawer = () => {
    setDrawerOpen(true);
  };

  const closeDrawer = () => {
    setDrawerOpen(false);
    const unreadIds = reminders
      .filter((r) => !r.readBy.includes(meOpenid))
      .map((r) => r._id);
    if (unreadIds.length > 0) {
      reminderApi
        .markRead({ ids: unreadIds })
        .then(loadReminders)
        .catch(() => undefined);
    }
  };

  const tapReminder = (r: Reminder) => {
    setDrawerOpen(false);
    if (!r.readBy.includes(meOpenid)) {
      reminderApi.markRead({ ids: [r._id] }).catch(() => undefined);
    }
    if (r.recruitId) {
      Taro.navigateTo({
        url: `/subpackages/social/pages/square/index?scope=${r.recruitScope || 'campus'}&recruitId=${r.recruitId}`
      });
      return;
    }
    Taro.navigateTo({ url: `/pages/trip/detail?tripId=${r.tripId}` });
  };

  // 行前行程的打包待办徽章（icon= backpack，渲染进 TripCard badge）
  useEffect(() => {
    const prepTrips = trips.filter(
      (t) => t.status === 'planning' || t.status === 'voting'
    );
    if (prepTrips.length === 0) {
      setBadges({});
      return;
    }
    let cancelled = false;
    Promise.all(
      prepTrips.map(async (t) => {
        let pending = 0;
        try {
          const cl = await checklistApi.getMy(t._id);
          if (cl) {
            pending = cl.items.filter((i) => !i.checked).length;
          } else {
            pending = generateChecklistItems(
              guessScene(
                user?.interestTags || [],
                t.sourceType === 'template' ? t.sourceRefId : undefined
              ),
              tripDays(t.startDate, t.endDate),
              user?.interestTags || []
            ).length;
          }
        } catch {
          pending = 0;
        }
        return [t._id, pending > 0 ? { icon: 'backpack' as IconName, text: `${pending} 项待准备` } : null] as const;
      })
    ).then((entries) => {
      if (!cancelled) {
        setBadges(
          Object.fromEntries(entries.filter((e) => e[1] !== null)) as Record<
            string,
            { icon: IconName; text: string }
          >
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [trips, user]);

  useDidShow(() => {
    ensureLogin().catch(() => undefined);
    // 预览代理偶发断连会导致首次加载失败，静默重试一次
    fetchTrips()
      .catch(() => fetchTrips())
      .catch(() => Taro.showToast({ title: '网络开小差了，下拉重试', icon: 'none' }));
    loadReminders();
    // 入场动效重放
    setEntering(false);
    setTimeout(() => setEntering(true), 60);
  });

  const filtered = filter === 'all' ? trips : trips.filter((t) => t.status === filter);

  const onPullDown = useCallback(() => {
    fetchTrips().finally(() => Taro.stopPullDownRefresh());
  }, [fetchTrips]);

  // 页面配置开了 enablePullDownRefresh,此前回调未接线导致下拉刷新失效(顺带修复)
  usePullDownRefresh(onPullDown);

  const goDetail = (trip: Trip) => {
    Taro.navigateTo({ url: `/pages/trip/detail?tripId=${trip._id}` });
  };

  const goCreate = () => Taro.navigateTo({ url: '/pages/trip/create' });
  const goCreateTemplate = (key: TemplateKey) =>
    Taro.navigateTo({ url: `/pages/trip/create?template=${key}` });
  const goDiscover = () => Taro.switchTab({ url: '/pages/discover/discover' });

  const goOnboarding = () => {
    Taro.navigateTo({ url: '/subpackages/social/pages/onboarding/index' });
  };

  const dismissOnboarding = () => {
    if (!user) return;
    setOnboardingBannerDismissed(true);
    useUserStore
      .getState()
      .updateSocialProfile({
        identity: user.identity || 'public',
        onboardingDone: true
      })
      .catch(() => undefined);
  };

  // —— FAB 拖拽:长按进入拖动 → 跟手(垂直自由、水平夹取) → 松手左右吸附并持久化 ——
  const [fabOffset, setFabOffset] = useState({ x: 0, y: 0 });
  const [fabDragging, setFabDragging] = useState(false);
  /** 首次测量完成后才启用过渡,避免恢复历史位置时首帧滑动 */
  const [fabReady, setFabReady] = useState(false);
  /** FAB 无位移时的基准矩形(px),拖拽偏移都相对它计算 */
  const fabBaseRef = useRef<{ left: number; top: number; width: number; height: number } | null>(
    null
  );
  const fabOffsetRef = useRef({ x: 0, y: 0 });
  const fabDragRef = useRef({
    active: false,
    longPressed: false,
    moved: false,
    startX: 0,
    startY: 0,
    originLeft: 0,
    originTop: 0
  });

  useEffect(() => {
    Taro.createSelectorQuery()
      .select(`.${styles.fab}`)
      .boundingClientRect()
      .exec((res) => {
        const rect = res?.[0] as
          | { left: number; top: number; width: number; height: number }
          | undefined;
        if (!rect || !rect.width) return;
        fabBaseRef.current = {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height
        };
        // 恢复上次吸附位置;跨机型/旋转时按当前窗口重新夹取
        try {
          const saved = Taro.getStorageSync(FAB_POS_KEY) as string | FabPos;
          if (saved && typeof saved === 'object' && saved.side) {
            const { minLeft, maxLeft, minTop, maxTop } = getFabBounds(rect.width, rect.height);
            const targetLeft = saved.side === 'left' ? minLeft : maxLeft;
            const top = Math.min(Math.max(Number(saved.top) || rect.top, minTop), maxTop);
            const offset = { x: targetLeft - rect.left, y: top - rect.top };
            fabOffsetRef.current = offset;
            setFabOffset(offset);
          }
        } catch (e) {
          console.error('restore fab pos failed', e);
        }
        setFabReady(true);
      });
  }, []);

  const onFabTouchStart = (e: CommonEvent) => {
    const t = (e as ITouchEvent).touches?.[0];
    if (!t || !fabBaseRef.current) return;
    fabDragRef.current = {
      active: false,
      longPressed: false,
      moved: false,
      startX: t.clientX,
      startY: t.clientY,
      originLeft: 0,
      originTop: 0
    };
  };

  const onFabLongPress = () => {
    const base = fabBaseRef.current;
    const drag = fabDragRef.current;
    if (!base) return;
    drag.active = true;
    drag.longPressed = true;
    // 拖动起点同步推算(基准位 + 当前位移),不等异步测量,避免慢半拍
    drag.originLeft = base.left + fabOffsetRef.current.x;
    drag.originTop = base.top + fabOffsetRef.current.y;
    setFabDragging(true);
  };

  const onFabTouchMove = (e: CommonEvent) => {
    const drag = fabDragRef.current;
    const base = fabBaseRef.current;
    if (!drag.active || !base) return;
    const t = (e as ITouchEvent).touches?.[0];
    if (!t) return;
    const dx = t.clientX - drag.startX;
    const dy = t.clientY - drag.startY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) drag.moved = true;
    const { minLeft, maxLeft, minTop, maxTop } = getFabBounds(base.width, base.height);
    const newLeft = Math.min(Math.max(drag.originLeft + dx, minLeft), maxLeft);
    const newTop = Math.min(Math.max(drag.originTop + dy, minTop), maxTop);
    const offset = { x: newLeft - base.left, y: newTop - base.top };
    fabOffsetRef.current = offset;
    setFabOffset(offset);
  };

  const onFabTouchEnd = () => {
    const drag = fabDragRef.current;
    if (!drag.active) return;
    drag.active = false;
    setFabDragging(false);
    const base = fabBaseRef.current;
    if (!base) return;
    const { win, minLeft, maxLeft, minTop, maxTop } = getFabBounds(base.width, base.height);
    const curLeft = base.left + fabOffsetRef.current.x;
    const curTop = Math.min(Math.max(base.top + fabOffsetRef.current.y, minTop), maxTop);
    // 吸附到较近一侧,垂直位置保留
    const side: FabPos['side'] =
      curLeft + base.width / 2 >= win.windowWidth / 2 ? 'right' : 'left';
    const targetLeft = side === 'left' ? minLeft : maxLeft;
    const offset = { x: targetLeft - base.left, y: curTop - base.top };
    fabOffsetRef.current = offset;
    setFabOffset(offset);
    if (drag.moved) {
      try {
        Taro.setStorageSync(FAB_POS_KEY, { side, top: curTop });
      } catch (e) {
        console.error('save fab pos failed', e);
      }
    }
  };

  const onFabClick = () => {
    const drag = fabDragRef.current;
    if (drag.longPressed) {
      // 长按(含拖动)后的 click 不跳转;weapp 触发 longpress 后不再发 tap,这里兜 H5 补发的 click
      drag.longPressed = false;
      drag.moved = false;
      return;
    }
    goCreate();
  };

  const today = dayjs();
  const greeting = today.hour() < 6 ? '夜深了' : today.hour() < 12 ? '早上好' : today.hour() < 18 ? '下午好' : '晚上好';

  return (
    <View className={styles.page}>
      <View className={styles.hero}>
        <View className={styles.heroTopRow}>
          <Text className={styles.heroDate}>
            {today.format('M月D日')} · 星期{WEEK_CN[today.day()]}
          </Text>
          <View className={styles.heroActions}>
            <View className={styles.statChip}>
              <Icon name='suitcase' size={24} color='#8B857A' />
              <Text className={styles.statChipText}>{trips.length} 次出行</Text>
            </View>
            <View className={styles.bell} onClick={openDrawer}>
              <Icon name='bell' size={32} color='#2E4B3F' />
              {unreadCount > 0 && (
                <View className={styles.bellDot}>
                  <Text className={styles.bellDotText}>
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </Text>
                </View>
              )}
            </View>
          </View>
        </View>
        <Text className={styles.heroTitle}>{greeting}，旅行家</Text>
        <Text className={styles.heroSub}>
          {isPublic ? '约上合拍搭子，随时轻装出发' : '和搭子们，把日子过成旅途'}
        </Text>
      </View>

      {user && user.onboardingDone !== true && !onboardingBannerDismissed && (
        <View className={styles.onboardingBanner}>
          <View className={styles.onboardingTop}>
            <View className={styles.onboardingIcon}>
              <Icon name='sparkles' size={32} color='#2E4B3F' />
            </View>
            <View className={styles.onboardingBody}>
              <Text className={styles.onboardingTitle}>完善你的出行档案</Text>
              <Text className={styles.onboardingDesc}>
                30 秒选择身份与兴趣，解锁双圈广场与专属推荐
              </Text>
            </View>
          </View>
          <View className={styles.onboardingActions}>
            <Button type='secondary' size='sm' onClick={dismissOnboarding}>
              暂不设置
            </Button>
            <Button type='primary' size='sm' onClick={goOnboarding}>
              立即设置
            </Button>
          </View>
        </View>
      )}

      <ScrollView className={styles.campusBar} scrollX enhanced showScrollbar={false}>
        <View className={styles.campusBarInner}>
          {isPublic
            ? PUBLIC_QUICK_ENTRIES.map((entry) => (
                <View
                  key={entry.key}
                  className={styles.campusChip}
                  onClick={() => Taro.navigateTo({ url: entry.url })}
                >
                  <View className={styles.campusChipIcon}>
                    <Icon name={entry.icon} size={24} color='#2E4B3F' />
                  </View>
                  <Text className={styles.campusChipLabel}>{entry.label}</Text>
                  <Text className={styles.campusChipMeta}>{entry.meta}</Text>
                </View>
              ))
            : CAMPUS_TRIP_TEMPLATES.map((tpl) => (
                <View
                  key={tpl.key}
                  className={styles.campusChip}
                  onClick={() => goCreateTemplate(tpl.key)}
                >
                  <View className={styles.campusChipIcon}>
                    <Icon name={tpl.icon} size={24} color='#2E4B3F' />
                  </View>
                  <Text className={styles.campusChipLabel}>{tpl.label}</Text>
                  <Text className={styles.campusChipMeta}>{tpl.days}日</Text>
                </View>
              ))}
        </View>
      </ScrollView>

      <ScrollView className={styles.filterBar} scrollX enhanced showScrollbar={false}>
        <View className={styles.filterBarInner}>
          {FILTERS.map((f) => (
            <View
              key={f.key}
              className={`${styles.filterChip} ${filter === f.key ? styles.filterChipActive : ''}`}
              onClick={() => setFilter(f.key)}
            >
              <Text className={filter === f.key ? styles.filterTextActive : styles.filterText}>
                {f.label}
              </Text>
            </View>
          ))}
        </View>
      </ScrollView>

      <View className={styles.list}>
        {filtered.map((trip, i) => (
          <View
            key={trip._id}
            className={`${styles.item} ${entering ? styles.itemIn : ''}`}
            style={{ animationDelay: `${i * 40}ms` }}
          >
            <TripCard trip={trip} onClick={goDetail} badge={badges[trip._id]} />
          </View>
        ))}

        {!loading && filtered.length === 0 && (
          <Empty
            icon='suitcase'
            title='还没有出行'
            desc='创建一次，或者先去抽个盲盒？'
            actionText='创建出行'
            onAction={goCreate}
            secondaryText='去发现'
            onSecondary={goDiscover}
          />
        )}
      </View>

      {/* 提醒半屏抽屉 */}
      {drawerOpen && (
        <View className={styles.reminderMask} onClick={closeDrawer}>
          <View
            className={styles.reminderSheet}
            onClick={(e) => e.stopPropagation()}
          >
            <View className={styles.reminderHead}>
              <View className={styles.reminderTitle}>
                <Icon name='bell' size={32} color='#2E4B3F' />
                <Text className={styles.reminderTitleText}>消息提醒</Text>
              </View>
              <Text className={styles.reminderClose} onClick={closeDrawer}>
                收起
              </Text>
            </View>
            {reminders.length === 0 ? (
              <View className={styles.reminderEmpty}>
                <Text className={styles.reminderEmptyText}>
                  还没有提醒，出发前 1 天和行程时段会自动提醒你
                </Text>
              </View>
            ) : (
              <ScrollView
                className={styles.reminderList}
                scrollY
                enhanced
                showScrollbar={false}
              >
                {reminders.map((r) => {
                  const isUnread = !r.readBy.includes(meOpenid);
                  return (
                    <View
                      key={r._id}
                      className={styles.reminderRow}
                      onClick={() => tapReminder(r)}
                    >
                      <Icon
                        name={REMINDER_ICONS[r.type] || 'bell'}
                        size={32}
                        color='#B98E5F'
                        className={styles.reminderIcon}
                      />
                      <View className={styles.reminderBody}>
                        <Text className={styles.reminderText}>{r.title}</Text>
                        <Text className={styles.reminderTime}>
                          {dayjs(r.fireAt).format('MM-DD HH:mm')}
                        </Text>
                      </View>
                      {isUnread && <View className={styles.reminderUnread} />}
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      )}

      <View
        className={`${styles.fab} ${fabReady && !fabDragging ? styles.fabSettled : ''}`}
        style={{ transform: `translate(${fabOffset.x}px, ${fabOffset.y}px)` }}
        onClick={onFabClick}
        onTouchStart={onFabTouchStart}
        onLongPress={onFabLongPress}
        onTouchMove={onFabTouchMove}
        onTouchEnd={onFabTouchEnd}
        onTouchCancel={onFabTouchEnd}
        catchMove
      >
        <Icon name='plus' size={40} color='#FFFFFF' />
        <Text className={styles.fabText}>创建</Text>
      </View>
    </View>
  );
};

export default IndexPage;
