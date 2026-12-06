# 地图服务 × AI 联合规划：开发顺序说明

> 日期：2026-11-28 · 状态：**规划稿 · 待评审（未实施，未改任何代码）**
> 定位：本文只回答四件事——按什么顺序做、每一步做什么、做完怎么算通过、依据在哪里。设计与实测内容不在这里重复，一律引用下面的文档。
> 关联文档：
> - [2026-11-27-map-service-refinement-design.md](./2026-11-27-map-service-refinement-design.md)（细化设计：地图侧怎么改，含 §4.5 高德迁移）
> - [2026-11-28-map-api-call-reference.md](./2026-11-28-map-api-call-reference.md)（接口调用规范与实测记录；其 §4 是待改清单，§6 是本文的速览版）
> - [2026-11-27-ai-map-joint-planning-design.md](./2026-11-27-ai-map-joint-planning-design.md)（AI 联合规划：工作流与提示词）
> - [AGENTS.md](../../../AGENTS.md)（项目规则：开发遵循 1、2）
>
> 证据口径：现状与行号来自源码；接口行为来自实测文档的 T、P 两组记录；高德 2.0 接口只有文档口径，尚未用 Web 服务 Key 实测。

---

## 0. 一页速览

| 阶段 | 内容 | 优先级 | 前置 |
|---|---|---|---|
| S1 | 修正距离矩阵解析，只发单对请求 | P0 | 无 |
| S2 | 熔断细化到「接口 × 方式」 | P0 | S1 |
| S3 | 名称找坐标改走输入提示，多候选消歧 | P0 | 无，可与 S2 并行 |
| S4 | 高德迁移到 Web 服务 Key 与 2.0 接口 | P0.5 | S2；Web 服务 Key 已创建 |
| S5 | 出行方式入参、区县接地、生成后校验与重排 | P1 | S1、S3 |
| S6 | 路段按实际路线时长判定、5 种方式路线、地图页展示 | P1 | S1、S4、S5 |
| S7 | 搜索适配层扩展、校准搜索框多候选 | P2 | S4、S6 |
| S8 | 候选池选点式生成 | P3 | S5、S7 |
| S9 | 修复闭环、周边与视野内搜索、顺路优化 | P3 | S7、S8 |

- **关键路径**：S1 → S2 → S4 → S6 → S7 → S8 → S9。另一条支线 S3 → S5 → S6，其中 S5 必须早于 S6。
- **建议的交付批次**：P0 期（S1 + S2 + S3）→ 备源期（S4）→ 出行方式期（S5 + S6）→ 搜索与校准期（S7）→ AI 接地期（S8 + S9）。
- **唯一的外部前置**：S4 需要 Web 服务 Key。
- **三条不能破的规则**：换 Key 与代码迁移同一批发布；新增方式的高德备源必须先于地图页的新方式上线；S7 之前不改 AI 提示词。

---

## 1. 文档分工与阅读顺序

| 文档 | 回答的问题 | 什么时候读 |
|---|---|---|
| 本文 | 顺序、任务、验收、依据 | 每个阶段开始前 |
| 细化设计 | 地图侧怎么改：出行方式、适配层接口、熔断、搜索、校准、高德迁移 | S1、S2、S4、S6、S7、S9 |
| 接口调用规范与实测记录 | 接口怎么调、返回什么、能不能用、哪些还没测 | 每个涉及接口的阶段；写解析代码之前必读 |
| AI 联合规划 | AI 如何用真实地图数据做地理合理的规划，工作流长什么样 | S5、S8、S9 |

三份设计文档里，实测文档是规范与验收依据，本身不是开发对象。

---

## 2. 排序原则

1. **先修数据正确性**。距离矩阵的解析现在读的是一个不存在的字段，结果恒为空，路段判定、可达性校验、顺路优化都会建立在假数据上。所以 S1 排第一。
2. **先治配额**。腾讯地点搜索个人开发者只有 200 次/日，输入提示有 6,000 次/日。熔断粒度和「名称找坐标改走输入提示」改动小、收益大，放在 P0。
3. **备源先于新能力**。新增的骑行、电动车、公交路线，以及区域、周边、矩形搜索，高德侧的备源都来自迁移后的 2.0 接口。所以 S4 必须早于 S6 和 S7。
4. **出行方式只做一遍**。它既是地图页路段判定的输入，也是 AI 生成的入参，数据模型、表单、云函数放在 S5 一次改完。
5. **AI 侧踩在地图侧已交付的接口上**。S5 的区县接地需要区划接口，S8 的候选池需要参数化的输入提示。候选池没就位之前改提示词没有意义。
6. **高德熔断只做一遍**。S2 先落 key 结构，S4 只替换判定来源。
7. **每个阶段可独立发布、可回滚**。地图侧的改动都有「维持现状」的回退路径；AI 侧的改动都有「回退现有链路」的降级路径。

---

## 3. 依赖关系

```mermaid
flowchart LR
  S1[S1 矩阵解析] --> S2[S2 熔断细化]
  S2 --> S4[S4 高德迁移]
  KEY[/Web 服务 Key/] --> S4
  S3[S3 输入提示] --> S5[S5 出行方式与校验]
  S1 --> S5
  S4 --> S6[S6 路段判定与地图页]
  S5 --> S6
  S1 --> S6
  S4 --> S7[S7 搜索适配与校准]
  S6 --> S7
  S5 --> S8[S8 候选池]
  S7 --> S8
  S7 --> S9[S9 修复闭环等]
  S8 --> S9
```

