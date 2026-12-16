# AGENTS.md — 出行搭子（旅游搭子）小程序

> 技术栈：Taro 4 + React 18 + TypeScript + Sass + Zustand；微信云开发（云函数 / 云数据库 / 云存储）+ 云开发 AI。
> 本文件记录「开发遵循」。需求与架构的权威来源仍是 `docs/`（PRD、技术架构、数据库、页面交互、详细设计、里程碑）与 `.trae/specs/<change-id>/`（每次变更的 spec / tasks / checklist）；技术实现（框架、组件、API、云开发、AI 能力）以微信小程序官方文档为主要参照，见开发遵循 3。

---

## 开发遵循 1：前端设计规范（方案二 · 现代轻盈 UI Kit + 手账记忆底蕴）

### 1.1 视觉基调

- **品牌核心与暖象牙通透底**：墨绿 `#2E4B3F`（主色：主按钮、选中态、品牌标题，Hero 渐变 `linear-gradient(140deg, #1F352C 0%, #2E4B3F 55%, #416857 100%)`）/ 赭石金 `#B98E5F`（强调：角标、进度、点缀）/ 暖象牙 `#F8F6F1`（全局页面主底色）。`#F3E9D2` 羊皮纸底色专供活点地图与纪念海报。
- **卡片与浮层层次**：纯白卡片搭配**柔和半透明描边** `rgba(46, 75, 63, 0.08)` 与**柔和双层投影** `0 10rpx 36rpx rgba(31, 53, 44, 0.07), 0 2rpx 6rpx rgba(31, 53, 44, 0.04)`；大卡片圆角统一提质为 `32rpx / 44rpx`（`20rpx–24rpx` 仅保留作内嵌小卡），标签与按钮全圆角胶囊 `999rpx`；分段切换器使用通透底槽 `rgba(46, 75, 63, 0.06)` + 激活态纯白浮片 `#FFFFFF` 配 `#2E4B3F` 文字。
- **字体**：页面展示大标题与统计/倒计时数字、长图海报用衬线感（`'Times New Roman', 'Songti SC', 'SimSun', serif`——Times 数字为等高字形，与宋体汉字混排不错位）；卡片标题、导航标题与正文用现代无衬线（`-apple-system, BlinkMacSystemFont, system-ui, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif`），行高 1.6。**禁止把 Georgia 用于含数字的文本**：其数字为旧式字形（0/1/2 矮、3/4/5/7/9 下沉、6/8 上凸），与汉字混排必错位；且经典 Georgia 无 `lnum` OpenType 特性无法补救（font-stack-unify-digit-align，2026-12-04）。canvas `ctx.font` 用同一衬线栈的双引号写法。

### 1.2 设计令牌：只引用变量，不写裸值

| 类别 | 来源 | 用法 |
|---|---|---|
| 颜色 | `src/styles/theme.scss` | `$color-primary` / `$color-accent` / `$color-bg-page`（`#F8F6F1`） / `$color-text-*` / `$color-border` … |
| 间距、圆角、阴影、字号、过渡 | `src/styles/variables.scss` | `$spacing-*`（8pt 栅格）、`$radius-*`（含大卡片 `32rpx / 44rpx` 与 `999rpx` 胶囊）、`$shadow-*`（轻盈双层投影）、`$font-size-*`、`$transition-*` |

例外：地图组件等原生属性无法引用 SCSS 变量时，写与令牌**同值**的字面量（如 polyline 的 `#2E4B3F`），并在注释里标明对应令牌。

### 1.3 布局与交互铁律

- **严禁元素重叠**：角标与标题错位布局；动效期间可交互区域保持静态占位；浮层不得压住地图控件或系统手势区。
- 卡片纵向单列为主，留白充分，不做瀑布流；页面左右边距 32rpx。
- 底部固定操作条与浮层预留安全区 `env(safe-area-inset-bottom)`。
- 可点击区域高度不小于 64rpx；按钮统一用 `@/components/Button`（`type` / `size` / `block` / `disabled` / `loading`）。
- 所有可点元素给按压反馈：`:active` 缩放 0.94–0.97 + `$transition-fast`。
- 空状态 / 错误态用 `@/components/Empty`，**文案按场景区分**（如地图页：行前「还没有带坐标的行程点」、行中「今天没有行程点」、行后「还没有打卡记录」）。
- 页面栈只有 1 层时不要 `navigateBack`（会报 `cannot navigate back at first page`），改为 `reLaunch` 首页。

