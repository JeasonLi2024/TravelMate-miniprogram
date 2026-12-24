// ============================================
// Mock：ai 云函数（recommend / blindbox / reveal / myBlindboxes / wxacode / guide / story / videopack）
// ============================================
import dayjs from 'dayjs';
import { CHECKINS, TRIPS, STORIES, VIDEO_PACKS, PLANB_CACHE } from './_db';
import type {
  Recommendation,
  DestinationCandidate,
  BlindBoxReveal,
  GuideData,
  Story,
  VideoPack,
  Checkin,
  AiUsageSummary
} from '@/types';
import type { BlindboxConstraints, BlindboxRecord, MyBlindboxesResult } from '@/types/blindbox';

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 1200): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

const now = () => dayjs().toISOString();

// ---------- recommend ----------
const RECOMMEND_POOL: DestinationCandidate[] = [
  { name: '夫子庙与先锋书店', city: '南京', region: '江苏', matchScore: 96, reason: '高铁直达高性价比，人文书店、博物院与平价小吃一站齐', bestSeason: '全年', tags: ['人文古迹', '美食寻味', '城市漫游'] },
  { name: '宽窄巷子与玉林路', city: '成都', region: '四川', matchScore: 95, reason: '校园口碑天花板，茶馆、熊猫与夜市均对学生党友好', bestSeason: '3-6月、9-11月', tags: ['美食寻味', '夜市烟火气', '摄影出片'] },
  { name: '婺源', city: '上饶', region: '江西', matchScore: 95, reason: '徽派古村与晒秋人家，春天油菜花海出片率极高', bestSeason: '3-4月', tags: ['人文古迹', '摄影出片', '小众秘境'] },
  { name: '泉州', city: '泉州', region: '福建', matchScore: 94, reason: '半城烟火半城仙，适合逛吃逛吃的城市漫游', bestSeason: '10-12月', tags: ['美食寻味', '人文古迹', '夜市烟火气'] },
  { name: '八大关与小麦岛', city: '青岛', region: '山东', matchScore: 92, reason: '海风草坪听民谣看日落，公共交通便捷且消费克制', bestSeason: '5-10月', tags: ['海岛度假', '城市漫游', '音乐节'] },
  { name: '解放碑与山城步道', city: '重庆', region: '重庆', matchScore: 91, reason: '8D 魔幻城市暴走，梯坎夜市与平价火锅天然适合搭子同行', bestSeason: '3-5月、9-11月', tags: ['美食寻味', '夜市烟火气', '摄影出片'] },
  { name: '喀纳斯', city: '阿勒泰', region: '新疆', matchScore: 90, reason: '秋日童话森林与图瓦村落，湖水随季节变色', bestSeason: '9-10月', tags: ['自然风光', '徒步登山', '小众秘境'] },
  { name: '橘子洲与太平老街', city: '长沙', region: '湖南', matchScore: 89, reason: '夜宵氛围感拉满，周末说走就走的高铁热门选择', bestSeason: '全年', tags: ['美食寻味', '夜市烟火气', '城市漫游'] },
  { name: '涠洲岛', city: '北海', region: '广西', matchScore: 88, reason: '火山岛慢生活，赶海看日落性价比很高', bestSeason: '5-10月', tags: ['海岛度假', '自然风光', '露营星空'] },
  { name: '景德镇', city: '景德镇', region: '江西', matchScore: 87, reason: '陶阳里夜游与手工陶艺体验，文艺气息拉满', bestSeason: '全年', tags: ['人文古迹', '城市漫游', '小众秘境'] },
  { name: '阿尔山', city: '兴安盟', region: '内蒙古', matchScore: 86, reason: '温泉与不冻河，冬天雾凇如同秘境', bestSeason: '12-2月', tags: ['温泉疗愈', '自然风光', '滑雪冰雪'] }
];