| 依赖 | 原因 |
|---|---|
| S2 → S4 | S4 把高德熔断的判定来源换成 `infocode`，需要 S2 已经把 `quota:v2:amap:{服务组}:{日期}` 的结构落好 |
| S1 → S5、S6 | 路段耗时与可达性校验都读矩阵结果 |
| S3 → S5 | 生成后的点位坐标靠输入提示补全，校验与重排需要坐标 |
| S4 → S6 | 骑行、电动车、公交三种路线的高德备源在 S4 才有 |
| S4 → S7 | 区域、周边、矩形搜索的高德端点在 S4 才有 |
| S5 → S6 | 地图页的出行方式切换读取 `Trip.travelStyle`，S5 落库 |
| S5 → S8 | 候选池复用 S5 的工作流状态机与回退链路 |
| S7 → S8 | 候选发现需要参数化的输入提示（区级 `region` + 分类 `filter`） |
| S7、S8 → S9 | 修复的出口是草稿页与校准界面，修复的对象是候选池生成的行程 |

**两处需要特别说明的衔接**：

- **S5 的可达性校验先用近似版**。规则 R2（同日区县范围）、R4（日内包围盒）用直线距离，零配额；R1（相邻路段时长上限）、R3（日移动时间合计）只用步行与驾车两种矩阵。原因是骑行矩阵、公交路线和完整的路段判定（`decideSegmentModes`）要到 S6 才就位。S6 完成后，把校验切换到完整结果。
- **S5 会提前实现区划接口**。区县接地等不到 S7，所以 `districtSearch`、`districtChildren` 在 S5 实现，S7 只做整理与双源对等路由。

---

## 4. 阶段详述

每个阶段按「目标、前置、任务、依据、验收、风险与回滚」六项说明。任务里的行号是当前代码的位置，只用于定位，改动后会偏移。

### S1 修正距离矩阵解析

- **目标**：让距离矩阵返回真实耗时。
- **前置**：无。
- **任务**：
  1. [qqmap.ts](../../../src/utils/qqmap.ts) `distanceMatrix`（L59-L80）：请求地址统一为 `/distance/v1/matrix`；解析改为 `result.rows[0].elements[i]`（现在读的是 `result.elements`，L67-L73）；`duration` 由秒转分钟；`element.status === 4`（附近无路）按无数据处理，不再抛「缺项」。
  2. 只发单对请求：调用方（[map/index.tsx](../../../src/subpackages/review/pages/map/index.tsx) L532）现在就是单终点，在 `qqmap.ts` 里把 `toList` 固定为 1 个终点，并改掉「单请求支持 ≤ 10 终点」的注释。原因是腾讯的并发量按「每秒计算的对数」计，个人开发者只有 5。
  3. [routematrix.ts](../../../src/utils/routematrix.ts) 里腾讯失败后逐对切高德的逻辑保持不动，S4 再迁移。
- **依据**：实测文档 §0（计量）、§2.1（返回结构）；细化设计 §3.1、§5.2；记录 T3、T13、P1、P2、P3。
- **验收**：
  - [ ] 步行与驾车矩阵返回真实耗时，与同点对的路线耗时同量级（步行矩阵 994 秒，步行路线 18 分钟）。
  - [ ] 地图页「另一种出行方式的耗时」不再是直线估算值。
  - [ ] 控制台「调用统计」里每个请求计 1 次计算次数，没有触发并发限制。
- **风险与回滚**：改动集中在一个函数，回滚即恢复旧解析。`element.status=4` 的实际样本没有遇到过，按文档口径处理。

### S2 熔断细化到接口 × 方式

- **目标**：腾讯某一个「接口 × 方式」额度耗尽时，不再把整个腾讯源切到高德。
- **前置**：S1（同一批文件，先落解析修正）。
- **任务**：
  1. [geoCache.ts](../../../src/utils/geoCache.ts)（L78-L92）：新增 `QuotaState { source, api, mode, status, reason, at, kind }`；存储 key 改为 `quota:v2:{source}:{api}[:{mode}]:{yyyyMMdd}`，未授权用 `unauthorized`、配置异常用 `permanent`（不带日期）；`isQuotaBlocked(source, api, mode?)` 与 `markQuotaBlocked` 同步改签名；读到旧的 `quota:{source}:{date}` 时，迁移为「地点搜索 + 全部矩阵与路线方式」当日熔断后删除。
  2. [qqmap.ts](../../../src/utils/qqmap.ts)：请求失败时抛出的错误带上 `status`、`api`、`mode`。
  3. 腾讯判定表：121 → 当日熔断；113 → 未授权，跨日持续；120 与 5xx → 退避重试，不熔断；数据类状态码 → 不熔断；同一接口连续 3 次超时 → 5 分钟内不再请求。
  4. 高德侧先落 key 结构 `quota:v2:amap:{服务组}:{日期}`，判定沿用现有的字符串匹配，S4 再切到 `infocode`。
  5. 改调用点：[poisearch.ts](../../../src/utils/poisearch.ts) L50-L78、[routematrix.ts](../../../src/utils/routematrix.ts) L55-L79 与 L114-L133，共 12 处判断与标记。
