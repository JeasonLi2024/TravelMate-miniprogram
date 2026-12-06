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
import type { BlindboxConstraints, BlindboxRecord } from '@/types/blindbox';

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 1200): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

const now = () => dayjs().toISOString();

// ---------- recommend ----------
const RECOMMEND_POOL: DestinationCandidate[] = [
  { name: '婺源', city: '上饶', region: '江西', matchScore: 95, reason: '徽派古村与晒秋人家， 春天油菜花海出片率极高', bestSeason: '3-4月', tags: ['人文古迹', '摄影出片', '小众秘境'] },
  { name: '泉州', city: '泉州', region: '福建', matchScore: 92, reason: '半城烟火半城仙，适合逛吃逛吃的城市漫游', bestSeason: '10-12月', tags: ['美食寻味', '人文古迹', '夜市烟火气'] },
  { name: '喀纳斯', city: '阿勒泰', region: '新疆', matchScore: 90, reason: '秋日童话森林与图瓦村落，湖水随季节变色', bestSeason: '9-10月', tags: ['自然风光', '徒步登山', '小众秘境'] },
  { name: '涠洲岛', city: '北海', region: '广西', matchScore: 88, reason: '火山岛慢生活，赶海看日落性价比很高', bestSeason: '5-10月', tags: ['海岛度假', '自然风光', '露营星空'] },
  { name: '阿尔山', city: '兴安盟', region: '内蒙古', matchScore: 87, reason: '温泉与不冻河，冬天雾凇如同秘境', bestSeason: '12-2月', tags: ['温泉疗愈', '自然风光', '滑雪冰雪'] },
  { name: '景德镇', city: '景德镇', region: '江西', matchScore: 85, reason: '陶阳里夜游与手工陶艺体验，文艺气息拉满', bestSeason: '全年', tags: ['人文古迹', '城市漫游', '亲子同游'] }
];

// ---------- blindbox ----------
const BLINDBOX_OUTCOMES: BlindBoxReveal[] = [
  { _id: '', city: '喀什', teaser: '那里有一座活着的千年老城，土黄色的巷子会唱歌，鸽群掠过百年茶馆的窗棂', highlights: ['逛买买提老街与百年老茶馆', '香妃园与高台民居日落', '塔县石头城看雪山河谷'] },
  { _id: '', city: '泉州', teaser: '那里有一条被香火与海风同时眷顾的老街，每三步就有一座庙，每五步就有一碗热汤', highlights: ['西街与开元寺双塔', '蟳埔村簪花围体验', '中山路夜市面线糊'] },
  { _id: '', city: '伊犁', teaser: '那里的六月有一种蓝色，开在果子沟的山谷里，牧民的马蹄声比闹钟更早醒来', highlights: ['赛里木湖环湖公路', '喀拉峻空中草原', '那拉提骑马牧歌'] }
];

