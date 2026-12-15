// ============================================
// 打包清单规则库：场景模板 × 行程天数 × 兴趣标签
// 纯规则实现；generatedBy: 'llm' 预留 AI 升级
// ============================================
import dayjs from 'dayjs';
import type {
  ChecklistScene,
  ChecklistCategory,
  ChecklistItem,
  Forecast
} from '@/types';
import type { IconName } from '@/components/Icon/icons';

/** 场景选项元信息 */
export const SCENE_OPTIONS: {
  value: ChecklistScene;
  icon: IconName;
  desc: string;
}[] = [
  { value: '城市', icon: 'city', desc: '漫游 · 美食 · 市集' },
  { value: '海岛', icon: 'island', desc: '阳光 · 泳装 · 防晒' },
  { value: '徒步', icon: 'hiking', desc: '登山 · 露营 · 装备' },
  { value: '亲子', icon: 'ferris-wheel', desc: '带娃 · 安全 · 常备' },
  { value: '冬雪', icon: 'ski', desc: '滑雪 · 御寒 · 保暖' },
  { value: '毕业旅行', icon: 'id', desc: '学士服 · 拍立得 · 纪念' },
  { value: '社团团建', icon: 'users', desc: '队旗 · 桌游 · 破冰' },
  { value: '周末轻装', icon: 'backpack', desc: '双肩包 · 青旅 · 轻装' }
];

/** 分类元信息 */
export const CATEGORY_META: Record<ChecklistCategory, { icon: IconName }> = {
  证件: { icon: 'id' },
  衣物: { icon: 'shirt' },
  数码: { icon: 'plug' },
  洗护: { icon: 'toiletry' },
  药品: { icon: 'pill' },
  其他: { icon: 'backpack' }
};

interface TplItem {
  name: string;
  category: ChecklistCategory;
}

