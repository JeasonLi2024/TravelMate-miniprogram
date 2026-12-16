/**
 * 统一 SVG 图标库（24 x 24 viewBox）
 *
 * - 每个值只是 <svg> 内部的内容片段（path / circle / line / rect 等），不带外壳
 * - 统一线性风格：fill="none" / stroke="currentColor" / stroke-width 1.8 / 圆角端点
 * - 不在片段中写死颜色（stroke 统一用 currentColor），个别实心圆点用 fill="currentColor"
 * - 供 Icon 组件包成 data-URI 后交给 <Image> 渲染（小程序不支持内联 <svg>）
 */

const STROKE =
  'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';

const svgPath = (d: string) => `<path ${STROKE} d="${d}" />`;
const svgCircle = (cx: number, cy: number, r: number) =>
  `<circle ${STROKE} cx="${cx}" cy="${cy}" r="${r}" />`;
const svgRect = (x: number, y: number, w: number, h: number, rx: number) =>
  `<rect ${STROKE} x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" />`;

// —— IconPark 归一化辅助（来源 github.com/bytedance/IconPark，MIT）——
// 48 viewBox → scale(0.5) 等效 24；stroke 3.6 × 0.5 = 1.8，与上方户型权重一致
const ip = (d: string) =>
  `<path fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" d="${d}" />`;
const ipRect = (x: number, y: number, w: number, h: number, rx: number) =>
  `<rect fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" />`;
const ipCircle = (cx: number, cy: number, r: number, solid = false) =>
  solid
    ? `<circle fill="currentColor" stroke="none" cx="${cx}" cy="${cy}" r="${r}" />`
    : `<circle fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" cx="${cx}" cy="${cy}" r="${r}" />`;
const g48 = (inner: string) => `<g transform="scale(0.5)">${inner}</g>`;

export const ICON_NAMES = [
  'map',
  'pin',
  'navigation',
  'route',
  'walk',
  'bike',
  'car',
  'bus',
  'camera',
  'image',
  'users',
  'target',
  'compass',
  'play',
  'pause',
  'chevron-left',
  'chevron-right',
  'sparkles',
  'clock',
  'history',
  'edit',
  'arrow-up',
  'arrow-down',
  'arrow-right',
  'close',
  'plus',
  'minus',
  'trash',
  'refresh',
  'check',
  'cloud-sun',
  'sun',
  'cloud',
  'rain',
  'snow',
  'thunder',
  'fog',
  'search',
  'mountain',
  'mileage',
  'wallet',
  'food',
  'leaf',
  'train',
  'hotel',
  'suitcase',
  'backpack',
  'vote',
  'clipboard',
  'film',
  'chart',
  'calendar',
  'shield',
  'star',
  'star-fill',
  'bell',
  'book',
  'gift',
  'toolbox',
  'graduation',
  'briefcase',
  'carousel',
  'tag',
  'link',
  'castle',
  'island',
  'ski',
  'ferris-wheel',
  'city',
  'camp',
  'music',
  'hiking',
  'night',
  'blossom',
  'ticket',
  'receipt',
  'scale',
  'party',
  'id',
  'shirt',
  'plug',
  'toiletry',
  'pill',
  'hot-spring',
  'lantern',
  'more'
] as const;

export type IconName = (typeof ICON_NAMES)[number];

