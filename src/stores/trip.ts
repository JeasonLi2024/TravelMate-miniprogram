// ============================================
// 出行状态：出行列表、当前出行详情、攻略草稿（内存态）
// ============================================
import { create } from 'zustand';
import { tripApi } from '@/services/api';
import type { Trip, GuideData } from '@/types';

interface TripState {
  /** 我的出行列表 */
  trips: Trip[];
  /** 列表加载中 */
  loading: boolean;
  /** 当前出行详情（含行程项与投票） */
  currentTrip: Trip | null;
  /** 攻略草稿（攻略生成页 → 攻略展示页传递） */
  guideDraft: GuideData | null;

  fetchTrips: () => Promise<void>;
  fetchTrip: (tripId: string) => Promise<Trip>;
  /** 就地更新当前出行（状态流转后） */
  setCurrentTrip: (trip: Trip | null) => void;
  /** 列表内局部更新 */
  patchTrip: (tripId: string, patch: Partial<Trip>) => void;
  setGuideDraft: (draft: GuideData | null) => void;
}

export const useTripStore = create<TripState>((set, get) => ({
  trips: [],
  loading: false,
  currentTrip: null,
  guideDraft: null,

  fetchTrips: async () => {
    set({ loading: true });
    try {
      const trips = await tripApi.listMyTrips();
      set({ trips });
    } finally {
      set({ loading: false });
    }
  },

  fetchTrip: async (tripId) => {
    const trip = await tripApi.getTrip(tripId);
    set({ currentTrip: trip });
    return trip;
  },

  setCurrentTrip: (trip) => set({ currentTrip: trip }),

  patchTrip: (tripId, patch) => {
    const current = get().currentTrip;
    if (current && current._id === tripId) {
      set({ currentTrip: { ...current, ...patch } });
    }
    set({
      trips: get().trips.map((t) => (t._id === tripId ? { ...t, ...patch } : t))
    });
  },

  setGuideDraft: (draft) => set({ guideDraft: draft })
}));
