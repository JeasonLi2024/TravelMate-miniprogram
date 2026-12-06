// ============================================
// Mock：stats 云函数（getTripStats）
// 指标口径与 docs/05 §6 一致
// ============================================
import dayjs from 'dayjs';
import { CHECKINS } from './_db';
import { haversineDistance } from '@/utils/geo';
import type { TripStats, PoiStayItem } from '@/types';

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 600): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

export default function statsHandler(data: Payload) {
  const p = data?.payload || {};
  const tripId = p.tripId as string;
  const checkins = CHECKINS.filter((c) => c.tripId === tripId)
    .sort((a, b) => (a.checkedAt < b.checkedAt ? -1 : 1));

  const days = new Set(checkins.map((c) => dayjs(c.checkedAt).format('YYYY-MM-DD'))).size;
  const photoCount = checkins.reduce((s, c) => s + (c.photos || []).length, 0);

  // POI 停留时长：同 POI 首末打卡时间差（分钟），取 max；无时长数据用行程项预估
  const byPoi = new Map<string, { first: number; last: number }>();
  checkins.forEach((c) => {
    const t = dayjs(c.checkedAt).valueOf();
    const cur = byPoi.get(c.poiName);
    if (!cur) byPoi.set(c.poiName, { first: t, last: t });
    else byPoi.set(c.poiName, { first: Math.min(cur.first, t), last: Math.max(cur.last, t) });
  });

  const poiRanking: PoiStayItem[] = [...byPoi.entries()]
    .map(([poiName, span]) => {
      const minutes = Math.max(30, Math.round((span.last - span.first) / 60000));
      const photoCount = checkins
        .filter((c) => c.poiName === poiName)
        .reduce((s, c) => s + (c.photos || []).length, 0);
      return { poiName, minutes, photoCount };
    })
    .sort((a, b) => b.minutes - a.minutes);

  // 里程估算：相邻打卡点 Haversine 累加
  let mileageKm = 0;
  for (let i = 1; i < checkins.length; i++) {
    mileageKm +=
      haversineDistance(
        checkins[i - 1].lat,
        checkins[i - 1].lng,
        checkins[i].lat,
        checkins[i].lng
      ) / 1000;
  }
  mileageKm = Math.round(mileageKm * 10) / 10;

  const totalStayMinutes = poiRanking.reduce((s, r) => s + r.minutes, 0);

  const stats: TripStats = {
    tripId,
    days,
    checkinCount: checkins.length,
    photoCount,
    totalStayMinutes,
    mileageKm,
    poiRanking,
    checkins
  };
  return delay(stats);
}
