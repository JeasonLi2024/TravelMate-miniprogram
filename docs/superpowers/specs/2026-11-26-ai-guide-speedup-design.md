# AI 攻略提速 + 推荐记录 + 点位编辑 设计

> 日期：2026-11-26 · 状态：**全部实施完成，全链路验证 PASS · 18/18 坐标 100%（2026-11-27）** · 前置：C 方向 AI 攻略升级已双端全链路验证通过（详见 2026-11-25-ai-guide-design.md）

> **最终验证（2026-11-27）**：verify-weapp18 PASS——生成→渲染→追问→排序→写入全绿，**云端 18 点位 18 带坐标（100%）**，全程零超时/零 batch failed；guide_history 集合已建（init_db 部署恢复后），历史版本落库+恢复全量生效
> **踩坑与修复记录**：① 高德 inputtips 个人 key 实测 QPS=3（突发 8 个拒 2 个 CUQPS_HAS_EXCEEDED_THE_LIMIT），被拒响应无 tips 字段 → 官方 SDK 不回调 → 悬置至 8s 超时——修复：双源独立限速（qqmapLimiter 4/s / amapLimiter 2/s，ratelimit.ts 工厂）+ 高德失败自动重试 1 次（400ms 退避，「无结果」确定性失败不重试）；② verifyGuideCoords worker 池 check-then-act 竞态（await 限速器期间 cursor 被推过界 → items[idx] undefined）——修复：cursor++ 移至 await 前同步段；③ refine 瞬时空响应（LLM 返回 {}）无重试 → 补 2 次重试循环；④ IDE HTTPS 走系统代理（Clash 挂掉时云函数部署全阻）而模拟器 wx.cloud 不受影响——需用户恢复代理或关系统代理

> **A+C 落地记录（2026-11-27）**：verify-weapp18 PASS——骨架输出质量超预期（重庆 3 天骨架：渝中半岛/南岸/渝北三区无重叠，正是分区设计目标）；3 天并行全部成功；输出瘦身生效（16 点位 vs 旧路径 18-21）；坐标 16/16=100%（当日腾讯配额重置主源直连，双源 failover 已在前几轮配额耗尽日实测）；refine 瞬时空响应暴露无重试缺陷 → 已补 2 次重试循环。降级保底路径就绪（骨架/并行失败自动回落单次全量）
> **guide_history 记录**：代码全就绪（落库/裁剪 10 版/抽屉恢复/恢复前自动存档），因本机代理（127.0.0.1:7897）挂掉导致 IDE 云函数部署失败、集合未建——落库按设计静默降级（save failed warn 已实测），代理恢复后部署 init_db + invoke 即生效
> **点位编辑记录**：✎ 行内表单（名称/类型/预算/贴士）+ 改名自动同步 poiQuery 并置空坐标（写入时 verifyGuideCoords 统一重算）

> **B 落地记录（2026-11-26）**：verify-weapp18 全链路 PASS——18 点位全量触发坐标校验（腾讯 121 配额耗尽 → 高德 SDK 接住 17 个）→ 云端 16/18=89% 覆盖；1 例高德超时被 8s 兜底接住（单点降级不阻塞）。踩坑：官方 amap-wx SDK 的 getInputtips 在响应 status 0 时 **success/fail 均不回调**（源码仅 data.tips 存在才调 success）→ Promise 悬置 → 必须 sdkCall 超时兜底；微信小程序平台 key 直连 REST 报 USERKEY_PLAT_NOMATCH，必须经 SDK（platform=WXJS）

## 0. 背景与目标

| 问题 | 现状 | 目标 |
|---|---|---|
| 生成全程 60-75s（LLM 50-60s 占 80%） | 单次大调用输出 ~3500 token | 全程 **~30s**（分天并行 A + 校验并发 B + 输出瘦身 C） |
| 重新生成覆盖上一版 | guideDraft 单槽 + writeItineraries 整组覆盖 | 保留最近 10 版历史，可回看/恢复 |
| 点位只能删了重加 | view 页仅有 removeItem / confirmAdd | 点位行内编辑（名称/类型/时长/预算/贴士） |

