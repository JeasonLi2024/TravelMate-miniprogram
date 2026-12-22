// ============================================
// 全局常量：兴趣标签库、季节、预算档位、业务限制
// ============================================
import type { IconName } from '../components/Icon/icons';

/** 兴趣标签库（≥10 项，图标走 Icon 组件——AGENTS 1.4 禁 emoji） */
export const INTEREST_TAGS: { label: string; icon: IconName }[] = [
  { label: '自然风光', icon: 'mountain' },
  { label: '人文古迹', icon: 'castle' },
  { label: '美食寻味', icon: 'food' },
  { label: '海岛度假', icon: 'island' },
  { label: '滑雪冰雪', icon: 'ski' },
  { label: '亲子同游', icon: 'ferris-wheel' },
  { label: '小众秘境', icon: 'compass' },
  { label: '城市漫游', icon: 'city' },
  { label: '露营星空', icon: 'camp' },
  { label: '音乐节', icon: 'music' },
  { label: '温泉疗愈', icon: 'hot-spring' },
  { label: '古镇烟火', icon: 'lantern' },
  { label: '徒步登山', icon: 'hiking' },
  { label: '摄影出片', icon: 'camera' },
  { label: '博物馆控', icon: 'image' },
  { label: '夜市烟火气', icon: 'night' },
  { label: '高铁2h圈', icon: 'train' },
  { label: '探店咖啡', icon: 'food' },
  { label: '看展演出', icon: 'music' },
  { label: '学生证友好', icon: 'id' }
];

/** 季节选项 */
export const SEASON_OPTIONS: { label: string; icon: IconName }[] = [
  { label: '春', icon: 'blossom' },
  { label: '夏', icon: 'sun' },
  { label: '秋', icon: 'leaf' },
  { label: '冬', icon: 'snow' }
];

/** 预算档位（学生党友好梯度，保留常见历史口径） */
export const BUDGET_LEVELS: { label: string; desc: string }[] = [
  { label: '极限特种兵', desc: '人均 300 以内' },
  { label: '学生穷游', desc: '人均 300 - 800' },
  { label: '经济穷游', desc: '人均 800 - 1500' },
  { label: '舒适出行', desc: '人均 1500 - 4000' }
];

/** 历史预算档位向当前 4 档的兼容映射 */
export const LEGACY_BUDGET_MAP: Record<string, string> = {
  轻奢度假: '舒适出行',
  不设上限: '舒适出行'
};

/** 归一化预算档位：命中现行 4 档直接返回，命中历史档位自动迁移，其余回退 fallback */
export function normalizeBudgetLevel(
  raw?: string,
  fallback: string = BUDGET_LEVELS[1].label
): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  if (!clean) return fallback;
  if (BUDGET_LEVELS.some((b) => b.label === clean)) return clean;
  if (Object.prototype.hasOwnProperty.call(LEGACY_BUDGET_MAP, clean)) {
    return LEGACY_BUDGET_MAP[clean];
  }
  return fallback;
}

/** 盲盒排除项预设 */
export const BLINDBOX_EXCLUDES: string[] = [
  '高海拔',
  '严寒地区',
  '海岛跨海',
  '境外出行',
  '人多拥挤',
  '需要签证',
  '早起赶路',
  '门票太贵',
  '需要自驾'
];

/** 攻略偏好预设 */
export const GUIDE_PREFERENCES: string[] = [
  '美食优先',
  '深度人文',
  '自然风光',
  '亲子友好',
  '节奏轻松',
  '出片至上',
  '小众避世',
  '烟火市集',
  '学生证省钱',
  '平价美食',
  '不早起友好'
];

/** 高校热门出发城市快捷胶囊 */
export const CAMPUS_HOT_CITIES: string[] = [
  '北京',
  '上海',
  '南京',
  '成都',
  '武汉',
  '西安',
  '广州',
  '杭州',
  '长沙',
  '重庆'
];

// ---------- 校园出行模板（campus-trip-templates） ----------

export type TemplateKey = 'graduation' | 'club' | 'weekend' | 'holiday';

/**
 * 校园场景模板：选中只做本地预填（零请求），sceneHint 随攻略生成注入偏好
 * 开始日优先级：holidayPreset > startWeekday > startOffsetDays（缺省今日）
 */