/** 各场景基础模板 */
const SCENE_TEMPLATES: Record<ChecklistScene, TplItem[]> = {
  城市: [
    { name: '身份证', category: '证件' },
    { name: '学生证（景区/高铁半价）', category: '证件' },
    { name: '校园卡 / 宿舍钥匙', category: '证件' },
    { name: '现金 / 银行卡', category: '证件' },
    { name: '交通卡 / 出行码', category: '证件' },
    { name: '雨伞', category: '其他' },
    { name: '舒适步行鞋', category: '衣物' },
    { name: '便携购物袋', category: '其他' }
  ],
  海岛: [
    { name: '身份证', category: '证件' },
    { name: '学生证（景区/高铁半价）', category: '证件' },
    { name: '校园卡 / 宿舍钥匙', category: '证件' },
    { name: '现金 / 银行卡', category: '证件' },
    { name: '泳衣', category: '衣物' },
    { name: '防晒霜 SPF50+', category: '洗护' },
    { name: '晒后修复芦荟胶', category: '药品' },
    { name: '遮阳帽 / 墨镜', category: '衣物' },
    { name: '沙滩拖鞋', category: '衣物' },
    { name: '防水手机袋', category: '数码' }
  ],
  徒步: [
    { name: '身份证', category: '证件' },
    { name: '学生证（景区/高铁半价）', category: '证件' },
    { name: '校园卡 / 宿舍钥匙', category: '证件' },
    { name: '现金 / 银行卡', category: '证件' },
    { name: '登山鞋', category: '衣物' },
    { name: '冲锋衣 / 速干衣', category: '衣物' },
    { name: '登山杖', category: '其他' },
    { name: '头灯 / 手电', category: '数码' },
    { name: '驱蚊液', category: '药品' },
    { name: '急救包 / 创可贴', category: '药品' },
    { name: '雨衣', category: '其他' }
  ],
  亲子: [
    { name: '身份证', category: '证件' },
    { name: '学生证（景区/高铁半价）', category: '证件' },
    { name: '校园卡 / 宿舍钥匙', category: '证件' },
    { name: '现金 / 银行卡', category: '证件' },
    { name: '儿童水杯', category: '其他' },
    { name: '宝宝零食 / 辅食', category: '其他' },
    { name: '湿巾 / 纸巾', category: '洗护' },
    { name: '儿童常用药', category: '药品' },
    { name: '安抚玩具 / 绘本', category: '其他' },
    { name: '备用衣物（易脏易汗）', category: '衣物' }
  ],
  冬雪: [
    { name: '身份证', category: '证件' },
    { name: '学生证（景区/高铁半价）', category: '证件' },
    { name: '校园卡 / 宿舍钥匙', category: '证件' },
    { name: '现金 / 银行卡', category: '证件' },
    { name: '羽绒服', category: '衣物' },
    { name: '雪地靴 / 防滑鞋', category: '衣物' },
    { name: '保暖手套 / 围巾', category: '衣物' },
    { name: '暖宝宝', category: '其他' },
    { name: '润唇膏 / 保湿霜', category: '洗护' },
    { name: '冻疮膏', category: '药品' }
  ],
  毕业旅行: [
    { name: '身份证', category: '证件' },
    { name: '学生证（景区/高铁半价）', category: '证件' },
    { name: '校园卡 / 宿舍钥匙', category: '证件' },
    { name: '现金 / 银行卡', category: '证件' },
    { name: '学士服 / 领结帽穗', category: '衣物' },
    { name: '拍立得与相纸', category: '数码' },
    { name: '三脚架 / 蓝牙遥控器', category: '数码' },
    { name: '纪念明信片与签字笔', category: '其他' }
  ],
  社团团建: [
    { name: '身份证', category: '证件' },
    { name: '学生证（景区/高铁半价）', category: '证件' },
    { name: '校园卡 / 宿舍钥匙', category: '证件' },
    { name: '现金 / 银行卡', category: '证件' },
    { name: '队旗 / 活动横幅', category: '其他' },
    { name: '破冰桌游 / 扑克牌', category: '其他' },
    { name: '便携蓝牙音箱 / 扩音器', category: '数码' },
    { name: '急救包 / 创可贴', category: '药品' }
  ],
  周末轻装: [
    { name: '身份证', category: '证件' },
    { name: '学生证（景区/高铁半价）', category: '证件' },
    { name: '校园卡 / 宿舍钥匙', category: '证件' },
    { name: '轻便双肩包', category: '其他' },
    { name: '折叠晴雨伞', category: '其他' },
    { name: '青旅便携洗漱 / 拖鞋', category: '洗护' },
    { name: '遮光眼罩 / 隔音耳塞', category: '其他' }
  ]
};

/** 通用基础项（全场景叠加） */
const COMMON_ITEMS: TplItem[] = [
  { name: '手机充电器', category: '数码' },
  { name: '充电宝', category: '数码' },
  { name: '耳机', category: '数码' },
  { name: '牙刷牙膏', category: '洗护' },
  { name: '护肤 / 化妆品', category: '洗护' },
  { name: '毛巾', category: '洗护' },
  { name: '感冒药', category: '药品' },
  { name: '肠胃药', category: '药品' }
];

/** 兴趣标签 → 附加项 */
const TAG_EXTRAS: Record<string, TplItem[]> = {
  摄影出片: [
    { name: '相机 / 镜头', category: '数码' },
    { name: '备用存储卡与电池', category: '数码' }
  ],
  露营星空: [
    { name: '露营灯', category: '数码' },
    { name: '防潮垫', category: '其他' }
  ],
  温泉疗愈: [
    { name: '泳衣（温泉用）', category: '衣物' },
    { name: '速干毛巾', category: '洗护' }
  ],
  美食寻味: [{ name: '健胃消食片', category: '药品' }],
  徒步登山: [{ name: '护膝', category: '其他' }],
  亲子同游: [{ name: '婴儿车 / 腰凳', category: '其他' }],
  博物馆控: [{ name: '笔记本与笔', category: '其他' }]
};

