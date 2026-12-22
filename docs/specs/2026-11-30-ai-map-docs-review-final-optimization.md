# AI × 地图联合规划：三文档复核、业界交叉对比与最终优化建议

> 日期：2026-11-30 · 性质：**分析与计划（本轮未改任何代码）**
> 复核对象：
> - [2026-11-27-ai-map-joint-planning-design.md]（联合规划设计，下称"设计文档"）
> - [2026-11-29-ai-map-workflow-review.md]（全流程检查与仿真报告，下称"审查报告"）
> - [2026-11-29-ai-map-optimization-plan.md](实施计划，下称"优化计划")
>
> 方法与证据口径：
> 1. **代码逐条复核**——三份文档的每一项可静态核验的论断（行号、结构、流程、字段、缓存 TTL、限速、emoji、布局），全部对照当前源码与编译产物核实；证据以 `文件:行号` 记录（附录 A）。
> 2. **双路子任务核验**——前端页面（generate/view/map）与数据/适配层（云函数、缓存、限速、适配层）各由一路独立探索完成，主分析交叉比对。
> 3. **业界交叉对比**——除设计文档已核实的来源外，本轮由专职调研子任务核验一手来源约 20 个（CloudBase 官方文档 8 页、DeepSeek 官方、arXiv 论文 4 篇、OR-Tools / Google Maps 官方、TechCrunch、掘金工程帖，全录见附录 C）；Mindtrip / Layla / 国内 OTA 仅有媒体稿级证据，如实标注。CloudBase AI 官方口径本轮**已独立复核**；两处官方文档口径出入（hy3 默认思考行为、工具调用支持标注）建议控制台实测（§6）。
> 4. 未重跑开发者工具仿真（本轮无代码改动，审查报告的 11-29 两段 journey 证据仍然新鲜）；本轮所有结论均有静态证据支撑。
> 修订：2026-11-30 同日调研子任务返回，§0 / §1.3 / §1.4 / §3 / §4 / §6 / 附录 C 已按其结论更新（streamText 能力、DeepSeek 自动缓存、学术背书、来源清单）。
> 修订 2（同日晚）：搜索通道恢复后直连官方 SDK 参考取得 **SDK 级新证据**——官方为 `ChatModel.streamText` 明确提供 **tools 参数**（autoExecute / maxStep / list / onToolEvent，微信开放文档与 docs.cloudbase.net 双源一致）；项目"端侧不支持工具调用"的实测口径建立在 `generateText` 上，该约束需按 streamText 重测。§0.10 / §1.1 / §1.3 / §4 批次 3 / §6 / 附录 C 已同步更新。
> 修订 3（同日晚·补搜）：按初始任务「结合现有类似项目的实践交叉对比」补齐前两轮因搜索故障缺失的三块——国内 OTA（携程/同程/马蜂窝，含 2026-05 权威行业报道与 2026-11 乌镇峰会一手口径）、海外产品实测复盘（Layla 2026、GuideGeek 幻觉治理量化数据）、开源同类项目（Trequila/Odyssey/TripGenie/Tripper）；新增 §0.11、§3 X9~X11、方向项 D4、附录 C 补搜来源。
> 修订 4：按用户质询补核**小程序成长计划治理公告**（允许来源 2026-11-24 起收紧、资源包 6 个月有效期、并发调高通道）与**工具调用官方文档**——确认现行链路 100% 合规（基础库允许来源），并新增 §4.6「SDK 调用方式与工具调用能力演进」决策阶梯；hy3 探索动因澄清见 §0.12 注。

---

## 0. 结论速览

| # | 结论 |
|---|---|
| 1 | **三份文档总体可信、质量高**。设计文档的三个核心判断（要 workflow 不要 agent、接地=候选池选点、校验必须是确定性程序）与 LangChain 官方范式、TravelPlanner/TREK 学术结论一致，且已通过 S1~S9 落地与实测验证（缓存命中 72s、点位 100% 带坐标/poiId、违规 2→0 自动归零） |
| 2 | 审查报告 F1~F9 / P1~P6 / O1~O4 绝大多数**经本轮代码复核属实**（逐项见 §1.3 表）；少数口径偏差：F3 描述的"写入前 runGeoCheck"并不存在（成本比报告说的更低）、F8 的 sort 并非纯冗余、"17 处查询"实为 22 处 |
| 3 | 优化计划的建议方向**全部成立且尚未实施**（W1/W2/W3/F1/F5/F6 均为待做，U1 确已修复）；但 3 处口径需修正：天气"无缓存"忽视了服务端已有 3h 缓存；getSystemInfoSync"业务 0 处调用"实为 4 处 `Taro.getSystemInfoSync`；O3 基础 toast 已存在（只剩"调整 N 处"摘要增强） |
| 4 | 优化计划本身仍有再优化空间（§2）：候选池 12 次 suggest 内部串行可并发化、天气可透传去重、F1 增量校验需按"改动天"精确定义、F5 应补上设计承诺过但未实现的 2-opt、F6 需按区县×类别均匀取 top-k |
| 5 | 本轮独立复核新抓到 **1 个三份文档都漏掉的产品级 Bug**：refine 后的 EditItem 映射丢 `poiId/category/adcode/grounded` 四字段（view.tsx:354-371），追问调整→写入行程会落地字段缺失、grounded 语义错误（§2.1 P0） |
| 6 | 设计文档两处承诺未兑现：S6 修复的"最近邻 + **2-opt**"实现里没有 2-opt；S5 的"短段直线预检免矩阵"没有实现（每段必查步行矩阵）——两者都是零配额收益，建议补做 |
| 7 | 最终建议把优化计划的 4 个批次重排为 **批次 0（P0 Bug，半天）→ 批次 1（耗时体验，1 天）→ 批次 2（矩阵/Token 效率，1 天）→ 批次 3/4（条件触发）→ 真机轮/运维**，并把新发现项并入对应批次（§4） |
| 8 | 业界交叉对比带回两个**能力级新事实**：① `wx.cloud.extend.AI` 官方支持 **`streamText`**（首字几百毫秒，基础库 ≥3.15.1）——方向项 D1（分阶段呈现）从"无流式能力"升级为"能力现成、仅缺呈现层改造"，且分日并行循环的逐天完成回调已就位；② **DeepSeek 系模型厂商侧自动硬盘缓存默认开启、零改动**——优化计划"现行路径不可用"的结论需分两层，"缓存友好提示词排布"作为零成本项提前进批次 2（B2-6） |
| 9 | 2025-26 学术界对项目架构给出直接背书：TravelPlanner 的 sole-planning（预取信息）比 two-stage（LLM 自采）指标高 30%+；SCOPE 用可复用确定性 solver 代码替代 LLM 长推理（推理时间 4.67 倍降、成功率反升）；HiMAP-Travel 并行分日执行延迟降 2.5 倍——"预取候选池 + 程序优先修复 + 分日并行"正是本项目已交付的形态 |
| 10 | **SDK 级新证据（修订 2；批次 3 探针已裁决）**：官方 SDK 参考为 `streamText` 提供 tools 参数——**实测归因：体验模型当前不可用**（模型确实发出 tool_call，但 SDK autoExecute 不执行 fn、结果不回填、流无最终文本；`generateText+tools` 网关 400002 形态不兼容）。**另两项裁决**：hy3 默认思考开启（reasoning_tokens=25）；**deepseek-v4.1-flash 本身即思考模型**（reasoning_tokens=219）且 reasoning_effort:low 对其生效（-26%）——优化计划 §1.2 的「指令模型」前提被推翻。架构结论不变（workflow 优先），工具调用议题关闭（除非 SDK 升级公告） |
| 11 | **补搜结论（修订 3）**：① **本项目 72s（缓存命中）生成耗时在同类产品中处于头部**——对照实测：马蜂窝 AI 路书内测约 40 分钟/每日限 1 次、通义旅行规划师评测 26 分钟、豆包深入研究约 10 分钟、携程 AI 助手"几分钟"（多为深度研究/多工具口径，但量级差距明显）→ D1"压缩等待感"的定位是锦上添花而非落后补救；② 国内头部产品 2025-26 的接地做法与本项目逐项同构：马蜂窝双模型"质检员"交叉验证=独立校验器、同程程心"AI 生成+人工审核样板间"=草稿页人工审阅、AI 路书主动提问选择题=先问后生成、携程 2026 行程规划"少走回头路/营业时间衔接/体力节奏"=R5+开放问题；③ GuideGeek 幻觉治理量化数据（14%→2%，6 名员工 9 个月读 90 万条对话找幻觉触发条件）与 consultevo 2026"候选/核验/执行三层+确定性规则验证"操作指南，同构于本项目"LLM 语义选择+程序校验+草稿页人工审阅"三段式；④ 开源同类（Trequila/Odyssey/TripGenie）正收敛到本项目同型架构（OSM 接地 POI+结构校验+SSE 分阶段呈现），TripGenie 的 k-means 按真实距离聚类分天引出方向项 D4 |
| 12 | **成长计划治理与 SDK 演进（修订 4）**：① 现行 AI 链路 100% 合规——全部调用走**小程序基础库** `wx.cloud.extend.AI`（cloudai.ts L50-56 `createModel('cloudbase')`）+ `deepseek-v4.1-flash`（L29 常量，成长计划体验阵容），`generateOnce` L86-114 非流式 `generateText`，属治理公告允许来源表第一行「小程序端通过 wx.cloud.extend.AI 调用」，正常消耗免费额度；② 治理公告 2026-11-24 起收紧——**Web 端 SDK / 第三方 API / 直接 HTTP 调用 / AI 工具不再抵扣成长计划免费额度**（非资源点套餐直接失败），SDK 迁移决策必须在此约束下做；③ 工具调用能力矩阵——基础库 `generateText` 无 tools（项目实测返回 error 对象）、**基础库 `streamText` 有 tools 参数（官方 SDK 参考，待实测体验模型真伪）**、云函数/云托管形态完整（工具调用文档即 `@cloudbase/node-sdk` 形态）；④ 资源包有效期 **6 个月**、并发不足可走官方申请调高。**hy3 探索动因澄清**：hy3 从未在生产使用——它只出现在优化计划批次 3 的 A/B 提议里（骨架环节用 hy3+reasoning_effort 实验，同属成长计划体验阵容、零额外费用）；"hy3 默认思考行为两页口径不一"是 A/B 设计的前置实测项，不跑实验则该问题不成立 |

