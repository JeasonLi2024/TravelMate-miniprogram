// ============================================
// 《轻行搭子》全量业务类型定义
// 与云函数返回格式、mock 数据保持一致
// ============================================

/** 出行状态机：planning → voting → ongoing → finished */
export type TripStatus = 'planning' | 'voting' | 'ongoing' | 'finished';

/** 行程时段 */
export type TimeSlot = 'morning' | 'afternoon' | 'evening';

/** 点位类型 */
export type PoiType = 'sight' | 'food' | 'transport' | 'hotel';

/** 投票状态 */
export type VoteStatus = 'open' | 'closed';

/** 用户 */
export interface User {
  _id: string;
  _openid: string;
  nickname: string;
  avatarUrl: string;
  interestTags: string[];
  /** 自定义标签字典（用户自建，未选中也要展示；可能缺省） */
  customTags?: string[];
  createdAt: string;
  /** 靠谱档案（互评聚合，可能缺省） */
  trustProfile?: TrustProfile;
  /** 订阅消息授权记账（逻辑模板键 → 剩余可推送次数；可能缺省） */
  subscribe?: Partial<Record<'tripRemind' | 'voteClosed', { count: number; updatedAt: string }>>;
  /** 旅行偏好档案（可能缺省，R5 §5.5） */
  travelProfile?: TravelProfile;
  /** 用户自主选择的身份分类（Stage 4 自主分流，无官方核验） */
  identity?: UserIdentity;
  /** 是否已完成首次 3 步身份引导（含「暂不设置」跳过标记） */
  onboardingDone?: boolean;
  /** 个人社交参考名片（高校/常住城/作息/MBTI） */
  socialProfile?: SocialProfile;
  /** 隐私控制开关 */
  privacy?: PrivacySettings;
  /** 黑名单 openid 列表（可能缺省；上限 100，R5 §5.6） */
  blockedOpenids?: string[];
}

/** 旅行节奏 */
export type TravelPace = 'relaxed' | 'moderate' | 'intense';

/** 同行构成（出发前体检阈值用；含校园室友/社团模式） */
export type TravelCompanion =
  | 'solo'
  | 'couple'
  | 'family_kids'
  | 'family_elder'
  | 'friends'
  | 'roommates'
  | 'club';

/** 旅行偏好档案（users.travelProfile，R5 §5.5；攻略/盲盒/推荐默认带入） */
export interface TravelProfile {
  /** 节奏 */
  pace: TravelPace;
  /** 预算档位（BUDGET_LEVELS.label） */
  budgetLevel: string;
  /** 出行方式 */
  travelStyle: TravelStyle;
  /** 同行构成（可不选；可能缺省） */
  companion?: TravelCompanion;
  /** 高校/常驻出发城市（可选，盲盒与攻略默认带入） */
  campusCity?: string;
  /** 是否持学生证（可选，缺省 true，景区/车票优惠提示用） */
  hasStudentId?: boolean;
  /** 宿舍门禁时间（可选：'none' | '22:30' | '23:00' | '23:30'） */
  dormCurfew?: string;
  /** 饮食偏好/禁忌（短文本，最多 10 项、每项 12 字） */
  dietary: string[];
  /** 排除项（复用 BLINDBOX_EXCLUDES） */
  avoid: string[];
  /** 最近保存时间 */
  updatedAt: string;
}

/** 出行目的地 */
export interface TripDestination {
  city: string;
  name: string;
  lat?: number;
  lng?: number;
}

/** 出行成员明细（详情附带） */
export interface TripMember {
  openid: string;
  nickname: string;
  avatarUrl?: string;
  isCreator?: boolean;
  /** 兴趣标签（攻略偏好融合用） */
  interestTags?: string[];
  /** 靠谱档案（可能缺省） */
  trustProfile?: TrustProfile;
  /** 成员身份（用于昵称右侧统一展示教育图标） */
  identity?: UserIdentity;
  /** 高校名称或脱敏展示（尊重 hideSchoolFull 隐私设置） */
  university?: string;
  /** 常住城/高校所在城市 */
  homeCity?: string;
  /** 作息偏好 */
  sleepStyle?: SleepStyle;
  /** MBTI（可选） */
  mbti?: string;
}

// ============ 搭子信任与安全层 ============