export interface CampusTripTemplate {
  key: TemplateKey;
  label: string;
  /** 图标复用 icons.ts，不新增 SVG（AGENTS 1.4） */
  icon: IconName;
  /** 卡片一句话场景描述 */
  desc: string;
  /** 建议天数（holidayPreset 时取最近假期预设天数，无未来档位回退 3 天） */
  days: number;
  /** 开始日 = 今日 + N 天 */
  startOffsetDays?: number;
  /** 开始日 = 下一个指定星期（0=周日 … 6=周六；今日即该星期时取 7 天后） */
  startWeekday?: number;
  /** 开始日与天数取 HOLIDAY_PRESETS 中今日之后最近一条 */
  holidayPreset?: boolean;
  /** 注入攻略偏好的场景文案（与用户勾选偏好一起进入 preferences） */
  sceneHint: string;
  /** 默认标题格式（{days} 运行时替换；title 为空时才预填，可编辑） */
  titleHint: string;
}

export const CAMPUS_TRIP_TEMPLATES: CampusTripTemplate[] = [
  {
    key: 'graduation',
    label: '毕业旅行',
    icon: 'id',
    desc: '最后一次以学生身份出发',
    days: 5,
    startOffsetDays: 21,
    sceneHint: '毕业旅行主题：结业聚餐、毕业合影点位、纪念仪式感，节奏不宜紧凑',
    titleHint: '毕业旅行 · {days}日行'
  },
  {
    key: 'club',
    label: '社团团建',
    icon: 'users',
    desc: '破冰、协作、尽兴',
    days: 2,
    startWeekday: 6,
    sceneHint: '社团团建主题：破冰互动、团队协作小游戏、聚餐收尾，节奏轻松',
    titleHint: '社团团建 · {days}日行'
  },
  {
    key: 'weekend',
    label: '周末周边游',
    icon: 'train',
    desc: '高铁两小时内的松弛',
    days: 2,
    startWeekday: 6,
    sceneHint: '周末周边主题：单城深度、不赶路，咖啡 / 市集 / 夜景收尾',
    titleHint: '周末周边游 · {days}日行'
  },
  {
    key: 'holiday',
    label: '假期拼假',
    icon: 'calendar',
    desc: '长假别宅在宿舍',
    days: 3,
    holidayPreset: true,
    sceneHint: '假期长途主题：跨城大交通友好、第一天留缓冲',
    titleHint: '假期拼假 · {days}日行'
  }
];

/** 假期拼假建议档（建议日期，按校历自行调整；仅取今日之后最近一条） */
export const HOLIDAY_PRESETS: { label: string; startDate: string; endDate: string }[] = [
  { label: '元旦', startDate: '2027-01-01', endDate: '2027-01-03' },
  { label: '寒假', startDate: '2027-01-23', endDate: '2027-01-31' },
  { label: '清明', startDate: '2027-04-04', endDate: '2027-04-06' },
  { label: '五一', startDate: '2027-05-01', endDate: '2027-05-05' },
  { label: '端午', startDate: '2027-06-09', endDate: '2027-06-11' },
  { label: '暑假', startDate: '2027-07-10', endDate: '2027-07-14' },
  { label: '中秋', startDate: '2027-09-15', endDate: '2027-09-17' },
  { label: '国庆', startDate: '2027-10-01', endDate: '2027-10-07' }
];

/** 按来源字段查找校园模板（全链路统一读取，避免各页重复判断） */
export function findCampusTemplate(
  sourceType?: string,
  sourceRefId?: string
): CampusTripTemplate | null {
  if (sourceType !== 'template' || !sourceRefId) return null;
  return CAMPUS_TRIP_TEMPLATES.find((t) => t.key === sourceRefId) || null;
}

// ---------- 社会用户热门出行主题（Stage 4D 双身份差异化） ----------

export interface PublicTripTheme {
  key: string;
  label: string;
  icon: IconName;
  desc: string;
  days: number;
  defaultCity: string;
}

