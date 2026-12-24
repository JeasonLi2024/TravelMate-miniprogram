// ============================================
// 云函数调用封装：按 8 个函数分模块导出
// 入参统一 { action, payload }，H5 走 mock / weapp 走云函数
// ============================================
import { callFunction } from './cloud';
import type {
  User,
  Trip,
  Vote,
  VoteKind,
  VoteSelection,
  Recommendation,
  BlindBoxReveal,
  GuideData,
  Story,
  VideoPack,
  Checkin,
  TripStats,
  TripStatus,
  Checklist,
  ChecklistScene,
  ChecklistItem,
  Bill,
  BillCategory,
  Reminder,
  Forecast,
  City,
  TripPublicCard,
  PlanBPlan,
  AiUsageSummary,
  Booking,
  BookingKind,
  BookingVisibility,
  TripTask,
  ItemComment
} from '@/types';
import type { BlindboxConstraints, BlindboxRecord, MyBlindboxesResult } from '@/types/blindbox';
import type {
  ReportRecord,
  ReportReason,
  ReportStatus,
  ReportTargetType
} from '@/types/report';
import type { SubscribeTemplateKey } from '@/utils/subscribe';

// ---------- login：用户 ----------
export const userApi = {
  /** 静默登录（weapp 经 openid 免注册；H5 mock） */
  login: () => callFunction<User>('login'),
  /** 保存兴趣标签（tags：已选标签；customTags：自定义标签字典） */
  saveTags: (tags: string[], customTags?: string[]) =>
    callFunction<User>('login', {
      action: 'saveTags',
      payload: { tags, customTags: customTags || [] }
    }),
  /** 更新昵称头像 */
  updateProfile: (profile: { nickname: string; avatarUrl: string }) =>
    callFunction<User>('login', { action: 'updateProfile', payload: profile }),
  /** 订阅消息授权记账（用户 accept 后由 @/utils/subscribe 调用，仅 weapp） */
  recordSubscribe: (templates: SubscribeTemplateKey[]) =>
    callFunction<{ recorded: SubscribeTemplateKey[] }>('login', {
      action: 'recordSubscribe',
      payload: { templates }
    }),
  /** 拉黑用户（其打卡与位置不再出现在我的动态流和地图，R5 §5.6） */
  blockUser: (targetOpenid: string) =>
    callFunction<User>('login', { action: 'blockUser', payload: { targetOpenid } })
};

