import React, { useEffect, useState } from 'react';
import { View, Text, Input } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import Button from '@/components/Button';
import Icon, { type IconName } from '@/components/Icon';
import LoadingMask from '@/components/LoadingMask';
import CheckReport from '@/components/CheckReport';
import { tripApi } from '@/services/api';
import { aiGuideRefine } from '@/services/cloudai';
import { fetchGuideHistory, saveGuideHistory, type GuideHistoryItem } from '@/services/guideHistory';
import { useTripStore } from '@/stores/trip';
import { useUserStore } from '@/stores/user';
import { POI_TYPE_OPTIONS } from '@/utils/constants';
import { minutesToText, timeSlotText } from '@/utils/format';
import { verifyGuideCoords } from '@/utils/poisearch';
import { runTripCheck, sightFixCap, type TripCheckItem } from '@/utils/tripCheck';
import type {
  Trip,
  GuideData,
  GuideDay,
  TravelStyle,
  TripCheckReport,
  TripCheckIssue,
  PoiType
} from '@/types';
import { nearestNeighborOrderByMatrix } from '@/utils/geoCheck';
import styles from './view.module.scss';

type SlotKey = 'morning' | 'afternoon' | 'evening';
const SLOT_ORDER: SlotKey[] = ['morning', 'afternoon', 'evening'];
const MINUTE_OPTIONS = [30, 60, 90, 120, 180];
/** 地图点选校准仅在微信小程序可用（依赖页面事件通道） */
const CAN_PICK_ON_MAP = process.env.TARO_ENV === 'weapp';

interface EditItem {
  /** B1-6：页面生命周期内稳定 uid——列表 key 与 editingKey 的定位依据
   *  （下标 key 在移动/删除后会让展开中的编辑表单绑到别的点位） */
  uid: string;
  poiName: string;
  type: string;
  estMinutes: number;
  costEstimate?: string;
  note?: string;
  poiQuery?: string;
  /** 地图 POI id（校准回写，S7） */
  poiId?: string;
  /** S8 接地字段（候选池透传，写入时随 ItineraryItem 落库） */
  category?: string;
  adcode?: string;
  grounded?: boolean;
  lat?: number;
  lng?: number;
  /** 投票写入项标记（fromVoteId 非空）：服务端 writeItineraries 保留此类记录且不删除，
   *  已写入态全量覆盖写回时必须剔除，否则会产生重复行程项（R5 收尾 Task 6） */
  fromVoteId?: string;
}

interface EditDay {
  dayIndex: number;
  slots: { timeSlot: SlotKey; items: EditItem[] }[];
  weatherNote?: string;
  /** 当日地理分区（S5 区县接地） */
  area?: { adcode: string; name: string };
  /** 当日移动摘要（可达性校验产出） */
  travelSummary?: { totalMinutes: number; modes: string[]; estimated: boolean };
  /** 当日地理违规明细 */
  geoViolations?: string[];
}

/** 日期区块校验字段（恢复历史 / refine 共用） */

const dayGeoFields = (day: GuideDay) => ({
  area: day.area,
  travelSummary: day.travelSummary,
  geoViolations: day.geoViolations
});

/** B1-6：EditItem 稳定 uid 生成器（页面模块级自增 + 时间戳前缀，生命周期内唯一） */
let editUidSeq = 0;
const nextEditUid = () => `e${Date.now().toString(36)}-${(editUidSeq += 1).toString(36)}`;

/** GuideData → 可编辑视图状态（初始化/恢复历史/refine 共用，B0-1 合一后的单一映射来源） */
const guideToEditDays = (guide: GuideData): EditDay[] =>
  guide.days.map((day) => ({
    dayIndex: day.dayIndex,
    weatherNote: day.weatherNote,
    ...dayGeoFields(day),
    slots: day.slots.map((s) => ({
      timeSlot: s.timeSlot as SlotKey,
      items: s.items.map((it) => ({
        uid: nextEditUid(),
        poiName: it.poiName,
        type: it.type,
        estMinutes: it.estMinutes,
        costEstimate: it.costEstimate,
        note: it.note,
        poiQuery: it.poiQuery,
        poiId: it.poiId,
        category: it.category,
        adcode: it.adcode,
        grounded: it.grounded,
        lat: it.lat,
        lng: it.lng
      }))
    }))
  }));

/** 单日顺路排序核心（S9 口径：按出行方式的矩阵时长最近邻，起点承接上一时段末定位点）；
 *  无坐标项保持原序追加时段尾部。草稿「按顺路排序」与已写入态通勤修复共用 */
const sortDayByRoute = async (
  d: EditDay,
  style: TravelStyle
): Promise<{ day: EditDay; unpositioned: number }> => {
  let unpositioned = 0;
  let prev: { lat: number; lng: number } | null = null;
  const slots: EditDay['slots'] = [];
  for (const s of d.slots) {
    const positioned = s.items.filter(
      (it) => typeof it.lat === 'number' && typeof it.lng === 'number'
    );
    unpositioned += s.items.length - positioned.length;
    if (positioned.length > 1) {
      const order = await nearestNeighborOrderByMatrix(
        style,
        positioned.map((it) => ({ lat: it.lat!, lng: it.lng! })),
        prev || undefined
      );
      const ordered = order.map((k) => positioned[k]);
      const rest = s.items.filter(
        (it) => !(typeof it.lat === 'number' && typeof it.lng === 'number')
      );
      const last = ordered[ordered.length - 1];
      if (last) prev = { lat: last.lat!, lng: last.lng! };
      slots.push({ ...s, items: [...ordered, ...rest] });
    } else {
      if (positioned.length === 1) prev = { lat: positioned[0].lat!, lng: positioned[0].lng! };
      slots.push(s);
    }
  }
  return { day: { ...d, slots }, unpositioned };
};

