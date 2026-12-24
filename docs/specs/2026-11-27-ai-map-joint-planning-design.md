# AI × 地图联合规划与智能体工作流设计（地理接地 · 可达性校验 · 修复闭环）

> 日期：2026-11-27 · 状态：**设计稿 · 待评审（未实施，未改任何代码）**
> 上游文档：[2026-11-25-ai-guide-design.md](./2026-11-25-ai-guide-design.md)（坐标闭环 / 顺路排序 / 追问再生成）、[2026-11-26-ai-guide-speedup-design.md](./2026-11-26-ai-guide-speedup-design.md)（骨架 + 分天并行）、[05-核心功能详细设计.md](../../05-核心功能详细设计.md) §4
> 姊妹文档：[2026-11-27-map-service-refinement-design.md](./2026-11-27-map-service-refinement-design.md)（地图能力细化；本文依赖其中的接口设计与实测数据）
> 参考文档：
> - LangChain：[Workflows and agents](https://docs.langchain.com/oss/python/langgraph/workflows-agents)、[Build 概览](https://docs.langchain.com/build-overview)、[Structured output](https://docs.langchain.com/oss/python/langchain/structured-output)、[Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)、[Durable execution](https://docs.langchain.com/oss/python/langgraph/durable-execution)
> - 业界与学术来源见[文末列表](#参考来源)
>
> 证据口径：现状部分来自源码；官方与业界结论来自上述来源；工作流本身的耗时、请求数为**估算**，未实测。
> 修订：2026-11-28 补充距离矩阵的并发约束（按每秒计算的对数计，个人开发者 5），并确认账户类型为个人开发者。
> 修订：2026-11-28 高德备源同步细化设计 §4.5 的迁移方案（Web 服务 Key 与 2.0 接口），见 §5.3 S2 与 §9。

---

## 0. 结论速览

| # | 结论 |
|---|---|
| 1 | **需要规范化的工作流，但不是自主智能体。** 按 LangChain 的定义，路径由代码预先确定的是 workflow，由模型自己决定过程和工具的是 agent。本项目的端侧模型不支持工具调用，行程规划又是目标明确、步骤固定的任务，应当做 workflow |
| 2 | 现有链路已经是「提示词链 + 编排-worker」（骨架 → 分天并行 → 校验）。真正缺的是两样：**规划前用真实地图数据接地**，**规划后用程序校验并修复** |
| 3 | 接地的做法：先把目的地的区县列表和真实候选点位查出来，让模型**从候选里选**，而不是凭记忆写点位名再事后搜坐标 |
| 4 | 校验的做法：生成后按出行方式用距离矩阵算出每段耗时，用确定性规则判定是否地理合理；违规时先程序化修复（重排、剔除、同区替换），不够再让模型带反馈改，最多 2 轮 |
| 5 | **出行方式成为行程级输入**（自驾 / 非自驾），同时进入提示词、校验规则和地图页路段判定 |
| 6 | 「重庆第 3 天永川到北碚约 100 公里」这类问题会在两道关口被拦住：骨架阶段把区县中心点距离喂给模型；校验阶段用矩阵耗时兜底 |
| 7 | 小程序端不引入 LangGraph 或 LangChain JS 运行时。工作流状态按可迁移的形态设计，将来若迁到服务端可以逐节点对应到 StateGraph |
| 8 | 候选池的坐标天然可靠，生成后的逐点坐标校验可以省掉，地点搜索（个人开发者 200 次/日）的消耗转移到按城市缓存的候选池上 |

---

## 1. 背景与问题

上一轮地图优化后得到三个实证：

| 实证 | 现象 |
|---|---|
| 路段方式误判 | 相邻两点直线 2.3 公里，按现有规则判为步行；实际步行路线 6.7 公里、88 分钟 |
| 攻略地理不合理 | 重庆行程第 3 天的相邻两点分属永川与北碚，相距约 100 公里 |
| 校准体验差 | 点位搜到的是同名异地或不同类，用户只能进地图逐个手动点选 |

三者有共同的根因：**模型在没有地理信息的情况下规划，地图数据只在生成之后才用于补坐标**。

本文回答三个问题：AI 如何结合真实地图数据做合理规划；攻略生成时如何约束每天的地理范围；是否需要、以及需要什么样的规范化工作流。

---

## 2. 现状链路剖析

### 2.1 调用链

| 步骤 | 位置 | 做什么 |
|---|---|---|
| 入口表单 | [guide/generate.tsx](../../../src/pages/guide/generate.tsx) L130-L207 | 目的地、天数、偏好、预算；**没有出行方式** |
| 生成 | [cloudai.ts](../../../src/services/cloudai.ts) L281-L313 `aiGuide` | 天气预取 → 骨架 → 分天并行（≤ 5）→ 结构校验；失败降级单次全量 |
| 骨架 | cloudai.ts L171-L209 `generateSkeleton` | 输出每日主题与 `area`。`area` 是自由文本「候选点位A-候选点位B」，没有边界 |
| 分天 | cloudai.ts L211-L245 `generateDayPlan` | 凭模型记忆输出 `poiName` 与 `poiQuery` |
| 结构校验 | cloudai.ts L102-L132 `validateGuideJson` | 只检查字段是否存在，不检查地理合理性 |
| 补坐标 | generate.tsx L76-L105 | 逐点 `verifyGuideCoords`，用地点搜索「取第一条」 |
| 草稿页 | [guide/view.tsx](../../../src/pages/guide/view.tsx) L265-L297、L343-L377、L409-L427 | 顺路排序（直线最近邻）、地图点选校准、追问再生成、写入前再补坐标 |
| 落库 | [cloudfunctions/trips/index.js](../../../cloudfunctions/trips/index.js) L300-L325 `writeItineraries` | `GuideItem` 映射为 `ItineraryItem`，只带点位名、类型、坐标 |

### 2.2 结构性问题

| 编号 | 问题 | 后果 |
|---|---|---|
| A-1 | 骨架提示词不含任何真实地理信息，`area` 是自由文本 | 模型不知道永川与北碚相距多远，可以把它们排进同一天 |
| A-2 | 点位靠模型记忆生成，坐标靠事后搜索 | 搜不到、搜到同名异地；生成后还要消耗 18 ~ 21 次地点搜索 |
| A-3 | 没有距离或时长校验 | 不合理的行程原样呈现给用户 |
| A-4 | 排序与优化按直线距离，不看出行方式 | 与地图页的路段判定不一致 |
| A-5 | 没有出行方式输入 | 自驾与公共交通用户拿到的是同一种行程 |
| A-6 | 修复完全靠用户手动（追问、校准、排序） | 没有自动修复闭环 |
| A-7 | 追问再生成（`aiGuideRefine`，L316-L350）同样没有地理校验 | 改完可能引入新的不合理路段 |
| A-8 | 加载提示是四条固定文案 | 与真实进度无关，等待体验不可控 |

---

## 3. 约束条件

| 约束 | 内容 | 对设计的影响 |
|---|---|---|
| 端侧模型能力 | `wx.cloud.extend.AI` 的 `generateText` 不支持 `tools` / `maxSteps`（2026-11-25 文档实施记录，传入会返回错误对象） | 不能做工具调用型 agent；地图数据必须由代码先取好再放进提示词 |
| 结构化输出 | 不能工具调用时，LangChain 文档只留下「JSON 模式 + 在提示词里描述 schema + 手工校验」一条路，且不给稳定性保证 | 沿用现有的 `extractJson` + 校验函数，并对每一阶段做字段级校验与重试 |
| 并发与超时 | 体验模型并发上限 5；单次调用 180 秒超时；偶发返回空对象 | 分天并行 ≤ 5；每阶段独立重试 1 次 |
| 架构硬约束 | AI 调用走端侧，不经 AI 云函数，不用 `wx-server-sdk` | 工作流编排代码在小程序端 |
| 地图配额 | 账户类型已确认为个人开发者：地点搜索 200 次/日；输入提示、行政区划、各方式矩阵与路线各 6,000 次/日。距离矩阵的并发按每秒计算的对数计，额度 5，只能发单对请求（见姊妹文档 §3.6） | 候选池必须按城市缓存；区县列表缓存 30 天；矩阵不批量 |
| 用户等待 | 现状生成约 1 ~ 4 分钟 | 工作流要以真实阶段驱动加载提示，总耗时不高于现状 |

---

## 4. 业界与 LangChain 对标

### 4.1 LangChain 的构建范式

定义（原文）：「Workflows have predetermined code paths and are designed to operate in a certain order. Agents are dynamic and define their own processes and tool usage.」

`workflows-agents` 页列出 7 节模式，与本项目工作流的对应关系：

| 模式 | 适用场景（文档） | 在本工作流中的对应 |
|---|---|---|
| 增强型 LLM | 给模型加结构化输出、工具、记忆 | 用「区县表 + 候选池」放进上下文，替代工具调用 |
| 提示词链 | 可拆成小的、可验证的步骤 | 骨架 → 分日 → 校验，每步之间有代码校验 |
| 并行化 | 独立子任务并发 | 分日编排并行、分日修复并行 |
| 路由 | 输入需要分到不同流程 | 校验通过 → 输出；违规 → 修复；地图不可用 → 回退现有链路 |
| 编排-worker | 子任务要等上一步才能确定 | 骨架先拆天，每日再由 worker 编排（现有实现已是这个形态） |
| 评估-优化 | 有明确成功标准、需要迭代 | 程序化校验是评估器，修复是优化器 |
| 智能体 | 问题与解法不可预测 | **不采用**：端侧无工具调用，且配额与可预测性要求更高 |

「人在环」的文档给出的典型位置包括：关键动作前审批、审阅或编辑模型输出、评估环节。本工作流的中断点放在草稿页。

### 4.2 四个层次的定位

| 层次 | 文档定位（原文） | 是否适用 |
|---|---|---|
| Managed Deep Agents | 面向复杂长任务的托管部署，带调度、子代理、文件系统、长期记忆 | 不适用，过重 |
| Deep Agents | 同样的框架，自行托管 | 不适用 |
| LangChain | 精简可配置的 agent 框架，组合模型、工具、提示词、中间件 | 小程序端不引入；其「Agent = Model + Harness」的思想对应本文的「提示词 + 代码编排」 |
| LangGraph | 面向有状态长任务的底层编排：持久执行、流式、记忆、人在环 | 近期不用；作为服务端化的目标形态 |

LangChain 文档里与旅行相关的示例是一个**工具调用型**行程智能体（逐个工具调用并流式输出进度），不能照搬到端侧；可以借鉴的是「把真实进度流式展示给用户」这一点。

### 4.3 市面产品对标

| 产品 | 输入 | 真实数据接地 | 对本项目的启示 |
|---|---|---|---|
| 携程行程规划助手 / 问道 | 预算、天数、同伴 | 权威数据校验营业时间、游玩时长、交通耗时 | 权威数据 + 独立校验层 |
| 马蜂窝 AI 路书 / AI 游贵州 | 选择题追问交通偏好 | 6300 万 POI；按景点间距算车程 | 生成前先问清出行方式；用真实车程算可达性 |
| 飞猪问一问 / 飞猪帮帮 | 预算可调 | 真实出团数据 + 人工标注 | 细颗粒度编辑；展示推荐依据 |
| 同程程心 AI | 出行方式、预算、天数、同伴 | 直连实时业务数据 | 先明确兴趣点，再做深算 |
| 小红书 × 圆周旅迹 | 出行方式 | 解析笔记提取点位，地图串联并显示耗时 | 多人共编；路线带预估耗时 |
| Google Gemini | 自述 | 直连地图、航班、酒店数据 | 按街区分组路线；Maps + Search 双接地 |
| Mindtrip | 自述 | 自有 POI 库（千万级） | 结构化行程、可编辑、可共享 |
| Layla | 天数、预算、同伴 | 对接实时库存 | 反例：只有聊天没有编辑器，出现闭店餐厅、过时营业时间 |
| GuideGeek | 天数、预算、同伴 | 1000+ 数据源 + 编辑人工校验 | 人工兜底 |

技术侧的公开方案：Google 的 Maps 接地工具与 ADK 旅行智能体示例（先问 2 ~ 3 个问题，再逐段校验并输出交通方式与分钟数，明令禁止编造地点 ID）；腾讯位置服务有一个「AI 地图生成」小程序插件（需自建转发服务，与本项目端侧直连的架构不一致，不采用）。

学术界的结论与此一致：TravelPlanner 基准上 GPT-4 的完全通过率只有 0.6%；TREK 评测中最强智能体也只有 46.2% 的行程完全可行，**时空可达性是分水岭**；有工作指出模型的自我纠错并不可靠，需要外部校验器。

跨产品的共性做法：

1. 先问后生成：用选择题补全出行方式、预算、天数、同伴。
2. 真实数据接地 + 独立校验层。
3. 用真实路程耗时计算可达性。
4. 把地图当校验器，暴露折返与过满。
5. 结构化、可编辑的行程。
6. 展示推荐依据。
7. 协作与人工兜底。

常见失败模式：幻觉与过期信息；忽略地理可达性（步行 10 分钟实为 30 分钟）；行程过满；多轮细化不进入成品；实时性落差。

### 4.4 结论

- **要工作流，不要智能体。** 任务步骤固定、成功标准明确（地理合理、点位真实），符合 workflow 的适用条件；引入自主决策只会增加不可预测性和配额风险。
- **接地的最小可行形态是「候选池选点」**，不需要模型主动调用工具。
- **校验器必须是确定性的程序**，不能指望模型自查。
- **人在环放在草稿页**，保留现有的追问、手动编辑、地图校准。

---

## 5. 目标工作流：接地式行程规划

### 5.1 总览

```mermaid
flowchart TD
  S0[S0 输入与画像] --> S1[S1 地理接地：区县列表与中心点]
  S1 --> S2[S2 候选池：按区县与分类检索]
  S2 --> S3[S3 骨架与选点：模型从候选中选]
  S3 --> S4[S4 分日编排：模型并行]
  S4 --> S5{S5 可达性校验：程序与距离矩阵}
  S5 -- 通过 --> S7[S7 排序定稿与输出]
  S5 -- 违规且未超轮次 --> S6[S6 修复：程序优先，模型兜底]
  S6 --> S5
  S7 --> H[草稿页：用户审阅]
  H -- 写入行程 --> W[(itineraries 集合)]
  H -- 追问或手动修改或校准 --> S4
  S1 -- 地图不可用 --> L[回退现有链路]
  S2 -- 地图不可用 --> L
```

| 阶段 | 执行者 | 输入 | 输出 | LLM 调用 |
|---|---|---|---|---|
| S0 输入与画像 | 端侧 | 表单 | 需求对象（含出行方式） | 0 |
| S1 地理接地 | 地图 | 目的地城市 | 区县表、中心点、区县间直线距离 | 0 |
| S2 候选池 | 地图 + 缓存 | 区县表、偏好 | 带坐标与区划的真实点位 | 0 |
| S3 骨架与选点 | LLM | 需求 + 区县表 + 候选池 | 每日区域与所选点位 ID | 1 |
| S4 分日编排 | LLM | 每日所选点位 | 时段、顺序、停留时长、贴士 | ≤ 5 并行 |
| S5 可达性校验 | 程序 + 矩阵 | 每日顺序 | 违规清单、每段方式与耗时 | 0 |
| S6 修复 | 程序，必要时 LLM | 违规清单 | 修订后的日计划 | 0 ~ N |
| S7 定稿与输出 | 程序 | 全部 | `GuideData` + 质量摘要 | 0 |

### 5.2 工作流状态

```ts
interface WorkflowState {
  runId: string;
  tripId?: string;
  input: {
    destination: string;
    days: number;
    preferences: string[];
    budget: string;
    travelStyle: TravelStyle;      // 'self_drive' | 'car_free'
    memberTags?: string[];
  };
  weatherBrief?: string;
  geo?: GeoContext;                // S1
  candidates?: PlaceCandidate[];   // S2
  skeleton?: DaySkeleton[];        // S3
  dayPlans?: DayPlan[];            // S4
  validation?: ValidationResult;  // S5
  repairs?: RepairLog[];           // S6
  output?: GuideData;              // S7
  stage: 'input' | 'geo' | 'candidates' | 'skeleton' | 'dayPlans' | 'validate' | 'repair' | 'done';
  fallbackToLegacy?: boolean;
}

interface GeoContext {
  cityAdcode: string;
  center: { lat: number; lng: number };
  districts: { adcode: string; name: string; lat: number; lng: number; distanceFromCenterKm: number; remote: boolean }[];
}

interface DaySkeleton {
  dayIndex: number;
  theme: string;
  area: { adcode: string; name: string };
  poiIds: string[];
  indoorBackupPoiIds: string[];
}

interface ValidationResult {
  ok: boolean;
  days: DayValidation[];           // 每日：各路段方式与耗时、命中规则、是否估算
}

interface RepairLog {
  dayIndex: number;
  round: number;
  action: 'reorder' | 'swap' | 'drop' | 'llm';
  detail: string;
}
```

每个阶段是纯函数 `(state) => Promise<Partial<WorkflowState>>`，由一个很小的编排器 `runItineraryWorkflow(input, { onStage })` 串起来。`onStage` 把真实阶段回调给页面，驱动 `LoadingMask` 的进度文案，替代现在的四条固定文案。

### 5.3 各阶段详述

**S0 输入与画像**

- 在现有表单上增加出行方式（自驾 / 非自驾），缺省非自驾。
- 沿用成员兴趣标签与出发日天气的预取。

**S1 地理接地（地图，零 LLM）**

- 用 `district/v1/search` 按城市名取 adcode 与中心点，再用 `district/v1/getchildren` 取下级区县及中心点。两个请求，按城市缓存 30 天。
- 本地计算：每个区县到市中心的直线距离；区县两两之间的直线距离表（零配额）。
- 距市中心直线 ≤ 30 公里的区县标记为核心区，其余标记为 `remote`（离市中心较远，非自驾行程建议单独安排一天）。30 公里是默认值，可调。以重庆为例，37 个区县里渝中、江北、沙坪坝、南岸等是核心区，永川、北碚等会被标记为 `remote`。
- 失败降级：接口不可用时 `geo` 置空，S3 退回现有的自由文本骨架。

实测依据：姊妹文档 T9，`getchildren?id=500000` 返回重庆 37 个区县及中心点，渝中区中心为 `29.552631,106.568914`。

**S2 候选池（地图 + 缓存）**

- 类别由偏好推出：景点（旅游景点、文化场馆）必有；偏好含「美食优先」或需要餐食锚点时加美食；住宿可选。
- 检索方式（已实测确定）：**候选发现默认走输入提示** `/place/v1/suggestion`——`region=区县名&region_fix=1&filter=category=分类（名称或编码等效）`，核心区内每个区县、每个类别一次请求，请求数 = 核心区数 × 类别数，上限 12 次；结果按「区县 + 类别」缓存 7 天。输入提示额度 6,000 次/日，是地点搜索（200 次/日）的 30 倍，候选发现不再占用稀缺额度。实测依据：P9（区级 region 有效）、P10 / P11（filter 名称与编码结果一致，`region=渝中区&filter=category=230000` 返回全部渝中区博物馆）。
- 兜底：输入提示结果不足（某区县 + 类别少于 5 个）或需要 `_distance` 排序时，改用地点搜索 `region(adcode,2)` + 分类过滤（P7 实测区县级限定有效）。
- 备源：腾讯被熔断时，改用高德关键字 / 类型搜索按 `types` + 城市整城检索（2 ~ 4 次），再按返回的 `adcode` 在本地归入区县。现行 `/v3/place/text` 已实测可用（P13）；高德侧迁移到 Web 服务 Key 后改走 `/v5/place/text`（`region` + `city_limit` + `types`，细化设计 §4.5）。高德返回的评分与营业时间可一并保留（2.0 接口为 `business.rating`、`opentime_week`，需 `show_fields=business`）。高德搜索月配额只有 5,000 次，这条备源受「搜索日预算」约束（细化设计 §4.5.5）。
- 去重、过滤无坐标项，上限 150 个。每个候选带 `poiId`、名称、地址、坐标、分类、adcode、区县名。
- 失败降级：候选池小于 30 个景点时视为不可用，走回退链路。

**S3 骨架与选点（LLM，1 次）**

- 输入：需求 + 天气 + 区县表（名称、是否远郊、到市中心距离）+ 候选池精简列表（ID、名称、分类、区县）。
- 硬约束写进提示词：只能输出候选池里的 `poiId`；同一天的点位必须属于同一区县或相邻区县（中心点直线距离 ≤ 15 公里，自驾 ≤ 40 公里）；非自驾不使用远郊区县，除非整天都在该区县；每天 4 ~ 6 个点。
- 输出 `DaySkeleton[]`、`budgetSummary`、`tips`。
- 程序校验：`poiId` 必须在候选池内，不在的丢弃；每日至少 3 个点，不足则从同区县同类候选中按距离补齐；校验失败重试 1 次，仍失败走回退链路。

**S4 分日编排（LLM，N 次并行 ≤ 5）**

- 输入：当日骨架、所选点位的完整字段、出行方式、天气。
- 输出：`morning / afternoon / evening` 三个时段的点位顺序、`estMinutes`、`costEstimate`、`note`、`weatherNote`。
- 点位只能引用当日 `poiIds`。餐食点位优先从美食候选中选；候选中没有时允许新增，但标记 `grounded=false`，事后用输入提示补坐标。

**S5 可达性校验（程序 + 距离矩阵）**

规则（阈值集中为常量，以下为默认值）：

| 规则 | 非自驾 | 自驾 | 数据来源 |
|---|---|---|---|
| R1 相邻路段时长上限 | 60 分钟 | 90 分钟 | 按出行方式的路段判定（姊妹文档 §5.1）；非自驾无公交方案的路段按驾车估算（姊妹文档 §5.7 降级矩阵），notes 提示需打车/包车 |
| R2 同日区县 | 同一区县或相邻区县（中心点直线 ≤ 15 公里） | ≤ 40 公里 | S1 区县表 |
| R3 日移动时间合计 | ≤ 100 分钟 | ≤ 180 分钟 | 各路段耗时相加 |
| R4 日内包围盒对角线 | ≤ 20 公里 | ≤ 60 公里 | 本地直线，零配额 |
| R5 顺序合理性 | 模型给出的顺序总移动时长 ≤ 1.3 × 最近邻顺序总移动时长 | 同左 | 矩阵或直线 |

省配额：先用零配额的直线距离做 R2 与 R4 预检；若当日所有相邻点直线都在 800 米内且预检通过，直接视为步行，不查矩阵。否则查矩阵，结果缓存 72 小时，地图页随后打开时直接命中。矩阵请求全部是「1 起点 → 1 终点」的单对请求，限速 4 次/秒。

矩阵返回「附近无路」或接口被熔断时，该段按直线估算并标记 `estimated`，规则照常判定，但结果注明为估算。

**S6 修复（程序优先，LLM 兜底）**

程序化修复（零 LLM）：

1. 重排解决 R5 与大部分 R3：先用直线距离做最近邻 + 2-opt 得到候选顺序（零配额）；校验不过时再补齐当日点位两两之间的矩阵耗时（6 个点最多 15 对，全部是单对请求），用真实耗时重排。
2. 仍有路段违反 R1：优先从同区县、同分类的候选中替换该点位；没有可替换的就剔除，并用 `indoorBackupPoiIds` 或同区候选补位；记入 `RepairLog`。
3. 重排后 R3 仍超限：剔除离当日中心最远的点。

模型修复（只在程序化修复后仍有违规时触发）：

- 每个违规日一次调用，并行 ≤ 5。输入为当日计划、结构化违规清单、同区县可用候选；输出修订后的当日计划。
- 修订后重新进入 S5。总轮次上限 2（程序化修复与模型修复合计）。

**S7 定稿与输出**

- 顺序：通过 R5 则保留模型给出的顺序；否则采用计算出的顺序，时段内点位数量保持不变。
- 输出 `GuideData`，附带每日 `area` 与 `travelSummary`（总移动分钟数、各路段方式），以及 `quality`（修复前后的违规数、自动调整说明）。
- 草稿页展示「每日区域 · 预计移动 N 分钟 · 以步行为主」，对被自动替换或剔除的点位给出提示。

### 5.4 提示词草案

**骨架与选点**

```text
你是「轻行搭子」的旅行规划引擎。只能从给定的候选点位中选择，不得编造点位。
【需求】目的地、天数、偏好、预算、出行方式、同行搭子兴趣、未来天气
【区县表】每个区县：名称、是否远郊、到市中心直线距离
【候选点位】每行：poiId | 名称 | 分类 | 区县
【规则】
1. 每天安排在一个区县内，或中心点相距不超过 15 公里（自驾 40 公里）的相邻区县
2. 非自驾不要安排远郊区县，除非整天都在该区县
3. 每天选 4 到 6 个点位，覆盖多数人的兴趣，景点与餐食交错
4. 各天的区域尽量不重复
【输出】单个合法 JSON：
{"dayThemes":[{"dayIndex":1,"theme":"主题","areaAdcode":"500103","poiIds":["..."],"indoorBackupPoiIds":["..."]}],"budgetSummary":"...","tips":["..."]}
```

**分日编排**

```text
今天是第 N 天，主题「…」，区域「渝中区」，出行方式「非自驾」，天气「…」。
当日候选点位（只能使用这些 poiId）：…
请编排 morning / afternoon / evening 三个时段，每时段 1 到 2 个点位，给出顺序、停留分钟数、费用估算、12 字内贴士。
点位之间的先后要考虑距离，避免折返。雨天增加室内备选并在 weatherNote 说明。
【输出】{"dayIndex":N,"weatherNote":"…","slots":[{"timeSlot":"morning","items":[{"poiId":"…","estMinutes":90,"costEstimate":"约50元","note":"…"}]}]}
```

**修复**

```text
以下是第 N 天的行程，经地图数据校验后发现这些问题：
[{"rule":"R1","segment":"点位A→点位B","minutes":95,"limit":60}]
当日可用的同区县候选点位：…
请在保持当天主题的前提下调整：可以更换点位、调整顺序或减少点位。
【输出】与分日编排相同 schema 的 JSON。
```

### 5.5 人在环的位置

草稿页是工作流的中断点，对应 LangChain「人在环」的四种决策：

| 用户动作 | 对应 | 系统行为 |
|---|---|---|
| 写入行程 | approve | 落库 |
| 手动编辑、地图校准 | edit | 修改后对受影响的天重新做一次 S5 校验，仍违规只提示不强制 |
| 追问再生成 | reject 并附指令 | `aiGuideRefine` 的结果同样经过 S5 / S6 |

### 5.6 耗时与配额估算

以下为估算，需在 M1 实施后实测校准。

| 项 | 现状 | 目标工作流 | 说明 |
|---|---|---|---|
| LLM 调用次数 | 1 + N（失败时 +1） | 1 + N，修复时最多再 +2N | 大多数情况与现状相同 |
| LLM 总耗时 | 约 30 ~ 60 秒 | 约 40 ~ 80 秒 | 候选池放进提示词会增加输入 token |
| 地图请求（首次生成某城市） | 地点搜索 18 ~ 21 次 | 区划 2 次 + 地点搜索 ≤ 12 次 + 矩阵与路线若干 | 矩阵与路线结果地图页可复用 |
| 地图请求（再次生成同城市） | 地点搜索 18 ~ 21 次 | 仅矩阵与路线（多数命中缓存） | 候选池与区县表命中缓存 |
| 点位有坐标的比例 | 约 94% ~ 100% | 候选池点位 100% | 不再依赖事后搜索 |

### 5.7 降级路径

| 情况 | 行为 |
|---|---|
| S1 或 S2 失败，或候选池过小 | 回退现有链路：自由文本骨架 → 分天 → 事后坐标校验 |
| S3 两次校验失败 | 同上 |
| 矩阵不可用 | 全部按直线估算，规则照常判定，结果注明估算 |
| 修复 2 轮后仍违规 | 照常输出，并在草稿页标出违规日与原因，交给用户处理 |
| 追问再生成失败 | 保留当前草稿（现状） |

### 5.8 与 LangGraph 概念的对应（为将来服务端化预留）

| LangGraph | 本设计 |
|---|---|
| StateGraph 节点 | S0 ~ S7 各一个函数 |
| 条件边 | S5 的通过 / 违规 / 回退路由 |
| `Send` 动态并行 | S4 与 S6 按天并行 |
| 状态与 reducer | `WorkflowState`，各阶段只写自己的字段 |
| 持久执行与检查点 | 近期不需要（单次会话内完成，失败整体重跑） |
| `interrupt` / `Command(resume)` | 草稿页；追问即「带指令恢复」 |

迁到服务端的前提与代价：需要能运行 LangGraph 的环境（云托管或自有服务器）、地图 Key 下沉到服务端并重新评估签名与白名单、突破「AI 调用走端侧」的现有约束。收益是真正的工具调用、更长任务的持久执行、更复杂的约束求解。建议的触发条件：出现 7 天以上长行程的稳定需求，或需要实时票价与营业时间约束。

---

## 6. 数据模型变更（供后续立 spec）

```ts
// types/index.ts
export type TravelStyle = 'self_drive' | 'car_free';

interface Trip { /* 现有字段 */ travelStyle?: TravelStyle }

interface GuideItem {
  /* 现有字段 */
  poiId?: string;        // 来自候选池时必填
  category?: string;
  adcode?: string;
  grounded?: boolean;    // true = 来自真实候选池
}

interface GuideDay {
  /* 现有字段 */
  area?: { adcode: string; name: string };
  travelSummary?: { totalMinutes: number; modes: SegmentMode[]; estimated: boolean };
}

interface GuideData {
  /* 现有字段 */
  travelStyle?: TravelStyle;
  quality?: { violationsBefore: number; violationsAfter: number; notes: string[] };
}
```

- `guide_history` 直接保存 `GuideData`，新增字段都是可选，无需改集合结构。
- `itineraries`：`ItineraryItem` 增加可选的 `poiId`、`category`，`writeItineraries`（trips/index.js L300-L325）透传。
- `createTrip`（trips/index.js L89-L117）写入 `travelStyle`。

---

## 7. 对地图适配层的依赖

| 依赖 | 提供方 | 用于 |
|---|---|---|
| `districtChildren`、城市 adcode 查询 | 姊妹文档 §5.2 | S1 |
| `searchPlaces`（区域 + 分类 + 分页）与高德 `/v3/place/text` | 姊妹文档 §5.2、§4.2 | S2 |
| `suggest`（输入提示） | 姊妹文档 §5.6 | S4 新增餐食点位的补坐标 |
| 按出行方式的路段判定与矩阵 | 姊妹文档 §5.1 | S5、S6 |
| 接口级熔断 | 姊妹文档 §5.3 | 各阶段的降级判断 |

---

## 8. 分期路线与验收指标

| 期 | 内容 | LLM 调用 | 说明 |
|---|---|---|---|
| **M1 轻量版** | 出行方式入参；S1 区县表注入骨架提示词；生成后 S5 校验 + 程序化重排；草稿页显示每日区域与移动摘要并标出违规日；名称找坐标改走输入提示 | 不变 | 风险最低，先拿到地理约束的主要收益 |
| **M2 接地候选池** | S2 + S3 选点式生成；点位来自真实候选，带 `poiId` 与坐标 | +0 | 坐标不再依赖事后搜索 |
| **M3 修复闭环** | S6 模型修复；追问再生成走校验；草稿页校准多候选；真实阶段进度 | 0 ~ +2N | 依赖姊妹文档 P2 |

验收指标：

| 指标 | 定义 | 目标 |
|---|---|---|
| 同日相邻路段时长 P95 | 按出行方式矩阵计算 | 不超过 R1 阈值 |
| 同日跨远郊区县比例 | 任一点位在远郊且与当日其他点位不同区县 | 0 |
| 点位有坐标比例 | 生成后带坐标的点位占比 | M2 起 100% |
| 校准替换率 | 生成后被用户改名或地图校准的点位占比 | 逐期下降 |
| 生成成功率与耗时 | 端到端 | 成功率不低于现状，耗时中位数不超过现状的 1.3 倍 |
| 单次生成的地图请求数 | 按接口分列 | 地点搜索 ≤ 12 次（首次），0 次（缓存命中） |

---

## 9. 风险与开放问题

| 风险 | 应对 |
|---|---|
| 小城市候选池覆盖不足 | 候选池过小时回退现有链路；M3 评估是否引入第二数据源补充 |
| 模型不遵守「只输出候选 ID」 | 程序丢弃未知 ID、重试 1 次、仍失败回退；统计违规率用于调提示词 |
| 输入 token 增加、耗时上升 | 候选池上限 150；区县表只展开核心区；实测后调整 |
| 地点搜索额度（200 次/日） | 按城市缓存 7 天；上限 12 次；备源整城检索；评估企业认证；高德备源另受搜索日预算约束（细化设计 §4.5.5） |
| 营业时间与票价缺失 | 现阶段不做硬约束；高德 `open_time` 字段已实测存在，M3 评估接入 |
| 评分与热度缺失 | 腾讯搜索结果没有评分字段；候选排序目前只能按距离，M3 评估融合高德 `rating` |
| 自动调整让用户意外 | 草稿页明确列出被替换、剔除的点位及原因 |

开放问题：

1. 住宿位置目前不在行程数据里。如果有，「每日从住处出发」的可达性校验会更准，是否在创建行程时增加。
2. 相邻区县的 15 公里阈值、各时长阈值是否需要按城市规模区分。
3. ~~输入提示能否承担候选发现~~ **已实测可行**（P9~P11）：`region` 支持区县级、`filter` 分类名称与编码等效，候选池已改为默认走输入提示（见 §5.3 S2），地点搜索仅作兜底。
4. 追问再生成是否每次都做完整校验，还是只校验被修改的天（本文按后者）。

---

## 附录：重庆样例走查

以「重庆 4 天、非自驾」为例，说明「第 3 天永川到北碚」会被怎样处理。

1. **S1**：取到 37 个区县及中心点。永川与北碚距渝中都超过 30 公里，被标为远郊；两者中心点直线距离约 70 公里（估算，未实测），上一轮实测该路段约 100 公里。
2. **S3**：提示词明确「非自驾不安排远郊区县，除非整天都在该区县」，且规则 1 禁止把两个不相邻的区县排进同一天。模型若仍这样做，输出的 `poiIds` 中属于远郊的点位会被标记。
3. **S5**：按非自驾规则，该路段先查步行矩阵，远超 25 分钟；再查骑行矩阵，仍超限；最后查公交。无论哪种方式都远超 R1 的 60 分钟上限，判定违规。
4. **S6**：先尝试把远郊点位替换为同日区县的同类候选；没有可替换的就剔除并记录。第 3 天恢复为单区县行程，草稿页提示「已自动调整 1 个点位：原点位距离过远」。

如果用户确实想去永川，正确的方式是在追问里说明，工作流会把永川整天留在该区县，并在 `weatherNote` 里提示当日往返市区的时间。

---

## 参考来源

核实程度：LangChain 文档经 MCP 检索与页面抓取核实；业界来源中部分只依据检索摘要，引用前建议点开确认。

**LangChain**

- Workflows and agents：https://docs.langchain.com/oss/python/langgraph/workflows-agents
- Build 概览：https://docs.langchain.com/build-overview
- LangChain 概览（Agent = Model + Harness）：https://docs.langchain.com/oss/python/langchain/overview
- Structured output：https://docs.langchain.com/oss/python/langchain/structured-output
- 前端结构化输出（用例含行程规划）：https://docs.langchain.com/oss/python/langchain/frontend/structured-output
- Interrupts：https://docs.langchain.com/oss/python/langgraph/interrupts
- Human-in-the-loop 概念：https://docs.langchain.com/oss/python/concepts/human-in-the-loop
- Durable execution：https://docs.langchain.com/oss/python/langgraph/durable-execution
- 旅行智能体示例（工具调用型）：https://docs.langchain.com/oss/javascript/langgraph/streaming

**业界**

- 携程行程规划助手：https://www.ctrip.com/tripplanner
- 36 氪《AI 秒出的出境游攻略，你敢「抄作业」吗？》：https://36kr.com/p/3968843731277700
- 中国旅游报《AI 规划行程持续进阶》：http://www.ce.cn/xwzx/gnsz/gdxw/202606/t20260601_3002597.shtml
- 环球旅讯《马蜂窝 AI 旅行助手官宣上线》：https://www.traveldaily.cn/article/186826
- 贵州省文旅厅《DeepSeek 大模型加持「AI 游贵州」》：https://whhly.guizhou.gov.cn/xwzx/wldt/202502/t20250217_86903250.html
- 21 世纪经济报道《五一旅游 AI 助手实测》：http://m.toutiao.com/group/7498286079963939365/
- 钛媒体《小红书全资拿下圆周旅迹》：http://news.qq.com/rain/a/20261030A09GZ600
- Google Blog《How Gemini plans such detailed vacation itineraries for you》：https://blog.google/products-and-platforms/products/gemini/how-gemini-plans-trips/
- Google Maps Platform《使用 Maps Grounding Lite MCP 为 AI 智能体提供真实世界的地理空间背景信息》：https://developers.google.cn/maps/architecture/grounding-with-maps-mcp
- Lindy《10 Best AI Trip Planner Apps for 2026》：https://www.lindy.ai/blog/trip-planner-app
- 腾讯位置服务「AI 地图生成」插件：https://lbs.qq.com/miniProgram/plugin/pluginGuide/ai-map

**学术**

- TravelPlanner：https://arxiv.org/pdf/2402.01622
- TREK：https://arxiv.org/html/2607.26977
- Revisiting the Travel Planning Capabilities of LLMs：https://arxiv.org/html/2605.03308
- ChatPlanner：https://arxiv.org/html/2606.15315v2
