// ============================================
// Mock：publiccard 云函数（行程透明卡，免登录脱敏只读）
// 兼容两种入参：{ action, payload: { tripId } }（统一通道）与 { tripId }（直调，同云端 publiccard）
// 与其他 mock 一致：resolve 为 data 本体，由 callFunction 的 H5 分支直接返回
// ============================================
import dayjs from 'dayjs';
import { TRIPS, USERS } from './_db';
import type { TripPublicCard } from '@/types';

const delay = <T>(result: T, ms = 350): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

export function publiccardMock(
  data?: { action?: string; payload?: { tripId?: string }; tripId?: string }
): Promise<TripPublicCard> {
  const tripId = data?.tripId || data?.payload?.tripId;
  const trip = TRIPS.find((t) => t._id === tripId);
  if (!trip) throw new Error('出行不存在');
  const members: TripPublicCard['members'] = trip.memberOpenids.map((o) => {
    const u = USERS.find((x) => x._openid === o);
    const tp = u?.trustProfile;
    const completed = tp?.completedTrips || 0;
    const sum = tp?.ratings?.sum || 0;
    const count = tp?.ratings?.count || 0;
    const hasRating = completed >= 2 && count > 0;
    return {
      nickname: u?.nickname || o.slice(0, 6),
      avatarUrl: u?.avatarUrl || '',
      star: hasRating ? Math.round((sum / count) * 10) / 10 : null,
      completedTrips: completed,
      isNewcomer: completed < 2
    };
  });
  const startMs = dayjs(trip.startDate).startOf('day').valueOf();
  const endMs = dayjs(trip.endDate).startOf('day').valueOf();
  const total = endMs >= startMs ? Math.round((endMs - startMs) / 86400000) + 1 : 0;
  let day = 0;
  if (total > 0) {
    if (trip.status === 'finished') day = total;
    else if (trip.status === 'ongoing') {
      day = Math.min(Math.max(Math.floor((Date.now() - startMs) / 86400000) + 1, 1), total);
    }
  }
  const card: TripPublicCard = {
    title: trip.title,
    startDate: trip.startDate,
    endDate: trip.endDate,
    destination: { city: trip.destination.city, name: trip.destination.name },
    status: trip.status,
    dayProgress: { day, total },
    checkinCount: 0,
    photoCount: 0,
    members,
    weather: null,
    emergency: { consular: '12308', police: '110', medical: '120', fire: '119' }
  };
  return delay(card);
}
