# AI 攻略升级设计（坐标闭环 / 顺路排序 / 偏好天气注入 / 追问再生成 / Plan B）

> 日期：2026-11-25 · 状态：**已实现，双端全链路验证通过（2026-11-26）** · 依据：2026-11-25 市场调研（携程 Trip.Planner 生成+地图拖拽 / 马蜂窝 AI 路书追问+Plan B / Wanderlog 付费路线优化=按日聚类+TSP+真实路网 / arXiv ROAM 天气注入 RAG）+ 现状摸底（ai 云函数已有真实 LLM 链路）
>
> 实施记录（2026-11-26）：
> - **LLM 通道落地**：CloudBase AI 官方能力（`cloud.ai()` + 体验模型 `deepseek-v4.1-flash`，免 key，计费走云开发）为第一通道，自配 key（LLM_API_KEY 等 env）为兜底；ai 函数升级 wx-server-sdk 3.0.5-beta.1，config timeout 60s（**CLI 部署不应用 config.json 的 timeout/触发器，需控制台手动改**——踩坑记录）
> - **T1 坐标闭环** ✅ ai.guide 输出 poiQuery/weatherNote（LLM 按 prompt 不编造坐标）→ 前端 qqmap.placeSearch + verifyGuideCoords 混合校验（800m 阈值采信 LLM，否则用搜索坐标）→ writeItineraries 落坐标 → 地图点位可用
> - **T2 顺路排序** ✅ geo.nearestNeighborOrder 最近邻贪心；草稿页「⚡ 按顺路排序」（时段内链式，起点=上时段末点）+ 地图页「⚡ 顺路优化」（按天分组、无坐标项保持原序）+ trips.reorderItinerary（getTripDetail itineraries 按 dayIndex+seq 排序）
> - **T3 注入与追问** ✅ fillMembers 附 interestTags；generate 页注入成员标签+出发日天气（UI 提示注入状态）；ai.guideRefine（保留未涉及部分）；view 页追问 chips（🎲换一批/💰更省钱/🍜加点美食/🦥节奏更松）
> - **T4 Plan B** ✅ reminder_scan D-1 雨检（weather→ai.planB→planb 集合+plan_b 提醒，幂等）；detail 页 PlanBDrawer（勾选≤3→createPlanBVote 逐条投票，deadline=出发日 22:00）；init_db 已建 planb
> - **T5 云端验证** ✅ 真实 LLM 攻略生成（20 点位 poiQuery 100%/weatherNote 3/3）+ guideRefine 省钱档生效 + planB 三条室内建议（坐标真实）+ getPlanB/createPlanBVote 通过
> - **端侧 AI 架构变更（2026-11-26，按用户指令）**：小程序端 AI 调用改为 `wx.cloud.extend.AI` 端侧直调（免 key，规避云函数 60s 上限），不再经 ai 云函数 LLM 通道；新增 `src/services/cloudai.ts` 端侧统一入口（aiGuide/aiGuideRefine/aiPlanB，H5 走 mock）。**实测小程序端 generateText 不支持 tools/maxSteps 参数**（返回 `{error}` 不抛错、不执行本地 fn，官方 tool-calling 文档为服务端用法）→「工具调用」改为端侧预取等价实现：天气由 `weatherApi.getForecast` 预取注入 prompt；坐标由 LLM 输出 poiQuery → `verifyGuideCoords`（腾讯地图 POI，800m 阈值）兜底校准；LLM 单次调用。`verifyGuideCoords` 限速改造：QQmap WebService 接口 QPS 上限 5 次/秒 → 串行 + 220ms 间隔（≈4.5 QPS）；踩坑：key 日配额耗尽返回 status 121「此key每日调用量已达到上限」，placeSearch 全失败走静默降级（设计行为）
> - **T5 页面级冒烟 ✅（2026-11-26）H5 mock 链路 + weapp 真实端侧 AI 全链路 PASS**：生成（端侧单次 LLM）→ 跳转 draft 渲染（排序/追问 chips）→ 追问再生成 → 顺路排序 → 写入云端 17 点位（**坐标覆盖 16/17=94%**）。排查修复三枚端侧链路 bug：① verifyGuideCoords 回填 Map 方向反置（key 应为原引用→值为校准对象，旧云端链路 LLM 自带坐标掩盖）；② place/v1/search 响应点位在顶层 data 字段而非 result（requestJson/getJson 拆分修复）；③ view refine 漏解构 store 的 setGuideDraft（babel 无类型检查，catch 吞错曾伪装成功）。qqmap placeSearch 限速：串行+220ms 间隔（接口 QPS 上限 5/s）；verify 伪象：Taro.showToast 原生 toast 文案 automator 抓不到（write toast NOT FOUND 属正常，写入以云端 itins 证明）
> - **后续**：轮次 B（年度报告）→ D（协作增强）

## 0. 迭代路线图定位

