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
  { label: '夜市烟火气', icon: 'night' }
];

/** 季节选项 */
export const SEASON_OPTIONS: { label: string; icon: IconName }[] = [
  { label: '春', icon: 'blossom' },
  { label: '夏', icon: 'sun' },
  { label: '秋', icon: 'leaf' },
  { label: '冬', icon: 'snow' }
];

/** 预算档位 */
export const BUDGET_LEVELS: { label: string; desc: string }[] = [
  { label: '经济穷游', desc: '人均 1500 以内' },
  { label: '舒适出行', desc: '人均 1500 - 4000' },
  { label: '轻奢度假', desc: '人均 4000 - 8000' },
  { label: '不设上限', desc: '体验优先' }
];

/** 盲盒排除项预设 */
export const BLINDBOX_EXCLUDES: string[] = [
  '高海拔',
  '严寒地区',
  '海岛跨海',
  '境外出行',
  '人多拥挤',
  '需要签证'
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
  '烟火市集'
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
  景德镇: [1082, 3]
};

/** 行程封面图（按城市 + 种子取图） */
export function tripCover(city: string, seed: number): string {
  const pool = COVER_MAP[city] || [1015, 1018, 1036];
  return pic(pool[seed % pool.length], 750, 500);
}