// ---------- blindbox ----------
const BLINDBOX_OUTCOMES: BlindBoxReveal[] = [
  { _id: '', city: '南京', teaser: '梧桐树影落在两块钱的轮渡上，先锋书店的斜坡和科巷的烤鸭香，刚好够撑起一个不赶路的周末', highlights: ['五台山先锋书店与颐和路漫步', '南京博物院看民国馆（免费预约）', '科巷与老门东夜市碳水巡礼'] },
  { _id: '', city: '成都', teaser: '那里有十块钱一碗的钟水饺和鹤鸣茶社的竹椅子，风吹过锦江时，整座城市都像刚放完假', highlights: ['青城山前山徒步吸氧', '人民公园鹤鸣茶社发呆', '建设路与奎星楼街夜宵收尾'] },
  { _id: '', city: '青岛', teaser: '海风把小麦岛的草坪吹出波浪，二十来块的轮渡和海鲜大排档，让夏天提前两个月到来', highlights: ['八大关老洋房与第二海水浴场', '小麦岛公园日落草坪听歌', '台东夜市海鲜与精酿小聚'] },
  { _id: '', city: '泉州', teaser: '那里有一条被香火与海风同时眷顾的老街，每三步就有一座庙，每五步就有一碗热汤', highlights: ['西街与开元寺双塔', '蟳埔村簪花围体验', '中山路夜市面线糊'] },
  { _id: '', city: '重庆', teaser: '十八梯的灯火亮起时，轻轨从楼肚子里穿过去，九宫格红油锅里煮着所有人的毕业季', highlights: ['山城步道与白象居机位', '长江索道与南滨路夜景', '观音桥九街平价串串'] },
  { _id: '', city: '喀什', teaser: '那里有一座活着的千年老城，土黄色的巷子会唱歌，鸽群掠过百年茶馆的窗棂', highlights: ['逛买买提老街与百年老茶馆', '香妃园与高台民居日落', '塔县石头城看雪山河谷'] },
  { _id: '', city: '伊犁', teaser: '那里的六月有一种蓝色，开在果子沟的山谷里，牧民的马蹄声比闹钟更早醒来', highlights: ['赛里木湖环湖公路', '喀拉峻空中草原', '那拉提骑马牧歌'] }
];

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pickOutcome(id: string, seqHint = 0): BlindBoxReveal {
  const seed = (hashString(id) + seqHint) % BLINDBOX_OUTCOMES.length;
  const base = BLINDBOX_OUTCOMES[seed];
  return { ...base, _id: id };
}

// ---------- guide ----------
/** 确定性 hash 偏移坐标（H5 演示用；weapp 端由端侧 AI 工具调用获取真实坐标） */
export function hashCoord(seedStr: string): { lat: number; lng: number } {
  let h = 0;
  for (let i = 0; i < seedStr.length; i++) h = (h * 31 + seedStr.charCodeAt(i)) >>> 0;
  const lat = 25.69 + ((h % 140) - 70) / 1000;   // ±0.07° ≈ ±7.8km
  const lng = 100.16 + (((h >> 8) % 140) - 70) / 1000;
  return { lat: Number(lat.toFixed(4)), lng: Number(lng.toFixed(4)) };
}

let guideVariantSeq = 0;

import { resolveCampusPromptFlags, type CampusPromptProfile } from '@/utils/campusPrompt';