export const PUBLIC_TRIP_THEMES: PublicTripTheme[] = [
  { key: 'roadtrip', label: '自驾公路', icon: 'compass', desc: '沿风景线随时停靠', days: 4, defaultCity: '成都' },
  { key: 'food_weekend', label: '美食周末', icon: 'food', desc: '48小时寻味烟火城', days: 2, defaultCity: '泉州' },
  { key: 'family', label: '亲子家庭', icon: 'ferris-wheel', desc: '节奏松弛老少皆宜', days: 3, defaultCity: '青岛' },
  { key: 'deep_holiday', label: '长假深度', icon: 'mountain', desc: '慢下来沉浸一座城', days: 5, defaultCity: '大理' }
];

/** 出行状态元信息 */
export const TRIP_STATUS_META: Record<
  string,
  { label: string; color: string; bg: string }
> = {
  planning: { label: '筹备中', color: '#5A7D9A', bg: '#EDF2F6' },
  voting: { label: '投票中', color: '#C99143', bg: '#F9F1E2' },
  ongoing: { label: '进行中', color: '#4A7B5C', bg: '#E9F1EC' },
  finished: { label: '已结束', color: '#8B857A', bg: '#F1EDE5' }
};

/**
 * 项目点位类型选项（AGENTS 1.4：图标统一走 Icon 组件）
 * icon 映射：sight→mountain / food→food / transport→train / hotel→hotel（B1-5 类型→IconName 映射）
 */
export const POI_TYPE_OPTIONS: { value: string; label: string; icon: IconName }[] = [
  { value: 'sight', label: '景点', icon: 'mountain' },
  { value: 'food', label: '美食', icon: 'food' },
  { value: 'transport', label: '交通', icon: 'train' },
  { value: 'hotel', label: '住宿', icon: 'hotel' }
];

/**
 * 项目点位类型 → POI 分类编码双映射（区域搜索与候选池过滤用，S7/S8 消费）
 * 腾讯：一级分类编码（`filter=category=编码`，实测 P8 生效）；
 * 高德：typecode 大类（`/v5/place/*` 的 `types`）——050000 餐饮服务 / 100000 住宿服务 /
 * 110000 风景名胜 / 140000 科教文化服务 / 150000 交通设施服务
 * （样例实测：110200 风景名胜·寺庙道观、050117 火锅店，见实测文档 T12/P13/A9）
 */
export const POI_CATEGORY_MAP: Record<string, { tencent: string[]; amap: string[] }> = {
  sight: { tencent: ['220000', '230000'], amap: ['110000', '140000'] },
  food: { tencent: ['100000'], amap: ['050000'] },
  hotel: { tencent: ['210000'], amap: ['100000'] },
  transport: { tencent: ['271000'], amap: ['150000'] }
};

/** 候选池规则（S8，联合规划 §5.3 S2） */
export const CANDIDATE_POOL_RULES = {
  /** 核心区县参与数上限（距市中心 ≤ coreDistrictKm 的前 N 个） */
  maxDistricts: 6,
  /** 参与类别（sight 必有；food 为餐食锚点） */
  categories: ['sight', 'food'] as const,
  /** suggest 请求上限（区县 × 类别） */
  maxRequests: 12,
  /** 每区县每类别候选下限，低于则走地点搜索 region(adcode,2) 兜底 */
  perBucketMin: 5,
  /** 池总量上限 */
  poolMax: 150,
  /** 景点候选少于该数视为池不可用，走自由链路回退 */
  minSightCount: 30,
  /** 缓存天数 */
  cacheDays: 7,
  /** 选点调用校验失败重试次数 */
  retries: 1,
  /** 修复闭环总轮次上限（程序 1 + 模型 1，联合规划 M3） */
  repairRounds: 2,
  /** B2-3/F6：骨架提示词每区县×类别注入候选数（分日补齐/替换仍用全池） */
  skeletonPerBucket: 4
};

// ---------- 业务限制 ----------
export const CHECKIN_RADIUS_M = 500; // 打卡半径
export const MAX_CHECKIN_PHOTOS = 9; // 单次打卡照片上限
export const MAX_TRIP_DAYS = 15; // 出行天数上限
export const MIN_INTEREST_TAGS = 3; // 发起推荐最少标签数
export const RECOMMEND_CACHE_HOURS = 24; // 推荐缓存时长
export const VOTE_POLL_INTERVAL = 10000; // 投票/动态流轮询间隔
export const GUIDE_MAX_DAYS = 15;
export const TRIP_TITLE_MAX = 20; // 出行标题字数上限