**LLM 耗时构成**（输出 token 主导）：20 点位完整 JSON ≈ 3500 token ÷ 60-80 token/s ≈ 50-60s。提速本质 = 减少单次输出量 + 并行化。

## 1. A：分天并行生成（cloudai.ts · aiGuide 重构）

**链路**：天气预取（1s）→ ①轻骨架调用（8-12s）→ ②N 天并行调用（15-20s）→ ③坐标校验（5s，见 §2）→ 合并输出。**总计 ~30-38s**。

### ① 骨架调用（串行，前置）

- 输入：目的地/天数/偏好/预算/成员标签/天气简述（复用现有注入逻辑）
- 输出（~300 token，10s 内）：
  ```json
  {"dayThemes":[{"dayIndex":1,"theme":"两江都市经典","area":"渝中半岛：解放碑-洪崖洞-朝天门"},{"dayIndex":2,"theme":"古镇市井","area":"沙坪坝：磁器口-大学城"},{"dayIndex":3,"theme":"山城立体交通","area":"南岸+渝中：长江索道-南山"}],"budgetSummary":"人均 1200-1500 元","tips":["...","...","..."]}
  ```
- **一致性保障**：dayThemes 的 area 划分让各天地理分区不重叠——解决"每天混着玩全市"问题
- tips/budgetSummary 在骨架一次产出，天调用不再重复输出（省 token）

### ② 天调用并行（N 次，N=天数）

- 每次输入：目的地 + **共享上下文**（天气简述 + dayThemes[该天] + 当天在总预算中的档位提示）+ 偏好
- 每次输出（~1200 token）：仅该天 `{"dayIndex":1,"weatherNote":"...","slots":[...]}`（schema 同现有）
- 并发 = 天数（≤5，体验模型并发上限 5 内）；**失败独立重试 1 次**，仍失败则该天 throw（aiGuide 整体报错，不静默缺天）
- 合并：`days = N 个天结果按 dayIndex 排序` + `budgetSummary/tips`（来自骨架）→ 走现有 verifyGuideCoords → validateGuideJson

### ③ C：输出瘦身（融入两段 prompt）

- 点位：每天 ≤6 个（3 天约 18）；`note` ≤12 字；`costEstimate` ≤8 字（"约50元"/"免费"）
- weatherNote ≤25 字；不再要求输出 lat/lng（坐标全由 poiQuery + 校准闭环承担，现有逻辑不变）

### 进度反馈

LoadingMask stages 更新为动态：`查询天气 → 规划每日主题 → 并行编排每日行程（第 x/N 天完成）→ 校准点位坐标`。

## 2. B：坐标校验并发 4 + 滑动窗口限速 + 高德备源（poisearch.ts 适配层）

- **双源适配层**（按项目「适配器 + 自动 failover」约定，**经高德官方微信小程序 SDK**）：新建 `src/utils/poisearch.ts` 统一 POI 搜索入口——主源腾讯（qqmap.ts）失败（含日配额耗尽 status 121）自动切换备源高德；双源均失败抛错由 verifyGuideCoords 静默降级
  - **高德接入走官方 amap-wx SDK**（V1.3.0，vendor 至 `src/libs/amap-wx.js`，下载页 a.amap.com/lbs/static/zip/AMapWX_SDK_V1.3.0.zip）：项目 key 为「微信小程序」平台类型——**直连 REST 报 `USERKEY_PLAT_NOMATCH`（实测）**，必须经 SDK 调用（请求自带 `platform=WXJS` 参数）
  - POI 搜索用 SDK `getInputtips`（v3/assistant/inputtips，keywords+city+citylimit）——适配「关键词+城市、无已知坐标」场景（`getPoiAround` 需已知 location 不适用）；`tips[].location` 为 `"lng,lat"` 字符串（经度在前），部分提示词无坐标需跳过
  - **路径规划备源随 SDK 落地**（原预留项）：`src/utils/routematrix.ts`——腾讯 distanceMatrix（单请求 ≤10 终点）失败 → 高德 `getDrivingRoute/getWalkingRoute` 逐对请求（共享滑动窗口限速）；map 页 planning 顺路耗时已切适配层
  - 高德 key：前端常量（微信小程序平台），**小程序后台 request 合法域名需新增 `restapi.amap.com`**；双源日配额独立，显著降低配额耗尽概率
  - verifyGuideCoords 从 qqmap.ts 迁入 poisearch.ts（generate/view 调用方 import 同步更新）；qqmap.ts 保留 distanceMatrix（适配层使用）与原始 placeSearch
