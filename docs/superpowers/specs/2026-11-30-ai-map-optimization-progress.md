# AI × 地图优化（批次 0~4）：阶段性完成说明

> 依据：[2026-11-30-ai-map-docs-review-final-optimization.md](./2026-11-30-ai-map-docs-review-final-optimization.md)（三文档复核与最终优化建议，修订 4）§4 批次划分；AGENTS.md 开发遵循 3.2（每阶段暂停、核验、汇报后再继续）。
> 本文是该任务**唯一**的阶段性完成说明文件，每完成一个批次追加一节并更新总览。
> 每批次 spec / tasks / checklist 在 `.trae/specs/<change-id>/`。

---

## 总览

| 批次 | change-id | 内容 | 状态 | 完成日期 |
|---|---|---|---|---|
| 批次 0 | batch0-p0-fixes | P0 修复与文档一致性（refine 丢字段 / toast 摘要 / 滑动窗限速 / 防抖清理 / AGENTS 口径 / 废弃 API） | ✅ 已完成并实测 | 2026-11-30 |
| 批次 1 | batch1-generation-latency-ux | 生成耗时与体验（W2 餐食并发 / W1 并行+天气透传 / 候选池内层并发 / W3 预热 / emoji 迁移 / 稳定 key） | ✅ 已完成并实测 | 2026-11-30 |
| 批次 2 | batch2-matrix-token-efficiency | 矩阵与 Token 效率（F1 增量校验 / F5+2-opt / F6 骨架瘦身 / 短段免矩阵 / 缓存友好排布 / 换模型重试） | ✅ 已完成并实测 | 2026-11-30 |
| 批次 3 | batch3-preflight-ab | 前置实测（工具调用归因/思考行为裁决）+ deepseek effort:low 骨架 A/B（实验代码已回退） | ✅ 已完成并实测 | 2026-11-30 |
| 批次 4 | batch4-ops-hardening | N8 防御 / O1 全览标签 / O2 分类过滤 chips（含 B4-fix 占位词）/ O4 已验证标 / I1~I3 索引 | ✅ 已完成并实测 | 2026-11-30 |
| 真机轮 | 待排期 | 多设备截图 + 「改目的地 debounce 重建」+ O1/O2/O4 真机体验 + 骨架 effort:low 转正多轮样本 | ⏸ 待用户真机 | — |

---

## 批次 0 · 2026-11-30

### 一、已完成的内容

**改动文件**（7 个，均小改；无云函数改动、无适配层接口变更）：

| 文件 | 内容 |
|---|---|
| `src/pages/guide/view.tsx` | **B0-1**：refine 后的第三处内联 EditItem 映射改调 `guideToEditDays`（原映射丢 poiId/category/adcode/grounded，onWrite 从 days 状态重建 guide → refine→写入落地字段全空、grounded 恒 true）；**F7 合一**：草稿初始化第二处重复映射同改 `guideToEditDays`（三处映射收敛单一来源）。**B0-2**：chips 加 short 字段，toast 升级「已按「节奏更松」调整 N 天」（diff 与 aiGuideRefine 同口径） |
| `src/services/cloudai.ts` | **B0-1 加固**：aiGuideRefine 在 validateGuideJson 后按 poiName 从 previousGuide 回填接地字段（名称未变才回填；改过名视为新点） |
| `src/utils/ratelimit.ts` | **B0-3**：固定 1s 窗口 → **真滑动窗口**（窗口内时间戳队列，满员按最早一次精确等待；同步段原子性依赖 JS 单线程）——消除秒边界 2×rate 突发（腾讯矩阵限 5/s 下固定窗理论上可放过 8/s） |
| `src/subpackages/review/pages/map/index.tsx` | **B0-4**：卸载清理 calDebounceRef 防抖定时器 effect（原离开校准页 300ms 后仍发 suggest 请求）。**B0-6a**：SDKVersion 改 `Taro.getAppBaseInfo()` |
| `src/subpackages/review/pages/poster/index.tsx` | **B0-6b**：pixelRatio 改 `Taro.getWindowInfo()` |
| `src/subpackages/review/pages/map/marauders.tsx` | **B0-6c**：pixelRatio / windowWidth / windowHeight 改 `Taro.getWindowInfo()`（两处全迁） |
| `AGENTS.md` | **B0-5**：§1.6「出行方式按直线距离判定」旧口径（S6 前）更新为 decideSegmentModes 现行规则 |