function pickOutcome(id: string): BlindBoxReveal {
  const seed = (id.charCodeAt(2) || 0) % BLINDBOX_OUTCOMES.length;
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

export function buildGuide(destination: string, days: number): GuideData {
  const n = Math.max(1, Math.min(days || 3, 15));
  const dayNames = ['老城深度漫游', '经典地标一日', '近郊自然探秘', '人文与市集', '慢节奏收尾'];
  const mkItem = (
    poiName: string,
    type: 'sight' | 'food' | 'transport' | 'hotel',
    estMinutes: number,
    costEstimate: string,
    note?: string
  ) => {
    const c = hashCoord(`${destination}-${poiName}`);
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
    const dayName = dayNames[(i - 1) % dayNames.length];
    return {
      dayIndex: i,
      weatherNote: `${dayName}：建议早出发避开人流，午后注意防晒补水。`,
      slots: [
        {
          timeSlot: 'morning' as const,
          items: [
            mkItem(`${destination}${i % 2 === 1 ? '古城' : '博物馆'}`, 'sight', 150, i % 2 === 1 ? '免费' : '约 60 元', '上午光线好，人相对少'),
            mkItem(`${destination}老字号早餐街`, 'food', 60, '约 30 元')
          ]
        },
        {
          timeSlot: 'afternoon' as const,
          items: [
            mkItem(`${destination}湖滨公园`, 'sight', 120, '免费', `${dayName} · 适合散步拍照`),
            mkItem(`${destination}网红茶馆`, 'food', 60, '约 50 元')
          ]
        },
        {
          timeSlot: 'evening' as const,
          items: [
            mkItem(`${destination}夜市`, 'food', 120, '约 80 元', '傍晚 6 点后最热闹'),
            mkItem(`${destination}江景步道`, 'sight', 60, '免费')
          ]
        }
      ]
    };
  };
  return {
    days: Array.from({ length: n }, (_, i) => mkDay(i + 1)),
    budgetSummary: `按 ${n} 天估算：住宿约 ${n * 350} 元，餐饮约 ${n * 200} 元，门票交通约 ${n * 150} 元，人均合计约 ${n * 700} 元（估算值）`,
    tips: [
      '热门景区建议提前在官方渠道购票',
      '餐饮点位仅推荐街区，具体店铺以现场为准',
      '高峰期出行请预留 1.5 倍交通时间'
    ]
  };
}

// ---------- guide 追问再生成（演示变换：换一批=重新生成；省钱/节奏/美食=轻量变换） ----------
export function refineGuideMock(
  prev: GuideData,
  directive: string,
  destination?: string
): GuideData {
  if (directive.includes('换一批')) {
    return buildGuide(destination || '目的地', prev.days.length);
  }
  const cheap = directive.includes('省钱');
  const relax = directive.includes('节奏');
  const foodie = directive.includes('美食');
  const days = prev.days.map((d) => {
    const slots = d.slots.map((s) => {
      const items = s.items.map((it) => {
        let cost = it.costEstimate;
        if (cheap && cost) {
          cost = cost.replace(/约 (\d+) 元/, (_m: string, n: string) =>
            `约 ${Math.max(0, Math.round(Number(n) * 0.7))} 元`
          );
        }
        let note = it.note;
        if (relax && note) note = `${note} 预留自由活动时间`;
        if (foodie && note) note = `${note} 附近顺路小吃推荐`;
        return { ...it, costEstimate: cost, note };
      });
      return { ...s, items };
    });
    return { ...d, slots, weatherNote: d.weatherNote };
  });
  return {
    days,
    budgetSummary: cheap
      ? `${prev.budgetSummary}（已按省钱模式下调约 30%）`
      : prev.budgetSummary,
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
  const shots = checkins
    .slice()
    .sort((a, b) => (a.checkedAt < b.checkedAt ? -1 : 1))
    .flatMap((c) => (c.photoUrls || []).map((url, i) => ({
      shotId: `s${shots.length + i + 1}`,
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
}
const blindboxCache = new Map<string, BlindboxCacheEntry>();
let blindboxSeq = 0;

export default function aiHandler(data: Payload) {
  const action = data?.action;
  const p = data?.payload || {};

  switch (action) {
    case 'recommend': {
      const tags: string[] = p.tags || [];
      // 按标签重排匹配度
      const results = RECOMMEND_POOL.map((c) => ({
        ...c,
        matchScore: Math.min(
          99,
          c.matchScore + tags.filter((t) => c.tags.includes(t)).length * 3
        )
      })).sort((a, b) => b.matchScore - a.matchScore).slice(0, 5);
      const rec: Recommendation = {
        _id: `rec_${Date.now()}`,
        inputTags: tags,
        results,
        cached: false,
        createdAt: now()
      };
      return delay(rec, 1500);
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
      blindboxCache.set(id, { reveal: pickOutcome(id), revealed: false, constraints });
      return delay({ blindboxId: id, candidateCount: 3 }, 1200);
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
      // 我的未揭晓盲盒（记录续开演示：id 含时间戳，倒序即最新在前）
      const list: BlindboxRecord[] = [...blindboxCache.entries()]
        .filter(([, v]) => !v.revealed)
        .sort((a, b) => (a[0] < b[0] ? 1 : -1))
        .slice(0, 20)
        .map(([id, v]) => ({
          _id: id,
          constraints: v.constraints,
          candidateCount: 3,
          createdAt: now()
        }));
      return delay({ list }, 600);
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