/** 靠谱档案（users.trustProfile 聚合值） */
export interface TrustProfile {
  /** 参与且已结束的行程数 */
  completedTrips?: number;
  /** 最近一次行程结束时间 */
  lastTripAt?: string;
  /** 加入平台时间（缺省回退 createdAt） */
  joinedAt?: string;
  /** 互评聚合：sum=三维得分累加，count=维度条数（count=3×互评条数） */
  ratings?: { sum: number; count: number };
}

/** 互评三维度（1-5 整数） */
export interface RatingDims {
  /** 准点靠谱 */
  punctual: number;
  /** 好相处 */
  friendly: number;
  /** 安全意识 */
  safety: number;
}

/** 单条互评提交项 */
export interface TripRatingItem extends RatingDims {
  toOpenid: string;
  comment?: string;
}

/** 成员互评聚合摘要（getTrip 附带，key=openid） */
export interface MemberRatingSummary {
  /** 互评条数 */
  count: number;
  punctual: number;
  friendly: number;
  safety: number;
  /** 三维均分的均值，1 位小数 */
  avgStar: number;
}

/** 透明卡成员信誉摘要（脱敏，无 openid） */
export interface PublicCardMember {
  nickname: string;
  avatarUrl: string;
  /** 总均分（null = 新搭子/暂无评价，不展示星级） */
  star: number | null;
  completedTrips: number;
  isNewcomer: boolean;
}

/** 行程透明卡（免登录脱敏只读，设计文档 §4/§8） */
export interface TripPublicCard {
  title: string;
  startDate: string;
  endDate: string;
  destination: { city?: string; name?: string };
  status: TripStatus;
  sourceType?: Trip['sourceType'];
  sourceRefId?: string;
  dayProgress: { day: number; total: number };
  checkinCount: number;
  photoCount: number;
  members: PublicCardMember[];
  /** 目的地天气（weather 不可用时为 null，应急条省略天气格） */
  weather: { text: string; tempMin: number; tempMax: number } | null;
  emergency: { consular: string; police: string; medical: string; fire: string };
}

/** 行程级出行方式（两派；路段级方式由系统按实际路线时长细分） */
export type TravelStyle = 'self_drive' | 'car_free';

// ============ 出发前体检（R5 §6.4「行程判官」，端侧规则引擎产出） ============

/** 体检维度 */
export type TripCheckDimension =
  | 'strength'
  | 'commute'
  | 'time'
  | 'budget'
  | 'booking'
  | 'weather';

/** 问题严重度：warn 提醒调整 / fail 必须调整 / remind 备忘 */
export type TripCheckSeverity = 'warn' | 'fail' | 'remind';

/** 单条体检问题（带 dayIndex / poiName 定位到那天） */
export interface TripCheckIssue {
  dimension: TripCheckDimension;
  severity: TripCheckSeverity;
  dayIndex?: number;
  poiName?: string;
  /** ≤120 字 */
  message: string;
}

/** 体检报告（trips.checkReport；纯端侧计算，不产生 LLM 调用） */
export interface TripCheckReport {
  /** 0-100：100 − 8×warn − 20×fail − 3×remind（下限 0） */
  score: number;
  issues: TripCheckIssue[];
  checkedAt: string;
  /** 各维度剩余分（100 − 该维度扣分，下限 0；纯 CSS 条形渲染用） */
  dimensionScores: Record<TripCheckDimension, number>;
}

/** 出行（核心实体） */
export interface Trip {
  _id: string;
  title: string;
  creatorOpenid: string;
  creatorNickname?: string;
  memberOpenids: string[];
  memberCount?: number;
  memberAvatars?: string[];
  startDate: string;
  endDate: string;
  destination: TripDestination;
  status: TripStatus;
  /** 出行方式（缺省 car_free；影响 AI 分区约束与地图路段判定） */
  travelStyle?: TravelStyle;
  sourceType?: 'manual' | 'recommendation' | 'blindbox' | 'template';
  sourceRefId?: string;
  createdAt: string;
  updatedAt: string;
  /** 详情附带 */
  itineraries?: ItineraryItem[];
  votes?: Vote[];
  members?: TripMember[];
  /** 成员轻量位置汇报（行中「我到了」） */
  memberLocations?: Record<string, MemberLocation>;
  /** 成员位置隐私三态（key=openid，R5 §5.7；缺省 exact） */
  memberPrivacy?: Record<string, MemberPrivacy>;
  /** 成员互评聚合摘要（key=openid，getTrip 附带） */
  ratingSummaries?: Record<string, MemberRatingSummary>;
  /** 当前查看者已互评的成员 openid 列表（getTrip 附带） */
  myRatedOpenids?: string[];
  /** 安全要素确认留痕 */
  safetyConfirm?: { openids: string[]; updatedAt?: string };
  /** 软删除时间（缺省 = 未删除；30 天内创建人可恢复，R5 §5.6） */
  deletedAt?: string;
  /** 最近一次出发前体检报告（缺省 = 未体检，R5 §6.4） */
  checkReport?: TripCheckReport;
}

