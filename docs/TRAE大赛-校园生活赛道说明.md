# 轻行搭子 · 校园生活赛道参赛说明（TRAE AI 全国大学生创造力大赛）

> **参赛赛道**：TRAE AI 全国大学生创造力大赛 · 校园生活赛道  
> **产品名称**：轻行搭子（TravelMate）  
> **定位说明**：保留「轻行搭子」多人结伴全流程闭环，将校园能力作为自然融入的 **「校园生活 DLC」**，并通过 **「双身份分流 + 双圈搭子广场 + 方案二 · 现代轻盈 UI Kit」**，覆盖从「找同频搭子 → 行前凑时间定行程 → 行中分工记账报平安 → 行后生成青春纪念」的完整链路。

> **线上公开体验入口（评委无需扫码，即开即用）**  
> **H5 在线体验版**：[https://cloud1-d3gzdlhfm7897bdd6-1351749967.tcloudbaseapp.com/](https://cloud1-d3gzdlhfm7897bdd6-1351749967.tcloudbaseapp.com/)  
> 桌面浏览器打开自动居中呈现 `430px` 羊皮纸手机壳；内置学生 / 社会大众双身份演示数据与双圈招募样例（3 条校内圈 + 3 条社会圈），无需登录或扫码即可完整体验。

---

## 一、作品概述与校园出行痛点洞察

大学生结伴出行（周末周边、社团团建、假期拼假、毕业旅行）与普通大众旅游在组队信任、决策约束、财务结构与安全诉求上存在显著差异：

1. **找同频搭子难、组队背景不透明、隐私易泄露**：临时拼车、结伴拼房或跨学院组队时，群聊里难以判断对方作息、预算与口碑，同时直接公开高校全称、车次与宿舍门牌又存在隐私风险。
   - **解法**：**双圈搭子广场 + 5 维契合度算法 + 自主双身份与隐私脱敏**——在独立分包 `subpackages/social` 中提供「校内圈 / 社会圈」双圈切换与拼车 / 拼房 / 行程招募，通过纯端侧 5 维契合度抽屉（作息、预算、城市、兴趣、口碑）辅助决策；内置 257 所高校智能补全，支持自主切换学生 / 社会大众身份，并提供「对外隐藏学校全称」开关与非学生浏览自动脱敏（隐藏具体车次、校门与门牌）。全站严禁虚假认证标识，学生身份统一通过 `MemberName` 在昵称右侧紧凑展示线性学位帽图标（`<Icon name='graduation' />`）。
2. **凑时间难，群消息刷屏**：室友、社团成员课表与考试周错峰，微信群里「这周末还是下周末」「去哪、住青旅还是民宿」反复讨论却难收敛。
   - **解法**：**凑周末 / 校历投票加速器**——在 `pages/vote/create` 提供「未来 3 个周末 / 下个法定假期 / 寒暑假窗口」一键填档与 4 套校园选项模板，配合四向意向网格（超级想去 / 想去 / 不想 / 不参与）与限票制快速收敛决策。
3. **预算敏感与学生证信息差**：学生党以「极限特种兵（300 以内）」「学生穷游（300–800）」为主力，对青旅拼房、平价美食及学生证景区半价 / 免票高度敏感，通用 AI 攻略常常堆砌高价景点与酒店。
   - **解法**：**大学生画像 + 学生友好 AI 注入 + 6 维端侧体检**——在 `pages/profile/travel-profile` 与 3 步身份引导流维护同行构成、高校出发城、学生证状态、门禁与梯次预算（旧版高价预算档自动兼容归一化），学生身份 AI 生成自动注入学生证优惠与青旅约束，大众身份自动隔离校园提示条；端侧 `tripCheck.ts` 体检按学生预算估算青旅住宿并折算学生证门票半价省钱额。
4. **宿舍门禁与出校报平安刚需**：高校宿舍通常有 `22:30 / 23:00 / 23:30` 门禁限制，且辅导员、家长或留守室友需要了解同行的安全动态。
   - **解法**：**门禁时间预警 + 脱敏报平安透明卡**——端侧 AI 与 `tripCheck.ts` 主动识别晚间超负荷排期并提示「门禁前预留返校时间」；`pages/trip/sharecard` 生成免登录脱敏只读的「报平安 · 行程透明卡」，展示预计返程日期、搭子信誉墙与置前化的 `110·120` 应急信息。
5. **社团 / 宿舍多人垫付分钱容易算错尾差**：车票、青旅、农家乐聚餐由不同成员垫付，小数除不尽产生 `¥0.01` 尾差，群内催账尴尬。
   - **解法**：**三阶段开放的整数分 AA 账本**——`billSettle.ts` 全程使用整数「分」（cent）均摊并把余数分精确归属，保证净额之和恒为 `0`，配合贪心最少转账、分类占比条、一键复制群结算单与本地已结清标记。

**视觉设计升级（方案二 · 现代轻盈 UI Kit + 手账记忆底蕴）**：保留品牌墨绿 `#2E4B3F` 与赭石金 `#B98E5F`，全局页面主底色升级为暖象牙 `#F8F6F1`（`#F3E9D2` 羊皮纸专供活点地图与纪念海报），配合柔和半透明描边、双层轻盈投影、`32rpx / 44rpx` 大圆角卡片、全圆角胶囊按钮与通透分段切换器，全站统一线性 SVG 图标并保持零 emoji。

---

## 二、校园生活 DLC 全链路功能设计

校园 DLC 并非孤立的静态页面，而是贯穿「组队广场 → 行前 → 行中 → 行后」真实业务链路：

### 2.1 双圈搭子广场与双身份体验（Stage 4 · `subpackages/social`）

| 能力模块 | 关键体验与设计 | 真实页面与文件 |
|---|---|---|
| 3 步身份引导与 257 所高校补全 | 首次进入支持「高校学生 / 社会出行」自主选身份或跳过先逛；学生端按全称、简称、城市或大学城智能联想 257 所高校并自动带出出发城市，配置作息 / 预算 / MBTI、自定义「对外隐藏学校全称」开关及兴趣标签 | `src/subpackages/social/pages/onboarding/index.tsx`<br/>`src/utils/campusDict.ts` |
| 独立双圈搭子广场 | 保持原有 3 个 tabBar（首页 / 发现 / 我的），在「发现」页置顶实时计数的「搭子广场」大卡；独立广场支持 `校内圈 / 社会圈` 分段切换、细分类别筛选、申请上车联动入队与取消申请联动退出受招成员 | `src/subpackages/social/pages/square/index.tsx`<br/>`src/pages/discover/discover.tsx`<br/>`cloudfunctions/square/index.js` |
| 专项招募发布与隐私脱敏 | 支持发布行程 / 拼车 / 拼房三类招募（1–6 人步进、拼房选「不限」触发红框安全提示、必勾安全协议）；非学生浏览校内圈自动展示脱敏提示并隐藏车次 / 校门 / 门牌；切换身份同步更新 `open/full` 招募快照，切回社会身份自动关闭校内招募 | `src/subpackages/social/pages/publish/index.tsx`<br/>`cloudfunctions/login/index.js` |
| 5 维契合度与背景名片抽屉 | 点击广场卡片弹出队友背景名片与 5 维契合度拆解（作息、预算、兴趣、同校 / 同城、履约靠谱），高亮共鸣点并列出作息 / 预算 / 偏好差异提醒 | `src/utils/matchScore.ts`<br/>`src/components/MemberName/index.tsx`<br/>`src/components/SegmentedControl/index.tsx` |
| 全站双身份主界面差异化 | 社会身份自动切换首页快捷入口与发现页 4 大热门出行主题（跳转创建页仅带标题不误填具体地点）、旅行偏好自动折叠学生证与门禁选项、盲盒默认带入常住城与经济预算；全站个人页、成员列表、投票、账本与打卡动态统一通过昵称右侧学位帽图标区分学生身份 | `src/pages/index/index.tsx`<br/>`src/pages/discover/discover.tsx`<br/>`src/pages/profile/profile.tsx`<br/>`src/pages/profile/travel-profile.tsx`<br/>`src/pages/blindbox/draw.tsx` |

### 2.2 行前共创：模板直达 × 校园画像 × 凑周末 × 体检把关

| 能力模块 | 关键体验与设计 | 真实页面与文件 |
|---|---|---|
| 校园 / 大众场景入口 | 首页横向快捷条与发现页 2×2 卡片随身份动态切换：学生显示 4 大校园模板（`毕业旅行` / `社团团建` / `周末周边游` / `假期拼假`），大众显示 4 大热门出行主题（`自驾公路` / `美食周末` / `亲子家庭` / `长假深度`）；`TripCard` 与详情页 Hero 展示场景徽章 | `src/pages/index/index.tsx`<br/>`src/pages/discover/discover.tsx`<br/>`src/components/TripCard/index.tsx`<br/>`src/utils/constants.ts` |
| 行程创建预填 | 直入或从推荐 / 盲盒 / 主题跳转均支持预填；校园模板按校历或下个周六自动预填建议日期（零请求），大众主题通过 `title` 参数预填标题而保留具体地点为空 | `src/pages/trip/create.tsx` |
| 大学生画像 | 维护 `roommates`（室友 / 宿舍）与 `club`（社团 / 班级）同行构成、高校出发城 `campusCity`（10 城快捷胶囊）、`hasStudentId` 学生证开关、`dormCurfew` 门禁选项与学生梯次预算（旧版预算档自动兼容归一化） | `src/pages/profile/travel-profile.tsx`<br/>`cloudfunctions/login/index.js` |
| 校园盲盒与推荐 | 学生模式盲盒默认 2 天、当月季节、学生穷游、带入 `campusCity`；社会模式切换为经济穷游并带入常住城；云端推荐与盲盒同步读取身份并隔离校园字段 | `src/pages/blindbox/draw.tsx`<br/>`src/pages/blindbox/reveal.tsx`<br/>`src/pages/recommend/result.tsx` |
| 凑周末投票加速 | 日期投票一键填入「未来 3 个周末 / 下个法定假期 / 寒暑假窗口」；选项投票一键套用「去哪座城 / 住青旅还是民宿 / 社团破冰项目 / 人均预算上限」；详情页支持小程序转发与 H5 群投票邀请复制 | `src/pages/vote/create.tsx`<br/>`src/pages/vote/detail.tsx`<br/>`src/components/IntentVote/index.tsx` |
| 学生友好 AI 攻略与 6 维体检 | 攻略页按身份展示注入的校园偏好提示条（大众身份自动抑制）；生成时写入学生证、青旅与门禁约束；查看 / 保存前可用端侧 6 维体检一键检出超预算、博物院预约、晚间门禁风险与高密度强度并触发「一键修复」 | `src/pages/guide/generate.tsx`<br/>`src/pages/guide/view.tsx`<br/>`src/components/CheckReport/index.tsx`<br/>`src/utils/campusPrompt.ts` |
| 校园打包清单与自适应分工 | 清单全场景标配「学生证（景区 / 高铁半价）」与「校园卡 / 宿舍钥匙」，新增「毕业旅行 / 社团团建 / 周末轻装」3 套校园模板并支持自定义物品增删；`TaskSection` 按 `sceneKey` 动态切换分工胶囊并支持自定义任务 | `src/subpackages/review/pages/checklist/index.tsx`<br/>`src/utils/checklistTemplates.ts`<br/>`src/components/TaskSection/index.tsx` |

### 2.3 行中协同：时间轴打卡 × 路网地图 × AA 账本 × 报平安

| 能力模块 | 关键体验与设计 | 真实页面与文件 |
|---|---|---|
| 三阶段详情工作台 | 行程详情按 `planning / voting -> ongoing -> finished` 自动切换 `STAGE_TABS`；行前「准备」、行中「账本」、行后「回顾」三阶段均开放 AA 账本入口；成员 Tab 展示 `MemberName` 身份图标、支持真转发 / 复制邀请与互评靠谱档案（含学校 / 城市 / 作息 / MBTI 背景胶囊） | `src/pages/trip/detail.tsx`<br/>`src/components/TrustDrawer/index.tsx`<br/>`src/components/PlanBDrawer/index.tsx` |
| 打卡与时间轴 | 支持绑定行程项打卡与自由打卡（最多 9 张照片）、多图离线队列上传（`uploadQueue` store）、点位评论与穿插预订票据 | `src/pages/checkin/timeline.tsx`<br/>`src/pages/checkin/publish.tsx`<br/>`src/subpackages/review/pages/bookings/index.tsx` |
| 路网地图与附近探索 | 展示同日内真实道路连线、成员位置共享（三态隐私控制）、周边点位搜索与天气预报 | `src/subpackages/review/pages/map/index.tsx`<br/>`src/components/NearbySheet/index.tsx`<br/>`src/components/PrivacyModeSheet/index.tsx` |
| 整数分 AA 账本 | 顶部双列展示共同支出与估算人均花费，下方展示 5 分类占比条；结清建议支持「一键复制群结算单」与点按标记「已结清」（本地持久化） | `src/subpackages/review/pages/bills/index.tsx`<br/>`src/utils/billSettle.ts` |
| 出校报平安透明卡 | 展示校园场景徽章、预计返程日期、脱敏成员信誉墙、进度计数与 `110·120` / 目的地天气 / `12308` 应急条；H5 优先读本地演示卡并支持按需拉取云端公开卡片 | `src/pages/trip/sharecard.tsx`<br/>`cloudfunctions/publiccard/index.js` |

### 2.4 行后纪念：校园海报 × AI 故事 × 活点地图 × 短视频素材包

| 能力模块 | 关键体验与设计 | 真实页面与文件 |
|---|---|---|
| 校园纪念海报 | 羊皮纸底 + 双线金边，展示校园场景徽章、同行搭子签名、旅程统计与照片网格，支持小程序存相册与浏览器端真 PNG 下载 | `src/subpackages/review/pages/poster/index.tsx` |
| 照片故事与故行长图 | 按天分章生成回忆文本，支持导出故行长图 PNG | `src/subpackages/review/pages/story/view.tsx` |
| 活点地图回放与足迹长图 | 自绘 Canvas 羊皮纸动画回放成员足迹与脚印轨迹，并支持导出逐日点位足迹长图 | `src/subpackages/review/pages/map/marauders.tsx`<br/>`src/utils/footprintPoster.ts` |
| 短视频素材包与耗时统计 | 输出 15s / 30s 分镜脚本、滤镜转场、BGM 风格与首尾字幕，支持一键复制文案；统计页汇总天数、打卡、照片、估算里程与 POI 停留排行 | `src/subpackages/review/pages/videopack/view.tsx`<br/>`src/pages/stats/index.tsx` |

---

## 三、AI 与工程技术亮点

### 3.1 端侧 AI 直连 + 地理接地 + 共享校园上下文注入

- **端侧直连架构（`src/services/cloudai.ts`）**：小程序端通过 `wx.cloud.extend.AI.createModel('cloudbase')` 直连模型（主模型 `deepseek-v4.1-flash`，遇 429 并发受限或空响应自动切换 `hy4-flash` 重试），规避云函数 60 秒执行超时限制；配合 `ai.checkQuota` 限频预检与 `ai.logUsage` 异步用量统计，云函数 `cloudfunctions/ai/index.js` 同步提供 `cloud.ai()` 免 Key 优先 + OpenAI 兼容 HTTP 兜底双通道。
- **地理接地防幻觉管线（`candidatePool.ts` + `cloudai.ts` + `geoCheck.ts`）**：先由 `fetchCityDistricts` 与 `buildCandidatePool` 拉取城市区县与真实 POI 候选池（7 天缓存），再由 `generateGroundedSkeleton` 与 `generateGroundedDayPlan` 约束模型只从池内 `poiId` 选点，未知 ID 由程序丢弃并补齐；生成后经 `runGeoCheck` 校验 R1–R5 可达性规则并执行 `programRepair`（优先程序化重排 / 替换，必要时才调 LLM）。
- **共享校园上下文工具（`src/utils/campusPrompt.ts`）**：抽取 `CampusPromptProfile`、`resolveCampusPromptFlags` 与 `buildCampusPromptNote` 统一口径，在端侧 AI（`cloudai.ts`）、H5 Mock（`src/data/ai.ts`）以及云函数推荐 / 盲盒（`cloudfunctions/ai/index.js`）之间严格同步——学生身份注入学生证半价、青旅 / 平价民宿与宿舍门禁（`dormCurfew`），社会大众身份彻底抑制校园提示。

### 3.2 纯端侧 5 维契合度引擎（零网络、零 Token 消耗）

- `src/utils/matchScore.ts` 中的 `computeMatchScore` 完全在客户端离线运行，按 **作息契合（25%）、预算同频（25%）、兴趣重合（25%）、同校 / 同城（15%）、履约靠谱（10%）** 加权计算总分（满分 100），并自动识别脱敏校名（以「高校」结尾不误判为精确同校）与历史预算档归一化（`normalizeBudgetLevel`），输出 `highlights` 共鸣标签与 `cautions` 差异提醒。
- 搭配 `src/utils/campusDict.ts`（257 所全国主要高校与大学城离线字典，支持全称、简称、城市、片区联想）实现零请求快速选校与出发城市联动。

### 3.3 纯端侧 6 维体检引擎（零网络、零 Token 消耗）

- `src/utils/tripCheck.ts` 中的 `runTripCheck` 完全在客户端离线运行，从 **强度（`strength`）、通勤（`commute`）、时间（`time`）、预算（`budget`）、预约（`booking`）、天气（`weather`）** 6 个维度对草稿或已写入行程进行扣分制评估（满分 100，输出 `dimensionScores` 与定位到天的 `issues`）。
- **校园口径专项规则**：
  - `hotelPerNightForBudget` 按归一化预算档位区分单晚住宿基数：`极限特种兵` 80 元（青旅拼房）、`学生穷游` 120 元（青旅 / 平价民宿）、`经济穷游` 200 元（经济住宿）、默认 300 元；
  - `BOOKING_KEYWORDS` 覆盖博物馆 / 博物院 / 纪念馆 / 美术馆 / 科技馆 / 高校 / 大学等高频需预约点位；
  - 当 `hasStudentId === true` 时，自动识别未标注优惠的收费景点（`poiType === 'sight'`）按 50% 折算省钱额并计入 `studentSaved`；
  - 当 `dormCurfew` 有效（非 `'none'`）且单日 `evening` 点位 ≥ 2 或晚间停留 ≥ 150 分钟时触发 `remind`，并通过 `directiveForIssue` 生成精简指令对接 `CheckReport`（`src/components/CheckReport/index.tsx`）一键修复。

### 3.4 腾讯 / 高德双源地图适配与限流熔断降级

- 业务层严禁直连第三方地图接口，统一调用 `src/utils/poisearch.ts` 与 `src/utils/routematrix.ts`：
  - **双源自动故障转移**：主源腾讯位置服务 + 备源高德 Web 服务；
  - **滑动窗口限速（`src/utils/ratelimit.ts`）**：`qqmapLimiter` 限速 4 次 / 秒、`amapLimiter` 限速 2 次 / 秒，防并发超 QPS；
  - **分级缓存与日配额熔断（`src/utils/geoCache.ts`）**：区划上下文缓存 30 天、坐标缓存 24 小时、路线与距离矩阵缓存 72 小时、双源确定性无方案写入 24 小时负缓存，单接口耗尽日配额自动当日熔断切换；
  - **可辨识降级**：双源均不可用时退回直线估算（`estimated: true`）与虚线示意，并展示「约 N 分 / 虚线示意」提示；H5 端在 `src/subpackages/review/pages/map/index.tsx` 使用 SVG 羊皮纸示意图平滑降级。

### 3.5 整数「分」最小转账 AA 算法

- `src/utils/billSettle.ts` 的 `computeMemberNets` 将每笔账单金额转为整数「分」（`totalCents = Math.round(bill.amount * 100)`），均摊商 `base = Math.floor(totalCents / n)`，余数 `rem = totalCents % n` 由前 `rem` 位参与人各多承担 1 分，彻底消除浮点数四舍五入导致的 `¥0.01` 尾差，数学上严格保证所有成员净额之和恒为 `0`。
- `suggestSettlements` 按整数分对债权人与债务人降序贪心撮合生成最少转账笔数，并配合 `computeCategoryBreakdown` 与 `formatGroupSettlementText` 一键输出可直接粘进微信群的纯文本结算清单。

### 3.6 多端 Canvas 真 PNG 导出、430px 手机预览壳与云端安全加固

- **跨端导图与桌面预览**：`src/utils/canvasExport.ts` 抽象跨端导图设施（weapp 端 `saveCanvasToAlbum` 含相册拒权引导，H5 端 `exportHtmlCanvasPng` 与 `loadBrowserImage` 含跨域超时降级），支持纪念海报、故行长图与足迹长图真 PNG 下载；`src/index.html` 在 `@media (min-width: 520px)` 下将 `#app` 与所有固定底栏 / 浮层 / FAB 居中约束于 `430px` 羊皮纸手账手机壳内，不侵入小程序 WXSS。
- **2026-12-18 评审问题收口（10 项 P1 / P2 / P3-1 修复）**：
  - 隐私与权限加固：广场列表剥离 `_openid` 与 `applicantOpenids`，改由服务端计算并下发 `isMine` / `hasApplied`；取消申请仅联动退出 `tripJoinedOpenids` 记录的受招成员，不误伤原同行成员；
  - 体验与数据一致性：修复大众主题跳创建页误填具体地点问题（改传 `title` 参数）；新增 `LEGACY_BUDGET_MAP` 兼容归一化旧版预算档；切换身份时同步更新名下 `full` 状态招募快照并在切回社会身份时自动关闭校内招募；抽取 `src/utils/campusPrompt.ts` 统一校园提示词策略；
  - 工程健康度与云函数升级：清理 `src/` 全部历史 TypeScript 报错实现零错误，并将 `ai`、`login`、`square` 三支云函数统一迁移升级至 `Nodejs20.19` 运行时且通过线上调用实测。

---

## 四、3 分钟参赛演示 / 录屏脚本

> 建议直接打开线上公开体验入口 [https://cloud1-d3gzdlhfm7897bdd6-1351749967.tcloudbaseapp.com/](https://cloud1-d3gzdlhfm7897bdd6-1351749967.tcloudbaseapp.com/)（桌面浏览器自动居中展示 430px 手机壳）或使用微信开发者工具模拟器按以下顺序录制：

| 时间段 | 分镜页面与跳转路径 | 操作动作与讲解重点 |
|---|---|---|
| **0:00 – 0:25**<br/>双身份开场与 257 所高校引导 | `pages/index/index` → `subpackages/social/pages/onboarding/index` → `pages/profile/profile` | 1. 展示暖象牙 `#F8F6F1` 方案二 UI Kit 首页、4 个校园场景胶囊与置顶的 3 条校园演示行程。<br/>2. 点进「编辑身份与名片」，演示自主双身份切换、257 所高校简称智能补全自动联动出发城、「对外隐藏学校全称」开关，以及昵称右侧线性学位帽图标（严禁虚假认证标识）。 |
| **0:25 – 1:05**<br/>双圈搭子广场与 5 维契合度 | `pages/discover/discover` → `subpackages/social/pages/square/index` → `publish/index` | 1. 从「发现」页置顶的墨绿渐变「搭子广场」大卡进入，演示 `校内圈 / 社会圈` 双圈实时计数切换与分类筛选。<br/>2. 点开招募卡片弹出 **5 维契合度背景名片抽屉**（作息、预算、兴趣、同校 / 同城、履约靠谱与差异提醒）；演示「申请上车」与「取消申请」联动状态，并快速浏览拼车 / 拼房发布页（同住选「不限」的安全警示）。<br/>3. 切至「社会大众」身份回看发现页，展示自动切换的热门出行主题、校内圈脱敏保护（隐藏车次 / 校门 / 门牌），以及旅行偏好自动折叠学生证与门禁选项。 |
| **1:05 – 1:45**<br/>行前凑周末与 AI 生成 / 体检 | 切回学生身份 → 点击 `周末周边游 · 南京2日`（`t_weekend_nj`）→ `pages/vote/detail` & `pages/vote/create` → `pages/guide/generate` & `pages/guide/view` | 1. 进入南京周末行详情，点开投票展示「凑周末」四向意向网格；切到发起投票页演示「未来 3 个周末」和「去哪座城」一键预填。<br/>2. 演示 AI 攻略生成上下文（学生证半价 + 门禁约束注入），触发「出发前行程检查」，展示 6 维纯端侧体检打分、学生证省钱核算与门禁预警。 |
| **1:45 – 2:20**<br/>行中社团团建、AA 分钱与报平安 | 返回首页 → 点击 `社团团建 · 青城山2日`（`t_club_djy`）→ `subpackages/review/pages/bills/index` → `pages/trip/sharecard` | 1. 展示行中详情工作台、自适应社团分工胶囊与「周末 / 社团打包清单（含学生证、校园卡与自定义增删）」。<br/>2. 进入「AA 账本」，展示共同支出与估算人均、分类占比条、无尾差整数分转账建议、点按标记「已结清」及「复制群结算单」。<br/>3. 点击「报平安 · 行程透明卡」，展示校园场景徽章、预计返程日期、搭子信誉墙与置前 `110·120` 应急栏。 |
| **2:20 – 2:50**<br/>行后毕业纪念与多端 PNG 导出 | 返回首页 → 点击 `毕业旅行 · 成都5日行`（`t_grad_cd`）→ `subpackages/review/pages/poster/index` → `story/view` → `map/marauders` | 1. 进入毕业旅行「回顾」Tab，依次打开「回顾海报」展示校园徽章与同行签名，演示真 PNG 预览 / 保存。<br/>2. 打开「照片故事」展示 AI 分章文案与故行长图，打开「活点地图回放」展示羊皮纸 Canvas 脚印轨迹动画。 |
| **2:50 – 3:00**<br/>技术总结与收尾 | 回到首页或停留在纪念海报画面 | 总结架构亮点：Taro 4 双端同源、双圈社交广场与 5 维契合度、端侧 AI + 地理接地 + 零消耗 6 维体检、腾讯 / 高德双源限流降级、整数分 AA 算法、跨端真 Canvas PNG 导出与 `Nodejs20.19` 云函数加固，打造「找搭子-行前-行中-行后」全链路轻行搭子。 |

---

## 五、分阶段演进与核验映射

校园生活 DLC 按照 `AGENTS.md` §3.2「阶段化开发、每阶段核验留证」原则演进，全部阶段 Spec 与核验清单均归档于 `.trae/specs/`：

| 阶段 | Change ID | 核心交付内容 | 核验状态与证据目录 |
|---|---|---|---|
| 前置 | `campus-trip-templates` | 4 套校园场景模板（`CAMPUS_TRIP_TEMPLATES`）、攻略 `sceneHint` 注入、基础校园演示数据 | 已完成 · [spec.md](../.trae/specs/campus-trip-templates/spec.md) |
| Stage 1 | `campus-h5-polish` | 构建清理与 PC 430px 手机预览壳、7 处 H5 运行时与 Mock 修复、校园场景全链路透出、3 条校园行程置顶与 `publiccard` / `seed_data` 云函数同步 | 已完成（H5 + 微信小程序双端及云函数实测通过）· [spec.md](../.trae/specs/campus-h5-polish/spec.md) |
| Stage 2 | `campus-life-core-loop` | 2027 校历与学生预算梯度、高校画像（`login` 云函数清洗落库）、盲盒校园默认值、凑周末投票加速、校园打包清单自定义、自适应分工、整数分 AA 账本与报平安透明卡校园化 | 已完成（单元测试 + H5 + 微信小程序 + `login` 云函数实测通过）· [spec.md](../.trae/specs/campus-life-core-loop/spec.md) |
| Stage 3 | `campus-ai-and-review` | AI 学生友好提示词（`cloudai.ts` / `data/ai.ts` / `cloudfunctions/ai`）、纯端侧 6 维体检学生口径（`tripCheck.ts` / `CheckReport`）、H5 离屏 Canvas 真 PNG 导出与校园纪念海报升级、参赛文档交付 | 已完成 · [spec.md](../.trae/specs/campus-ai-and-review/spec.md) |
| Stage 4（4A–4D） | `campus-social-square` | 「方案二 · 现代轻盈 UI Kit」（暖象牙 `#F8F6F1` + 32 / 44rpx 双层投影）、双圈搭子广场（校内圈 / 社会圈 + 拼车 / 拼房发布）、5 维契合度引擎（`matchScore.ts`）、257 所高校智能补全（`campusDict.ts`）、3 步自主身份引导与隐私脱敏、`MemberName` 线性学位帽图标全站覆盖、双身份主界面差异化与双圈演示数据同步 | 已完成（单测 + H5 + 微信小程序 + `square` / `seed_data` 云端实测通过）· [spec.md](../.trae/specs/campus-social-square/spec.md) |
| 评审问题收口（2026-12-18） | 评审报告分诊修复 | 10 项 P1 / P2 / P3-1 修复：列表剥离 `_openid` 与 `applicantOpenids`、取消申请联动退出受招成员、大众主题改传 `title` 不误填具体地点、旧预算档兼容归一化、切换身份同步 `full` 招募并关闭校内招募、抽取 `campusPrompt.ts` 共享工具、`BOOKING_KEYWORDS` 补「博物院」、`src/` TS 报错清零；`ai` / `login` / `square` 升级至 `Nodejs20.19` | 已完成（13 项单测 + H5 端到端 + DevTools 实测 + 三支云函数线上调用通过）· [校园版DLC问题与风险排查报告.md](校园版DLC问题与风险排查报告.md) |

> 总览追踪文档见 [.trae/specs/campus-dlc-progress.md](../.trae/specs/campus-dlc-progress.md)。