- **依据**：细化设计 §3.6（状态码表）、§5.3；控制台账户额度截图（驾车、骑行、步行、直线四个矩阵各自分配额度）；记录 T1、T2、T3、T13。
- **验收**：
  - [ ] 步行矩阵被熔断时，驾车矩阵仍然发出请求并成功。
  - [ ] 113 写入的是不带日期的 key，次日仍然生效。
  - [ ] 旧版熔断 key 被自动迁移，日志写明具体接口与方式。
  - [ ] 120 与网络失败不会触发熔断。
- **风险与回滚**：复现 121 不要靠真实耗尽额度，用临时注入的方式把某个方式的响应替换成 `status 121`。回滚时把 key 结构退回旧格式，已被迁移的旧 key 需要同时清掉。

### S3 名称找坐标改走输入提示

- **目标**：把最稀缺的地点搜索额度（200 次/日）省下来，并解决同名点位误配。
- **前置**：无，可与 S2 并行（两个阶段都会改 poisearch.ts，合并时注意冲突）。
- **任务**：
  1. qqmap.ts 新增 `suggest(keyword, { region, regionFix, filter, pageSize })`，调 `/ws/place/v1/suggestion`，解析平铺字段（`adcode`、`district` 不在 `ad_info` 里）。
  2. poisearch.ts `poiSearch(keyword, city)` 签名不变，内部改为输入提示优先、地点搜索兜底；缓存 key `geo:{city}:{keyword}` 不变，已有缓存继续有效。
  3. 多候选消歧：取前 5 条；首条与点位名完全一致则采信；多条同名不同区县时，选与当日其它点位最近的一条；无结果保留原值。
  4. `verifyGuideCoords` 增加可选的「当日其它点位坐标」上下文用于消歧，同步 [generate.tsx](../../../src/pages/guide/generate.tsx) L82 与 [view.tsx](../../../src/pages/guide/view.tsx) L420 的调用。
  5. 高德备源保持现状（SDK 的输入提示），S4 再迁移。
- **依据**：实测文档 §2.4（P9、P10、P11、T8）；细化设计 §3.3、§5.6；待改清单 #3、#11。
- **验收**：
  - [ ] 端侧日志里攻略校验的请求端点是输入提示，地点搜索只在兜底时出现。控制台统计有 1 ~ 24 小时延时，次日复核。
  - [ ] 「洪崖洞」不再配到票务代售点。
  - [ ] 腾讯输入提示被熔断时，高德备源仍然可用。
- **风险与回滚**：消歧依赖点位名与候选名的一致性，比较时用 `poiName`，不要用带城市后缀的 `poiQuery`。回滚即恢复「地点搜索取第一条」。

### S4 高德迁移到 Web 服务 Key 与 2.0 接口

- **目标**：高德备源的能力与腾讯主源对等，路线 5 种方式、三类搜索都有去处。
- **前置**：S2；**Web 服务 Key 已创建**（IP 白名单留空、数字签名关闭）。
- **任务**：
  1. **先实测再写码**：按细化设计 §4.5.6 的清单 A1 ~ A14 用 Web 服务 Key 实测，结果回填实测文档 §3.3。实测与文档不一致的地方先改设计。
  2. [amap.ts](../../../src/utils/amap.ts) 整体重写：`amapRequest`（直调，不再经 SDK，不带 `platform=WXJS` 等标识参数）；`AmapApiError`；`amapPlaceSearch` 签名不变、内部改调 `/v5/place/text`；新增 `amapSearchPlaces`；`amapRouteSeg` 与 `routePolyline` 扩到 5 种方式（`/v5/direction/*`，`show_fields=cost,polyline`）；新增 `amapCityMeta`（v3 `/v3/config/district`，取 `citycode`）。坐标小数点后 6 位。
  3. geoCache.ts：`isAmapQuotaError` 改为按 `infocode` 查表；高德熔断按服务组；新增搜索日预算 `amap:search:{yyyyMMdd}`（默认 120 次/日）。
  4. [ratelimit.ts](../../../src/utils/ratelimit.ts)：`amapLimiter` 按 A14 实测的 QPS 调整。
  5. [constants.ts](../../../src/utils/constants.ts)：项目类型到腾讯编码、高德分类码的双映射表。
  6. poisearch.ts、routematrix.ts：failover 按细化设计 §4.5.5 的表选择高德端点；路线接口增加可选的城市上下文，供高德公交使用。
  7. 删除 [src/libs/amap-wx.js](../../../src/libs/amap-wx.js) 与根目录的 `libs/amap-wx.130.js`。
  8. 换 Key 常量，与以上代码同一批次发布。
- **依据**：细化设计 §4.5（六个小节全部）；实测文档 §3.3、§1；记录 T15、P18、P19。
- **验收**：
  - [ ] 关闭腾讯 Key 后，驾车、步行、骑行、电动车、公交路线均能返回。
  - [ ] 关闭腾讯 Key 后，名称找坐标与区域、周边、矩形搜索均能返回。
  - [ ] 高德搜索日预算用尽后走地图点选，不再请求高德。
  - [ ] H5 端维持跳过，不报错。
  - [ ] A1 ~ A14 的结果已回填实测文档。
- **风险与回滚**：2.0 接口目前只有文档口径，所以实测排在写码之前。迁移期若希望零风险，可让 SDK 路径保留到实测通过后再删（细化设计 §8 开放问题 11）。

### S5 出行方式、区县接地、生成后校验

