// ============================================
// Mock：trips 云函数
// createTrip / listMyTrips / getTrip / joinTrip /
// startTrip / finishTrip / writeItineraries / writeVoteResult
// ============================================
import dayjs from 'dayjs';
import {
  TRIPS,
  ITINERARIES,
  VOTES,
  USERS,
  ME,
  CHECKLISTS,
  REMINDERS,
  REVIEWS,
  PLANB_CACHE,
  itinOfTrip,
  votesOfTrip
} from './_db';
import type { Trip, GuideData, Checklist, MemberRatingSummary, Booking, TripTask, ItemComment, ItineraryItem, MemberPrivacy } from '@/types';

const ME_OPENID = 'mock_me';

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 350): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

function withDetail(trip: Trip): Trip {
  const reviews = REVIEWS.filter((r) => r.tripId === trip._id);
  // 互评聚合（与云函数 attachRatingSummaries 口径一致）
  const summaries: Record<string, MemberRatingSummary> = {};
  reviews.forEach((r) => {
    const cur = summaries[r.toOpenid] || { count: 0, punctual: 0, friendly: 0, safety: 0, avgStar: 0 };
    cur.count += 1;
    cur.punctual += r.dims.punctual;
    cur.friendly += r.dims.friendly;
    cur.safety += r.dims.safety;
    summaries[r.toOpenid] = cur;
  });
  Object.values(summaries).forEach((s) => {
    const avg = (s.punctual + s.friendly + s.safety) / (s.count * 3);
    s.punctual = Math.round((s.punctual / s.count) * 10) / 10;
    s.friendly = Math.round((s.friendly / s.count) * 10) / 10;
    s.safety = Math.round((s.safety / s.count) * 10) / 10;
    s.avgStar = Math.round(avg * 10) / 10;
  });
  return {
    ...trip,
    itineraries: itinOfTrip(trip._id),
    votes: votesOfTrip(trip._id),
    members: trip.memberOpenids.map((o) => {
      const u = USERS.find((x) => x._openid === o);
      const university = u?.privacy?.hideSchoolFull
        ? `${u.socialProfile?.homeCity || u.travelProfile?.campusCity || '同城'}高校`
        : u?.socialProfile?.university;
      return {
        openid: o,
        nickname: u?.nickname || o.slice(0, 6),
        avatarUrl: u?.avatarUrl,
        isCreator: o === trip.creatorOpenid,
        interestTags: u?.interestTags || [],
        trustProfile: u?.trustProfile,
        identity: u?.identity,
        homeCity: u?.socialProfile?.homeCity,
        university,
        sleepStyle: u?.socialProfile?.sleepStyle,
        mbti: u?.socialProfile?.mbti
      };
    }),
    ratingSummaries: summaries,
    myRatedOpenids: reviews.filter((r) => r.fromOpenid === ME_OPENID).map((r) => r.toOpenid)
  };
}

// ============================================
// 预约与票据 / 任务分工 / 点位评论（R5 §6.2/§6.3，云端由 trips 函数承载）
// 时间统一 'YYYY-MM-DD HH:mm'，与页面与云端契约一致
// ============================================

const dt = (offsetDays: number, hour = 12, minute = 0) =>
  dayjs().add(offsetDays, 'day').hour(hour).minute(minute).format('YYYY-MM-DD HH:mm');
const iso = (offsetDays: number, hour = 12) =>
  dayjs().add(offsetDays, 'day').hour(hour).minute(0).second(0).toISOString();