// ---------- trips：出行 ----------
export const tripApi = {
  createTrip: (payload: {
    title: string;
    startDate: string;
    endDate: string;
    destination: { city: string; name?: string; lat?: number; lng?: number };
    travelStyle?: 'self_drive' | 'car_free';
    sourceType?: 'manual' | 'recommendation' | 'blindbox' | 'template';
    sourceRefId?: string;
  }) => callFunction<Trip>('trips', { action: 'createTrip', payload }),
  listMyTrips: () => callFunction<Trip[]>('trips', { action: 'listMyTrips' }),
  getTrip: (tripId: string) =>
    callFunction<Trip>('trips', { action: 'getTrip', payload: { tripId } }),
  joinTrip: (tripId: string) =>
    callFunction<Trip>('trips', { action: 'joinTrip', payload: { tripId } }),
  startTrip: (tripId: string) =>
    callFunction<Trip>('trips', { action: 'startTrip', payload: { tripId } }),
  finishTrip: (tripId: string) =>
    callFunction<Trip>('trips', { action: 'finishTrip', payload: { tripId } }),
  /** 行中轻量位置汇报（「我到了这里」） */
  updateMyLocation: (tripId: string, lat: number, lng: number) =>
    callFunction<{ tripId: string; openid: string; updatedAt: string }>('trips', {
      action: 'updateMyLocation',
      payload: { tripId, lat, lng }
    }),
  /** 行程互评（结束后成员互评，沉淀靠谱档案） */
  rateTripmates: (
    tripId: string,
    ratings: { toOpenid: string; punctual: number; friendly: number; safety: number; comment?: string }[]
  ) =>
    callFunction<{ written: number; skipped: number }>('trips', {
      action: 'rateTripmates',
      payload: { tripId, ratings }
    }),
  /** 安全要素确认（出发前 48h 至出发日有效，幂等留痕） */
  confirmSafety: (tripId: string) =>
    callFunction<{ openids: string[]; already: boolean }>('trips', {
      action: 'confirmSafety',
      payload: { tripId }
    }),
  /** 透明卡（免登录脱敏只读，独立函数便于安全规则单独放行） */
  getTripPublicCard: (tripId: string) =>
    callFunction<TripPublicCard>('publiccard', {
      action: 'getTripPublicCard',
      payload: { tripId }
    }),
  /** 攻略确认写入：整组覆盖写入行程项 */
  writeItineraries: (payload: { tripId: string; guide: GuideData }) =>
    callFunction<{ written: number }>('trips', {
      action: 'writeItineraries',
      payload
    }),
  /** 投票胜出项写入行程（poiId/category 前端经坐标校准后传入，进攻略候选池） */
  writeVoteResult: (payload: {
    tripId: string;
    voteId: string;
    poiId?: string;
    category?: string;
    dayIndex?: number;
    timeSlot?: string;
  }) =>
    callFunction<{ written: number }>('trips', {
      action: 'writeVoteResult',
      payload
    }),
  /** 设置出行日期（日期投票结果落地；仅创建人，planning/voting 可改） */
  setDates: (payload: { tripId: string; dateStart: string; dateEnd: string }) =>
    callFunction<Trip>('trips', { action: 'setDates', payload }),
  /** 顺路排序：按提交顺序重写某日行程项 seq */
  reorderItinerary: (payload: {
    tripId: string;
    dayIndex: number;
    orderedIds: string[];
  }) =>
    callFunction<{ written: number }>('trips', {
      action: 'reorderItinerary',
      payload
    }),
  /** Plan B 发起投票（每条建议一个投票，≤3 条） */
  createPlanBVote: (payload: { tripId: string; planBId: string; pickedIndexes: number[] }) =>
    callFunction<{ already: boolean; created: number }>('trips', {
      action: 'createPlanBVote',
      payload
    }),
  /** Plan B 建议查询（最新一条，无则 null） */
  getPlanB: (tripId: string) =>
    callFunction<PlanBPlan | null>('trips', { action: 'getPlanB', payload: { tripId } }),
  /** 删除出行（软删除 30 天，仅创建人；行中删除需 confirmOngoing 二次确认） */
  deleteTrip: (tripId: string, confirmOngoing?: boolean) =>
    callFunction<Trip>('trips', {
      action: 'deleteTrip',
      payload: { tripId, confirmOngoing: confirmOngoing === true }
    }),
  /** 恢复出行（软删除 30 天内，仅创建人） */
  restoreTrip: (tripId: string) =>
    callFunction<Trip>('trips', { action: 'restoreTrip', payload: { tripId } })
};

// ---------- votes：投票 ----------
export const voteApi = {
  createVote: (payload: {
    tripId: string;
    title: string;
    kind?: VoteKind;
    options: {
      label: string;
      poiName?: string;
      lat?: number;
      lng?: number;
      dateStart?: string;
      dateEnd?: string;
    }[];
    maxVotesPerUser: number;
    deadline: string;
  }) => callFunction<Vote>('votes', { action: 'createVote', payload }),
  /** 投票：兼容旧的 optionIds（意向默认想去）与新的四向意向 selections（存在时优先） */
  castVote: (voteId: string, selection: string[] | VoteSelection[]) => {
    const isIds = selection.length === 0 || typeof selection[0] === 'string';
    // babel 对三元分支里的对象字面量可能报 Unexpected token，这里用 if/else
    if (isIds) {
      return callFunction<Vote>('votes', {
        action: 'castVote',
        payload: { voteId, optionIds: selection as string[] }
      });
    }
    return callFunction<Vote>('votes', {
      action: 'castVote',
      payload: { voteId, selections: selection as VoteSelection[] }
    });
  },
  /** 撤回我的全部选票（改票用） */
  withdrawVote: (voteId: string) =>
    callFunction<Vote>('votes', { action: 'withdrawVote', payload: { voteId } }),
  getVote: (voteId: string) =>
    callFunction<Vote>('votes', { action: 'getVote', payload: { voteId } }),
  /** 平票决断（创建人 24h 内） */
  resolveTie: (voteId: string, optionId: string) =>
    callFunction<Vote>('votes', {
      action: 'resolveTie',
      payload: { voteId, optionId }
    })
};