- **目标**：AI 生成的行程在地理上合理，并且知道用户是否自驾。对应联合规划的 M1。
- **前置**：S1、S3。
- **任务**：
  1. 数据模型：[types/index.ts](../../../src/types/index.ts) 增加 `TravelStyle`、`Trip.travelStyle?`；constants.ts 增加 `TRAVEL_STYLE_OPTIONS`、`SEGMENT_MODE_RULES`（规则常量先落，判定逻辑 S6 用）。
  2. 入口：[trip/create.tsx](../../../src/pages/trip/create.tsx) 与 [generate.tsx](../../../src/pages/guide/generate.tsx) 的表单增加出行方式；`aiGuide` 增加入参；云函数 [trips/index.js](../../../cloudfunctions/trips/index.js) `createTrip`（L89-L117）写入 `travelStyle`。
  3. 区划接口（提前实现）：qqmap.ts 新增 `districtSearch`（按 `level ≤ 2` 过滤同名干扰）与 `districtChildren`；poisearch.ts 暴露；缓存 30 天；备源用 S4 的 `amapCityMeta`。
  4. [cloudai.ts](../../../src/services/cloudai.ts)：骨架提示词注入区县表（名称、是否离市中心较远、到市中心的距离）；距市中心 30 公里内为核心区，其余标记为 `remote`；区县之间的直线距离本地计算。
  5. 生成后校验（近似版）：先用直线预检，当日相邻点都在 800 米内则视为步行、不查矩阵；否则按 §3 的说明做 R1 ~ R4。
  6. 程序化重排：最近邻 + 2-opt；通过 R5（顺序合理性）则保留模型给出的顺序，否则采用计算出的顺序。
  7. 输出：`GuideDay` 增加 `area`、`travelSummary`；`GuideData` 增加 `travelStyle`、`quality`。
  8. [view.tsx](../../../src/pages/guide/view.tsx)：草稿页显示每日区域与移动摘要，标出违规日。
  9. 降级：地图不可用或骨架校验两次失败时，回退现有的生成链路。
- **依据**：联合规划 §5.2（`WorkflowState`）、§5.3 的 S0、S1、S3、S5、S7、§5.4（提示词）、§6、§8 M1；细化设计 §5.1；实测文档 §2.5（P12、T9）；待改清单 #7。
- **验收**：
  - [ ] 重庆 4 天样例不再出现同日跨永川与北碚这类组合。
  - [ ] 切换自驾与非自驾后，骨架的分区和校验阈值不同。
  - [ ] 关闭地图 Key 后生成仍然成功（走回退链路）。
  - [ ] LLM 调用次数不变（1 + N），耗时中位数不超过现状的 1.3 倍。
- **风险与回滚**：提示词变长会增加输入 token；模型不遵守分区约束时由程序校验兜底。回滚点：保留现有的 `aiGuide` 路径作为回退链路，不改它的提示词。

### S6 路段判定、5 种方式路线、地图页展示

- **目标**：路段的出行方式按实际路线时长判定，地图页能展示并切换。
- **前置**：S1、S4、S5。
- **任务**：
  1. qqmap.ts：`routePolyline` 扩 `bicycling`、`ebicycling`、`transit`；公交没有整体点串，拼接 `routes[0].steps[].polyline` 并返回换乘摘要；`distanceMatrix` 的 mode 扩 `bicycling`、`straight`。
  2. routematrix.ts：新增 `decideSegmentModes(style, seq)`。非自驾：步行不超过 25 分钟取步行，否则骑行矩阵不超过 25 分钟取骑行类，否则公交。自驾：直线小于 300 米取步行，其余驾车。缺数据时直线估算并标记 `estimated`。
  3. [map/index.tsx](../../../src/subpackages/review/pages/map/index.tsx)：`routePairs`（L436-L468）的方式判定改调 `decideSegmentModes`，去掉 L464 的直线 3 公里阈值；顶部胶囊增加出行方式切换；路段文案与线型按方式区分；公交路段可展开换乘信息；估算值显示为「约 N 分」。
  4. [icons.ts](../../../src/components/Icon/icons.ts) 增补 `walk`、`bike`、`bus`、`car`。
  5. 联合规划的校验切换到 `decideSegmentModes` 的完整结果，补全骑行与公交。
  6. 性能约束不变：地图属性全部 `useMemo`，异步结果约 400 毫秒节流合并，点串抽稀到 280 点以内。
- **依据**：细化设计 §5.1、§5.2、§5.5；AGENTS.md 1.6 地图页专项；实测文档 §2.1、§2.2（T4、T5、P2、P6）；待改清单 #5、#6、#8。
- **验收**：
  - [ ] 直线 2.3 公里、步行路线 6.7 公里的相邻点不再判为步行。
  - [ ] 切换自驾与非自驾后，路段方式与路线随之变化，结果分别缓存。
  - [ ] 公交路段是沿道路的实线；降级段是虚线且顶部有提示。
  - [ ] 估算值在界面上可以辨认。
- **风险与回滚**：骑行门槛是否按城市区分需要在开工前定，重庆这类山地城市可能默认关闭骑行类。回滚点：`decideSegmentModes` 保留直线阈值作为缺省分支。

### S7 搜索适配层扩展与校准搜索框