export const BOOKINGS: Booking[] = [
  // 周末周边 · 南京（行前）：高铁二等座学生票预订
  {
    _id: 'bk_nj_1',
    tripId: 't_weekend_nj',
    _openid: 'mock_me',
    kind: 'transport',
    title: 'G7008 · 高铁二等座（学生票）',
    startAt: dt(4, 8, 30),
    endAt: dt(4, 10, 5),
    confirmCode: 'E619204',
    address: '南京南站南广场集合',
    note: '记得带身份证与学生证原件核验',
    photos: [],
    visibility: 'all',
    createdAt: iso(-1)
  },
  // 社团团建 · 青城山（进行中）：青旅包间预订
  {
    _id: 'bk_club_1',
    tripId: 't_club_djy',
    _openid: 'mock_u3',
    kind: 'hotel',
    title: '青城山脚青年旅舍 · 4人间',
    startAt: dt(-1, 14),
    endAt: dt(0, 12),
    confirmCode: 'QC20261214',
    address: '都江堰市青城山镇建福路',
    note: '含团建桌游公共客厅，12 点退房后统一寄放行李',
    photos: [],
    visibility: 'all',
    createdAt: iso(-2)
  },
  // 川西（进行中）：已乘车的包车 + 在住的酒店（含退房时间）
  {
    _id: 'bk_kd_1',
    tripId: 't_kangding',
    _openid: 'mock_me',
    kind: 'transport',
    title: '成都 → 海螺沟 · 包车',
    startAt: dt(-2, 8),
    confirmCode: 'CD-HLG-0917',
    address: '成都茶店子客运站集合',
    note: '司机王师傅，出发前一晚会再确认',
    photos: [],
    visibility: 'all',
    createdAt: iso(-3)
  },
  {
    _id: 'bk_kd_2',
    tripId: 't_kangding',
    _openid: 'mock_u2',
    kind: 'hotel',
    title: '海螺沟温泉酒店 · 双床房',
    startAt: dt(-2, 14),
    endAt: dt(0, 12),
    confirmCode: 'BK2026120188',
    address: '甘孜州泸定县磨西镇',
    note: '含双人温泉与早餐',
    photos: [],
    visibility: 'all',
    createdAt: iso(-4)
  },
  // 漠河（行前）：仅自己可见的火车票（演示「仅自己」角标）
  {
    _id: 'bk_mh_1',
    tripId: 't_mohe',
    _openid: 'mock_me',
    kind: 'transport',
    title: '哈尔滨 → 漠河 · K7041 次列车',
    startAt: dt(24, 18),
    endAt: dt(25, 9),
    confirmCode: 'E778215',
    note: '下铺两张',
    photos: [],
    visibility: 'self',
    createdAt: iso(-1)
  }
];

export const TASKS: TripTask[] = [
  {
    _id: 'tk_nj_1',
    tripId: 't_weekend_nj',
    title: '预约南京博物院免费门票（带学生证）',
    assigneeOpenid: 'mock_me',
    dueAt: iso(2, 18),
    done: false,
    createdBy: 'mock_me',
    createdAt: iso(-1)
  },
  {
    _id: 'tk_nj_2',
    tripId: 't_weekend_nj',
    title: '确认去程高铁学生优惠票',
    assigneeOpenid: 'mock_u2',
    dueAt: iso(1, 20),
    done: true,
    doneAt: iso(0, 10),
    createdBy: 'mock_me',
    createdAt: iso(-1)
  },
  {
    _id: 'tk_club_1',
    tripId: 't_club_djy',
    title: '清点社团旗帜与破冰桌游道具',
    assigneeOpenid: 'mock_u3',
    dueAt: iso(-1, 9),
    done: true,
    doneAt: iso(-1, 9),
    createdBy: 'mock_u3',
    createdAt: iso(-2)
  },
  {
    _id: 'tk_club_2',
    tripId: 't_club_djy',
    title: '统计今晚返程城际动车车次',
    assigneeOpenid: 'mock_me',
    dueAt: iso(0, 15),
    done: false,
    createdBy: 'mock_u3',
    createdAt: iso(0)
  },
  {
    _id: 'tk_kd_1',
    tripId: 't_kangding',
    title: '确认明早温泉开放时间',
    assigneeOpenid: 'mock_me',
    dueAt: iso(0, 20),
    done: false,
    createdBy: 'mock_u2',
    createdAt: iso(-1)
  },
  {
    _id: 'tk_kd_2',
    tripId: 't_kangding',
    title: '买登山防滑鞋套',
    assigneeOpenid: 'mock_me',
    dueAt: iso(-1, 12),
    done: true,
    doneAt: iso(-1, 15),
    createdBy: 'mock_me',
    createdAt: iso(-2)
  },
  {
    _id: 'tk_kd_3',
    tripId: 't_kangding',
    title: '订返程机场大巴票',
    done: false,
    createdBy: 'mock_u3',
    createdAt: iso(-1)
  }
];

