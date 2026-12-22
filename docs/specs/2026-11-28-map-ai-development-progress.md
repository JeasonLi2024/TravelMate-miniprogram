# 地图服务 × AI 联合规划：阶段性完成说明

> 依据：[2026-11-28-map-ai-development-roadmap.md](./2026-11-28-map-ai-development-roadmap.md)（开发顺序）与 AGENTS.md 开发遵循 3.2（每阶段暂停、核验、汇报）。
> 本文是该任务唯一的阶段性完成说明文件，每完成一个交付批次追加一节并更新总览。
> 每阶段的 spec / tasks / checklist 在 `.trae/specs/<change-id>/`（change-id 见路线图 §5.2）。

---

## 总览

| 批次 | 阶段 | change-id | 状态 | 完成日期 |
|---|---|---|---|---|
| P0 期 | S1 矩阵解析修正 | distance-matrix-fix | ✅ 已完成并实测 | 2026-11-28 |
| P0 期 | S2 熔断细化接口×方式 | quota-breaker-per-api | ✅ 已完成并实测 | 2026-11-28 |
| P0 期 | S3 输入提示多候选 | poi-suggestion-lookup | ✅ 已完成并实测（控制台计数次日复核） | 2026-11-28 |
| 备源期 | S4 高德迁移 Web 服务 Key + 2.0 | amap-web-v5-migration | ✅ 已完成并实测 | 2026-11-28 |
| 出行方式期 | S5 / S6 | travel-style-geo-check / segment-mode-routes | ✅ 已完成并实测 | 2026-11-28 |
| 搜索与校准期 | S7 | search-adapter-calibration | ✅ 已完成并实测 | 2026-11-29 |
| AI 接地期 | S8 / S9 | grounded-candidate-pool / repair-loop-nearby | ✅ 已完成并实测 | 2026-11-29 |

---

## P0 期（S1 + S2 + S3）· 2026-11-28

### 一、已完成的内容

**改动文件**（共 6 个，全部在适配层与调用点，无云函数改动）：

| 文件 | 内容 |
|---|---|
| `src/utils/qqmap.ts` | S1：`distanceMatrix` 改 `/distance/v1/matrix`、解析 `result.rows[0].elements[i]`（秒→分钟）、`element.status=4` 按无数据、固定单对请求；S2：`requestJson` 带 `meta{api,mode}`，错误对象带 `status/api/mode`，120/5xx 退避 1 秒重试 1 次，网络超时上报冷却计数；S3：新增 `suggest()`（`/place/v1/suggestion`，api=`place.suggestion`） |
| `src/utils/geoCache.ts` | S2：熔断 v2——`quota:v2:{source}:{api}[:{mode}]:{date \| unauthorized \| permanent}`；高德按服务组（search/lbs/weather）；旧 key 惰性迁移；`handleTencentError` 决策表（121→daily、113→unauthorized、其余不熔断）；`handleAmapError`（沿用字符串匹配，S4 切 infocode）；连续 3 次超时 → 内存冷却 5 分钟；移除 `isTencentQuotaError`/`isQuotaBlocked` 旧接口 |
| `src/utils/poisearch.ts` | S2+S3：调用点切 v2（place.search / place.suggestion / amap search 组）；`poiSearch(keyword, city, context?)` 改**输入提示优先 → 消歧 → 地点搜索兜底 → 高德备源**；`cleanKeyword` 清洗 poiQuery 城市后缀；`pickCandidate` 消歧（首条包含关键词则采信排序首位，防同名同址异类误选）；`verifyGuideCoords` 增 context 并逐项排除自身坐标 |
| `src/utils/routematrix.ts` | S2：distance→`isTencentBlocked('distance', mode)`、direction→`('direction', mode)`；高德统一 `lbs` 组 |
| `src/pages/guide/generate.tsx` | S3：校验调用传入已带坐标点位作为消歧上下文 |
| `src/pages/guide/view.tsx` | S3：同上（写入前兜底校验处） |

**核验结果**：