- **目标**：三类搜索在适配层有统一入口；校准时可以搜索并从多个候选中选择。
- **前置**：S4、S6。
- **任务**：
  1. qqmap.ts 新增 `searchPlaces`（区域、周边、矩形三种 `boundary`，分类过滤，分页；页码参数名是 `page_index`）；poisearch.ts 暴露 `suggest`、`searchPlaces`、`districtChildren`（后者 S5 已实现，此处只做整理），双源按能力对等路由。
  2. map/index.tsx 校准态：顶部提示条（L1136-L1152）换成搜索框，预填点位名；输入防抖 300 毫秒调 `suggest`，下拉最多 8 条；回车调 `searchPlaces`，候选列表显示名称、地址、距离、区县、分类；点选后地图聚焦到 `FOCUS_SCALE`；确认回传 `{ lat, lng, poiId, title }`。
  3. 保留地图空白点选与 POI 点选，作为零请求兜底。
  4. view.tsx `pickOnMap`（L265-L297）接收 `poiId` 与 `title`，回写 `poiQuery`。
- **依据**：细化设计 §5.2、§5.6；实测文档 §2.3（T6、T7、P7、P8）；待改清单 #9、#10。
- **验收**：
  - [ ] 同名点位可以从候选列表里选择正确的一个。
  - [ ] 断开腾讯搜索后，高德的关键字、周边、多边形搜索接管。
  - [ ] 双源都失败时提示「搜索暂不可用，请在地图上点选」，地图点选仍可用。
  - [ ] 校准态下底部区域隐藏，不遮挡选点。
- **风险与回滚**：矩形搜索依赖 `MapContext.getRegion`，在开发者工具里不可用时退回点位包围盒，S9 之前要验证。回滚点：恢复「进入即搜单候选」。

### S8 候选池选点式生成

- **目标**：模型从真实候选点位里选，不再凭记忆写点位名。对应联合规划的 M2。
- **前置**：S5、S7。
- **任务**：
  1. 候选池：输入提示按「核心区每个区县 × 类别」各请求一次，上限 12 次，缓存 7 天；结果不足时用地点搜索 `region(adcode,2)` 兜底；备源用高德 `/v5/place/text`，受搜索日预算约束。
  2. 骨架与选点：提示词只允许输出候选池里的 `poiId`；程序丢弃未知 ID，当日不足 3 个点时从同区县同类候选补齐；重试 1 次，仍失败回退现有链路。
  3. 分日编排：只引用当日 `poiIds`；新增的餐食点位标记 `grounded=false`，事后用输入提示补坐标。
  4. 数据模型：`GuideItem` 增加 `poiId`、`category`、`adcode`、`grounded`；云函数 `writeItineraries`（L300-L325）透传。
  5. 候选池的景点少于 30 个时视为不可用，走回退链路。
- **依据**：联合规划 §5.3 的 S2、S3、S4，§5.4、§5.6、§8 M2；实测文档 §2.4（P9 ~ P11）、§2.3（P7）；待改清单 #12。
- **验收**：
  - [ ] 生成的点位 100% 带坐标与 `poiId`。
  - [ ] 生成后的逐点坐标补全基本不再触发。
  - [ ] 缓存命中时一次生成不消耗地点搜索额度；首次生成一个城市不超过 12 次。
  - [ ] LLM 调用次数仍是 1 + N。
- **风险与回滚**：小城市候选池可能覆盖不足，靠回退链路兜底。回滚点：骨架提示词保留现有版本作为回退。

### S9 修复闭环、周边与视野内搜索、顺路优化

- **目标**：校验发现的问题能自动修复；地图页具备「附近找」「视野内找」和按实际耗时的顺路优化。对应联合规划的 M3 与细化设计的 P3。
- **前置**：S7、S8。
- **任务**：
  1. 程序化修复：重排 → 从同区县同类候选替换 → 剔除并补位，每一步记入 `RepairLog`。
  2. 模型修复：仍有违规时，每个违规日一次调用，并行不超过 5，最多 2 轮；仍违规则照常输出并在草稿页标出。
  3. 追问再生成（`aiGuideRefine`）的结果走校验与修复，只处理被修改的天。
  4. 草稿页：列出被替换、被剔除的点位及原因；加载提示接入真实阶段。
  5. 周边搜索：以当日区域中心、住宿或定位为圆心，半径不超过 1000 米，按距离排序。视野内搜索：以地图视野为界做矩形搜索。
  6. 顺路优化：map/index.tsx `optimizeRoute`（L890-L930）与 view.tsx `sortByRoute`（L343-L377）改用当前出行方式的矩阵时长做最近邻，替代直线距离。
- **依据**：联合规划 §5.3 的 S5、S6，§5.5、§5.7、§8 M3；细化设计 §5.5、§5.6、§5.7；实测文档 §2.3（T6、T7）；待改清单 #13、#14。
- **验收**：
  - [ ] 违规日能被自动修复，修复说明可读。
  - [ ] 修复最多 2 轮，不会无限循环。
  - [ ] 「附近找」的结果按距离升序。
  - [ ] 优化后按矩阵耗时计算的总移动时间下降。
  - [ ] 追问再生成后的违规数不增加。
- **风险与回滚**：模型修复会增加 LLM 调用，最多 +2N；`MapContext.getRegion` 的可用性要先验证。回滚点：修复可以开关，关闭后等同于 S8 的行为。

### 各阶段的接口消耗

| 阶段 | 主要消耗的额度 | 量级 |
|---|---|---|
| S1、S2 | 距离矩阵各方式 | 行前打开一次地图页约 20 ~ 40 对 |
| S3 | 输入提示 | 每次攻略校验 18 ~ 21 次 |
| S4 | 高德基础 LBS、基础搜索 | 仅在腾讯熔断时消耗；搜索受日预算 120 次约束 |
| S5 | 行政区划、距离矩阵 | 区划每个城市 2 次，缓存 30 天；矩阵按路段计 |
| S6 | 距离矩阵、路线规划 | 与 S5 共用 72 小时缓存 |
| S7 | 地点搜索（周边、矩形） | 按用户操作计 |
| S8 | 输入提示 | 每个城市不超过 12 次，缓存 7 天 |
| S9 | 距离矩阵、地点搜索 | 重排与周边搜索 |

