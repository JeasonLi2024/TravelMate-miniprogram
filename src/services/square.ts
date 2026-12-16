// ============================================
// 双圈搭子广场 & 身份/社交名片服务封装
// 入参统一 { action, payload }，H5 走 mock / weapp 走云函数
// ============================================
import { callFunction } from './cloud';
import type {
  CreateRecruitPayload,
  RecruitCategory,
  RecruitPost,
  RecruitScope,
  UpdateSocialProfilePayload,
  User,
  UserIdentity
} from '@/types';

export interface SquareListResult {
  list: RecruitPost[];
  counts: { campus: number; public: number };
  viewerIdentity: UserIdentity;
}

export interface SquareApplyResult {
  post: RecruitPost;
  joinedTripId: string | null;
}

export const squareApi = {
  /** 获取双圈搭子广场招募列表 */
  list: (params?: {
    scope?: RecruitScope;
    category?: RecruitCategory;
    keyword?: string;
    limit?: number;
  }) =>
    callFunction<SquareListResult>('square', {
      action: 'list',
      payload: params || {}
    }),

  /** 发布招募贴 */
  create: (payload: CreateRecruitPayload) =>
    callFunction<RecruitPost>('square', {
      action: 'create',
      payload
    }),

  /** 申请加入招募（若绑定行程则同步加入行程成员） */
  apply: (recruitId: string) =>
    callFunction<SquareApplyResult>('square', {
      action: 'apply',
      payload: { recruitId }
    }),

  /** 取消招募申请 */
  cancelApply: (recruitId: string) =>
    callFunction<RecruitPost>('square', {
      action: 'cancelApply',
      payload: { recruitId }
    }),

  /** 关闭自己发布的招募 */
  close: (recruitId: string) =>
    callFunction<RecruitPost>('square', {
      action: 'close',
      payload: { recruitId }
    })
};

export const socialApi = {
  /** 更新自主身份分流、引导完成态与社交背景名片 */
  updateSocialProfile: (payload: UpdateSocialProfilePayload) =>
    callFunction<User>('login', {
      action: 'updateSocialProfile',
      payload
    })
};
