# AI × 地图联合规划：详细优化修改建议（实施计划）

> 日期：2026-11-29 · 上游：[2026-11-29-ai-map-workflow-review.md](./2026-11-29-ai-map-workflow-review.md)（全流程检查分析报告）
> 本文是可执行的实施级建议：每项给出文件级修改位置、代码草案、预期收益、验收口径。
> 官方依据：CloudBase AI 官方文档（深度思考 / 上下文缓存 / 体验模型列表）、微信云开发数据库索引最佳实践、AGENTS.md 1.9/1.10。

---

## 0. 终端报错逐条解读（用户截图核对结论）

| 截图信息 | 定性 | 是否需改代码 |
|---|---|---|
| `inspect MPPage.getCurrent error: Cannot destructure property 'rawPath' of 't.getPageMetadata(e)' as it is null`（调用栈 VM92/Si.handleCommand/App.getCurrentPage） | **开发者工具自动化桥内部错误**：inspect 在页面栈切换瞬间被查询 currentPage 时崩溃。全部栈帧为 IDE 注入脚本（VM92），非小程序业务代码。与 automator 长会话偶发的 `page is not on top of page stack` 同源 | 否（工具层）。缓解：脚本端对 currentPage/poll加重试；IDE 长会话后重开 |
| `[pages/index/index] <scroll-view>: the padding property is not yet supported in webview rendering mode` | 经核查编译产物 `dist/pages/index/index.wxss`：`.filterBar` 仅 nowrap、`.reminderList` 仅 max-height，**padding 均在内层容器**（`.filterBarInner` 16/32rpx）——当前代码已符合 AGENTS.md 1.9。该警告为旧编译会话残留 | 否（已合规）。复验方式：全新编译后该警告不应再出现 |
| `<map> 组件内暂不支持固定层级，建议使用 cover-view 替代` | TaroMap 子节点**全部为 CoverView slot='callout' + CoverView/CoverImage**（map/index.tsx L1293-1312），合规。此警告是 customCallout 场景下 map 组件的通用提示；截图验证照片气泡渲染正常 | 否 |
| `wx.getSystemInfoSync is deprecated` | 业务代码 **0 处调用**（grep 证实），来自 Taro 框架内部 | 否（需 Taro 升级才能消除，列入框架升级收益） |
| 资源 preload 警告 / 未校验合法域名 | 工具内部噪声 / 开发模式预期（生产已在后台配置 request 合法域名） | 否 |

## 1. AI 生成时间优化专项（重点）

### 1.1 现状耗时分解（实测）

| 阶段 | 缓存命中 | 首次生成 | 瓶颈类型 |
|---|---|---|---|
| 天气+区县 | 1~3s | 2~4s | 网络串行 |
| 候选池构建 | **0s**（缓存命中） | 6~10s | 12 次 suggest 限速串行 |
| 骨架+选点（1 次 LLM） | 25~45s | 25~45s | **LLM 生成**（提示词含 80 行候选） |
| 分日编排（N 次 LLM 并行≤5） | 25~40s | 25~40s | LLM 生成（并行已满） |
| 餐食补坐标（串行） | 3~20s | 3~20s | **串行 await** |
| 修复闭环 | 10~30s | 10~30s | 矩阵逐对 + 全量重校验 |
| **合计实测** | **72s** | ~200s | — |

### 1.2 思考模式：官方结论与本项目适配

**现状回答**：当前 `deepseek-v4.1-flash` 是**指令模型（快思考）**，未开启思考模式——CloudBase 官方确认 hy3 默认快思考，`deepseek-v4.1-flash` 属指令模型无思考过程。

**能否开启/调节**：官方 `reasoning_effort: low / medium / high` 三档（Chat Completions 协议），`hy3` 支持按需开启且**在免费体验模型阵容内**；`deepseek-r1` 类模型恒思考。注意：思考 Token 计费、首字延迟升高；官方明确「实时对话/简单任务不推荐」。

**建议（分级实验，不直接上线）**：
1. 骨架选点环节是唯一可能受益于思考的环节（长篇规划类任务，官方标注「可能有帮助」）：实验 A/B —— `hy3` + `reasoning_effort: "low"` vs 现行 `deepseek-v4.1-flash`，对比选点质量（区县合理性/违规数）与耗时
2. 分日编排/修复不改（耗时敏感、任务结构化）
3. 代码草案（cloudai.ts `generateOnce` 增加可选参数）：

```ts
async function generateOnce(messages: ChatMessage[], opts?: { reasoningEffort?: 'low' | 'medium' | 'high' }): Promise<string> {
  const model = createModel();
  const result: any = await Promise.race([
    model.generateText({
      model: AI_MODEL,
      messages,
      ...(opts?.reasoningEffort ? { reasoning_effort: opts.reasoningEffort } : {})
    }).catch(normalizeErr),
    /* 超时逻辑不变 */
  ]);
  /* 不变；注意 reasoning_content 不追加进 messages 历史（官方多轮对话要求） */
}
```