---

## 5. 每阶段的通用流程

### 5.1 固定五步

1. **立 spec**。在 `.trae/specs/<change-id>/` 下建 `spec.md`、`tasks.md`、`checklist.md`，格式参照现有的 [optimize-map-service](../../../.trae/specs/optimize-map-service/spec.md)。把本阶段的「验收」逐条搬进 checklist。
2. **实现**。硬约束来自 AGENTS.md：调用方只面向 `poisearch.ts` 与 `routematrix.ts`，页面不直接 import `qqmap.ts`、`amap.ts`；地图属性全部 `useMemo`；颜色与间距只引用设计令牌；不使用 emoji；`catch` 里写 `console.error`。
3. **构建与类型检查**。`npm run build:weapp`、`npm run build:h5` 通过；`npx tsc --noEmit` 改动文件零新增错误。Taro 构建不做类型检查，这一步不能省。
4. **开发者工具实测**。优先用 `wechatide-skill`；不可用时按 `cli.bat open` → `cli.bat auto --auto-port 9420` → `miniprogram-automator` 脚本的顺序，三步在同一条命令里串行执行。断言优先读页面数据（`page.data()` 里地图节点的 `polyline`、`markers`），截图作为辅助。
5. **收尾**。勾选 checklist；更新设计文档的状态行；新做的实测回填到实测文档。

### 5.2 各阶段的 change-id 与触达范围

| 阶段 | 建议 change-id | 触达云函数 |
|---|---|---|
| S1 | `distance-matrix-fix` | 无 |
| S2 | `quota-breaker-per-api` | 无 |
| S3 | `poi-suggestion-lookup` | 无 |
| S4 | `amap-web-v5-migration` | 无 |
| S5 | `travel-style-geo-check` | trips（`createTrip` 写入 `travelStyle`） |
| S6 | `segment-mode-routes` | 无 |
| S7 | `search-adapter-calibration` | 无 |
| S8 | `grounded-candidate-pool` | trips（`writeItineraries` 透传 `poiId` 等） |
| S9 | `repair-loop-nearby` | 无 |

### 5.3 验收清单（每阶段通用）

来自 AGENTS.md 1.10：

- [ ] `npm run build:weapp` 与 `npm run build:h5` 通过；改动文件 `tsc` 无新增错误。
- [ ] 开发者工具实测关键路径并留证。
- [ ] 无 emoji、无元素重叠、安全区适配到位。
- [ ] 降级路径可用且可辨识（断网、配额耗尽、低版本基础库）。
- [ ] 涉及地图：路线为沿道路的实线，降级段为虚线且有提示；适配层之外没有直接地图请求。

地图阶段（S1、S2、S4、S6、S7、S9）再加四条，来自 AGENTS.md 1.6：

- [ ] 相邻点只在同一天内顺次连线；几乎重合的点（小于 20 米）不连线。
- [ ] 气泡默认点击才显示；点位密集时启用点聚合。
- [ ] 不在运行期更新 `includePoints`；聚焦走 `latitude / longitude / scale`。
- [ ] 耗时超过 1 秒的过程有进度提示。

### 5.4 云函数部署注意

- CLI 部署只上传代码，不应用 `config.json` 里的超时时间与触发器，需要时在控制台手动设置。
- 改过依赖，或远端 `node_modules` 被清空时，部署要带 `--r`。
- S5 改 `createTrip`、S8 改 `writeItineraries`，都是小改动，部署后用 `getTrip` 复核字段。

---

## 6. 外部前置与待确认事项

| # | 事项 | 影响阶段 | 说明 |
|---|---|---|---|
| 1 | 创建 Web 服务 Key | S4 | IP 白名单留空，数字签名关闭；QPS 以控制台为准 |
| 2 | 迁移期是否保留旧 Key 作第二备源 | S4 | 细化设计 §8 开放问题 11 |
| 3 | 核对控制台的额度口径 | 全部 | 「账户额度」是分配比例，用量看「调用统计」 |
| 4 | 骑行门槛是否按城市区分 | S6 | 细化设计 §8 开放问题 5 |
| 5 | 是否把住宿位置加入行程数据 | S5 | 联合规划 §9 开放问题 1，影响每日可达性校验 |
| 6 | `MapContext.getRegion` 在开发者工具的可用性 | S7、S9 | 细化设计 §8 开放问题 3 |
| 7 | 追问再生成是否每次全量校验 | S9 | 联合规划 §9 开放问题 4，按只校验被修改的天 |
| 8 | 企业认证计划 | S7 之后 | 地点搜索 200 次/日提升到 2,000，其余接口到 300,000 |

第 1 项是唯一的硬前置。其余各项在对应阶段开工前有结论即可。

---

## 7. 参考说明

### 7.1 按阶段的资料索引