### 1.4 图标：统一 SVG，禁止 emoji

- 一律使用 `@/components/Icon`：`<Icon name='navigation' size={32} color='#2E4B3F' active />`（`size` 单位 rpx，默认 32；`color` 默认品牌墨绿）。
  - 实现方式：SVG 字符串 → data-URI → `Image` 渲染（小程序不支持内联 `<svg>`），带编码缓存；不引入任何图标运行时库。
- **新增或修改的 UI 不得出现 emoji**。
- 图标风格：24 viewBox、线性、`stroke-width 1.8`、圆角端点、`currentColor`（不写死颜色）。需要新图标在 `src/components/Icon/icons.ts` 增补，保持同一风格。
- 「图标形变」只借鉴 [morphicons](https://github.com/guillermolg00/morphicons) 的思路，用 CSS 过渡（`scale` / `rotate` / `opacity`）实现，不引入其运行时。
- tabBar 图标只能用 PNG（SVG 会 404）。
- **学生身份视觉标识铁律**：严禁在任何名片、广场卡片、成员列表或个人页出现「在校生」文字标签与虚假「已官方认证」标识；学生身份全站统一通过 `MemberName` 在昵称右侧紧凑展示线性学位帽图标 `<Icon name='graduation' />`，与昵称垂直居中对齐且无遮挡。
- **遗留 emoji**：已全量清零（icon-migration-full，2026-12-01）。主包 pages、公共组件、分包、数据层 mock 的 emoji / 字符图标全部迁移为 `<Icon>`；`Empty` / `Tag` / `TripCard` 已是 `IconName` 强类型，传 emoji 字符串会编译报错。点位类型 emoji（`utils/constants` 的 `POI_TYPE_OPTIONS`）已删 emoji 字段，`poiTypeMeta` 与其共用同一 IconName 映射。toast / 剪贴板等纯文本容器无法渲染 SVG，文案不要再带 emoji。

### 1.5 动效

- 只用 CSS 过渡 / 关键帧，不引动画库；时长 150–350ms（`$transition-fast` / `base` / `slow`）。
- 现有动效语言：浮层进场 `riseIn` / `fadeIn`、加载骨架 `shimmer`、进行中 `spin`、按钮按压缩放。
- 动效不阻塞交互，不做循环装饰动画。

### 1.6 地图页专项（`subpackages/review/pages/map`）

- **路线是真实道路路径，不是直线连接**：由适配层 `routePolyline` 返回的沿路网点串绘制为实线。只有在「尚未加载」或「两个数据源都失败」时才用**虚线直线**示意，并且顶部胶囊必须有文字提示（`路线加载中 3/15` / `N 段暂无路线 · 虚线示意`）。不允许出现「实线直线」。
- 相邻点只在**同一天内**顺次连线，不跨天（第 1 天末点到第 2 天首点不是一段行程）；几乎重合的点（< 20m）不连线。
- 出行方式按**实际路线时长**判定（`utils/routematrix` 的 `decideSegmentModes`，阈值常量 `SEGMENT_MODE_RULES`）：非自驾 步行 ≤25 分钟取步行 → 骑行类 ≤25 分钟取骑行/电动车 → 否则公交；自驾 直线 <300 米取步行，否则驾车。段耗时优先用矩阵结果；数据缺失时直线估算并标记 `estimated`（界面「约 N 分」）；公交双源确定性无方案（腾讯 327/328/329/335 等数据类状态或 348+无方案类 message、高德空方案）→ 降为驾车估算并标 `noTransit`（界面「暂无公交方案」，geoCheck notes 提示需打车/包车）；仅行前且直线 ≥1.5km 才补查另一种方式（`altModeFromMeters`）。
- 气泡默认 `BYCLICK`（点击才显示），避免密集点位互相压盖；点位密集时启用点聚合，成员位置点不参与聚合。
- 圆点 marker 的 `anchor` 取圆心（默认底边中点会让圆点整体上移半个图标）。
- **调用方只面向统一适配层**：`utils/poisearch`（`poiSearch` / `verifyGuideCoords`）与 `utils/routematrix`（`distanceMatrix` / `routePolyline`）。页面和其他模块**禁止**直接 import `qqmap.ts` / `amap.ts`，也不裸调地图接口。缓存、按源限速、日配额熔断、并发去重、双源切换都在适配层内完成。
- 坐标统一 GCJ-02。新地图数据能力一律先在适配层加函数、双源各自实现。
- H5 没有 `map` 组件：用羊皮纸示意图降级，三阶段交互与小程序保持一致。
- **视角控制**（开发者工具实测结论）：
  - 首屏与「全览」：靠地图**挂载时**的 `includePoints` 自适应框选；「全览」通过 `key` 重挂载地图实现。
  - 聚焦某个点：走 `latitude / longitude / scale` 属性放大（`FOCUS_SCALE = 15`）。
  - 不要在运行期更新 `includePoints`，也不要用 `scale` 属性缩小——两者在开发者工具里都不生效，且会与中心点互相覆盖；`MapContext.includePoints` 在开发者工具里也是空操作。

### 1.7 性能预算

- 地图属性（markers / polyline / circles / includePoints）全部 `useMemo`，且不依赖「选中项」这类高频状态。
- 异步结果**节流合并**后再 `setState`（约 400ms 一次），不逐条更新；避免高频 `setData` 地图数据。
- 路线点串渲染前抽稀到 ≤ 280 点；照片气泡最多 40 个；`cloud://` 链接解析去重、不重试。
- 首屏用 shimmer 骨架占位，不留白屏；长列表 / 图片懒加载。
- 地图配额也是成本：能命中缓存就不发请求（坐标缓存 24h，路线 / 距离缓存 72h，「无结果」负缓存 24h——坐标与路线均覆盖，路线仅限双源都实际请求且都确定性无方案）。

### 1.8 降级与反馈

- 外部服务（地图、天气）失败一律**静默降级**，不弹错误打断核心流程；但降级态必须**可辨识**（虚线、文案、隐藏组件）。
- 耗时超过 1 秒的过程要有进度提示（如 `路线加载中 3/15`）。
- 定位授权被拒只引导开启，不影响其他功能。

### 1.9 Taro / 小程序已知陷阱

- 不要 `import { Map } from '@tarojs/components'`（会遮蔽内置 `Map`），统一别名 `Map as TaroMap`。
- `customCallout` 的子节点必须放在 `<CoverView slot='callout'>` 内并逐个带 `marker-id`；marker 对象要保留自定义 key 供映射。
- `scroll-view` 不支持 padding，内边距放到内层容器。
- H5 下动态 `import` mock 模块不可靠，mock 一律静态映射注册。
- `babel-loader` 在三元分支里放对象字面量可能报「Unexpected token」，改成 `if / else`。
- Taro 构建不做类型检查：定期跑 `npx tsc --noEmit`。仓库存在历史类型错误（`node_modules/@tarojs` 类型声明、部分旧页面），要求**改动文件零新增**。
- React Hook 漏 import（如 `useRef`）会导致整页静默白屏；`catch` 里要加 `console.error` 插桩，避免吞掉异常。
- canvas 2d 会压住 `fixed / absolute` 的同级元素，控件放在 canvas 之后的正常文档流里。**实测（2026-12-05）**：fixed 浮层即使 `z-index: 1000` 也不绘制；「全屏 fixed 容器 + 子元素」只有子元素可绘制、容器背景丢失——不可依赖。需要浮层时用 canvas 之后的普通流并**预留固定高度行占位**（避免布局跳动），参考 `marauders` 的 `entryRow`。**另**：`visibility: hidden` 不能隐藏 2d canvas；需要整屏浮层时直接**卸载 canvas**（参考 `marauders` 长图页），关闭后重挂载并重新初始化画布。**再另**：地图页的 `includePoints` 只在挂载时定格（等点位数据就绪再挂载，`map/index.tsx` 的 `dataReady`），运行期更新会触发开发者工具地图模拟器 `fitBounds` 报错（`Cannot read ... 'lat'`，真机原生 map 不触发）。

### 1.10 前端改动验收清单

- [ ] `npm run build:weapp` 与 `npm run build:h5` 通过；改动文件 `tsc` 无新增错误。
- [ ] 开发者工具实测关键路径并留证（截图或页面数据）。
- [ ] 无 emoji、无元素重叠、安全区适配到位。
- [ ] 降级路径可用且可辨识（断网 / 配额耗尽 / 低版本基础库）。
- [ ] 涉及地图：路线为实线真实路径，降级段为虚线且有提示；适配层外无直接地图请求。

---

## 开发遵循 2：工程约定（摘要）

- 需求以 `docs/` 为准；每次变更先出 spec（`.trae/specs/<change-id>/`），再实现，再按 checklist 验收。
- 外部第三方服务必须做适配层 + 自动切换备源，最终静默降级。地图为「腾讯位置服务主源 + 高德备源」，限速保持腾讯 4 次/秒、高德 2 次/秒。
- 所有 LLM 参数（模型、地址、密钥）放 `.env`，不写进源码；小程序 AI 调用按云开发官方文档走 `wx.cloud.extend.AI`，不用 AI 云函数、不用 `wx-server-sdk`。
- 业务代码分层：mock 与云服务可切换，不因切换重写业务逻辑。
- 小程序生产环境需在后台配置 request 合法域名：`https://apis.map.qq.com`、`https://restapi.amap.com`。
- 按阶段推进，每阶段结束必须测试验证后再继续；不确定的问题先查官方文档，并加载对应的地图开发技能：
  - **腾讯地图服务**（主源）：`tencentmap-jsapi-gl-skill`、`tencentmap-miniprogram-skill`、`tencentmap-webservice-skill`（已全局安装）。
  - **高德地图服务**（备源）：`amap-jsapi-skill`、`amap-lbs-skill`（已全局安装）。
    - `amap-jsapi-skill`：高德官方 JSAPI v2.0 (WebGL) 技能（SKILL.md + references/ 场景与 API 参考）。它同时对应 clawhub 的 `@lbs-amap/amap-jsapi-skill` 与高德官网 [JS API SKILL](https://lbs.amap.com/api/skill/developer-skills/jsapi-skills)（两者为官方发布的同一套包，本地合并安装为一份）。
    - `amap-lbs-skill`：高德官方地图综合服务技能（POI 搜索 / 路径规划 / 旅游规划 / 热力图，含 `scripts/` 脚本，依赖 `AMAP_WEBSERVICE_KEY` 环境变量）。

### 验证方式（微信开发者工具）

- 优先使用 `wechatide-skill`（要求非沙箱执行）；不可用时回退到项目既有路径：`D:\微信web开发者工具\cli.bat open` → `cli.bat auto --auto-port 9420` → `miniprogram-automator` 脚本，三步**必须在同一条命令里串行执行**（IDE 会随命令结束而退出），首次连接可能失败，脚本内重试。
- 页面断言优先读页面数据（`page.data()` 中 map 节点的 `polyline` / `markers` 实际传参），截图作为辅助。
- 自动化选择器带 CSS-module 哈希类名：从 `dist/**/*.wxss` 里查编译后的类名（如 `.interests-module__addBtn___cyNNY`），再交给 `automation_element_action`；`simulator_open_page` 的参数名是 `--page`。
- 云函数可用 CloudBase MCP 直接部署（本环境已登录并自动绑定 env `cloud1-d3gzdlhfm7897bdd6`）：`manageFunctions(action: 'updateFunctionCode', functionName, functionRootPath: '<项目>/cloudfunctions')`，部署后用 `queryFunctions(action: 'getFunctionDetail')` 核对 CodeInfo；数据库用 `readNoSqlDatabaseContent(collectionName: 'users', ...)` 抽查落库。
- 自动化 `evaluate` 里给 `wx.navigateTo` 传 `events` 会报「An object could not be cloned」，事件通道类流程要从应用真实入口触发。
- `build:weapp` 与 `build:h5` 共用 `dist/`，互相覆盖：DevTools 验证前必须**最后构建的是 weapp**。
- 跑过 H5 构建后，DevTools 的项目文件清单会残留 H5 chunk（`dist/js/*.js`）不清盘：预览 / 真机调试 / 上传时把残留文件计入主包（实际 1070KB 可虚增至 2318KB 超限），或直接报 `ENOENT … dist\js\xxx.js` 打包失败。`debug_clear_cache` 的 cleanCompileCache / cleanProjectFileListCache 都清不掉内存清单，**必须 `close_project_window` 后重新 `open_project_window`**（pkg-compress-lazyload，2026-12-04 实证）。
- dist 更新后模拟器可能仍跑旧 bundle（截图/节点对不上源码）：先 `debug_clear_cache --action cleanCompileCache`，再用 `simulator_open_page` 编到目标页，勿反复无差别 refresh。
- 模拟器对 `transform-style: preserve-3d` / `backface-visibility` 双面渲染不完整（两面混叠、内容半裁）：翻卡类动效一律用 2D 压扁翻面（`scaleX` 收拢 → 条件换面 → `scaleX` 展开），参考 `pages/blindbox/reveal`。

---

## 开发遵循 3：开发原则

### 3.1 以微信小程序官方文档为主要参照

小程序提供了一个简单、高效的应用开发框架和丰富的组件及 API，帮助开发者在微信中开发具有原生 APP 体验的服务。开发语言、框架、能力、调试、云开发、AI 能力等细节，以下列官方参考文档为准；后续开发都以这些文档作为主要参照——遇到不确定的组件属性、API 行为、基础库版本要求、云开发与 AI 能力用法时，先查官方文档再动手，不凭印象写代码。

| 参考文档 | 地址 |
|---|---|
| 小程序框架参考文档 | https://developers.weixin.qq.com/miniprogram/dev/reference/index.md |
| 小程序组件参考文档 | https://developers.weixin.qq.com/miniprogram/dev/component/ |
| 小程序 API 参考文档 | https://developers.weixin.qq.com/miniprogram/dev/api/ |
| 小程序服务端 API 参考文档 | https://developers.weixin.qq.com/miniprogram/dev/server/API/ |
| 微信开发者工具参考文档 | https://developers.weixin.qq.com/miniprogram/dev/devtools/devtools.md |
| 微信云托管参考文档 | https://developers.weixin.qq.com/miniprogram/dev/wxcloudservice/wxcloudrun/src/basic/intro.md |
| 微信云开发参考文档 | https://developers.weixin.qq.com/miniprogram/dev/wxcloudservice/wxcloud/basis/getting-started.md |
| 小程序 AI 能力参考文档 | https://developers.weixin.qq.com/miniprogram/dev/ai/guide.md |

- 带 `.md` 的地址直接返回 Markdown 正文（2026-11-28 核对，八个地址均可访问）。
- 与项目文档的分工：需求与业务规则以 `docs/` 为准，技术行为以官方文档为准；两者冲突时先停下来向用户确认，不自行取舍。
- Taro 是在微信小程序之上的一层封装。涉及组件属性与原生组件（`map`、`canvas`、`scroll-view` 等）的行为时，以微信官方文档为准，不以 Taro 的类型定义或 H5 端的表现为准。

### 3.2 阶段化开发：每阶段暂停、核验并更新完成说明

当任务符合阶段性开发（例如开发顺序文档里的 S1 ~ S9，或一次变更拆成多期）时：

1. **每完成一个阶段就暂停**，不直接进入下一阶段。
2. **检查核验**：按该阶段 spec 的 checklist 与 1.10 验收清单逐项核验（构建、类型检查、开发者工具实测、降级路径），把结果与证据记下来。
3. **撰写阶段性完成说明**，写清三件事：
   - 已经完成的内容：改了哪些文件、实现了什么、对应哪些任务项；
   - 过程中发现的问题：缺陷、与设计或文档不一致的地方、尚未解决的问题及其影响；
   - 未来开发需要注意的点：后续阶段会踩到的坑、需要调整的设计、待确认事项。
4. **只维护一份文档**：阶段性完成说明全部写进同一个文件，每完成一个阶段就在其中追加一节并更新总览，不为每个阶段另建文件。文档路径在任务开始时确定（放在该任务的设计文档或开发顺序文档旁），并记入该任务的 spec。
5. **汇报后再继续**：把阶段完成说明的要点汇报给用户，得到确认后再开始下一阶段。核验不通过时先修复并重新核验，不带问题进入下一阶段。