// ---------- ai：AI 能力 ----------
// 预留字段：weather（当日天气简述，如「大理 小雨 9~17°」）
// M4 起入参携带；规则版实现忽略，LLM 接入后用于天气感知推荐
export const aiApi = {
  /** 兴趣推荐（≤5 候选；refresh=true 跳过 24h 缓存重新生成，用于「换一批」） */
  recommend: (tags: string[], weather?: string, refresh?: boolean) =>
    callFunction<Recommendation>('ai', {
      action: 'recommend',
      payload: { tags, weather, refresh: refresh === true }
    }),
  /** 盲盒抽取：返回密封盲盒 ID（不含候选内容） */
  blindbox: (payload: {
    budget: string;
    days: number;
    season: string;
    departure: string;
    excludes: string[];
    weather?: string;
  }) =>
    callFunction<{ blindboxId: string; candidateCount: number }>('ai', {
      action: 'blindbox',
      payload
    }),
  /** 盲盒揭晓（R5-M2：随返回体回填 constraints，揭晓页不依赖路由参数） */
  reveal: (blindboxId: string) =>
    callFunction<BlindBoxReveal & { constraints?: BlindboxConstraints | null }>('ai', {
      action: 'reveal',
      payload: { blindboxId }
    }),
  /** 我的盲盒记录（全部：待开启严格密封 + 已揭晓含结果 + 今日剩余次数） */
  myBlindboxesInfo: () =>
    callFunction<MyBlindboxesResult>('ai', { action: 'myBlindboxes' }),
  /** 我的盲盒记录列表（兼容旧调用方） */
  myBlindboxes: async (): Promise<BlindboxRecord[]> => {
    const res = await callFunction<MyBlindboxesResult>('ai', { action: 'myBlindboxes' });
    return res.list || [];
  },
  /** 盲盒分享小程序码（base64；失败由调用方降级为无码分享卡） */
  getWxacode: () =>
    callFunction<{ base64: string }>('ai', { action: 'wxacode' }),
  /** 攻略生成（按天 × 时段结构化输出；支持搭子标签与天气注入） */
  guide: (payload: {
    destination: string;
    days: number;
    preferences: string[];
    budget: string;
    weather?: string;
    memberTags?: string[];
    weatherBrief?: string;
  }) => callFunction<GuideData>('ai', { action: 'guide', payload }),
  /** 攻略追问再生成（保留未涉及部分） */
  guideRefine: (payload: { previousGuide: GuideData; directive: string; destination?: string }) =>
    callFunction<GuideData>('ai', { action: 'guideRefine', payload }),
  /** 雨天 Plan B：室内替换建议（生成即落库 planb 集合） */
  planB: (payload: {
    tripId: string;
    destination: string;
    forecast: { date: string; text: string; tempMin: number; tempMax: number };
    itineraryBrief: string[];
  }) => callFunction<PlanBPlan>('ai', { action: 'planB', payload }),
  /** 照片故事生成（生成即落库，覆盖式） */
  story: (tripId: string) =>
    callFunction<Story>('ai', { action: 'story', payload: { tripId } }),
  /** 短视频素材包生成（生成即落库，覆盖式） */
  videopack: (tripId: string, durationTemplate = '30s') =>
    callFunction<VideoPack>('ai', {
      action: 'videopack',
      payload: { tripId, durationTemplate }
    }),
  /** AI 用量概览（极简管理页 §5.9，仅管理员；非管理员云端返回 403） */
  usageSummary: (payload: { days: 1 | 7 }) =>
    callFunction<AiUsageSummary>('ai', { action: 'usageSummary', payload })
};