/** 推荐候选目的地卡片 */
export interface DestinationCandidate {
  name: string;
  city: string;
  region: string;
  matchScore: number;
  reason: string;
  bestSeason: string;
  tags: string[];
}

/** 推荐会话 */
export interface Recommendation {
  _id: string;
  inputTags: string[];
  results: DestinationCandidate[];
  cached: boolean;
  createdAt: string;
}

/** 盲盒约束 */
export interface BlindBoxConstraints {
  budget: string;
  days: number;
  season: string;
  departure: string;
  excludes: string[];
}

/** 盲盒密封结果（揭晓前） */
export interface BlindBox {
  _id: string;
  constraints: BlindBoxConstraints;
  revealed: boolean;
  createdAt: string;
}

/** 盲盒揭晓结果 */
export interface BlindBoxReveal {
  _id: string;
  city: string;
  teaser: string;
  highlights: string[];
}

/** 投票类型：地点选项 / 日期段（缺省按 option 处理，兼容存量） */
export type VoteKind = 'option' | 'date';

/** 四向意向：超级想去 2 / 想去 1 / 不想 -1 / 不参与 -2（缺省 1，兼容存量明细） */
export type VoteIntent = 2 | 1 | -1 | -2;

/** 投票提交明细（selections 形态，替代旧的 optionIds） */
export interface VoteSelection {
  optionId: string;
  intent: VoteIntent;
}

/** 投票选项 */
export interface VoteOption {
  id: string;
  label: string;
  poiName?: string;
  lat?: number;
  lng?: number;
  /** 日期段起止（kind='date' 时有效，'YYYY-MM-DD'） */
  dateStart?: string;
  dateEnd?: string;
  /** 意向分：该选项全部明细 intent 之和 */
  intentScore?: number;
  voteCount: number;
}

/** 日期可用性网格的一行成员（intents 键为 optionId，未表态的选项无键） */
export interface VoteMemberIntent {
  openid: string;
  nickname: string;
  intents: Record<string, VoteIntent>;
}

/** 投票 */
export interface Vote {
  _id: string;
  tripId: string;
  title: string;
  options: VoteOption[];
  maxVotesPerUser: number;
  deadline: string;
  status: VoteStatus;
  /** 投票类型（缺省 option） */
  kind?: VoteKind;
  resultOptionId?: string;
  tieBreaker?: 'creator' | 'random';
  /** 日期投票结果段（kind='date' 落锁写入；意向分并列时为空串待决断） */
  resultDateStart?: string;
  resultDateEnd?: string;
  /** 平票参考备注（票数相同且意向分可分高下时写入） */
  tieBreakNote?: string;
  /** 落锁时间 */
  closedAt?: string;
  createdBy: string;
  createdAt: string;
  /** 我投的选项 id 列表（限票内） */
  myOptionIds: string[];
  /** 我的意向（optionId → intent；存量明细视为 1） */
  myIntents?: Record<string, VoteIntent>;
  /** 日期可用性网格（kind='date' 时返回） */
  memberIntents?: VoteMemberIntent[];
  /** 发起人昵称 */
  creatorNickname?: string;
}

/** 行程项（打卡最小单元） */
export interface ItineraryItem {
  _id: string;
  tripId: string;
  dayIndex: number;
  timeSlot: TimeSlot;
  seq: number;
  poiName: string;
  poiType: PoiType;
  /** 地图 POI id（校准回写，S7） */
  poiId?: string;
  /** 分类名 / 区县 adcode / 接地标记（候选池选点式生成，S8） */
  category?: string;
  adcode?: string;
  grounded?: boolean;
  lat?: number;
  lng?: number;
  estMinutes: number;
  note?: string;
  /** 预算备注（如「约 180 元」；攻略写入时随项落库，体检预算规则解析用） */
  costEstimate?: string;
  fromVoteId?: string;
  checkedInOpenids: string[];
  /** 已打卡成员头像（展示用） */
  checkedInAvatars?: string[];
}