export const COMMENTS: ItemComment[] = [
  {
    _id: 'cm_kd_1',
    tripId: 't_kangding',
    itineraryId: 'it_k2_2',
    _openid: 'mock_u2',
    text: '水温刚好，记得自带拖鞋',
    createdAt: iso(-1, 17),
    nickname: '阿澈',
    avatarUrl: USERS[1]?.avatarUrl
  },
  {
    _id: 'cm_kd_2',
    tripId: 't_kangding',
    itineraryId: 'it_k2_2',
    _openid: 'mock_me',
    text: '泡完看雪山，值回票价',
    createdAt: iso(-1, 18),
    nickname: ME.nickname,
    avatarUrl: ME.avatarUrl
  }
];

export default function tripsHandler(data: Payload) {
  const action = data?.action;
  const p = data?.payload || {};

  switch (action) {
    case 'createTrip': {
      const id = `t_${Date.now()}`;
      const trip: Trip = {
        _id: id,
        title: p.title,
        creatorOpenid: ME_OPENID,
        creatorNickname: ME.nickname,
        memberOpenids: [ME_OPENID],
        memberCount: 1,
        memberAvatars: [ME.avatarUrl],
        startDate: p.startDate,
        endDate: p.endDate,
        destination: p.destination,
        status: 'planning',
        travelStyle: p.travelStyle,
        sourceType: p.sourceType || 'manual',
        sourceRefId: p.sourceRefId,
        createdAt: dayjs().toISOString(),
        updatedAt: dayjs().toISOString()
      };
      TRIPS.unshift(trip);
      return delay(withDetail(trip), 500);
    }

    case 'listMyTrips':
      return delay(
        TRIPS.filter(
          (t) => !t.deletedAt && t.memberOpenids.includes(ME_OPENID)
        ).map((t) => ({
          ...t
        }))
      );

    case 'getTrip': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      // 软删除的出行对所有人不可见（含创建人；恢复走历史入口由云端另行放行）
      if (!trip || trip.deletedAt) throw new Error('出行不存在');
      return delay(withDetail(trip));
    }

    case 'joinTrip': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (!trip.memberOpenids.includes(ME_OPENID)) {
        trip.memberOpenids.push(ME_OPENID);
        trip.memberCount = trip.memberOpenids.length;
        trip.memberAvatars = trip.memberOpenids
          .map((o) => USERS.find((u) => u._openid === o)?.avatarUrl || (o === ME_OPENID ? ME.avatarUrl : ''))
          .filter(Boolean);
        trip.updatedAt = dayjs().toISOString();
      }
      return delay(withDetail(trip));
    }

    case 'startTrip': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (trip.creatorOpenid !== ME_OPENID) throw new Error('仅创建人可开始出行');
      const openVote = votesOfTrip(trip._id).find((v) => v.status === 'open');
      if (openVote) throw new Error('存在未落锁投票，请先截止或等待落锁');
      trip.status = 'ongoing';
      trip.updatedAt = dayjs().toISOString();
      return delay(withDetail(trip));
    }

    case 'finishTrip': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (trip.creatorOpenid !== ME_OPENID) throw new Error('仅创建人可结束出行');
      trip.status = 'finished';
      trip.updatedAt = dayjs().toISOString();
      return delay(withDetail(trip));
    }

    case 'setDates': {
      // 日期投票结果落地（仅创建人，planning/voting 可改）
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (trip.creatorOpenid !== ME_OPENID) throw new Error('仅创建人可设置日期');
      if (trip.status === 'ongoing' || trip.status === 'finished') {
        throw new Error('行程已开始，仅可查看');
      }
      if (typeof p.dateStart === 'string' && p.dateStart) trip.startDate = p.dateStart;
      if (typeof p.dateEnd === 'string' && p.dateEnd) trip.endDate = p.dateEnd;
      trip.updatedAt = dayjs().toISOString();
      return delay(withDetail(trip));
    }

    case 'deleteTrip': {
      // 软删除（30 天内可恢复）；行中删除需 confirmOngoing 二次确认
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (trip.creatorOpenid !== ME_OPENID) throw new Error('仅创建人可删除出行');
      if (trip.deletedAt) throw new Error('出行已删除');
      if (trip.status === 'ongoing' && p.confirmOngoing !== true) {
        throw new Error('行中删除需二次确认');
      }
      trip.deletedAt = dayjs().toISOString();
      trip.updatedAt = trip.deletedAt;
      return delay(withDetail(trip));
    }

    case 'restoreTrip': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (trip.creatorOpenid !== ME_OPENID) throw new Error('仅创建人可恢复出行');
      if (!trip.deletedAt) throw new Error('出行未被删除');
      delete trip.deletedAt;
      trip.updatedAt = dayjs().toISOString();
      return delay(withDetail(trip));
    }

    case 'updateMyLocation': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (!trip.memberOpenids.includes(ME_OPENID)) throw new Error('仅成员可汇报位置');
      // 位置隐私（与云端 trips.updateMyLocation 对齐，R5 §5.7）：
      // hidden 未到期 → 拒写并返回 hidden:true；approx → 坐标模糊到 2 位小数；hidden 过期 → 恢复精确
      const privacy = trip.memberPrivacy && trip.memberPrivacy[ME_OPENID];
      let mode: 'exact' | 'approx' | 'hidden' = (privacy && privacy.mode) || 'exact';
      if (mode === 'hidden') {
        const untilMs = privacy?.hiddenUntil ? new Date(privacy.hiddenUntil).getTime() : 0;
        if (untilMs > Date.now()) {
          return delay({ tripId: trip._id, openid: ME_OPENID, hidden: true, privacyMode: 'hidden' });
        }
        mode = 'exact';
        trip.memberPrivacy = { ...(trip.memberPrivacy || {}), [ME_OPENID]: { mode: 'exact' } };
      }
      const lat = Number(p.lat);
      const lng = Number(p.lng);
      const writeLat = mode === 'approx' ? Math.round(lat * 100) / 100 : lat;
      const writeLng = mode === 'approx' ? Math.round(lng * 100) / 100 : lng;
      trip.memberLocations = {
        ...(trip.memberLocations || {}),
        [ME_OPENID]: {
          lat: writeLat,
          lng: writeLng,
          updatedAt: dayjs().toISOString()
        }
      };
      trip.updatedAt = dayjs().toISOString();
      return delay({
        tripId: trip._id,
        openid: ME_OPENID,
        lat: writeLat,
        lng: writeLng,
        updatedAt: trip.updatedAt,
        privacyMode: mode
      });
    }

    /** 位置隐私三态设置（与云端 updateLocationPrivacy 对齐：hidden 的 hiddenUntil 由服务端生成） */
    case 'updateLocationPrivacy': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (!trip.memberOpenids.includes(ME_OPENID)) throw new Error('仅成员可设置位置隐私');
      const mode = p.mode;
      if (mode !== 'exact' && mode !== 'approx' && mode !== 'hidden') {
        throw new Error('隐私模式不合法');
      }
      // 整对象替换：切回 exact / approx 时 hiddenUntil 不残留
      const next: MemberPrivacy = { mode };
      if (mode === 'hidden') next.hiddenUntil = dayjs().add(24, 'hour').toISOString();
      trip.memberPrivacy = { ...(trip.memberPrivacy || {}), [ME_OPENID]: next };
      trip.updatedAt = dayjs().toISOString();
      return delay({ mode: next.mode, hiddenUntil: next.hiddenUntil });
    }

    /** 附近推荐加入当天行程（与云端 addItineraryItem 对齐：seq 续起、grounded、来源备注） */
    case 'addItineraryItem': {
      const { tripId, dayIndex, timeSlot, poiName, poiType, lat, lng, poiId, address } = p as any;
      const trip = TRIPS.find((t) => t._id === tripId);
      if (!trip) throw new Error('出行不存在');
      if (!Number.isInteger(dayIndex) || dayIndex < 1) throw new Error('参数不完整');
      if (timeSlot !== 'morning' && timeSlot !== 'afternoon' && timeSlot !== 'evening') {
        throw new Error('时段不合法');
      }
      const safeName = String(poiName || '').trim().slice(0, 30);
      if (!safeName) throw new Error('参数不完整');
      if (!trip.memberOpenids.includes(ME_OPENID)) throw new Error('仅成员可加入附近推荐');
      if (trip.status !== 'ongoing' && trip.status !== 'planning') {
        throw new Error('仅行中或行前可加入附近推荐');
      }
      const same = ITINERARIES.filter(
        (i) => i.tripId === trip._id && i.dayIndex === dayIndex && i.timeSlot === timeSlot
      );
      const seq = same.reduce((max, i) => Math.max(max, Number(i.seq) || 0), -1) + 1;
      const item: ItineraryItem & { address?: string } = {
        _id: `it_${trip._id}_nearby_${Date.now()}`,
        tripId: trip._id,
        dayIndex,
        timeSlot,
        seq,
        poiName: safeName,
        poiType: ['sight', 'food', 'transport', 'hotel'].includes(poiType) ? poiType : 'sight',
        poiId: typeof poiId === 'string' ? poiId.slice(0, 64) : '',
        grounded: true,
        estMinutes: 60,
        note: '来自附近推荐',
        checkedInOpenids: [],
        fromVoteId: ''
      };
      if (typeof lat === 'number' && typeof lng === 'number') {
        item.lat = lat;
        item.lng = lng;
      }
      if (address) item.address = String(address).trim().slice(0, 60);
      ITINERARIES.push(item);
      trip.updatedAt = dayjs().toISOString();
      return delay(item);
    }

    case 'rateTripmates': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (trip.status !== 'finished') throw new Error('行程结束后才能互评');
      if (!trip.memberOpenids.includes(ME_OPENID)) throw new Error('仅成员可互评');
      const list = Array.isArray(p.ratings) ? p.ratings : [];
      let written = 0;
      let skipped = 0;
      list.forEach((r: any) => {
        if (
          !r?.toOpenid ||
          r.toOpenid === ME_OPENID ||
          !trip.memberOpenids.includes(r.toOpenid) ||
          REVIEWS.some((x) => x.tripId === trip._id && x.fromOpenid === ME_OPENID && x.toOpenid === r.toOpenid)
        ) {
          skipped++;
          return;
        }
        REVIEWS.push({
          tripId: trip._id,
          fromOpenid: ME_OPENID,
          toOpenid: r.toOpenid,
          dims: {
            punctual: Math.min(5, Math.max(1, Number(r.punctual) || 5)),
            friendly: Math.min(5, Math.max(1, Number(r.friendly) || 5)),
            safety: Math.min(5, Math.max(1, Number(r.safety) || 5))
          },
          comment: String(r.comment || '').slice(0, 100),
          createdAt: dayjs().toISOString()
        });
        written++;
      });
      return delay({ written, skipped });
    }

    case 'confirmSafety': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (!trip.memberOpenids.includes(ME_OPENID)) throw new Error('仅成员可确认');
      const startMs = dayjs(trip.startDate).startOf('day').valueOf();
      const nowMs = Date.now();
      if (nowMs < startMs - 48 * 3600 * 1000 || nowMs >= startMs + 24 * 3600 * 1000) {
        throw new Error('安全确认窗口为出发前 48 小时至出发日');
      }
      const confirmed = trip.safetyConfirm?.openids || [];
      if (!confirmed.includes(ME_OPENID)) {
        trip.safetyConfirm = {
          openids: [...confirmed, ME_OPENID],
          updatedAt: dayjs().toISOString()
        };
        trip.updatedAt = trip.safetyConfirm.updatedAt!;
      }
      return delay({
        openids: trip.safetyConfirm!.openids,
        already: confirmed.includes(ME_OPENID)
      });
    }

    case 'writeItineraries': {
      const { tripId, guide } = p as { tripId: string; guide: GuideData };
      const trip = TRIPS.find((t) => t._id === tripId);
      if (!trip) throw new Error('出行不存在');
      if (trip.status === 'ongoing' || trip.status === 'finished') {
        throw new Error('行程已开始，仅可查看');
      }
      // 只替换 AI 攻略生成的项（保留投票写入项），字段与云端 writeItineraries 一致
      for (let i = ITINERARIES.length - 1; i >= 0; i--) {
        if (ITINERARIES[i].tripId === tripId && !ITINERARIES[i].fromVoteId) {
          ITINERARIES.splice(i, 1);
        }
      }
      let written = 0;
      guide.days.forEach((day) => {
        day.slots.forEach((slot) => {
          slot.items.forEach((it, seq) => {
            ITINERARIES.push({
              _id: `it_${tripId}_${day.dayIndex}_${slot.timeSlot}_${seq}`,
              tripId,
              dayIndex: day.dayIndex,
              timeSlot: slot.timeSlot as any,
              seq,
              poiName: String(it.poiName || '').slice(0, 30),
              poiType: it.type || 'sight',
              poiId: it.poiId ? String(it.poiId) : '',
              category: it.category ? String(it.category).slice(0, 40) : '',
              adcode: it.adcode ? String(it.adcode) : '',
              grounded: it.grounded === false ? false : true,
              lat: it.lat,
              lng: it.lng,
              estMinutes: Number(it.estMinutes) || 60,
              note: it.note || '',
              checkedInOpenids: [],
              fromVoteId: ''
            });
            written++;
          });
        });
      });
      trip.updatedAt = dayjs().toISOString();
      return delay({ written });
    }

    case 'writeVoteResult': {
      const { tripId, voteId } = p as { tripId: string; voteId: string };
      const trip = TRIPS.find((t) => t._id === tripId);
      const vote = VOTES.find((v) => v._id === voteId);
      if (!trip || !vote) throw new Error('数据不存在');
      const winner = vote.options.find((o) => o.id === vote.resultOptionId);
      if (!winner) throw new Error('投票尚未产生结果');
      const exists = ITINERARIES.some(
        (i) => i.tripId === tripId && i.fromVoteId === voteId
      );
      if (exists) return delay({ written: 0 });
      ITINERARIES.push({
        _id: `it_${tripId}_${voteId}`,
        tripId,
        dayIndex: 1,
        timeSlot: 'morning',
        seq: 1,
        poiName: winner.poiName || winner.label,
        poiType: 'sight',
        lat: winner.lat,
        lng: winner.lng,
        estMinutes: 120,
        fromVoteId: voteId,
        note: '来自投票结果',
        checkedInOpenids: []
      });
      return delay({ written: 1 }, 400);
    }

    case 'reorderItinerary': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (trip.status === 'ongoing' || trip.status === 'finished') {
        throw new Error('行程已开始，仅可查看');
      }
      if (!trip.memberOpenids.includes(ME_OPENID)) throw new Error('仅成员可调整行程');
      const dayIndex = Number(p.dayIndex);
      const orderedIds: string[] = Array.isArray(p.orderedIds) ? p.orderedIds : [];
      if (!orderedIds.length) throw new Error('参数不完整');
      const list = ITINERARIES.filter((i) => i.tripId === trip._id && i.dayIndex === dayIndex);
      const idSet = new Set(list.map((d) => d._id));
      if (orderedIds.some((id) => !idSet.has(id))) throw new Error('存在不属于该日的行程项');
      let written = 0;
      orderedIds.forEach((id, seq) => {
        const doc = list.find((d) => d._id === id);
        if (doc && doc.seq !== seq) {
          doc.seq = seq;
          written++;
        }
      });
      trip.updatedAt = dayjs().toISOString();
      return delay({ written });
    }

    case 'getPlanB': {
      return delay(PLANB_CACHE.get(p.tripId) || null);
    }

    case 'createPlanBVote': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (trip.status === 'ongoing' || trip.status === 'finished') {
        throw new Error('行程已开始，无法调整');
      }
      if (!trip.memberOpenids.includes(ME_OPENID)) throw new Error('仅成员可发起投票');
      const picked: number[] = Array.isArray(p.pickedIndexes) ? p.pickedIndexes : [];
      if (picked.length > 3) throw new Error('一次最多发起 3 个投票');
      const plan = PLANB_CACHE.get(p.planBId) || PLANB_CACHE.get(p.tripId);
      const suggestions = plan?.suggestions || [];
      const deadline = dayjs(trip.startDate).hour(22).minute(0).second(0).toISOString();
      let created = 0;
      picked.forEach((idx) => {
        const s = suggestions[idx];
        if (!s) return;
        VOTES.push({
          _id: `v_pb_${trip._id}_${idx}_${Date.now()}`,
          tripId: trip._id,
          title: `雨天改去哪：${s.originalPoi}`,
          options: [
            { id: 'keep', label: `按原计划去 ${s.originalPoi}`, poiName: s.originalPoi, voteCount: 0 },
            {
              id: 'planb',
              label: `改去 ${s.suggestPoi}（${s.reason}）`,
              poiName: s.suggestPoi,
              lat: s.lat,
              lng: s.lng,
              voteCount: 0
            }
          ],
          maxVotesPerUser: 1,
          deadline,
          status: 'open',
          createdBy: ME_OPENID,
          creatorNickname: ME.nickname,
          myOptionIds: [],
          createdAt: dayjs().toISOString()
        });
        created++;
      });
      return delay({ already: false, created });
    }

    case 'getMyChecklist': {
      const cl =
        CHECKLISTS.find(
          (c) => c.tripId === p.tripId && c.ownerOpenid === ME_OPENID
        ) || null;
      return delay(cl ? { ...cl, items: [...cl.items] } : null);
    }

    case 'saveChecklist': {
      const { tripId, scene, items, generatedBy } = p;
      const idx = CHECKLISTS.findIndex(
        (c) => c.tripId === tripId && c.ownerOpenid === ME_OPENID
      );
      const base: Checklist = {
        _id: idx > -1 ? CHECKLISTS[idx]._id : `cl_${tripId}_${Date.now()}`,
        tripId,
        ownerOpenid: ME_OPENID,
        scene,
        items,
        generatedBy: generatedBy || 'template',
        updatedAt: dayjs().toISOString()
      };
      if (idx > -1) CHECKLISTS[idx] = base;
      else CHECKLISTS.push(base);
      return delay({ ...base });
    }

    case 'listReminders': {
      const nowMs = Date.now();
      const list = REMINDERS.filter(
        (r) =>
          r.targetOpenids.includes(ME_OPENID) &&
          new Date(r.fireAt).getTime() <= nowMs &&
          (!p.tripId || r.tripId === p.tripId)
      )
        .sort((a, b) => b.fireAt.localeCompare(a.fireAt))
        .map((r) => ({ ...r }));
      return delay(list);
    }

    case 'markRemindersRead': {
      REMINDERS.forEach((r) => {
        const hit =
          r.targetOpenids.includes(ME_OPENID) &&
          !r.readBy.includes(ME_OPENID) &&
          (p.tripId
            ? r.tripId === p.tripId
            : Array.isArray(p.ids) && p.ids.length > 0
              ? p.ids.includes(r._id)
              : true);
        if (hit) r.readBy.push(ME_OPENID);
      });
      return delay({ done: true });
    }

    // ---------- 预约与票据卡片（R5 §6.2，云端 trips 承载） ----------
    case 'addBooking': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (!trip.memberOpenids.includes(ME_OPENID)) throw new Error('仅成员可添加预订');
      const kind = p.kind === 'hotel' || p.kind === 'transport' || p.kind === 'ticket' ? p.kind : null;
      if (!kind) throw new Error('请选择预订类型');
      const title = String(p.title || '').trim();
      if (!title) throw new Error('请填写名称');
      const startAt = String(p.startAt || '').trim();
      if (!startAt) throw new Error('请选择开始时间');
      const booking: Booking = {
        _id: `bk_${Date.now()}`,
        tripId: trip._id,
        _openid: ME_OPENID,
        kind,
        title: title.slice(0, 40),
        startAt,
        endAt: p.endAt ? String(p.endAt).trim() : undefined,
        confirmCode: p.confirmCode ? String(p.confirmCode).trim().slice(0, 30) : undefined,
        address: p.address ? String(p.address).trim().slice(0, 60) : undefined,
        poiName: p.poiName ? String(p.poiName).trim().slice(0, 30) : undefined,
        lat: p.lat,
        lng: p.lng,
        photos: Array.isArray(p.photos) ? p.photos.map(String).slice(0, 9) : [],
        note: p.note ? String(p.note).trim().slice(0, 200) : undefined,
        visibility: p.visibility === 'self' ? 'self' : 'all',
        createdAt: dayjs().toISOString()
      };
      BOOKINGS.push(booking);
      return delay({ ...booking }, 400);
    }

    case 'listBookings': {
      const tripId = String(p.tripId || '');
      // startAt 升序；visibility='self' 仅创建人可见（与云端服务端过滤一致）
      const list = BOOKINGS.filter(
        (b) => b.tripId === tripId && (b.visibility === 'all' || b._openid === ME_OPENID)
      )
        .sort((a, b) => a.startAt.localeCompare(b.startAt))
        .map((b) => ({ ...b, photos: [...b.photos] }));
      return delay(list);
    }

    case 'deleteBooking': {
      const idx = BOOKINGS.findIndex((b) => b._id === p.bookingId);
      if (idx < 0) throw new Error('预订不存在');
      if (BOOKINGS[idx]._openid !== ME_OPENID) throw new Error('仅可删除自己的预订');
      BOOKINGS.splice(idx, 1);
      return delay({ deleted: String(p.bookingId) });
    }

    // ---------- 任务分工（R5 §6.3，云端 trips 承载） ----------
    case 'listTasks': {
      const tripId = String(p.tripId || '');
      const list = TASKS.filter((t) => t.tripId === tripId).map((t) => ({ ...t }));
      return delay(list);
    }

    case 'addTask': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (!trip.memberOpenids.includes(ME_OPENID)) throw new Error('仅成员可添加任务');
      const title = String(p.title || '').trim();
      if (!title) throw new Error('请填写任务内容');
      const task: TripTask = {
        _id: `tk_${Date.now()}`,
        tripId: trip._id,
        title: title.slice(0, 40),
        assigneeOpenid: p.assigneeOpenid ? String(p.assigneeOpenid) : undefined,
        dueAt: p.dueAt ? String(p.dueAt) : undefined,
        done: false,
        createdBy: ME_OPENID,
        createdAt: dayjs().toISOString()
      };
      TASKS.push(task);
      return delay({ ...task });
    }

    case 'assignTask': {
      const task = TASKS.find((t) => t._id === p.taskId);
      if (!task) throw new Error('任务不存在');
      const trip = TRIPS.find((t) => t._id === task.tripId);
      const assignee = String(p.assigneeOpenid || '');
      if (!assignee || !trip || !trip.memberOpenids.includes(assignee)) {
        throw new Error('被指派人需为行程成员');
      }
      task.assigneeOpenid = assignee;
      return delay({ ...task });
    }

    case 'toggleTask': {
      const task = TASKS.find((t) => t._id === p.taskId);
      if (!task) throw new Error('任务不存在');
      const done = p.done === true;
      task.done = done;
      task.doneAt = done ? dayjs().toISOString() : undefined;
      return delay({ ...task });
    }

    // ---------- 点位评论（R5 §6.3，云端 trips 承载；提交前经内容安全审核） ----------
    case 'listComments': {
      const itineraryId = String(p.itineraryId || '');
      // createdAt 升序；隐藏评论（未过审）云端剔除，mock 无隐藏数据
      const list = COMMENTS.filter((c) => c.itineraryId === itineraryId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((c) => ({ ...c }));
      return delay(list);
    }

    case 'addComment': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      const text = String(p.text || '').trim();
      if (!text) throw new Error('请输入评论内容');
      const comment: ItemComment = {
        _id: `cm_${Date.now()}`,
        tripId: trip._id,
        itineraryId: String(p.itineraryId || ''),
        _openid: ME_OPENID,
        text: text.slice(0, 100),
        createdAt: dayjs().toISOString(),
        nickname: ME.nickname,
        avatarUrl: ME.avatarUrl
      };
      COMMENTS.push(comment);
      return delay({ ...comment });
    }

    case 'deleteComment': {
      const idx = COMMENTS.findIndex((c) => c._id === p.commentId);
      if (idx < 0) throw new Error('评论不存在');
      if (COMMENTS[idx]._openid !== ME_OPENID) throw new Error('仅可删除自己的评论');
      COMMENTS.splice(idx, 1);
      return delay({ deleted: String(p.commentId) });
    }

    case 'saveCheckReport': {
      const trip = TRIPS.find((t) => t._id === p.tripId);
      if (!trip) throw new Error('出行不存在');
      if (p.report) {
        trip.checkReport = p.report;
        trip.updatedAt = dayjs().toISOString();
      }
      return delay(trip.checkReport || p.report, 200);
    }

    default:
      throw new Error(`未知 action: ${action}`);
  }
}