### 1.3 并行调用：现状与可并行点

**已并行**（无需再动）：分日编排 mapLimit≤5、模型修复违规日并行≤5、verifyGuideCoords 4 worker。

**可并行（3 处）**：

| # | 现状串行 | 改法 | 预期收益 |
|---|---|---|---|
| W1 | 天气 → 区县 → 候选池 串行 | `Promise.all([fetchWeatherBrief, (async () => { geo = await fetchCityDistricts; return buildCandidatePool(...) })()])` | -1~3s |
| W2 | 餐食补坐标 for 循环串行 | 4 并发 worker（复用 verifyGuideCoords 模式） | -10~25s |
| W3 | **候选池预热**（最大体验优化）：进入生成页 `useEffect` 即后台 `buildCandidatePool(destination)`（用户填表单 10~30s 足够建池写入缓存），生成时直接命中 | generate.tsx 挂载时 fire-and-forget；aiGuide 端候选池读取已有 7 天缓存天然承接 | 首次生成 **-6~10s**，且用户无感知 |

代码草案（W2）：

```ts
// cloudai.ts 餐食补坐标：串行 → 4 worker 并发
const items = ungrounded.filter((it) => !it.lat);
let cursor = 0;
const worker = async () => {
  while (cursor < items.length) {
    const idx = cursor++;                       // 同步段先占位（防越界，见记忆 L88）
    const it = items[idx];
    try {
      const hit = await poiSearch(it.poiQuery || it.poiName, destination);
      it.lat = hit.lat; it.lng = hit.lng;
    } catch (e) { console.warn('[aiGuide] 餐食补坐标失败:', it.poiName); }
  }
};
await Promise.all([worker(), worker(), worker(), worker()]);
```

### 1.4 其他时长优化（承接分析报告 F1/F5/F6）

- F1 修复闭环增量校验（只校验被修复的天）：-5~15s
- F5 顺路排序两段式 NN（直线粗排→top-k 矩阵精查）：首次排序矩阵查询 -50%+
- F6 骨架候选瘦身（每区县×类别 top-k 注入，编排时展开全量）：骨架 LLM 提示词 -40~60%，直接压缩最长阶段

## 2. 缓存技术合理实践

### 2.1 本地缓存矩阵（现状 + 补充建议）

| 缓存 | key | TTL | 状态 | 建议 |
|---|---|---|---|---|
| 候选池 | `cand:{city}:v1` | 7 天 | ✅ 版本化 + enough 才写 | 增加**预热写入**（W3）；多城市游玩场景可加 LRU（量级小暂不必） |
| 区县表 | geo 30 天 | 30 天 | ✅ | 维持 |
| 坐标 | 24h + 负缓存 24h | ✅ | 维持 |
| 路线/矩阵 | 72h | ✅ 跨场景共享 | 维持；F5 后查询数再降 |
| 熔断 | quota:v2 按日/永久 | ✅ | 维持 |
| **天气简报** | 无缓存，每次生成 1 次请求 | — | ⚠️ 缺口 | **新增 `weather:{city}:{date}` 1h 缓存**（天气数据本身小时级更新；行程生成高峰重复查同一城市） |
| Icon SVG | name\|color 内存缓存 | ✅ | 维持 |
| pairMinutes | 内存 Map | ✅ 进程级 | 维持（跨矩阵共享已有 72h 落盘层） |

### 2.2 官方「上下文缓存」（Prompt Caching）适用性结论

官方文档核对：CloudBase AI 的提示词缓存**仅 Anthropic Messages API 协议支持**（`cache_control` 显式标记，命中 0.1x 计费、写入 1.25x，TTL≈5min）；**CloudBase SDK（现行 generateText 路径）与 Chat Completions 协议不支持客户端缓存控制**。

结论与建议：
1. 现行体验模型 + SDK 路径**暂不可用**——不做无效改造
2. 触发条件：将来若为骨架选点配置自定义模型（标准版套餐，Anthropic 协议），把稳定前缀（`GUIDE_SYSTEM` + 区县表 + 候选池 brief ≈ 2000~4000 token）标记 `cache_control: ephemeral`——同一城市反复生成/refine 场景 system prompt 费用 **-78%**（官方示例口径）
3. 官方两条命中率铁律已隐含在我们的结构里：固定内容前置 ✓（system 在首）、动态信息不插前缀 ✓（候选池 brief 属城市级静态，用户偏好放消息尾部）——迁移时保持

### 2.3 数据一致性防线（已具备，保持）

负缓存（无结果 24h）防反复打空 → 配额熔断（quota:v2）→ 高德日预算闸（120/日）→ 限速器（腾讯 4/s、高德 2/s）。这条链是「缓存击穿防御」的完整实践，保持。

## 3. 数据库索引审计与补建

### 3.1 审计结论：S8/S9 未新增集合，新查询全部命中既有索引