// ---------- 出行方式（S5；用户可在推荐前选择、推荐后切换筛选） ----------

export type TravelStyleValue = 'self_drive' | 'car_free';

export const TRAVEL_STYLE_OPTIONS: { value: TravelStyleValue; label: string; desc: string }[] = [
  { value: 'car_free', label: '公共交通', desc: '步行 · 骑行 · 公交组合' },
  { value: 'self_drive', label: '自驾出行', desc: '租车或自有车辆，行程半径更大' }
];

/** 路段方式判定与可达性校验规则（阈值集中，可调） */
export const SEGMENT_MODE_RULES = {
  /** 直线小于该值视为重合，不生成路段 */
  skipUnderMeters: 20,
  carFree: {
    /** 步行可接受上限（分钟）：步行矩阵 ≤ 该值取步行 */
    walkMaxMinutes: 25,
    /** 骑行类可接受上限（分钟）：骑行矩阵 ≤ 该值取骑行 */
    rideMaxMinutes: 25,
    /** 是否启用骑行类（用户决策 2026-11-28：默认开启——出行方式是推荐前/后可切换的筛选维度，不按城市硬关） */
    allowRide: true,
    /** 骑行类画线与文案方式 */
    rideMode: 'ebicycling' as const,
    /** 相邻路段时长上限（分钟，可达性校验 R1） */
    segMaxMinutes: 60,
    /** 日移动时间合计上限（分钟，R3） */
    dayMaxMinutes: 100,
    /** 同日区县中心距上限（公里，R2） */
    districtMaxKm: 15,
    /** 日内包围盒对角线（公里，R4） */
    bboxMaxKm: 20
  },
  selfDrive: {
    /** 直线小于该值取步行（停车后步行游览） */
    walkUnderMeters: 300,
    segMaxMinutes: 90,
    dayMaxMinutes: 180,
    districtMaxKm: 40,
    bboxMaxKm: 60
  },
  /** 行前直线 ≥ 该值才补查备选方式（省配额） */
  altModeFromMeters: 1500,
  /** 区县距市中心 ≤ 该公里数为核心区，其余标记 remote（提示词注入） */
  coreDistrictKm: 30,
  /** B2-4/N2：非自驾短段免矩阵——直线 < 该值直接步行直估并标 estimated（省短段矩阵请求） */
  shortWalkMeters: 500,
  /** B2-2/F5：顺路排序矩阵精排每步候选数（两段式，O(n×k) 替代 O(n²/2)） */
  nnRefineTopK: 2
};

/** mock 头像源（H5 预览用） */
export const AVATAR_POOL = [64, 91, 177, 338, 1027];

/** 拼接 picsum 图片地址 */
export function pic(id: number, w: number, h: number): string {
  return `https://picsum.photos/id/${id}/${w}/${h}`;
}

/** 头像地址 */
export function avatar(id: number): string {
  return pic(id, 200, 200);
}

/** 目的地城市 → 封面图（mock 固定映射） */
const COVER_MAP: Record<string, number[]> = {
  大理: [1015, 1018],
  康定: [1036, 1044],
  厦门: [1018, 1039],
  重庆: [1080, 570],
  漠河: [1039, 1044],
  西宁: [1036, 1015],
  泉州: [787, 1082],
  上饶: [1015, 1036],
  北海: [1018, 1039],
  阿勒泰: [1039, 1015],
  兴安盟: [1044, 1036],
  景德镇: [1082, 3],
  成都: [1082, 1036],
  都江堰: [1015, 1018],
  南京: [1082, 1015],
  苏州: [1018, 787],
  青岛: [1018, 1039],
  长沙: [1080, 1082],
  西安: [1036, 787],
  喀什: [1044, 1036],
  伊犁: [1015, 1039]
};

/** 行程封面图（按城市 + 种子取图） */
export function tripCover(city: string, seed: number): string {
  const pool = COVER_MAP[city] || [1015, 1018, 1036];
  return pic(pool[seed % pool.length], 750, 500);
}