/** 打卡 */
export interface Checkin {
  _id: string;
  tripId: string;
  _openid: string;
  itineraryId?: string;
  poiName: string;
  lat: number;
  lng: number;
  freeCheckin: boolean;
  photos: string[];
  photoUrls?: string[];
  note?: string;
  checkedAt: string;
  createdAt: string;
  nickname?: string;
  avatarUrl?: string;
}

/** 统计 - POI 停留排行项 */
export interface PoiStayItem {
  poiName: string;
  minutes: number;
  photoCount: number;
}

/** 耗时统计 */
export interface TripStats {
  tripId: string;
  days: number;
  checkinCount: number;
  photoCount: number;
  totalStayMinutes: number;
  mileageKm: number;
  poiRanking: PoiStayItem[];
  checkins: Checkin[];
}

/** 故事章节 */
export interface StoryChapter {
  dayIndex: number;
  date: string;
  title: string;
  content: string;
  photoFileIds: string[];
  photoUrls: string[];
  locationNames: string[];
}

/** 照片故事 */
export interface Story {
  _id: string;
  tripId: string;
  chapters: StoryChapter[];
  model: string;
  createdAt: string;
}

/** 分镜镜头 */
export interface StoryboardShot {
  shotId: string;
  photoRef: string;
  photoUrl?: string;
  durationSec: number;
  caption: string;
  transition: string;
  filter: string;
}

/** BGM 推荐 */
export interface BgmRecommend {
  mood: string;
  bpm: string;
  styleTags: string[];
  tracks: string[];
}

/** 短视频素材包 */
export interface VideoPack {
  _id: string;
  tripId: string;
  durationTemplate: string;
  storyboard: StoryboardShot[];
  bgm: BgmRecommend;
  script: { open: string; ending: string };
  createdAt: string;
}

/** 攻略点位 */
export interface GuideItem {
  poiName: string;
  type: PoiType;
  estMinutes: number;
  costEstimate: string;
  note?: string;
  /** 地图校验用搜索词（缺省 = poiName） */
  poiQuery?: string;
  /** 地图 POI id（校准/候选选中后回写；候选池选点式生成的接地标记） */
  poiId?: string;
  /** 分类名（候选池接地时回填） */
  category?: string;
  /** 区县 adcode（候选池接地时回填） */
  adcode?: string;
  /** true = 来自候选池的真实点位；false = LLM 新增（如餐食），坐标由输入提示补全（S8） */
  grounded?: boolean;
  /** LLM 输出坐标（前端混合校验后可能被腾讯地图坐标替换） */
  lat?: number;
  lng?: number;
}

/** 攻略时段 */
export interface GuideSlot {
  timeSlot: TimeSlot;
  items: GuideItem[];
}

/** 攻略天 */
export interface GuideDay {
  dayIndex: number;
  slots: GuideSlot[];
  /** 当日天气小贴士（LLM 结合天气注入生成） */
  weatherNote?: string;
  /** 当日地理分区（区县接地，S5） */
  area?: { adcode: string; name: string };
  /** 当日移动摘要（可达性校验产出） */
  travelSummary?: { totalMinutes: number; modes: string[]; estimated: boolean };
  /** 当日地理违规明细（程序化校验产出，草稿页标出） */
  geoViolations?: string[];
}

/** 攻略数据（LLM 结构化输出） */
export interface GuideData {
  days: GuideDay[];
  budgetSummary: string;
  tips: string[];
  /** 出行方式（生成入参回填） */
  travelStyle?: TravelStyle;
  /** 地理校验质量摘要（violations 前后计数与说明） */
  quality?: { violationsBefore: number; violationsAfter: number; notes: string[] };
}

/** 打包清单场景 */
export type ChecklistScene =
  | '亲子'
  | '徒步'
  | '城市'
  | '海岛'
  | '冬雪'
  | '毕业旅行'
  | '社团团建'
  | '周末轻装';

/** 打包清单分类 */
export type ChecklistCategory = '证件' | '衣物' | '数码' | '洗护' | '药品' | '其他';

/** 打包清单条目 */
export interface ChecklistItem {
  id: string;
  name: string;
  category: ChecklistCategory;
  checked: boolean;
}