---

## 1. 三份文档逐份评估

### 1.1 设计文档（2026-11-27 联合规划）

**合理性：高。** 三个核心判断全部成立且被实测背书：

- "要 workflow 不要 agent"——端侧 `generateText` 不支持 tools/maxSteps（cloudai.ts L5、L82 注释与代码一致），行程规划步骤固定、成功标准明确，与 LangChain「Workflows have predetermined code paths」的界定吻合；实际交付也没有引入任何自主决策环。**（修订：官方 SDK 参考为 `streamText` 提供了 tools 参数——该硬约束需按 streamText 重测；但即便工具可用，workflow 的选择依据是可预测性与配额（§3 X2 的 TravelPlanner/SCOPE 背书独立于工具能力），架构结论不变，硬约束降级为"可选路径"，见 §0.10 与 §6）**
- "接地 = 候选池选点"——S8 已交付：候选池（≤12 次输入提示、7 天缓存、enough 判定）→ 骨架只准输出池内 poiId → 程序回填名称/坐标/grounded（cloudai.ts L238-289、L295-365），实测 100% 带坐标与 poiId。
- "校验器必须是确定性程序"——R1~R5 全部程序化（geoCheck.ts L116-303），修复程序优先（programRepair：R1 替换/R3 剔除/补位）、模型兜底 ≤2 轮（cloudai.ts L575-644），实测"违规 2 → 0"。

**与实现的偏差（3 处，均应知悉）：**

| 偏差 | 设计文档说法 | 实现现状 | 影响 |
|---|---|---|---|
| D-1 | §5.3 S6 修复第一步："最近邻 + **2-opt**" | `geo.ts` 只有贪心直线 NN（L44/L63），全仓 grep 无 2-opt；S9 交付记录也只写"矩阵 NN" | 顺路排序/修复重排质量留有零成本提升空间（§2.2 N3） |
| D-2 | §5.3 S5 省配额预检："当日所有相邻点直线都在 800 米内……直接视为步行，不查矩阵" | `decideSegmentModes` 对每段（≥20m）都先查步行矩阵（routematrix.ts L130-131），短段照样耗配额 | 每次生成 15~45 对矩阵里短段占 3~5 成，可省（§2.2 N2） |
| D-3 | §5.2 `WorkflowState` 状态机 + `runItineraryWorkflow` 编排器 | 实现为过程式 `aiGuide` + `onStage` 回调（cloudai.ts L808-961） | 良性简化：单次会话内完成、失败整体重跑，持久化检查点本就标注近期不需要；将来服务端化时按函数逐节点对应即可 |

**估算 vs 实测**：§5.6 估算 LLM 总耗时 40~80s，实测缓存命中 72s / 首次 ~200s。低估部分主要来自**非 LLM 阶段**（候选池构建 6~10s、餐食串行补坐标 3~20s、修复矩阵 10~30s）与骨架 token 膨胀——这正是优化计划的靶子，设计文档自身口径（"估算，未实测"）是诚实的。

**行号时效**：文档 §2 引用的行号（cloudai.ts L281-313 等）对应 S8 之前的版本，现已漂移；阅读时以函数名定位为准（现行锚点见附录 A）。

### 1.2 审查报告（2026-11-29 全流程检查）

**合理性：高，且本轮独立复核补上了它自认的缺口**（§7.6 承认两个子智能体未交结论、量化由主分析完成——本次复核即为独立第三方验证）。逐项核实：

| 项 | 报告论断 | 本轮复核 | 结论 |
|---|---|---|---|
| F1 | 修复闭环每轮全量重算，未被修复的天也重算 | repairPipeline check1/check2/check3 三次都是全量 `runGeoCheck(days)`（cloudai.ts L583/L595/L633） | ✅ 属实 |
| F2 | 对已有坐标的点位仍发 poiSearch | `verifyGuideCoords` 不看已有坐标就发请求（poisearch.ts L268-324）；接地链路靠调用方 needVerify 跳过 | ✅ 属实（自由链路场景） |
| F3 | 写入前重复校验链"needVerify → verifyGuideCoords → **runGeoCheck**" | runGeoCheck **不在**写入路径（view.tsx:461-518 全程未调用；仅生成页 needVerify 分支调用，generate.tsx:126） | ⚠️ 半失实——写入前成本比报告说的更低，"维持现状可接受"的结论反而更稳 |
| F4 | 餐食补坐标串行 | cloudai.ts L884-896 for-await 逐项 | ✅ 属实 |
| F5 | 矩阵最近邻 O(n²/2) 次查询 | geoCheck.ts L310-346 内层循环逐点查矩阵，无两段式 | ✅ 属实 |
| F6 | 候选池全量注入骨架提示词 | cloudai.ts L179-186 `candidateBrief(pool)` 注入全池（上限 150，constants poolMax=150） | ✅ 属实 |
| F7 | 两处重复 EditItem 映射 | view.tsx L65-87 与 L118-139 十二字段逐字段相同 | ✅ 属实——且本轮发现**第三处副本带着真 Bug**（§2.1），印证了"丢字段 Bug 土壤"的判断 |
| F8 | `dayPlans.sort()` 是冗余保险 | sort 仍必要：`skeleton.themes` 顺序=模型输出顺序，dayIndex 可能乱序（cloudai.ts L872/L934） | ⚠️ 半对——建议改为"保留"而非"可删" |
| F9 | 每次生成/refine/恢复前全量 saveGuideHistory | 三个触发点 generate.tsx:150 / view.tsx:375 / view.tsx:535，每次整份落库、滚动 10 版 | ✅ 属实 |
| P3 | 方式切换全量重判+重绘 | map/index.tsx L505-509 切换即清空 routes/segModes 全量重算 | ✅ 属实 |
| P6 | 矩阵配额共享 72h 缓存 | geoCache MATRIX_TTL=3 天（L38）、限速腾讯 4/s（ratelimit.ts L35） | ✅ 属实 |
| O1/O2/O4 | 全览纯图标 / 附近搜索默认"美食"无分类过滤 / grounded 无视觉区分 | map/index.tsx L1467-1469（compass 图标无文字）；L1048 默认词/L1067 半径 1000；view.tsx 渲染层无 grounded 分支 | ✅ 属实（O2 的"分类过滤 chip"确不存在） |
| O3 | refine 完成无提示 | view.tsx:376 **已有** `'已按指令调整'` success toast | ⚠️ 已部分实现——报告把它列入建议清单时基础 toast 已在 |
| U1 | calibrateBar 已修（纵向布局） | map/index.module.scss:146 `flex-direction: column; align-items: stretch` | ✅ 复验通过 |
| "trips 云函数全部 17 处 where/orderBy" | 逐条核对通过 | 实际 **22 处**（附录 A.6）；listMyTrips 形态（memberOpenids + orderBy updatedAt desc，:122-126）属实 | ⚠️ 数量口径偏少，不影响索引审计结论 |
| 仿真证据（11/12 步、0 console error、S8/S9 Bug 复测） | — | 与代码现状一致（calibrateBar/评分只读视图/grounded 字段透传等静态证据吻合）；本轮未重跑 | 采信（11-29 证据仍新鲜） |

### 1.3 优化计划（2026-11-29 实施计划）

**合理性：高。** 每条建议方向均成立；本轮逐项核实其实施状态与口径：

| 项 | 计划口径 | 本轮复核 | 状态 |
|---|---|---|---|
| W1 天气→区县→候选池串行 | 待做，-1~3s | cloudai.ts L826/L831/L840 三步逐个 await | ✅ 属实，未实施 |
| W2 餐食补坐标串行 | 待做，-10~25s | L884-896 for-await | ✅ 属实，未实施 |
| W3 候选池预热 | 待做（最大体验优化） | generate.tsx:35-61 无任何预热调用，全仓 grep 无 warmPool/prefetch | ✅ 属实，未实施 |
| F1/F5/F6 | 批次 2 | 同 §1.2 核实 | ✅ 属实，未实施 |
| U1 calibrateBar | 已修复验通过 | scss:146 column 布局 | ✅ 确认已修 |
| O3 refine 提示 | 批次 1 待办 | view.tsx:376 基础 toast 已在 | ⚠️ 半完成——剩余只是"已按 XX 调整 N 处"摘要 |
| "天气简报**无缓存**，每次生成 1 次请求" | 列为缓存缺口，建议 1h 缓存 | **服务端 weather 云函数已有 3h 缓存**（weathercache 集合，CACHE_TTL=3h，weather/index.js:17）；客户端每次只是一次云函数往返（上游已去重）；且 generate 页挂载（L48）与 aiGuide 内部（cloudai.ts:61）**各调一次** | ⚠️ 口径修正——真正可省的是"第二次云函数往返"（透传即可），1h 端侧缓存降级为可选微优化 |
| "wx.getSystemInfoSync **业务代码 0 处**" | grep 证实，来自 Taro 内部 | 业务代码 **4 处** `Taro.getSystemInfoSync`：poster:132、marauders:266/268、map:46（估计 grep 的是 `wx.` 前缀） | ⚠️ 口径修正——这 4 处可迁 `getDeviceInfo/getWindowInfo/getAppBaseInfo`，消除 deprecated 警告不必等 Taro 升级 |
| scroll-view padding 合规 | 编译产物已核查 | dist/pages/index/index.wxss 实测：`.filterBar{white-space:nowrap}`、`.filterBarInner{padding:16rpx 32rpx 0}`、`.reminderList{max-height:44vh}` | ✅ 复验一致（警告确为旧会话残留） |
| I1~I3 索引 | 待建（控制台） | listMyTrips 形态核实（:122-126）；集合与查询核对成立 | ✅ 建议成立 |
| §1.2 思考模式、§2.2 上下文缓存官方口径 | "官方文档核对" | 本轮已独立复核（docs.cloudbase.net）：体验模型并发 5/环境 ✅（`deepseek-v4.1-flash`、`hy4-flash`、`hy4`、`hy3` 均在体验阵容）；Chat Completions 支持 `reasoning_effort: low/medium/high` ✅；显式缓存仅 Anthropic Messages 协议（0.1x/1.25x、TTL≈5min、最多 4 断点）✅。**工具调用取得 SDK 级证据**：官方 SDK 参考（微信开放文档 reference-sdk-api/extend/ai/client.html，2026-10-30 版）明确 `streamText` 提供 tools 参数（autoExecute/maxStep/list/onToolEvent），`createModel` 亦支持 ModelDefinition 自定义 reasoningPath——与项目"generateText 传 tools 返回 error 对象"的实测冲突最可能的解释是**tools 仅走 streamText 通道（或当时版本未上线）**。hy3 默认思考行为两页表述不一，仍需实测 | ✅ 主体成立；工具调用按 streamText 重测、hy3 实测（§6） |