export function buildGuide(
  destination: string,
  days: number,
  variant = 0,
  campusProfile?: CampusPromptProfile,
  budget = ''
): GuideData {
  const n = Math.max(1, Math.min(days || 3, 15));
  const { isStudentFriendly, curfew, isCampusGroup } = resolveCampusPromptFlags(
    budget,
    campusProfile
  );
  const hasStudentId = isStudentFriendly;

  const dayNames = ['老城深度漫游', '经典地标一日', '近郊自然探秘', '人文与市集', '慢节奏收尾'];
  const morningSpots = [
    ['古城老街', '博物馆', '百年书店', '城市美术馆'],
    ['历史街区', '大学旧址', '民俗纪念馆', '文化艺术区']
  ][variant % 2];
  const afternoonSpots = [
    ['湖滨公园', '植物园', '江畔骑行道', '山顶观景台'],
    ['文创园区', '湿地公园', '老码头广场', '古寺茶院']
  ][variant % 2];
  const eveningFoods = [
    ['大学城夜市', '老字号排档', '巷口夜宵摊'],
    ['步行街美食市集', '口碑火锅店', '烟火小吃街']
  ][variant % 2];
  const mkItem = (
    poiName: string,
    type: 'sight' | 'food' | 'transport' | 'hotel',
    estMinutes: number,
    costEstimate: string,
    note?: string
  ) => {
    const c = hashCoord(`${destination}-${poiName}-${variant}`);
    return {
      poiName,
      type,
      estMinutes,
      costEstimate,
      note,
      poiQuery: `${poiName} ${destination}`,
      lat: c.lat,
      lng: c.lng
    };
  };
  const mkDay = (i: number) => {
    const dayName = dayNames[(i - 1 + variant) % dayNames.length];
    const mSpot = morningSpots[(i - 1) % morningSpots.length];
    const aSpot = afternoonSpots[(i - 1) % afternoonSpots.length];
    const eFood = eveningFoods[(i - 1) % eveningFoods.length];
    const morningSightCost =
      i % 2 === 1
        ? hasStudentId
          ? '免费（学生证免票/免预约）'
          : '免费'
        : hasStudentId
          ? '约 20 元（学生证半价）'
          : '约 40 元';
    const morningSightNote = hasStudentId
      ? '上午光线好，入园记得出示学生证享半价/免票'
      : '上午光线好，人相对少';
    const curfewTip = curfew ? `晚间行程已按 ${curfew} 宿舍门禁预留返校时间` : '';
    return {
      dayIndex: i,
      weatherNote: `${dayName}：建议早出发避开人流，午后注意防晒补水。`,
      slots: [
        {
          timeSlot: 'morning' as const,
          items: [
            mkItem(`${destination}${mSpot}`, 'sight', 150, morningSightCost, morningSightNote),
            mkItem(`${destination}老字号早餐街`, 'food', 60, '约 25 元')
          ]
        },
        {
          timeSlot: 'afternoon' as const,
          items: [
            mkItem(`${destination}${aSpot}`, 'sight', 120, '免费', `${dayName} · 适合散步拍照`),
            mkItem(`${destination}${variant % 2 === 1 ? '独立咖啡馆' : '茶馆'}`, 'food', 60, '约 35 元')
          ]
        },
        {
          timeSlot: 'evening' as const,
          items: [
            mkItem(
              `${destination}${eFood}`,
              'food',
              120,
              '约 60 元',
              curfewTip ? `傍晚 6 点后最热闹 · ${curfewTip}` : '傍晚 6 点后最热闹'
            ),
            mkItem(`${destination}江景步道`, 'sight', 60, '免费', curfewTip || undefined)
          ]
        }
      ]
    };
  };

  const perDayStay = hasStudentId || isCampusGroup ? 120 : 200;
  const perDayFood = hasStudentId ? 110 : 160;
  const perDayTicket = hasStudentId ? 70 : 120;
  const totalEst = n * (perDayStay + perDayFood + perDayTicket);
  const budgetSummary = isCampusGroup
    ? `按 ${n} 天青旅/平价民宿 AA 估算：住宿约 ${n * perDayStay} 元，餐饮约 ${n * perDayFood} 元，门票交通约 ${n * perDayTicket} 元，人均合计约 ${totalEst} 元（${campusProfile?.companion === 'club' ? '社团/班级团建拼房更划算' : '室友 AA 分摊更划算'}）`
    : `按 ${n} 天估算：住宿约 ${n * perDayStay} 元，餐饮约 ${n * perDayFood} 元，门票交通约 ${n * perDayTicket} 元，人均合计约 ${totalEst} 元（${hasStudentId ? '已按学生证半价与青旅/平价民宿估算' : '估算值'}）`;

  const tips: string[] = [
    hasStudentId
      ? '携带学生证可享景区门票半价/免票；住宿优先青旅床位或高校周边平价民宿'
      : '热门景区建议提前在官方渠道预约（携带学生证可享优惠）',
    '餐饮点位仅推荐街区，具体店铺以现场为准',
    '高峰期出行请预留 1.5 倍交通时间'
  ];
  if (curfew) {
    tips.push(`晚间行程已按 ${curfew} 宿舍门禁预留返校时间，请提前留意末班交通`);
  }

  return {
    days: Array.from({ length: n }, (_, i) => mkDay(i + 1)),
    budgetSummary,
    tips
  };
}