**核验结果**：

| 项 | 结果 |
|---|---|
| `npm run build:h5` / `build:weapp` | 双双 exit=0（仅历史 webpack 警告；weapp 最后构建铁律已遵守） |
| `npx tsc --noEmit` | 恰 **107** 个错误，与基线完全一致（零新增） |
| grep getSystemInfoSync | 业务调用 **0 处**（仅剩 1 条注释提及） |
| devtools automator（verify-b0.js 全旅程） | 生成 150s → refine 24s（toast 截图 b0-03-toast.png）→ 写入 → **getTrip 15/15 条 poiId/category/adcode 全带**（B0-1 核心断言 PASS，grounded=true 15、false 0）→ 地图冒烟（15 行存活）→ 校准候选 8 行 → 运行期 deprecation **0 条** |
| devtools automator（verify-b0b.js 复验，零 LLM） | ⑤ 校准快速退出（修正断言后）：清栈进入、输入后 120ms 内 navigateBack → 回 `pages/index/index`、**console error 增量 0**；⑥ 预填「解放碑」出候选 8 行 |
| devtools automator（verify-b0c.js 路线硬断言，零 LLM） | **solid=12 dotted=0 loadingText=false rows=15**——12 段真实道路实线、零降级虚线、进度文案消失（B0-3 限速器回归通过） |
| 全程 console error | **0 条**（两轮三脚本合计） |

