// ============================================
// Mock：videopacks 云函数（savePack / getPack）
// ============================================
import { VIDEO_PACKS } from './_db';
import type { VideoPack } from '@/types';

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 300): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

export default function videopacksHandler(data: Payload) {
  const action = data?.action;
  const p = data?.payload || {};

  switch (action) {
    case 'savePack': {
      const pack = p.pack as VideoPack;
      const idx = VIDEO_PACKS.findIndex((v) => v.tripId === pack.tripId);
      if (idx > -1) VIDEO_PACKS[idx] = pack;
      else VIDEO_PACKS.push(pack);
      return delay(pack, 300);
    }

    case 'getPack': {
      const pack = VIDEO_PACKS.find((v) => v.tripId === p.tripId) || null;
      return delay(pack ? { ...pack } : null);
    }

    default:
      throw new Error(`未知 action: ${action}`);
  }
}
