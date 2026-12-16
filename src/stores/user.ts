// ============================================
// 用户状态：登录态、资料、兴趣标签（持久化到本地）
// ============================================
import Taro from '@tarojs/taro';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { userApi } from '@/services/api';
import { socialApi } from '@/services/square';
import type { TravelProfile, UpdateSocialProfilePayload, User } from '@/types';

interface UserState {
  /** 当前用户（weapp 为云函数登录态，H5 为 mock 用户） */
  user: User | null;
  /** 兴趣标签（本地缓存 + 云端同步，可含自定义标签） */
  interestTags: string[];
  /** 自定义标签字典（用户自建，未选中也要展示） */
  customTags: string[];
  setUser: (user: User) => void;
  /** 保存兴趣标签：本地即时生效，云端异步同步 */
  saveTags: (tags: string[], customTags?: string[]) => Promise<void>;
  /** 更新资料（昵称/头像）：云端成功后回写本地登录态 */
  updateProfile: (patch: { nickname?: string; avatarUrl?: string }) => Promise<void>;
  /** 合并旅行偏好档案进登录态（随 user 持久化；云端写入由页面直调 callFunction） */
  setTravelProfile: (profile: TravelProfile) => void;
  /** 更新身份分流、引导完成态与社交背景名片：云端成功后回写本地登录态 */
  updateSocialProfile: (payload: UpdateSocialProfilePayload) => Promise<User>;
  /** 确保已登录（静默登录，返回用户） */
  ensureLogin: () => Promise<User>;
}

export const useUserStore = create<UserState>()(
  persist(
    (set, get) => ({
      user: null,
      interestTags: [],
      customTags: [],

      setUser: (user) =>
        set({
          user,
          interestTags: user.interestTags || [],
          customTags: user.customTags || []
        }),

      saveTags: async (tags, customTags) => {
        set({ interestTags: tags, ...(customTags ? { customTags } : {}) });
        // 云端同步失败不阻塞本地
        try {
          await userApi.saveTags(tags, customTags);
        } catch (err) {
          console.warn('[userStore] 标签云同步失败:', err);
        }
      },

      updateProfile: async (patch) => {
        const user = await userApi.updateProfile({
          nickname: patch.nickname ?? get().user?.nickname ?? '',
          avatarUrl: patch.avatarUrl ?? get().user?.avatarUrl ?? ''
        });
        set({ user, interestTags: user.interestTags || get().interestTags });
      },

      setTravelProfile: (profile) => {
        const user = get().user;
        if (!user) return;
        // travelProfile 挂在 user 上，随 partialize 的 user 一并持久化
        set({ user: { ...user, travelProfile: profile } });
      },

      updateSocialProfile: async (payload) => {
        const user = await socialApi.updateSocialProfile(payload);
        set({
          user,
          interestTags: user.interestTags || get().interestTags,
          customTags: user.customTags || get().customTags
        });
        return user;
      },

      ensureLogin: async () => {
        const cached = get().user;
        if (cached) return cached;
        const user = await userApi.login();
        set({
          user,
          interestTags: user.interestTags || [],
          customTags: user.customTags || []
        });
        return user;
      }
    }),
    {
      name: 'travelbuddy_user',
      storage: createJSONStorage(() => ({
        getItem: (name: string) => {
          try {
            return Taro.getStorageSync(name) || null;
          } catch {
            return null;
          }
        },
        setItem: (name: string, value: string) => {
          try {
            Taro.setStorageSync(name, value);
          } catch {
            /* ignore */
          }
        },
        removeItem: (name: string) => {
          try {
            Taro.removeStorageSync(name);
          } catch {
            /* ignore */
          }
        }
      })),
      partialize: (state) => ({
        user: state.user,
        interestTags: state.interestTags,
        customTags: state.customTags
      })
    }
  )
);