spec 与 checklist：`.trae/specs/batch0-p0-fixes/`（9 任务全勾 + 证据备注）。
截图 5 张存于 `%TEMP%\trae-map-probe\`：b0-02-draft / b0-03-toast / b0-05-map / b0-06-calibrate / b0-07-routes。

### 二、过程中发现的问题

1. **verify-b0.js ⑤ 断言写错**（脚本问题非产品问题）：校准页是叠加在步骤④地图页之上的第二个实例，navigateBack 回到的是第一个 map 实例而非 view 页。已修正为「清栈后进入 → back 应回 index」并复验 PASS。存档脚本已同步修正。
2. **automator screenshot 在含原生 map 组件的页面偶发超时**（`timeout waiting for automator response`，第一轮 05/06 两张失败）；复验轮加长等待后全部成功。wechatide `simulator_screenshot` 是已确认的备选通道（本轮授权已走通未启用）。
3. **本环境模型无法读图**：截图证据需用户人工查看；运行期断言已全部用 page.data 数据口径补强（dottedLine 实线计数、calItemTitle 候选计数、getTrip 字段计数）。
4. **生成耗时 150s 的口径说明**：本次为新建行程首跑（非 journey-a 的候选池缓存命中口径 72s），含完整接地链路 + 修复轮；与审查报告数据不矛盾。批次 1 的 W1/W3 落地后应显著回落（目标缓存命中 ≤60s）。
5. **wechatide CLI 首次授权流程走通**：`check_wechatide_status` → auth task（用户在弹窗确认）→ `authorized: true`（port 60130，CLI 免 token）。后续批次可随时用 simulator_screenshot 等工具；cli.bat 三步串行链路仍为自动化主通道。

### 三、未来开发需要注意的点

1. **批次 1 立项要点**：emoji 迁移需补「类型→IconName」映射（`POI_TYPE_OPTIONS` 的 emoji 字段被 view 页 L651/733/790 透传），并给 icons.ts 增补 sparkle/history/food/suitcase 等图标位——工作量比「替换字符」大；W3 预热注意弱网时机（setTimeout 延后 ~1s + 静默失败）。
2. **B0-2 toast 的最终确认**：toast 是原生层不进渲染树，请人工查看 `b0-03-toast.png`（应在 refine 完成瞬间显示「已按「节奏更松」调整 N 天」）；代码路径已由 0 error + 截图时机佐证。
3. **验证脚本沉淀**：verify-b0.js / verify-b0b.js / verify-b0c.js 均在 `%TEMP%\trae-map-probe\`，批次 1 可复用（b0b/b0c 是零 LLM 的轻量回归，适合每批次收尾快跑）。
4. **限速器滑动窗的维护约束**：`acquire` 的同步段（淘汰+判断+入队）勿插入 await——原子性依赖 JS 单线程执行模型。
5. **cloudai 回填的语义边界**：按 poiName 匹配回填，LLM 改名后不回填属预期（视为新点，grounded=false 语义）；若后续发现 LLM 大规模改名的质量退化，再评估升级为模糊匹配。
6. **测试行程残留**：`tripId=163811796b0d34a8001e80a0245370b9`（批次0验证行程，已写入 15 条行程项）留在开发环境库中可复用；不影响业务（首页列表可见一条「批次0验证行程」）。

---

## 批次 1 · 2026-11-30

### 一、已完成的内容

**改动文件**（9 个；无云函数改动）：

| 文件 | 内容 |
|---|---|
| `src/services/cloudai.ts` | **B1-1/W2**：餐食补坐标串行 for-await → `mapLimit(…, 4)`（仅 `grounded===false && 缺坐标` 项）。**B1-2/W1**：`aiGuide` 加 `weatherBrief?` 透传入参；天气（透传零往返）与区县接地 `Promise.all` 并行；stage 文案合并「正在获取天气与区县信息…」 |
| `src/utils/candidatePool.ts` | **B1-3/N1**：建池双层 for 串行 → 任务列表 + 4 并发 worker（预算检查+计数在同步段保持原子） |
| `src/pages/guide/generate.tsx` | **B1-2**：挂载天气响应构建 3 天简报 `weatherFullRef` 透传。**B1-4/W3**：预热 effect（destination 变化 debounce 800ms → 后台区县+建池，静默失败，卸载清定时器，weapp 限定）。**B1-5**：🧩→users / 🌤️→cloud-sun / ✨→sparkles |
| `src/pages/guide/view.tsx` | **B1-5**：⚡→route、🕘→history（两处）、chips→refresh/wallet/food/leaf（结构改 `{short,icon,directive}`）、🌦️→cloud-sun、点位类型→POI_TYPE_OPTIONS.icon（mountain/food/train/hotel）、typeChip 两处激活态图标色随动、✎/✕ Dingbat→edit/close。**B1-6/N9**：EditItem 加 uid，列表 key/editingKey 与六个处理器（startEdit/saveEdit/removeItem/setItemMinutes/moveItem/pickOnMap）全链 uid 定位——顺带修复 pickOnMap 异步回调按下标捕获的陈旧引用隐患 |
| `src/utils/constants.ts` | POI_TYPE_OPTIONS 加 `icon: IconName`（emoji 字段暂留供未迁移页面） |
| `src/components/Icon/icons.ts` | 增补 6 个同风格线性图标：wallet/food/leaf/train/hotel/suitcase |
| `src/components/Empty/index.tsx`(+scss) | 默认空态 🧳 → Icon suitcase（显式传 icon 的 4 个存量页面按 AGENTS 1.4 暂不动） |
| `view.module.scss` / `generate.module.scss` | emoji→Icon 容器布局：routeBtn/refineChip/histTitle/weatherNote/itemIcon/typeChip/injectText/footerBtnText → inline-flex + gap（字体经 CSS 继承作用于 Text 子节点） |

**核验结果**（verify-b1.js 全旅程 + verify-b1b/b1c 补验，三轮 0 console error）：

| 项 | 结果 |
|---|---|
| `npm run build:h5` / `build:weapp` | 双 exit=0（weapp 最后构建） |
| `npx tsc --noEmit` | 恰 **107** 与基线一致零新增 |
| emoji 码点扫描 | generate/view/Empty 三文件 CLEAN（↑↓× 为纯文本符号保留） |
| devtools 全旅程 | 预热生效（点生成前 `[candPool]` 建池 12 次；生成时**缓存命中=true**）→ 生成 **80s**（批次 0 同缓存条件首跑 150s）→ refine 15s → 写入 **14/14 poiId/category/adcode 全带** → 稳定 key PASS（「李子坝观景平台」编辑态上移后仍绑定同点）→ 渲染树 emoji 清零 → deprecation 0 条 |
| W1 stage 文案 | 清区县+池缓存复验（verify-b1c）：「正在获取天气与区县信息…」真实窗口可见 **≈3.1s**（覆盖区县拉取+并发建池）→ 随后「正在做骨架与选点…」；**B1-3 收益顺带实测：建池窗口 6~10s → ≈3.1s**；全缓存热路径下该文案 <500ms 属优化效果 |

spec 与 checklist：`.trae/specs/batch1-generation-latency-ux/`（10 任务全勾 + 证据备注）。
截图：`%TEMP%\trae-map-probe\b1-01-generate-icons.png` / `b1-02-draft.png` / `b1-03-edit-move.png`。

### 二、过程中发现的问题

1. **生成耗时 80s 未达 ≤60s 目标**：LLM 段（骨架+3 编排+修复轮）主导，W1/W2/W3 只压缩了非 LLM 段（已全部压到秒级/零成本）。下一杠杆是批次 2 的 F6 骨架瘦身（token -40~60%）与 F1 增量校验——按实情记录，不按达标口径勾选。
2. **热路径下 W1 首段文案 <500ms 不可采样**：天气透传+全缓存命中时 Promise.all 毫秒级完成，第一轮 5s 轮询与二轮 500ms 轮询都错过——这不是缺陷而是优化生效的信号；第三轮清缓存后以 3.1s 真实窗口完成验证。经验：**对"等待被消除"的阶段，验证手段要反着来（清缓存制造等待窗口）**。
3. **D 盘离线事故**：验证中途 `D:\微信web开发者工具` 所在盘整机掉线（读取报「设备不存在」，Test-Path 的元数据缓存会假成功），cli.bat 两种调用形态分别报「not a valid application」与静默退出——用户重插后恢复。经验：**devtools 启动异常先查盘健康，别只盯着命令本身**。
4. **verify-b1 预热日志显示的是「建池 12 次」而非「缓存命中」**：说明该轮池缓存未命中（前序 IDE 会话的 storage 状态不可假设）；但预热把建池移出生成关键路径的目的已达成（生成时缓存命中）——验收以「点生成时零建池等待」为准，不以「预热零请求」为准。

### 三、未来开发需要注意的点

1. **批次 2 立项要点**：F6 骨架瘦身要「按区县×类别均匀取 top-k」（全局 top-k 会挤掉小类别）；2-opt 放 geo.ts（≤20 点毫秒级）；F1 增量校验的"改动天"集合从 RepairLog 分组即可得；短段免矩阵的阈值入 constants。
2. **「改目的地 debounce 重建」分支未跑运行时**（挂载路径已实测）：真机轮顺手输入另一城市验证预热重建。
3. **样式口径**：Icon 化后 Text→View 的容器（routeBtn/refineChip/typeChip 等）依赖 CSS 字体继承作用于子 Text——后续改这些样式时留意别在 Text 上单独重设字体。
4. **测试行程残留**：批次1验证行程 `a8f85c476b0d49bd00420c593cd6e734`（已写入 14 条）+ 两条仅采样的补验行程（未写入）；首页可见两条测试行程标题。
5. **验证脚本沉淀**：verify-b1.js/b1b.js/b1c.js 在 `%TEMP%\trae-map-probe\`；b1 的稳定 key 断言手法（itemCard 内嵌 addForm 定位 + opBtn 序列操作）可复用于批次 2 的排序验证。

---

## 批次 2 · 2026-11-30

### 一、已完成的内容

**改动文件**（6 个；无页面/云函数改动）：

| 文件 | 内容 |
|---|---|
| `src/utils/constants.ts` | `SEGMENT_MODE_RULES` 加 `shortWalkMeters: 500`、`nnRefineTopK: 2`；`CANDIDATE_POOL_RULES` 加 `skeletonPerBucket: 4` |
| `src/utils/geo.ts` | 新增 `twoOptImproveOrder`（开放路径 2-opt：直线代价反复反转子段消交叉、固定起点、≤20 点毫秒级零配额）——补全设计文档 §5.3 S6 承诺 |
| `src/utils/geoCheck.ts` | `nearestNeighborOrderByMatrix` 三段式：直线 NN 粗排 → 2-opt → 矩阵精排（每步仅比较「2-opt 保送候选 + 直线最近 topK」，O(n×k) 替代 O(n²/2)） |
| `src/utils/routematrix.ts` | `decideOne` 非自驾短段（<500m）免矩阵：步行直估 + `estimated` 诚实标识 |
| `src/utils/geoCache.ts` | `isTencentBlocked`/`isAmapBlocked` 内存 memo（5s TTL；熔断写入/超时计数变化即刻失效）；`migrateLegacyQuota` 每源只跑一次 |
| `src/services/cloudai.ts` | **F1**：repairPipeline 增量校验（check2 只算程序修复改动天、check3 只算模型修复成功天；structured/notes 增量合并）。**F6**：`skeletonCandidateBrief` 按区县×类别均匀取前 4 个 + 注入行数日志。**B2-6**：骨架提示词稳定内容前置（区县表+候选池+规则紧跟 system，需求/天气后缀）。**B2-7**：`generateOnce` 429/EXCEED_CONCURRENT/空响应换 `hy4-flash` 重试 1 次 |

**核验结果**（verify-b2.js 全冷全链：矩阵/路线/区县/池全清后首跑，全程 0 console error）：

| 项 | 结果 |
|---|---|
| build / tsc | 双构建 exit=0；tsc 恰 **107** 基线零新增 |
| 全冷生成 | 168s（含预热建池 12 次 + 全新矩阵/路线拉取；口径注记：与批次 1 的 80s 缓存口径不可直比）；生成阶段矩阵键写入 **24 个** |
| **F6 骨架瘦身** | 注入 **34 行**（console 日志；上限 48、原全池 80 行，**-57%**）；`[groundedSkeleton] ok: 3 天，丢弃未知 ID 0 个`——质量不劣化 |
| **F1 增量校验（运行时实证）** | `[repairPipeline] 增量校验：程序修复改动 1/3 天（未动天沿用 check1）`——修复轮真实触发且只重算 1/3 天 |
| **N2 短段免矩阵（坐标级断言）** | 同日相邻对：短段 1 对 **matrix 键 0 个**；长段对照 9 对中 5 个有键（其余长段转公交/骑行 route 查询属预期） |
| **F5 排序** | 排序后页面存活；矩阵键增量仅 **2 个**（相邻对大量命中生成缓存，O(n×k) 生效；2-opt 零配额） |
| 字段回归 | 落库 13 条，**13/13 poiId/category/adcode 全带** |
| 地图回归（b0c 口径） | `solid=10 dotted=0 rows=13`——B2-4 改方式判定后实线照常 |
| B2-7 / B2-6 / B2-5 | 代码就绪；本轮无 429/空响应未触发重试、缓存命中量级待 usage/控制台核验、memo 行为不变（0 error） |

spec 与 checklist：`.trae/specs/batch2-matrix-token-efficiency/`。
截图：`%TEMP%\trae-map-probe\b2-01-draft.png` / `b2-02-sorted.png` / `b2-03-map.png`。

### 二、过程中发现的问题

1. **全冷口径 168s 的解读**：清掉矩阵/路线/池后首跑必然慢于缓存口径（批次 1 的 80s），两者不可直比；矩阵 24 键全是新拉。真正的对比基准需旧代码同口径跑一轮（会消耗等量配额），按「不浪费额度」原则未做，改用结构性证据（短段零键 + F1 日志 + 排序增量 2）。
2. **F5 的矩阵量级在 n≤5 时不占优**：O(n×k=2) 在 n=5 时 12 对 vs 旧 O(n²/2) 10 对（持平略高），n≥7 起才下降——本轮排序实际仅新增 2 键（其余全部命中生成阶段缓存，72h 键共享正是设计意图）；2-opt 的质量收益独立于矩阵量级，是本项的另一半价值。
3. **对照组长段并非全部有键**：长段步行矩阵 >25min 会转公交/骑行 route 查询（`route:` 键），不落 `matrix:walking` 键——断言口径按「短段必须零键」设计，长段键数仅作参考对照。

### 三、未来开发需要注意的点

1. **批次 3 的闸门仍未开**：hy3 默认思考行为 + `streamText + tools` 两项控制台实测未做（工具调用可用性影响未来能力储备评估，详见复核文档 §4.6 / §6）——若要做，用开发者工具控制台最小化实测即可，不动代码。
2. **B2-6 缓存命中量级核验**：下次控制台查看 token 用量时留意同城市二次生成的输入 token 下降（DeepSeek 厂商侧自动缓存；`prompt_cache_hit_tokens` 若 usage 暴露可直接读）。
3. **2-opt 维护约束**：`twoOptImproveOrder` 是开放路径版本（不回环）；若未来加入「回到起点」的闭环需求（如一日循环线），需改闭环 2-opt（边集合含尾首边）。
4. **增量校验的合并语义**：`structured` 增量合并以「改动天以新结果为准、未动天沿用 check1」实现；若未来在 runGeoCheck 增加跨天规则（如 R6 总量约束），增量合并需同步扩展。
5. **测试行程残留**：批次2验证行程 `981be1866b0d668f0047a11d6e781cad`（已写入 13 条）；三批累计 4 条测试行程在开发环境首页可见，如需清理可按标题删除。

---

## 批次 3 · 2026-11-30（前置实测 + 骨架 A/B；实验代码已全部回退）

### 一、已完成的内容

零产品代码变更的实验批次（探针经 automator evaluate 直调 `wx.cloud.extend.AI`；A/B 用临时开关、跑完回退并重建）。

**探针结论（verify-b3-probe.js / probe2.js，8+5 次 LLM 小调用）**：

| # | 结论 |
|---|---|
| 工具调用 | **体验模型当前不可用（实证归因）**：`streamText + tools` 下模型**确实发出 tool_call**（onToolEvent 触发、原始事件含 tool_call 痕迹），但 **SDK 的 autoExecute 不执行 fn**（0 次）、结果不回填、流终止无最终文本——功能断在 SDK 回环；`generateText + tools`（node-sdk 文档形态）网关 `400002 tools[0].type invalid`（与项目 11-25 实测一致）。结论：官方文档口径与实现的差异在 SDK 自动执行层，非模型能力 |
| hy3 默认思考 | **开启**（`reasoning_content` + `reasoning_tokens:25`；两页文档口径冲突裁决：新版正确） |
| deepseek 意外发现 | **推翻优化计划 §1.2 前提**：`deepseek-v4.1-flash` 本身即思考模型（reasoning_tokens=219、完整中文推理链）——"指令模型/快思考"的判断在 API 层不成立；且 **`reasoning_effort:'low'` 对它生效**（219→161，-26%）；hy3+low 反而更啰嗦（250，单样本） |
| 可观测性 | `usage` 暴露 `prompt_tokens_details.cached_tokens`——B2-6 缓存命中量级从此可观测（本轮均 0） |

**A/B（verify-b3-ab.js，双臂各一次完整生成）**——原「hy3+low vs deepseek（快思考）」前提被推翻后重构为 **deepseek + 骨架 effort:low** 实验：

| 臂 | 总耗时 | 丢弃未知 ID | 可达性校验 | 修复轮 |
|---|---|---|---|---|
| A（现行默认思考） | 102s | 0 | 4→2 | 程序 2/3 天 + 模型 1/1 天（增量日志均触发） |
| B（骨架 effort:low） | **90s（-12%）** | 0 | 6→0 | 同结构照常 |

方向性结论：**支持骨架环节 effort:low**（更快、终态残留违规更少、丢弃 ID 持平）；单轮样本仅方向性。**转正建议**：后续小 spec（generateOnce 加 reasoningEffort 透传 + 骨架调用传 low，约 5 行）+ 多轮样本验证；hy3 换模型方向不推荐。实验代码（generateOnce opts 三处改动）已回退并重建 weapp，代码库回到批次 2 状态。

### 二、过程中发现的问题

1. **A/B 前提坍塌的教训**：优化计划的「deepseek=快思考」判断来自早期文档口径，探针 5 分钟就推翻了它——**实验前先跑能力探针**的流程价值得到验证。
2. **automator evaluate 闭包陷阱**：A/B 脚本首跑把 `ARM` 变量写进 evaluate 回调体内（app 上下文无此标识符）——自由变量不随序列化捕获，一切外部值必须走 evaluate 参数。
3. **console 订阅不稳定**（批次 4 深挖确认）：详见批次 4。

### 三、未来开发需要注意的点

1. **工具调用议题关闭**：除非官方 SDK 升级公告（autoExecute 回环修复），不再投入；复核文档 §4.6 的「第 0 步」已由本次探针完成且结论为否，阶梯直接从「云函数受限工具」起步（触发条件不变）。
2. **effort:low 转正**若立项：注意 A/B 脚本沉淀（verify-b3-ab.js 支持 B3_ARM 环境变量双臂复用）。
3. **cached_tokens 观测**：后续控制台或 usage 断言可量化 B2-6 收益（同城市二次生成的输入缓存命中）。

---

## 批次 4 · 2026-11-30

### 一、已完成的内容

**改动文件**（4 个 + 2 个 scss；云函数无改动；另有 3 个数据库索引经 MCP 创建）：

| 文件 | 内容 |
|---|---|
| `src/utils/qqmap.ts` | **N8**：`distanceMatrix` 多终点由「静默截断」改**抛错**（防脏缓存：截断返回单元素数组会被按多终点 key 写缓存） |
| `src/utils/routematrix.ts` | **N8**：注释更正为单终点口径 |
| `src/subpackages/review/pages/map/index.tsx`(+scss) | **O1**：全览改「图标+文字」胶囊（toolBtnLabeled，最高频操作做层级强调）。**O2**：初版「默认词改景点」被实测**证伪**（qqmap keyword 按名称匹配，POI 名不含「景点」→ 0 结果）→ 终版=默认「美食」+ 结果面板**本地分类过滤 chips**（全部/景点/美食/住宿；categoryCode 前缀+category 文本双匹配）。**B4-fix**：校准态无 itemName 不再预填占位词「行程点」（原实现让快捷搜索拿占位词当关键词、必然 0 结果——本轮实测抓到的存量缺陷） |
| `src/pages/guide/view.tsx`(+scss) | **O4**：草稿态 grounded=true 点位「已验证」小标 |
| 数据库索引（MCP） | **I1** trips `memberOpenids+updatedAt desc`（listMyTrips 首页最高频查询，原单键无排序）；**I2** reminders `targetOpenids`（原无索引做集合扫描）；**I3** votes `tripId+planBId`——`listIndexes` 权威口径确认三个均已生效（最终一致构建，checkIndex 有缓存问题不可信） |

**核验结果**（verify-b4.js + verify-b4-final.js + 4 个诊断脚本；全程 0 console error）：

| 项 | 结果 |
|---|---|
| build / tsc | 双构建 exit=0；tsc **107** 基线零新增（含 B4-fix 后复建） |
| O1 | PASS：「全览」文字标签渲染；截图 b4-02/04 |
| O4 | PASS：草稿态「已验证」标签元素 **14 个**（元素级断言；两轮生成 grounded 12/12、14/14——guide_history 复核）；截图 b4-01 |
| O2 | PASS（两轮迭代）：终版附近1000米默认美食出 **10 行** + 过滤 chips **4 个** + 景点过滤本地生效；截图 b4-05 |
| b0c 回归 | PASS：`solid=10 dotted=0 rows=13`（N8/O2 改动不影响主链路） |
| I1~I3 | 三索引创建成功并经 listIndexes 确认生效 |

### 二、过程中发现的问题

1. **「默认词改景点」的证伪链**（本轮最有价值的教训）：审查报告建议的方案 A 被 10 分钟实测推翻——qqmap 的 keyword 是**名称匹配**而非分类语义（「美食」能命中大量店名、「景点」几乎不存在于 POI 名）。改走方案 B（本地分类过滤）落地。**产品侧的经验：搜索默认词要选名称高频词，分类意图走 filter/chips**。
2. **B4-fix 存量缺陷**（三份文档都没发现）：校准态无 itemName 时预填占位词「行程点」→ 快捷搜索必败。诊断手法：错误对象写 `getApp()` 全局 + evaluate 读取（绕开 console 通道）——比 console 断言可靠。
3. **automator console 订阅对 map 分包页面不稳定**（guide 主包正常）：多轮诊断均收不到 map 页 console.warn（与 reLaunch 无关）；后续分包页诊断一律用「全局状态 + evaluate 读」通道。
4. **渲染树正则断言偶发失真**：O4 首轮 data() 匹配 0 次、复跑元素级 14 个——那轮 data() 恰逢 automator 超时（同轮出现 unhandledRejection timeout）。**断言升级原则：交互产物用元素查询（`$$`），静态文本用渲染树正则**。
5. **checkIndex 不可信**：索引创建成功后 checkIndex 连续报不存在（缓存/判定问题），以 `listIndexes` 为权威口径。

### 三、未来开发需要注意的点

1. **真机轮清单**（待用户真机）：多设备截图（SE/iPad/安卓长文本机）、「改目的地 debounce 重建」预热分支、O1/O2/O4 真机体验、公交实际体验、骨架 effort:low 转正的多轮样本。
2. **测试行程残留**：累计 6 条测试行程（批次0~4 各 1 + b3 双臂 2 + 诊断 1）在开发环境首页，可按标题批量删除。
3. **索引效果复核**：I1 生效后 listMyTrips 走复合索引（Ops 统计次日看控制台查询计划）；reminders 的 targetOpenids 查询从集合扫描变索引扫描。
4. **writeItineraries 批量化**维持低优先（原计划口径，未动）。
5. **截图归档已迁移**：全部截图在项目内 `E:/code/vibecoding-TraeCode/.screenshots/.tmp/`（20+ 张，批次 0~4），后续所有验证脚本输出目录已同步更新。

---

## 运维修复记录 · 2026-12-01（用户报障：reminder_scan 定时运行报错）

### 报障与根因

`reminder_scan` 定时触发报 `RangeError: Invalid time value at Date.toISOString at fireIso (index.js:21) at exports.main (index.js:201)`。

**根因**：批次 0~4 验证脚本的日期生成函数有缺陷——`getDate()+x` 不处理月末溢出，11 月 30 日建行程写出 **`startDate: '2026-11-31'`、`endDate: '2026-11-34'`**（不存在的日期），9 条测试行程全部带坏日期。V8 对这两种串行为不同：`'2026-11-31T00:00:00+08:00'` 会 **rollover 成 12-01**（合法但静默算错），`'2026-11-34T…'` 直接 **Invalid Date** → `fireIso(endDate, 20)` 的 `.toISOString()` 抛 RangeError，定时器每 5 分钟崩一轮（node -e 实测确认行为差异，与报错栈 L201 吻合）。

### 修复（cloudfunctions/reminder_scan/index.js）

1. **`toDateStr` 归一化**：正则捕获年月日 + `Date.UTC` 构造读回校验（同时拦截 rollover 与 Invalid，无时区依赖）；非法返回 `''`。
2. **`fireIso` 返回 null（不再抛错）**、`startMsOf` 返回 NaN；调用处守卫：循环开头非法日期 `continue` + `console.warn` 观测日志；`trip_end` 段双保险留守卫；`vote.deadline` NaN 天然跳过（补注释）。
3. **部署**：CloudBase MCP `updateFunctionCode`（`isWaitInstall` 等效 --r 装依赖，规避 wx-server-sdk 缺失的历史坑）+ `CodeResult: success` 确认云端代码为修复版。
4. **触发器补建**：`updateFunctionCode` 会丢定时触发器（`Triggers: []`）——`createFunctionTrigger` 重建 `scan-5min`（`0 */5 * * * * *`）并确认生效。
5. **验证**：`invokeFunction` → `InvokeResult: 0`，`{"code":0,"data":{"scannedTrips":4,"scannedVotes":2,"created":0}}`（251ms）——修复后真实环境跑通；本地单测 14 组用例全过（含闰年 2028-02-29、2026-02-30、带时间/斜杠形态、null/数字类型防御）。

### 测试数据清理（批次 0~4）

| 集合 | 删除量 | 复核 |
|---|---|---|
| trips | 9 条（批次0~4 全部测试行程，含 9 条坏日期数据） | 复查 0 残留 |
| itineraries | 42 条 | 复查 0 残留 |
| guide_history | 10 版 | 复查 0 残留 |

> MCP 多键 `$in` 删除不稳定（部分 timeout/cancelled，`executed:false` 为未执行），改逐 tripId 删除全部成功——运维批处理的可靠性口径：**分批小步 + 读回复核**。种子行程（t_chongqing/t_mohe/t_xiamen/t_kangding/t_dali/t_qinghai）未动。

### 教训

1. **测试脚本的日期生成必须走安全路径**：`new Date(Date.now() + x*86400000).toISOString().slice(0,10)`，禁止手拼 `getDate()+x`（月末溢出即产出非法日期）。
2. **测试数据要当作生产数据处理**：本轮 9 条坏日期行程直接把生产定时函数打挂 5 小时+（测试行程 status=planning 恰在扫描范围内）。测试数据若含异常形态，等同于向生产系统注入脏数据。
3. **validateGuideJson 类的输入校验应覆盖日期字段**：createTrip 云函数对 startDate/endDate 未做合法性校验（未来可加「构造 Date 有效 + 结束≥开始」的入参守卫，列为低优先）。