四方向路线（A✅ → **C（本轮）** → B → D）：C 为 B（年度报告）/ D（协作增强）解锁 LLM 上下文注入与结构化再生成能力。

## 1. 背景与现状缺口

**已有**：ai 云函数真实 LLM（OpenAI 兼容协议、`LLM_*` 环境变量、JSON Schema 校验 + 3 次重试、24h 缓存）；guide 生成 → 编辑 → writeItineraries 写入；qqmap.ts 薄封装（distanceMatrix）；三阶段地图按 itineraries lat/lng 渲染。

**缺口（调研对标）**：
1. 攻略点位**无坐标**（types.GuideItem 缺声明、前端不传）→ 写入行程后地图点位缺失，三阶段地图空转
2. **无路线优化**（Wanderlog 付费点）
3. prompt **未融合同行搭子兴趣标签**（熟人场景差异化资产闲置）
4. **未注入天气**（已有 weather 云函数，雨天无室内替换）
5. **无追问再生成**（马蜂窝已验证的「换一批/更省钱」交互）

## 2. 已确认的关键决策

| 决策点 | 结论 |
|---|---|
| 范围 | 四项全做：坐标闭环+顺路排序 / 偏好+天气注入 / 追问再生成 / 天气 Plan B |
| 坐标来源 | **混合校验**：LLM 尽力输出坐标 → 前端腾讯地图 POI 搜索校验修正（距离阈值 800m 内采信 LLM，否则用搜索结果；搜索无结果保留 LLM 值/置空） |
| 顺路排序位置 | 两处都要：攻略草稿编辑页（写入前）+ 行程地图页（写入后当日重排） |
| Plan B 联动 | 推荐 + **手动确认**发起投票（可控不磨人） |

## 3. 数据模型扩展

```ts
// GuideItem 扩展（types）
{ poiName, type, estMinutes, costEstimate, note?,
  poiQuery?: string,   // 地图校验用搜索词（缺省= poiName）
  lat?: number, lng?: number }

// GuideDay 扩展
{ dayIndex, slots[], weatherNote?: string }  // 当日天气小贴士（LLM 生成）

// 新集合 planb（第 15 → 16 集合）
{ "_id", "tripId", "createdAt",
  "forecast": { "date", "text", "tempMin", "tempMax" },
  "suggestions": [{
    "dayIndex", "timeSlot", "seq",
    "originalPoi", "suggestPoi", "reason",  // 60 字内
    "poiQuery", "lat?", "lng?"
  }] }

// ReminderType 扩展：'plan_b'
```

## 4. 云函数设计

### ai（扩展 2 action + 改造 1 action）

| action | 说明 |
|---|---|
| `guide`（改造） | payload 增 `memberTags[]`、`weatherBrief?`（出发日天气一句话）；prompt 注入「同行搭子兴趣」「当日天气」；输出 schema 增 `poiQuery/lat/lng/weatherNote`；validate 同步扩展（lat/lng 可缺失但类型必须 number） |
| `guideRefine`（新增） | 输入 `previousGuide + directive`（换一批/更省钱/加点美食/节奏更松/自定义一句话）→ 保留未涉及部分、重生成涉及部分；temperature 0.8 |
| `planB`（新增） | 输入 `tripId + forecast + itineraries 摘要` → 输出可替换点位建议 `[{dayIndex,timeSlot,seq,originalPoi,suggestPoi,reason,poiQuery,lat?,lng?}]`（仅室内/替代建议，最多 5 条） |

### trips（新增 2 action）

| action | 说明 |
|---|---|
| `reorderItinerary(tripId, dayIndex, orderedIds[])` | 成员校验 + ongoing/finished 拒绝；按 orderedIds 顺序重写该日 seq；幂等（同序返回 0） |
| `createPlanBVote(tripId, planBId, pickedIndexes[])` | 成员校验 + 未开始；**pickedIndexes ≤ 3**（防刷屏）；读取 planb 建议按 pickedIndexes 生成投票：每条建议一个投票 `🌧️ 雨天改去哪：{originalPoi}`，options = [原点位, 建议点位]（VoteOption 复用 poiName/lat/lng）；deadline = 出发日 22:00；写入 votes + reminders `vote_deadline` 通道复用；同 planBId 重复发起返回 already | |

### reminder_scan（扩展）

- **config.json timeout 3s → 60s**（内嵌 planB LLM 调用所需；随函数部署生效，定时触发器沿用既有手动创建的 cron）
- D-1 扫描命中时：weather 查出发日天气 → `text` 含雨 → 调 ai.planB（30s timeout 竞速，失败静默跳过）→ 写 `planb` 集合 + reminder type `plan_b`（幂等键 tripId+type 复用 addReminder，fireAt = 出发日 09:00）

### init_db（扩展）

- 新增 `planb` 集合（部署后需重跑 init_db 确认 created 列表含 planb）

### weather（不动）

## 5. 前端设计