### 1.4 优化计划建议的再优化空间（用户问题核心之一）

逐条给出对计划本身的补强——这些就是"还有优化空间"的答案，汇总进 §4 批次：

| 计划条目 | 再优化空间 |
|---|---|
| W1（外层并行） | ① **候选池内部 12 次 suggest 也是串行**（candidatePool.ts L82-119 双层 for-await）——限速 4/s 下 12 次串行 ≥3s 纯限速 + 逐次网络 RTT（实测 6~10s）；改 4 并发 worker 后逼近限速下限（≈3~5s）。计划只并行了"外层"，没动"内层"。② 天气应**直接透传**：generate 页挂载已取过一次天气（generate.tsx:48），把它作为 `aiGuide` 可选入参传入，省掉 fetchWeatherBrief 的第二次云函数往返（比"并行拉两次"更干净）。③ 注意并行块里 `geo` 是 `buildCandidatePool` 的输入，只能串在 geo 之后，天气与之并行——计划草案的写法可行，补上 pool 构建失败 catch 语义 |
| W2（餐食 4 worker） | 草案基本可直接用；补两点：只对 `grounded===false && !lat` 项发起（与草案一致，明确写入 tasks）；`poiSearch` 内已有坐标缓存+并发去重+源内限速，worker=4 安全无需额外限速。补完后再进 repairPipeline（维持 await 全部完成的顺序，geoCheck 需要坐标） |
| W3（候选池预热） | ① 预热时机扩展：挂载即预热（destParam 预填）+ **destination 输入变化 debounce ~800ms 后按新城市预热**（缓存 key 按城市，改城市才真建）；顺带预热区县表（fetchCityDistricts，30 天缓存）。② 预热必须静默（try/catch + console.warn，不弹任何 UI）；建议 `buildCandidatePool` 加 `opts.quiet` 或调用方包 try/catch。③ 保持 enough=false 不写缓存的语义不变 |
| F1（增量校验） | 精确定义"增量"：check1 必须**全量**（建立基线）；check2 只重算 `programRepair` 实际改动的天（RepairLog 按 dayIndex 分组即可得）；check3 只重算模型修复**成功**的天。改动集中在 repairPipeline——把 `runGeoCheck(days)` 换成 `runGeoCheck(subset)` + 结果 merge，注意 estimated/notes 全局标记的合并 |
| F5（两段式 NN） | ① 粗排用现成 `nearestNeighborOrder`（geo.ts，直线零配额），精排只对每步"直线距离前 k=2~3"的候选查矩阵 → O(n·k)。② **补上 2-opt**（设计文档承诺、实现缺失）：粗排+2-opt 先在本地把交叉路径消掉，再精排，矩阵次数进一步下降；2-opt 纯 CPU 零配额，≤20 点规模安全。③ pairMinutes 内存缓存已有，跨轮命中免费 |
| F6（骨架瘦身） | ① top-k 必须**按区县×类别均匀取**（不能全局 top-k，否则小类别被挤掉），6 区县×2 类×top4~6 ≈ 48~72 行 vs 80~150 行，token -40~60%。② 风险标注：分日编排只引用骨架选定的 poiIds（generateGroundedDayPlan 只传当日骨架点），模型在编排阶段**没有换点通道**，瘦身会压缩选点视野——靠 usedIds 去重与 indoorBackup 同区县约束缓解。③ 备选实验（两阶段选点）：骨架只选"区县+主题"，选点挪到分日阶段注入当日区县全量候选，跨天重复由程序 usedIds 去重——骨架 token 大幅下降，但跨天协调全靠程序；建议作为 F6 落地后的 A/B 实验，不并入主线 |
| 批次 3（思考模式 A/B） | 增加一个计划没提的**间接收益维度**：若 hy3+low 的首轮违规率显著更低，模型修复轮的触发率随之下降（0~+2N 的 LLM 调用有概率归零），总耗时可能不升反降——A/B 的判据应包含"修复轮触发率"与 `violationsBefore`、未知 ID 丢弃数，不只看耗时 +≤15% |
| 批次 4（上下文缓存） | **结论需分两层修正**（本轮 DeepSeek 官方核验）：① 显式 `cache_control` 确实仅 Anthropic Messages 协议（优化计划判断正确）；② 但 **DeepSeek 系模型厂商侧自动硬盘缓存默认开启、零改动**（按"缓存前缀单元"字节级完整匹配命中，`prompt_cache_hit_tokens` 可观测，TTL 小时~天级）——现行 SDK 路径不是"不可用"而是"自动可用"。落地动作随之拆分：**"缓存友好提示词排布"提前为批次 2 的 B2-6**（骨架提示词改"稳定内容前置"：区县表+候选池紧跟 system，天气/偏好挪后缀；N 路分日调用本就共享 guideUserPrefix 前缀，保持不插时间戳/随机数即可），显式 Anthropic 缓存保留为批次 4 条件项，且收益按"TTL≈5min → 同会话连续 refine"保守口径估 |
| 索引 I1~I3 | I1 形态核实成立（memberOpenids 多键 + updatedAt 降序，:122-126）；维持。另发现 writeItineraries 串行逐条写、无事务（:311-319，2N 次串行 DB 往返），列为低优先数据层项（§2.3） |
| 前端批次 | O3 剩余工作量缩到极小（toast 文案加"调整 N 处"——`aiGuideRefine` 已算出 changedIdx，只需把数量带出）；emoji 迁移清单补全：generate 3 处 + view 9 处 + **Empty 组件默认 🧳** + `POI_TYPE_OPTIONS/INTEREST_TAGS` 的 emoji 字段（需补"类型→IconName"映射，AGENTS 1.4 已预告） |

---

## 2. 本轮独立复核的新发现（三份文档未覆盖）

### 2.1 P0：refine 后丢失接地字段（产品级 Bug，建议批次 0 修复）

**证据链**：

1. `view.tsx:354-371` refine 成功后把 `next.days` 映射为 EditDay 的第三处内联映射，只拷贝 `poiName/type/estMinutes/costEstimate/note/poiQuery/lat/lng`，**漏掉 `poiId/category/adcode/grounded` 四字段**（对照：guideToEditDays L65-87 与草稿初始化 L118-139 都有这四字段——S8 修复时只补了两处，漏了第三处副本）。
2. `setGuideDraft(next)` 保存的 guide 本身字段齐全，但 `onWrite`（L461-518）从 **days 状态**（不是 guideDraft）重建 guide 落库。
3. `writeItineraries` 归一化（trips/index.js:327-330）：`poiId: it.poiId ? ... : ''`、`grounded: it.grounded === false ? false : true` → **refine 后写入的行程 poiId/category/adcode 全空、grounded 恒 true**（LLM 新增点也被标"已接地"，语义错误）。

**影响**：削弱 S8 接地链路的数据质量（地图页校准、未来按 poiId 的任何能力都受影响）；与审查报告抓到并修复的"草稿态映射丢字段"是同族 Bug，恰好验证了 F7"映射合一"的必要性。

**修复**：refine 映射改为直接调用 `guideToEditDays(next)`（F7 落地顺带修复）；验收：refine→写入后 `getTrip.itineraries` 14/14 poiId/category/adcode 非空、grounded 语义正确。

### 2.2 P1：性能与配额（并入批次 1/2）

| # | 发现 | 位置 | 收益 |
|---|---|---|---|
| N1 | 候选池 12 次 suggest **内部串行**（双层 for-await） | candidatePool.ts L82-119 | 建 6~10s → ≈3~5s（逼近 4/s 限速下限）；配合 W3 预热后基本无感 |
| N2 | **短段照查步行矩阵**：decideSegmentModes 对每段 ≥20m 都先打一次步行矩阵（设计文档的"短段直线预检免矩阵"未实现） | routematrix.ts L130-131 | 建议直线 <500m 直接按步行直线估算并标记 `estimated`——每次生成省约 3~5 成矩阵请求（估算 5~20 对），R5 对 estimated 天本来就走保守分支，语义自洽 |
| N3 | **缺失的 2-opt**（设计承诺未兑现）：NN 贪心在小规模仍会留交叉路径 | geo.ts | R5/顺路排序质量提升（典型 5~15% 总移动时长），零配额零 LLM |
| N4 | **限速器是固定 1s 窗口**（注释自称滑动窗口）：秒边界瞬时并发可达 2×rate（腾讯矩阵限 5/秒，4+4=8 对跨边界有触发限频的残余风险；有退避重试兜底） | ratelimit.ts L17-29 | 改真滑动窗口/令牌桶，成本极小，消除配额误伤 |
| N5 | **熔断检查每次调用都读 storage**（含 migrateLegacyQuota 读旧 key）——pairMinutes/decideSegmentModes 高频路径重复同步读 | geoCache.ts L200-211 | 内存 Map 缓存熔断态（写入时同步更新），或模块级记录迁移完成标志；微小但白拿 |
| N6 | **天气双重调用**：generate 页挂载取一次（展示用），aiGuide 内部又取一次 | generate.tsx:48 + cloudai.ts:61 | 挂载结果透传给 aiGuide（可选入参），省 1 次云函数往返 ~0.2~0.5s（上游有 3h 服务端缓存，省的不是配额是往返） |
| N7 | **校准防抖定时器不清理**：离开页面后 300ms 仍可能发出一次 suggest 请求 | map/index.tsx L1016-1017 | unmount 清 timer，省浪费配额（校准高频使用时累积可见） |