/** 行程天数 → 附加项 */
function dayExtras(days: number): TplItem[] {
  const extras: TplItem[] = [
    { name: `换洗衣物 ×${Math.min(days, 7)}`, category: '衣物' },
    { name: '睡衣', category: '衣物' },
    { name: '外套', category: '衣物' }
  ];
  if (days >= 3) extras.push({ name: '备用袜子 ×2', category: '衣物' });
  if (days >= 5) extras.push({ name: '便携洗衣液', category: '洗护' });
  return extras;
}

/** 按校园模板或用户兴趣标签猜测默认场景 */
export function guessScene(
  interestTags: string[] = [],
  templateKey?: string
): ChecklistScene {
  if (templateKey === 'graduation') return '毕业旅行';
  if (templateKey === 'club') return '社团团建';
  if (templateKey === 'weekend') return '周末轻装';
  if (interestTags.includes('亲子同游')) return '亲子';
  if (interestTags.includes('海岛度假')) return '海岛';
  if (interestTags.includes('滑雪冰雪')) return '冬雪';
  if (
    interestTags.includes('徒步登山') ||
    interestTags.includes('露营星空')
  ) {
    return '徒步';
  }
  return '城市';
}

/** 行程天数（含首尾） */
export function tripDays(startDate: string, endDate: string): number {
  const s = dayjs(startDate);
  const e = dayjs(endDate);
  if (!s.isValid() || !e.isValid()) return 1;
  return Math.max(1, e.diff(s, 'day') + 1);
}

/** 生成清单条目：场景模板 + 通用项 + 天数附加 + 标签附加（去重） */
export function generateChecklistItems(
  scene: ChecklistScene,
  days: number,
  interestTags: string[] = []
): ChecklistItem[] {
  const merged: TplItem[] = [
    ...SCENE_TEMPLATES[scene],
    ...COMMON_ITEMS,
    ...dayExtras(days)
  ];
  interestTags.forEach((tag) => {
    (TAG_EXTRAS[tag] || []).forEach((it) => merged.push(it));
  });
  const seen = new Set<string>();
  const items: ChecklistItem[] = [];
  merged.forEach((it) => {
    if (seen.has(it.name)) return;
    seen.add(it.name);
    items.push({
      id: `it_${items.length}_${it.category}`,
      name: it.name,
      category: it.category,
      checked: false
    });
  });
  return items;
}

/** 分类展示顺序 */
export const CATEGORY_ORDER: ChecklistCategory[] = [
  '证件',
  '衣物',
  '数码',
  '洗护',
  '药品',
  '其他'
];

/**
 * 天气加项（M4 清单联动）：距出发 ≤3 天生成清单时按目的地天气补项
 * 雨 → 雨具 / 高温 → 防晒 / 低温 → 保暖；返回调整后的清单与加项数
 * forecast 为 null（天气源不可用）时不调整
 */
export function weatherAdjust(
  items: ChecklistItem[],
  forecast: Forecast | null
): { items: ChecklistItem[]; adjusted: number } {
  if (!forecast || !Array.isArray(forecast.days) || forecast.days.length === 0) {
    return { items, adjusted: 0 };
  }
  const rain = forecast.days.some((d) => /雨/.test(d.text));
  const hot = forecast.days.some((d) => d.tempMax >= 32);
  const cold = forecast.days.some((d) => d.tempMin <= 5);
  const extras: { name: string; category: ChecklistCategory }[] = [];
  if (rain) {
    extras.push({ name: '雨伞/雨衣', category: '其他' }, { name: '防水袋', category: '其他' });
  }
  if (hot) {
    extras.push({ name: '防晒霜 SPF50+', category: '洗护' }, { name: '遮阳帽', category: '衣物' });
  }
  if (cold) {
    extras.push({ name: '厚外套/羽绒服', category: '衣物' }, { name: '保暖围巾手套', category: '衣物' });
  }
  const names = new Set(items.map((i) => i.name));
  const add = extras.filter((e) => !names.has(e.name));
  if (add.length === 0) return { items, adjusted: 0 };
  return {
    items: [
      ...items,
      ...add.map((e, i) => ({
        id: `it_weather_${i}_${e.category}`,
        name: e.name,
        category: e.category,
        checked: false
      }))
    ],
    adjusted: add.length
  };
}