### qqmap.ts（扩展）

- `placeSearch(keyword, city, region?)`：`/place/v1/search` keyword 搜索 → `{ id, title, location:{lat,lng}, address }[]`（取第一条）
- `verifyGuideCoords(days, city)`：逐点（有 poiQuery/poiName）搜索 → 混合校验（LLM 坐标与搜索结果距离 ≤800m 采信 LLM，否则用搜索坐标；无搜索结果保留 LLM/置空）→ 返回补全后 guide；**串行 + 220ms 间隔限速（QQmap WebService QPS 上限 5 次/秒）**、单点失败静默保留原值

### guide/generate.tsx

- 进入页面拉 trip 成员 interestTags（去重）+ weatherApi 出发日天气 → 随表单一并传 ai.guide
- 天气条展示「已注入：小雨 9~17°，已多安排室内备选」

### guide/view.tsx（草稿模式）

- 顶部追问 chips：`🎲 换一批` `💰 更省钱` `🍜 加点美食` `🦥 节奏更松` → aiApi.guideRefine → 更新 guideDraft（LoadingMask 复用）
- `⚡ 按顺路排序` 按钮：逐日逐时段最近邻排序（起点=上一时段末点），仅对有坐标项生效，无坐标项保持原序并 toast 提示 N 个点位未定位

### map/index.tsx（行程地图页）

- 当日点位条上方 `⚡ 顺路优化` 按钮：对该日全部有坐标点位做最近邻排序（跨时段完整链，起点=住宿/首点）→ 预览新顺序（连线高亮）→ 确认调 trips.reorderItinerary 提交 → 刷新 markers seq

### detail.tsx（Plan B 抽屉）

- reminder type `plan_b` 到达 → 顶部提醒条（复用 reminderBanner）→ 点击打开半屏抽屉：预报卡（日期/天气/气温）+ 建议列表（原点位 → 建议点位，checkbox 勾选）→「发起投票」→ trips.createPlanBVote → toast「已发起投票」+ 跳投票页

### api.ts / mock

- aiApi.guide 参数扩展 + `guideRefine` + `planB`；tripApi.`reorderItinerary` + `createPlanBVote`
- mock：ai.ts guide/planB 返回大理真实坐标（复用 _db ITINERARIES 坐标）+ guideRefine 按 directive 变换文案；trips mock reorderItinerary/createPlanBVote case；_db.ts 不加 planb 演示数据（走真实生成路径演示）

## 6. 降级与异常

| 场景 | 处理 |
|---|---|
| LLM 超时/限流（429） | 既有 3 次重试 + 指数退避（改造 callLLM：重试间隔 1s/2s/4s）；仍失败 → toast 引导重试 |
| POI 搜索失败/无结果 | 保留 LLM 坐标（如有），否则置空；地图点位缺失不阻塞写入 |
| 顺路排序坐标不足 | 仅排序有坐标项，无坐标项保持原序；全部无坐标 → toast「先定位后可用」 |
| guideRefine 失败 | 保留当前 draft 不变，toast 重试 |
| planB LLM 失败 | reminder_scan 静默跳过（不写建议，不建 reminder），下轮扫描窗口重试（D-1 08:00 幂等） |
| 投票已存在重复发起 | createPlanBVote 校验同 planBId 未发起过，重复返回 already |

## 7. 成本与安全

- LLM 成本：guide/planB 单次「分厘级」（调研口径）；recommend 24h 缓存已有；guideRefine 不落缓存（会话内即时）
- prompt 注入数据：仅成员昵称/兴趣标签/城市/天气文案，**不含 openid/手机号/位置轨迹**
- publiccard 透明卡不受影响；planb 集合仅成员小程序内可见

## 8. 分期实现（每期 build:weapp + build:h5 验证）

1. **T1 坐标闭环**：types 扩展 + ai.guide prompt/validate 升级 + qqmap.placeSearch/verifyGuideCoords + generate/view 传坐标 + mock 坐标 —— 交付物：生成攻略写入后地图点位完整
2. **T2 顺路排序**：view 草稿排序 + trips.reorderItinerary + map 页顺路优化 + mock
3. **T3 注入与追问**：generate 成员标签/天气注入 + ai.guideRefine + view 追问 chips + mock
4. **T4 Plan B**：reminder_scan D-1 雨检 + ai.planB + planb 集合（init_db）+ detail 抽屉 + createPlanBVote + mock
5. **T5 全链路验证**：双端冒烟（生成→定位→写入→地图→顺路→追问→Plan B）+ 文档状态更新

## 9. 边界与后续

- 营业时间/节假日硬约束校验：依赖真实 POI 库，本轮不做（POI 搜索结果含营业时间字段，T5 后评估）
- 多模型 fallback（豆包→DeepSeek）：callLLM 支持 base_url 数组即可，本轮先预留配置结构不实现切换
- AI 旁白视频（Wrapped 式）：归入 B 方向