/** 强度修复：目标日景点按展示顺序保留前 cap 个，其余删去（保留项业务字段原样带回） */
const trimDaySights = (list: EditDay[], dayIndex: number, cap: number): EditDay[] | null => {
  let seen = 0;
  let removed = 0;
  const next = list.map((d) => {
    if (d.dayIndex !== dayIndex) return d;
    return {
      ...d,
      slots: d.slots.map((s) => ({
        ...s,
        items: s.items.filter((it) => {
          if (it.type !== 'sight') return true;
          seen += 1;
          const keep = seen <= cap;
          if (!keep) removed += 1;
          return keep;
        })
      }))
    };
  });
  return removed > 0 ? next : null;
};

/** 预约修复：为目标日首个同名点位补「预约」备注（体检预约规则以备注含「预约」为豁免口径） */
const markBookingNote = (
  list: EditDay[],
  dayIndex: number,
  poiName: string
): EditDay[] | null => {
  let hit = false;
  const next = list.map((d) => {
    if (d.dayIndex !== dayIndex) return d;
    return {
      ...d,
      slots: d.slots.map((s) => ({
        ...s,
        items: s.items.map((it) => {
          if (hit || it.poiName !== poiName) return it;
          hit = true;
          return { ...it, note: `${it.note ? `${it.note}；` : ''}建议提前预约` };
        })
      }))
    };
  });
  return hit ? next : null;
};

const GuideViewPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';
  const mode = router.params.mode || 'draft';
  const destParam = decodeURIComponent(router.params.destination || '');
  const { guideDraft, setGuideDraft } = useTripStore();
  const travelProfile = useUserStore((s) => s.user?.travelProfile);

  const [trip, setTrip] = useState<Trip | null>(null);
  const [days, setDays] = useState<EditDay[]>([]);
  const [saving, setSaving] = useState(false);
  const [refining, setRefining] = useState(false);
  const [addingSlot, setAddingSlot] = useState<string | null>(null);
  const [newPoiName, setNewPoiName] = useState('');
  const [newPoiType, setNewPoiType] = useState('sight');
  const [newMinutes, setNewMinutes] = useState(90);
  const [histOpen, setHistOpen] = useState(false);
  const [histItems, setHistItems] = useState<GuideHistoryItem[]>([]);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState('sight');
  const [editCost, setEditCost] = useState('');
  const [editNote, setEditNote] = useState('');
  /** 出发前体检（R5 §6.4）：端侧纯计算，抽屉展示；草稿态与已写入态均可 */
  const [checkOpen, setCheckOpen] = useState(false);
  const [checkReport, setCheckReport] = useState<TripCheckReport | null>(null);
  /** 已写入态一键修复写回中（R5 收尾 Task 6）：LoadingMask 占位 + 防重复触发 */
  const [fixing, setFixing] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const t = await tripApi.getTrip(tripId);
        setTrip(t);
        if (mode === 'draft' && guideDraft) {
          // F7 合一：草稿初始化复用 guideToEditDays（与 refine/恢复路径同一映射单一来源）
          setDays(guideToEditDays(guideDraft));
        } else {
          // 已写入行程的只读/可微调视图
          const grouped = new Map<number, Map<string, EditItem[]>>();
          (t.itineraries || []).forEach((it) => {
            if (!grouped.has(it.dayIndex)) grouped.set(it.dayIndex, new Map());
            const slotMap = grouped.get(it.dayIndex)!;
            if (!slotMap.has(it.timeSlot)) slotMap.set(it.timeSlot, []);
            slotMap.get(it.timeSlot)!.push({
              uid: nextEditUid(),
              poiName: it.poiName,
              type: it.poiType,
              estMinutes: it.estMinutes,
              note: it.note,
              costEstimate: it.costEstimate,
              poiId: it.poiId,
              lat: it.lat,
              lng: it.lng,
              category: it.category,
              adcode: it.adcode,
              grounded: it.grounded,
              fromVoteId: it.fromVoteId
            });
          });
          const d: EditDay[] = [...grouped.keys()]
            .sort((a, b) => a - b)
            .map((dayIndex) => ({
              dayIndex,
              slots: SLOT_ORDER.map((slot) => ({
                timeSlot: slot,
                items: grouped.get(dayIndex)!.get(slot) || []
              }))
            }));
          setDays(d);
        }
      } catch (e: any) {
        Taro.showToast({ title: e?.message || '加载失败', icon: 'none' });
        setTimeout(() => Taro.navigateBack(), 800);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  const readOnly = trip ? trip.status === 'ongoing' || trip.status === 'finished' : false;
  const isDraft = mode === 'draft';

  const removeItem = (di: number, slot: SlotKey, uid: string) => {
    if (readOnly) return;
    setDays((prev) =>
      prev.map((d) =>
        d.dayIndex === di
          ? {
              ...d,
              slots: d.slots.map((s) =>
                s.timeSlot === slot
                  ? { ...s, items: s.items.filter((it) => it.uid !== uid) }
                  : s
              )
            }
          : d
      )
    );
  };

  const setItemMinutes = (di: number, slot: SlotKey, uid: string, minutes: number) => {
    if (readOnly) return;
    setDays((prev) =>
      prev.map((d) =>
        d.dayIndex === di
          ? {
              ...d,
              slots: d.slots.map((s) =>
                s.timeSlot === slot
                  ? {
                      ...s,
                      items: s.items.map((it) =>
                        it.uid === uid ? { ...it, estMinutes: minutes } : it
                      )
                    }
                  : s
              )
            }
          : d
      )
    );
  };

  const moveItem = (di: number, slot: SlotKey, uid: string, dir: -1 | 1) => {
    if (readOnly) return;
    setDays((prev) =>
      prev.map((d) =>
        d.dayIndex === di
          ? {
              ...d,
              slots: d.slots.map((s) => {
                if (s.timeSlot !== slot) return s;
                const idx = s.items.findIndex((it) => it.uid === uid);
                if (idx < 0) return s;
                const next = [...s.items];
                const j = idx + dir;
                if (j < 0 || j >= next.length) return s;
                [next[idx], next[j]] = [next[j], next[idx]];
                return { ...s, items: next };
              })
            }
          : d
      )
    );
  };

  /** 点位行内编辑：名称/类型/预算/贴士（B1-6：editingKey 用 uid，移动后不重绑） */
  const startEdit = (di: number, slot: SlotKey, it: EditItem) => {
    if (readOnly) return;
    setEditingKey(`${di}-${slot}-${it.uid}`);
    setEditName(it.poiName);
    setEditType(it.type);
    setEditCost(it.costEstimate || '');
    setEditNote(it.note || '');
  };

  const saveEdit = (di: number, slot: SlotKey, uid: string) => {
    if (readOnly) return;
    const name = editName.trim();
    if (!name) return;
    const renamed = days
      .find((d) => d.dayIndex === di)
      ?.slots.find((s) => s.timeSlot === slot)
      ?.items.find((it) => it.uid === uid)?.poiName !== name;
    const city = destParam || trip?.destination.city || '';
    setDays((prev) =>
      prev.map((d) =>
        d.dayIndex === di
          ? {
              ...d,
              slots: d.slots.map((s) =>
                s.timeSlot === slot
                  ? {
                      ...s,
                      items: s.items.map((it) =>
                        it.uid === uid
                          ? {
                              ...it,
                              poiName: name,
                              // 改名后 poiQuery 同步、坐标置空（写入时统一重算）
                              poiQuery: renamed && city ? `${name} ${city}` : it.poiQuery,
                              lat: renamed ? undefined : it.lat,
                              lng: renamed ? undefined : it.lng,
                              type: editType,
                              costEstimate: editCost.trim(),
                              note: editNote.trim()
                            }
                          : it
                      )
                    }
                  : s
              )
            }
          : d
      )
    );
    setEditingKey(null);
    if (renamed) Taro.showToast({ title: '已改名，写入时将重算坐标', icon: 'none' });
  };

  /** 地图点选校准：跳地图页选点，回传坐标后按天/时段/uid 精确回填
   *  （B1-6：uid 定位——顺带修复按下标捕获的异步回调在移动/删除后错绑的隐患） */
  const pickOnMap = (di: number, slot: SlotKey, it: EditItem) => {
    if (!CAN_PICK_ON_MAP) return;
    const uid = it.uid;
    const url = `/subpackages/review/pages/map/index?tripId=${tripId}&stage=planning&calibrate=1&itemName=${encodeURIComponent(it.poiName)}`;
    Taro.navigateTo({
      url,
      events: {
        onPickPoint: (p: { lat: number; lng: number; poiId?: string; title?: string }) => {
          setDays((prev) =>
            prev.map((d) =>
              d.dayIndex === di
                ? {
                    ...d,
                    slots: d.slots.map((s) =>
                      s.timeSlot === slot
                        ? {
                            ...s,
                            items: s.items.map((row) =>
                              row.uid === uid
                                ? {
                                    ...row,
                                    lat: p.lat,
                                    lng: p.lng,
                                    poiId: p.poiId || row.poiId,
                                    // 校准候选的规范名称回写 poiQuery（写入时以 poiQuery 检索）
                                    poiQuery: p.title || row.poiQuery
                                  }
                                : row
                            )
                          }
                        : s
                    )
                  }
                : d
            )
          );
          Taro.showToast({
            title: p.title ? '已校准坐标与名称' : '已校准坐标',
            icon: 'success'
          });
        }
      },
      fail: () => Taro.showToast({ title: '打开地图失败', icon: 'none' })
    });
  };

  /** 追问再生成：保留未涉及部分，按指令调整（失败保留当前草稿）
   *  返回 refine 结果供「体检一键修复后复检」复用（T20） */
  const refine = async (directive: string, label?: string): Promise<GuideData | null> => {
    if (!guideDraft || refining || readOnly) return null;
    setRefining(true);
    try {
      // 端侧 AI：保留未涉及部分，按指令调整
      const next = await aiGuideRefine({
        previousGuide: guideDraft,
        directive,
        destination: destParam || trip?.destination.city
      });
      // B0-1：refine 结果统一走 guideToEditDays——此前的第三处内联映射丢
      // poiId/category/adcode/grounded 四字段，而 onWrite 从 days 状态重建 guide，
      // 会导致 refine→写入后落地字段全空、grounded 恒 true（与草稿初始化/恢复共用同一映射）
      const d: EditDay[] = guideToEditDays(next);
      // B0-2：toast 带上调整摘要（diff 判定与 aiGuideRefine 内部 changedIdx 同口径）
      const changedDays = next.days.filter((dd) => {
        const old = guideDraft.days.find((x) => x.dayIndex === dd.dayIndex);
        return !old || JSON.stringify(old.slots) !== JSON.stringify(dd.slots);
      }).length;
      setDays(d);
      setGuideDraft(next);
      // 历史版本落库（fire-and-forget，静默失败）
      saveGuideHistory(tripId, next, 'refine', directive);
      Taro.showToast({
        title:
          changedDays > 0
            ? `已按「${label || '指令'}」调整 ${changedDays} 天`
            : '本次调整无实质改动',
        icon: 'none'
      });
      return next;
    } catch (e: any) {
      console.error(
        '[aiGuideRefine] failed:',
        e?.message || JSON.stringify(e)?.slice(0, 200) || String(e)
      );
      Taro.showToast({ title: e?.message || '调整失败，请重试', icon: 'none' });
      return null;
    } finally {
      setRefining(false);
    }
  };

  // ---------- 出发前体检（R5 §6.4，端侧纯计算，不产生 ai_usage） ----------

  /** 当前视图数据 → 体检输入（草稿取编辑态，已写入态取行程项视图；修复复检传入修复后的天数组） */
  const daysToCheckItems = (list: EditDay[] = days): TripCheckItem[] =>
    list.flatMap((d) =>
      d.slots.flatMap((s) =>
        s.items.map((it, i) => ({
          dayIndex: d.dayIndex,
          timeSlot: s.timeSlot,
          seq: i,
          poiName: it.poiName,
          poiType: it.type,
          lat: it.lat,
          lng: it.lng,
          estMinutes: it.estMinutes,
          costEstimate: it.costEstimate,
          note: it.note
        }))
      )
    );

  /** GuideData → 体检输入（体检一键修复后复检用） */
  const guideToCheckItems = (guide: GuideData): TripCheckItem[] =>
    guide.days.flatMap((d) =>
      d.slots.flatMap((s) =>
        s.items.map((it, i) => ({
          dayIndex: d.dayIndex,
          timeSlot: s.timeSlot,
          seq: i,
          poiName: it.poiName,
          poiType: it.type,
          lat: it.lat,
          lng: it.lng,
          estMinutes: it.estMinutes,
          costEstimate: it.costEstimate,
          note: it.note
        }))
      )
    );

  const handleCheck = () => {
    if (!trip || days.length === 0) return;
    const report = runTripCheck({
      trip: { startDate: trip.startDate, endDate: trip.endDate, travelStyle: trip.travelStyle },
      itineraries: daysToCheckItems(),
      travelProfile: travelProfile || undefined
    });
    setCheckReport(report);
    setCheckOpen(true);
  };

  /** 一键修复回退通道：指令复制到剪贴板由用户带回草稿页调整 */
  const copyFixDirective = async (directive: string, reason?: string) => {
    try {
      await Taro.setClipboardData({ data: directive });
      Taro.showToast({
        title: reason ? `${reason}，指令已复制` : '指令已复制，可在草稿页粘贴调整',
        icon: 'none'
      });
    } catch (e) {
      console.error('[CheckFix] copy directive failed:', e);
      Taro.showToast({ title: '复制失败，请手动记录指令', icon: 'none' });
    }
  };

  /** 已写入态一键修复（R5 收尾 Task 6）：端侧应用规则引擎修复动作到当前行程项集合 →
   *  trips.writeItineraries 全量覆盖写回（沿用 batchId 补偿，失败由云函数回滚、行程原状）→
   *  成功后重跑体检刷新报告（分数上升）并提示修复完成 */
  const applyWrittenFix = async (issue: TripCheckIssue, directive: string) => {
    if (!trip || fixing) return;
    if (readOnly) {
      await copyFixDirective(directive, '行程已开始不可修改');
      return;
    }
    // 投票写入项（fromVoteId 非空）由服务端保留且从不删除，全量覆盖写回会产生重复行程项；
    // 此类行程保持既有复制指令通道（trips.writeItineraries 仅清理 AI 写入项）
    const voteMixed = days.some((d) => d.slots.some((s) => s.items.some((it) => it.fromVoteId)));
    if (voteMixed || !issue.dayIndex) {
      await copyFixDirective(
        directive,
        voteMixed ? '行程含投票点位，暂不支持自动修复' : undefined
      );
      return;
    }
    const dayIndex = issue.dayIndex;
    const isFamily =
      travelProfile?.companion === 'family_kids' || travelProfile?.companion === 'family_elder';
    setFixing(true);
    try {
      let fixed: EditDay[] | null = null;
      if (issue.dimension === 'strength') {
        // 强度修复：目标日景点保留 sightFixCap 上限个（非亲子 4 / 亲子老人 3，与规则 warn 线同口径）
        const trimmed = trimDaySights(days, dayIndex, sightFixCap(isFamily));
        if (!trimmed) {
          Taro.showToast({ title: '当日景点已在上限内，无需删减', icon: 'none' });
          return;
        }
        fixed = trimmed;
      } else if (issue.dimension === 'booking') {
        // 预约修复：为目标点位补「预约」备注，复检时预约提醒消除
        const marked = markBookingNote(days, dayIndex, issue.poiName || '');
        if (!marked) {
          await copyFixDirective(directive);
          return;
        }
        fixed = marked;
      } else if (issue.dimension === 'commute') {
        // 通勤修复：目标日按顺路重排（与「按顺路排序」同一最近邻口径，按当前出行方式取矩阵时长）
        const style: TravelStyle = trip.travelStyle === 'self_drive' ? 'self_drive' : 'car_free';
        const target = days.find((d) => d.dayIndex === dayIndex);
        if (!target) return;
        const { day } = await sortDayByRoute(target, style);
        const merged = days.map((d) => (d.dayIndex === dayIndex ? day : d));
        if (JSON.stringify(merged) === JSON.stringify(days)) {
          Taro.showToast({ title: '当日已是最顺路线，无需调整', icon: 'none' });
          return;
        }
        fixed = merged;
      } else {
        // 防御：time/budget/weather 维度无端内修复通道，不会产出修复指令
        await copyFixDirective(directive);
        return;
      }
      // 与 onWrite 同构的 GuideData 构建（显式映射各项业务字段；云函数仅消费 guide.days）
      const guide: GuideData = {
        days: fixed.map((d) => ({
          dayIndex: d.dayIndex,
          weatherNote: d.weatherNote,
          area: d.area,
          travelSummary: d.travelSummary,
          geoViolations: d.geoViolations,
          slots: d.slots.map((s) => ({
            timeSlot: s.timeSlot,
            items: s.items.map((it) => ({
              poiName: it.poiName,
              type: it.type as PoiType,
              estMinutes: it.estMinutes,
              costEstimate: it.costEstimate ?? '',
              note: it.note,
              poiQuery: it.poiQuery,
              poiId: it.poiId,
              category: it.category,
              adcode: it.adcode,
              grounded: it.grounded,
              lat: it.lat,
              lng: it.lng
            }))
          }))
        })),
        budgetSummary: guideDraft?.budgetSummary || '',
        tips: guideDraft?.tips || [],
        travelStyle: guideDraft?.travelStyle,
        quality: guideDraft?.quality
      };
      await tripApi.writeItineraries({ tripId, guide });
      setDays(fixed);
      // 复检：以修复后的行程模型重跑规则引擎，报告分数应高于修复前
      const report = runTripCheck({
        trip: { startDate: trip.startDate, endDate: trip.endDate, travelStyle: trip.travelStyle },
        itineraries: daysToCheckItems(fixed),
        travelProfile: travelProfile || undefined
      });
      setCheckReport(report);
      Taro.showToast({ title: '修复完成', icon: 'success' });
    } catch (e: any) {
      console.error(
        '[CheckFix] applyWrittenFix failed:',
        e?.message || JSON.stringify(e)?.slice(0, 200) || String(e)
      );
      // 云函数已按 batchId 回滚本批次，行程保持原状，不出现半套写入
      Taro.showToast({ title: e?.message || '修复失败，行程未改动', icon: 'none' });
    } finally {
      setFixing(false);
    }
  };

  /** 一键修复：草稿态走既有 aiGuideRefine 通道并复检刷新分数；
   *  已写入态端侧应用规则引擎修复动作后经 trips.writeItineraries 全量覆盖写回（R5 收尾 Task 6） */
  const handleCheckFix = async (directive: string, issue: TripCheckIssue) => {
    if (isDraft && !readOnly && guideDraft) {
      const next = await refine(directive, '检查修复');
      if (next && trip) {
        const report = runTripCheck({
          trip: { startDate: trip.startDate, endDate: trip.endDate, travelStyle: next.travelStyle },
          itineraries: guideToCheckItems(next),
          travelProfile: travelProfile || undefined
        });
        setCheckReport(report);
      }
      return;
    }
    await applyWrittenFix(issue, directive);
  };

  /** 顺路排序（S9：按当前出行方式的矩阵时长做最近邻，替代直线距离；单日核心见 sortDayByRoute） */
  const sortByRoute = async () => {
    if (readOnly) return;
    const style: TravelStyle =
      guideDraft?.travelStyle === 'self_drive' ? 'self_drive' : 'car_free';
    let unpositioned = 0;
    const next: EditDay[] = [];
    for (const d of days) {
      const r = await sortDayByRoute(d, style);
      unpositioned += r.unpositioned;
      next.push(r.day);
    }
    setDays(next);
    Taro.showToast({
      title: unpositioned > 0 ? `已顺路排序 · ${unpositioned} 个点位未定位` : '已按顺路排序',
      icon: 'none'
    });
  };

  const confirmAdd = (di: number, slot: SlotKey) => {    if (!newPoiName.trim()) {
      Taro.showToast({ title: '填写点位名称', icon: 'none' });
      return;
    }
    setDays((prev) =>
      prev.map((d) =>
        d.dayIndex === di
          ? {
              ...d,
              slots: d.slots.map((s) =>
                s.timeSlot === slot
                  ? {
                      ...s,
                      items: [
                        ...s.items,
                        { uid: nextEditUid(), poiName: newPoiName.trim(), type: newPoiType, estMinutes: newMinutes, grounded: false }
                      ]
                    }
                  : s
              )
            }
          : d
      )
    );
    setNewPoiName('');
    setNewPoiType('sight');
    setNewMinutes(90);
    setAddingSlot(null);
  };

  const onWrite = async () => {
    if (!trip) return;
    setSaving(true);
    try {
      // 写入前坐标兜底：缺坐标项经腾讯地图 POI 校准（覆盖追问再生成/手动添加的点位；H5 跳过）
      const flat = days.flatMap((d) => d.slots.flatMap((s) => s.items));
      let flatFixed = flat;
      const needVerify = flat.some(
        (it) => !(typeof it.lat === 'number' && typeof it.lng === 'number')
      );
      if (needVerify) {
        // 消歧上下文：已带坐标的点位（同名不同区县时取离上下文最近的候选）
        const context = flat
          .filter((it) => typeof it.lat === 'number' && typeof it.lng === 'number')
          .map((it) => ({ lat: it.lat as number, lng: it.lng as number }));
        flatFixed = await verifyGuideCoords(
          flat,
          trip.destination.city,
          context.length ? context : undefined
        ).catch((e: any) => {
          console.error(
            '[view] verifyGuideCoords failed:',
            e?.message || JSON.stringify(e)?.slice(0, 150) || String(e)
          );
          return flat;
        });
      }
      const byRef = new Map(flat.map((it, i) => [it, flatFixed[i]]));
      const guide: GuideData = {
        days: days.map((d) => ({
          dayIndex: d.dayIndex,
          weatherNote: d.weatherNote,
          area: d.area,
          travelSummary: d.travelSummary,
          geoViolations: d.geoViolations,
          slots: d.slots.map((s) => ({
            timeSlot: s.timeSlot,
            items: s.items.map((it) => {
              const resolved = byRef.get(it) || it;
              return {
                poiName: resolved.poiName,
                type: resolved.type as PoiType,
                estMinutes: resolved.estMinutes,
                costEstimate: resolved.costEstimate ?? '',
                note: resolved.note,
                poiQuery: resolved.poiQuery,
                poiId: resolved.poiId,
                category: resolved.category,
                adcode: resolved.adcode,
                grounded: resolved.grounded,
                lat: resolved.lat,
                lng: resolved.lng
              };
            })
          }))
        })),
        budgetSummary: guideDraft?.budgetSummary || '',
        tips: guideDraft?.tips || [],
        travelStyle: guideDraft?.travelStyle,
        quality: guideDraft?.quality
      };
      const res = await tripApi.writeItineraries({ tripId, guide });
      Taro.showToast({ title: `已写入 ${res.written} 个行程项`, icon: 'success' });
      // 返回上一页；页面栈仅一层（如验证脚本 reLaunch 直入）时回首页，避免 navigateBack:fail
      setTimeout(() => {
        if (Taro.getCurrentPages().length > 1) Taro.navigateBack();
        else Taro.reLaunch({ url: '/pages/index/index' }).catch(() => {});
      }, 700);
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '写入失败', icon: 'none' });
    } finally {
      setSaving(false);
    }
  };

  const totalItems = days.reduce(
    (s, d) => s + d.slots.reduce((ss, sl) => ss + sl.items.length, 0),
    0
  );

  /** 历史版本：打开抽屉拉取 */
  const openHistory = async () => {
    setHistOpen(true);
    const list = await fetchGuideHistory(tripId);
    setHistItems(list);
  };

  /** 恢复某版本：当前草稿先自动存档防丢，再整体替换 */
  const restoreHistory = (item: GuideHistoryItem) => {
    if (!guideDraft) return;
    saveGuideHistory(tripId, guideDraft, 'refine', '恢复前自动存档');
    setGuideDraft(item.guide);
    setDays(guideToEditDays(item.guide));
    setHistOpen(false);
    Taro.showToast({ title: '已恢复该版本', icon: 'success' });
  };

  return (
    <View className={styles.page}>
      <View className={styles.header}>
        <View className={styles.headerRow}>
          <View>
            <Text className={styles.title}>
              {isDraft ? '攻略已生成' : '当前行程'}
            </Text>
            <Text className={styles.sub}>
              {destParam || trip?.destination.city || ''} · {days.length} 天 · {totalItems} 个点位
              {readOnly && ' · 已开始，仅可查看'}
            </Text>
          </View>
          {days.length > 0 && (
            <View className={styles.checkBtn} onClick={handleCheck}>
              <Icon name='clipboard' size={28} color='#2E4B3F' />
              <Text>出发前行程检查</Text>
            </View>
          )}
          {isDraft && !readOnly && totalItems > 1 && (
            <View className={styles.routeBtn} onClick={sortByRoute}>
              <Icon name='route' size={28} color='#B98E5F' />
              <Text>按顺路排序</Text>
            </View>
          )}
          {isDraft && !readOnly && (
            <View className={styles.routeBtn} onClick={openHistory}>
              <Icon name='history' size={28} color='#B98E5F' />
              <Text>历史</Text>
            </View>
          )}
        </View>
      </View>

      {isDraft && !readOnly && (
        <View className={styles.refineRow}>
          <Text className={styles.refineLabel}>AI 调整：</Text>
          {([
            { short: '换一批', icon: 'refresh', directive: '整体换一批不同的点位，保持天数与时段结构，风格与原攻略差异化' },
            { short: '更省钱', icon: 'wallet', directive: '把预算整体调低一档：多用免费/低价点位与平价餐饮，更新预算汇总' },
            { short: '加点美食', icon: 'food', directive: '在每天的时段里增加特色美食点位（小吃街/老字号/本地菜），可替换体验性弱的 sight 点位' },
            { short: '节奏更松', icon: 'leaf', directive: '减少每天点位数量、拉长单点停留时间，避免赶场，保证午休与自由活动' }
          ] as { short: string; icon: IconName; directive: string }[]).map((c) => (
            <View key={c.short} className={styles.refineChip} onClick={() => refine(c.directive, c.short)}>
              <Icon name={c.icon} size={26} color='#8A6B3F' />
              <Text>{c.short}</Text>
            </View>
          ))}
        </View>
      )}

      {isDraft && (guideDraft?.quality?.notes?.length || 0) > 0 && (
        <View>
          <Text className={styles.weatherNote}>
            {`可达性校验：${guideDraft?.quality?.violationsBefore ?? 0} → ${guideDraft?.quality?.violationsAfter ?? 0} 处不合理`}
          </Text>
          {(guideDraft?.quality?.notes || []).map((n, i) => (
            <Text key={i} className={styles.weatherNote}>
              {`· ${n}`}
            </Text>
          ))}
        </View>
      )}

      {days.map((d) => {
        const date = trip?.startDate
          ? new Date(new Date(trip.startDate).getTime() + (d.dayIndex - 1) * 86400000)
          : null;
        return (
          <View key={d.dayIndex} className={styles.dayCard}>
            <View className={styles.dayHead}>
              <Text className={styles.dayTitle}>第 {d.dayIndex} 天</Text>
              {d.area && d.area.name && (
                <Text className={styles.dayTitle}>{d.area.name}</Text>
              )}
              {date && (
                <Text className={styles.dayDate}>
                  {date.getMonth() + 1}月{date.getDate()}日
                </Text>
              )}
            </View>
            {isDraft && d.travelSummary && d.travelSummary.totalMinutes > 0 && (
              <Text className={styles.weatherNote}>
                {`当日移动约 ${d.travelSummary.totalMinutes} 分钟${d.travelSummary.estimated ? '（直线估算）' : ''}`}
              </Text>
            )}
            {isDraft && (d.geoViolations || []).length > 0 && (
              <Text className={styles.weatherNote}>
                {`建议调整：${(d.geoViolations || []).join('；')}`}
              </Text>
            )}
            {isDraft && d.weatherNote && (
              <View className={styles.weatherNote}>
                <Icon name='cloud-sun' size={24} color='#8A6B3F' />
                <Text>{d.weatherNote}</Text>
              </View>
            )}
            {SLOT_ORDER.map((slot) => {
              const items = d.slots.find((s) => s.timeSlot === slot)?.items || [];
              return (
                <View key={slot} className={styles.slotBlock}>
                  <View className={styles.slotHead}>
                    <Text className={styles.slotLabel}>{timeSlotText(slot)}</Text>
                    {!readOnly && (
                      <View
                        className={styles.slotAdd}
                        onClick={() => {
                          setAddingSlot(`${d.dayIndex}-${slot}`);
                          setNewPoiName('');
                        }}
                      >
                        <Icon name='plus' size={24} color='#2E4B3F' />
                        <Text>添加</Text>
                      </View>
                    )}
                  </View>

                  {items.map((it) => {
                    const meta = POI_TYPE_OPTIONS.find((p) => p.value === it.type);
                    return (
                      <View key={it.uid} className={styles.itemCard}>
                        <View className={styles.itemTop}>
                          <View className={styles.itemIcon}>
                            <Icon name={meta?.icon || 'pin'} size={28} color='#8A6B3F' />
                          </View>
                          <Text className={styles.itemName}>{it.poiName}</Text>
                          {isDraft && it.grounded === true && (
                            <Text className={styles.verifiedTag}>已验证</Text>
                          )}
                          {it.costEstimate && (
                            <Text className={styles.itemCost}>{it.costEstimate}</Text>
                          )}
                          {!readOnly && (
                            <View className={styles.itemOps}>
                              <View
                                className={styles.opBtn}
                                onClick={() => startEdit(d.dayIndex, slot, it)}
                              >
                                <Icon name='edit' size={26} color='#8B857A' />
                              </View>
                              <View
                                className={styles.opBtn}
                                onClick={() => moveItem(d.dayIndex, slot, it.uid, -1)}
                              >
                                <Icon name='arrow-up' size={24} color='#8B857A' />
                              </View>
                              <View
                                className={styles.opBtn}
                                onClick={() => moveItem(d.dayIndex, slot, it.uid, 1)}
                              >
                                <Icon name='arrow-down' size={24} color='#8B857A' />
                              </View>
                              <View
                                className={`${styles.opBtn} ${styles.opDelete}`}
                                onClick={() => removeItem(d.dayIndex, slot, it.uid)}
                              >
                                <Icon name='trash' size={24} color='#C25B4E' />
                              </View>
                            </View>
                          )}
                        </View>
                        {!readOnly && (
                          <View className={styles.minuteRow}>
                            {MINUTE_OPTIONS.map((m) => (
                              <Text
                                key={m}
                                className={`${styles.minuteChip} ${it.estMinutes === m ? styles.minuteChipActive : ''}`}
                                onClick={() => setItemMinutes(d.dayIndex, slot, it.uid, m)}
                              >
                                {m}分
                              </Text>
                            ))}
                          </View>
                        )}
                        <Text className={styles.itemMinutes}>
                          停留 {minutesToText(it.estMinutes)}
                          {it.note ? ` · ${it.note}` : ''}
                        </Text>
                        {!readOnly &&
                          isDraft &&
                          CAN_PICK_ON_MAP &&
                          (typeof it.lat !== 'number' || typeof it.lng !== 'number') && (
                            <View className={styles.calibrateRow}>
                              <View
                                className={styles.calibrateChip}
                                onClick={() => pickOnMap(d.dayIndex, slot, it)}
                              >
                                <Icon name='target' size={24} color='#B98E5F' />
                                <Text>地图校准</Text>
                              </View>
                            </View>
                          )}
                        {editingKey === `${d.dayIndex}-${slot}-${it.uid}` && (
                          <View className={styles.addForm}>
                            <Input
                              className={styles.addInput}
                              placeholder='点位名称'
                              placeholderClass={styles.placeholder}
                              value={editName}
                              maxlength={20}
                              onInput={(e) => setEditName(e.detail.value)}
                            />
                            <View className={styles.typeRow}>
                              {POI_TYPE_OPTIONS.map((p) => (
                                <View
                                  key={p.value}
                                  className={`${styles.typeChip} ${editType === p.value ? styles.typeChipActive : ''}`}
                                  onClick={() => setEditType(p.value)}
                                >
                                  <Icon name={p.icon} size={22} color={editType === p.value ? '#FFFFFF' : '#8B857A'} />
                                  <Text>{p.label}</Text>
                                </View>
                              ))}
                            </View>
                            <Input
                              className={styles.addInput}
                              placeholder='预算备注（如：约50元 / 免费）'
                              placeholderClass={styles.placeholder}
                              value={editCost}
                              maxlength={12}
                              onInput={(e) => setEditCost(e.detail.value)}
                            />
                            <Input
                              className={styles.addInput}
                              placeholder='贴士（12字内）'
                              placeholderClass={styles.placeholder}
                              value={editNote}
                              maxlength={14}
                              onInput={(e) => setEditNote(e.detail.value)}
                            />
                            <View className={styles.addBtnRow}>
                              <Text
                                className={styles.addCancel}
                                onClick={() => setEditingKey(null)}
                              >
                                取消
                              </Text>
                              <Text
                                className={styles.addConfirm}
                                onClick={() => saveEdit(d.dayIndex, slot, it.uid)}
                              >
                                保存
                              </Text>
                            </View>
                          </View>
                        )}
                      </View>
                    );
                  })}

                  {addingSlot === `${d.dayIndex}-${slot}` && !readOnly && (
                    <View className={styles.addForm}>
                      <Input
                        className={styles.addInput}
                        placeholder='点位名称（如：海舌公园）'
                        placeholderClass={styles.placeholder}
                        value={newPoiName}
                        maxlength={20}
                        onInput={(e) => setNewPoiName(e.detail.value)}
                      />
                      <View className={styles.typeRow}>
                        {POI_TYPE_OPTIONS.map((p) => (
                          <View
                            key={p.value}
                            className={`${styles.typeChip} ${newPoiType === p.value ? styles.typeChipActive : ''}`}
                            onClick={() => setNewPoiType(p.value)}
                          >
                            <Icon name={p.icon} size={22} color={newPoiType === p.value ? '#FFFFFF' : '#8B857A'} />
                            <Text>{p.label}</Text>
                          </View>
                        ))}
                      </View>
                      <View className={styles.minuteRow}>
                        {MINUTE_OPTIONS.map((m) => (
                          <Text
                            key={m}
                            className={`${styles.minuteChip} ${newMinutes === m ? styles.minuteChipActive : ''}`}
                            onClick={() => setNewMinutes(m)}
                          >
                            {m}分
                          </Text>
                        ))}
                      </View>
                      <View className={styles.addBtnRow}>
                        <Text
                          className={styles.addCancel}
                          onClick={() => setAddingSlot(null)}
                        >
                          取消
                        </Text>
                        <Text className={styles.addConfirm} onClick={() => confirmAdd(d.dayIndex, slot)}>
                          确认添加
                        </Text>
                      </View>
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        );
      })}

      {isDraft && guideDraft?.budgetSummary && (
        <View className={styles.budgetCard}>
          <Text className={styles.budgetTitle}>预算参考</Text>
          <Text className={styles.budgetText}>{guideDraft.budgetSummary}</Text>
          {guideDraft.tips.length > 0 && (
            <View className={styles.tips}>
              {guideDraft.tips.map((t, i) => (
                <Text key={i} className={styles.tipText}>
                  · {t}
                </Text>
              ))}
            </View>
          )}
        </View>
      )}

      {!readOnly && isDraft && days.length > 0 && (
        <View className={styles.footer}>
          <Button type='primary' size='lg' block loading={saving} onClick={onWrite}>
            确认写入行程
          </Button>
          <Text className={styles.footerHint}>写入后可在出行详情中查看</Text>
        </View>
      )}
      <LoadingMask
        visible={refining}
        title='AI 调整中'
        stages={['正在理解你的指令…', '正在保留满意的安排…', '正在调整其余部分…']}
      />
      {/* 已写入态一键修复写回进度（R5 收尾 Task 6） */}
      <LoadingMask
        visible={fixing}
        title='自动修复中'
        stages={['正在应用修复建议…', '正在写回行程…', '正在复检评分…']}
      />

      {/* 出发前体检报告抽屉（端侧规则引擎产出；草稿态修复走 aiGuideRefine，已写入态端侧修复后全量写回） */}
      {checkOpen && checkReport && (
        <CheckReport
          visible={checkOpen}
          report={checkReport}
          onFix={handleCheckFix}
          onClose={() => setCheckOpen(false)}
        />
      )}

      {histOpen && (
        <View className={styles.histMask} onClick={() => setHistOpen(false)}>
          <View className={styles.histPanel} onClick={(e) => e.stopPropagation()}>
            <View className={styles.histHead}>
              <View className={styles.histTitle}>
                <Icon name='history' size={30} color='#2E4B3F' />
                <Text>历史版本</Text>
              </View>
              <View className={styles.histClose} onClick={() => setHistOpen(false)}>
                <Icon name='close' size={28} color='#8B857A' />
              </View>
            </View>
            {histItems.length === 0 ? (
              <Text className={styles.histEmpty}>暂无历史版本</Text>
            ) : (
              histItems.map((h) => {
                const poiCount = h.guide.days.reduce(
                  (s, d) => s + d.slots.reduce((ss, sl) => ss + (sl.items?.length || 0), 0),
                  0
                );
                const t = new Date(h.createdAt);
                const time = `${t.getMonth() + 1}/${t.getDate()} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
                return (
                  <View key={h._id} className={styles.histItem}>
                    <View className={styles.histInfo}>
                      <Text className={styles.histTime}>
                        {time} · {h.source === 'ai' ? '生成' : h.source === 'import' ? '导入' : '调整'}
                        {h.directive ? `「${h.directive.slice(0, 8)}」` : ''}
                      </Text>
                      <Text className={styles.histMeta}>
                        {h.guide.days.length} 天 · {poiCount} 个点位
                      </Text>
                    </View>
                    <Text
                      className={styles.histRestoreBtn}
                      onClick={() => restoreHistory(h)}
                    >
                      恢复
                    </Text>
                  </View>
                );
              })
            )}
          </View>
        </View>
      )}
    </View>
  );
};

export default GuideViewPage;