// ---------- guide 追问再生成（演示变换：换一批=新变体；省钱/节奏/美食=真实可见改造） ----------
export function refineGuideMock(
  prev: GuideData,
  directive: string,
  destination?: string
): GuideData {
  if (/换一批|差异化/.test(directive)) {
    guideVariantSeq += 1;
    return buildGuide(destination || '目的地', prev.days.length, guideVariantSeq);
  }
  const cheap = /省钱|调低|预算|低价|平价|学生/.test(directive);
  const relax = /节奏|更松|减少|慢|自由活动/.test(directive);
  const foodie = /美食|小吃|老字号|本地菜/.test(directive);
  const days = prev.days.map((d) => {
    const slots = d.slots.map((s) => {
      let list = s.items;
      if (relax && list.length > 1 && s.timeSlot === 'afternoon') {
        list = list.slice(0, 1);
      }
      const items = list.map((it) => {
        let cost = it.costEstimate;
        if (cheap && cost) {
          if (/\d+/.test(cost)) {
            cost = cost.replace(/(\d+)/g, (num) => {
              const v = Math.max(10, Math.round(Number(num) * 0.65));
              return String(v);
            });
          } else if (cost.includes('免费')) {
            cost = '免费（推荐步行/公交前往）';
          }
        }
        let note = it.note || '';
        if (relax) {
          note = note.includes('自由活动') ? note : `${note ? note + ' · ' : ''}放慢节奏，预留自由活动`;
        }
        if (foodie) {
          note = note.includes('小吃') ? note : `${note ? note + ' · ' : ''}顺路打卡当地平价小吃`;
        }
        return {
          ...it,
          estMinutes: relax ? Math.min(240, Math.round((it.estMinutes || 60) * 1.2)) : it.estMinutes,
          costEstimate: cost,
          note: note || undefined
        };
      });
      if (foodie && s.timeSlot === 'evening' && items.length < 3) {
        const snack = `${destination || ''}夜市老字号摊位`;
        if (!items.some((x) => x.poiName.includes('老字号摊位'))) {
          const c = hashCoord(`${destination}-snack-${d.dayIndex}`);
          items.push({
            poiName: snack,
            type: 'food',
            estMinutes: 60,
            costEstimate: '约 30 元',
            note: '按追问补充的本地夜宵打卡点',
            poiQuery: `${snack} ${destination || ''}`,
            lat: c.lat,
            lng: c.lng
          });
        }
      }
      return { ...s, items };
    });
    return { ...d, slots, weatherNote: d.weatherNote };
  });
  let nextSummary = prev.budgetSummary;
  if (cheap) {
    nextSummary = prev.budgetSummary.includes('下调')
      ? prev.budgetSummary
      : `${prev.budgetSummary.replace(/(\d+)/g, (m) => String(Math.round(Number(m) * 0.7)))}（已按学生省钱模式整体下调约 30%）`;
  } else if (relax) {
    nextSummary = prev.budgetSummary.includes('宽松')
      ? prev.budgetSummary
      : `${prev.budgetSummary}（已按宽松节奏精简午后行程）`;
  }
  return {
    days,
    budgetSummary: nextSummary,
    tips: prev.tips
  };
}