| 阶段 | 设计章节 | 接口与实测 | 主要源码 |
|---|---|---|---|
| S1 | 细化设计 §3.1、§5.2 | 实测文档 §0、§2.1 | qqmap.ts、routematrix.ts |
| S2 | 细化设计 §3.6、§5.3 | 控制台额度截图；T1、T2 | geoCache.ts、poisearch.ts、routematrix.ts |
| S3 | 细化设计 §3.3、§5.6 | 实测文档 §2.4；P9 ~ P11 | qqmap.ts、poisearch.ts、generate.tsx、view.tsx |
| S4 | 细化设计 §4.5 | 实测文档 §3.3；A1 ~ A14 | amap.ts、geoCache.ts、ratelimit.ts、constants.ts |
| S5 | 联合规划 §5.2 ~ §5.4、§6、§8 M1；细化设计 §5.1 | 实测文档 §2.5；P12、T9 | types/index.ts、constants.ts、cloudai.ts、trips 云函数 |
| S6 | 细化设计 §5.1、§5.2、§5.5 | 实测文档 §2.1、§2.2；T4、T5、P6 | qqmap.ts、routematrix.ts、map/index.tsx、icons.ts |
| S7 | 细化设计 §5.2、§5.6 | 实测文档 §2.3；T6、T7、P7 | qqmap.ts、poisearch.ts、map/index.tsx、view.tsx |
| S8 | 联合规划 §5.3 的 S2 ~ S4、§8 M2 | 实测文档 §2.4；P9 ~ P11 | cloudai.ts、types/index.ts、trips 云函数 |
| S9 | 联合规划 §5.3 的 S5、S6、§8 M3；细化设计 §5.5 ~ §5.7 | 实测文档 §2.3；T6、T7 | cloudai.ts、map/index.tsx、view.tsx |

三份文档里的「待改清单 #n」都指实测文档 §4 的表格。

### 7.2 官方文档

**腾讯位置服务 WebService**

| 内容 | 地址 | 用于 |
|---|---|---|
| 距离矩阵 | https://lbs.qq.com/service/webService/webServiceGuide/route/webServiceMatrix | S1、S6 |
| 路径规划 | https://lbs.qq.com/service/webService/webServiceGuide/route/webServiceRoute | S6 |
| 地点搜索 | https://lbs.qq.com/service/webService/webServiceGuide/search/webServiceSearch | S7、S9 |
| 关键词输入提示 | https://lbs.qq.com/service/webService/webServiceGuide/webServiceSuggestion | S3、S8 |
| 行政区划 | https://lbs.qq.com/service/webService/webServiceGuide/webServiceDistrict | S5 |
| POI 分类 | https://lbs.qq.com/service/webService/webServiceGuide/webServiceAppendix | S4、S7 |
| 状态码 | https://lbs.qq.com/service/webService/webServiceGuide/status | S2 |
| 配额说明 | https://lbs.qq.com/quotaImprove | 全部 |

**高德 Web 服务**

| 内容 | 地址 | 用于 |
|---|---|---|
| 路径规划 2.0 | https://lbs.amap.com/api/webservice/guide/api/newroute | S4 |
| 搜索 POI 2.0 | https://lbs.amap.com/api/webservice/guide/api-advanced/newpoisearch | S4 |
| 路径规划（v3，含距离测量） | https://lbs.amap.com/api/webservice/guide/api/direction | S4 对照 |
| 行政区域查询 | https://lbs.amap.com/api/webservice/guide/api/district | S4、S5 |
| 错误码 | https://lbs.amap.com/api/webservice/guide/tools/info | S2、S4 |
| 流量限制 | https://lbs.amap.com/api/webservice/guide/tools/flowlevel | S4 |
| 配额与定价 | https://lbs.amap.com/upgrade | S4 |
| 微信小程序插件 SDK 参考 | https://lbs.amap.com/api/wx/reference/core | S4 对照 |

**其它**

| 内容 | 地址 | 用于 |
|---|---|---|
| 微信小程序 map 组件 | https://developers.weixin.qq.com/miniprogram/dev/component/map.html | S6、S7、S9 |
| LangChain Workflows and agents | https://docs.langchain.com/oss/python/langgraph/workflows-agents | S5 的定性依据 |

### 7.3 源码位置索引

行号是当前代码的位置。