/** 打包清单（每人一份，tripId + openid 惟一） */
export interface Checklist {
  _id: string;
  tripId: string;
  ownerOpenid: string;
  scene: ChecklistScene;
  items: ChecklistItem[];
  generatedBy: 'template' | 'llm';
  updatedAt: string;
}

/** AA 账单类别 */
export type BillCategory = '餐饮' | '住宿' | '交通' | '门票' | '其他';

/** AA 账单 */
export interface Bill {
  _id: string;
  tripId: string;
  payerOpenid: string;
  payerNickname: string;
  payerAvatar?: string;
  amount: number;
  title: string;
  category: BillCategory;
  involvedOpenids: string[];
  createdAt: string;
}

/** 提醒类型 */
export type ReminderType =
  | 'trip_start'
  | 'trip_end'
  | 'vote_deadline'
  | 'itinerary_slot'
  | 'safety_confirm'
  | 'plan_b'
  | 'recruit_apply'
  | 'recruit_approved'
  | 'recruit_rejected';

/** 站内提醒 */
export interface Reminder {
  _id: string;
  tripId: string;
  type: ReminderType;
  title: string;
  fireAt: string;
  targetOpenids: string[];
  readBy: string[];
  /** 搭子广场提醒跳转参数（可选） */
  recruitId?: string;
  recruitScope?: RecruitScope;
  createdAt?: string;
}

/** Plan B 单条替换建议（雨天室内替代，LLM 生成） */
export interface PlanBSuggestion {
  dayIndex: number;
  timeSlot: TimeSlot;
  seq: number;
  originalPoi: string;
  suggestPoi: string;
  /** 60 字内替换理由 */
  reason: string;
  /** 地图校验用搜索词 */
  poiQuery: string;
  lat?: number;
  lng?: number;
}

/** Plan B 建议（reminder_scan 雨天检测生成，planb 集合） */
export interface PlanBPlan {
  _id: string;
  tripId: string;
  forecast: { date: string; text: string; tempMin: number; tempMax: number };
  suggestions: PlanBSuggestion[];
  createdAt: string;
}

// ============ 地图 × 天气拓展 ============

/** 单日天气（provider 统一结构） */
export interface ForecastDay {
  /** 日期 YYYY-MM-DD */
  date: string;
  /** 白天天气文案，如「小雨」「多云」 */
  text: string;
  /** 天气图标码（和风 icon code） */
  icon?: string;
  tempMax: number;
  tempMin: number;
  /** 风向，如「东南风」 */
  windDir?: string;
  /** 风力等级 */
  windScale?: number;
  /** 湿度 % */
  humidity?: number;
  /** 降水量 mm */
  precip?: number;
}

/** 天气预报（多供应商统一结构，weathercache.forecast） */
export interface Forecast {
  /** 来源 provider：qweather / caiyun / amapWeather */
  provider: string;
  city: {
    name: string;
    province?: string;
    country?: string;
  };
  updatedAt: string;
  days: ForecastDay[];
  /** 命中缓存标记 */
  fromCache?: boolean;
}

/** 统一搜索候选（校准搜索框 / 候选列表；双源映射到同一结构） */
export interface SearchCandidate {
  id: string;
  title: string;
  address: string;
  lat: number;
  lng: number;
  /** 分类名（如「旅游景点:国家级景点」） */
  category?: string;
  /** 分类编码 */
  categoryCode?: string;
  adcode?: string;
  /** 区县名 */
  district?: string;
  /** 距参考点距离（米；周边/带定位点的搜索返回） */
  distanceM?: number;
}

/** 城市检索结果 */
export interface City {
  id: string;
  name: string;
  province?: string;
  country?: string;
  lat?: number;
  lng?: number;
}

/** 区县信息（行政区划接地，S5） */
export interface DistrictInfo {
  adcode: string;
  name: string;
  lat: number;
  lng: number;
}

/** 城市地理上下文（区县列表 + 中心点；高德备源时 districts 可为空） */
export interface CityGeoContext {
  adcode: string;
  center: { lat: number; lng: number };
  districts: DistrictInfo[];
}

/** 成员轻量位置汇报（trips.memberLocations.<openid>） */
export interface MemberLocation {
  lat: number;
  lng: number;
  updatedAt: string;
}