// ---------- story（基于打卡记录聚合） ----------
function buildStory(tripId: string): Story | undefined {
  const trip = TRIPS.find((t) => t._id === tripId);
  const checkins = CHECKINS.filter((c) => c.tripId === tripId);
  if (!trip || checkins.length === 0) return undefined;
  // 按自然日分组
  const groups = new Map<string, Checkin[]>();
  checkins.forEach((c) => {
    const date = dayjs(c.checkedAt).format('YYYY-MM-DD');
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date)!.push(c);
  });
  const titles = ['抵达与新奇', '深入与发现', '节奏与烟火', '告别与回味', '余温'];
  const contents = [
    '你在陌生的城市放下行李，第一口当地的空气都带着好奇。快门按下的那一刻，旅程正式开始了。',
    '你走得更深了一些，避开人潮，在小巷和湖边找到属于自己的角落。这天的风，值得记住。',
    '市集的热闹把大家聚在一张桌上，你举起手机时，所有人在同一秒笑出声。',
    '行程近尾声，你放慢脚步把喜欢的路口又走了一遍。原来舍不得，是这种滋味。'
  ];
  let i = 0;
  const chapters = [...groups.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([date, list]) => {
      const photos = list.flatMap((c) => c.photoUrls || []).slice(0, 9);
      const locs = [...new Set(list.map((c) => c.poiName))];
      const chapter = {
        dayIndex: ++i,
        date,
        title: `第${i}日 · ${titles[(i - 1) % titles.length]}`,
        content: `${contents[(i - 1) % contents.length]}${list[0].note ? `（${list[0].note}）` : ''}`,
        photoFileIds: list.flatMap((c) => c.photos),
        photoUrls: photos,
        locationNames: locs
      };
      return chapter;
    });
  return {
    _id: `st_${tripId}`,
    tripId,
    chapters,
    model: 'mock-model',
    createdAt: now()
  };
}

// ---------- videopack ----------
const CAPTIONS = ['出发，去有风的地方', '第一站的心跳', '把风景装进相册', '这条街有点好吃', '湖边什么都不做', '日落是免费的浪漫', '朋友比景点更亮', '下一次，已经在路上'];
const TRANSITIONS = ['叠化', '闪切', '运镜', '定格开场', '定格结尾'];
const FILTERS = ['复古胶片', '暖阳', '清透', '对比'];

function buildVideoPack(tripId: string, template: string): VideoPack | undefined {
  const checkins = CHECKINS.filter((c) => c.tripId === tripId);
  if (checkins.length < 5) return undefined;
  const maxShots = template === '15s' ? 10 : 16;
  let shotSeq = 0;
  const shots = checkins
    .slice()
    .sort((a, b) => (a.checkedAt < b.checkedAt ? -1 : 1))
    .flatMap((c) => (c.photoUrls || []).map((url, i) => ({
      shotId: `s${++shotSeq}`,
      photoRef: c.photos[i],
      photoUrl: url,
      durationSec: i % 3 === 0 ? 2 : 1.5,
      caption: CAPTIONS[(c._id.length + i) % CAPTIONS.length],
      transition: TRANSITIONS[(c._id.length + i) % TRANSITIONS.length],
      filter: FILTERS[(c._id.length + i) % FILTERS.length]
    })))
    .slice(0, maxShots);
  return {
    _id: `vp_${tripId}`,
    tripId,
    durationTemplate: template,
    storyboard: shots,
    bgm: {
      mood: '轻快治愈',
      bpm: '100-120',
      styleTags: ['木吉他民谣', '清新电子', 'Lo-Fi 慢摇'],
      tracks: ['轻快的木吉他扫弦', '带口哨的清新电子', 'Lo-Fi 慢节奏节拍']
    },
    script: {
      open: '把日常调成飞行模式，出发',
      ending: '旅程会结束，风会记得我们'
    },
    createdAt: now()
  };
}

// ---------- 雨天 Plan B（演示构造） ----------
export function buildPlanBMock(p: Record<string, any>) {
  const tripId = String(p.tripId || '');
  const destination = String(p.destination || '目的地');
  const forecast = p.forecast || {
    date: dayjs().format('YYYY-MM-DD'),
    text: '小雨',
    tempMin: 12,
    tempMax: 18
  };
  const brief: string[] = Array.isArray(p.itineraryBrief) ? p.itineraryBrief : [];
  // 演示：把前两条户外 sight 换成室内点位
  const suggestions = brief.slice(0, 2).map((b, i) => {
    const [ds, slot, seqPart, ...poiParts] = b.split('-');
    const originalPoi = poiParts.join('-').split(':').pop() || `${destination}湖滨公园`;
    const c = hashCoord(`${destination}-indoor-${i}`);
    return {
      dayIndex: Number(String(ds).replace('D', '')) || 1,
      timeSlot: (slot as 'morning' | 'afternoon' | 'evening') || 'afternoon',
      seq: Number(String(seqPart).replace('seq', '')) || 0,
      originalPoi,
      suggestPoi: i === 0 ? `${destination}博物馆` : `${destination}室内温泉馆`,
      reason: i === 0 ? '室内恒温，雨天不误行程' : '温泉避雨又暖身，适合雨天下午',
      poiQuery: `${i === 0 ? destination + '博物馆' : destination + '室内温泉馆'} ${destination}`,
      lat: c.lat,
      lng: c.lng
    };
  });
  const doc: any = {
    _id: `pb_${tripId}`,
    tripId,
    forecast,
    suggestions,
    createdAt: now()
  };
  PLANB_CACHE.set(tripId, doc);
  return doc;
}

