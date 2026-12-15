// ============================================
// Mock：checkins 云函数（allocId / createCheckin / updateCheckin / listCheckins）
// ============================================
import dayjs from 'dayjs';
import { CHECKINS, ITINERARIES, ME, USERS } from './_db';
import { pic } from '@/utils/constants';
import type { Checkin } from '@/types';

const ME_OPENID = 'mock_me';

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 400): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

export default function checkinsHandler(data: Payload) {
  const action = data?.action;
  const p = data?.payload || {};

  switch (action) {
    case 'allocId':
      return delay({ checkinId: `ck_${Date.now()}` }, 200);

    case 'createCheckin': {
      const { tripId, itineraryId, poiName, lat, lng, freeCheckin, photos, note } = p;
      // 同行程项限 1 条
      if (itineraryId) {
        const dup = CHECKINS.find(
          (c) => c.tripId === tripId && c.itineraryId === itineraryId && c._openid === ME_OPENID
        );
        if (dup) throw new Error('该行程项已打过卡，可编辑追加照片');
      }
      const it = itineraryId ? ITINERARIES.find((i) => i._id === itineraryId) : undefined;
      const checkin: Checkin = {
        _id: `ck_${Date.now()}`,
        tripId,
        _openid: ME_OPENID,
        itineraryId,
        poiName: poiName || it?.poiName || '自由打卡',
        lat,
        lng,
        freeCheckin: !!freeCheckin,
        photos: photos || [],
        photoUrls: (photos || []).map((ph: string, i: number) =>
          /^(https?:|blob:|data:|\/)/.test(String(ph))
            ? String(ph)
            : pic([1015, 1018, 1036, 1039, 1044][i % 5], 750, 500)
        ),
        note,
        checkedAt: dayjs().toISOString(),
        createdAt: dayjs().toISOString(),
        nickname: ME.nickname,
        avatarUrl: ME.avatarUrl
      };
      CHECKINS.push(checkin);
      // 冗余更新行程项打卡成员
      if (it) {
        if (!it.checkedInOpenids.includes(ME_OPENID)) {
          it.checkedInOpenids.push(ME_OPENID);
          it.checkedInAvatars = it.checkedInOpenids
            .map((o) => USERS.find((u) => u._openid === o)?.avatarUrl || (o === ME_OPENID ? ME.avatarUrl : undefined))
            .filter(Boolean) as string[];
        }
      }
      return delay(checkin, 500);
    }

    case 'updateCheckin': {
      const c = CHECKINS.find((x) => x._id === p.checkinId);
      if (!c) throw new Error('打卡不存在');
      if (p.photos) {
        c.photos = p.photos;
        c.photoUrls = p.photos.map((ph: string, i: number) =>
          /^(https?:|blob:|data:|\/)/.test(String(ph))
            ? String(ph)
            : pic([1015, 1018, 1036, 1039, 1044][i % 5], 750, 500)
        );
      }
      if (p.note !== undefined) c.note = p.note;
      return delay(c, 300);
    }

    case 'listCheckins': {
      const list = CHECKINS.filter((c) => c.tripId === p.tripId)
        .sort((a, b) => (a.checkedAt < b.checkedAt ? 1 : -1))
        .slice(0, p.limit || 20);
      return delay(list);
    }

    default:
      throw new Error(`未知 action: ${action}`);
  }
}
