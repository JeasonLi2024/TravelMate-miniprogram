# 轻行搭子 · TravelMate 小程序

> 多人结伴出行的全流程「电子轻行搭子」——**行前一起决定去哪、行中一起记录足迹、行后一起回顾故事**。

基于 **Taro 4 + React 18 + TypeScript** 构建的微信小程序，后端为微信云开发（云函数 / 云数据库 / 云存储），地图能力采用「腾讯位置服务主源 + 高德备源」双源适配层。

## 功能导览

产品按旅程三个阶段组织，形成完整闭环：

| 阶段 | 功能 | 页面 |
|---|---|---|
| ✈️ 行前共创 | 兴趣标签 → LLM 目的地候选推荐 | `pages/interests`、`pages/recommend/result` |
| | 旅游盲盒（随机目的地，开盒揭晓） | `pages/blindbox/draw`、`pages/blindbox/reveal` |
| | 多人限票制行程投票 | `pages/vote/create`、`pages/vote/detail` |
| | AI 攻略生成（按天 × 时段结构化，确认后写入行程） | `pages/guide/generate`、`pages/guide/view` |
| 📍 行中记录 | 行程详情与时间轴 | `pages/trip/detail` |
| | 到点打卡（定位 + 照片，上传队列） | `pages/checkin/timeline`、`pages/checkin/publish` |
| 🎞️ 行后回顾 | 耗时统计 | `pages/stats/index` |
| | 活点地图（真实道路路线 + 羊皮纸 Canvas 回放） | `subpackages/review/pages/map` |
| | 照片故事页（LLM 章节文案） | `subpackages/review/pages/story` |
| | 短视频素材包（分镜脚本 + 字幕 + BGM） | `subpackages/review/pages/videopack` |
| | 账单 / 清单 / 预订 / 海报 / 盲盒记录 | `subpackages/review/pages/*` |

另有：首页出行列表、发现页（公开卡片）、个人主页与旅行画像（`pages/profile`）、后台管理分包（`subpackages/admin`）。

## 校园生活 DLC（TRAE AI 全国大学生创造力大赛 · 校园生活赛道）

在原有「轻行搭子」三阶段闭环基础上，针对大学生结伴出行的真实校园场景（宿舍组局、社团团建、周末特种兵、毕业旅行），自然融入 **「校园生活 DLC」**（详见 [TRAE大赛-校园生活赛道说明](./docs/TRAE大赛-校园生活赛道说明.md)）：

### 5 大核心增强

1. **校园主题模板与 2027 校历档期**
   - 预置 `毕业旅行`、`社团团建`、`周末周边游`、`假期拼假` 4 套校园场景模板（`CAMPUS_TRIP_TEMPLATES`）与 2027 年 8 档校园假期预设（`HOLIDAY_PRESETS`），在首页快捷入口、发现页 2×2 卡片、创建页（`pages/trip/create`）直选与叠加、详情页与透明卡全链路透出。
2. **大学生画像 + 学生友好 AI 生成与体检**
   - 偏好档案（`pages/profile/travel-profile` 与 `cloudfunctions/login`）支持 `室友/宿舍`（`roommates`）与 `社团/班级`（`club`）同行构成、10 城高校出发地快捷填入（`campusCity`）、学生证半价开关（`hasStudentId`）、宿舍门禁时间（`dormCurfew`：`none` / `22:30` / `23:00` / `23:30`）与学生梯度预算（`极限特种兵` / `学生穷游` / `经济穷游` / `舒适出行`）；盲盒抽取（`pages/blindbox/draw`）默认 2 天、当月季节与高校出发城。
   - 端侧 AI（`src/services/cloudai.ts` 的 `CampusPromptProfile` / `buildCampusPromptNote`）与云函数推荐/盲盒（`cloudfunctions/ai`）自动注入学生证半价、青旅/平价民宿与门禁返校约束；纯端侧 6 维体检引擎（`src/utils/tripCheck.ts`）按预算档位核算住宿基数（`hotelPerNightForBudget`）、自动折算学生证门票半价省钱额，并校验晚间门禁给出「一键精简」指令。