- 4 worker 并发消费队列；全局滑动窗口限速 **QPS ≤ 4**（主源接口上限 5/s 留余量；备源触发时同窗口节流）：

```ts
const RATE_PER_SEC = 4;
let windowStart = Date.now(); let windowCount = 0;
async function acquireSlot() {
  for (;;) {
    const now = Date.now();
    if (now - windowStart >= 1000) { windowStart = now; windowCount = 0; }
    if (windowCount < RATE_PER_SEC) { windowCount++; return; }
    await new Promise((r) => setTimeout(r, 100));
  }
}
```

- 18 点位：4 QPS × 网络重叠 ≈ **5-6s**（串行 9-15s）
- 保留单点失败静默降级 + console.error/warn 插桩（failover 切换留 warn 便于诊断）

## 3. 推荐记录保留（guide_history）

### 数据层（第 17 个集合）

```json
{ "_id", "tripId", "guide": {完整 GuideData}, "source": "ai" | "refine",
  "directive": "更省钱（refine 时）", "createdAt" }
```

- **写入**：aiGuide/aiGuideRefine 成功后端侧直写（登录态 db.add；未登录静默跳过）；每行程保留 **10 版**（超限删最旧）
- H5：内存缓存演示（不落库）
- init_db 增 guide_history 集合创建

### UI 层（view 页轻入口）

- 头部加「🕘 历史」chip → 底部抽屉列表（时间 + 来源标签 + N 天 M 点位摘要）→ 点击「恢复」→ setGuideDraft + setDays（当前草稿先自动落一版历史，防丢失）
- 只读/无历史时隐藏入口

## 4. 点位编辑补强（view.tsx）

- 点位行加「✏️」编辑入口（readOnly 隐藏）→ 行内展开编辑表单：
  - poiName（Input）、type（POI_TYPE_OPTIONS 单选）、estMinutes（数字 Input）、costEstimate（Input）、note（Input）
- 保存逻辑：
  - estMinutes/note/costEstimate/type 直接更新
  - **poiName/poiQuery 变化 → 该项 lat/lng 置空并触发单点 placeSearch 校准**（走 verifyGuideCoords 单项复用，QPS 限速内）
- 与现有 removeItem/confirmAdd 并列，写入云端逻辑不变（onWrite 整组覆盖）

## 5. 实施顺序与验证

1. B：qqmap.ts 并发 4 + 限速窗口（独立，先落）
2. A+C：cloudai.ts aiGuide 分天并行重构 + generate.tsx 进度文案
3. guide_history：init_db 建集合 + cloudai 落库 + view 历史抽屉
4. view 点位编辑
5. **验证**：build:weapp + verify-weapp18（PASS 判据不变）+ 记录全程耗时（目标 ≤40s）+ qqmap QPS 观察（无 121/限频报错）

## 6. 风险与边界

- 骨架输出不合法 JSON → 骨架重试 1 次 → 仍失败降级为「无骨架单次全量生成」（旧路径，保底可用）
- 体验模型并发 5：骨架串行 + 3 天并行 = 峰值 3 并发，安全
- 分天并行对 H5 mock 无影响（mock 直出）
- guide_history 端侧写库依赖登录态；未登录用户（透明卡场景）静默跳过，不影响主流程