/** 成员位置隐私（trips.memberPrivacy.<openid>，R5 §5.7） */
export interface MemberPrivacy {
  mode: 'exact' | 'approx' | 'hidden';
  /** 仅 hidden 模式存在：服务端生成的 now + 24h */
  hiddenUntil?: string;
}

/** 云函数统一返回 */
export interface CloudResult<T = any> {
  code: number;
  message: string;
  data: T;
}

// ============================================
// AI 用量概览（极简管理页 §5.9；ai.usageSummary 仅管理员）
// ============================================

/** 按动作聚合（top 8，按次数降序） */
export interface AiUsageActionStat {
  action: string;
  count: number;
  costFen: number;
}

/** 用量用户（openid 脱敏，仅后 4 位；top 10，按次数降序） */
export interface AiUsageUserStat {
  openidMasked: string;
  count: number;
  costFen: number;
}

/** AI 用量概览（近 N 个北京自然日；costFen 为估算费用，单位分） */
export interface AiUsageSummary {
  days: 1 | 7;
  calls: number;
  okCount: number;
  failCount: number;
  costFen: number;
  /** 日预算（分，AI_DAILY_BUDGET_FEN 环境变量配置时才有） */
  budgetFen?: number;
  byAction: AiUsageActionStat[];
  topUsers: AiUsageUserStat[];
}

// ============================================
// 预约与票据卡片（R5 §6.2 G-20）· 任务分工与点位评论（R5 §6.3 G-22）
// 均由 trips 云函数承载（shared contract：addBooking / listBookings / deleteBooking、
// addTask / assignTask / toggleTask、addComment / listComments / deleteComment）
// ============================================

/** 票据类别：住宿 / 交通 / 门票 */
export type BookingKind = 'hotel' | 'transport' | 'ticket';

/** 预订可见性：all 全体成员可见 / self 仅自己可见（服务端过滤） */
export type BookingVisibility = 'all' | 'self';

/** 预约与票据卡片（bookings 集合） */
export interface Booking {
  _id: string;
  tripId: string;
  _openid: string;
  kind: BookingKind;
  title: string;
  /** 开始时间，统一 'YYYY-MM-DD HH:mm' */
  startAt: string;
  /** 结束时间（住宿退房 / 交通到达；缺省 = 无） */
  endAt?: string;
  /** 确认号 / 订单号 */
  confirmCode?: string;
  address?: string;
  /** 关联地点名（可选） */
  poiName?: string;
  lat?: number;
  lng?: number;
  /** 订单截图（weapp 为云存储 fileID，H5 为本地路径） */
  photos: string[];
  note?: string;
  visibility: BookingVisibility;
  createdAt: string;
}

/** 分工任务（trip_tasks 集合，R5 §6.3） */
export interface TripTask {
  _id: string;
  tripId: string;
  title: string;
  /** 被指派成员（缺省 = 未指派） */
  assigneeOpenid?: string;
  /** 截止时间（缺省 = 无） */
  dueAt?: string;
  done: boolean;
  doneAt?: string;
  createdBy: string;
  createdAt: string;
}

/** 点位评论（item_comments 集合，R5 §6.3；提交前经内容安全审核） */
export interface ItemComment {
  _id: string;
  tripId: string;
  itineraryId: string;
  _openid: string;
  /** 评论正文（≤100 字） */
  text: string;
  createdAt: string;
  nickname?: string;
  avatarUrl?: string;
}

// ============================================
// Stage 4：身份分流 × 双圈搭子广场契约（campus-social-square）
// ============================================

/** 用户身份：大学生 / 社会大众（纯自主选择，不接入学信或虚假认证） */
export type UserIdentity = 'student' | 'public';

/** 作息习惯 */
export type SleepStyle = 'early' | 'balanced' | 'late';

/** 搭子广场圈层：校内圈 / 社会圈 */
export type RecruitScope = 'campus' | 'public';

/** 招募分类：拼车 / 拼房 / 旅游招伴 */
export type RecruitCategory = 'carpool' | 'room' | 'trip';

/** 拼房性别契约：仅限同性 / 同校同性 / 不限或异性 */
export type RoomGenderRule = 'same_gender' | 'campus_same_gender' | 'any';

/** 招募状态 */
export type RecruitStatus = 'open' | 'full' | 'closed';

/** 联系方式渠道（不做站内聊天，审核通过后双方互见） */
export type ContactChannel = 'wechat' | 'qq' | 'email';