// ---------- 已生成缓存 ----------
interface BlindboxCacheEntry {
  reveal: BlindBoxReveal;
  revealed: boolean;
  constraints: BlindboxConstraints;
  createdAt: string;
}
const blindboxCache = new Map<string, BlindboxCacheEntry>([
  [
    'bb_demo_unopened_1',
    {
      reveal: pickOutcome('bb_demo_unopened_1', 1),
      revealed: false,
      constraints: { budget: '学生穷游', days: 3, season: '冬', departure: '南京', excludes: ['人多拥挤'] },
      createdAt: dayjs().subtract(1, 'day').toISOString()
    }
  ],
  [
    'bb_demo_revealed_1',
    {
      reveal: {
        _id: 'bb_demo_revealed_1',
        city: '泉州',
        teaser: '那里有一条被香火与海风同时眷顾的老街，每三步就有一座庙，每五步就有一碗热汤',
        highlights: ['西街与开元寺双塔', '蟳埔村簪花围体验', '中山路夜市面线糊']
      },
      revealed: true,
      constraints: { budget: '舒适出行', days: 3, season: '春', departure: '重庆', excludes: [] },
      createdAt: dayjs().subtract(3, 'day').toISOString()
    }
  ]
]);
let blindboxSeq = 0;
let recommendBatch = 0;

