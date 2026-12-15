import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Input,
  Image,
  Canvas,
  ScrollView,
  Map as TaroMap,
  CoverView,
  CoverImage
} from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import dayjs from 'dayjs';
import classnames from 'classnames';
import { tripApi, checkinApi, statsApi } from '@/services/api';
import { saveTripCache, readTripCache, cacheAgeMinutes } from '@/utils/offlineCache';
import { routePolyline, type RouteMode, type RoutePath } from '@/utils/routematrix';
import { decideSegmentModes, SEGMENT_MODE_LABEL, type SegmentInfo } from '@/utils/routematrix';
import { haversineDistance, simplifyPath, projectPoints } from '@/utils/geo';
import { suggest as poiSuggest, searchPlaces as poiSearchPlaces, reverseGeocode } from '@/utils/poisearch';
import { nearestNeighborOrderByMatrix } from '@/utils/geoCheck';
import {
  saveCanvasToAlbum,
  downloadDataUrlPng,
  queryCanvas2dNode
} from '@/utils/canvasExport';
import {
  POSTER_CANVAS_ID,
  buildPosterDays,
  calcPosterSize,
  drawFootprintPoster
} from '@/utils/footprintPoster';
import PrivacyModeSheet from '@/components/PrivacyModeSheet';
import NearbySheet from '@/components/NearbySheet';
import LoadingMask from '@/components/LoadingMask';
import Button from '@/components/Button';
import type { SearchCandidate } from '@/types';
import { TRAVEL_STYLE_OPTIONS } from '@/utils/constants';
import { useUserStore } from '@/stores/user';
import WeatherBar from '@/components/WeatherBar';
import Icon, { type IconName } from '@/components/Icon';
import type { Trip, ItineraryItem, Checkin, TripStats, TravelStyle } from '@/types';
import dotPng from '@/assets/map-dot.png';
import dotActivePng from '@/assets/map-dot-active.png';
import ringPng from '@/assets/map-ring.png';
import styles from './index.module.scss';

type Stage = 'planning' | 'ongoing' | 'finished';

const isWeapp = process.env.TARO_ENV === 'weapp';

const stageTitles: Record<Stage, string> = {
  planning: '目的地地图',
  ongoing: '今日路线',
  finished: '全程路线'
};

/** 路段方式 → 列表行图标 */
const modeIcon = (mode: RouteMode): IconName =>
  mode === 'driving' ? 'car' : mode === 'transit' ? 'bus' : mode === 'walking' ? 'walk' : 'bike';

const stageIcons: Record<Stage, IconName> = {
  planning: 'route',
  ongoing: 'target',
  finished: 'history'
};

/** 基础库版本检测（特性降级用；B0-6：getSystemInfoSync 已废弃，SDKVersion 改读 AppBaseInfo） */
let sdkVersionCache: string | null = null;
const getSdkVersion = (): string => {
  if (sdkVersionCache) return sdkVersionCache;
  try {
    sdkVersionCache = Taro.getAppBaseInfo().SDKVersion || '0.0.0';
  } catch (e) {
    sdkVersionCache = '0.0.0';
  }
  return sdkVersionCache;
};

const atLeast = (target: string): boolean => {
  const cur = getSdkVersion().split('.').map((n) => Number(n) || 0);
  const tar = target.split('.').map((n) => Number(n) || 0);
  const len = Math.max(cur.length, tar.length);
  for (let i = 0; i < len; i++) {
    const a = cur[i] || 0;
    const b = tar[i] || 0;
    if (a !== b) return a > b;
  }
  return true;
};

/** O2：校准候选分类匹配（优先腾讯 categoryCode 前缀：22/23 景点文化、10 餐饮、21 住宿；回退 category 文本） */
const calCatMatch = (c: SearchCandidate, filter: 'all' | 'sight' | 'food' | 'hotel'): boolean => {
  if (filter === 'all') return true;
  const code = String(c.categoryCode || '');
  const cat = String(c.category || '');
  if (filter === 'sight') return /^(22|23)/.test(code) || /景点|风景|公园|名胜|文化|博物/.test(cat);
  if (filter === 'food') return /^10/.test(code) || /美食|餐饮|餐厅|小吃/.test(cat);
  return /^21/.test(code) || /酒店|住宿/.test(cat);
};

const safeDecode = (raw?: string): string => {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch (e) {
    return raw;
  }
};

interface RoutePair {
  key: string;
  fromKey: string;
  toKey: string;
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
  /** 两点直线距离（米） */
  meters: number;
  /** 所属天（同天顺次连线，跨天不连线） */
  day: string;
}

/** 校准态候选点 marker id（与行程/打卡/成员点分段区分） */
const PICK_MARKER_ID = 20000;

type MapPoint = { latitude: number; longitude: number };

/** 地图视角（中心 + 缩放）：列表行聚焦、校准候选定位、「全览」共用 */
interface MapView {
  lat: number;
  lng: number;
  scale: number;
}

/** 聚焦单个点位时的缩放级别（街道级，能看清点位周边） */
const FOCUS_SCALE = 15;

interface PickedPoint {
  lat: number;
  lng: number;
  name: string;
  /** 选中候选的地图 POI id（回写攻略用，S7） */
  poiId?: string;
  /** 选中候选的规范名称（回写 poiQuery，S7） */
  title?: string;
}

const TripMapPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';
  const stage: Stage =
    router.params.stage === 'ongoing' || router.params.stage === 'finished'
      ? (router.params.stage as Stage)
      : 'planning';
  const calibrating = isWeapp && router.params.calibrate === '1';
  // B4-fix：无 itemName 时不预填占位词——原「|| '行程点'」会让快捷搜索（附近/视野内）拿占位词当关键词、必然 0 结果
  const calibrateName = safeDecode(router.params.itemName) || '';
  const meOpenid = useUserStore((s) => s.user?._openid) || '';

  const [trip, setTrip] = useState<Trip | null>(null);
  const [checkins, setCheckins] = useState<Checkin[]>([]);
  const [stats, setStats] = useState<TripStats | null>(null);
  /** 离线行程包（R5 §6.5）：请求失败读缓存兜底时展示「离线数据 · N 分钟前」 */
  const [offlineInfo, setOfflineInfo] = useState<{ minutesAgo: number } | null>(null);
  /** 行中/行后打卡数据是否就绪：地图挂载门槛（首帧即含全部点位，避免运行期重设 includePoints） */
  const [checkinsLoaded, setCheckinsLoaded] = useState(stage === 'planning');
  const dataReady = stage === 'planning' || checkinsLoaded;
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [optimizing, setOptimizing] = useState(false);
  /**
   * 地图视角：
   * - 首屏 / 「全览」：由地图挂载时的 includePoints 自适应框选（mapKey 自增即重挂载地图）；
   * - 聚焦某个点（列表行、marker、校准候选）：走 latitude/longitude/scale 属性放大。
   * 不在运行期更新 includePoints，也不用 scale 属性缩小——两者在开发者工具里都不生效
   */
  const [view, setView] = useState<MapView | null>(null);
  /** 地图重挂载计数：「全览」时自增，让地图按首屏路径重新自适应框选 */
  const [mapKey, setMapKey] = useState(0);
  /** S6：路段方式判定（点对 key → SegmentInfo；来源 decideSegmentModes 按实际路线时长） */
  const [segModes, setSegModes] = useState<Record<string, SegmentInfo>>({});
  /** 出行方式覆盖（用户在地图页切换；null = 跟随行程设置） */
  const [styleOverride, setStyleOverride] = useState<TravelStyle | null>(null);
  /** 真实路线（点对 key → 路径；null 表示双源均失败，虚线降级；undefined 表示仍在加载） */
  const [routes, setRoutes] = useState<Record<string, RoutePath | null>>({});
  const [pendingPick, setPendingPick] = useState<PickedPoint | null>(null);
  /** 校准搜索（S7）：输入框 / 输入提示下拉 / 多候选列表 */
  const [calQuery, setCalQuery] = useState('');
  const [calSuggests, setCalSuggests] = useState<SearchCandidate[]>([]);
  const [calCandidates, setCalCandidates] = useState<SearchCandidate[]>([]);
  const [calSearching, setCalSearching] = useState(false);
  const [calFailed, setCalFailed] = useState(false);
  /** O2：结果面板本地分类过滤（全部/景点/美食/住宿）——校准候选按 category/categoryCode 本地筛 */
  const [calFilter, setCalFilter] = useState<'all' | 'sight' | 'food' | 'hotel'>('all');
  const calDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 校准：按点位名搜到的候选位置（点候选 marker 可重新选回） */
  const pickCandidateRef = useRef<PickedPoint | null>(null);
  /** B0-4：卸载时清理校准防抖定时器——否则离开页面 300ms 后仍会发出 suggest 请求浪费配额 */
  useEffect(
    () => () => {
      if (calDebounceRef.current) clearTimeout(calDebounceRef.current);
    },
    []
  );

  /** 基础库特性（稳定对象，供 memo 依赖） */
  const features = useMemo(
    () => ({
      textStyle: atLeast('2.22.0'),
      cluster: atLeast('2.22.0'),
      collision: atLeast('3.4.3')
    }),
    []
  );

  useEffect(() => {
    setCheckinsLoaded(stage === 'planning');
    (async () => {
      try {
        const t = await tripApi.getTrip(tripId);
        setTrip(t);
        setOfflineInfo(null);
        // 离线行程包（R5 §6.5）：getTrip 成功即落本地缓存（版本 = updatedAt；恢复网络后覆盖旧版本即为刷新）
        saveTripCache(tripId, { trip: t, itineraries: t.itineraries || [] });
        if (stage !== 'planning') {
          checkinApi
            .listCheckins(tripId, 50)
            .then(setCheckins)
            .catch(() => undefined)
            .finally(() => setCheckinsLoaded(true));
        }
        if (stage === 'finished') {
          statsApi
            .getTripStats(tripId)
            .then(setStats)
            .catch(() => undefined);
        }
      } catch (e: any) {
        console.error('[map.loadTrip]', e);
        // 离线兜底（R5 §6.5）：请求失败读本地缓存，行程数据走既有 markers/polyline memo；
        // 路线请求仍按原有失败路径降级为虚线示意（H5 为羊皮纸示意图），离线不破坏既有降级
        const cached = readTripCache(tripId);
        if (cached) {
          const d = cached.data;
          setTrip({
            ...d.trip,
            itineraries: d.itineraries || d.trip.itineraries || []
          });
          setOfflineInfo({ minutesAgo: cacheAgeMinutes(cached.cachedAt) });
          // 离线兜底无打卡数据可等：直接放行地图挂载
          setCheckinsLoaded(true);
        } else {
          Taro.showToast({ title: e?.message || '加载失败', icon: 'none' });
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, stage]);

  /** 「我到了」汇报后刷新行程（成员位置点） */
  const reloadTrip = useCallback(async () => {
    try {
      const t = await tripApi.getTrip(tripId);
      setTrip(t);
      setOfflineInfo(null);
      saveTripCache(tripId, { trip: t, itineraries: t.itineraries || [] });
    } catch (e) {
      // 静默
    }
  }, [tripId]);

  /** 地图点位来源 */
  const items: ItineraryItem[] = useMemo(() => {
    if (!trip) return [];
    const all = (trip.itineraries || []).filter(
      (i) => typeof i.lat === 'number' && typeof i.lng === 'number'
    );
    if (stage !== 'ongoing') return all;
    // 行中：只看今日行程
    const todayIdx =
      Math.floor(
        (dayjs().startOf('day').valueOf() -
          dayjs(trip.startDate).startOf('day').valueOf()) /
          86400000
      ) + 1;
    return all.filter((i) => i.dayIndex === todayIdx);
  }, [trip, stage]);

  /** 行中/行后打卡点：行中只看今天，行后全部（照片气泡） */
  const checkinPoints = useMemo(() => {
    if (stage === 'planning' || !trip) return [];
    const list = checkins.filter(
      (c) => typeof c.lat === 'number' && typeof c.lng === 'number'
    );
    if (stage === 'finished') return list;
    const today = dayjs().format('YYYY-MM-DD');
    return list.filter((c) => dayjs(c.checkedAt).format('YYYY-MM-DD') === today);
  }, [stage, checkins, trip]);

  /** 照片气泡：最多渲染最近 40 个打卡点 */
  const bubbleCheckins = useMemo(() => {
    const sorted = [...checkinPoints].sort((a, b) => (a.checkedAt < b.checkedAt ? 1 : -1));
    return sorted.slice(0, 40);
  }, [checkinPoints]);

  const bubbleIds = useMemo(() => new Set(bubbleCheckins.map((c) => c._id)), [bubbleCheckins]);

  /**
   * 照片气泡：_id → { url, count }（渲染期派生，保证每轮一致）
   * https 图片直用；cloud:// 文件 ID 经 getTempFileURL 异步换取临时链接（cloudUrls）
   */
  const [cloudUrls, setCloudUrls] = useState<Record<string, string>>({});
  const photoUrls = useMemo(() => {
    const map: Record<string, { url?: string; count: number }> = {};
    const cloudIds: string[] = [];
    bubbleCheckins.forEach((c) => {
      const photos = c.photos || [];
      const first = photos[0];
      const url = first
        ? first.startsWith('cloud://')
          ? cloudUrls[first]
          : first
        : undefined;
      map[c._id] = { count: photos.length, url };
      if (first && first.startsWith('cloud://')) cloudIds.push(first);
    });
    return { map, cloudIds };
  }, [bubbleCheckins, cloudUrls]);

  // cloud:// 临时链接解析（失败静默：气泡退化为纯计数；已尝试的 ID 不重试，避免风暴）
  const attemptedIdsRef = useRef<Set<string>>(new Set());
  const cloudKey = photoUrls.cloudIds.join('|');
  useEffect(() => {
    if (!isWeapp || !cloudKey) return;
    const pending = cloudKey.split('|').filter((id) => id && !attemptedIdsRef.current.has(id));
    if (pending.length === 0) return;
    pending.forEach((id) => attemptedIdsRef.current.add(id));
    try {
      Taro.cloud
        .getTempFileURL({ fileList: pending })
        .then((res: any) => {
          const next: Record<string, string> = {};
          (res.fileList || []).forEach((f: any) => {
            if (f.fileID && f.tempFileURL) next[f.fileID] = f.tempFileURL;
          });
          if (Object.keys(next).length > 0) {
            setCloudUrls((prev) => ({ ...prev, ...next }));
          }
        })
        .catch(() => undefined);
    } catch (e) {
      // 非法 fileID：气泡退化为纯计数
    }
  }, [cloudKey]);

  /** approx 成员区县名（逆地址解析，R5 §5.7；服务端坐标已模糊，仅用于展示、不回写） */
  const [districtMap, setDistrictMap] = useState<Record<string, string>>({});
  const resolvedDistrictRef = useRef<Set<string>>(new Set());

  /** 成员位置点（行中）：自己的位置交给 show-location 蓝点，不重复上报（L6）；
   *  位置隐私（T15）：approx 成员不画精确圆点，仅文字气泡标注；hidden 成员服务端不写坐标，天然无点 */
  const memberMarkers = useMemo(() => {
    if (stage !== 'ongoing' || !trip) return [];
    const locs = trip.memberLocations || {};
    const members = trip.members || [];
    const privacy = trip.memberPrivacy || {};
    return Object.entries(locs)
      .filter(([, loc]) => loc && typeof loc.lat === 'number' && typeof loc.lng === 'number')
      .filter(([openid]) => !meOpenid || openid !== meOpenid)
      .map(([openid, loc], idx) => {
        const m = members.find((x) => x.openid === openid);
        const approx = privacy[openid]?.mode === 'approx';
        // 区县名来自逆地址解析；未解析完成或失败时回退「区县级」
        const district = approx ? districtMap[openid] || '区县级' : '';
        return {
          id: 10000 + idx,
          key: `member:${openid}`,
          openid,
          lat: loc.lat,
          lng: loc.lng,
          title: m?.nickname || '搭子',
          district,
          subtitle: approx
            ? `${district}（${dayjs(loc.updatedAt).format('HH:mm')} 上报）`
            : `${dayjs(loc.updatedAt).format('HH:mm')} 到这里`,
          approx,
          icon: dotActivePng
        };
      });
  }, [stage, trip, meOpenid, districtMap]);

  /**
   * approx 成员区县名解析（R5 §5.7）：每个约模糊坐标只解析一次；失败静默回退「区县级」
   * 并允许下次行程刷新时重试；双源失败不弹错误、不影响地图
   */
  useEffect(() => {
    if (!isWeapp) return;
    const pending = memberMarkers.filter(
      (m) => m.approx && m.openid && !resolvedDistrictRef.current.has(m.openid)
    );
    if (pending.length === 0) return;
    let cancelled = false;
    pending.forEach((m) => {
      resolvedDistrictRef.current.add(m.openid);
      reverseGeocode(m.lat, m.lng)
        .then((hit) => {
          if (!cancelled && hit.district) {
            setDistrictMap((prev) => ({ ...prev, [m.openid]: hit.district }));
          }
        })
        .catch((e: any) => {
          // 失败不标记已解析，下次 memberMarkers 变化（reloadTrip 等）可重试
          resolvedDistrictRef.current.delete(m.openid);
          console.warn('[map] approx 区县解析失败:', e?.message || String(e));
        });
    });
    return () => {
      cancelled = true;
    };
  }, [memberMarkers]);

  /** 成员抽屉（行中）：成员行 = 昵称 + 位置状态（按隐私模式展示） */
  const memberRows = useMemo(() => {
    if (!trip) return [];
    const locs = trip.memberLocations || {};
    const privacy = trip.memberPrivacy || {};
    return (trip.members || []).map((m) => {
      const loc = locs[m.openid];
      const mode = privacy[m.openid]?.mode;
      let statusText = '未上报位置';
      if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
        const t = dayjs(loc.updatedAt).format('HH:mm');
        statusText =
          mode === 'hidden'
            ? `隐身中 · 上次 ${t}`
            : mode === 'approx'
              ? `${districtMap[m.openid] || '区县级'} · ${t} 上报`
              : `${t} 到这里`;
      } else if (mode === 'hidden') {
        statusText = '隐身中';
      }
      return {
        openid: m.openid,
        nickname: m.nickname || '搭子',
        avatarUrl: m.avatarUrl || '',
        isCreator: m.isCreator,
        statusText
      };
    });
  }, [trip]);

  /** 我的隐私态与摘要文案（成员抽屉「位置隐私」行展示） */
  const [memberSheetOpen, setMemberSheetOpen] = useState(false);
  const [privacySheetOpen, setPrivacySheetOpen] = useState(false);
  // R5 §6.6 行中「附近惊喜」：入口只在 ongoing 阶段渲染；圆心/目标天在打开瞬间定格
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [nearbyCtx, setNearbyCtx] = useState<{
    dayIndex: number;
    origin: { lat: number; lng: number } | null;
  } | null>(null);
  const myPrivacy = trip?.memberPrivacy?.[meOpenid];
  const myPrivacyLabel =
    myPrivacy?.mode === 'hidden'
      ? myPrivacy?.hiddenUntil
        ? `隐身至 ${dayjs(myPrivacy.hiddenUntil).format('MM-DD HH:mm')}`
        : '隐身中'
      : myPrivacy?.mode === 'approx'
        ? '仅显示到区县'
        : '精确位置';

  /** weapp markers（行程点 + 照片打卡点 + 成员位置点），不依赖选中态 */
  const markers = useMemo(() => {
    const collision = features.collision
      ? ({ collision: 'marker', collisionRelation: 'together' } as any)
      : {};
    const list: any[] = [];

    items.forEach((it, idx) => {
      list.push({
        id: idx,
        key: it._id,
        kind: 'item',
        latitude: it.lat!,
        longitude: it.lng!,
        iconPath: dotPng,
        width: 26,
        height: 26,
        // 圆点图标：锚点取圆心，保证圆点中心落在真实坐标上（默认底边中点会整体上移半个图标）
        anchor: { x: 0.5, y: 0.5 },
        zIndex: 2,
        joinCluster: features.cluster,
        ...collision,
        // 样式精修 C「纸标签旗」：点上方挂名称纸签（白底金边、墨绿字）。
        // 密度自适应（样板 C 约定）：点位多于 6 个（低缩放全景）自动收签防互相压盖，
        // 选中时由金环 marker 补墨绿反白签（点击再展开名称）
        ...(items.length <= 6
          ? {
              label: {
                content: it.poiName,
                color: '#33302B',
                fontSize: 10,
                bgColor: '#FFFFFF',
                borderColor: '#C9A876',
                borderWidth: 1,
                borderRadius: 6,
                padding: 5,
                anchorX: 0,
                anchorY: -22
              }
            }
          : {}),
        callout: {
          content: `${it.poiName}\n${it.estMinutes} 分钟`,
          display: 'BYCLICK',
          bgColor: '#FFFFFF',
          color: '#33302B',
          borderColor: '#EBE3D5',
          borderWidth: 1,
          borderRadius: 8,
          padding: 6,
          fontSize: 11,
          ...(features.collision ? { collision: 'marker' } : {})
        }
      });
    });

    checkinPoints.forEach((c, idx) => {
      const isBubble = isWeapp && bubbleIds.has(c._id);
      list.push({
        id: items.length + idx,
        key: c._id,
        kind: 'checkin',
        latitude: c.lat,
        longitude: c.lng,
        iconPath: dotActivePng,
        width: 26,
        height: 26,
        // 圆点图标：锚点取圆心，保证圆点中心落在真实坐标上（默认底边中点会整体上移半个图标）
        anchor: { x: 0.5, y: 0.5 },
        zIndex: 3,
        joinCluster: features.cluster,
        ...collision,
        ...(isBubble
          ? {
              customCallout: { isShow: true, display: 'BYCLICK' },
              callout: undefined
            }
          : {
              callout: {
                content: `${c.poiName}\n${(c.photos || []).length} 张照片`,
                display: 'BYCLICK',
                bgColor: '#FFFFFF',
                color: '#33302B',
                borderColor: '#EBE3D5',
                borderWidth: 1,
                borderRadius: 8,
                padding: 6,
                fontSize: 11,
                ...(features.collision ? { collision: 'marker' } : {})
              }
            })
      });
    });

    memberMarkers.forEach((m) => {
      if (m.approx) {
        // 区县级成员（T15）：坐标已服务端模糊到 2 位小数，不绘制精确圆点，
        // 以隐形 marker + 常显文字气泡标注（区县名解析待接 regeo，先用品名+「区县级」口径）
        list.push({
          id: m.id,
          key: m.key,
          kind: 'member',
          latitude: m.lat,
          longitude: m.lng,
          iconPath: dotPng,
          width: 0,
          height: 0,
          anchor: { x: 0.5, y: 0.5 },
          zIndex: 6,
          joinCluster: false,
          ...collision,
          label: {
            content: `${m.title} · ${m.district || '区县级'}`,
            fontSize: 10,
            color: '#FFFFFF',
            bgColor: '#2E4B3F',
            borderColor: '#B98E5F',
            borderWidth: 1,
            borderRadius: 8,
            padding: 5,
            anchorX: 0,
            anchorY: 0
          },
          callout: {
            content: `${m.title}\n${m.subtitle}`,
            display: 'BYCLICK',
            bgColor: '#2E4B3F',
            color: '#FFFFFF',
            borderColor: '#2E4B3F',
            borderWidth: 1,
            borderRadius: 8,
            padding: 6,
            fontSize: 11,
            ...(features.collision ? { collision: 'marker' } : {})
          }
        });
        return;
      }
      list.push({
        id: m.id,
        key: m.key,
        kind: 'member',
        latitude: m.lat,
        longitude: m.lng,
        iconPath: m.icon,
        width: 26,
        height: 26,
        // 圆点图标：锚点取圆心，保证圆点中心落在真实坐标上（默认底边中点会整体上移半个图标）
        anchor: { x: 0.5, y: 0.5 },
        zIndex: 6,
        joinCluster: false,
        ...collision,
        // L5：成员气泡改 BYCLICK——常显在多人时会互相压盖（AGENTS 1.6 气泡默认 BYCLICK）
        callout: {
          content: `${m.title}\n${m.subtitle}`,
          display: 'BYCLICK',
          bgColor: '#2E4B3F',
          color: '#FFFFFF',
          borderColor: '#2E4B3F',
          borderWidth: 1,
          borderRadius: 8,
          padding: 6,
          fontSize: 11,
          ...(features.collision ? { collision: 'marker' } : {})
        }
      });
    });

    return list;
  }, [items, checkinPoints, memberMarkers, bubbleIds, features]);

  /** 照片气泡 marker-id → 打卡点映射（customCallout 渲染用，memo） */
  const photoBubbleEntries = useMemo(
    () =>
      markers
        .filter((m: any) => m.customCallout)
        .map((m: any) => ({ markerId: m.id, checkinId: m.key })),
    [markers]
  );

  /**
   * 相邻点对（真实路线计算单元）：只在同一天内顺次相连——
   * 第 1 天末点到第 2 天首点不是一段行程，跨天不连线；几乎重合的点（<20m）也不请求
   */
  const routePairs = useMemo(() => {
    let seq: { key: string; lat: number; lng: number; day: string }[] = [];
    if (stage === 'finished') {
      seq = [...checkinPoints]
        .sort((a, b) => (a.checkedAt < b.checkedAt ? -1 : 1))
        .map((c) => ({
          key: c._id,
          lat: c.lat,
          lng: c.lng,
          day: dayjs(c.checkedAt).format('YYYY-MM-DD')
        }));
    } else {
      seq = items.map((i) => ({ key: i._id, lat: i.lat!, lng: i.lng!, day: String(i.dayIndex) }));
    }
    const pairs: RoutePair[] = [];
    for (let i = 1; i < seq.length; i++) {
      const a = seq[i - 1];
      const b = seq[i];
      if (a.day !== b.day) continue;
      const meters = haversineDistance(a.lat, a.lng, b.lat, b.lng);
      if (meters < 20) continue;
      pairs.push({
        key: `${a.key}->${b.key}`,
        fromKey: a.key,
        toKey: b.key,
        from: { lat: a.lat, lng: a.lng },
        to: { lat: b.lat, lng: b.lng },
        meters,
        day: a.day
      });
    }
    return pairs;
  }, [stage, items, checkinPoints]);

  /** 生效出行方式：用户覆盖优先，否则跟随行程设置（S6 顶部切换） */
  const effectiveStyle: TravelStyle =
    styleOverride ?? (trip?.travelStyle === 'self_drive' ? 'self_drive' : 'car_free');

  /** 终点 _id → 所属点对（列表行按「到这一点的路段」取耗时） */
  const pairByTo = useMemo(() => {
    const map: Record<string, RoutePair> = {};
    routePairs.forEach((p) => {
      map[p.toKey] = p;
    });
    return map;
  }, [routePairs]);

  /** 已请求过的路线 key（防重复；key 带 effectiveStyle，切换方式后重新判定/请求） */
  const requestedRef = useRef<Set<string>>(new Set());
  /** 方式判定请求标记（style + pair key；decideInFlight 已去重并发，此处防 effect 重放） */
  const decidedRef = useRef<Set<string>>(new Set());

  /** 高德公交备源需要城市上下文（citycode 解析用）；用 ref 避免路线 effect 依赖 trip */
  const cityCtxRef = useRef<{ city: string } | undefined>(undefined);
  cityCtxRef.current = trip?.destination.city ? { city: trip.destination.city } : undefined;

  // 阶段/行程/出行方式切换：重置路线与请求记录。decidedRef 键虽含 style，
  // 但切回旧 style 时若不清空，下方 Effect A 视为「已判定」跳过而 segModes 已被清空，
  // 会卡在「路线加载中 0/N」且全部虚线（spec P6）
  useEffect(() => {
    requestedRef.current = new Set();
    decidedRef.current = new Set();
    setRoutes({});
    setSegModes({});
  }, [stage, tripId, effectiveStyle]);

  /**
   * S6：路段方式判定（按天分组调 decideSegmentModes）——
   * 非自驾：步行 ≤25 分 → 骑行类 ≤25 分 → 公交；自驾：直线 <300 米步行 → 驾车。
   * 判定结果驱动后续路线请求与列表/路段文案；判定缓存（decideInFlight）防重复请求
   */
  useEffect(() => {
    const pendingPairs = routePairs.filter(
      (p) => !decidedRef.current.has(`${effectiveStyle}:${p.key}`)
    );
    if (pendingPairs.length === 0) return;
    pendingPairs.forEach((p) => decidedRef.current.add(`${effectiveStyle}:${p.key}`));
    let cancelled = false;
    // 按天分组：decideSegmentModes 以「当日顺次点列」为单位
    const dayGroups = new Map<string, RoutePair[]>();
    pendingPairs.forEach((p) => {
      const arr = dayGroups.get(p.day) || [];
      arr.push(p);
      dayGroups.set(p.day, arr);
    });
    const buf: Record<string, SegmentInfo> = {};
    const tasks = Array.from(dayGroups.values()).map(async (pairs) => {
      const pts = [pairs[0].from, ...pairs.map((p) => p.to)];
      const infos = await decideSegmentModes(
        effectiveStyle,
        pts,
        cityCtxRef.current,
        { withAlt: stage === 'planning' }
      );
      pairs.forEach((p, i) => {
        buf[p.key] = infos[i];
      });
    });
    Promise.all(tasks)
      .then(() => {
        if (!cancelled && Object.keys(buf).length) {
          setSegModes((prev) => ({ ...prev, ...buf }));
        }
      })
      .catch((e: any) => {
        console.error('[map] decideSegmentModes failed:', e?.message || String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [routePairs, effectiveStyle, stage]);

  /**
   * 路线点串（最多 2 并发）：方式由 segModes（decideSegmentModes）决定后逐段取真实路线；
   * 结果约 400ms 节流批量写入：页面逐段由虚线切到真实路线，不必等全部完成才更新。
   */
  useEffect(() => {
    const pending = routePairs.filter((p) => {
      const si = segModes[p.key];
      return si && !requestedRef.current.has(`${effectiveStyle}:${p.key}`);
    });
    if (pending.length === 0) return;
    pending.forEach((p) => requestedRef.current.add(`${effectiveStyle}:${p.key}`));

    let cancelled = false;
    let cursor = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastFlush = 0;
    let routesBuf: Record<string, RoutePath | null> = {};

    const flush = () => {
      timer = null;
      lastFlush = Date.now();
      const r = routesBuf;
      routesBuf = {};
      setRoutes((prev) => ({ ...prev, ...r }));
    };
    const scheduleFlush = () => {
      if (timer || cancelled) return;
      timer = setTimeout(flush, Math.max(0, 400 - (Date.now() - lastFlush)));
    };

    const worker = async () => {
      for (;;) {
        if (cancelled) return;
        const idx = cursor++;
        if (idx >= pending.length) return;
        const pair = pending[idx];
        const si = segModes[pair.key];
        const mode: RouteMode = si?.mode ?? (pair.meters > 3000 ? 'driving' : 'walking');

        let path: RoutePath | null = null;
        if (isWeapp) {
          try {
            path = await routePolyline(mode, pair.from, pair.to, cityCtxRef.current);
          } catch (e) {
            path = null;
          }
        }
        // 等待期间已被取消（依赖变化/卸载）：在途结果直接落盘，避免该点对永远停在「加载中」
        if (cancelled) {
          setRoutes((prev) => ({ ...prev, [pair.key]: path }));
          return;
        }
        routesBuf[pair.key] = path;
        scheduleFlush();
      }
    };

    Promise.all(Array.from({ length: Math.min(2, pending.length) }, () => worker())).then(flush, flush);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      flush(); // 依赖变化/卸载时把在途结果落盘，避免「已标记请求却永远没有结果」
    };
  }, [routePairs, segModes, effectiveStyle, stage]);

  /**
   * 路线 polyline：真实点串（抽稀 ≤280）为实线；
   * 尚未取到真实路线的点对用虚线示意——与沿道路的实线明确区分，不让用户把直线当成可走的路
   */
  const polyline = useMemo(() => {
    if (!isWeapp) return [];
    return routePairs.map((pair) => {
      const real = routes[pair.key];
      const points =
        real && real.points && real.points.length >= 2
          ? simplifyPath(real.points, 280)
          : [
              { latitude: pair.from.lat, longitude: pair.from.lng },
              { latitude: pair.to.lat, longitude: pair.to.lng }
            ];
      const si = segModes[pair.key];
      // 方式：判定结果优先，判定未到达前沿用直线阈值兜底（渲染占位，随后会被真实判定刷新）
      const mode: RouteMode = si?.mode ?? (pair.meters > 3000 ? 'driving' : 'walking');
      const minutes = si?.duration ?? real?.duration;
      const est = si?.estimated;
      const name = minutes
        ? `${SEGMENT_MODE_LABEL[mode]} ${est ? '约 ' : ''}${Math.round(minutes)} 分`
        : '';
      const textPart =
        features.textStyle && name && real
          ? {
              segmentTexts: [{ name, startIndex: 0, endIndex: points.length - 1 }],
              textStyle: { textColor: '#6B5B45', strokeColor: '#FFFFFF', fontSize: 10 }
            }
          : {};
      // 线型按方式区分（细化设计 §5.5）：步行/驾车 主色墨绿（驾车加粗），
      // 骑行/电动车/公交 强调色赭石金；对应令牌 $color-primary / $color-accent
      // （地图 polyline 原生属性无法引用 SCSS 变量，按 AGENTS.md 1.2 例外写同值字面量）
      const accent = mode === 'bicycling' || mode === 'ebicycling' || mode === 'transit';
      // 样式精修 A 附带项（问题 #3）：未取得真实路线的直线示意整体「退后」——
      // 更细、低饱和灰褐、去白描边、去箭头（假路径不该有方向指示），主次关系不让位于真实路线
      if (!real) {
        return {
          points,
          dottedLine: true,
          color: '#A89B85',
          width: 3,
          borderColor: 'transparent',
          borderWidth: 0,
          arrowLine: false,
          level: 'abovelabels'
        };
      }
      return {
        points,
        dottedLine: false,
        color: accent ? '#B98E5F' : '#2E4B3F',
        width: mode === 'driving' ? 6 : accent ? 5 : 4,
        borderColor: '#FFFFFF',
        borderWidth: 2,
        arrowLine: true,
        level: 'abovelabels',
        ...textPart
      };
    });
  }, [routePairs, routes, segModes, features]);

  /** 路线状态提示：加载中 / 部分段暂无路线（虚线示意）/ 无公交方案降驾车估算；全部就绪且无异常时不提示 */
  const routeHint = useMemo(() => {
    if (!isWeapp || routePairs.length === 0) return '';
    let settled = 0;
    let failed = 0;
    let noTransit = 0;
    routePairs.forEach((p) => {
      const r = routes[p.key];
      if (r === undefined) return;
      settled++;
      if (r === null) failed++;
      if (segModes[p.key]?.noTransit) noTransit++;
    });
    if (settled < routePairs.length) return `路线加载中 ${settled}/${routePairs.length}`;
    if (failed > 0) return `${failed} 段暂无路线 · 虚线示意`;
    return noTransit > 0 ? `${noTransit} 段无公交方案 · 按驾车估算` : '';
  }, [routePairs, routes, segModes]);

  /**
   * L8：未取得真实路线的段中点「?」小徽标——空间上指出「这段还没有路」，
   * 与顶部轻胶囊互为表里。隐形 marker（width/height 0）+ label 承载「?」
   */
  const routeBadges = useMemo(() => {
    if (!isWeapp) return [];
    return routePairs
      .filter((p) => routes[p.key] === null)
      .map((p, i) => ({
        id: 30000 + i,
        key: `badge:${p.key}`,
        kind: 'badge' as const,
        latitude: (p.from.lat + p.to.lat) / 2,
        longitude: (p.from.lng + p.to.lng) / 2,
        iconPath: dotPng,
        width: 0,
        height: 0,
        anchor: { x: 0.5, y: 0.5 },
        zIndex: 7,
        joinCluster: false,
        label: {
          content: '?',
          fontSize: 10,
          color: '#8B857A',
          bgColor: '#FFFFFF',
          borderColor: '#D8CDB8',
          borderWidth: 1,
          borderRadius: 9,
          width: 18,
          height: 18,
          textAlign: 'center' as const,
          anchorX: 0,
          anchorY: 0
        }
      }));
  }, [routePairs, routes]);

  /** 碰头圈（行中：同伴位置；填充减淡 L6，自己的圈不画——show-location 蓝点即自己）；
   *  approx 成员不画圈：150 米圈叠在模糊坐标上会造成「精确」错觉（T15） */
  const circles = useMemo(() => {
    if (stage !== 'ongoing' || !trip?.memberLocations) return [];
    const privacy = trip.memberPrivacy || {};
    return Object.entries(trip.memberLocations)
      .filter(([, loc]) => loc && typeof loc.lat === 'number' && typeof loc.lng === 'number')
      .filter(([openid]) => !meOpenid || openid !== meOpenid)
      .filter(([openid]) => privacy[openid]?.mode !== 'approx')
      .map(([, loc]) => ({
        latitude: loc.lat,
        longitude: loc.lng,
        radius: 150,
        color: '#2E4B3F',
        fillColor: 'rgba(46,75,63,0.06)',
        strokeWidth: 0.8,
        level: 'abovelabels'
      }));
  }, [stage, trip, meOpenid]);

  const allPoints = useMemo(
    () => [
      ...items.map((i) => ({ lat: i.lat!, lng: i.lng! })),
      ...checkinPoints.map((c) => ({ lat: c.lat, lng: c.lng }))
    ],
    [items, checkinPoints]
  );

  /** 全览视野：全部点位外扩包围盒，避免首屏 marker 图标贴边被裁 */
  const fitViewPoints = useMemo((): MapPoint[] => {
    if (allPoints.length === 0) return [];
    const lats = allPoints.map((p) => p.lat);
    const lngs = allPoints.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const padLat = Math.max((maxLat - minLat) * 0.12, 0.0015);
    const padLng = Math.max((maxLng - minLng) * 0.12, 0.0015);
    return [
      { latitude: minLat - padLat, longitude: minLng - padLng },
      { latitude: maxLat + padLat, longitude: maxLng + padLng }
    ];
  }, [allPoints]);

  /** 点位详情（选中 marker） */
  const selected = useMemo(() => {
    if (!selectedKey) return null;
    const it = items.find((i) => i._id === selectedKey);
    if (it) {
      // L1：planning/ongoing 选中行程点时，补「距上一点」的路段信息（真实判定优先，未判定不显示）
      const pair = pairByTo[it._id];
      const si = pair ? segModes[pair.key] : undefined;
      const seg =
        stage !== 'finished' && si && si.duration > 0
          ? `${SEGMENT_MODE_LABEL[si.mode]}${si.estimated ? '约' : ''} ${si.duration} 分${
              si.noTransit ? '（无公交方案）' : ''
            }`
          : '';
      return {
        kind: 'item' as const,
        name: it.poiName,
        sub: `第 ${it.dayIndex} 天 · ${it.estMinutes} 分钟`,
        seg,
        lat: it.lat!,
        lng: it.lng!
      };
    }
    const c = checkinPoints.find((x) => x._id === selectedKey);
    if (c) {
      return {
        kind: 'checkin' as const,
        name: c.poiName,
        sub: `${dayjs(c.checkedAt).format('HH:mm')} 打卡 · ${(c.photos || []).length} 张照片`,
        seg: '',
        lat: c.lat,
        lng: c.lng
      };
    }
    const m = memberMarkers.find((x) => x.key === selectedKey);
    if (m) {
      return {
        kind: 'member' as const,
        name: m.title,
        sub: m.subtitle,
        seg: '',
        lat: m.lat,
        lng: m.lng
      };
    }
    return null;
  }, [selectedKey, items, checkinPoints, memberMarkers, pairByTo, segModes, stage]);

  /** L2：选中点金环 overlay——不重建 markers 主数组（AGENTS 1.7），只在选中变化时叠一枚透明芯金环；
   *  密集态（markers > 6，常规签已收）时金环补墨绿反白名称签（样板 C「点击再展开」） */
  const selectedRing = useMemo(() => {
    if (!selected || calibrating) return null;
    return {
      id: 15000,
      key: 'ring',
      latitude: selected.lat,
      longitude: selected.lng,
      iconPath: ringPng,
      width: 40,
      height: 40,
      anchor: { x: 0.5, y: 0.5 },
      zIndex: 8,
      joinCluster: false,
      ...(markers.length > 6
        ? {
            label: {
              content: selected.name,
              fontSize: 10,
              color: '#FFFFFF',
              bgColor: '#2E4B3F',
              borderColor: '#B98E5F',
              borderWidth: 1,
              borderRadius: 6,
              padding: 5,
              anchorX: 0,
              anchorY: -30
            }
          }
        : {})
    };
  }, [selected, calibrating, markers]);

  /**
   * 最终 markers（校准态：在地图上标出当前候选点，位置可见、可核对；点击候选 marker 可重新选回）。
   * 常规态 = 主 markers + L8「?」徽标 + L2 选中金环——三个 memo 独立，主数组不依赖选中态/路线加载（AGENTS 1.7）
   */
  const markersWithPick = useMemo(() => {
    if (calibrating && pendingPick) {
      return [
        ...markers,
        {
          id: PICK_MARKER_ID,
          latitude: pendingPick.lat,
          longitude: pendingPick.lng,
          iconPath: dotActivePng,
          width: 40,
          height: 40,
          anchor: { x: 0.5, y: 0.5 },
          zIndex: 20,
          joinCluster: false,
          callout: {
            content: pendingPick.name,
            display: 'ALWAYS',
            bgColor: '#2E4B3F',
            color: '#FFFFFF',
            borderColor: '#FFFFFF',
            borderWidth: 1,
            borderRadius: 8,
            padding: 6,
            fontSize: 11
          }
        }
      ];
    }
    let list: any[] = markers;
    if (routeBadges.length > 0) list = list.concat(routeBadges);
    if (selectedRing) list = list.concat(selectedRing);
    return list;
  }, [markers, routeBadges, selectedRing, calibrating, pendingPick]);

  /** 地图上下文（点聚合 / 导航 / 全览） */
  const mapCtxRef = useRef<any>(null);
  const hasMap = !!trip;

  useEffect(() => {
    if (!isWeapp || !hasMap) return;
    let ctx: any = null;
    let handler: ((res: any) => void) | null = null;
    let disposed = false;

    // 等待 map 组件挂载完成后再初始化
    const timer = setTimeout(() => {
      if (disposed) return;
      try {
        ctx = Taro.createMapContext('tripMap');
        mapCtxRef.current = ctx;
      } catch (e) {
        return;
      }
      if (!features.cluster || typeof ctx.initMarkerCluster !== 'function') return;
      try {
        ctx.initMarkerCluster({
          enableDefaultStyle: false,
          zoomOnClick: true,
          gridSize: 60,
          fail: () => undefined
        });
        if (typeof ctx.on === 'function' && typeof ctx.addMarkers === 'function') {
          handler = (res: any) => {
            const clusters = (res && res.clusters) || [];
            if (clusters.length === 0) return;
            const clusterMarkers = clusters.map((c: any) => {
              const center2 = c.center || {};
              return {
                latitude: center2.latitude,
                longitude: center2.longitude,
                iconPath: dotPng,
                width: 0,
                height: 0,
                clusterId: c.clusterId,
                zIndex: 10,
                label: {
                  content: String((c.markerIds || []).length),
                  fontSize: 12,
                  width: 34,
                  height: 34,
                  color: '#FFFFFF',
                  bgColor: '#2E4B3F',
                  borderColor: '#FFFFFF',
                  borderWidth: 1,
                  borderRadius: 17,
                  textAlign: 'center',
                  anchorX: 0,
                  anchorY: -17
                }
              };
            });
            try {
              ctx.addMarkers({ markers: clusterMarkers, clear: false });
            } catch (e) {
              // 静默
            }
          };
          ctx.on('markerClusterCreate', handler);
        }
      } catch (e) {
        // 特性不可用：静默降级为普通 marker
      }
    }, 200);

    return () => {
      disposed = true;
      clearTimeout(timer);
      if (ctx && handler && typeof ctx.off === 'function') {
        try {
          ctx.off('markerClusterCreate', handler);
        } catch (e) {
          // 静默
        }
      }
    };
  }, [isWeapp, hasMap, features, mapKey]);

  /** 各阶段 includePoints padding：上方留信息胶囊，下方留底部卡片 */
  const fitPadding = useMemo<number[]>(() => {
    if (stage === 'ongoing') return [140, 80, 220, 80];
    if (stage === 'finished') return [140, 80, 200, 80];
    return [140, 80, 280, 80];
  }, [stage]);

  /**
   * includePoints 只在地图挂载时框选一次（AGENTS 1.6）：按 mapKey 在渲染期定格快照。
   * 运行期更新 prop 会触发地图 SDK 重框选（开发者工具报 fitBounds `Cannot read ... 'lat'`），
   * 首帧点位完整性由 dataReady 门槛保证；「全览」通过 mapKey 自增重挂载重新定格。
   */
  const frozenFitRef = useRef<{ mapKey: number; points: MapPoint[] }>({
    mapKey: -1,
    points: []
  });
  if (dataReady && fitViewPoints.length > 0 && frozenFitRef.current.mapKey !== mapKey) {
    frozenFitRef.current = { mapKey, points: fitViewPoints };
  }
  const mapIncludePoints = frozenFitRef.current.points;

  /** 最新点位 ref：MapContext 框选每挂载一次，取调用时刻的最新值 */
  const fitPointsRef = useRef<MapPoint[]>(fitViewPoints);
  fitPointsRef.current = fitViewPoints;

  // 真机上再用 MapContext 带留白框选，避免点位被浮层遮挡；mapKey 变化（「全览」重挂载）后重新执行。
  // 依赖收敛到「挂载」维度：点位数据变化不重复框选（开发者工具里该接口为 no-op）
  useEffect(() => {
    if (!isWeapp || calibrating || !dataReady) return;
    const timer = setTimeout(() => {
      const points = fitPointsRef.current;
      if (points.length === 0) return;
      try {
        const ctx: any = mapCtxRef.current || Taro.createMapContext('tripMap');
        if (!ctx || typeof ctx.includePoints !== 'function') return;
        ctx.includePoints({ points, padding: fitPadding });
      } catch (e) {
        // 接口不可用：静默保持默认视野
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [stage, fitPadding, calibrating, mapKey, dataReady]);

  const focusPoint = useCallback((lat: number, lng: number, key: string) => {
    setSelectedKey(key);
    setView({ lat, lng, scale: FOCUS_SCALE });
  }, []);

  const onMarkerTap = useCallback(
    (e: any) => {
      if (calibrating) {
        // 点击候选 marker：重新选回按名称搜到的候选位置
        if (Number(e?.detail?.markerId) === PICK_MARKER_ID && pickCandidateRef.current) {
          setPendingPick(pickCandidateRef.current);
        }
        return;
      }
      const markerId = Number(e?.detail?.markerId);
      const entry = markers.find((m: any) => m.id === markerId);
      if (!entry) return;
      focusPoint(entry.latitude, entry.longitude, entry.key);
    },
    [markers, calibrating, focusPoint]
  );

  /** 「我到了这里」：定位 → 汇报 → 刷新成员点；
   *  隐身模式（T15）：服务端不写坐标并返回 hidden，静默跳过成功提示 */
  const reportMyLocation = useCallback(() => {
    Taro.getLocation({
      type: 'gcj02',
      success: async (res) => {
        try {
          const data: any = await tripApi.updateMyLocation(tripId, res.latitude, res.longitude);
          if (data && data.hidden === true) {
            Taro.showToast({ title: '已开启隐身，本次未汇报位置', icon: 'none' });
            return;
          }
          await reloadTrip();
          Taro.showToast({ title: '已汇报位置', icon: 'success' });
        } catch (e: any) {
          Taro.showToast({ title: e?.message || '汇报失败', icon: 'none' });
        }
      },
      fail: () => {
        Taro.showModal({
          title: '需要位置权限',
          content:
            '用于在地图上向搭子展示你的位置；仅用于行中位置共享，可随时在成员面板切换为区县模糊或隐身。可在设置中开启',
          confirmText: '去设置',
          confirmColor: '#2E4B3F',
          success: (r) => {
            if (r.confirm) Taro.openSetting();
          }
        });
      }
    });
  }, [tripId, reloadTrip]);

  const goMarauders = useCallback(() => {
    Taro.navigateTo({ url: `/subpackages/review/pages/map/marauders?tripId=${tripId}` });
  }, [tripId]);

  /** 顺路优化：按天分组最近邻排序并保存（无坐标项保持原序排尾部） */
  const optimizeRoute = useCallback(async () => {
    if (!trip || optimizing) return;
    const all = trip.itineraries || [];
    if (all.length < 2) return;
    setOptimizing(true);
    try {
      const dayIds = [...new Set(all.map((i) => i.dayIndex))].sort((a, b) => a - b);
      let total = 0;
      for (const dayIndex of dayIds) {
        const dayItems = all
          .filter((i) => i.dayIndex === dayIndex)
          .sort((a, b) => (a.seq || 0) - (b.seq || 0));
        const geo = dayItems.filter(
          (i) => typeof i.lat === 'number' && typeof i.lng === 'number'
        );
        const ordered =
          geo.length > 1
            ? (
                await nearestNeighborOrderByMatrix(
                  effectiveStyle,
                  geo.map((i) => ({ lat: i.lat!, lng: i.lng! }))
                )
              ).map((k) => geo[k]._id)
            : geo.map((i) => i._id);
        const rest = dayItems
          .filter((i) => !(typeof i.lat === 'number' && typeof i.lng === 'number'))
          .map((i) => i._id);
        const orderedIds = [...ordered, ...rest];
        if (orderedIds.length > 1) {
          const res = await tripApi.reorderItinerary({ tripId, dayIndex, orderedIds });
          total += res.written;
        }
      }
      await reloadTrip();
      Taro.showToast({
        title: total > 0 ? '已按顺路优化路线' : '已是顺路顺序',
        icon: 'success'
      });
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '优化失败', icon: 'none' });
    } finally {
      setOptimizing(false);
    }
  }, [trip, optimizing, tripId, reloadTrip]);

  /** 查看全部点位：重挂载地图，复用首屏的自适应框选 */
  const showAllPoints = useCallback(() => {
    setSelectedKey('');
    setView(null);
    setMapKey((k) => k + 1);
  }, []);

  /** 附近惊喜的排除名单：当前出行全部行程项名（精确同名排除） */
  const existingPoiNames = useMemo(
    () => (trip?.itineraries || []).map((i) => String(i.poiName || '')),
    [trip]
  );

  /** R5 §6.6 打开「附近惊喜」：圆心取当前地图视野中心（行中用户通常把地图停在身边）
   *  → 今日首个行程点 → 目的地中心（与校准 runNearby 的取心顺序一致），打开瞬间定格 */
  const openNearby = useCallback(() => {
    if (!trip) return;
    const todayIdx =
      Math.floor(
        (dayjs().startOf('day').valueOf() - dayjs(trip.startDate).startOf('day').valueOf()) /
          86400000
      ) + 1;
    const firstPt = (trip.itineraries || []).find(
      (i) => typeof i.lat === 'number' && typeof i.lng === 'number'
    );
    const origin = view
      ? { lat: view.lat, lng: view.lng }
      : firstPt
        ? { lat: firstPt.lat as number, lng: firstPt.lng as number }
        : typeof trip.destination.lat === 'number' && typeof trip.destination.lng === 'number'
          ? { lat: trip.destination.lat, lng: trip.destination.lng }
          : null;
    setNearbyCtx({ dayIndex: Math.max(1, todayIdx), origin });
    setNearbyOpen(true);
  }, [trip, view]);

  /** 一键导航（拉起系统地图 App）：详情卡与列表行共用 */
  const openMapTo = useCallback((lat: number, lng: number, name: string) => {
    const ctx: any = mapCtxRef.current;
    const fail = () => Taro.showToast({ title: '请真机使用导航', icon: 'none' });
    if (ctx && typeof ctx.openMapApp === 'function') {
      try {
        ctx.openMapApp({ latitude: lat, longitude: lng, destination: name, fail });
        return;
      } catch (e) {
        // 静默降级到 Toast
      }
    }
    fail();
  }, []);

  /** T16 足迹长图：逐日清单与画布尺寸（纯逻辑见 utils/footprintPoster，与回放页共用） */
  const posterDays = useMemo(() => buildPosterDays(trip?.itineraries || []), [trip]);
  const posterSize = useMemo(() => calcPosterSize(posterDays), [posterDays]);

  const [posterOpen, setPosterOpen] = useState(false);
  const [posterStage, setPosterStage] = useState<'idle' | 'draw' | 'save'>('idle');
  /** 导出的长图临时路径（悬浮层预览用静态图，避免活 canvas 压住按钮） */
  const [posterImage, setPosterImage] = useState('');
  const posterNodeRef = useRef<any>(null);

  const openFootprintPoster = useCallback(() => {
    setPosterImage('');
    setPosterStage('draw');
    setPosterOpen(true);
  }, []);

  /** 打开浮层后绘制（节点查询 + dpr 缩放，模式对齐 BlindboxCard） */
  useEffect(() => {
    if (!posterOpen) return;
    let cancelled = false;
    (async () => {
      try {
        if (!isWeapp) {
          const canvas = document.createElement('canvas');
          canvas.width = posterSize.W * 2;
          canvas.height = posterSize.H * 2;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('canvas context 不可用');
          ctx.scale(2, 2);
          if (trip) drawFootprintPoster(ctx, posterSize.W, posterSize.H, trip, posterDays);
          const dataUrl = canvas.toDataURL('image/png');
          if (!cancelled) {
            setPosterImage(dataUrl);
            setPosterStage('idle');
          }
          return;
        }
        const canvas = await queryCanvas2dNode(`#${POSTER_CANVAS_ID}`);
        if (!canvas) throw new Error('canvas 节点不存在');
        posterNodeRef.current = canvas;
        const dpr = Taro.getWindowInfo().pixelRatio || 2;
        canvas.width = posterSize.W * dpr;
        canvas.height = posterSize.H * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        if (trip) drawFootprintPoster(ctx, posterSize.W, posterSize.H, trip, posterDays);
        // 预览用导出的静态图：活 canvas 在同层渲染下会溢出容器并压住操作按钮（AGENTS 1.9）
        const exported = await Taro.canvasToTempFilePath({ canvas, fileType: 'png' });
        if (!cancelled) {
          setPosterImage(exported.tempFilePath);
          setPosterStage('idle');
        }
      } catch (e: any) {
        console.error('[map] 足迹长图绘制失败:', e?.message || e);
        if (!cancelled) {
          setPosterOpen(false);
          setPosterStage('idle');
          Taro.showToast({ title: '长图生成失败', icon: 'none' });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [posterOpen, posterSize, posterDays, trip]);

  const onSaveFootprintPoster = useCallback(async () => {
    if (!isWeapp) {
      if (!posterImage) {
        Taro.showToast({ title: '长图生成中', icon: 'none' });
        return;
      }
      downloadDataUrlPng(
        posterImage,
        `${trip?.destination?.city || trip?.title || '旅行'}-足迹长图.png`
      );
      Taro.showToast({ title: '已导出足迹长图 PNG', icon: 'success' });
      setPosterOpen(false);
      return;
    }
    if (!posterNodeRef.current) return;
    setPosterStage('save');
    try {
      await saveCanvasToAlbum({ canvasNode: posterNodeRef.current });
      Taro.showToast({ title: '已保存到相册', icon: 'success' });
      setPosterOpen(false);
    } catch (e: any) {
      console.error('[map] 保存足迹长图失败:', e?.message || e);
      // 权限被拒时 canvasExport 已完成「去设置」引导，不再重复提示
      if (e?.code !== 'PERMISSION_DENIED') {
        Taro.showToast({ title: '保存失败，请重试', icon: 'none' });
      }
    } finally {
      setPosterStage('idle');
    }
  }, [posterImage, trip]);

  /**
   * S7 校准搜索：进入校准态预填点位名并自动触发输入提示（防抖 300ms）；
   * 「搜索」按钮/键盘确认 → searchPlaces 多候选列表；双源均不可用时提示地图点选。
   * 旧「进入即搜单候选」已移除——同名点位现在由用户从候选中选择
   */
  const runSuggest = useCallback((kw: string) => {
    const q = kw.trim();
    if (!q || !trip) return;
    setCalSearching(true);
    setCalFailed(false);
    poiSuggest(q, { city: trip.destination.city, pageSize: 8 })
      .then((list) => {
        setCalSuggests(list.slice(0, 8));
        setCalFailed(false);
      })
      .catch(() => {
        setCalSuggests([]);
        setCalFailed(true);
      })
      .finally(() => setCalSearching(false));
  }, [trip]);

  const onCalInput = useCallback((e: any) => {
    const v = String(e?.detail?.value ?? '');
    setCalQuery(v);
    setCalCandidates([]);
    if (calDebounceRef.current) clearTimeout(calDebounceRef.current);
    calDebounceRef.current = setTimeout(() => runSuggest(v), 300);
  }, [runSuggest]);

  const runSearch = useCallback(() => {
    if (calDebounceRef.current) clearTimeout(calDebounceRef.current);
    const q = calQuery.trim();
    if (!q || !trip) return;
    setCalFilter('all');
    setCalSearching(true);
    setCalFailed(false);
    setCalSuggests([]);
    // 参考点取当前视野中心（候选按距离标注；不强制半径，走城市级搜索）
    poiSearchPlaces({
      keyword: q,
      city: trip.destination.city,
      near: view ? { lat: view.lat, lng: view.lng } : undefined,
      pageSize: 10
    })
      .then((list) => {
        setCalCandidates(list.slice(0, 10));
        setCalFailed(false);
      })
      .catch(() => {
        setCalCandidates([]);
        setCalFailed(true);
      })
      .finally(() => setCalSearching(false));
  }, [calQuery, trip, view]);

  /** 校准：周边搜索（以当前聚焦点为圆心 1000 米按距离排序，S9；未聚焦时退回行程首点/目的地中心） */
  const runNearby = useCallback(() => {
    if (!trip) return;
    // O2：默认词维持「美食」——实测「景点」作 keyword 是名称匹配、天然 0 命中（qqmap 搜 POI 名不含"景点"二字）；
    // 分类不精准问题改由结果面板的本地分类过滤 chips 解决（calFilter，见下方 JSX）
    const q = calQuery.trim() || '美食';
    setCalFilter('all');
    const firstPt = (trip.itineraries || []).find(
      (i) => typeof i.lat === 'number' && typeof i.lng === 'number'
    );
    const center = view
      ? { lat: view.lat, lng: view.lng }
      : firstPt
        ? { lat: firstPt.lat as number, lng: firstPt.lng as number }
        : typeof trip.destination.lat === 'number' && typeof trip.destination.lng === 'number'
          ? { lat: trip.destination.lat, lng: trip.destination.lng }
          : undefined;
    setCalSearching(true);
    setCalFailed(false);
    setCalSuggests([]);
    setCalCandidates([]);
    poiSearchPlaces({
      keyword: q,
      city: trip.destination.city,
      near: center,
      radius: 1000,
      pageSize: 10
    })
      .then((list) => {
        setCalCandidates(list.slice(0, 10));
        setCalFailed(false);
      })
      .catch(() => {
        setCalCandidates([]);
        setCalFailed(true);
      })
      .finally(() => setCalSearching(false));
  }, [calQuery, trip, view]);

  /** 校准：视野内搜索（S9：getRegion 不可用时退回行程点包围盒外扩 20%） */
  const runViewport = useCallback(async () => {
    if (!trip) return;
    const q = calQuery.trim() || '美食';
    setCalFilter('all');
    setCalSearching(true);
    setCalFailed(false);
    setCalSuggests([]);
    setCalCandidates([]);
    try {
      let viewport:
        | { swLat: number; swLng: number; neLat: number; neLng: number }
        | undefined;
      try {
        const ctx: any = mapCtxRef.current || Taro.createMapContext('tripMap');
        const region: any = await new Promise((resolve, reject) =>
          ctx.getRegion({ success: resolve, fail: reject })
        );
        if (region?.southwest && region?.northeast) {
          viewport = {
            swLat: Number(region.southwest.latitude),
            swLng: Number(region.southwest.longitude),
            neLat: Number(region.northeast.latitude),
            neLng: Number(region.northeast.longitude)
          };
        }
      } catch (e) {
        // getRegion 不可用：走行程点包围盒
      }
      if (!viewport) {
        const pts = (trip.itineraries || []).filter((i) => typeof i.lat === 'number');
        if (pts.length === 0) throw new Error('无法确定视野范围');
        const lats = pts.map((i) => i.lat!);
        const lngs = pts.map((i) => i.lng!);
        const padLat = Math.max(0.01, (Math.max(...lats) - Math.min(...lats)) * 0.2);
        const padLng = Math.max(0.01, (Math.max(...lngs) - Math.min(...lngs)) * 0.2);
        viewport = {
          swLat: Math.min(...lats) - padLat,
          swLng: Math.min(...lngs) - padLng,
          neLat: Math.max(...lats) + padLat,
          neLng: Math.max(...lngs) + padLng
        };
      }
      const list = await poiSearchPlaces({
        keyword: q,
        city: trip.destination.city,
        viewport,
        pageSize: 10
      });
      setCalCandidates(list.slice(0, 10));
      setCalFailed(false);
    } catch (e) {
      setCalCandidates([]);
      setCalFailed(true);
    } finally {
      setCalSearching(false);
    }
  }, [calQuery, trip, view]);

  /** 候选选中：聚焦并显示确认卡 */
  const applyCandidate = useCallback((c: SearchCandidate) => {
    const pick: PickedPoint = {
      lat: c.lat,
      lng: c.lng,
      name: c.title,
      poiId: c.id || undefined,
      title: c.title
    };
    pickCandidateRef.current = pick;
    setPendingPick(pick);
    setCalSuggests([]);
    setCalCandidates([]);
    setView({ lat: c.lat, lng: c.lng, scale: FOCUS_SCALE });
  }, []);

  /** 校准：进入时预填点位名并触发输入提示（trip 到达后才发请求；替代旧「进入即搜单候选」） */
  useEffect(() => {
    if (!calibrating || !trip) return;
    setCalQuery((q) => q || calibrateName);
    setCalSuggests([]);
    setCalCandidates([]);
    setCalFailed(false);
    const t = setTimeout(() => runSuggest(calibrateName), 300);
    return () => clearTimeout(t);
  }, [calibrating, calibrateName, trip]);

  /** 校准：取消 */
  const cancelCalibrate = useCallback(() => {
    const pages = Taro.getCurrentPages();
    if (pages.length > 1) Taro.navigateBack({ delta: 1 });
    else Taro.reLaunch({ url: '/pages/index/index' });
  }, []);

  /** 校准：确认选点 → 回传攻略页 */
  const confirmPick = useCallback(() => {
    if (!pendingPick) return;
    let channel: any = null;
    try {
      const page: any = (Taro.getCurrentInstance() as any)?.page;
      channel =
        page?.getOpenerEventChannel?.() ||
        (Taro as any).getOpenerEventChannel?.() ||
        null;
    } catch (e) {
      channel = null;
    }
    if (!channel || typeof channel.emit !== 'function') {
      Taro.showToast({ title: '请从攻略页进入选点', icon: 'none' });
      return;
    }
    channel.emit('onPickPoint', {
      lat: pendingPick.lat,
      lng: pendingPick.lng,
      poiId: pendingPick.poiId,
      title: pendingPick.title
    });
    const pages = Taro.getCurrentPages();
    if (pages.length > 1) Taro.navigateBack({ delta: 1 });
    else Taro.reLaunch({ url: '/pages/index/index' });
  }, [pendingPick]);

  /** 校准：地图空白处点选（2.9.0+ 返回经纬度） */
  const onMapTap = useCallback(
    (e: any) => {
      if (!calibrating) return;
      const d = e?.detail || {};
      const lat = Number(d.latitude);
      const lng = Number(d.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      setPendingPick({ lat, lng, name: '地图选点' });
    },
    [calibrating]
  );

  /** 校准：POI 点选 */
  const onPoiTap = useCallback(
    (e: any) => {
      if (!calibrating) return;
      const d = e?.detail || {};
      const lat = Number(d.latitude);
      const lng = Number(d.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      setPendingPick({ lat, lng, name: d.name || '地图选点' });
    },
    [calibrating]
  );

  if (!trip) {
    return (
      <View className={styles.page}>
        <View className={styles.mapArea}>
          <View className={styles.skeletonMap} />
        </View>
        <View className={styles.skeletonPanel}>
          <View className={styles.skeletonLineWide} />
          <View className={styles.skeletonLine} />
          <View className={styles.skeletonLine} />
        </View>
      </View>
    );
  }

  const hasPoints = allPoints.length > 0;
  // 校准态始终渲染地图：行程可能没有任何带坐标的点（如坐标校验全部失败），仍要能看到候选位置并手动点选
  // L3：行中即使今天没有点位也保留底图（目的地中心），空态提示改为地图内轻 chip，不再整块替换成米色卡
  const showMap = hasPoints || calibrating || stage === 'ongoing';
  const canOptimize =
    stage === 'planning' &&
    (trip.itineraries || []).length > 1 &&
    trip.status !== 'ongoing' &&
    trip.status !== 'finished';

  const pillBase =
    stage === 'planning'
      ? `${items.length} 个点位`
      : stage === 'ongoing'
        ? `${items.length} 个行程点 · ${checkinPoints.length} 处打卡`
        : `${checkinPoints.length} 处打卡`;
  const emptyText =
    stage === 'ongoing'
      ? '今天没有行程点'
      : stage === 'finished'
        ? '还没有打卡记录'
        : '还没有带坐标的行程点';

  return (
    <View className={styles.page}>
      {/* 地图主体 */}
      <View className={styles.mapArea}>
        {isWeapp ? (
          !dataReady ? (
            // 行中/行后：等打卡数据返回再挂载地图（首帧点位齐全，避免运行期重设 includePoints）
            <View className={styles.skeletonMap} />
          ) : showMap ? (
            <TaroMap
              key={mapKey}
              id='tripMap'
              className={styles.mapCanvas}
              latitude={view?.lat ?? trip.destination.lat ?? allPoints[0]?.lat ?? 35}
              longitude={view?.lng ?? trip.destination.lng ?? allPoints[0]?.lng ?? 105}
              scale={view?.scale ?? 12}
              minScale={5}
              maxScale={18}
              markers={markersWithPick as any}
              polyline={polyline as any}
              circles={circles as any}
              includePoints={mapIncludePoints}
              showLocation={stage === 'ongoing'}
              enableTraffic={stage === 'ongoing'}
              onMarkerTap={onMarkerTap}
              onCalloutTap={onMarkerTap}
              onTap={onMapTap}
              onPoiTap={onPoiTap}
              onError={() => undefined}
            >
              {/* 照片气泡：cover-view customCallout */}
              <CoverView slot='callout' className={styles.calloutWrap}>
                {photoBubbleEntries.map((entry) => {
                  const info = photoUrls.map[entry.checkinId];
                  const c = checkinPoints.find((x) => x._id === entry.checkinId);
                  return (
                    <CoverView
                      key={entry.checkinId}
                      marker-id={String(entry.markerId)}
                      className={styles.photoBubble}
                    >
                      <CoverView className={styles.photoBubbleCard}>
                        {info && info.url ? (
                          <CoverImage src={info.url} className={styles.photoBubbleThumb} />
                        ) : null}
                        <CoverView className={styles.photoBubbleMeta}>
                          <CoverView className={styles.photoBubbleName}>
                            {c ? c.poiName : '查看打卡'}
                          </CoverView>
                          <CoverView className={styles.photoBubbleInfo}>
                            {info && c
                              ? `${dayjs(c.checkedAt).format('HH:mm')} 打卡 · ${info.count} 张照片`
                              : '点按查看打卡'}
                          </CoverView>
                        </CoverView>
                      </CoverView>
                      <CoverView className={styles.photoBubblePin} />
                      <CoverView className={styles.photoBubblePinDot} />
                    </CoverView>
                  );
                })}
              </CoverView>
            </TaroMap>
          ) : (
            <View className={styles.mapEmpty}>
              <Icon name='map' size={64} color='#B0A89A' />
              <Text className={styles.mapEmptyText}>{emptyText}</Text>
            </View>
          )
        ) : (
          <H5MapSchematic
            points={allPoints}
            items={items}
            checkinPoints={checkinPoints}
            memberMarkers={memberMarkers}
            activeId={selectedKey}
            onPick={focusPoint}
            city={trip.destination.city}
          />
        )}

        {/* L3：行中无今日点位时保留底图，空态降级为地图内轻提示 chip */}
        {stage === 'ongoing' && !hasPoints && !calibrating && (
          <View className={styles.mapHintChip}>
            <Icon name='map' size={26} color='#8B857A' />
            <Text className={styles.mapHintText}>今天没有行程点</Text>
          </View>
        )}

        {/* 顶部浮层：标题胶囊 / 校准提示条 / 天气 */}
        <View className={styles.topLayer}>
          {calibrating ? (
            <View className={styles.calibrateBar}>
              <View className={styles.calSearchRow}>
                <Input
                  className={styles.calInput}
                  value={calQuery}
                  placeholder='搜索地点校准坐标'
                  confirmType='search'
                  onInput={onCalInput}
                  onConfirm={runSearch}
                />
                <View className={styles.calSearchBtn} onClick={runSearch}>
                  <Text className={styles.calSearchBtnText}>搜索</Text>
                </View>
                <View className={styles.calibrateCancel} onClick={cancelCalibrate}>
                  <Text className={styles.calibrateCancelText}>取消</Text>
                </View>
              </View>
              <View className={styles.calQuickRow}>
                <View className={styles.calQuickChip} onClick={runNearby}>
                  <Text className={styles.calQuickText}>附近1000米</Text>
                </View>
                <View className={styles.calQuickChip} onClick={runViewport}>
                  <Text className={styles.calQuickText}>视野内找</Text>
                </View>
              </View>
              {(calSearching || calFailed || calSuggests.length > 0 || calCandidates.length > 0) && (
                <View className={styles.calPanel}>
                  {calSearching && <Text className={styles.calEmpty}>搜索中…</Text>}
                  {!calSearching && calFailed && (
                    <Text className={styles.calEmpty}>搜索暂不可用，请在地图上点选</Text>
                  )}
                  {!calSearching && !calFailed && calSuggests.length > 0 && (
                    <View className={styles.calGroup}>
                      {calSuggests.map((c, i) => (
                        <View key={`${c.id}-${i}`} className={styles.calItem} onClick={() => applyCandidate(c)}>
                          <Text className={styles.calItemTitle}>{c.title}</Text>
                          <Text className={styles.calItemSub}>
                            {[c.address, c.district, c.distanceM ? `${Math.round(c.distanceM)}米` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                  {!calSearching && !calFailed && calSuggests.length === 0 && calCandidates.length > 0 && (
                    <View className={styles.calFilterRow}>
                      {([
                        { value: 'all', label: '全部' },
                        { value: 'sight', label: '景点' },
                        { value: 'food', label: '美食' },
                        { value: 'hotel', label: '住宿' }
                      ] as { value: 'all' | 'sight' | 'food' | 'hotel'; label: string }[]).map((f) => (
                        <View
                          key={f.value}
                          className={`${styles.calFilterChip} ${calFilter === f.value ? styles.calFilterChipActive : ''}`}
                          onClick={() => setCalFilter(f.value)}
                        >
                          <Text className={calFilter === f.value ? styles.calFilterTextActive : styles.calFilterText}>
                            {f.label}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                  {!calSearching && !calFailed && calSuggests.length === 0 && calCandidates.length > 0 && (
                    <View className={styles.calGroup}>
                      {calCandidates
                        .filter((c) => calCatMatch(c, calFilter))
                        .slice(0, 10)
                        .map((c, i) => (
                          <View key={`${c.id}-${i}`} className={styles.calItem} onClick={() => applyCandidate(c)}>
                            <Text className={styles.calItemTitle}>{c.title}</Text>
                            <Text className={styles.calItemSub}>
                              {[c.address, c.district, c.category?.split(':')[0], c.distanceM !== undefined ? `${Math.round(c.distanceM)}米` : '']
                                .filter(Boolean)
                                .join(' · ')}
                            </Text>
                          </View>
                        ))}
                    </View>
                  )}
                </View>
              )}
            </View>
          ) : (
            <View className={styles.pill}>
              <Icon name={stageIcons[stage]} size={28} color='#2E4B3F' />
              <Text className={styles.pillTitle}>{stageTitles[stage]}</Text>
              <View className={styles.pillDivider} />
              <Text className={styles.pillMeta}>{pillBase}</Text>
            </View>
          )}
          {/* L7：路线状态提示独立轻胶囊——标题胶囊不再一条塞三段信息 */}
          {!calibrating && routeHint && (
            <View className={styles.routeHintPill}>
              <Icon name='route' size={22} color='#8B857A' />
              <Text className={styles.routeHintText}>{routeHint}</Text>
            </View>
          )}
          {/* 离线数据提示（R5 §6.5）：顶部浮层栈内的可辨识降级态轻胶囊（AGENTS 1.8），不压地图控件 */}
          {!calibrating && offlineInfo && (
            <View className={styles.offlinePill}>
              {/* color 与 $color-text-secondary 同值（Icon 组件属性无法引用 SCSS 变量） */}
              <Icon name='clock' size={22} color='#8B857A' />
              <Text className={styles.offlinePillText}>
                离线数据 · {offlineInfo.minutesAgo} 分钟前
              </Text>
            </View>
          )}
          {stage === 'planning' && !calibrating && (
            <View className={styles.modeBar}>
              {TRAVEL_STYLE_OPTIONS.map((o) => (
                <View
                  key={o.value}
                  className={classnames(
                    styles.modeChip,
                    effectiveStyle === o.value && styles.modeChipOn
                  )}
                  onClick={() => setStyleOverride(o.value)}
                >
                  <Icon
                    name={o.value === 'self_drive' ? 'car' : 'walk'}
                    size={22}
                    color={effectiveStyle === o.value ? '#FAF6EF' : '#2E4B3F'}
                  />
                  <Text
                    className={
                      effectiveStyle === o.value ? styles.modeChipTextOn : styles.modeChipText
                    }
                  >
                    {o.label}
                  </Text>
                </View>
              ))}
            </View>
          )}
          {stage === 'ongoing' && !calibrating && (
            <View className={styles.weatherLayer}>
              <WeatherBar
                city={{
                  name: trip.destination.city,
                  lat: trip.destination.lat,
                  lng: trip.destination.lng
                }}
              />
            </View>
          )}
        </View>

        {/* 右侧竖向工具栈 */}
        {!calibrating && (
          <View className={styles.toolStack}>
            {stage === 'finished' && (
              <View className={styles.toolBtn} onClick={goMarauders}>
                <Icon name='play' size={34} color='#2E4B3F' />
              </View>
            )}
            {stage === 'ongoing' && (
              <View
                className={styles.toolBtn}
                onClick={() => setMemberSheetOpen(true)}
                onLongPress={() =>
                  Taro.showToast({ title: '成员与位置隐私', icon: 'none' })
                }
              >
                <Icon name='users' size={34} color='#2E4B3F' />
              </View>
            )}
            {stage === 'ongoing' && (
              <View className={styles.toolBtn} onClick={reportMyLocation}>
                <Icon name='target' size={34} color='#2E4B3F' />
              </View>
            )}
            {/* R5 §6.6 行中「附近惊喜」：唯一带文字标签的工具按钮（玻璃浮层语言，触达 ≥64rpx） */}
            {stage === 'ongoing' && (
              <View
                className={styles.toolBtnLabeled}
                onClick={openNearby}
                onLongPress={() =>
                  Taro.showToast({ title: '附近惊喜 · 加入今天行程', icon: 'none' })
                }
              >
                <Icon name='gift' size={30} color='#B98E5F' />
                <Text className={styles.toolBtnLabeledText}>附近</Text>
              </View>
            )}
            {canOptimize && (
              <View className={styles.toolBtn} onClick={optimizeRoute}>
                <Icon
                  name='sparkles'
                  size={34}
                  color='#B98E5F'
                  className={optimizing ? styles.spinIcon : undefined}
                />
              </View>
            )}
            {/* T16：生成足迹长图（各阶段可用；长按给文字提示） */}
            <View
              className={styles.toolBtn}
              onClick={openFootprintPoster}
              onLongPress={() =>
                Taro.showToast({ title: '生成足迹长图', icon: 'none' })
              }
            >
              <Icon name='image' size={34} color='#2E4B3F' />
            </View>
            {/* L9：工具栈统一纯图标等重；长按给文字提示 */}
            <View
              className={styles.toolBtn}
              onClick={showAllPoints}
              onLongPress={() =>
                Taro.showToast({ title: '回到全部点位视野', icon: 'none' })
              }
            >
              <Icon name='compass' size={34} color='#2E4B3F' />
            </View>
          </View>
        )}

        {/* 点位详情卡（marker / 气泡点击；L1 瘦身：导航改右下圆钮，卡上移避开 logo 行） */}
        {selected && !calibrating && (
          <View className={styles.detailCard}>
            <View className={styles.detailMain}>
              <Text className={styles.detailName}>{selected.name}</Text>
              <Text className={styles.detailSub}>{selected.sub}</Text>
              {selected.seg ? (
                <Text className={styles.detailSeg}>距上一点 · {selected.seg}</Text>
              ) : null}
            </View>
            <View
              className={styles.navBtn}
              onClick={() => openMapTo(selected.lat, selected.lng, selected.name)}
            >
              <Icon name='navigation' size={28} color='#FFFFFF' />
            </View>
            <View className={styles.detailClose} onClick={() => setSelectedKey('')}>
              <Icon name='close' size={26} color='#8B857A' />
            </View>
          </View>
        )}
      </View>

      {/* 底部区域（校准态隐藏，避免遮挡选点） */}
      {!calibrating && stage === 'planning' && (
        <View className={styles.drawer}>
          <View className={styles.grabber} />
          <View className={styles.drawerHead}>
            <View className={styles.drawerHeadMain}>
              <Text className={styles.drawerTitle}>{trip.destination.city} · 行程点位</Text>
              <Text className={styles.drawerMeta}>{items.length} 个点 · 按天顺序</Text>
            </View>
            {canOptimize && (
              <View
                className={classnames(styles.optimizeBtn, optimizing && styles.optimizeBtnBusy)}
                onClick={optimizeRoute}
              >
                <Icon
                  name='sparkles'
                  size={24}
                  color='#B98E5F'
                  className={optimizing ? styles.spinIcon : undefined}
                />
                <Text className={styles.optimizeBtnText}>
                  {optimizing ? '优化中' : '顺路优化'}
                </Text>
              </View>
            )}
          </View>
          <View className={styles.drawerList}>
            {items.length === 0 && (
              <Text className={styles.drawerEmpty}>行程项还没有坐标，先生成攻略吧</Text>
            )}
            {/* L4：分天小节头，与地图上跨天断线互相印证 */}
            {(() => {
              const dayCounts = new Map<number, number>();
              items.forEach((i) =>
                dayCounts.set(i.dayIndex, (dayCounts.get(i.dayIndex) || 0) + 1)
              );
              let lastDay: number | null = null;
              const nodes: React.ReactNode[] = [];
              items.forEach((it, idx) => {
                if (it.dayIndex !== lastDay) {
                  lastDay = it.dayIndex;
                  nodes.push(
                    <View key={`day-${it.dayIndex}`} className={styles.dayHead}>
                      <Text className={styles.dayHeadText}>
                        第 {it.dayIndex} 天 · {dayCounts.get(it.dayIndex)} 个点
                      </Text>
                      <View className={styles.dayHeadLine} />
                    </View>
                  );
                }
                const pair = pairByTo[it._id];
                const si = pair ? segModes[pair.key] : undefined;
                const routeInfo = pair ? routes[pair.key] : undefined;
                nodes.push(
                  <View
                    key={it._id}
                    className={classnames(
                      styles.listRow,
                      selectedKey === it._id && styles.listRowActive
                    )}
                    onClick={() => focusPoint(it.lat!, it.lng!, it._id)}
                  >
                    <View className={styles.listIndex}>
                      <Text className={styles.listIndexText}>{idx + 1}</Text>
                    </View>
                    <View className={styles.listBody}>
                      <Text className={styles.listName}>{it.poiName}</Text>
                      <Text className={styles.listMeta}>
                        第 {it.dayIndex} 天 · {it.estMinutes} 分钟
                        {si?.mode === 'transit' && routeInfo?.transit?.lines?.length
                          ? ` · ${routeInfo.transit.lines.slice(0, 2).join('/')}`
                          : ''}
                        {si?.noTransit ? ' · 暂无公交方案，按驾车估算' : ''}
                      </Text>
                    </View>
                    {si && si.duration > 0 && (
                      <View className={styles.segChips}>
                        <View className={styles.chip}>
                          <Icon name={modeIcon(si.mode)} size={22} color='#6B5B45' />
                          <Text className={styles.chipText}>
                            {`${SEGMENT_MODE_LABEL[si.mode]}${si.estimated ? '约' : ''} ${si.duration} 分`}
                          </Text>
                        </View>
                      </View>
                    )}
                    <View
                      className={styles.rowNav}
                      onClick={(e) => {
                        e.stopPropagation();
                        openMapTo(it.lat!, it.lng!, it.poiName);
                      }}
                    >
                      <Icon name='navigation' size={24} color='#FFFFFF' />
                    </View>
                  </View>
                );
              });
              return nodes;
            })()}
          </View>
        </View>
      )}

      {!calibrating && stage === 'ongoing' && (
        <View className={styles.ongoingBar}>
          <View className={styles.ongoingInfo}>
            <Text className={styles.ongoingTitle}>今日同行</Text>
            <Text className={styles.ongoingMeta}>
              {items.length} 个行程点 · {checkinPoints.length} 处已打卡 ·{' '}
              {memberMarkers.length} 位搭子已上报
            </Text>
          </View>
          <View className={styles.reportBtn} onClick={reportMyLocation}>
            <Icon name='target' size={28} color='#FFFFFF' />
            <Text className={styles.reportBtnText}>我到了这里</Text>
          </View>
        </View>
      )}

      {!calibrating && stage === 'finished' && (
        <View className={styles.statsBar}>
          <View className={styles.statsCell}>
            <Text className={styles.statsNum}>{stats?.checkinCount ?? '—'}</Text>
            <View className={styles.statsLabel}>
              <Icon name='camera' size={22} color='#8B857A' />
              <Text className={styles.statsLabelText}>打卡</Text>
            </View>
          </View>
          <View className={styles.statsCell}>
            <Text className={styles.statsNum}>{stats?.photoCount ?? '—'}</Text>
            <View className={styles.statsLabel}>
              <Icon name='image' size={22} color='#8B857A' />
              <Text className={styles.statsLabelText}>照片</Text>
            </View>
          </View>
          <View className={styles.statsCell}>
            <Text className={styles.statsNum}>{stats?.mileageKm ?? '—'}</Text>
            <View className={styles.statsLabel}>
              <Icon name='mileage' size={22} color='#8B857A' />
              <Text className={styles.statsLabelText}>里程 km</Text>
            </View>
          </View>
        </View>
      )}

      {/* 成员抽屉（行中）：成员位置状态 + 位置隐私入口（R5 §5.7） */}
      {!calibrating && stage === 'ongoing' && memberSheetOpen && (
        <View className={styles.memberMask} onClick={() => setMemberSheetOpen(false)}>
          <View className={styles.memberSheet} onClick={(e) => e.stopPropagation()}>
            <View className={styles.memberHead}>
              <View className={styles.memberTitleRow}>
                <Icon name='users' size={32} color='#2E4B3F' />
                <Text className={styles.memberTitle}>今日同行</Text>
              </View>
              <View
                className={styles.memberClose}
                onClick={() => setMemberSheetOpen(false)}
              >
                <Icon name='close' size={28} color='#8B857A' />
              </View>
            </View>
            <View className={styles.memberList}>
              {memberRows.map((r) => (
                <View key={r.openid} className={styles.memberRow}>
                  {r.avatarUrl ? (
                    <Image
                      className={styles.memberAvatar}
                      src={r.avatarUrl}
                      mode='aspectFill'
                    />
                  ) : (
                    <View className={styles.memberAvatarFallback}>
                      <Text className={styles.memberAvatarText}>
                        {r.nickname.slice(0, 1)}
                      </Text>
                    </View>
                  )}
                  <View className={styles.memberBody}>
                    <Text className={styles.memberName}>{r.nickname}</Text>
                    <Text className={styles.memberStatus}>{r.statusText}</Text>
                  </View>
                  {r.isCreator && <Text className={styles.memberTag}>发起人</Text>}
                </View>
              ))}
            </View>
            <View
              className={styles.privacyRow}
              onClick={() => {
                setMemberSheetOpen(false);
                setPrivacySheetOpen(true);
              }}
            >
              <Icon name='shield' size={30} color='#2E4B3F' />
              <View className={styles.privacyBody}>
                <Text className={styles.privacyName}>位置隐私</Text>
                <Text className={styles.privacyDesc}>{myPrivacyLabel}</Text>
              </View>
              <Icon name='more' size={26} color='#8B857A' />
            </View>
            <Text className={styles.memberFoot}>
              位置仅用于行中共享，可随时切换为区县模糊或隐身
            </Text>
          </View>
        </View>
      )}

      {/* 位置隐私三态抽屉（页面级受控；关闭时刷新行程以同步隐私态） */}
      <PrivacyModeSheet
        visible={privacySheetOpen}
        tripId={tripId}
        current={myPrivacy}
        onClose={() => {
          setPrivacySheetOpen(false);
          reloadTrip();
        }}
      />

      {/* 附近惊喜抽屉（R5 §6.6，行中）：加入成功后走既有 reloadTrip 刷新行程 */}
      {nearbyOpen && nearbyCtx && trip && (
        <NearbySheet
          visible
          tripId={tripId}
          dayIndex={nearbyCtx.dayIndex}
          tripStartDate={trip.startDate}
          origin={nearbyCtx.origin ?? undefined}
          existingPoiNames={existingPoiNames}
          onAdded={reloadTrip}
          onClose={() => setNearbyOpen(false)}
        />
      )}

      {/* T16 足迹长图：浮层预览 + 保存（canvas 之后才是正常文档流操作区，AGENTS 1.9） */}
      {posterOpen && (
        <View className={styles.posterMask}>
          <View className={styles.posterPanel}>
            <View className={styles.posterHead}>
              <View className={styles.posterTitleRow}>
                <Icon name='image' size={30} color='#2E4B3F' />
                <Text className={styles.posterTitle}>足迹长图</Text>
              </View>
              <View className={styles.posterClose} onClick={() => setPosterOpen(false)}>
                <Icon name='close' size={28} color='#8B857A' />
              </View>
            </View>
            <ScrollView scrollY className={styles.posterScroll}>
              {posterImage ? (
                <Image
                  src={posterImage}
                  mode={isWeapp ? 'widthFix' : 'aspectFit'}
                  className={styles.posterImage}
                  style={
                    isWeapp
                      ? undefined
                      : { width: '260px', height: `${Math.max(320, Math.round((260 * posterSize.H) / posterSize.W))}px` }
                  }
                />
              ) : (
                <View className={styles.posterLoading}>
                  <Text className={styles.posterLoadingText}>长图生成中…</Text>
                </View>
              )}
            </ScrollView>
            {/* 离屏 canvas：仅用于 weapp 绘制与导出，不参与布局（活 canvas 会压住 actions，AGENTS 1.9） */}
            {isWeapp && (
              <Canvas
                type='2d'
                id={POSTER_CANVAS_ID}
                className={styles.posterCanvasHidden}
                style={{ width: `${posterSize.W}px`, height: `${posterSize.H}px` }}
              />
            )}
            <View className={styles.posterActions}>
              <Button
                type='primary'
                size='md'
                block
                loading={posterStage === 'save'}
                onClick={onSaveFootprintPoster}
              >
                {isWeapp ? '保存到相册' : '导出长图 PNG'}
              </Button>
            </View>
          </View>
        </View>
      )}

      {/* 校准确认卡 */}
      {calibrating && pendingPick && (
        <View className={styles.pickCard}>
          <View className={styles.pickInfo}>
            <Text className={styles.pickName}>{pendingPick.name}</Text>
            <Text className={styles.pickCoord}>
              {pendingPick.lat.toFixed(5)}, {pendingPick.lng.toFixed(5)}
            </Text>
          </View>
          <View className={styles.pickActions}>
            <View className={styles.pickGhost} onClick={() => setPendingPick(null)}>
              <Text className={styles.pickGhostText}>重新选择</Text>
            </View>
            <View className={styles.pickPrimary} onClick={confirmPick}>
              <Text className={styles.pickPrimaryText}>设为该点坐标</Text>
            </View>
          </View>
        </View>
      )}

      {/* 长图绘制 / 保存过程提示（渲染在最后，保证盖过 poster 浮层） */}
      <LoadingMask
        visible={posterStage === 'draw'}
        title='足迹长图生成中'
        stages={['正在整理逐日行程…', '正在铺开羊皮纸…', '正在写下每个点位…']}
      />
    </View>
  );
};

/** H5 无 map 组件：羊皮纸示意图 + SVG data-URI 同日连线 + 点位联动 */
const H5MapSchematic: React.FC<{
  points: { lat: number; lng: number }[];
  items: ItineraryItem[];
  checkinPoints: Checkin[];
  memberMarkers?: { key: string; lat: number; lng: number; title: string }[];
  activeId: string;
  onPick: (lat: number, lng: number, id: string) => void;
  city: string;
}> = ({ points, items, checkinPoints, memberMarkers = [], activeId, onPick, city }) => {
  if (points.length === 0) {
    return (
      <View className={styles.schematic}>
        <View className={styles.schematicEmpty}>
          <Icon name='map' size={64} color='#B0A89A' />
          <Text className={styles.schematicText}>{city} · 暂无点位</Text>
        </View>
      </View>
    );
  }
  const { projected } = projectPoints(points, 0.14);
  const byKey = new Map<string, { x: number; y: number }>();
  projected.forEach((p) => byKey.set(`${p.lat},${p.lng}`, { x: p.x, y: p.y }));
  const posOf = (lat: number, lng: number) => byKey.get(`${lat},${lng}`) || { x: 0.5, y: 0.5 };

  // 按天/按自然日分组，仅在同一天相邻点之间画线（不跨天连线，AGENTS 1.6）
  const dayPaths: string[] = [];
  if (checkinPoints.length > 0) {
    const byDate = new Map<string, { x: number; y: number }[]>();
    checkinPoints
      .slice()
      .sort((a, b) => a.checkedAt.localeCompare(b.checkedAt))
      .forEach((c) => {
        const dKey = dayjs(c.checkedAt).format('YYYY-MM-DD');
        if (!byDate.has(dKey)) byDate.set(dKey, []);
        byDate.get(dKey)!.push(posOf(c.lat, c.lng));
      });
    byDate.forEach((pts) => {
      if (pts.length >= 2) {
        dayPaths.push(pts.map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`).join(' '));
      }
    });
  } else {
    const byDay = new Map<number, { x: number; y: number }[]>();
    items.forEach((it) => {
      const d = it.dayIndex || 1;
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d)!.push(posOf(it.lat!, it.lng!));
    });
    byDay.forEach((pts) => {
      if (pts.length >= 2) {
        dayPaths.push(pts.map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`).join(' '));
      }
    });
  }

  const lineSvg =
    dayPaths.length > 0
      ? `data:image/svg+xml;utf8,${encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" preserveAspectRatio="none">${dayPaths
            .map(
              (pts) =>
                `<polyline points="${pts}" fill="none" stroke="#2E4B3F" stroke-opacity="0.55" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
            )
            .join('')}</svg>`
        )}`
      : '';

  return (
    <View className={styles.schematic}>
      {lineSvg && <Image className={styles.schematicSvg} src={lineSvg} mode='scaleToFill' />}
      {items.map((it) => {
        const p = posOf(it.lat!, it.lng!);
        return (
          <View
            key={it._id}
            className={classnames(
              styles.schematicDot,
              activeId === it._id && styles.schematicDotActive
            )}
            style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
            onClick={() => onPick(it.lat!, it.lng!, it._id)}
          >
            <Text className={styles.schematicDotText}>{it.poiName}</Text>
          </View>
        );
      })}
      {checkinPoints.map((c) => {
        const p = posOf(c.lat, c.lng);
        return (
          <View
            key={c._id}
            className={classnames(
              styles.schematicDot,
              styles.schematicDotPhoto,
              activeId === c._id && styles.schematicDotActive
            )}
            style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
            onClick={() => onPick(c.lat, c.lng, c._id)}
          >
            <Icon name='camera' size={24} color='#FFFFFF' />
          </View>
        );
      })}
      {memberMarkers.map((m) => {
        const p = posOf(m.lat, m.lng);
        return (
          <View
            key={m.key}
            className={styles.schematicMember}
            style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
            onClick={() => onPick(m.lat, m.lng, m.key)}
          >
            <Icon name='users' size={22} color='#FFFFFF' />
            <Text className={styles.schematicMemberText}>{m.title}</Text>
          </View>
        );
      })}
    </View>
  );
};

export default TripMapPage;