/** 招募联系方式 */
export interface RecruitContact {
  channel: ContactChannel;
  value: string;
  note?: string;
}

/** 当前用户对某条招募的申请状态 */
export type RecruitApplyStatus = 'none' | 'pending' | 'approved' | 'rejected';

/** 发起人可见的申请记录视图（严格剥离 openid，使用不可逆 applicantId） */
export interface RecruitApplicationView {
  applicantId: string;
  status: 'pending' | 'approved' | 'rejected';
  intro: string;
  contact?: RecruitContact;
  nickname: string;
  avatarUrl?: string;
  identity: UserIdentity;
  schoolDisplay?: string;
  homeCity?: string;
  gradeOrRole?: string;
  sleepStyle?: SleepStyle;
  mbti?: string;
  createdAt: string;
  reviewedAt?: string;
}

/** 个人社交背景名片（users.socialProfile） */
export interface SocialProfile {
  /** 高校名称（student 选填） */
  university?: string;
  /** 常住城或高校所在城市 */
  homeCity?: string;
  /** 年级或职业/身份描述（非「在校生」固定词） */
  gradeOrRole?: string;
  /** 作息习惯 */
  sleepStyle?: SleepStyle;
  /** MBTI 四字母（可选） */
  mbti?: string;
}

/** 隐私控制设置（users.privacy） */
export interface PrivacySettings {
  /** 隐藏精确校名全称（对外脱敏为「{city}高校」） */
  hideSchoolFull?: boolean;
  /** 仅同队可见详细背景（保留，默认 false） */
  teammatesOnly?: boolean;
}

/** 招募作者只读快照（列表直出，支持昵称右侧教育图标与契合度计算；已脱敏剥离 openid） */
export interface RecruitAuthorSnapshot {
  openid?: string;
  nickname: string;
  avatarUrl?: string;
  identity?: UserIdentity;
  schoolDisplay?: string;
  homeCity?: string;
  gradeOrRole?: string;
  sleepStyle?: SleepStyle;
  mbti?: string;
  interestTags?: string[];
  budgetLevel?: string;
  trustProfile?: TrustProfile;
}

/** 搭子广场招募帖（recruits 集合；列表返回已剥离隐私 openid 并附带派生状态） */
export interface RecruitPost {
  _id: string;
  _openid?: string;
  scope: RecruitScope;
  category: RecruitCategory;
  title: string;
  routeText: string;
  dateText: string;
  needSpots: number;
  joinedCount: number;
  budgetText?: string;
  roomGenderRule?: RoomGenderRule;
  habitTags: string[];
  safetyAgreed: boolean;
  tripId?: string;
  applicantOpenids?: string[];
  /** 当前浏览者是否为发起人（服务端/Mock 派生，避免下发原始 _openid） */
  isMine?: boolean;
  /** 当前浏览者是否已申请（pending 或 approved） */
  hasApplied?: boolean;
  /** 当前浏览者的申请状态（none / pending / approved / rejected） */
  myApplyStatus?: RecruitApplyStatus;
  /** 待审核人数（仅发起人下发） */
  pendingCount?: number;
  /** 发起人是否留有联系方式（未通过前仅提示存在，不泄露具体号码） */
  hasAuthorContact?: boolean;
  /** 解锁后的发起人联系方式（仅发起人本人或已通过申请者可见） */
  unlockedAuthorContact?: RecruitContact;
  /** 申请者列表（仅发起人可见，已剥离 openid） */
  applications?: RecruitApplicationView[];
  status: RecruitStatus;
  authorSnapshot: RecruitAuthorSnapshot;
  /** 非学生查看校内圈时服务端脱敏标志 */
  maskedForPublic?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** login.updateSocialProfile 入参 */
export interface UpdateSocialProfilePayload {
  identity: UserIdentity;
  onboardingDone?: boolean;
  socialProfile?: SocialProfile;
  privacy?: PrivacySettings;
}

/** square.create 入参 */
export interface CreateRecruitPayload {
  scope?: RecruitScope;
  category: RecruitCategory;
  title: string;
  routeText: string;
  dateText: string;
  needSpots: number;
  budgetText?: string;
  roomGenderRule?: RoomGenderRule;
  habitTags?: string[];
  safetyAgreed: boolean;
  tripId?: string;
  authorContact?: RecruitContact;
}