export default function aiHandler(data: Payload) {
  const action = data?.action;
  const p = data?.payload || {};

  switch (action) {
    case 'recommend': {
      const tags: string[] = p.tags || [];
      if (p.refresh) recommendBatch += 1;
      const scored = RECOMMEND_POOL.map((c, idx) => ({
        ...c,
        matchScore: Math.min(
          99,
          c.matchScore + tags.filter((t) => c.tags.includes(t)).length * 3
        ),
        _idx: idx
      })).sort((a, b) => b.matchScore - a.matchScore);
      const offset = recommendBatch === 0 ? 0 : (recommendBatch * 3) % scored.length;
      const rotated = [...scored.slice(offset), ...scored.slice(0, offset)];
      const results = rotated.slice(0, 5).map(({ _idx: _unused, ...rest }) => rest);
      const rec: Recommendation = {
        _id: `rec_${Date.now()}_${recommendBatch}`,
        inputTags: tags,
        results,
        cached: false,
        createdAt: now()
      };
      return delay(rec, 900);
    }

    case 'blindbox': {
      blindboxSeq++;
      const id = `bb_${Date.now()}_${blindboxSeq}`;
      const constraints: BlindboxConstraints = {
        budget: String(p.budget || '舒适出行'),
        days: Number(p.days) || 3,
        season: String(p.season || '不限'),
        departure: p.departure ? String(p.departure) : undefined,
        excludes: Array.isArray(p.excludes) ? p.excludes.map(String) : []
      };
      blindboxCache.set(id, {
        reveal: pickOutcome(id, blindboxSeq),
        revealed: false,
        constraints,
        createdAt: now()
      });
      return delay({ blindboxId: id, candidateCount: 3 }, 900);
    }

    case 'reveal': {
      const id = p.blindboxId as string;
      const entry = blindboxCache.get(id);
      if (!entry) {
        // 缓存不存在（如页面刷新）：生成一次静态结果
        const reveal = pickOutcome(id || `bb_${Date.now()}`);
        return delay({ ...reveal, constraints: null }, 800);
      }
      entry.revealed = true;
      return delay({ ...entry.reveal, _id: id, constraints: entry.constraints }, 800);
    }

    case 'myBlindboxes': {
      // 我的盲盒记录（全部：待开启严格密封，已揭晓附带 chosen，含今日剩余次数）
      const todayPrefix = dayjs().format('YYYY-MM-DD');
      const allEntries = [...blindboxCache.entries()].sort((a, b) =>
        a[1].createdAt < b[1].createdAt ? 1 : -1
      );
      const todayUsed = allEntries.filter(([, v]) => v.createdAt.startsWith(todayPrefix)).length;
      const todayLimit = 3;
      const list: BlindboxRecord[] = allEntries.slice(0, 30).map(([id, v]) => {
        const item: BlindboxRecord = {
          _id: id,
          constraints: v.constraints,
          candidateCount: 3,
          revealed: v.revealed,
          createdAt: v.createdAt
        };
        if (v.revealed) {
          item.chosen = {
            city: v.reveal.city,
            teaser: v.reveal.teaser,
            highlights: v.reveal.highlights.slice(0, 3)
          };
        }
        return item;
      });
      const result: MyBlindboxesResult = {
        list,
        todayUsed,
        todayLimit,
        todayRemaining: Math.max(0, todayLimit - todayUsed)
      };
      return delay(result, 450);
    }

    case 'wxacode': {
      // H5 无小程序码能力：返回空 base64，分享卡降级为无码版本
      return delay({ base64: '' }, 200);
    }

    case 'guide': {
      return delay(buildGuide(p.destination || '目的地', p.days || 3), 1600);
    }

    case 'guideRefine': {
      const prev = p.previousGuide as GuideData | undefined;
      const directive = String(p.directive || '');
      if (!prev) throw new Error('参数不完整');
      return delay(refineGuideMock(prev, directive, p.destination), 1500);
    }

    case 'planB': {
      const doc = buildPlanBMock(p);
      return delay(doc, 1600);
    }

    case 'story': {
      const tripId = p.tripId as string;
      let story = STORIES.find((s) => s.tripId === tripId);
      if (!story) {
        story = buildStory(tripId);
        if (!story) throw new Error('暂无打卡记录，无法生成故事');
        STORIES.push(story);
      }
      return delay({ ...story }, 1800);
    }

    case 'videopack': {
      const tripId = p.tripId as string;
      const template = (p.durationTemplate as string) || '30s';
      let pack = VIDEO_PACKS.find((v) => v.tripId === tripId);
      if (!pack) {
        pack = buildVideoPack(tripId, template);
        if (!pack) throw new Error('照片不足 5 张，先多打卡几张吧');
        VIDEO_PACKS.push(pack);
      }
      return delay({ ...pack }, 1800);
    }

    case 'usageSummary': {
      // H5 admin bypass：不做 ADMIN_OPENID 校验（与 reports mock 同口径），演示聚合数据
      const days: 1 | 7 = p.days === 7 ? 7 : 1;
      const factor = days === 7 ? 6 : 1;
      const byAction: AiUsageSummary['byAction'] = [
        { action: 'guide', count: 18 * factor, costFen: 214 * factor },
        { action: 'recommend', count: 11 * factor, costFen: 68 * factor },
        { action: 'blindbox', count: 7 * factor, costFen: 51 * factor },
        { action: 'story', count: 4 * factor, costFen: 96 * factor },
        { action: 'videopack', count: 2 * factor, costFen: 88 * factor },
        { action: 'planB', count: 2 * factor, costFen: 12 * factor }
      ];
      const calls = byAction.reduce((s, a) => s + a.count, 0);
      const failCount = days === 1 ? 1 : 5;
      const costFen = byAction.reduce((s, a) => s + a.costFen, 0);
      const topUsers: AiUsageSummary['topUsers'] = [
        'a1b2c3d4',
        'e5f6a7b8',
        'c9d0e1f2',
        'b3a4c5d6',
        'f7e8d9c0',
        '11223344',
        '55667788'
      ].map((masked, i) => ({
        openidMasked: masked,
        count: Math.max(1, 9 - i * 2),
        costFen: Math.max(6, 120 - i * 22)
      }));
      const summary: AiUsageSummary = {
        days,
        calls,
        okCount: calls - failCount,
        failCount,
        costFen,
        byAction,
        topUsers
      };
      return delay(summary, 400);
    }

    default:
      throw new Error(`未知 action: ${action}`);
  }
}