3. **凑周末投票加速、校园清单自定义、自适应分工与整数分 AA 群结算**
   - 投票发起页（`pages/vote/create`）支持日期模式下「未来 3 个周末 / 下个法定假期 / 寒暑假窗口」一键预填与选项模式下 4 套校园投票模板；投票详情页（`pages/vote/detail`）支持小程序原生转发与 H5 一键复制群投票邀请。
   - 打包清单（`src/utils/checklistTemplates.ts`、`subpackages/review/pages/checklist`）全场景标配「学生证（景区/高铁半价）」与「校园卡 / 宿舍钥匙」，新增「毕业旅行 / 社团团建 / 周末轻装」模板并支持自定义增删物品。
   - 分工组件（`src/components/TaskSection`）按 `sceneKey` 动态提供校园分工胶囊并支持自定义任务；行程详情页（`pages/trip/detail`）三阶段全面开放 AA 账本入口；AA 结算（`src/utils/billSettle.ts`、`subpackages/review/pages/bills`）采用整数「分」均摊消除 `¥0.01` 尾差，提供总支出与人均双列汇总、分类占比进度条、一键复制宿舍/社团群结算单与本地已结清标记。
4. **校园纪念海报、多端真 PNG 导出与 PC 端 430px 手机预览壳**
   - `src/utils/canvasExport.ts` 统筹小程序 Canvas 2D 相册保存（`saveCanvasToAlbum`）与 H5 端离屏 `HTMLCanvasElement` 真 PNG 预览与下载（`downloadDataUrlPng` / `exportHtmlCanvasPng` / `loadBrowserImage` 跨域安全降级），覆盖纪念海报（`subpackages/review/pages/poster`）、盲盒分享卡（`BlindboxCard`）、故行长图（`subpackages/review/pages/story/view`）与足迹长图（`subpackages/review/pages/map/index`、`marauders`）。
   - `src/index.html` 在 PC 宽屏（`>= 520px`）自动套用居中 `430px` 手机手账预览壳，兼顾评委桌面浏览器直接体验与移动端真机视觉。
5. **身份自主分流、双圈搭子广场与「现代轻盈 UI Kit」升级（Stage 4）**
   - **3 步身份引导与 257 所高校离线字典**：分包 `subpackages/social/pages/onboarding/index` 提供「高校学生 / 社会出行」自主选择、内置 257 所 985/211/双一流高校与大学城片区词典（`src/utils/campusDict.ts`）实时联想自动关联城市，以及 `>= 3` 兴趣标签冷启动；同步支持「我的」页重入编辑与「对外隐藏学校全称」隐私开关。
   - **独立双圈搭子广场 & 5 维契合度**：保留 3 个 `tabBar` 不变，在「发现」页置顶双圈入口大卡，分包 `subpackages/social/pages/square/index` 与 `publish/index` 及 `cloudfunctions/square`（`recruits` 集合）支持「校内圈 / 社会圈」切换、非学生浏览校内圈自动脱敏路线与校名、拼房异性风险警示与安全协议校验、5 维契合度引擎（`src/utils/matchScore.ts`）与联动入队。
   - **双身份主界面差异化与统一视觉规范**：升级方案二「现代轻盈 UI Kit」（暖象牙 `#F8F6F1` 底色、32rpx 大圆角与双层投影）；首页、发现、旅行偏好（非学生自动折叠学生证与门禁模块）及盲盒按身份自适应；全站通过 `<MemberName>` 在学生用户昵称右侧统一渲染线性学位帽图标（`<Icon name='graduation' />`），杜绝「在校生」文字与虚假认证标签。

### 评委快速体验指南

首页已置顶 3 条覆盖「行前 → 行中 → 行后」全生命周期的校园演示行程（同时内置于 H5 `src/data/_db.ts` 与云函数 `cloudfunctions/seed_data`）：

| 置顶演示行程 | 阶段与状态 | 核心体验点 |
|---|---|---|
| `周末周边游 · 南京2日`（`t_weekend_nj`） | 行前 · 投票中（`voting`） | 凑周末日期投票（四向意向网格）、周末轻装清单（含学生证/校园卡）、校园分工与「报平安」透明卡 |
| `社团团建 · 青城山2日`（`t_club_djy`，都江堰·青城山） | 行中 · 进行中（`ongoing`） | 行中时间轴打卡、今日路线地图、AA 账本（人均花费/分类占比/整数分结算/复制群结算单/标记已结清）、雨天 Plan B 与报平安透明卡 |
| `毕业旅行 · 成都5日行`（`t_grad_cd`） | 行后 · 已结束（`finished`） | 行后回顾闭环：校园纪念海报 PNG 导出、AI 照片故事与故行长图、活点地图与足迹长图、短视频素材包与耗时统计 |