### 2.3 P2：防御性与数据层（低优先，随批次带做）

| # | 发现 | 位置 | 处置 |
|---|---|---|---|
| N8 | qqmap `distanceMatrix` 收到多终点时静默截断为 1 个并返回单元素数组，routematrix 会把这条**按多终点 key 写缓存**——未来任一调用方传 N 终点即踩坑（当前全单终点，无实际影响）；且 routematrix.ts L213 注释仍写"to 多点（≤10）"与实现矛盾 | qqmap.ts L103-106 + routematrix.ts L216-269 | 防御：多终点时抛错（或截断时不写缓存）+ 更正注释，5 分钟 |
| N9 | 列表 key 与 editingKey 均用**数组下标**：moveItem 后展开中的编辑表单可能绑到另一条点位 | view.tsx L246 + L649 | 稳定 key（poiId 优先，无 poiId 用 `poiName+uid`）；随批次 1 的 view 改动顺手做 |
| N10 | `writeItineraries` 删旧+添新全部 for 循环逐条 await、无事务（N 项 = 2N 次串行往返，中途失败留半覆盖态） | trips/index.js L311-319 | 低优先：`Promise.all` 批量化或事务；量级 15~30 条/次，先记录 |
| N11 | 云函数小优化：createPlanBVote 循环内重复查 users（:558）；buildPublicCard trip→users→checkins→weather 四段可并行的串行（:632-675） | trips/index.js | 低优先 |
| N12 | refine 的 LoadingMask 是固定 3 条文案轮播（假进度），不像生成页由真实阶段驱动 | view.tsx:852 | 可接受（refine 是单次 LLM 无真实阶段可言）；如要一致，改单一文案"正在按指令调整…" |

### 2.4 文档一致性

| # | 发现 | 处置 |
|---|---|---|
| N13 | **AGENTS.md 1.6 口径过时**："出行方式按直线距离判定：≤ 3km 步行，否则驾车"——S6 后实际按**矩阵时长**判定（步行 ≤25min → 骑行类 ≤25min → 公交；自驾 <300m 步行 → 驾车，constants.ts SEGMENT_MODE_RULES）。AGENTS 是权威遵循文档，按旧口径写新代码会回退质量 | 批次 0 一并更正（文档项，10 分钟）；顺带核对 1.6/1.7 其余条目（"抽稀 ≤280"与 map 页 `simplifyPath(points, 280)` 一致，无需改） |
| N14 | 三份文档行号漂移已开始出现（优化计划引用的 view.tsx 行号多已偏移） | 后续文档以函数名+锚点引用（本文件附录 A 即此格式） |

---

## 3. 业界交叉对比

材料来源：设计文档已核实的来源 + 本轮专职调研子任务核验的一手来源约 20 个（CloudBase 官方文档 8 页、DeepSeek 官方、arXiv 论文 4 篇、OR-Tools / Google Maps 官方、Vercel AI SDK 官方、TechCrunch、掘金工程帖；全录与可信度分级见附录 C）。

| # | 业界实践 | 对本项目的印证与落地 |
|---|---|---|
| X1 | **感知延迟优先于绝对延迟**：Mindtrip「Start Anywhere」先把链接/截图抽取为结构化地点清单再生成行程（等待感被中间产物稀释；TechCrunch 媒体稿）；Vercel AI SDK 的 tool-part 状态机（占位 → 部分结果 → 完整结果）是框架级 staged reveal 范式；**CloudBase 官方支持 `model.streamText`**（首字几百毫秒、基础库 ≥3.15.1，docs.cloudbase.net/ai/model/miniprogram-access）并建议流式渲染每 3-5 个 chunk 更新一次 DOM | 方向性建议 D1（§4.5）从"无流式能力"升级为"能力现成、仅缺呈现层改造"：骨架完成即跳草稿页渲染框架、分日结果逐天填充；**分日并行循环的逐天完成回调已在位**（cloudai.ts L868-869 `done += 1; onStage(…)`），增量渲染的钩子已半就绪；触发条件不变（批次 1/2 落地后耗时仍 >60s） |
| X2 | **接地 + 独立校验器是共识，且"程序优先"有了量化背书**：TravelPlanner（ICML 2024）GPT-4 完全通过率 0.6%，且 **sole-planning（预供完整信息）比 two-stage（LLM 自采信息+规划）指标高 30%+**；TREK（2026）用**全确定性规则评测器（无 LLM judge）**，最强智能体全可行率 46.2%；**SCOPE（ACL 2026）把规划逻辑改为可复用确定性 solver 代码——成功率 93.1% 且推理时间约 4.67 倍降**；CM-DPO 小模型对齐多智能体成功率、延迟低 13 倍 | 直接支持"预取候选池、不让 LLM 查数据"（sole-planning 结论）与"程序化修复/重排优先"（SCOPE 结论）的现行架构；F1 增量校验与批次 3 的"修复轮触发率"判据正是学术界的效率指标方向（减少评估/修复轮次） |
| X3 | **小规模路线排序的工业标准是"构造式首解 + 局部搜索"而非精确求解**：OR-Tools 官方首解策略族（PATH_CHEAPEST_ARC / SAVINGS / CHRISTOFIDES 等）+ GUIDED_LOCAL_SEARCH 元启发式（官方称"一般是最高效的车辆路径元启发式"）；矩阵 API 按 elements 计费、MAX_ELEMENTS_EXCEEDED 是常态约束，官方明示"预先算好矩阵比运行时回调更高效" | 本项目 ≤8 点/日：haversine 全量矩阵上 NN + 2-opt 即"廉价代价函数上的构造式首解 + 局部搜索"（毫秒级零配额），只为最终行程相邻段逐对买矩阵——F5 两段式与 N3 补 2-opt 获官方路线双重背书；暂不需要 OR-Tools 级求解器 |
| X4 | **Prompt caching 分两层**：显式 `cache_control` 仅 Anthropic Messages 协议（命中 0.1x/写入 1.25x/TTL≈5min/最多 4 断点，本轮 CloudBase 官方复核一致）；**DeepSeek 系模型厂商侧自动硬盘缓存默认开启、零改动**（按缓存前缀单元字节级完整匹配，`prompt_cache_hit_tokens` 可观测，TTL 小时~天级，DeepSeek 官方） | 项目 N 路分日调用天然共享前缀（system + guideUserPrefix 逐字节一致）——已是自动缓存友好形态；骨架提示词改"稳定内容前置"后，同城市跨会话重复生成可吃到区县表+候选池大块的缓存（B2-6 零成本先行）；显式 Anthropic 缓存留作批次 4 条件项 |
| X5 | **地图数据缓存是平台方明示的最佳实践**（短 TTL 客户端缓存 + 负缓存 + 失败降级）；配额受限个人开发者生态里"预取 + 按城市缓存"是通行做法 | 本项目已是强项（坐标 24h/负缓存 24h/矩阵与路线 72h/候选池 7 天/区县 30 天 + 熔断 + 预算闸 + 限速链），本轮仅补齐两处漏网（N2 短段免查、N7 防抖泄漏） |
| X6 | **先问后生成**：马蜂窝 AI 路书用选择题补全交通偏好，同程/GuideGeek 先明确兴趣再深算（设计文档 §4.3 已引） | 出行方式已入参（S5 交付）；后续如加"住宿位置"（设计文档开放问题 1）沿用同一模式：表单选择题，不靠追问 |
| X7 | **429 韧性与模型池隔离**（CloudBase 官方）：体验模型并发 5/环境（已核），非体验模型默认 10；官方明示**不同模型资源池相互独立，429 时可换模型重试**；另官方 FAQ 确认 HTTP 直调超 60s 触发网关超时、SDK 内置流式不受影响 | B2-7（429/空响应换模型重试，备选 `hy4-flash`）；项目"SDK 端侧路径"的选择获官方口径背书——设计文档当初否决"AI 地图生成"插件自建转发层的决策维持不变 |
| X8 | **小程序长生成必须流式化是社区共识**（腾讯云开发官方账号接入帖 + 掘金 Taro SSE 工程帖：enableChunked、HTTP/2 与 chunked 不稳定、SSE 粘包、打字机缓冲池）；但走 SDK streamText 时这些坑由 SDK 吸收 | D1 实施时直接用 `model.streamText`，不自建转发层；掘金帖的坑清单仅当未来脱离 SDK 时参考 |
| X9 | **国内 OTA 接地实践（修订 3 补搜；官方发布+权威行业媒体）**：马蜂窝"双模型架构"——DeepSeek 生成 + 垂直精调模型当"质检员"用经检验的攻略/游记库**交叉验证**（量子位 2025-04；新华网数博会稿称 AI 路书选择题流程"定制效率提升 70%"）；同程程心**分场景响应**（简单查询秒级反馈、复合规划先明确兴趣点再深算）+ 首页攻略=AI 生成+**人工审核**"样板间"（中国旅游报 2026-05 一手采访）；携程 2026 行程规划/Trip.Planner 把"**路线尽量少走回头路；景点营业时间与交通安排相衔接；带老人孩子兼顾体力节奏**"列为一等质量口径（潮新闻乌镇峰会 2026-11） | 与本项目逐项同构：质检员交叉验证=确定性校验器（geoCheck）；人工审核样板间=草稿页人工审阅；营业时间衔接=设计文档开放问题（M3 评估接入）；不折返=R5；"先明确兴趣点再深算"=先问后生成。反面参照：携程问道 2023-24 被批"语义歧义（中山公园推荐到全国）/行程千篇一律/要求避开人流仍推热点榜"（OFweek 2024-10）——本项目候选池按区县检索+偏好过滤正是这类问题的解法 |
| X10 | **海外产品 2026 实测复盘（媒体稿级）**：Layla（Expedia 2026-07 收购）实测——"编辑只能靠聊天，无手动编辑器""AI 自己标注了错误却仍把错误细节放进成品行程卡"（stardrift 2026-07）；RTour 对比页（2026-11 核验）把"**沿真实道路/铁路逐段测耗时并对比火车/公交/驾车/飞机**"列为对 Layla/ChatGPT 的核心差异点；**Layla 1.0.43（2026-11-18）更新日志开始补"行程页直接编辑任意部分"**——chat-only 产品正向结构化编辑收敛。GuideGeek（Travel Weekly 2024-04 专访）：幻觉率 **14%→2%**，方法=6 名专职员工 9 个月读 90 万条对话**找幻觉触发条件**（同话题连问后突然换题+错别字、小城镇小店查询最易幻觉）+ 直连实时数据；consultevo（2026-10）操作指南：**候选→核验→执行三层、"用规则而非 AI 自查做日期/重叠/预算校验、AI 只提候选、人批准结果性条目"** | 确证设计文档的 Layla 反例判断（原文"只有聊天没有编辑器，出现闭店餐厅"）且拿到量化证据；RTour 的核心卖点（逐段真实耗时对比）恰是本项目 `decideSegmentModes` 已交付的能力；GuideGeek"读对话找触发条件"= 本项目"统计违规率用于调提示词"（批次 3 A/B 判据）的产业同型；consultevo 三层指南与本项目三段式完全同构——结构化编辑与确定性校验是行业收敛方向，本项目形态领先于多数产品 |
| X11 | **开源同类项目（一手代码库，修订 3 补搜）**：Trequila（Go，Apache 2.0）重建目标自述="grounded, editable planner——行程只从验证过的 OSM 点位构建、按**营业时间与真实路程**校验"，SSE 分阶段流式呈现（图片/点位/行程/路线逐段到达）；Odyssey（Gemini 2.5 Flash）= OSM 活数据 POI + **Pydantic 结构校验**+ 单日再生成 + 用户反馈迭代，且自述**免费托管资源跑不动生成流程**（CPU/执行时长约束）；TripGenie（9 步 LangGraph）= 路线 agent 地理编码后 **k-means 按真实距离聚类分天** + SSE 实时进度清单（"真实管线事件驱动，不是假计时器"）+ 数据源失败**降级可辨识** + Redis 缓存慢调用；Tripper（embabel，154 star）= "deterministic planning + 领域模型中心"，单次规划成本约 $0.10 | 开源社区正收敛到本项目同型架构（接地+程序校验+分阶段呈现+降级可辨识），且 Odyssey 的"免费托管跑不动"反衬本项目端侧免服务器路线的可行性；TripGenie 的 **k-means 聚类分天** 是本项目尚未采用的程序化分天手段——引出方向项 D4（零 LLM、地理必然合理的骨架兜底） |