| 项 | 结果 |
|---|---|
| `npm run build:weapp` / `build:h5` | 双双 EXIT 0（既有 webpack 警告为历史遗留） |
| `npx tsc --noEmit` | 109 个错误与基线完全一致（基线对比法确认），改动文件零新增 |
| Node 探测（对线上 API 复刻新逻辑，4 请求） | walking 矩阵 1094 米/17 分（对照路线 18 分）；驾车 26 分（对照路线 26 分）；「洪崖洞 重庆」→ 选中「重庆洪崖洞民俗风貌区[旅游景点]」，非票务代售 |
| 开发者工具实测（automator，failed=0） | ①S1：11 条 `matrix:*` 缓存写入（旧代码恒抛「缺项」从不写缓存——解析修正的直接证据），15 段 `dottedLine:false` 真实路线；②S2：注入 `quota:v2:tencent:distance:walking:{date}` 后 console 出现 4 条 walking 跳过、driving 不受影响且 matrix:driving 正常写入；旧 key 迁移日志捕获；③S3：校准流程 pendingPick=民俗风貌区 |

spec 与 checklist：`.trae/specs/distance-matrix-fix/`、`.trae/specs/quota-breaker-per-api/`、`.trae/specs/poi-suggestion-lookup/`（全部勾选并附证据）。

### 二、过程中发现的问题

1. **`build:h5` 会覆盖 `dist/` 的 weapp 产物**（两平台共用 outputRoot）。先 weapp 后 h5 会让开发者工具报「dist/ 下未找到 app.json」，模拟器 app service 完全不启动，automator 全部超时——首轮实测的阻塞根因即此。**规范：需要进开发者工具时，最后构建的必须是 weapp**。
2. **automator 的 `mp.on('console', ...)` 返回 Promise**：app service 未就绪时该订阅 30 秒超时并成为 unhandledRejection，直接退进程。需挂 `.catch`（且 race 弃不掉内部定时器），另加进程级 `unhandledRejection` 防护。
3. **cli 链修正**：`cli auto` 必须带 `--project`（否则报 project path / appid required）；DevTools 主窗口标题是项目昵称「travelmate」（找窗口别用「微信开发者工具」）；IDE 与 cli 命令链同生命周期，截图/点击/验证必须在同一条命令内完成。
4. **消歧规则修正**：原设计「首条与点位名完全一致则采信」在「洪崖洞」场景会命中同名同址的票务代售点（坐标几乎相同，距离消歧也救不了）。实现改为：**首条已包含关键词 → 采信排序首位**（腾讯把官方主 POI 排最前），精确匹配与上下文最近只作后续分支。
5. 种子行程 `t_chongqing` 的行程点已自带坐标（本次实测的载体）；`writeItineraries` 云函数对当前 openid 报「docId必须为字符串或数字」（成员校验前的 doc 读取问题），未影响验证——后续若需往种子行程写数据要先解决。
6. `getTripDetail` 的响应结构与脚本预期不符（itins=0 但地图页有点位）——脚本侧解析问题，不影响业务；S7 做校准数据流时再核对。

### 三、未来开发需要注意的点