// ---------- checkins：打卡 ----------
export const checkinApi = {
  /** 预分配打卡 ID（照片上传路径前缀） */
  allocId: () =>
    callFunction<{ checkinId: string }>('checkins', { action: 'allocId' }),
  createCheckin: (payload: {
    tripId: string;
    itineraryId?: string;
    poiName: string;
    lat: number;
    lng: number;
    freeCheckin: boolean;
    photos: string[];
    note?: string;
  }) =>
    callFunction<Checkin>('checkins', { action: 'createCheckin', payload }),
  updateCheckin: (payload: {
    checkinId: string;
    photos?: string[];
    note?: string;
  }) =>
    callFunction<Checkin>('checkins', { action: 'updateCheckin', payload }),
  /** 动态流：checkedAt 倒序 */
  listCheckins: (tripId: string, limit = 20) =>
    callFunction<Checkin[]>('checkins', {
      action: 'listCheckins',
      payload: { tripId, limit }
    })
};

// ---------- stats：统计 ----------
export const statsApi = {
  getTripStats: (tripId: string) =>
    callFunction<TripStats>('stats', { action: 'getTripStats', payload: { tripId } })
};

// ---------- stories：故事 ----------
export const storyApi = {
  getStory: (tripId: string) =>
    callFunction<Story | null>('stories', { action: 'getStory', payload: { tripId } }),
  saveStory: (story: Story) =>
    callFunction<Story>('stories', { action: 'saveStory', payload: { story } })
};

// ---------- videopacks：素材包 ----------
export const videopackApi = {
  getPack: (tripId: string) =>
    callFunction<VideoPack | null>('videopacks', {
      action: 'getPack',
      payload: { tripId }
    }),
  savePack: (pack: VideoPack) =>
    callFunction<VideoPack>('videopacks', { action: 'savePack', payload: { pack } })
};

// ---------- 打包清单（trips 云函数承载） ----------
export const checklistApi = {
  /** 我的清单（每人一份，tripId + openid 惟一） */
  getMy: (tripId: string) =>
    callFunction<Checklist | null>('trips', {
      action: 'getMyChecklist',
      payload: { tripId }
    }),
  /** 整单覆盖保存 */
  save: (payload: {
    tripId: string;
    scene: ChecklistScene;
    items: ChecklistItem[];
    generatedBy?: 'template' | 'llm';
  }) =>
    callFunction<Checklist>('trips', { action: 'saveChecklist', payload })
};

// ---------- 天气（weather 云函数） ----------
export const weatherApi = {
  /** 城市预报：city 传 {name} 或 {lat,lng}；服务端 3h 缓存 + 多供应商降级 */
  getForecast: (city: { name?: string; lat?: number; lng?: number }) =>
    callFunction<Forecast>('weather', { action: 'getForecast', payload: { city } }),
  /** 城市检索（GeoAPI，≤10 条） */
  searchCity: (keyword: string) =>
    callFunction<City[]>('weather', { action: 'searchCity', payload: { keyword } })
};

// ---------- AA 账本 ----------
export const billApi = {
  /** 记一笔（参与人默认全体，可裁剪） */
  add: (payload: {
    tripId: string;
    amount: number;
    title: string;
    category: BillCategory;
    involvedOpenids?: string[];
  }) => callFunction<Bill>('bills', { action: 'addBill', payload }),
  /** 流水列表（createdAt 倒序） */
  list: (tripId: string) =>
    callFunction<Bill[]>('bills', { action: 'listBills', payload: { tripId } }),
  /** 删除（仅付款人本人） */
  delete: (billId: string) =>
    callFunction<{ deleted: string }>('bills', {
      action: 'deleteBill',
      payload: { billId }
    })
};

// ---------- 站内提醒（trips 云函数承载） ----------
export const reminderApi = {
  /** 已触发（fireAt <= now）的提醒列表 */
  list: (tripId?: string) =>
    callFunction<Reminder[]>('trips', {
      action: 'listReminders',
      payload: tripId ? { tripId } : {}
    }),
  /** 标记已读（全部 / 按行程 / 按 id 列表） */
  markRead: (payload?: { tripId?: string; ids?: string[] }) =>
    callFunction<{ done: boolean }>('trips', {
      action: 'markRemindersRead',
      payload: payload || {}
    })
};