> 注：Mindtrip 工程博客已关站（仅媒体稿）。补搜（修订 3）后证据强度升级：国内 OTA 有官方发布与权威行业媒体（新华网/中国旅游报/潮新闻/量子位）背书、Layla 有 2026-07~11 三方实测复盘、GuideGeek 有 Travel Weekly 专访量化数据、开源项目为一手代码库。产品口径仍以模式参考为主、不作数字依据。CloudBase 官方两处口径出入（hy3 默认思考行为两页不一、模型表标注 deepseek-v4.1-flash 支持工具调用与项目实测冲突）以控制台实测为准（§6）。

---

## 4. 最终优化建议与执行批次

> 原则：沿用优化计划的"文件级位置 + 草案 + 收益 + 验收"格式；每批次结束按 AGENTS.md 开发遵循 3.2 暂停核验并汇报后再继续。所有验收共用 §5 的度量口径。执行时 spec 落 `.trae/specs/<change-id>/`，阶段性完成说明追加进既有的 progress 文档。

### 批次 0：P0 修复与文档一致性（半天，先做）

| 项 | 内容 | 位置 | 验收 |
|---|---|---|---|
| B0-1 | **refine 映射丢字段修复**：refine 结果改用 `guideToEditDays(next)`（F7 合一的最小实现：先消灭第三处副本；两处合一可随批次 1 的 view 改动完成） | view.tsx:354-371 | refine→写入后 `getTrip.itineraries` 全量 poiId/category/adcode 非空且 grounded 语义正确（guide_history + getTrip 双断言） |
| B0-2 | **O3 摘要增强**：`aiGuideRefine` 把 changedIdx 数量带出（quality.notes 已有文案，补结构化字段或在返回值加 `refinedDays`），toast 改 `已按「XX」调整 N 天` | view.tsx:376 + cloudai.ts:993-1020 | toast 文案含调整天数；不新增 LLM 调用 |
| B0-3 | **ratelimit 真·滑动窗口**：固定 1s 窗口改滑动窗（或令牌桶），注释同步更正 | ratelimit.ts L17-29 | 单测/日志验证秒边界不再出现 2×rate 突发；腾讯 4/s、高德 2/s 语义不变 |
| B0-4 | **校准防抖卸载清理** | map/index.tsx L1016-1017 | 离开页面后无 suggest 请求（console 断言） |
| B0-5 | **AGENTS.md 1.6 口径更新**：出行方式判定改为"按实际路线时长（步行 ≤25min → 骑行类 → 公交；自驾 <300m 步行）"，注明对应 constants `SEGMENT_MODE_RULES` | AGENTS.md | 人工核对 1.6/1.7 其余条目无同类过时 |
| B0-6 | **getSystemInfoSync 迁移**（可选顺手项）：4 处 `Taro.getSystemInfoSync` → `getDeviceInfo/getWindowInfo/getAppBaseInfo` 按需拆分 | poster:132、marauders:266/268、map:46 | 构建通过；deprecated 警告消失 |

### 批次 1：生成耗时与体验（1 天）

| 项 | 内容 | 位置 | 预期收益 | 验收 |
|---|---|---|---|---|
| B1-1 | **W2 餐食补坐标 4 worker**（按优化计划草案 + 只对 `grounded===false && !lat` 发起） | cloudai.ts L884-896 | -10~25s | 生成日志：餐食补坐标阶段 ≤8s；坐标命中率不降 |
| B1-2 | **W1 并行 + 天气透传**：`Promise.all([天气(或透传), 区县→候选池])`；generate 页把挂载取得的天气简报作为 aiGuide 可选入参 | cloudai.ts L825-851 + generate.tsx | -1~3s + 省 1 次云函数往返 | 阶段日志确认并行；第二次天气调用消失 |
| B1-3 | **N1 候选池并发化**：12 次 suggest 改 4 并发 worker（源内限速不变） | candidatePool.ts L82-119 | 建池 6~10s → ≈3~5s | 建池阶段计时；配额消耗不变（12 次上限不变） |
| B1-4 | **W3 候选池预热**：generate 页挂载（+destination 变化 debounce 800ms）后台建池与区县表，静默失败；同 key 缓存承接 | generate.tsx + cloudai.ts/candidatePool.ts | 首次生成 -6~10s，用户无感 | 输入目的地停 1s 后 console 出现 `[candPool]` 建池日志；点生成时"缓存命中" |
| B1-5 | **emoji 迁移**：generate 3 处 + view 9 处 + Empty 默认 🧳 + `POI_TYPE_OPTIONS` 补"类型→IconName"映射 | 各页 + icons.ts 增补 sparkle/history/food/suitcase 等 | 规范合规 | grep 口径两页与 Empty 无 emoji；tsc 零新增 |
| B1-6 | **N9 稳定 key**（顺手项，与 B1-5 同文件） | view.tsx L246/L649 | 消灭编辑表单错绑风险 | 移动点位后编辑态绑定不变 |

验收总口径：缓存命中生成 ≤60s（journey-a 计时）；全程无 console error；两页无 emoji。

### 批次 2：矩阵与 Token 效率（1 天）

| 项 | 内容 | 位置 | 预期收益 | 验收 |
|---|---|---|---|---|
| B2-1 | **F1 增量校验**：check2 只算 programRepair 改动天、check3 只算模型修复成功天（RepairLog 按 dayIndex 分组；estimated/notes 合并保持语义） | cloudai.ts repairPipeline | 修复阶段 -30~50% 计算与耗时（-5~15s） | 修复全程计时；未改动天不出现矩阵请求（日志断言）；修复结果与全量口径一致（同输入对比校验） |
| B2-2 | **F5 两段式 NN + N3 2-opt**：直线 NN 粗排 → 2-opt（geo.ts 新增，≤20 点）→ 只对前 k=2~3 候选修矩阵精排；pairMinutes 缓存继续兜底 | geoCheck.ts L310-346 + geo.ts | 首次排序矩阵查询 -50%+；顺序质量提升（总移动时长再降 5~15%，零配额） | 矩阵请求计数对半（日志）；排序后总移动分钟数不高于旧实现 |
| B2-3 | **F6 骨架候选瘦身**：按区县×类别均匀 top-k（k=4~6）注入骨架，分日仍用当日骨架点全量 | cloudai.ts candidateBrief/L255 | 骨架 token -40~60%，最长阶段直接压缩 | 骨架耗时对比；选点质量（violationsBefore、未知 ID 丢弃数）不劣化 |
| B2-4 | **N2 短段免矩阵**：直线 <500m 的路段直接步行直线估算并标 `estimated`（阈值入 constants） | routematrix.ts decideOne | 每次生成矩阵 -30~50%（短段占比口径） | 生成与地图页矩阵请求计数下降；`estimated` 标识在草稿页可见（既有语义） |
| B2-5 | **N5 熔断态内存缓存** | geoCache.ts | 高频路径免重复 storage 读 | 行为不变；日志无异常 |
| B2-6 | **缓存友好提示词排布（零成本，DeepSeek 自动缓存）**：骨架提示词改"稳定内容前置"——区县表 + 候选池紧跟 system 之后，天气/偏好/指令挪到后缀；N 路分日调用保持现有共享前缀（勿插时间戳/随机数）。厂商侧自动硬盘缓存默认开启，同城市跨会话生成可命中区县表+候选池大块（F6 落地后块变小，排布价值仍在） | cloudai.ts 提示词组装（generateGroundedSkeleton L252-262、generateGroundedDayPlan L306-312） | 输入成本下降（量级以 `prompt_cache_hit_tokens` 或 usage 字段实测）；语义零变化 | 各 LLM 调用输入字节仅重排；生成结果 diff 对比不劣化 |
| B2-7 | **429 / 空响应换模型重试**：并行编排或模型修复调用遇 429 / 返回空对象时，换一个体验模型重试 1 次（官方口径：不同模型资源池相互独立；备选 `hy4-flash`） | cloudai.ts generateOnce | 生成失败率下降（历史上偶发空对象返回） | console 记录实际服务模型；重试仅 1 次不放大并发 |