S8/S9 仅扩展 itineraries 字段（poiId/category/adcode/grounded——纯字段，无新查询模式）与读取 guide_history（已有 `tripId_createdAt desc` 复合索引 ✓）。逐查询核对（trips/index.js 全部 17 处 where/orderBy）：

| 查询（位置） | 命中索引 | 状态 |
|---|---|---|
| getTripDetail: itineraries where tripId + orderBy dayIndex,seq（L69） | `itineraries(tripId_dayIndex_seq)` | ✅ |
| writeVoteResult/exists: where tripId+fromVoteId（L310/L358） | `itineraries(tripId_fromVoteId)`（2026-11-27 已建） | ✅ |
| reorderItinerary: where tripId+dayIndex（L456） | `tripId_dayIndex_seq` 前缀 | ✅ |
| guide_history where tripId orderBy createdAt desc（客户端） | `tripId_createdAt desc` | ✅ |
| votes open/planB/checkins/stories 等 | tripId/status 等既有索引 | ✅ |

### 3.2 官方建议补强项（历史遗留，非 S8/S9 引入；按官方「等值字段在前、排序字段随后、multikey 数组索引」规则）

| # | 集合 | 建议索引 | 依据查询 | 优先级 |
|---|---|---|---|---|
| I1 | trips | `memberOpenids(多键升序) + updatedAt(降序)` | listMyTrips 首页列表（L121-124，最高频查询） | 高 |
| I2 | reminders | `targetOpenids(多键升序)` | listReminders/markRemindersRead（L418-439） | 中 |
| I3 | votes | `tripId(升序) + planBId(升序)` | getPlanB exists 查询（L520）；数据量小，可选 | 低 |

### 3.3 补建操作（云开发控制台 → 数据库 → 对应集合 → 索引管理 → 添加索引）

1. trips：字段 `memberOpenids` 非唯一、升序；字段 `updatedAt` 非唯一、**降序**（多键索引自动展开数组）
2. reminders：字段 `targetOpenids` 非唯一、升序
3. votes：字段 `tripId` 升序 + `planBId` 升序（可选）
注意：索引为**最终一致生效**，创建后数分钟内完成构建；写放大可忽略（各集合单行程写入量 15~30 条/次）。

## 4. 前端展示与自适应

### 4.1 已核查合规项（本轮逐条验证）
- scroll-view padding：编译产物证实已用内层容器（1.9 合规）；警告为旧会话残留
- map 子节点：全部 CoverView/CoverImage（1.9 合规）
- 设计令牌：样式全量引用 theme/variables 变量（rpx 相对单位，天然随屏宽缩放）
- 安全区：底部操作条/浮层均含 `env(safe-area-inset-bottom)`（1.3 合规）
- 新增 UI 无 emoji（1.4 合规）

### 4.2 多设备验证口径（真机轮执行）
开发者工具单设备截图已完成 7 张（首页/生成/草稿/地图/校准/自驾态/确认卡）；rpx 布局按 750 设计宽等比缩放，主要风险点是**固定高度容器**（reminderList max-height 44vh ✓ 用了相对单位）与**长文本溢出**（列表标题均已 text-ellipsis）。真机轮建议覆盖：iPhone SE（小屏）、iPad（宽屏 分栏拉伸）、Android 高屏占比长文本机型各截图一轮；地图页重点看浮层与大屏留白。

## 5. 实施批次与验收

| 批次 | 内容 | 验收 |
|---|---|---|
| 批次 1（随时可做，半天） | W2 餐食补坐标并发、W1 天气并行、天气简报 1h 缓存、O3 refine 完成提示、**U1 已修（calibrateBar 纵向布局，复验通过）**、generate/view 页遗留 emoji 迁移 Icon（AGENTS 1.4：本轮改过这两页须顺手迁移，需补 sparkle/history 等图标位） | 生成耗时对比：缓存命中 ≤60s；无 console error；两页无 emoji（grep 口径） |
| 批次 2（下一迭代） | W3 候选池预热、F1 增量修复校验、F5 两段式 NN、F6 骨架候选瘦身 | 首次生成 ≤150s；矩阵查询次数对半（日志口径） |
| 批次 3（条件触发） | 思考模式 A/B（hy3 + reasoning_effort low，骨架环节） | 选点质量（违规数/区县合理性）不降且耗时 +≤15% 才转正 |
| 批次 4（条件触发） | 自定义模型 + Anthropic 协议 + 上下文缓存 | 同城市二次生成 token 费用 -70%+（usage 字段核验） |
| 真机轮 | I1~I3 索引补建（控制台 5 分钟）+ 多设备截图（SE/iPad/安卓长文本机） | 索引生效后 listMyTrips 查询计划走索引；三设备截图无布局异常 |

> 验收工具沿用 `%TEMP%\trae-map-probe\` 脚本族；耗时对比以 journey-a.js 的 ①②③ 计时为准。