- **H5 免云环境一键预览**（推荐评委桌面浏览器快速评审，自动启用 430px 手机预览壳）：
  ```bash
  npm install
  npm run dev:h5      # 启动本地开发服务预览，或 npm run build:h5 生成 dist/
  ```
- **微信小程序真机/模拟器体验**：
  ```bash
  npm install
  npm run build:weapp # 构建至 dist/，使用微信开发者工具导入项目根目录即可
  ```
  > 如切换云端测试：部署 `cloudfunctions/` 云函数后依次执行 `init_db` 与 `seed_data` 即可在云数据库生成同款 3 条置顶校园演示行程。

## 技术栈（实际实现）

| 类别 | 方案 |
|---|---|
| 框架 | Taro 4.1.9 + React 18 + TypeScript 5 |
| 样式 | Sass（SCSS 设计令牌体系，CSS Modules） |
| 状态管理 | Zustand 4（`user` / `trip` / `uploadQueue` 三个 store） |
| 后端 | 微信云开发：云函数（Node.js）+ 云数据库 + 云存储 |
| AI | 端侧 `wx.cloud.extend.AI` 直连模型（`createModel('cloudbase')`），云函数 `ai` 兜底双通道（优先 `cloud.ai()` 免 key 通道，回退 OpenAI 兼容 HTTP） |
| 地图 | 腾讯位置服务（主源）+ 高德 Web 服务（备源），统一适配层自动切换与降级 |
| 图标 | 自研 SVG 图标组件（data-URI 渲染，无第三方图标运行时） |

## 架构总览

```mermaid
flowchart LR
    subgraph client["小程序端（weapp / H5）"]
        UI["pages / subpackages"] --> SVC["services 层<br/>cloud · api · cloudai"]
        SVC --> ADAPT["地图适配层<br/>poisearch · routematrix"]
    end
    subgraph tencent["腾讯位置服务（主源）"]
        QQ["WebService API"]
    end
    subgraph amap["高德（备源）"]
        AM["REST API"]
    end
    ADAPT -->|"限速 4 次/秒"| QQ
    ADAPT -->|"限速 2 次/秒"| AM
    SVC --> CF["云函数 ×19"]
    CF --> DB[("云数据库")]
    CF --> FS[("云存储")]
    SVC -->|"wx.cloud.extend.AI"| AI["AI 模型"]
```

- **mock / 云服务可切换**：H5 端走 `src/data` 内存 mock 数据集预览，weapp 端走云函数 + 云数据库，业务逻辑不因切换重写。
- **地图双源降级**：适配层内完成缓存（坐标 24h、路线 72h、无结果负缓存 24h）、按源限速、日配额熔断、并发去重；双源均失败时降级为直线估算 + 虚线示意，降级态文案可辨识。调用方只面向适配层，禁止直连地图 API。
- **路线是真实道路路径**：`routePolyline` 返回沿路网点串绘制实线；相邻点仅同一天内连线，出行方式按实际路线时长判定（步行 / 骑行 / 公交 / 驾车）。

## 目录结构

```
├── cloudfunctions/        # 云函数（19 个，见下表）
├── config/                # Taro 构建配置（.env 注入、路径别名、CSS Modules）
├── docs/                  # 设计文档（PRD / 架构 / 数据库 / 交互 / 详细设计 / 里程碑）
├── src/
│   ├── assets/            # tabBar 图标等静态资源
│   ├── components/        # Button / Icon / MemberName / SegmentedControl / TripCard 等 25 个组件
│   ├── pages/             # 主包 18 页
│   ├── subpackages/       # review 分包（回顾 9 页）+ social 分包（广场/发布/引导 3 页）+ admin 分包
│   ├── services/          # cloud（云函数封装）/ api（业务 API）/ cloudai（端侧 AI）
│   ├── stores/            # Zustand：user / trip / uploadQueue
│   ├── data/              # H5 mock 数据层（weapp 不使用）
│   ├── styles/            # theme.scss（色彩令牌）/ variables.scss（间距、圆角、字号）
│   ├── utils/             # poisearch / routematrix / qqmap / amap 地图适配层等
│   └── types/
└── types/                 # 全局类型声明
```

## 云函数清单