### 批次 3：条件触发实验（不排期，先决条件后执行）

- **hy3 + reasoning_effort: low 的骨架 A/B**（沿用优化计划 §1.2 草案）：判据增加 `violationsBefore`、未知 ID 丢弃数、**修复轮触发率**；通过线=质量不降且耗时 +≤15%（若修复轮触发率显著下降，总耗时判据可放宽）。
- **自定义模型 + Anthropic 协议 + 上下文缓存**：触发条件不变（标准版套餐）；收益按"同会话连续 refine"口径预估，验收以 usage 字段核验。
- **前置实测（官方文档口径出入，批次 3 的闸门）**：① hy3 默认思考行为两页表述不一（一处称不传默认快思考、另一处称默认开启 thinking）——控制台实测确认；② **工具调用按 streamText 重测**——官方 SDK 参考明确 `streamText` 有 tools 参数（autoExecute 默认 true / maxStep 默认 10 / list / onToolEvent），用 `streamText + tools.list`（一个简单查候选工具）在 `deepseek-v4.1-flash` 与 `hy3` 各实测一次；若可用，设计文档 §3 的"端侧无工具调用"约束更新为"可选路径"，AGENTS 口径同步（仅为情报与口径更新，候选池架构与批次安排不变——workflow 优先的决策另有可预测性/配额/学术背书支撑）。A/B 按实际行为执行；本实测同时是 §4.6 SDK 演进阶梯的第 0 步。

### 批次 4：数据层与运维（控制台 5 分钟 + 低优先代码项）

- **I1** trips `memberOpenids(多键升序) + updatedAt(降序)`——首页最高频查询（核实：:122-126）；**I2** reminders `targetOpenids`；**I3** votes `tripId+planBId`（可选）。索引最终一致生效，创建后数分钟。
- N8 qqmap 多终点防御修复 + routematrix 注释更正（5 分钟）。
- N10/N11 云函数批量化与去重复查询（低优先，先记录不动）。
- 真机轮：I1~I3 生效后 listMyTrips 走索引；多设备截图（SE/iPad/安卓长文本机）+ O1（全览加文字或首用提示）、O2（附近搜索分类 chip 或默认词改"景点"）、O4（grounded"已验证"小标）一并处理。

### 方向性建议（不进批次，记录触发条件）

| # | 建议 | 触发条件 |
|---|---|---|
| D1 | **分阶段呈现（staged reveal）**：骨架完成即跳草稿页渲染天框架，分日结果逐天填充（工作流挂 store 层；分日循环逐天完成回调已在位 cloudai.ts L868-869）——能力与范式均已有官方/框架出处：`model.streamText`（首字几百毫秒，docs.cloudbase.net/ai/model/miniprogram-access）+ Vercel AI SDK tool-part 状态机 + 官方"每 3-5 chunk 更新 DOM"渲染建议；HiMAP-Travel（并行分日）已验证同型架构降 2.5 倍延迟 | 批次 1/2 落地后缓存命中生成仍 >60s |
| D2 | 长行程（≥8 天）编排波次提示（并发上限 5，15 天需 3 波 ≈ 2~3 分钟） | 出现稳定的长行程需求 |
| D3 | 服务端化迁移（LangGraph 持久执行、工具调用、实时票价/营业时间约束） | 沿用设计文档 §5.8 触发条件不变 |
| D4 | **程序化 k-means 聚类分天兜底**（修订 3 新增，源自 TripGenie 路线 agent 实践）：LLM 接地骨架校验失败、回退自由链路**之前**，先对候选池按坐标 k-means 聚成 N 簇（零 LLM、地理必然合理），每簇取代表点交分日编排——把"接地失败→自由链路（地理质量最差的路径）"降级为"接地失败→程序化骨架（地理质量有保底）" | 实测中 LLM 骨架失败率偏高或自由链路回退频繁时评估；候选池（150 点）规模下 k-means 为毫秒级纯本地计算 |

### 4.6 SDK 调用方式与工具调用能力演进（修订 4 新增）

**现行链路事实（合规确认）**：项目全部 AI 调用走小程序基础库——`cloudai.ts` L50-56 `(Taro as any).cloud.extend.AI.createModel('cloudbase')`，模型常量 `deepseek-v4.1-flash`（L29，成长计划体验阵容：另有 `deepseek-v4.1-flash-1017`、`hy4-flash`、`hy4`、`hy3`），`generateOnce`（L86-114）非流式 `generateText`；H5 端走 mock 不发请求；package.json 无任何 `@cloudbase/*` SDK 依赖。对照成长计划治理公告允许来源表，现行链路属第一行，**100% 合规**。

**能力矩阵（治理约束为第一决策维度）**：

| 调用方式 | 成长计划免费额度 | 工具调用能力口径 | 时长上限 | 迁移代价 |
|---|---|---|---|---|
| **小程序基础库 `wx.cloud.extend.AI`（现行）** | ✅ 正常抵扣 | `generateText` 无 tools（项目 2026-11-25 实测返回 error 对象）；**`streamText` 有 tools 参数**——官方 SDK 参考（reference-sdk-api/extend/ai/client.html，2026-10-30 版）：`tools.autoExecute` 默认 true、`tools.maxStep` 默认 10、`tools.list[]`、`tools.onToolEvent`；体验模型是否真正可用**待实测** | 无（端侧直调，自设 180s 超时） | **零** |
| 小程序 → 云函数（`wx-server-sdk` / `@cloudbase/node-sdk`） | ✅ | ✅ 完整——工具调用官方文档即此形态：`ai.registerFunctionTool()` + `generateText({ tools, toolChoice, maxSteps, onStepFinish })`，SDK 自动处理调用循环 | **云函数 60s 硬上限**——单环节工具循环需 ≤2~3 步 | 小（新增一个 AI 云函数 + AGENTS「不用 AI 云函数」约定需先修订） |
| 小程序 → 云托管（`@cloudbase/node-sdk` / `@cloudbase/js-sdk`） | ✅ | ✅ 完整 + 流式 | 无 | 中（容器运维；D3 服务端化的前置台阶） |
| Web 端 SDK / 第三方 API / HTTP 直调 / AI 工具 | ❌ **不再抵扣免费额度，改扣套餐额度；非资源点套餐直接失败** | ✅ | — | **不建议**（治理公告明列非允许来源 + 客户端密钥管理风险） |

**演进决策阶梯（为"拓宽 AI 能力"预设，不进当前批次）**：

1. **第 0 步 = 批次 3 前置实测（已执行，结论为否）**：基础库 `streamText + tools.list` 在 `deepseek-v4.1-flash` / `hy3` 各实测——**模型确实发出 tool_call（onToolEvent 触发），但 SDK autoExecute 不执行 fn、工具结果不回填、流终止无最终文本**；`generateText+tools` 网关 400002。**判定：体验模型工具调用当前不可用（断在 SDK 回环层，非模型能力）**——议题关闭，除非官方 SDK 升级公告修复 autoExecute；后续若确需工具，阶梯直接从第 1 步（云函数）起步。
2. **第 1 步（第 0 步失败、且业务确需工具）**：把需要工具的环节封装为云函数（`@cloudbase/node-sdk` + `registerFunctionTool`），端侧 `callFunction` 调用；单次工具循环 ≤3 步（60s 约束），复杂编排仍留端侧。**前置动作**：先升级官方预告的新版 SDK（治理公告"SDK 升级提醒"），并修订 AGENTS 工程约定「不用 AI 云函数、不用 wx-server-sdk」（该约定源于 60s 规避决策，属架构层变更需用户确认）。
3. **第 2 步（需要长时流式工具智能体）**：云托管中间形态——无 60s 限制、支持 SSE，同时是 D3 服务端化的前置台阶。
4. **不建议**：Web SDK / HTTP 直调——治理公告明列非允许来源，牺牲免费额度且引入密钥管理风险面。
5. **配套**：并发 5 成为瓶颈（有稳定日活后）按治理公告走企业微信申请调高（AppID/环境 ID/日活/峰值，平台交叉核验）；成长计划资源包**有效期 6 个月**、提前到期=触发风控——控制台站内信监控，到期事件可作为批次 4（资源点套餐 + 自定义模型）的触发信号之一。

**架构定位提醒**：即便工具调用实测可用，主生成链路仍维持候选池工作流——TravelPlanner sole-planning（预取信息胜 LLM 自采 30%+）与 SCOPE（程序化替代 LLM 推理 4.67 倍提速）的结论不因工具可用而改变。工具调用的合理增量是 refine/修复环节的受限工具（查同区县候选、查矩阵耗时——两者已有程序化路径，工具只是备选通道）与**未来实时数据约束（营业时间/票价）**，属"能力储备"而非"架构改造理由"。

---

## 5. 验收与度量口径（全批次共用）