// ---------- 举报（reports 云函数；管理端接口供极简管理页调用） ----------
export const reportApi = {
  /** 提交举报（status 固定 pending，目标存在性由服务端校验） */
  createReport: (payload: {
    targetType: ReportTargetType;
    targetId: string;
    tripId?: string;
    reason: ReportReason;
    detail?: string;
  }) => callFunction<ReportRecord>('reports', { action: 'createReport', payload }),
  /** 举报列表（仅管理员，非管理员返回 403） */
  listReports: (status: ReportStatus = 'pending', page = 1) =>
    callFunction<{ list: ReportRecord[]; total: number; page: number }>('reports', {
      action: 'listReports',
      payload: { status, page }
    }),
  /** 处理举报（仅管理员；hideContent 为 true 时下架打卡/评论目标） */
  resolveReport: (reportId: string, decision: 'handled' | 'dismissed', hideContent?: boolean) =>
    callFunction<ReportRecord>('reports', {
      action: 'resolveReport',
      payload: { reportId, decision, hideContent: hideContent === true }
    })
};

// ---------- 预约与票据卡片（trips 云函数承载，R5 §6.2 G-20） ----------
export const bookingApi = {
  /** 新增预订/票据（photos：weapp 传云存储 fileID，H5 传本地路径） */
  addBooking: (payload: {
    tripId: string;
    kind: BookingKind;
    title: string;
    /** 统一 'YYYY-MM-DD HH:mm' */
    startAt: string;
    endAt?: string;
    confirmCode?: string;
    address?: string;
    poiName?: string;
    lat?: number;
    lng?: number;
    photos?: string[];
    note?: string;
    visibility: BookingVisibility;
  }) => callFunction<Booking>('trips', { action: 'addBooking', payload }),
  /** 列表（startAt 升序；visibility='self' 仅创建人可见，服务端过滤） */
  listBookings: (tripId: string) =>
    callFunction<Booking[]>('trips', { action: 'listBookings', payload: { tripId } }),
  /** 删除（仅本人） */
  deleteBooking: (bookingId: string) =>
    callFunction<{ deleted: string }>('trips', {
      action: 'deleteBooking',
      payload: { bookingId }
    })
};

// ---------- 任务分工（trips 云函数承载，R5 §6.3 G-22） ----------
export const taskApi = {
  /** 任务列表（创建时间倒序由服务端保证） */
  listTasks: (tripId: string) =>
    callFunction<TripTask[]>('trips', { action: 'listTasks', payload: { tripId } }),
  /** 新建任务（可同时指派与设置截止） */
  addTask: (payload: {
    tripId: string;
    title: string;
    assigneeOpenid?: string;
    dueAt?: string;
  }) => callFunction<TripTask>('trips', { action: 'addTask', payload }),
  /** 指派给成员（被指派者收到站内提醒） */
  assignTask: (taskId: string, assigneeOpenid: string) =>
    callFunction<TripTask>('trips', {
      action: 'assignTask',
      payload: { taskId, assigneeOpenid }
    }),
  /** 完成 / 重开任务 */
  toggleTask: (taskId: string, done: boolean) =>
    callFunction<TripTask>('trips', { action: 'toggleTask', payload: { taskId, done } })
};

// ---------- 点位评论（trips 云函数承载，R5 §6.3 G-22；提交前经内容安全审核） ----------
export const commentApi = {
  /** 评论列表（createdAt 升序；未过审的隐藏评论不含在内） */
  listComments: (itineraryId: string) =>
    callFunction<ItemComment[]>('trips', {
      action: 'listComments',
      payload: { itineraryId }
    }),
  /** 提交评论 */
  addComment: (payload: { tripId: string; itineraryId: string; text: string }) =>
    callFunction<ItemComment>('trips', { action: 'addComment', payload }),
  /** 删除（仅作者本人） */
  deleteComment: (commentId: string) =>
    callFunction<{ deleted: string }>('trips', {
      action: 'deleteComment',
      payload: { commentId }
    })
};

/** 打卡进度统计（timeline 用）：按行程项聚合 */
export interface CheckinProgress {
  total: number;
  done: number;
}

export type { TripStatus };