| 文件 | 位置与现状 | 关联阶段 |
|---|---|---|
| [src/utils/qqmap.ts](../../../src/utils/qqmap.ts) | L59-L80 `distanceMatrix`，L67-L73 读 `result.elements`（恒为空）；L94-L114 `placeSearch` 取第一条；L122-L150 `routePolyline` 只有步行与驾车 | S1、S3、S5、S6、S7 |
| [src/utils/amap.ts](../../../src/utils/amap.ts) | L18 Key；L35-L57 `sdkCall`；L66-L104 `amapPlaceSearch`；L117-L134 `amapRouteSeg`；L141-L179 `routePolyline`。经 SDK 调 v3 接口 | S4 |
| [src/libs/amap-wx.js](../../../src/libs/amap-wx.js) | 官方小程序 SDK，S4 完成后删除 | S4 |
| [src/utils/geoCache.ts](../../../src/utils/geoCache.ts) | L78-L92 熔断 key 与判定，源级熔断，字符串匹配 | S2、S4 |
| [src/utils/ratelimit.ts](../../../src/utils/ratelimit.ts) | 腾讯 4 次/秒、高德 2 次/秒 | S4 |
| [src/utils/routematrix.ts](../../../src/utils/routematrix.ts) | L55-L79、L114-L133 failover；腾讯失败后逐对切高德 | S1、S2、S4、S6 |
| [src/utils/poisearch.ts](../../../src/utils/poisearch.ts) | L50-L78 failover；`verifyGuideCoords` 单候选、取第一条 | S2、S3、S7 |
| [src/utils/geo.ts](../../../src/utils/geo.ts) | `nearestNeighborOrder` 等直线距离工具 | S5、S9 |
| [src/utils/constants.ts](../../../src/utils/constants.ts) | L75-L80 `POI_TYPE_OPTIONS`；没有出行方式与分类映射 | S4、S5、S6 |
| [src/types/index.ts](../../../src/types/index.ts) | L118-L146 `Trip`；L222-L239 `ItineraryItem`；L329-L362 攻略类型。没有 `travelStyle`、`poiId` | S5、S8 |
| [src/subpackages/review/pages/map/index.tsx](../../../src/subpackages/review/pages/map/index.tsx) | L436-L468 路段；L464 直线 3 公里阈值；L523-L538 直线估算；L598-L635 路线；L890-L930 顺路优化；L954-L1029 校准 | S6、S7、S9 |
| [src/pages/guide/generate.tsx](../../../src/pages/guide/generate.tsx) | L61-L121 生成；L130-L207 表单，没有出行方式 | S3、S5 |
| [src/pages/guide/view.tsx](../../../src/pages/guide/view.tsx) | L265-L297 点选校准，只回传坐标；L343-L377 顺路排序；L409-L427 写入前补坐标 | S3、S7、S9 |
| [src/services/cloudai.ts](../../../src/services/cloudai.ts) | L102-L132 结构校验；L171-L209 骨架；L211-L245 分日；L281-L313 `aiGuide`；L316-L350 追问。没有地理信息，没有修复 | S5、S8、S9 |
| [cloudfunctions/trips/index.js](../../../cloudfunctions/trips/index.js) | L89-L117 `createTrip`；L300-L325 `writeItineraries`。不透传 `travelStyle`、`poiId` | S5、S8 |
| [src/components/Icon/icons.ts](../../../src/components/Icon/icons.ts) | 缺 `walk`、`bike`、`bus`、`car` | S6 |

### 7.4 实测记录编号索引

| 编号 | 内容 | 记录位置 |
|---|---|---|
| T1 ~ T15 | 2026-11-27 的 17 个请求 | 细化设计附录 A |
| P1 ~ P20 | 2026-11-28 的 20 个请求 | 实测文档 §1 ~ §3 |
| A1 ~ A14 | Web 服务 Key 的待验证项，尚未执行 | 细化设计 §4.5.6 |

最常用的几条结论：

| 结论 | 编号 |
|---|---|
| 矩阵结构是 `rows[].elements[]`，`duration` 单位秒 | T3、T13、P1、P2、P3 |
| 矩阵按方式独立计量；`ebicycling` 未授权 | T1、T2、控制台截图 |
| 公交路线没有整体点串 | T4 |
| 输入提示支持区级 `region` 与分类 `filter` | P9、P10、P11 |
| 区划 `search` 有同名干扰项 | P12 |
| 地点搜索的区县级限定有效 | P7 |
| 高德各端点直调可用；骑行结构是 `rides[]` | P13 ~ P20、T12、T14、T15 |
| v5 电动车的耗时在 `paths[0]` 顶层 | T15 |

### 7.5 项目规则索引

| AGENTS.md 章节 | 对本路线图的要求 |
|---|---|
| 1.2 设计令牌 | 颜色、间距、圆角只引用变量 |
| 1.3 布局与交互铁律 | 元素不重叠；页面栈只有一层时不 `navigateBack` |
| 1.4 图标 | 统一用 `Icon` 组件，禁止 emoji；新图标在 icons.ts 增补 |
| 1.6 地图页专项 | 路线为真实道路路径；调用方只面向适配层；视角控制规则 |
| 1.7 性能预算 | 地图属性 `useMemo`、节流合并、抽稀上限 |
| 1.8 降级与反馈 | 外部服务失败静默降级，但降级态必须可辨识 |
| 1.9 已知陷阱 | `Map` 别名、`scroll-view` 不支持 padding、Hook 漏 import 白屏等 |
| 1.10 验收清单 | 每阶段通用验收，见本文 5.3 |
| 2 工程约定 | 先出 spec 再实现；适配层加自动切换备源；LLM 参数放 `.env` |
| 验证方式 | 开发者工具实测的两条路径，见本文 5.1 第 4 步 |

### 7.6 术语表

| 术语 | 含义 |
|---|---|
| 主源 / 备源 | 腾讯位置服务为主源，高德为备源；主源失败自动切换备源 |
| failover | 主源某个请求失败后切换到备源的过程 |
| 熔断 | 某个额度耗尽后，当天不再向它发请求 |
| 接口 × 方式 | 熔断的最小单元，例如「距离矩阵 · 步行」 |
| 计算次数 / 并发计算量 | 腾讯距离矩阵的计量口径：每对起终点计 1 次；一秒内计算的对数即并发量 |
| 出行方式两派 | 行程级的「自驾 / 非自驾」，由用户选择 |
| 路段方式 | 相邻两个点位之间的出行方式，由系统按实际路线时长判定 |
| 接地 | 让模型基于真实地图数据作答，而不是凭记忆 |
| 候选池 | 事先用地图接口查出的、带坐标与区划的真实点位集合 |
| 可达性校验 | 用距离矩阵检查同一天相邻点位的耗时与范围是否合理 |
| 回退链路 | 地图数据不可用时退回的现有生成流程 |
| 人在环 | 工作流在草稿页停下来，由用户审阅、编辑、确认 |