1. **S4 前置**：需要用户提供 Web 服务 Key（控制台：IP 白名单留空、数字签名关闭）→ 先跑 A1~A14 实测（细化设计 §4.5.6）回填实测文档 §3.3，再动 `amap.ts`；换 Key 与代码迁移同一批发布。
2. **待复核**：S3 的「地点搜索计数不增加」要次日看控制台调用统计（个人版延迟 1~24 小时）。
3. **S6 前定**：骑行门槛是否按城市区分（重庆可能默认关骑行类）——路线图开放问题 4。
4. geoCache 的 v2 熔断 key 含日期，storage 中会残留过期日 key（与旧版行为一致，量级可忽略）；`clearQuotaBlocked()` 已覆盖全部已知组合供调试。
5. automator 验证脚本沉淀在仓库外 `%TEMP%\trae-map-probe\`（probe*.mjs / verify-p0.js / selfcheck*.mjs），S4 的 A1~A14 可复用其链路。

---

## 备源期（S4）· 2026-11-28

### 一、已完成的内容

- **A1~A14 实测**（新 Web 服务 Key，约 18 个请求）：结果回填实测文档 §3.3。三处实测修正了文档口径：①v5 耗时字段按方式分裂（driving/walking 仅 `cost.duration`；bicycling/electrobike 仅顶层 `duration`）；②transit 段内 `polyline` 是 `{polyline:"..."}` 包裹对象；③Web Key 带任何 SDK 标识参数即 `10009`。另确认：区县 adcode 可作 `region`（A8）、polygon 矩形两顶点简写可用（A10）、江面两点也会吸附道路算路（A13，无路线只能按空方案列表判定）、QPS=3（A14，10021 瞬时不熔断）。
- **`amap.ts` 整体重写**（新 Web Key）：`amapRequest` 直调（8s 超时、10021 系退避 500ms 重试 1 次）+ `AmapApiError`（infocode）；`amapPlaceSearch` 签名不变改 `/v5/place/text`；新增 `amapSearchPlaces`（text/around/polygon 三合一）；`amapRouteSeg`/`routePolyline` 扩 5 方式（`show_fields=cost[,polyline]`、公交 citycode 上下文、点串 unwrap）；新增 `amapCityMeta`（v3 区划，缓存 30 天）；坐标统一 6 位小数。
- **配套**：geoCache `handleAmapError` 改 infocode 查表 + 搜索日预算（120 次/日）；ratelimit 注释更新（QPS=3，limiter 保持 2/s）；constants 新增 `POI_CATEGORY_MAP` 双映射；poisearch 兜底加预算检查；routematrix `routePolyline` 增可选城市上下文（公交无 ctx 不请求高德）；map 页传 ctx；**删除 `src/libs/amap-wx.js` 与根目录 `libs/amap-wx.130.js`，旧小程序 Key 出源码**。
- **共享 `RouteMode` 类型**（geoCache 导出）：qqmap/amap/routematrix 的路线方式签名统一，ebicycling 为统一方式名（高德端点映射 electrobike），为 S6 扩方式铺路。
- **核验**：tsc 109 基线一致（零新增）；h5 → weapp 三连构建全过；devtools 端到端 failed=0——注入腾讯全源熔断后 15 段高德 v5 实线、矩阵 9 条兜底、无 10009、校准经 `/v5/place/text` 命中民俗风貌区、日预算保护触发。

### 二、过程中发现的问题

1. v5 耗时字段位置**按方式分裂**（见上），文档与三个方式的实际返回都不一样——解析必须 `cost.duration ?? duration` 双读，S6 写路段判定时要注意矩阵兜底值与路线值同源。
2. `mp.on('console')` 的 unhandledRejection 问题在 S4 验证脚本中已固化防护模式（挂 `.catch` + 进程级 handler），后续 S6/S7 验证直接复用 verify-s4.js 骨架。
3. tsc 新增 3 个类型错误的根因是「方式别名分裂」（ebicycling vs electrobike vs transit），用共享 RouteMode 解决后归零——**S6 扩方式时不要再各自定义方式类型**。

### 三、未来开发需要注意的点

1. S5 开工即可用：`amapCityMeta`（citycode）已就位；区县接地仍以腾讯 `getchildren` 为主（S5 提前实现），高德区划仅作 citycode 补充。
2. S6 开工前定：骑行门槛是否按城市区分（开放问题 4）；`decideSegmentModes` 会首次消费 `RouteMode` 全集，qqmap 源需同步扩 `distanceMatrix`（bicycling/straight）与 `routePolyline`（bicycling/ebicycling/transit 拼接）。
3. 高德搜索日预算（120/日）计数在 storage `amap:search:{date}`，S7 的 searchPlaces 调用也要走 `consumeAmapSearchBudget()`（目前只有 poiSearch 兜底路径消费）。

---

## 出行方式期（S5 + S6）· 2026-11-28

### 一、已完成的内容

**S5（travel-style-geo-check）**：
- 数据模型：`TravelStyle` / `Trip.travelStyle` / `GuideDay.area+travelSummary+geoViolations` / `GuideData.travelStyle+quality` / `DistrictInfo+CityGeoContext`；常量 `TRAVEL_STYLE_OPTIONS` + `SEGMENT_MODE_RULES`（**allowRide=true——用户决策：出行方式是推荐前/后可切换的筛选维度，不按城市硬关**）。
- 区县接地：qqmap `districtSearch`（level≤2 过滤同名干扰）+ `districtChildren`；amap `amapCityMeta`（citycode+center）；poisearch `fetchCityDistricts`（30 天缓存，高德备源）。
- cloudai：骨架提示词注入区县表 + 出行方式硬约束（区县表选 area、相邻区县 15/40 公里、远郊限制）；area 按 dayIndex 从骨架回填分天结果。
- `geoCheck.ts`（新）：R1/R3/R2/R4/R5 校验 + 最近邻重排；S6 起 R1/R3/R4 摘要走 `decideSegmentModes` 完整路段判定，R5 保持近似矩阵。
- UI/云函数：create/generate 出行方式 chips；trips `createTrip` 写入 travelStyle（**已部署**）；view 天卡片渲染区县名 + 移动摘要 + 违规建议。

**S6（segment-mode-routes）**：
- qqmap `routePolyline` 扩 bicycling/ebicycling/transit（transit 无整体点串→按 step 独立差分拼接 + `RoutePath.transit.lines` 换乘摘要）；`distanceMatrix` 扩 bicycling（**straight 由本地 haversine 替代，零请求**——实测 T3 straight 无 duration，语义等价）。
- routematrix `decideSegmentModes`：非自驾 步行≤25 分→骑行类≤25 分→公交；自驾 <300 米步行→驾车；缺数据直线估算 estimated；alt 备选；`SEGMENT_MODE_LABEL`；共享 `RouteMode`。
- 地图页：routePairs 移除直线 3km 阈值；方式判定 effect（style 键控）驱动路线 worker；顶部出行方式切换条；路段线型按方式（主色/强调色 + 驾车加粗）；列表行方式图标 + 公交换乘线路名；icons 增补 bike/bus。
- geoCheck/验证脚本沉淀：verify-s5.js（全流程生成验证）、verify-s6.js（方式判定+切换）。

**核验**：tsc 107（低于 109 基线）；devtools 两轮 failed=0——
- S5：createTrip travelStyle 落库；完整生成流程（骨架区县接地：渝中/南岸/沙坪坝各一天）；geoCheck 执行（历史轮次 R5 自动重排 82→61 / 51→29 分钟）；草稿页区县名 + 「当日移动约 N 分钟」渲染。
- S6：同日路段判出**步行/电动车/公交**三种方式（核心验收：不再只有步行/驾车）；15 段实线；切自驾后选中态切换 + 「驾车 N 分」渲染。

### 二、过程中发现的问题

1. **area 回填 bug**：最初把骨架 area 匹配放在分天结果上（那里没有 area 字段），草稿区县名不渲染——正确做法是按 dayIndex 从 `skeleton.dayThemes` 回填。S8 候选池选点式生成时同样注意骨架/分天字段的归属层。
2. **测试残留跨轮次污染**：S4-D 注入的 `amap:search:{date}=120` 与 permanent 熔断 key 未被 S4 脚本结尾清理（清理正则只覆盖 `quota:` 前缀），导致 S5 首轮 0/17 坐标（三源全部被跳过）。**后续验证脚本统一在开头 dump+清理 `/^quota/` 与 `/^amap:search/`**（verify-s5/s6 已内置）。
3. **CSS Modules + automator 选择器**：类名保留原名但 `[class*="modeChip"]` 会把 `modeChipTextOn` 等 Text 叶子一起匹配——tap 前必须按 class 过滤出容器（`modeChip` 且不含 `Text`），否则 tap 到文本等于点了错误的 chip。
4. **云函数部署**：code-only 部署会清掉远端 node_modules（-504002 wx-server-sdk 缺失），必须 `--r`；「Updating 状态」需等 2~3 分钟重试。
5. `build:h5` 覆盖 dist 的坑再次确认：验证前 weapp 必须最后构建（本轮已固化为三连构建顺序 h5→weapp）。
6. 直线 2.3km/步行 6.7km 的误判案例在重庆样例中自然出现：同日多段被判电动车/公交——旧「直线 3km」阈值逻辑已从 routePairs 移除。

### 三、未来开发需要注意的点

1. **S7（搜索与校准期）**：`searchPlaces`/`suggest`/`districtChildren` 双源整理（districtChildren S5 已实现，只做双源对等路由）；校准搜索框多候选；高德搜索日预算要接入 searchPlaces 消费路径。
2. **S8/S9**：候选池复用 S5 的工作流状态与区县接地；修复闭环（替换/剔除）目前只有 R5 重排，S9 补 LLM 修复轮；`aiGuideRefine` 的结果也要走 geoCheck（只校验被修改的天）。
3. 地图页「顺路优化」仍是直线最近邻（S9 改为矩阵时长）；`alt` 备选方式数据已产出但 UI 未展示（可在路段详情里加「驾车 X 分 / 步行 Y 分」双 chip）。
4. 真机轮待办：openMapApp 导航、公交实际体验、行程中切换方式的低端机性能。

---

## 搜索与校准期（S7）· 2026-11-29

### 一、已完成的内容

- **统一搜索 API**（poisearch）：`suggest`（腾讯输入提示 6,000/日 ↔ 高德 inputtips，双源路由）与 `searchPlaces`（腾讯三类 boundary ↔ amapSearchPlaces，district 本地过滤）；qqmap `searchPlaces`（boundary/filter/`page_index` 分页/category_code）；amap `amapSuggest`；统一 `SearchCandidate` 结构。
- **校准态改造**（map/index.tsx）：旧「进入即搜单候选」移除；改为「预填点位名 → 防抖 300ms 输入提示下拉（≤8 条）→ 搜索按钮/键盘确认 → 多候选列表（名称/地址/区县/分类/距离）→ 点选聚焦 FOCUS_SCALE + 确认卡 → 回传 `{lat,lng,poiId,title}`」；空白点选与 POI 点选零请求兜底保留；双源失败面板提示「搜索暂不可用，请在地图上点选」。
- **回写链路**：view.tsx `pickOnMap` 接收 poiId/title，回写 `poiId` 与 `poiQuery`=规范 title；types `GuideItem.poiId` / `ItineraryItem.poiId`；trips 云函数 `writeItineraries` 透传 poiId（**已 --r 部署**）——S8 候选池的接地标记有了承载字段。
- **核验**：tsc 107 基线一致；h5→weapp 双构建通过；devtools failed=0——①预填+下拉候选（腾讯 suggestion）②选中→确认卡→确认链路 emit `{lat,lng,poiId,title}` 并 navigateBack ③注入腾讯熔断后高德 inputtips 接管（解放碑候选）④注入预算耗尽后双源失败提示点选。

### 二、过程中发现的问题

1. **预填 suggest 时机**：初次实现 300ms 即触发，但此时 trip 还是 null，请求被 `if (!trip) return` 吞掉且不再重试——effect 依赖补 `trip`（trip 到达后重触发）。凡依赖异步加载状态的自动触发都要考虑「状态未就绪即静默跳过」的重放。
2. **automator 原生 Input 元素**：`.$('.calInput')` 与 `.$('[class*="calInput"]')` 都匹配不到原生 `<input>`，但 `.$('input')` 标签选择器可用；而 View 容器用 `[class*=...]` 正常。另外确认按钮 tap 后 navigateBack 是**成功证据**（channel 存在且 emit 完成），不要把「页面已返回」误判为失败。
3. 旧 `poiSearch` 单候选路径在地图页已无消费者（校准不再用它），poiSearch 保留给 verifyGuideCoords。

### 三、未来开发需要注意的点

1. **S8**：候选池直接复用 `suggest`（区级 region+filter）+ `searchPlaces` 兜底；`poiId` 字段已贯通 GuideItem → 云函数 → ItineraryItem，候选池选点式生成的接地标记即写此字段；输入提示路径的高德预算消费已在 suggest 内（AI 批量时注意预算闸门生效后 suggest 会失败 → 候选池走地点搜索兜底）。
2. `MapContext.getRegion`（视野内矩形搜索）仍待开发者工具验证（S9 前置），接口已就绪。
3. 校准确认卡的确认按钮元素在 automator 中可匹配（pickPrimary），回传断言以「navigateBack 完成」为准。

---

## AI 接地期（S8 + S9）· 2026-11-29

### 一、已完成的内容

**S8（grounded-candidate-pool，候选池选点式生成）**：

| 文件 | 内容 |
|---|---|
| `src/utils/candidatePool.ts`（新） | `buildCandidatePool`：核心区县（≤30km 取前 6）× 类别（sight/food）各一次 suggest（filter 透传），≤12 请求；单桶 <5 → `searchPlaces(region(adcode,2)+filter)` 兜底；缓存 `cand:{city}:v1` 7 天（enough 才写）；去重/剔无坐标/≤150；景点 <30 → `enough=false` 回退；`poolFind`/`poolPickAlternatives`（同区县同类替换/补位） |
| `src/utils/poisearch.ts` | suggest 透传 filter/region；searchPlaces 透传 adcode（region(adcode,2)）/filter（腾讯 filter ↔ 高德 POI_CATEGORY_MAP 反查 types）/viewport（腾讯 rectangle ↔ 高德 polygon 左上\|右下） |
| `src/services/cloudai.ts` | `generateGroundedSkeleton`：候选精简列表（id\|名称\|分类\|区县）+ 骨架与选点**合并 1 次 LLM**（提示词只允许池内 poiId）；sanitize 未知 ID 丢弃、每日 <3 同区县候选补齐、indoorBackup 校验；失败重试 1 次，仍失败抛错回退。`generateGroundedDayPlan`：只引用当日 poiId，程序回填名称/坐标/category/adcode/grounded=true；仅 poiName 的新增餐食 grounded=false（poiQuery=名称+目的地，事后 poiSearch 补坐标）。`aiGuide` 重写：pool.enough → 接地链路 → repairPipeline；不足/异常 → 自由链路；均失败 legacyFullGuide |
| `src/types` + 云函数 | GuideItem/ItineraryItem 增加 poiId/category/adcode/grounded；trips `writeItineraries` 透传（**已 --r 部署**） |

**S9（repair-loop-nearby，修复闭环 + 周边/视野搜索 + 顺路矩阵化）**：

| 文件 | 内容 |
|---|---|
| `src/utils/geoCheck.ts` | GeoViolation 增加 segIndex/farIndex（R1 超限路段与较远端点、R3 最远点）、GeoCheckResult 增加 structured；导出 `nearestNeighborOrderByMatrix`（矩阵时长最近邻，失败直线估算） |
| `src/services/cloudai.ts` | `programRepair`（R1 从后往前同区县同类替换较远端点 / R3 剔除最远点保留 ≥3 / <3 补位；RepairLog 全程留痕）→ `generateRepairDayPlan`（模型修复：违规日并行 ≤5，输入当日计划+结构化违规+同区县候选）→ `repairPipeline`（check1 → 程序修复 → check2 → 模型轮 → check3，合计 ≤2 轮，quality.notes 含修复说明）；`aiGuideRefine` 只对被修改的天走校验；aiGuide `onStage` 真实阶段回调 |
| `src/pages/guide/generate.tsx` | stageText 状态接入 LoadingMask（真实阶段提示替代固定文案） |
| `src/pages/guide/view.tsx` | sortByRoute 改矩阵 NN（travelStyle 键控）；草稿页渲染 quality（「可达性校验：X → Y 处不合理」+ notes 修复说明）；EditItem 加 poiId |
| `src/subpackages/review/pages/map/index.tsx` + scss | optimizeRoute 改矩阵 NN；校准面板「附近1000米」（未聚焦时 fallback 行程首点/目的地中心，orderByDistance）与「视野内找」（getRegion try/catch → 行程点包围盒外扩 20%）chips；calQuick 系列 token 字面量样式 |

**核验结果**（tsc 107 基线零新增；h5→weapp 双构建通过；devtools automator 实测 verify-s8s9.js + verify-s8s9-fix2.js 补测）：

| 项 | 结果 |
|---|---|
| S8 候选池 | PASS——`[candPool] 重庆: 80 候选（景点 40，enough=true），请求 12 次`（≤12 预算整） |
| S8 骨架选点 | PASS——`[groundedSkeleton] ok: 3 天，丢弃未知 ID 0 个`（骨架+选点合并 1 次 LLM） |
| S8 缓存命中 | PASS——第二次重庆生成 `[candPool] 缓存命中: 80 个候选`（零地点搜索消耗） |
| S8 坐标/poiId 100% | PASS——guide_history 全量断言 15/15 带坐标、grounded 15/15 带 poiId |
| S8 落库字段 | PASS（复测）——「确认写入行程」后 getTrip.itineraries 14/14 全字段：poiId 14、category 14、adcode 14、grounded=true 14、坐标 14（首轮丢字段 bug 已修，见问题 2） |
| S9 修复闭环 | PASS——quality「违规 2 → 0」（自动修复后归零），草稿页渲染「可达性校验：2 → 0」 |
| S9 顺路排序（矩阵 NN） | PASS——排序后页面存活、无异常日志 |
| S9 阶段提示 | PASS——采样到 4 段真实阶段文案：「正在做骨架与选点… → 正在并行编排每日行程… → 正在校验可达性… → 正在自动修复可达性问题…」 |
| S9 附近/视野内搜索 | PASS（复测）——附近1000米出 10 行候选、距离 [21,34,34,41,44,46,62,64,65,66] 严格升序（fallback 圆心=行程首点生效）；视野内找出 10 行候选 |
| S8 降级回退 | PASS——成都双源熔断注入后回退自由链路，62s 出攻略（宽窄巷子/太古里等点位名合理） |

### 二、过程中发现的问题

1. **automator 断言两坑（本轮最大的教训）**：①Taro React 页面 `page.data()` 不按 useState 键名暴露状态——`days`/`stageText` 直接取键全部为空，但渲染树文本（data 字符串）与「可达性校验」正则可正常断言；结构化数据改从 `guide_history` 文档断言（生成时 saveGuideHistory 落了完整 guide JSON）。②云函数写入的文档不带 `_openid`（writeItineraries 只写业务字段），客户端直查 `itineraries` 被「仅创建者可读写」权限过滤恒为 `[]`——落库断言改走 `callFunction getTrip`（`trip.itineraries`，即应用真实读取路径）。
2. **UI 草稿态映射丢接地字段（实测抓到的产品 bug）**：`guideToEditDays` 与草稿初始化的 EditItem 映射只拷贝旧字段，poiId/category/adcode/grounded 全部丢弃 → 「确认写入行程」落库的文档 poiId 全空、grounded 全为默认 true（guide_history 里的原始 guide 却字段齐全，对比即定位）。已修：EditItem 补 category/adcode/grounded，两处映射与只读视图透传，手动加点显式 grounded=false（语义：用户手填非候选池接地）。
3. **「附近1000米」圆心缺口**：runNearby 原实现圆心完全依赖 `view`（聚焦点），校准态未点选任何候选时 `view=null` → near 缺失退化为城市级关键字搜索（0 候选且无距离语义）——已补 fallback（行程首点 → 目的地中心），与 roadmap「以当日区域中心、住宿或定位为圆心」对齐。
4. **programRepair 端点推算 bug（自查发现）**：`otherIdx`（替换时的对侧端点）原写法两个分支都取错（farIndex===segIndex 时应取 segIndex+1，否则应取 segIndex），已修正并加注释。
5. 降级演练的注入要「三键齐发」：tencent place.suggestion/place.search permanent + `amap:search:{date}=120`（amapSuggest 也受搜索预算闸控制）；只注入腾讯时高德会接管导致候选池仍可构建。
6. S7 遗留的注入 key 在本轮开头清理时被发现（quota:v2:tencent:place.suggestion/search:permanent + amap:search）——再次印证「脚本开头 dump+清理」规范的必要性。
7. **map 页 tap「不触发」是测量伪影（probe2~4 假失败）**：地图页 `page.data()` 返回的是渲染树（`root.cn` 模板节点，文本在 `v` 字段），状态键（calSearching/calCandidates/calFailed）根本不存在——tap 验证与候选读取全部读到 undefined，误判为「handler 未触发」。probe5 用 calItem 对照 tap（确认卡弹出）证明 tap 派发正常。修正口径：tap 后直接数渲染树中 `calItemTitle` 行数、提取 calItemSub 尾缀「· N米」断言距离升序。**距离提取要排除两类噪音：chip 文案「附近1000米」与地址中的「N米」，用「· N米」模式。**

### 三、未来开发需要注意的点

1. **LLM 输出方差**：接地链路的每日点位数 4~6 由提示词约束，LLM 可能少给——sanitize 补齐逻辑已兜底；`budgetSummary`/`tips` 同样做了程序回填。
2. **候选池缓存与降级演练冲突**：验证回退链路时不能用有缓存的城市（缓存命中会绕过搜索直接构建池成功）——降级演练换城市（本轮用成都）。
3. **修复闭环的矩阵消耗**：repairPipeline 每轮 runGeoCheck 全量重算路段（矩阵单对 × 72h 缓存）；3 天攻略两轮校验 + 程序修复 ≈ 40~60 对，量级可接受但注意与地图页共用每日配额。
4. **writeItineraries 文档无 `_openid`**：产品读取走 getTrip 云函数无影响；若未来要做客户端直查行程（如收藏视图），需给文档补 `_openid`。
5. 「视野内找」的 `getRegion` 在开发者工具的可用性仍以 try/catch + 包围盒兜底；真机轮再确认。
6. 顺路排序的矩阵 NN 是 O(n²) 次查询（每步对剩余候选逐一查耗时）——单日点位 ≤8 时约 36 对，72h 缓存下重排成本可控；点位更多时考虑先粗筛。