| 云函数 | 职责 | 云函数 | 职责 |
|---|---|---|---|
| `login` | 登录与用户档案 | `stories` | 照片故事 |
| `trips` | 出行 CRUD 与状态机 | `videopacks` | 短视频素材包 |
| `votes` | 多人投票 | `bills` | 账单 |
| `checkins` | 打卡记录 | `reports` | 举报处理 |
| `ai` | LLM 双通道调用 + 配额预检 | `seccheck_callback` | 内容安全回调 |
| `weather` | 天气查询 | `publiccard` | 公开卡片 |
| `stats` | 耗时统计 | `reminder_scan` | 行程提醒扫描 |
| `init_db` | 数据库初始化 | `cleanup` | 过期数据清理 |
| `seed_data` | 演示数据填充（含双圈招募） | `square` | 双圈搭子广场与脱敏入队 |
| `tmp_verify` | 临时验证 | | |

## 快速开始

### 环境要求

- Node.js ≥ 18
- 微信开发者工具（最新版）
- 开通微信云开发的环境 ID

### 安装与构建

```bash
npm install

# 微信小程序
npm run dev:weapp     # 开发（watch）
npm run build:weapp   # 生产构建

# H5（mock 数据预览，无需云环境）
npm run dev:h5
npm run build:h5
```

构建产物输出至 `dist/`，微信开发者工具导入项目根目录即可（`project.config.json` 已指向 `dist/`）。

> 注意：`build:weapp` 与 `build:h5` 共用 `dist/` 互相覆盖，开发者工具验证前确保最后构建的是 weapp。

### 配置说明

1. 复制 `.env.example` 为 `.env`，填入以下变量（`.env` 已被 `.gitignore` 排除，密钥零入库）：

| 变量 | 说明 |
|---|---|
| `TARO_APP_QQMAP_KEY` | 腾讯位置服务 Key（主源，留空则静默降级到高德） |
| `TARO_APP_AMAP_KEY` | 高德 Web 服务 Key（备源，留空则直线估算 + 虚线示意） |
| `TARO_APP_SUB_TPL_TRIP_REMIND` | 行程提醒订阅消息模板 ID（留空则授权静默跳过） |
| `TARO_APP_SUB_TPL_VOTE_CLOSED` | 投票截止订阅消息模板 ID |

2. 云函数环境变量（在云开发控制台按函数注入，密钥不下发小程序端）：`LLM_MODEL` / `LLM_BASE_URL` / `LLM_API_KEY` / `WX_APP_ID` / `WX_APP_SECRET` / `CLOUD_ENV_ID` / `TPL_VOTE_CLOSED` / `TPL_TRIP_REMIND`。

3. 小程序后台「request 合法域名」添加：`https://apis.map.qq.com`、`https://restapi.amap.com`（地图 Key 由小程序端直连，靠域名白名单防盗用）。

4. 部署云函数：`cloudfunctions/` 目录下各函数上传部署后，先执行 `init_db` 初始化集合结构。

## 设计规范摘要

- **品牌三色**：墨绿 `#2E4B3F`（主色）/ 赭石金 `#B98E5F`（强调）/ 暖象牙 `#F8F6F1`（页面主底色，`#F3E9D2` 专供活点地图与纪念海报）。
- **令牌化**：颜色引自 `src/styles/theme.scss`，间距 / 圆角 / 阴影 / 字号引自 `src/styles/variables.scss`，不写裸值。
- **图标**：统一 `@/components/Icon` SVG 组件（24 viewBox 线性风格），不使用 emoji。
- **标题字体**：Times New Roman + 宋体衬线栈（数字等高字形，与汉字混排不错位）。

## 设计文档

完整需求与架构设计见 [docs/](./docs/README.md)：

1. [产品需求文档(PRD)](./docs/01-产品需求文档(PRD).md)
2. [技术架构设计](./docs/02-技术架构设计.md)
3. [数据库设计](./docs/03-数据库设计.md)
4. [页面与交互设计](./docs/04-页面与交互设计.md)
5. [核心功能详细设计](./docs/05-核心功能详细设计.md)
6. [开发计划与里程碑](./docs/06-开发计划与里程碑.md)
7. [TRAE 大赛 · 校园生活赛道说明](./docs/TRAE大赛-校园生活赛道说明.md)

## 安全说明

- 所有敏感值（LLM 密钥、微信凭据、地图 Key）仅存于 `.env` 与云函数环境变量，仓库与源码零硬编码。
- 小程序上传私钥（`private.*.key`）存放于本地 `.auth/` 目录，已被 `.gitignore` 排除，严禁入库。