export const ICON_PATHS: Record<IconName, string> = {
  // 地图：折叠纸面
  map:
    svgPath('M9 4.2 3.6 6.4v13.4L9 17.4l6 2.4 5.4-2.2V4.2L15 6.4 9 4.2Z') +
    svgPath('M9 4.2v13.2M15 6.4v13.4'),

  // 定位点
  pin:
    svgPath(
      'M19.8 10.2c0 5.2-7.8 11.6-7.8 11.6S4.2 15.4 4.2 10.2a7.8 7.8 0 1 1 15.6 0Z'
    ) + svgCircle(12, 10, 2.6),

  // 导航箭头
  navigation: svgPath('M3 11 21.4 2.6 13 21 11 13 3 11Z'),

  // 路线：两个端点 + 曲线连接
  route:
    svgCircle(6, 19, 2.2) +
    svgCircle(18, 5, 2.2) +
    svgPath('M8.2 19h4.2a3.6 3.6 0 0 0 0-7.2h-1.2a3.6 3.6 0 0 1 0-7.2h4.6'),

  // 步行：行人
  walk:
    svgCircle(12.8, 4.2, 1.9) +
    svgPath('M12.8 6.1 11.3 12.3') +
    svgPath('M11.3 12.3 14.2 15.5 15.3 20.1') +
    svgPath('M11.3 12.3 8.9 15.9 8.2 20.1') +
    svgPath('M12.3 7.4 15.5 9.5'),

  // 骑行：自行车（双轮 + 车架 + 车把）
  bike:
    svgCircle(18.5, 17.5, 3.5) +
    svgCircle(5.5, 17.5, 3.5) +
    svgCircle(15, 5, 1) +
    svgPath('M12 17.5V14l-3-3 4-3 2 3h2'),

  // 公交：车身 + 车窗线 + 车轮
  bus:
    svgRect(4.5, 3, 15, 15, 2.5) +
    svgPath('M4.5 10.5h15') +
    svgPath('M8 21.5v-3.5M16 21.5v-3.5') +
    svgCircle(8.2, 14.6, 0.5) +
    svgCircle(15.8, 14.6, 0.5),

  // 车
  car:
    svgPath(
      'M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2'
    ) +
    svgCircle(7, 17, 2) +
    svgPath('M9 17h6') +
    svgCircle(17, 17, 2),

  // 相机
  camera:
    svgPath(
      'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z'
    ) + svgCircle(12, 13, 3),

  // 图片
  image:
    svgRect(3.2, 3.2, 17.6, 17.6, 3) +
    svgCircle(8.8, 8.8, 1.7) +
    svgPath('m20.8 15.6-4.7-4.7a2 2 0 0 0-2.8 0L4 20.4'),

  // 用户组
  users:
    svgPath('M16.4 20.4v-1.6a4 4 0 0 0-4-4H6.6a4 4 0 0 0-4 4v1.6') +
    svgCircle(9.5, 7.4, 3.5) +
    svgPath('M21.4 20.4v-1.6a4 4 0 0 0-3-3.9') +
    svgPath('M16.4 3.9a3.9 3.9 0 0 1 0 7.6'),

  // 靶心：定位 / 校准
  target:
    svgCircle(12, 12, 8.6) +
    svgCircle(12, 12, 4.4) +
    '<circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />',

  // 指南针
  compass:
    svgCircle(12, 12, 9) +
    svgPath('m16.2 7.8-2 5.4a1.4 1.4 0 0 1-.9.9l-5.4 2 2-5.4a1.4 1.4 0 0 1 .9-.9l5.4-2Z'),

  // 播放
  play: svgPath('M7.6 4.9 19 12 7.6 19.1V4.9Z'),

  // 暂停
  pause: svgRect(6.8, 4.8, 3.6, 14.4, 1.2) + svgRect(13.6, 4.8, 3.6, 14.4, 1.2),

  // 左折角
  'chevron-left': svgPath('M14.8 4.6 7.4 12l7.4 7.4'),

  // 右折角
  'chevron-right': svgPath('M9.2 4.6 16.6 12l-7.4 7.4'),

  // 星光：顺路优化
  sparkles:
    svgPath('M11.6 3.4 13.4 8l4.6 1.8-4.6 1.8-1.8 4.6-1.8-4.6L5.2 9.8 9.8 8l1.8-4.6Z') +
    svgPath('m18.4 14.8.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1Z'),

  // 时钟
  clock: svgCircle(12, 12, 8.7) + svgPath('M12 7.2V12l3.3 2'),

  // 历史记录
  history:
    svgPath('M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8') +
    svgPath('M3 3v5h5') +
    svgPath('M12 7v5l4 2'),

  // 编辑（铅笔）
  edit:
    svgPath(
      'M16.9 3.7a2.2 2.2 0 0 1 3.1 3.1L7.9 18.9l-4.3 1.2 1.2-4.3L16.9 3.7Z'
    ) + svgPath('m14.8 5.8 3.1 3.1'),

  // 向上箭头
  'arrow-up': svgPath('M12 20.2V3.8') + svgPath('M5.4 10.4 12 3.8l6.6 6.6'),

  // 向下箭头
  'arrow-down': svgPath('M12 3.8v16.4') + svgPath('M5.4 13.6 12 20.2l6.6-6.6'),

  // 关闭
  close: svgPath('m6 6 12 12M18 6 6 18'),

  // 新增
  plus: svgPath('M12 4.6v14.8M4.6 12h14.8'),

  // 删除（垃圾桶：桶盖 + 提手 + 桶身 + 竖棱；字形覆盖 ~77%×82%，与 book/gift 等图标视觉重量一致）
  trash:
    svgPath('M2.8 5.8h18.4') +
    svgPath('M9 5.8V3.8a1.6 1.6 0 0 1 1.6-1.6h2.8a1.6 1.6 0 0 1 1.6 1.6v2') +
    svgPath('M5.3 5.8l1 14a2.1 2.1 0 0 0 2.1 2h7.1a2.1 2.1 0 0 0 2.1-2l1-14') +
    svgPath('M9.9 10.4v7.4M14.1 10.4v7.4'),

  // 刷新
  refresh:
    svgPath('M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8') +
    svgPath('M21 3v5h-5') +
    svgPath('M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16') +
    svgPath('M8 16H3v5'),

  // 勾选
  check: svgPath('m4.8 12.6 4.9 4.9L19.2 7'),

  // 云 + 太阳：天气
  'cloud-sun':
    svgPath('M12 2.4v2.2') +
    svgPath('m4.9 5.1 1.6 1.6') +
    svgPath('M2.4 12.6h2.2') +
    svgPath('m19.1 5.1-1.6 1.6') +
    svgPath('M15.9 12.9a4 4 0 0 0-5.9-4.1') +
    svgPath('M13 21.6H7.2a4.8 4.8 0 1 1 4.7-5.8H13a2.9 2.9 0 0 1 0 5.8Z'),

  // 晴：太阳 + 射线
  sun:
    svgCircle(12, 12, 4.2) +
    svgPath(
      'M12 2.4v2.4M12 19.2v2.4M2.4 12h2.4M19.2 12h2.4M5.2 5.2l1.7 1.7M17.1 17.1l1.7 1.7M18.8 5.2l-1.7 1.7M6.9 17.1l-1.7 1.7'
    ),

  // 阴 / 多云：云朵轮廓
  cloud: svgPath('M6.8 18.6h10.4a3.9 3.9 0 0 0 .3-7.8 5.6 5.6 0 0 0-10.8-1 4.4 4.4 0 0 0 .1 8.8Z'),

  // 雨：云 + 3 条斜线
  rain:
    svgPath('M6.8 15.2h10.4a3.9 3.9 0 0 0 .3-7.8 5.6 5.6 0 0 0-10.8-1 4.4 4.4 0 0 0 .1 8.8Z') +
    svgPath('M8.6 18.2 7.6 21M12.5 18.2 11.5 21M16.4 18.2 15.4 21'),

  // 雪：云 + 3 个雪花十字
  snow:
    svgPath('M6.8 15.2h10.4a3.9 3.9 0 0 0 .3-7.8 5.6 5.6 0 0 0-10.8-1 4.4 4.4 0 0 0 .1 8.8Z') +
    svgPath('M8.4 18.4v2.4M7.2 19.6h2.4') +
    svgPath('M12 18.4v2.4M10.8 19.6h2.4') +
    svgPath('M15.6 18.4v2.4M14.4 19.6h2.4'),

  // 雷：云 + 闪电
  thunder:
    svgPath('M6.8 15.2h10.4a3.9 3.9 0 0 0 .3-7.8 5.6 5.6 0 0 0-10.8-1 4.4 4.4 0 0 0 .1 8.8Z') +
    svgPath('m12.9 14.4-2.8 4h2.3l-1 3.4 3.3-4.5h-2.3l.5-2.9Z'),

  // 雾 / 霾：云 + 3 条横线
  fog:
    svgPath('M6.8 12.2h10.4a3.4 3.4 0 0 0 .3-6.8 5 5 0 0 0-9.6-.9 4 4 0 0 0-1.1 7.7Z') +
    svgPath('M4.6 16h14.8M6.4 18.8h11.2M8.2 21.6h7.6'),

  // 搜索：放大镜
  search: svgCircle(11, 11, 6.4) + svgPath('m15.7 15.7 4.2 4.2'),

  // 山：目的地
  mountain: svgPath('M8.2 3.4l4 8 4.8-4.8 5 14.8H2.2l6-18Z'),

  // 里程：路面 + 刻度
  mileage:
    svgPath('M8.8 3.4 4.6 20.6M15.2 3.4l4.2 17.2') +
    svgPath('M12 4.6v2.6M12 10.4v2.6M12 16.2v2.6'),

  // 钱包：包身 + 卡位（B1-5，替代 💰）
  wallet:
    svgRect(3, 6.5, 18, 12, 2.5) +
    svgPath('M3 10h12') +
    svgPath('M21 12.5h-4a1.8 1.8 0 0 0 0 3.6h4'),

  // 美食：碗 + 热气（B1-5，替代 🍜）
  food:
    svgPath('M4 11h16c0 5-3.6 8-8 8s-8-3-8-8Z') +
    svgPath('M9.2 7.6c0-1 .8-1.5.8-2.6M14 7.6c0-1 .8-1.5.8-2.6'),

  // 轻松：叶片 + 叶脉（B1-5，替代 🦥）
  leaf:
    svgPath('M5 19C5 10 12 4 20 4c0 8-6 15-15 15Z') +
    svgPath('M8 16c2-4 6-7 9-8'),

  // 火车：车身 + 窗线 + 轨道（B1-5，替代 🚄）
  train:
    svgRect(5, 3.5, 14, 13.5, 3) +
    svgPath('M5 10.5h14') +
    svgCircle(8.5, 13.8, 0.6) +
    svgCircle(15.5, 13.8, 0.6) +
    svgPath('M7.5 17 5.5 21M16.5 17l2 4'),

  // 住宿：床架 + 枕头（B1-5，替代 🏨）
  hotel:
    svgPath('M3 6.5v12M3 15.5h18v3') +
    svgPath('M3 12.5h18') +
    svgPath('M21 18.5v-6a2 2 0 0 0-2-2h-8v3') +
    svgCircle(6.5, 10.5, 1.8),

  // 行李箱：箱体 + 拉杆 + 分隔带（B1-5，替代 🧳）
  suitcase:
    svgRect(4, 7, 16, 13, 2.5) +
    svgPath('M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7') +
    svgPath('M4 12h16'),

  // —— 以下为本轮（icon-migration-full）新增：IconPark 归一化 + 手绘补齐 ——

  // 双肩背包（IconPark Clothes/backpack；替代 🎒 待准备）
  backpack: g48(
    ip('M19 9.6V4h-6v10') +
      ip('M29 9.6V4h6v10') +
      ip('M11 20c0-5.5 4.5-10 10-10h6c5.5 0 10 4.5 10 10v20a4 4 0 0 1-4 4H15a4 4 0 0 1-4-4V20Z') +
      ip('M11 29H5v10h6') +
      ip('M37 29h6v10h-6') +
      ip('M28 23v4') +
      ip('M17 23h14')
  ),

  // 投票箱（手绘 24 画布：选票落入箱体投票口；替代 🗳️）
  // 注意：不能用 g48 包装——g48 会再缩 0.5，24 坐标系的内容会缩到左上角 1/4
  vote: svgRect(9.2, 3.6, 5.6, 5.2, 0.8) +
    svgPath('M12 8.8v2.4') +
    svgRect(4.5, 11.2, 15, 9, 2) +
    svgPath('M9.3 13.8h5.4'),

  // 剪贴板（IconPark Office/clipboard；替代 📋 行程）
  clipboard: g48(
    ip('M17 7h-7a2 2 0 0 0-2 2v33a2 2 0 0 0 2 2h28a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-7') +
      ipRect(17, 4, 14, 6, 0)
  ),

  // 胶片（IconPark Music/film；替代 🎞️/🎬 回顾与素材包）
  film: g48(
    ipRect(6, 6, 36, 36, 3) +
      ip('M16 6v36') +
      ip('M32 6v36') +
      ip('M6 15h10') +
      ip('M32 15h10') +
      ip('M6 33h10') +
      ip('M6 24h36') +
      ip('M32 33h10')
  ),

  // 柱状图（IconPark Charts/chart-histogram；替代 📊 统计）
  chart: g48(ip('M6 6v36h36') + ip('M14 30v4') + ip('M22 22v12') + ip('M30 6v28') + ip('M38 14v20')),

  // 日历（IconPark Time/calendar-three；替代 🗓/🌤️ 日期区间）
  calendar: g48(
    ipRect(4, 8, 40, 36, 2) +
      ip('M4 20h40') +
      ip('M4 32h40') +
      ip('M17 4v8') +
      ip('M31 4v8') +
      ip('M17 20v24') +
      ip('M31 20v24')
  ),

  // 盾牌（IconPark Safe/shield；替代 🛡️ 安全确认/透明卡）
  shield: g48(
    ip('M6 8.3 24 3l18 5.3v10.8c0 11.3-7.2 21.4-18 24.9-10.8-3.6-18-13.6-18-24.9V8.3Z')
  ),

  // 星（描边，IconPark Edit/star；替代 ⭐/★ 评分）
  star: g48(ip('M24 5l-6.1 12.5L4 19.5l10.1 9.8-2.4 13.7L24 36.4 36.3 43l-2.4-13.7L44 19.5l-13.8-2L24 5Z')),

  // 星（实心：星级形变第二态，morphicons 思路的 CSS 切换）
  'star-fill': g48(
    '<path fill="currentColor" stroke="none" stroke-linejoin="round" d="M24 5l-6.1 12.5L4 19.5l10.1 9.8-2.4 13.7L24 36.4 36.3 43l-2.4-13.7L44 19.5l-13.8-2L24 5Z" />'
  ),

  // 铃铛（IconPark Music/remind，去实心穹顶保留轮廓；替代 🔔 提醒）
  bell: g48(
    ip('M10 38V18C10 10.3 16.3 4 24 4s14 6.3 14 14v20') +
      ip('M4 38h40') +
      ip('M24 44c2.8 0 5-2.2 5-5v-1H19v1c0 2.8 2.2 5 5 5Z')
  ),

  // 书（IconPark Office/book；替代 📖 故事/攻略入口）
  book: g48(
    ip('M8 40V10c0-3.3 2.9-6 6.4-6H40v32H14.4C9.4 36 8 36.7 8 40Z') +
      ip('M12 44h28v-8H12a4 4 0 1 0 0 8Z')
  ),

  // 礼盒（IconPark Money/gift；替代 🎁 盲盒）
  gift: g48(
    ip('M41 44V20H7v24h34Z') +
      ip('M24 44V20') +
      ip('M7 44h34') +
      ipRect(4, 12, 40, 8, 0) +
      ip('M16 4l8 8 8-8')
  ),

  // 工具箱（手绘 24 画布：箱体 + 提手 + 卡扣；替代 🧰）
  toolbox:
    svgRect(3.4, 9, 17.2, 11.2, 2.2) +
    svgPath('M8.6 9V7.5a3.4 3.4 0 0 1 6.8 0V9') +
    svgPath('M10.4 13.6h3.2') +
    svgPath('M6.7 12.3v2.6') +
    svgPath('M17.3 12.3v2.6'),

  // 旋转木马（IconPark Components/carousel；替代 🎠）
  carousel: g48(
    ipRect(4, 9, 40, 28, 2) +
      ip('M28 17h-8v12h8V17Z') +
      ip('M44 17h-8v12h8') +
      ip('M4 17h8v12H4') +
      ip('M4 13v20') +
      ip('M44 13v20')
  ),

  // 标签（IconPark Base/tag-one；替代 🏷️）
  tag: g48(
    ip('M42.2 29.2 29.3 42.1a3.5 3.5 0 0 1-5 0L8 26V8h18l16.2 16.2a3.5 3.5 0 0 1 0 5Z') +
      ipCircle(18.5, 18.5, 2.5, true)
  ),

  // 减号（IconPark Character/minus；盲盒数量步进器）
  minus: g48(ip('M10.5 24h28')),

  // 链接（IconPark Office/link；替代 🔗 复制链接）
  link: g48(
    ip('M24.7 9.6 9.9 24.4a7.7 7.7 0 0 0 10.9 10.9l17.7-17.7a7.7 7.7 0 0 0-10.9-10.9L14.1 20.1a4.3 4.3 0 0 0 6.1 6.1L35 11.3')
  ),

  // 城门（IconPark Build/castle，去漂浮旗子保留主体；替代 🏯 人文古迹）
  castle: g48(
    ip('M44 44V26h-4v-9h-6v9h-6v-5l-4-4-4 4v5h-6v-9H8v9H4v18h14v-4a6 6 0 0 1 12 0v4h14Z')
  ),

  // 海岛（手绘 24 画布：椰树 + 沙丘；替代 🏝️ 海岛度假）
  island:
    svgPath('M3.8 18.6c2.6-1.8 13.8-1.8 16.4 0') +
    svgPath('M2.8 21h18.4') +
    svgPath('M13.6 17.4c-.4-3.1 0-5.8 1.1-8.1') +
    svgPath('M14.7 9.3C12.2 7.6 9.4 7.5 7 9.1') +
    svgPath('M14.7 9.3c2.4-1.8 5.2-1.8 7.6-.2') +
    svgPath('M14.7 9.3c-.6-2.7.2-5 2.2-6.8'),

  // 滑雪（IconPark Sports/skiing-nordic；替代 ⛷️）
  ski: g48(
    ipCircle(24, 9, 5) +
      ip('M34 24h-6l-6-5-3 10 6 6 2 9') +
      ip('M17 34l-2 5-6 5') +
      ip('M5 44h34l5-7') +
      ip('M34 24v20')
  ),

  // 摩天轮（IconPark Build/ferris-wheel，简化轮辐；替代 🎡 亲子同游）
  'ferris-wheel': g48(
    ipCircle(24, 22, 15) +
      ip('M9 44l8.6-13.4') +
      ip('M39 44l-8.6-13.4') +
      ip('M24 22V7M24 22 12 13M24 22l12-9M24 22l-14 5M24 22l14 5M24 22v15') +
      ipCircle(24, 7, 3) +
      ipCircle(12, 13, 3) +
      ipCircle(36, 13, 3) +
      ipCircle(10, 27, 3) +
      ipCircle(38, 27, 3) +
      ipCircle(24, 37, 3) +
      ipCircle(24, 22, 3, true) +
      ip('M6 44h8M34 44h8')
  ),

  // 城市楼宇（IconPark Build/city-one；替代 🌆 城市漫游）
  city: g48(
    ip('M4 42h40') +
      ipRect(8, 22, 12, 20, 2) +
      ipRect(20, 4, 20, 38, 2) +
      ip('M28 32h4') +
      ip('M12 32h4') +
      ip('M28 23h4') +
      ip('M28 14h4')
  ),

  // 露营（IconPark Travel/camp；替代 ⛺ 露营星空）
  camp: g48(
    ip('M44 35h-4L24 6.5 8 35H4') +
      ip('M24 31c-2.8 0-5 3.6-5 8v2h10v-2c0-4.4-2.2-8-5-8Z') +
      ip('M4 41h40') +
      ip('M15 23s5-4 9-4 9 4 9 4') +
      ip('M40 6l-2 3 2 3M40 6l2 3-2 3') +
      ip('M7 17l-1 2 1 2M7 17l1 2-1 2')
  ),

  // 音符（IconPark Music/music；替代 🎸 音乐节）
  music: g48(
    ip('M30 34.5a3.5 3.5 0 0 1 3.5-3.5H41v3.4a3.6 3.6 0 0 1-3.6 3.6H33.5a3.5 3.5 0 0 1-3.5-3.5Z') +
      ip('M6 38.5A3.5 3.5 0 0 1 9.5 35H16v3.4a3.6 3.6 0 0 1-3.6 3.6H9.5A3.5 3.5 0 0 1 6 38.5Z') +
      ip('M16 18 41 12.1') +
      ip('M16 38V10l25-6v29.7')
  ),

  // 登山靴（IconPark Clothes/boots；替代 🥾 徒步登山）
  hiking: g48(ip('M19 4h16l-4 32 1.2.6a6 6 0 0 1 2.8 4.4V44H10v-2l13-6-4-32Z') + ip('M20 12h14')),

  // 月亮（IconPark Weather/moon；替代 🌃 夜市烟火气）
  night: g48(
    ip('M28.1 4.4C22.6 5.8 18.5 10.8 18.5 16.7c0 7 5.7 12.8 12.8 12.8 5.9 0 10.9-4.1 12.3-9.5.3 1.3.4 2.7.4 4a20 20 0 1 1-20-20c1.4 0 2.7.1 4.1.4Z')
  ),

  // 花朵（IconPark Energy/blossom；替代 🌸 春）
  blossom: g48(
    ip('M23.3 6C31 6.5 31.2 14.4 30.3 17.6c9.4-3 13 1.2 13.6 3.7 1.1 5.9-4.5 7.7-7.5 7.9 6 7.4 3.1 11.1.9 12.1-6.7 1.9-10.6-2.9-11.7-5.6-3 6.3-8.1 6.7-10.3 6-6.4-1.8-3.6-8.5-1.4-11.6-9-1.5-10.3-5.9-9.8-7.9 1.5-7.4 9.4-6.2 13.1-4.6C15.7 8 20.6 5.9 23.3 6Z') +
      ip('M25 26l-4 5') +
      ip('M19 25l6 1') +
      ip('M24 19l1 7') +
      ip('M31 24l-6 2') +
      ip('M25 26l5 4')
  ),

  // 门票（IconPark Travel/tickets-one；替代 🎫 账单分类）
  ticket: g48(
    '<rect fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" x="5" y="42" width="26" height="38" rx="2" transform="rotate(-90 5 42)" />' +
      ip('M9 16 32 5l5 11') +
      ipCircle(13, 23, 2, true) +
      ipCircle(13, 29, 2, true) +
      ipCircle(13, 35, 2, true) +
      ip('M21 35h4l11-12') +
      ip('M24 29h6')
  ),

  // 收据（IconPark Base/bill；替代 🧾 记账）
  receipt: g48(
    ip('M10 6a2 2 0 0 1 2-2h24a2 2 0 0 1 2 2v38l-7-5-7 5-7-5-7 5V6Z') +
      ip('M18 22h12') +
      ip('M18 30h12') +
      ip('M18 14h12')
  ),

  // 天平（手绘 24 画布：横梁 + 双秤盘 + 支柱；替代 ⚖️ 结清建议）
  scale:
    svgPath('M12 4v14.4') +
    svgPath('M5.4 6.6h13.2') +
    svgPath('M5.4 6.6 3.2 12M5.4 6.6 7.6 12') +
    svgPath('M2.9 12a2.5 2.5 0 0 0 5 0') +
    svgPath('M18.6 6.6l-2.2 5.4M18.6 6.6l2.2 5.4') +
    svgPath('M16.1 12a2.5 2.5 0 0 0 5 0') +
    svgPath('M8.4 18.4h7.2'),

  // 礼花（IconPark Others/fireworks；替代 🎉 两清庆祝）
  party: g48(
    ip('M6 42 14.7 17.3 31 34 6 42Z') +
      ip('M23 19l5-5c2.7-2.7 3-5 1-7') +
      ip('M29 25l5-5c3.3-3.3 6.7-3.3 10 0') +
      ipCircle(20, 5, 2, true) +
      ipCircle(42, 4, 2, true) +
      ipCircle(42, 27, 2, true) +
      ipCircle(39, 36, 2, true)
  ),

  // 证件卡（IconPark Others/id-card；替代 🪪 打包清单-证件）
  id: g48(
    ip('M42 8H6a2 2 0 0 0-2 2v28a2 2 0 0 0 2 2h36a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2Z') +
      ip('M36 16h-8v8h8v-8Z') +
      ip('M12 32h24') +
      ip('M12 16h6') +
      ip('M12 24h6')
  ),

  // 短袖（IconPark Clothes/t-shirt；替代 👕 打包清单-衣物）
  shirt: g48(ip('M9 9 18 4h12l9 5 4 15-8 6v14H13V30l-8-6L9 9Z') + ip('M13 31v-7') + ip('M35 31v-7')),

  // 插头（IconPark Hardware/plug；替代 🔌 打包清单-数码）
  plug: g48(
    ip('M6 14h36v10c-4 8-10 12-18 12S10 32 6 24V14Z') +
      ip('M33 34l-1 10H16l-1-10') +
      ip('M22 24h4') +
      ip('M16 4v8') +
      ip('M32 4v8')
  ),

  // 洗护瓶（IconPark Makeups/lotion；替代 🧴 打包清单-洗护）
  toiletry: g48(
    ipRect(17, 37, 14, 7, 0) +
      ip('M36 4H12s0 8 1 17c1 9 4 16 4 16h14s3-7 4-16c1-9 1-17 1-17Z') +
      ip('M20.6 21.9a12 12 0 0 0 3.1-5.9c1 1.4 3.3 4.9 4 6.8.9 2.4-1.3 5.2-4 5.2s-4.9-3.8-3.1-6.1Z') +
      ip('M13 10h22')
  ),

  // 药丸（IconPark Health/pill；替代 💊 打包清单-药品）
  pill: g48(
    ip('M5.6 22.6a3 3 0 0 1 0-4.2L18.3 5.6a3 3 0 0 1 4.3 0l19.8 19.8a3 3 0 0 1 0 4.2L29.7 42.4a3 3 0 0 1-4.3 0L5.6 22.6Z') +
      ipCircle(14.8, 20.5, 2, true) +
      ipCircle(23.3, 28.9, 2, true) +
      ipCircle(19.1, 24.7, 2, true) +
      ipCircle(27.5, 33.2, 2, true) +
      ipCircle(20.5, 14.8, 2, true) +
      ipCircle(29, 23.3, 2, true) +
      ipCircle(24.7, 19.1, 2, true) +
      ipCircle(33.2, 27.5, 2, true)
  ),

  // 右向箭头（手绘；替代 → 日期区间/转账方向）
  'arrow-right': svgPath('M3.6 12h16.8') + svgPath('M13.8 5.4 20.4 12l-6.6 6.6'),

  // 温泉（手绘：泉池 + 双股热气；替代 ♨️ 温泉疗愈）
  'hot-spring':
    svgPath('M3.4 15.6h17.2c0 3.2-3.9 5.4-8.6 5.4s-8.6-2.2-8.6-5.4Z') +
    svgPath('M9 11c-1.2-1.1-1.2-2.3 0-3.4s1.2-2.3 0-3.4') +
    svgPath('M15 11c-1.2-1.1-1.2-2.3 0-3.4s1.2-2.3 0-3.4') +
    svgPath('M8 17.9c1.6-.7 6.4-.7 8 0'),

  // 灯笼（手绘：上下盖 + 椭圆灯体 + 灯骨 + 流苏；替代 🏮 古镇烟火）
  lantern:
    svgRect(9.6, 3.4, 4.8, 2.2, 0.6) +
    svgPath('M5.6 12c0-3.3 2.9-5.9 6.4-5.9s6.4 2.6 6.4 5.9-2.9 5.9-6.4 5.9-6.4-2.6-6.4-5.9Z') +
    svgPath('M12 6.1v11.8') +
    svgPath('M6.9 9.2c-1 1.8-1 3.8 0 5.6') +
    svgPath('M17.1 9.2c1 1.8 1 3.8 0 5.6') +
    svgRect(10.2, 18.6, 3.6, 1.8, 0.6) +
    svgPath('M12 20.4v1.6'),

  // 更多操作（横排三个实心圆点「…」；打卡动态举报等次级操作入口）
  more:
    '<circle fill="currentColor" cx="5.2" cy="12" r="1.8" />' +
    '<circle fill="currentColor" cx="12" cy="12" r="1.8" />' +
    '<circle fill="currentColor" cx="18.8" cy="12" r="1.8" />',

  // 学位帽（学生身份全站统一右侧标识；线性 1.8，无文字标签）
  graduation:
    svgPath('M22 10L12 5 2 10l10 5 10-5Z') +
    svgPath('M6 12v5c3 2 9 2 12 0v-5'),

  // 公文包（社会/大众出行身份圈层图标）
  briefcase:
    svgRect(3, 7, 18, 13, 2) +
    svgPath('M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2')
};