1. **耗时**：沿用 `%TEMP%\trae-map-probe\` 的 journey 计时（①生成 ②refine ③排序）；每批次前后各跑一轮同城市（重庆）+ 一轮缓存命中。
2. **请求量**：以 console 阶段日志计数（`[candPool] 请求 N 次`、`[verifyGuideCoords]`、矩阵缓存写入计数）为准；控制台调用统计（次日延迟）复核 suggest/search/矩阵分类消耗。
3. **数据质量**：`guide_history` 断言全量字段（poiId/category/adcode/grounded/坐标）；写入后走 `callFunction getTrip` 断言 `itineraries` 全字段（客户端直查会被权限过滤，沿用 S8 轮口径）。
4. **降级路径**：每批次至少一次注入演练（腾讯 suggestion/search 熔断 + amap 预算耗尽"三键齐发"），确认回退链路与提示文案可辨识；验证脚本开头清理 `/^quota/`、`/^amap:search/`。
5. **构建**：`npm run build:weapp` 与 `build:h5` 通过；`npx tsc --noEmit` 与 107 基线零新增；需要进开发者工具时**最后构建必须是 weapp**（历史坑）。
6. **实测工具**：优先 wechatide/wechat-devtools 技能；回退 cli.bat 三步串行链路。

## 6. 风险与开放问题

| 风险/问题 | 应对 |
|---|---|
| F6 瘦身压缩选点视野（分日无换点通道） | k 取 4~6 起步；A/B 观察 violationsBefore 与用户校准替换率；不达标回退全量注入或转向"两阶段选点"实验（§1.4） |
| N2 短段直估的精度（重庆山地步行实际远） | 阈值 500m 起步可调（入 constants）；`estimated` 标识不撒谎；R1 判定阈值 60min 有充足余量 |
| 2-opt 增加本地计算 | ≤20 点/日，毫秒级；与矩阵精排解耦 |
| W3 预热在弱网/低配机上抢主流程资源 | 预热用 `setTimeout` 延后 ~1s 启动 + 静默失败；不影响表单交互 |
| **官方工具调用证据与项目实测冲突**（批次 3 探针已裁决）：`streamText+tools` 模型发出 tool_call 但 SDK autoExecute 不执行 fn；`generateText+tools` 网关 400002 | **结论：体验模型工具调用当前不可用（断在 SDK 回环）**——议题关闭，除非官方 SDK 升级公告；确需工具时走云函数受限工具（§4.6 第 1 步）。另：hy3 默认思考开启（实测）；**deepseek-v4.1-flash 本身即思考模型**（推翻「指令模型」口径）、effort:low 对其生效——批次 3 A/B 方向性支持骨架 effort:low（102s→90s、修复后残留 0），转正待多轮样本 |
| **成长计划 AI 资源包有效期 6 个月；提前到期 = 触发微信侧风控**（治理公告明示，站内信告知原因） | 控制台站内信监控；到期/临近到期事件作为批次 4（资源点套餐 + 自定义模型 + Anthropic 缓存）的触发信号之一评估 |
| refine 的 LLM 输出可能本身丢字段（B0-1 修复后仍存理论风险） | `aiGuideRefine` 校验段可补"changed 天的 poiId 缺失回填"（从 previousGuide 按 poiName 匹配），列为 B0-1 的加固项 |
| 开放：住宿位置入参（每日从住处出发的校验更准）、阈值按城市规模分档、天气注入口径 | 沿用设计文档开放问题清单，暂不动 |
| 开放（新增）：UTP-Bench（EMNLP 2026）把"延误吸收/缓冲时间"作为行程评测维度——estMinutes 与路段耗时是否应含缓冲 | 列为 M4 真实感增强方向，暂不排期 |

---

## 附录 A：本轮核实证据索引（现行行号锚点）

**A.1 生成链路（src/services/cloudai.ts）**：AI_MODEL=L29（deepseek-v4.1-flash）；generateOnce=L86-114；geoDistrictsBlock=L149-157；generateGroundedSkeleton=L238-289（全池注入 candidateBrief=L179-186）；generateGroundedDayPlan=L295-365；programRepair=L391-504；generateRepairDayPlan=L506-569；repairPipeline=L575-644（check1/2/3 全量=L583/L595/L633）；mapLimit=L649-667；generateSkeleton=L683-731；generateDayPlan=L734-769；legacyFullGuide=L772-805；aiGuide=L808-961（天气/区县/候选池串行=L826/831/840；餐食串行补坐标=L884-896；sort=L872/L934）；aiGuideRefine=L963-1027（改动天校验=L993-1020）。

**A.2 候选池/校验（src/utils/）**：candidatePool.ts——缓存 L32-50、build L55-140（内部串行双 for L82-119、enough 判定 L125-133）；geoCheck.ts——pairMinutes L64-98、runGeoCheck L116-303（R5 阈值 1.3×=L243）、nearestNeighborOrderByMatrix L310-346；geo.ts——直线 NN L44/L63（**无 2-opt**）；routematrix.ts——decideOne L99-173（非自驾先步行矩阵 L130-131）、decideSegmentModes L180-205、distanceMatrix L216-269、routePolyline L276-328；geoCache.ts——TTL L35-38（坐标 24h/路线矩阵 72h）、quota v2 L81-129、超时冷却 L171-197、高德日预算 120=L310-329、坐标/负缓存 L360-388、withInFlight L512-525；ratelimit.ts——固定窗口 L17-29（腾讯 4/s=L35、高德 2/s=L38）；qqmap.ts——多终点截断 L103-106。

**A.3 页面（src/pages/guide/）**：generate.tsx——挂载天气 L48、aiGuide+onStage L77-85、needVerify 分支 L88-147（runGeoCheck=L126）、emoji L239/244/270、LoadingMask L274-278；view.tsx——guideToEditDays L65-87、草稿初始化 L118-139、只读映射 L148-157、**refine 缺字段映射 L354-371**、refine toast L376、sortByRoute L390-429、onWrite L461-518（needVerify=L468-470，**无 runGeoCheck**）、restoreHistory（走 guideToEditDays）L533-540、emoji L557/562/572-575/625/651/859、editingKey L246、key=idx L649。

**A.4 地图页（src/subpackages/review/pages/map/）**：全览图标钮 L1467-1469；附近搜索默认词/半径 L1048/L1067；方式切换全量重算 L505-509；400ms 节流 L584；2 并发 worker L614；抽稀 280=L633；markers/polyline useMemo 依赖不含选中态 L298/403、L627/669；校准防抖 L1016-1017；getSystemInfoSync L46；calibrateBar column 布局 index.module.scss:146。

**A.5 数据层**：guideHistory.ts——MAX_PER_TRIP=10 L12、全量落库 L50-58、滚动删除 L60-72；api.ts getForecast L286-287；weather 云函数 3h 缓存 weather/index.js:17（qweather 走环境变量）。

**A.6 云函数（cloudfunctions/trips/index.js）**：全部 where/orderBy 共 **22 处**（fillMembers:21、getTripDetail:69-71、createTrip:94、listMyTrips:122-126、startTrip:161、finishTrip:177-178、rateTripmates:200-202/237-238、writeItineraries:310、writeVoteResult:358、checklist:383-386/403-406、listReminders:420-424、markRemindersRead:433-439、reorderItinerary:456、getPlanB:494-498、createPlanBVote:520/558、buildPublicCard:632/668）；writeItineraries 字段透传 L327-330、travelStyle L110、**串行逐条写无事务 L311-319**。

**A.7 编译产物**：dist/pages/index/index.wxss——`.filterBar{white-space:nowrap}`、`.filterBarInner{padding:16rpx 32rpx 0}`、`.reminderList{max-height:44vh}`（scroll-view padding 合规实证）。

**A.8 其他**：Empty 默认 emoji 🧳 components/Empty/index.tsx:17；getSystemInfoSync 业务调用 4 处（poster:132、marauders:266/268、map:46）；constants.ts CANDIDATE_POOL_RULES L97-116（maxRequests=12/poolMax=150/minSightCount=30）、SEGMENT_MODE_RULES L138-171（walkMaxMinutes=25/rideMaxMinutes=25/altModeFromMeters=1500）；types/index.ts GuideItem/GuideDay/GuideData 新字段 L350-390。

## 附录 B：与原优化计划（2026-11-29）的差异对照

| 原计划条目 | 本文件处置 |
|---|---|
| 批次 1 的"O3 refine 完成提示" | 状态修正：基础 toast 已实现，缩为 B0-2 摘要增强 |
| 批次 1 的"天气简报 1h 缓存" | 口径修正：服务端已有 3h 缓存；改为 B1-2 天气透传（1h 端侧缓存降为可选微优化，不单列） |
| 批次 1 的"U1 已修" | 复验确认，关闭 |
| 批次 2 F1/F5/F6 | 保留并补强（B2-1/2/3）；F5 追加 2-opt（B2-2） |
| 批次 2 新增 | B2-4 短段免矩阵、B2-5 熔断内存缓存 |
| 批次 3/4（思考模式/上下文缓存/索引） | 保留；判据补充（修复轮触发率）；收益口径保守化；官方口径本轮已独立复核，两处文档出入列批次 3 前置实测（§6）；上下文缓存拆两层——"DeepSeek 自动缓存 + 缓存友好排布"提前为 B2-6 零成本项，显式 Anthropic 缓存留批次 4 触发项 |
| 新增批次 0 | refine 丢字段 P0、限速器滑动窗、防抖清理、AGENTS 口径、getSystemInfoSync 迁移 |
| 未采纳/降级 | guide_history 增量 diff（F9 维持"暂不动"）；writeItineraries 批量化降为低优先记录；分阶段呈现列为方向项 D1 而非当前批次（本轮调研证实 streamText 能力现成，触发条件不变、实施信心上调） |
| 新增 B2-6 / B2-7 | 缓存友好提示词排布（DeepSeek 厂商侧自动缓存，零改动收益）与 429/空响应换模型重试（hy4-flash，官方"不同模型资源池独立"口径）——均源自本轮业界调研 |
| 新增方向项 D4 | 程序化 k-means 聚类分天兜底（源自 TripGenie 开源实践，修订 3 补搜）——LLM 骨架失败时先程序化分天、再回退自由链路 |
| 新增 §4.6 SDK 演进决策阶梯 | 成长计划治理允许来源为第一决策维度——第 0 步（基础库 streamText+tools 实测，零迁移）→ 第 1 步（云函数受限工具，前置：升级新版 SDK + 修订 AGENTS「不用 AI 云函数」约定）→ 第 2 步（云托管）；Web SDK / HTTP 直调判为不建议（修订 4） |

## 附录 C：业界对比来源清单（本轮核验）

**官方（高可信）**

- CloudBase AI 小程序接入与 `streamText` 示例（基础库 ≥3.15.1）：https://docs.cloudbase.net/ai/model/miniprogram-access
- CloudBase 流式文档（非流式首字延迟"较高" vs 流式"极低"；每 3-5 chunk 更新 DOM 建议）：https://docs.cloudbase.net/ai/model/streaming
- CloudBase 深度思考（`reasoning_effort: low/medium/high`；思考 token 计费、首字延迟高）：https://docs.cloudbase.net/ai/model/deep-thinking
- CloudBase 上下文缓存（仅 Anthropic Messages API、0.1x/1.25x、TTL≈5min、≤4 断点）：https://docs.cloudbase.net/ai/model/cache
- CloudBase 模型列表与并发（体验模型 5 并发/环境；阵容含 deepseek-v4.1-flash / deepseek-v4.1-flash-1017 / hy4-flash / hy4 / hy3；非体验默认 10）：https://docs.cloudbase.net/ai/model/overview 、https://docs.cloudbase.net/ai/available-models
- CloudBase 429 处置（换模型重试——不同模型资源池相互独立）：https://docs.cloudbase.net/faq/knowledge/ai-429-error-and-token-quota
- CloudBase HTTP 直调 60s 网关超时与 SSE 解法：https://docs.cloudbase.net/faq/knowledge/ai-http-streaming-response-timeout 、https://docs.cloudbase.net/ai/FAQ
- DeepSeek 官方 KV Cache 指南（自动硬盘缓存默认开启、`prompt_cache_hit_tokens`、TTL 小时~天级）：https://api-docs.deepseek.com/zh-cn/guides/kv_cache
- OR-Tools 首解策略与局部搜索（GUIDED_LOCAL_SEARCH 为官方推荐元启发式；预计算矩阵优于运行时回调）：https://developers.google.cn/optimization/routing/routing_options 、https://developers.google.cn/optimization/routing/tsp
- Google Distance Matrix（按 elements 计费、MAX_ELEMENTS_EXCEEDED 常态约束）：https://developers.google.cn/maps/documentation/distance-matrix/distance-matrix
- Vercel AI SDK 生成式 UI 状态机（input-available → Loading 占位 / output-available → 渲染）：https://ai-sdk.dev/docs/ai-sdk-ui/generative-user-interfaces
- 微信开放文档 `wx.cloud.extend.AI` SDK 参考（**streamText 的 tools 参数**：autoExecute 默认 true / maxStep 默认 10 / list[] / onToolEvent；createModel 支持 ModelDefinition 与 reasoningPath；页面版本 2026-10-30）：https://developers.weixin.qq.com/miniprogram/dev/wxcloudservice/wxcloud/reference-sdk-api/extend/ai/client.html
- CloudBase 基础库 API 参考（与上同口径的 tools 参数表）：https://docs.cloudbase.net/ai/sdk-reference/wxExtendAi
- 小程序成长计划「AI 资源包调用来源治理公告」（允许来源表 2026-11-24 收紧：基础库/小程序→云函数/小程序→云托管/控制台 ✅，Web SDK/第三方 API/HTTP 直调/AI 工具 ❌ 改扣套餐；资源包 6 个月有效期；并发调高申请通道）：https://docs.cloudbase.net/ai/ai-inspire-plan-usage-governance
- 成长计划「AI 资源包使用范围专项治理公告」（历史版，云开发服务端来源已收紧为「小程序调用云函数/云托管」）：https://docs.cloudbase.net/ai/ai-inspire-plan-rules
- 工具调用功能文档（`@cloudbase/node-sdk` 形态：`ai.registerFunctionTool()` + `generateText({ tools, toolChoice, maxSteps, onStepFinish })`，亦支持 streamText；FunctionTool/JSON Schema 定义）：https://docs.cloudbase.net/ai/model/tool-calling

**学术（高可信）**

- TravelPlanner（ICML 2024 Spotlight；sole-planning vs two-stage 差 30%+；Delivery Rate 把轮次预算当一等指标）：https://arxiv.org/abs/2402.01622
- SCOPE（ACL 2026；确定性 solver 代码替代 LLM 长推理，TravelPlanner 93.1%、推理时间约 4.67 倍降、成本 1.4 倍降）：https://arxiv.org/abs/2601.09097
- HiMAP-Travel（Coordinator + 并行分日执行，延迟降 2.5 倍）：https://arxiv.org/abs/2603.04750
- CM-DPO（8B 微调对齐多智能体成功率、延迟低 13 倍）：https://arxiv.org/abs/2610.09219
- TREK（800 任务全确定性规则评测器，无 LLM judge；GPT-5.6 全可行率 46.2%）：https://arxiv.org/abs/2607.26977
- UTP-Bench（EMNLP 2026；缓冲时间/延误吸收评测，BAS/CATS/TDAS）：https://arxiv.org/abs/2609.02421

**媒体稿（中可信，仅模式参考）**

- TechCrunch：Mindtrip（650 万 POI 结构化库 + LLM 编排；Start Anywhere 先出地点清单）：https://techcrunch.com/2024/07/31/travel-startup-mindtrips-new-feature-lets-you-build-an-itinerary-from-a-screenshot-youtube-or-tiktok-video/
- TechCrunch：Google SGE 行程（按天按时段、一键导出）：https://techcrunch.com/2024/03/27/google-generate-travel-itineraries-for-your-vacations/

**社区工程实践（细节具体可信）**

- 掘金《Taro + 微信小程序实现大模型流式响应（SSE）》（enableChunked / HTTP2 与 chunked 不稳定 / SSE 粘包 / 打字机缓冲池）：https://juejin.cn/post/7575367791273639974
- 腾讯云开发官方账号《云开发 CloudBase AI+ 实战》端到端接入帖：https://juejin.cn/post/7563087253574451210
- 早期 flask 转发 SSE 最小示例：https://juejin.cn/post/7337148150619455538

> 诚实标注：Mindtrip 工程博客已关站（Under Construction），其证据维持媒体稿口径；Layla / GuideGeek / 国内 OTA 的证据已在修订 3 补搜中升级（见下节）；早期调研时 websearch 集成间歇不可用，修订 2/3 已在通道恢复后补齐核验。

### 补搜来源（修订 3）

**国内 OTA / 行业（官方发布 + 权威行业媒体，中高可信）**

- 新华网：携程问道发布（200 亿数据、"规划省半小时但 5% 概率错推荐得不偿失"、人工校验榜单）：http://www.news.cn/enterprise/20230718/5d7f6958f0dd43cf806a19e3163fafb7/c.html
- 中国旅游报《AI 规划行程持续进阶》（2026-05-28；同程程心 DeepTrip 负责人、携程研究院、途牛工程师一手采访；分场景响应/人工审核样板间/用户画像）：https://www.ctnews.com.cn/chanye/m/content/2026-05/28/content_187805.html
- 潮新闻：携程乌镇峰会行程规划口径（2026-11-03；少走回头路/营业时间衔接/体力节奏）：https://tidenews.com.cn/news.html?id=3604629
- 量子位：马蜂窝 AI 小蚂上线（DeepSeek + 垂直精调"质检员"交叉验证）：https://www.qbitai.com/2025/04/278095.html
- 21 经济网：飞猪问一问 vs 马蜂窝 AI 路书实测（2025-04-28；AI 路书"单次生成约 40 分钟、每日一次、不可二次修改"）：https://www.21jingji.com/article/20250428/herald/39c809a32ddcb97d8a2f19c3b2a1abad.html
- 新华网：马蜂窝数博会稿（AI 路书选择题流程"定制效率提升 70%"）：http://gz.news.cn/20250703/304cb49075d547169d154485bfbb1e30/c.html
- 钛媒体《旅行 Agent 评测：通义千问 VS 携程 AI VS 豆包》（2025-10-14；通义 26 分钟/豆包 10 分钟/携程几分钟）：https://www.tmtpost.com/7720399.html
- OFweek：携程问道批评稿（2024-10；语义歧义/行程千篇一律/个性化失灵反面细节）：https://tele.ofweek.com/2024-10/ART-8320506-8440-30648755.html
- 贵州省文旅厅 / 贵州日报：AI 游贵州（景点间距自动计算车程/公交时间，劳逸结合行程表）：https://www.mct.gov.cn/whzx/qgwhxxlb/gz/202501/t20250121_958009.htm
- Scripod 播客《对话马蜂窝》（2025-10；"交叉验证目的地信息""复杂决策最后环节仍需人的参与"）：https://scripod.com/episode/7tjmzw50iazrm86urnacsguv

**海外产品一手实测（媒体稿级，2026）**

- stardrift.ai《Layla AI Review 2026》（2026-07；"无手动编辑器""AI 自标错误仍进成品""Expedia 2026-07 收购"）：https://stardrift.ai/resources/layla-ai
- RTour 对比页（2026-11-20 核验；"沿真实道路/铁路逐段测耗时并对比各交通方式"为核心差异；Layla 仅聊天编辑）：https://rtour.ai/compare/rtour-vs-chatgpt-vs-layla
- Endless Travel Plans《Layla AI Review 2026》（2026-08；chat-only 限制与家庭行程场景的失配）：https://www.endlesstravelplans.com/guides/planning-tools/layla-ai-review
- Travel Weekly《Travel tackles AI hallucinations》（2024-04；GuideGeek 幻觉率 14%→2%，6 名员工 9 个月读 90 万条对话找触发条件）：https://www.travelweekly.com/Travel-News/Travel-Technology/Travel-tackles-Artificial-Intelligence-hallucinations
- consultevo《AI Travel Planners: How to Choose a Tool and Verify Its Itinerary》（2026-10-20；候选/核验/执行三层操作模式、"用规则而非 AI 自查做日期重叠预算校验"）：https://consultevo.com/ai-travel-planners-choose-and-verify-itinerary/

**开源同类项目（一手代码库，高可信）**

- Trequila（"grounded, editable planner"重建目标：仅从验证过的 OSM 点位构建、按营业时间与真实路程校验；SSE 分阶段呈现）：https://github.com/Sky-walkerX/Trequila
- Odyssey（Gemini + OSM 活数据 + Pydantic 结构校验 + 单日再生成；免费托管跑不动生成流程的自述）：https://github.com/meleknurb/agentic-trip-planner
- TripGenie（9 步 LangGraph；路线 agent 地理编码 + k-means 按真实距离聚类分天；SSE 实时进度；降级可辨识）：https://github.com/Aditya-jakhmola/TripGenie
- Tripper（embabel；"deterministic planning + 领域模型中心"；单次规划成本约 $0.10）：https://github.com/embabel/tripper
- JustGo / Travido / TripMate（LangGraph 多智能体行程生成范式参照）：https://github.com/just-llms/justgo 、https://github.com/moonmido/Travido 、https://github.com/Suraj-Kumar09/TripMate-AI-A-Multi-Agent-Travel-Planner-with-LangGraphs
