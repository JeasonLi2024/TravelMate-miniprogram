# 地图服务能力细化设计（出行方式 × 矩阵 / 路线 / 搜索 × 接口级熔断）

> 日期：2026-11-27 · 状态：**设计稿 · 待评审（未实施，未改任何代码）**
> 上游文档：[2026-11-24-map-weather-design.md](./2026-11-24-map-weather-design.md)、[2026-11-27-map-service-optimization-design.md](./2026-11-27-map-service-optimization-design.md)（上一轮优化，已实施）
> 姊妹文档：[2026-11-27-ai-map-joint-planning-design.md](./2026-11-27-ai-map-joint-planning-design.md)（AI × 地图联合规划）
> 配套实测：[2026-11-28-map-api-call-reference.md](./2026-11-28-map-api-call-reference.md)（全部接口的调用规范与实测记录，P1~P20）
> 参考文档：
> - 腾讯位置服务 WebService：[距离矩阵](https://lbs.qq.com/service/webService/webServiceGuide/route/webServiceMatrix)、[路径规划](https://lbs.qq.com/service/webService/webServiceGuide/route/webServiceRoute)、[地点搜索](https://lbs.qq.com/service/webService/webServiceGuide/search/webServiceSearch)、[关键词输入提示](https://lbs.qq.com/service/webService/webServiceGuide/webServiceSuggestion)、[行政区划](https://lbs.qq.com/service/webService/webServiceGuide/webServiceDistrict)、[POI 分类](https://lbs.qq.com/service/webService/webServiceGuide/webServiceAppendix)、[状态码](https://lbs.qq.com/service/webService/webServiceGuide/status)、[配额说明](https://lbs.qq.com/quotaImprove)
> - 高德：[微信小程序插件 SDK 参考](https://lbs.amap.com/api/wx/reference/core)、[地点搜索](https://lbs.amap.com/api/wx/guide/get-data/poi)、[路线规划](https://lbs.amap.com/api/wx/guide/route/route)、[路径规划 2.0](https://lbs.amap.com/api/webservice/guide/api/newroute)、[搜索 POI 2.0](https://lbs.amap.com/api/webservice/guide/api-advanced/newpoisearch)、[错误码](https://lbs.amap.com/api/webservice/guide/tools/info)、[配额与定价](https://lbs.amap.com/upgrade)
>
> 证据口径：标「已实测」的结论来自两轮用项目现有 Key 做的只读请求——11-27 的 17 个（T1~T15，见文末附录 A）与 11-28 的 20 个（P1~P20，见配套实测文档）；标「文档」的结论来自上述官方页面；标「控制台」的结论来自 2026-11-28 的账户额度截图；其余标「未实测」。
> 修订：2026-11-28 确认账户类型为个人开发者；距离矩阵按方式独立分配额度与并发（各 6,000 次/日 + 5 并发）；电动车矩阵无法开通；骑行矩阵与骑行路线实测可用；输入提示支持区级 region 与分类 filter（候选发现可走输入提示）；高德骑行路线结构实测为 `paths[].rides[]`。
> 修订：2026-11-28 增补 §4.5「高德新接口迁移」（Web 服务 Key · 路径规划 2.0 · 搜索 POI 2.0），§5.2、§5.3、§5.4、§5.7、§6、§7、§8 同步更新。该部分为文档口径，尚未用 Web 服务 Key 实测。

---

## 0. 结论速览

| # | 结论 | 证据 |
|---|---|---|
| 1 | **距离矩阵响应解析有缺陷（P0）**：真实响应是 `result.rows[i].elements[j]`，代码读的是 `result.elements`，恒为空。现网「另一出行方式耗时」全部静默退回直线估算，界面看不出来 | 已实测（T3、T13）+ 代码 |
| 2 | **腾讯配额按「接口 × 方式」独立计量**：控制台对驾车、骑行、步行、直线四个距离矩阵分别分配额度（各 6,000 次/日、5 并发）、分别统计；实测同一分钟内步行矩阵返回 121（当日耗尽），驾车矩阵与直线矩阵正常，电动车矩阵返回 113（无法开通） | 控制台截图 + 配额文档 + 已实测（T1、T2、T3、T13） |
| 3 | 因此熔断粒度必须细到「key + 接口 + 方式」，且 121（当日耗尽）与 113（未授权）要用不同的恢复策略 | 由 #2 推出 |
| 4 | 距离矩阵按「计算次数」计量而非请求数，合并请求不省配额；**并发量也按每秒计算的对数计**（个人开发者 5），一次「1 起点 → 10 终点」的请求就是 10 的并发，会超并发被限流。因此矩阵只能用单对请求 | 文档（距离矩阵页）+ 控制台截图；超限时的具体表现未实测 |
| 5 | **个人开发者的地点搜索只有 200 次/日，输入提示有 6,000 次/日**。「名称找坐标」应首选输入提示，地点搜索只留给周边 / 矩形 / 按距离排序的场景 | 文档（配额页）；输入提示可用已实测（T8） |
| 6 | 出行方式采用「行程级两派（自驾 / 非自驾）+ 路段级按实际路线时长自动细分」，取代现有「直线 3km」阈值 | 设计 |
| 7 | 电动车：腾讯**矩阵**的 `ebicycling` 无法开通（已确认），但**路线**的 `ebicycling` 可用。方案定稿：用骑行矩阵做判定、用电动车路线画线 | 已实测（T2、T5）+ 已确认 |
| 8 | 公交路线没有整体 `polyline`，点串分散在各 `steps[].polyline`，需要拼接；`duration` 单位是分钟 | 已实测（T4）+ 文档 |
| 9 | 高德 SDK 只暴露 15 个方法，但带小程序公共参数直调即可补齐：关键字 / 类型搜索、周边搜索（含 radius 与分页）、驾车 / 步行 / 公交 / 骑行路线、距离测量、电动车路线全部可用；骑行路线结构实测为 `route.paths[].rides[]` | 已实测（T10'、T12、T14、T15、P13~P20） |
| 10 | **输入提示支持区级 region 与分类 filter（名称与编码等效）**——AI 候选池与校准候选可以走输入提示（6,000 次/日），不再占用地点搜索（200 次/日）额度；区县级限定用 `region(adcode,2)` 的地点搜索仍可用，二者互补 | 已实测（P7、P9、P10、P11） |
| 11 | **高德侧迁移到 Web 服务 Key 与 2.0 接口后，备源能力才能与主源对等**：路线 5 种方式、区域 / 周边 / 矩形 / 分类搜索全部由 `/v5/direction/*` 与 `/v5/place/*` 承担；高德没有的能力分别用「逐对路线耗时」（替代矩阵）、「本地计算」（替代直线距离）、「不接入」（输入提示）解决。三个要点：耗时与点串必须 `show_fields=cost,polyline` 才返回；公交 `city1` 只接受 citycode；高德搜索月配额只有 5,000 次，备源要设日预算 | 文档（路径规划 2.0、搜索 POI 2.0）+ 已实测（T15、P18、P19）；Web 服务 Key 未实测 |

---

## 1. 背景与目标

上一轮优化（`2026-11-27-map-service-optimization-design.md`）落地了双源适配层、真实路线、缓存与熔断。本轮针对实际使用中暴露的问题做细化：

1. 距离矩阵与路径规划要按真实出行方式选择 `mode`，而不是只有步行 / 驾车两档；
2. 周边搜索、城市 / 区域搜索、矩形范围搜索要有明确的落地场景；
3. 高德走的是微信小程序插件，能力与主源不对等，需要摸清边界并补齐关键项；
4. 熔断现在是 Key 级，一个接口 121 会把还有额度的接口一起切走；
5. 路段出行方式按直线距离判定不可靠（实测相邻两点直线 2.3km，步行路线 6.7km、88 分钟）；
6. 校准体验要升级为地图内搜索框 + 多候选可选。

**不在本文范围**：AI 如何利用这些能力做地理合理的规划（见姊妹文档）、任何代码实施。

---

## 2. 现状盘点（代码实证）

### 2.1 适配层

| 模块 | 现状 | 位置 |
|---|---|---|
| 腾讯源 | `distanceMatrix(mode: walking \| driving)` → `/ws/distance/v1/`；`placeSearch` → `/place/v1/search/`（`boundary=region(city,0)`、`page_size=1`、`page=1`，只取第一条）；`routePolyline(mode: walking \| driving)` → `/direction/v1/{mode}/`，前向差分解压 | [qqmap.ts](../../../src/utils/qqmap.ts) L59-L80、L94-L114、L122-L150 |
| 高德源 | 官方 `amap-wx.js` 薄封装：`amapPlaceSearch`（`getInputtips`）、`amapRouteSeg`、`routePolyline`（仅步行 / 驾车）；`sdkCall` 用 8 秒超时兜底 | [amap.ts](../../../src/utils/amap.ts) L35-L57、L66-L104、L117-L179 |
| SDK 能力 | 共 15 个方法，项目只用了 `getInputtips`、`getDrivingRoute`、`getWalkingRoute` 三个。`getTransitRoute`、`getRidingRoute`、`getPoiAround` 未接入 | [amap-wx.js](../../../src/libs/amap-wx.js) L2-L31 |
| 统一入口 | `poiSearch`（单候选）、`verifyGuideCoords`（4 并发、800 米）；`distanceMatrix`、`routePolyline`（双源失败返回 null） | [poisearch.ts](../../../src/utils/poisearch.ts)、[routematrix.ts](../../../src/utils/routematrix.ts) |
| 熔断 | **源级**：`quota:{source}:{yyyyMMdd}`。`isQuotaBlocked('tencent')` 不区分接口 | [geoCache.ts](../../../src/utils/geoCache.ts) L78-L92；routematrix.ts L55-L79、L114-L133；poisearch.ts L50-L78 |
| 缓存与限速 | 坐标 24 小时、路线与矩阵 72 小时、负缓存 24 小时；腾讯 4 次/秒、高德 2 次/秒 | geoCache.ts、[ratelimit.ts](../../../src/utils/ratelimit.ts) |

### 2.2 地图页

文件：[map/index.tsx](../../../src/subpackages/review/pages/map/index.tsx)

- 路段单元 `routePairs`：同一天内相邻点顺次相连，直线小于 20 米跳过；**出行方式 = 直线距离大于 3000 米取驾车，否则步行**（L436-L468，判定在 L464）。
- 耗时：先取该方式真实路线自带的距离与时长；仅直线 ≥ 1500 米时再补查另一方式（L562-L574）；失败静默回退直线估算（步行 80 米/分钟、驾车 500 米/分钟，L523-L538）。
- 路线文案只有「步行 / 驾车 N 分」（L611-L615）。
- 「顺路优化」按天用直线最近邻重排后调用 `tripApi.reorderItinerary`（L890-L930）。
- 校准：进入即按点位名搜**单个**候选并定位（L954-L973）；地图空白点选、POI 点选（L1005-L1029）；确认后经事件通道回传（L982-L1003）。**没有搜索框，没有候选列表**。

### 2.3 调用方

| 调用方 | 用到的能力 |
|---|---|
| [guide/generate.tsx](../../../src/pages/guide/generate.tsx) L82 | `verifyGuideCoords`（攻略生成后补坐标） |
| [guide/view.tsx](../../../src/pages/guide/view.tsx) L265-L297、L343-L377、L409-L427 | 地图点选校准、顺路排序（直线最近邻）、写入前补坐标 |
| map/index.tsx | `routePolyline`、`distanceMatrix`、`poiSearch` |

### 2.4 问题清单

| 编号 | 问题 | 严重度 |
|---|---|---|
| P-1 | 距离矩阵响应解析与真实结构不符，矩阵结果从未生效 | P0 |
| P-2 | 熔断是源级，一个接口 121 拖垮整源 | P0 |
| P-3 | 名称找坐标走的是每日只有 200 次的地点搜索 | P0 |
| P-4 | 矩阵与路线只有步行、驾车，没有骑行、电动车、公交 | P1 |
| P-5 | 路段出行方式按直线 3 公里判定 | P1 |
| P-6 | 没有「出行方式」输入，系统不知道用户是否自驾 | P1 |
| P-7 | 校准没有搜索框、没有多候选；攻略点位「取第一条」有误配风险 | P1 |
| P-8 | 高德备源只接了 3 个方法，与主源不对等 | P2 |
| P-9 | 周边 / 区域 / 矩形搜索、分类过滤均未使用 | P2 |
| P-10 | 顺路优化与顺路排序用直线距离，没有按出行方式 | P2 |

---

## 3. 腾讯位置服务官方能力对照

### 3.1 距离矩阵 `/ws/distance/v1/matrix`

| 项 | 内容 | 证据 |
|---|---|---|
| `mode` | `driving` 驾车、`walking` 步行、`bicycling` 自行车、`ebicycling` 电动车、`straight` 直线 | 文档；本 Key 上 walking、driving、straight 可用，ebicycling 返回 113（已确认无法开通） |
| 计量 | **按计算次数**：每计算一对起终点计 1 次；**并发量按每秒计算的对数计**，个人开发者为 5（商业授权 625）。官方例子：10 个起点 × 10 个终点的请求在同一秒发 5 次，并发计算量为 500 次/秒 | 文档 + 控制台截图（各方式并发额度 5 / 5） |
| 规模 | 一对多 ≤ 200 个终点；多对多 from × to ≤ 625 且单侧 ≤ 50。**这是接口的格式上限，不是个人开发者能用的规模**：并发额度只有 5，一次请求超过 5 对计算就会超并发 | 文档（同页概述写「最高 25×25」，略有出入） |
| 请求 | GET 或 POST（JSON 体）；`to` 可带 `poi_id:POI ID`；驾车可 `get_toll=1` 返回过路费 | 文档 |
| 响应 | `result.rows[i].elements[j]`：`distance`（米）、`duration`（**秒**，可能不返回）、`status`（4 = 附近无路，此时距离为直线、不返回耗时） | 文档 + 已实测 |
| 约束 | 起终点附近 5 公里内没有道路会计算失败 | 文档 |

**实测对照**：

- 解放碑 → 洪崖洞：直线 917 米，驾车路线 4577 米 / 641 秒。山城单行道较多，直线距离与实际路线差距很大，这正是不能按直线距离判定出行方式的原因。
- `straight` 模式只返回 `distance`，没有 `duration`。

**与现有代码的差异（P-1）**：

```ts
// qqmap.ts L67-L73（现状）
const result = await getJson<{ elements?: { distance: number; duration: number }[][] }>(...);
const rows = result.elements || [];   // 真实响应没有这个字段
const cell = rows[0]?.[i];            // 恒为 undefined → 抛「distance matrix 缺项」
```

真实结构是 `result.rows[0].elements[i]`。地图页的 `matrixSeg` 捕获了这个异常并回退直线估算，所以功能没有报错，但「另一种方式的耗时」一直是估算值。

2026-11-28 在控制台示例中心对步行矩阵的在线测试，返回的同样是 `result.rows[].elements[]` 结构（含 `distance` 与 `duration`），与探测结论一致。

### 3.2 路径规划 `/ws/direction/v1/{方式}/`

公共参数：`key`、`from`、`to`（纬度在前）；`from_poi`、`to_poi` 可替代坐标（POI ID 优先）。起终点附近 20 公里内无道路会算路失败。

| 方式 | 距离限制 | 专有参数 | 响应要点 |
|---|---|---|---|
| `driving` | 文档未说明 | `policy`（策略四选一：`LEAST_TIME` 默认 / `PICKUP` / `TRIP` / `SHORT_DISTANCE`；偏好可多选：`REAL_TRAFFIC`、`LEAST_FEE`、`HIGHWAY_FIRST`、`AVOID_HIGHWAY`、`HIGHROAD_FIRST`、`NAV_POINT_FIRST` 等）；`waypoints` 最多 30 个；`get_mp=1` 最多三条方案；`plate_number` 限行 | `duration` **分钟**；`taxi_fare.fare`；`steps[]` |
| `walking` | 10 米 ~ 300 公里 | 无 | `steps[].type` 区分普通道路 / 过街天桥 / 地下通道 / 人行横道 |
| `bicycling` | 10 米 ~ 500 公里 | `added_fields=ferry_count` | 同步行；已实测可用（P6） |
| `ebicycling` | 文档未说明 | 同 `bicycling` | 已实测可用（T5） |
| `transit` | 文档未说明 | `policy`（`LEAST_TIME` 默认 / `LEAST_TRANSFER` / `LEAST_WALKING` / `RECOMMEND`，可叠加 `NO_SUBWAY`、`ONLY_SUBWAY`、`SUBWAY_FIRST`）；`departure_time` | **没有整体 `polyline`**，点串在各 `steps[].polyline` |

公交 `steps[]` 的 `mode` 为 `WALKING` 或 `TRANSIT`。`TRANSIT` 步骤带 `lines[]`：`vehicle`（`BUS` / `SUBWAY` / `RAIL`）、`title`、`station_count`、`running_status`（300 正常、301 可能错过末班车、302 首班车未发、303 停运）、`price`（单位分）、`geton`、`getoff`、`stations[]`。

实测（T4，解放碑 → 磁器口）：`routes[0]` 的键为 `distance`、`duration`、`duration_1m`、`price`、`bounds`、`steps`；距离 34407 米，耗时 115 分钟，5 个步骤。

实测（P4~P6，五种方式全部跑通）：driving 解放碑→李子坝 9498 米 / 26 分钟；walking 解放碑→洪崖洞 1197 米 / 18 分钟；bicycling 解放碑→李子坝 11616 米 / 61 分钟，与骑行矩阵（P2）完全一致。驾车 `routes[0]` 还带 `toll`、`taxi_fare`、`restriction`、`traffic_light_count`、`tags`。

**单位陷阱**：路线规划 `duration` 是分钟，距离矩阵 `duration` 是秒。

**相关状态码**：327 附近无公交站、328 无可达公交路线、335 不支持该城市的公交查询、377 / 378 / 379 / 384 无法规划出导航 / 步行 / 公交 / 骑行线路。

### 3.3 地点搜索与关键词输入提示

**地点搜索** `/ws/place/v1/search`（个人开发者 200 次/日）

| `boundary` | 格式 | 要点 |
|---|---|---|
| 周边 | `nearby(lat,lng,radius[,auto_extend])` | `radius` 取值 10 ~ 1000 米；`auto_extend=1`（默认）依次按 1、2、5 公里扩大到全城，`0` 不扩大；支持 `orderby=_distance` |
| 城市 / 区域 | `region(city_name[,auto_extend][,lat,lng])` | `city_name` 可以是城市名、adcode，**可精确到区县**；`auto_extend`：`0` 仅当前城市、`1`（默认）无结果自动扩大、`2` 限制在当前区县且不扩大（仅当传入区级名称或代码时有效）；可带 `lat,lng` 让泛分类词优先返回附近地点 |
| 矩形 | `rectangle(左下纬度,左下经度,右上纬度,右上经度)` | 西南角到东北角；不支持 `auto_extend` 与 `orderby` |

其他参数：`filter=category=分类名或编码`（最多 5 个，`category<>` 表示排除，`tel<>null` 表示有电话）；`added_fields=category_code`；`get_subpois=1` 返回出入口、停车场等子地点；`page_size` 最大 20（默认 10），页码参数名是 `page_index`（代码里写的 `page` 不是文档参数名，首页时不影响结果）；单次查询最多返回 200 条。

返回字段：`id`、`title`、`address`、`tel`、`category`、`category_code`、`type`（0 普通点、1 公交站、2 地铁站、3 公交线路、4 行政区划）、`location`、`_distance`（仅周边搜索或带定位点的城市搜索返回）、`ad_info{adcode,province,city,district}`。

**关键词输入提示** `/ws/place/v1/suggestion`（个人开发者 6,000 次/日）

参数：`keyword`、`region`（可到区级）、`region_fix=1` 严格限定、`location`、`filter`、`added_fields=category_code`、`address_format=short`；`page_size` 1 ~ 20 且必须与 `page_index` 同时使用。返回结构与地点搜索相近，`adcode`、`province`、`city`、`district` 是平铺字段；一个查询最多 100 条。

实测（T8，`keyword=洪崖`）：首条是「重庆洪崖洞民俗风貌区」（旅游景点），第三条是「洪崖洞」（生活服务：票务代售）。**同名不同类**，说明「取第一条」有误配风险，多候选是必要的。

实测（P9~P11，候选发现可行性）：`region=渝中区&region_fix=1` 有效（结果全部在渝中区）；`filter=category=文化场馆` 与 `filter=category=230000` 结果完全一致（count 23，全部为渝中区博物馆）。**输入提示可以承担「区级 + 分类过滤」的候选发现，额度是地点搜索的 30 倍**——AI 候选池与校准候选默认走输入提示（P0 第 3 项与候选池设计的依据）。

### 3.4 行政区划 `/ws/district/v1/getchildren` 与 `/search`

- `getchildren`：参数 `id`（父级 adcode，缺省返回省级）；`get_polygon` 可返回轮廓。返回 `id`、`name`、`fullname`、`location`（中心点）、`cidx`。实测（T9，`id=500000`）：重庆 37 个区县及中心点，`data_version` 为 20260917。这份数据可以直接约束「每一天只在哪个区县范围内活动」。
- `search`：参数 `keyword`。实测（P12，`keyword=重庆`）：返回重庆市（`id=500000`、`level=1`、中心点），**同时返回同名干扰项**（吉林「重庆街道」、洛阳「重庆路街道」，`level=4`）。调用方必须按 `level ≤ 2` 过滤或按 `fullname` 精确匹配。
- 个人开发者 6,000 次/日，且极少变化，适合长期缓存（30 天）。

### 3.5 POI 分类与项目类型映射

项目 `PoiType` 只有四类（[constants.ts](../../../src/utils/constants.ts) L75-L80）。腾讯分类是「一级 / 二级 / 三级 + 编码」，`filter=category=编码` 可直接按编码筛选。

| 项目类型 | 腾讯一级分类 | 常用二级分类（编码） |
|---|---|---|
| `sight` 景点 | 旅游景点 220000 | 风景名胜 221000、公园 221100、国家级景点 221700、纪念馆 221900、世界遗产 221600、城市广场 221500、其它旅游景点 229900 |
| `sight` 景点 | 文化场馆 230000 | 博物馆 231000、展览馆 231100、科技馆 231200、美术馆 231700 |
| `food` 美食 | 美食 100000 | 中餐厅 101000、小吃快餐 102000、茶餐厅 102700、面包甜点 102600 |
| `hotel` 住宿 | 酒店宾馆 210000 | 酒店宾馆 211000、经济型酒店 211500、青年旅社 212000、度假村 211800 |
| `transport` 交通 | 基础设施 270000 → 交通设施 271000 | 火车站 271016、长途汽车站 271019、飞机场 271020、地铁站 271014、港口码头 271015 |
| 自驾辅助 | 汽车 190000 | 停车场 191100、充电站 191014、汽车租赁 191600 |

实测（T6、T7）：`category_code` 随 `added_fields` 返回；`filter=category=美食` 生效；一级分类名「美食」「旅游景点」可直接用于过滤。实测（P8）：编码过滤 `filter=category=100000` 与 `page_index=2` 翻页均有效；`region(城市,0)` 是**整个城市**（返回含永川区点位）——「每天的点位限制在某区县」必须用区县 adcode（P7 的 `region(adcode,2)`）。

### 3.6 配额、计量与状态码

**配额（个人开发者 / 企业技术公益 / 商业授权，每日次数 / 并发）**，来源配额页：

| 服务 | 个人开发者 | 企业技术公益 | 商业授权 |
|---|---|---|---|
| 地点搜索 | 200 / 5 | 2,000 / 100 | 50,000 / 200 |
| 关键词输入提示 | 6,000 / 5 | 300,000 / 100 | 500,000 / 200 |
| 行政区划（各接口） | 6,000 / 5 | 300,000 / 100 | 500,000 / 200 |
| 路线规划（驾车、步行、骑行、公交、电动车各一行） | 各 6,000 / 5 | 各 300,000 / 100 | 各 500,000 / 200 |
| 距离矩阵（驾车、步行、骑行、直线各一行） | 各 6,000 / 5 | 各 300,000 / 100 | 各 500,000 / 625 |
| 天气 | 6,000 / 5 | 10,000 / 5 | 3,000,000 / 200 |

要点：

- 额度是**账号下全部 Key 共同分配**的；控制台统计有 1 ~ 24 小时延时。
- 路线规划每个方式单独一行，距离矩阵按 `mode` 分行。控制台「账户额度」页同样是驾车、骑行、步行、直线四行，各自分配额度、各自统计（另有货车两项，个人开发者为「-」）。按「接口 × 方式」计量这一点是确定的。
- 关于实测中的步行 121：121 的含义是「当日调用量已达上限」，次日 0 点重置，11-28 在线测试已正常。两点说明：控制台「已分配 / 总额度」显示的是额度分配比例，不是当日剩余量，当日用量要看「调用统计」；另外 T1 用的是项目代码里的旧路径 `/ws/distance/v1/`，驾车与直线用的是 `/ws/distance/v1/matrix`，「步行耗尽而其它方式正常」这条实测因此带有路径形式的混杂，独立计量的依据主要来自控制台与配额页。实施时统一改用控制台列出的 `/ws/distance/v1/matrix`。
- 距离矩阵的配额页与控制台都没有 `ebicycling` 一行，实测返回 113「此功能未被授权」，且已确认无法开通。
- 最稀缺的是**地点搜索 200 次/日**：一次攻略校验 18 ~ 21 个点位，一天只够约 10 次。这是 P-3 的根据。

**状态码处理建议**：

| 状态码 | 含义 | 处理 |
|---|---|---|
| 121 | 每日调用量达上限 | 熔断该「接口 + 方式」至次日 |
| 113 | 此功能未被授权 | 熔断该「接口 + 方式」，跨日持续 |
| 120 | 每秒请求量达上限 | 不熔断，退避 1 秒重试 1 次 |
| 110 / 111 / 112 / 190 / 199 | 来源、签名、IP、Key 配置错误 | 标记该源配置异常，当日不再请求 |
| 326 / 332 / 333 / 347 / 373 / 377 ~ 384 / 393 / 396 / 397 | 参数或数据类 | 不熔断，按「无数据」处理并降级 |
| 5xx | 后端异常 | 不熔断，重试 1 次 |

---

## 4. 高德微信小程序插件对照

### 4.1 SDK 能力

官方最新为 `AMapWX_SDK_V1.3.0`，内容与项目 [amap-wx.js](../../../src/libs/amap-wx.js) 逐字节一致，更新日志停在 2017 年的 V1.2.1。SDK **没有**关键字搜索、POI 详情、距离测量、电动车、货车方法。

| 方法 | 入参 | 实际请求 | 备注 |
|---|---|---|---|
| `getInputtips` | `keywords`、`city`、`citylimit`、`location`、`type` | `/v3/assistant/inputtips` | 无分页；部分提示无坐标 |
| `getPoiAround` | `querykeywords`、`querytypes`、`location` | `/v3/place/around` | **不透传** `radius`、分页、排序参数，全部走默认值（半径 5000 米、每页 20 条、按距离排序） |
| `getDrivingRoute` | `origin`、`destination`、`strategy`、`waypoints`（≤ 16） | `/v3/direction/driving` | `taxi_cost` 需 `extensions=all` |
| `getWalkingRoute` | `origin`、`destination` | `/v3/direction/walking` | 最大 100 公里 |
| `getTransitRoute` | `origin`、`destination`、`strategy`、`city`（必填）、`cityd` | `/v3/direction/transit/integrated` | 返回 `transits[]`，含 `walking_distance`、`segments[]` |
| `getRidingRoute` | `origin`、`destination` | `/v3/direction/riding` | 返回结构官方未说明；**已实测（P19）：`route.paths[].rides[]`**（distance / duration / action / road / instruction / polyline，经度在前），不是 steps |

另有 `getGeo`、`getRegeo`、`getWeather`、`getStaticmap` 及云图（ME）搜索方法。单位：距离米、时长**秒**；`polyline` 为 `经度,纬度;经度,纬度`（经度在前）。

**SDK 回调缺陷**：`status ≠ 1` 时才回调 `fail`；`status = 1` 但没有 `pois` / `tips` 时两个回调都不触发。这就是项目要加 8 秒超时的原因。更彻底的做法是不经 SDK 回调，自己发请求并读取 `status` 与 `infocode`。

### 4.2 直调扩展（已实测）

SDK 本身就是用「微信小程序」Key 请求 `restapi.amap.com`，并固定带上公共参数 `s=rsx`、`platform=WXJS`、`appname`、`sdkversion`、`logversion`。带上同一组参数直调 SDK 没有封装的端点，实测结果如下：

| 端点 | 结果 | 关键字段 |
|---|---|---|
| `/v3/place/text`（`keywords=洪崖洞&city=重庆&citylimit=true`） | 可用，`count=98`（T12） | `typecode`、`biz_ext{rating, open_time}`、`adname`，比输入提示丰富 |
| `/v3/place/text`（`types=110200` 风景名胜） | 可用，`count=600`（P13） | 按类型检索可用，types 与 keywords 二选一 |
| `/v3/place/around` 直调（`radius=1000` + `offset` + `sortrule=distance`） | 可用（P14） | 返回 `distance`（米）、`biz_ext.cost`、`open_time`；**参数比 SDK `getPoiAround` 完整**（SDK 不透传 radius / 分页 / 排序） |
| `/v3/assistant/inputtips` | 可用（P15） | `tips[]` 带 `id`、`adcode`、`typecode`、`district` |
| `/v3/direction/driving` 直调 | 可用（P16） | 9621 米、1607 秒；`paths[].steps[].polyline` 为 `lng,lat;...` |
| `/v3/direction/walking` 直调 | 可用（P17） | 1108 米、886 秒 |
| `/v3/direction/transit/integrated` 直调（`city` 必填） | 可用（P18） | 5 个方案；`transits[]{cost, duration 秒, walking_distance, segments[]}`，段内 walking + buslines |
| `/v3/direction/riding` 直调 | 可用（P19） | **`route.paths[].rides[]`**（非 steps）：11166 米、2680 秒 |
| `/v3/distance` `type=0`（直线） | 可用（P20） | 918 米，`duration` 为 `"0"` |
| `/v3/distance` `type=1`（驾车） | 可用 | `distance` 9733 米、`duration` 1148 秒（T10'） |
| `/v3/distance` `type=3`（步行，仅支持 5 公里内） | 可用 | `distance` 1108 米、`duration` 1346 秒（T14） |
| `/v3/distance` `destination` 传多个 | `INVALID_PARAMS`（infocode 20000） | `destination` 只支持 1 个，`origins` 最多 100 个（T10） |
| `/v5/direction/electrobike`（`show_fields=cost,polyline`） | 可用 | `paths[0]`：11166 米、2735 秒，带分步 `polyline`（T15） |
| `/v4/direction/electrobike` | `errcode 10012 INSUFFICIENT_PRIVILEGES` | 旧版无权限，现行文档是 v5（T11） |

结论：高德备源可以完整补齐——关键字 / 类型搜索、周边搜索（含半径与分页）、驾车 / 步行 / 公交 / 骑行路线、距离测量（直线 / 驾车 / 步行）、电动车路线，全部直调可用且已实测。

**双源一致性对照**（解放碑 → 李子坝，驾车）：腾讯 9409 米 / 1155 秒，高德 9733 米 / 1148 秒，偏差在 4% 以内。

### 4.3 配额与错误码

高德按**月**计量，且同一服务组内各接口、各平台 Key 合并计算（配额页标注「配额共享平台：API、JS、Android、iOS、微信小程序」）：

| 服务组 | 个人认证 / 月 | 包含 |
|---|---|---|
| 基础 LBS | 150,000 | 4 种路径规划、距离测量、地理 / 逆地理编码、坐标转换、行政区划 |
| 基础搜索 | 5,000 | 关键字、周边、多边形、ID 搜索、输入提示 |
| 天气 | 5,000 | 天气预报 |

QPS 数值在控制台查看；「QPS 需要针对每个服务单独提升，账号下所有 Key 共用该服务的 QPS 额度」。

| infocode | 含义 | 处理 |
|---|---|---|
| 10003 `DAILY_QUERY_OVER_LIMIT` | 日访问量超限，次日 0 点解封 | 熔断该服务组至次日 |
| 10044 `USER_DAILY_QUERY_OVER_LIMIT` | 账号维度日调用量超限 | 同上 |
| 40000 `QUOTA_PLAN_RUN_OUT` | 余额耗尽 | 长期熔断 |
| 10002 / 10012 | 无该服务权限 | 该端点长期不可用 |
| 10009 `USERKEY_PLAT_NOMATCH` | Key 与平台不符 | 配置错误，长期熔断 |
| 10021 `CUQPS_HAS_EXCEEDED_THE_LIMIT`、10004、10015、10019、10020 | QPS 或频率超限 | 瞬时失败，退避重试，不熔断 |

### 4.4 双源差异矩阵

| 维度 | 腾讯（主源） | 高德（备源） |
|---|---|---|
| 坐标系 | GCJ-02 | GCJ-02，可直接互换 |
| 坐标顺序 | `纬度,经度` | `经度,纬度` |
| 点串 | 差分压缩扁平数组 | `经度,纬度;…` 字符串 |
| 路线时长 | 分钟 | 秒 |
| 矩阵时长 | 秒 | 秒（`/v3/distance`） |
| 矩阵形态 | 接口支持多对多；个人开发者并发额度为 5，实际只能单对请求 | `destination` 只能 1 个 |
| 电动车 | 路线可用；矩阵无法开通 | v5 路线可用 |
| 公交 | 无整体点串，需拼接 | `transits[].segments[]`；2.0 接口的 `city1` 必填且仅支持 citycode |
| 配额 | 按日，按接口 × 方式 | 按月，按服务组 |

### 4.5 高德新接口迁移（Web 服务 Key · 路径规划 2.0 · 搜索 POI 2.0）✅ 已实施（2026-11-28）

> 范围：保持「腾讯主源 + 高德备源」的双源结构不变，只换高德 Key，并把高德侧实现迁到官方 Web 服务的两套新接口。**2026-11-28 已按本节实施**：换 Web 服务 Key（与代码同批发布）、`amap.ts` 按 §4.5.4 重写、SDK 文件删除、A1~A14 实测回填（实测文档 §3.3）、开发者工具端到端验证通过（注入腾讯全源熔断后高德路线/搜索/矩阵兜底全部可用）。
> 依据：[路径规划 2.0](https://lbs.amap.com/api/webservice/guide/api/newroute)（页面最后更新 2026-06-17）、[搜索 POI 2.0](https://lbs.amap.com/api/webservice/guide/api-advanced/newpoisearch)（页面最后更新 2026-07-15）。**实测修正了三处文档口径**：①v5 耗时字段按方式分裂（driving/walking 仅 `cost.duration`；bicycling/electrobike 仅顶层 `duration`；transit 在 `transits[0].cost.duration`）；②transit 段内 `polyline` 是 `{polyline:"..."}` 包裹对象；③Web Key 带任何 SDK 标识参数即 10009。详见实测文档 §3.3。

#### 4.5.1 前置条件与发布约束

| 项 | 内容 |
|---|---|
| Key 类型 | 控制台创建「Web服务」类型的 Key。两套 2.0 接口的文档都写明需要「Web 服务 API 类型 Key」 |
| IP 白名单 | Web 服务 Key 不要配置 IP 白名单——小程序端的出口 IP 不固定。需在控制台确认该项为空 |
| 数字签名 | 不开启。开启后每个请求都要计算 `sig`，而密钥无法在小程序端保密 |
| 配额 | 同一账号下各平台 Key 共享同一服务组的配额（见 §4.3）。换 Key 不增加总额度 |
| 域名白名单 | 不变。`restapi.amap.com` 已在 request 合法域名中，新接口都在这个域名下 |
| 发布约束 | **换 Key 与代码迁移必须同一批次发布**。现有代码经 SDK 请求并固定带 `platform=WXJS` 等小程序标识参数，只换 Key 可能触发 `10009 USERKEY_PLAT_NOMATCH`（未实测）；只改代码不换 Key 也不成立 |
| 影响面 | 高德 Key 只在 [amap.ts](../../../src/utils/amap.ts) L18 一处使用（全仓检索确认：`.env.example` 没有高德配置项，云函数 weather 的 `amapWeather` 通道仍是注释状态） |
| 安全 | Key 内置于小程序包内、存在被提取的可能，与现状一致，不因迁移而加剧 |

#### 4.5.2 现状与目标对照

| 项 | 现状（SDK，v3 接口） | 目标（直调，以 2.0 接口为主） |
|---|---|---|
| 请求通道 | `amap-wx.js` SDK，固定带 `s=rsx`、`platform=WXJS`、`appname`、`sdkversion`、`logversion` | `amapRequest` 直调：只带业务参数与 `key`，8 秒超时 |
| 名称找坐标 | `getInputtips` → `/v3/assistant/inputtips`，取首个含坐标的提示 | `/v5/place/text`：`region` + `city_limit=true` + `page_size`，多候选 |
| 驾车 / 步行路线 | SDK `getDrivingRoute` / `getWalkingRoute` → `/v3/direction/*` | `/v5/direction/driving`、`/v5/direction/walking` |
| 骑行 / 电动车 / 公交路线 | 未实现 | `/v5/direction/bicycling`、`/v5/direction/electrobike`、`/v5/direction/transit/integrated` |
| 路线耗时 | `paths[0].duration`，默认返回 | **必须 `show_fields=cost` 才返回** |
| 路线点串 | `steps[].polyline`，默认返回 | **必须 `show_fields=polyline` 才返回** |
| 区域 / 周边 / 矩形搜索 | 未实现（SDK `getPoiAround` 不透传半径与分页） | `/v5/place/text`、`/v5/place/around`、`/v5/place/polygon` |
| 分类过滤 | 未实现 | `types=高德分类码`，需要与腾讯编码的双映射表 |
| 距离矩阵备源 | 逐对驾车 / 步行路线 | 逐对 v5 路线；直线距离改为本地计算，不发请求 |
| 行政区划 | 未实现 | 仍是 v3 `/v3/config/district`（2.0 接口没有这一项），同时取 `citycode` |
| 错误形态 | SDK 回调 `{errCode, errMsg}`；`status=0` 时两个回调都不触发 | `{status: "0", info, infocode}`，按 `infocode` 判定 |

#### 4.5.3 官方口径要点

**路径规划 2.0**：`/v5/direction/{driving|walking|bicycling|electrobike}` 与 `/v5/direction/transit/integrated`，均为 GET（驾车在参数过长时需改用 POST）。

| 项 | 内容 |
|---|---|
| 坐标 | `origin`、`destination` 经度在前，**小数点后不得超过 6 位** |
| `show_fields` | 未设置时只返回基础字段（距离与分段文字）。`cost` 返回耗时与费用，`polyline` 返回分路段坐标点串。项目固定传 `show_fields=cost,polyline`；只查耗时不画线时传 `cost` |
| 驾车 | `strategy` 默认 32（高德推荐），0 / 1 / 2 只返回一条，33 ~ 45 为各类偏好；`waypoints` 最多 16 个；`plate` 车牌限行；`cartype` 0 燃油 / 1 纯电 / 2 插混；`ferry` 是否使用轮渡。`cost` 另含 `tolls`、`toll_distance`、`traffic_lights` |
| 步行 | `alternative_route` 1 ~ 3 条；`isindoor` 室内算路 |
| 骑行 / 电动车 | 同步行，没有专有的策略参数。电动车「会考虑限行等条件」 |
| 公交 | `city1` **必填，仅支持 citycode**（示例 `city1=010&city2=010`），相同为同城、不同为跨城；`strategy` 0 ~ 8（默认 0 推荐）；`AlternativeRoute` 1 ~ 10（默认 5）；`nightflag`；`date` / `time`；`originpoi` 与 `destinationpoi` 成组使用 |
| 公交返回 | `route.transits[]`：`distance`、`nightflag`、`segments[]`（`walking` / `bus` / `railway` 的 `steps` 文档写「参考 v3 老接口」，另含 `taxi`）；`cost.duration` 为「方案总耗时，包含等车时间」；`polyline` 受 `show_fields` 控制 |
| 单位 | 距离米、耗时秒，均为字符串 |

**文档与实测不一致的一处**：文档把耗时列在 `paths[0].cost.duration`，而 T15 实测（小程序 Key，`show_fields=cost,polyline`）的电动车响应里，`paths[0]` 顶层直接有 `duration`，每个 step 另有 `cost.duration` 与 `polyline`。解析时两处都读：`path.duration ?? path.cost?.duration`。

**搜索 POI 2.0**：`/v5/place/{text|around|polygon|detail}`，均为 GET；同参数翻页最多获取 200 条。

| 接口 | 必填 | 关键参数 |
|---|---|---|
| `text` 关键字搜索 | `keywords`（单个，不超过 80 字符）或 `types`，二选一 | `region`（citycode / adcode / 城市名，城市名仅支持城市级中文）；`city_limit=true` 严格限定；`page_size` 1 ~ 25（默认 10）；`page_num`（默认 1）；`show_fields` |
| `around` 周边搜索 | `location` | `radius` 0 ~ 50000（默认 5000）；`sortrule`（`distance` / `weight`，**只传 `keywords` 时距离排序不生效**，需同时传 `types`）；`keywords` 与 `types` 都为空时默认餐饮、生活服务、商务住宅三类；`region` + `city_limit`；分页同上 |
| `polygon` 多边形搜索 | `polygon`（坐标对用 `\|` 分隔；**矩形可只传左上、右下两个顶点**） | `keywords` / `types`；`show_fields`；分页同上。没有 `region` 与 `city_limit` |
| `detail` ID 搜索 | `id`（最多 10 个，`\|` 分隔） | `show_fields` |

- 基础字段：`id`、`name`、`location`（`经度,纬度`）、`type`、`typecode`、`pname`、`cityname`、`adname`、`address`、`pcode`、`adcode`、`citycode`、`parent`；周边搜索另有 `distance`（米）。
- 扩展字段需 `show_fields`：`business`（`rating` 与 `cost` 仅餐饮 / 酒店 / 景点 / 影院类返回；另有 `opentime_today`、`opentime_week`、`tel`、`tag`、`business_area`、`alias`）、`children`、`indoor`、`navi`、`photos`。v3 的扩展信息在 `biz_ext` 下（T12 返回了 `biz_ext.rating`；P13 按 `types` 检索时 `tel`、`open_time` 为空数组），迁移后字段路径要改。

参数名在 v3 与 2.0 之间不同，是迁移时最容易出错的地方：

| 含义 | v3（SDK 与现有直调） | 2.0 |
|---|---|---|
| 限定城市 | `city` | `region` |
| 是否严格限定 | `citylimit` | `city_limit` |
| 分页 | `offset` / `page` | `page_size` / `page_num` |
| 扩展信息 | `extensions=all`，`biz_ext.rating` | `show_fields=business`，`business.rating` |
| 公交起终点城市 | `city` / `cityd`（可为城市名，P18 实测） | `city1` / `city2`（仅 citycode） |

**2.0 接口没有覆盖、仍需 v3 的能力**：行政区划（`/v3/config/district`）、距离测量（`/v3/distance`）、输入提示（`/v3/assistant/inputtips`）。本方案只接入行政区划一项；Web 服务 Key 能否调用 v3 接口需实测（见 4.5.6 A11）。

#### 4.5.4 代码改动清单

| 文件 | 改动 |
|---|---|
| [src/utils/amap.ts](../../../src/utils/amap.ts) | 整体重写（接口草案见下） |
| [src/libs/amap-wx.js](../../../src/libs/amap-wx.js) 与根目录 `libs/amap-wx.130.js` | 删除。前者只有 amap.ts 引用，后者是未使用的副本 |
| [src/utils/geoCache.ts](../../../src/utils/geoCache.ts) | `isAmapQuotaError` 改为按 `infocode` 判定；高德熔断按服务组；新增搜索日预算计数 |
| [src/utils/ratelimit.ts](../../../src/utils/ratelimit.ts) | `amapLimiter` 按新 Key 的控制台 QPS 调整 |
| [src/utils/constants.ts](../../../src/utils/constants.ts) | 项目类型 → 腾讯编码 / 高德分类码 双映射表 |
| [src/utils/poisearch.ts](../../../src/utils/poisearch.ts)、[src/utils/routematrix.ts](../../../src/utils/routematrix.ts) | failover 按能力对等路由（见 4.5.5）；路线接口增加可选的城市上下文，供高德公交使用 |
| [src/utils/qqmap.ts](../../../src/utils/qqmap.ts) | 不动 |

接口草案：

```ts
// amap.ts
export type AmapGroup = 'search' | 'lbs';

interface AmapApiError extends Error {
  infocode: string;   // "10000" 为成功，其余见 §4.3
  info: string;
  endpoint: string;   // 例如 "v5/direction/transit"
  group: AmapGroup;
}

/** 唯一的请求出口：业务参数 + key，8 秒超时；status !== "1" 时抛 AmapApiError */
function amapRequest(endpoint: string, params: Record<string, string>, group: AmapGroup): Promise<any>;

// 坐标：经度在前，小数点后 6 位
const fmt = (lat: number, lng: number) => `${lng.toFixed(6)},${lat.toFixed(6)}`;

export function amapPlaceSearch(keyword: string, city: string): Promise<PlaceHit>;          // 签名不变
export function amapSearchPlaces(opts: SearchOptions): Promise<PlaceCandidate[]>;            // 多候选
export function amapRouteSeg(mode: RouteMode, from, to, ctx?: CityCtx): Promise<RouteSeg>;
export function routePolyline(mode: RouteMode, from, to, ctx?: CityCtx): Promise<RoutePath>;
export function amapCityMeta(cityName: string): Promise<CityMeta>;                           // citycode + 下级区县

interface CityCtx { city: string }          // 统一层从行程拿城市名，适配层负责解析 citycode
```

实现要点：

1. **`amapRequest` 不再带 `platform=WXJS` 等 SDK 标识参数**。请求方式与 [qqmap.ts](../../../src/utils/qqmap.ts) 的 `requestJson` 相同（`Taro.request`、8 秒超时），但两套源实现互不引用。
2. **路线**（五种方式统一）：`show_fields=cost,polyline`；公交加 `city1=city2=citycode`、`AlternativeRoute=1`（只要一条方案，减小响应体）；取 `paths[0]` 或 `transits[0]`；耗时秒转分钟；点串沿用现有的「`steps[].polyline` 按 `;` 拆分、去掉相邻重复点」。
3. **公交点串**：`transits[0].segments[]` 的 `walking` / `bus` / `railway` 依次拼接。P18 实测的 v3 结构里步行段是 `walking.steps[].polyline`，公交段按官方文档是 `bus.buslines[].polyline`，v5 是否一致需实测。
4. **搜索**：`amapPlaceSearch` 签名不变，内部改调 `/v5/place/text`（`keywords`、`region=城市名`、`city_limit=true`、`page_size=5`），仍返回首个有效坐标，调用方零改动；多候选由新增的 `amapSearchPlaces` 提供。
5. **矩形搜索**：腾讯是「西南 + 东北」两个角，高德 `polygon` 是「左上 + 右下」两个角，适配层负责换算——左上取「东北的纬度、西南的经度」，右下取「西南的纬度、东北的经度」。
6. **分类过滤**：两套分类体系不同，需要双映射。已实测到的高德分类码样例：风景名胜 `110200`、火锅店 `050117`；完整映射在实施时按官方《POI 分类码表》核对。
7. **城市元数据**：`amapCityMeta` 调 v3 `/v3/config/district`，一次取到 `citycode`（公交必需）与下级区县，缓存 30 天。腾讯的区划接口不返回 `citycode`，这一项只能由高德提供。
8. **H5**：`Taro.request` 在 H5 端跨域受限，维持现状跳过。

#### 4.5.5 腾讯接口不可用时的高德侧设计

腾讯按「接口 × 方式」熔断后，每个熔断单元都要在高德侧有明确的去处：

| 腾讯熔断单元 | 高德备源 | 设计要点 |
|---|---|---|
| 输入提示（名称找坐标） | `/v5/place/text` | 取多候选后按同名、同区县、距离消歧；`status=1` 且 `pois` 为空属确定性无结果，写负缓存，不重试 |
| 地点搜索 · 区域（区县级） | `/v5/place/text`，`region=区县 adcode` + `city_limit=true` | 文档写 `region` 支持 adcode，能否精确到区县级需实测；不行则改用 `around`（区县中心 + 半径） |
| 地点搜索 · 周边 | `/v5/place/around`，`radius` + `sortrule=distance` + `types` | 只传 `keywords` 时距离排序不生效，所以始终带 `types` |
| 地点搜索 · 矩形 | `/v5/place/polygon`，矩形传左上、右下两个顶点 | 换算见 4.5.4 第 5 点 |
| 距离矩阵 · 驾车 / 步行 / 骑行 | 逐对 v5 路线的 `distance` 与耗时（`show_fields=cost`） | 高德没有矩阵接口，用「路线耗时」近似「矩阵耗时」；腾讯侧实测两者一致（骑行矩阵 3671 秒，骑行路线 61 分钟） |
| 距离矩阵 · 直线 | 本地 `haversineDistance` | 零请求，不调高德 |
| 路线 · 驾车 / 步行 / 骑行 / 电动车 | v5 同名方式 | `show_fields=cost,polyline` |
| 路线 · 公交 | v5 `transit/integrated` | 需要城市 `citycode`（见 4.5.4 第 7 点）；拿不到时不请求，直接按「暂无公交方案」降级 |
| 行政区划 | v3 `/v3/config/district` | 与腾讯 `getchildren` 的返回结构不同，适配层统一成 `{ adcode, name, center }` |

配套的四个设计点：

1. **能力对等路由**。[poisearch.ts](../../../src/utils/poisearch.ts) 与 [routematrix.ts](../../../src/utils/routematrix.ts) 在 failover 时按上表选择高德端点，不再笼统地「切高德」。腾讯某个方式被熔断，只影响该方式。
2. **高德错误按 infocode 判定**。现行 `isAmapQuotaError` 是对错误文案做字符串匹配（含「配额」「LIMIT」等）。迁移后 `amapRequest` 抛出带 `infocode` 的 `AmapApiError`，[geoCache.ts](../../../src/utils/geoCache.ts) 直接查表：10003 / 10044 当日熔断，40000 长期熔断，10002 / 10012 该端点长期不可用，10009 整源长期不可用，10004 / 10015 / 10019 / 10020 / 10021 瞬时失败不熔断。
3. **备源自己的配额保护**。高德个人认证的基础搜索只有 5,000 次/月（约 166 次/日）。腾讯地点搜索一旦熔断，搜索请求会全部压到高德，一天就能用掉大半个月的额度。因此搜索类备源增加本地日预算：`amap:search:{yyyyMMdd}` 计数，默认上限 120 次/日；超出后不再请求高德，直接走本地兜底（坐标缓存、地图点选）。路线类备源（基础 LBS 150,000 次/月）暂不设预算。
4. **无路线的判定**。v5 在起终点无法到达时，预期返回 `status=1` 而方案列表为空，按「无数据」降级（不熔断、不重试、不写缓存）。实际返回形态需实测（见 4.5.6 A13）。

#### 4.5.6 Web 服务 Key 到位后的验证清单

按最小次数原则，预计 14 项。结果回填到配套实测文档 §3.3。

| # | 请求 | 验证点 |
|---|---|---|
| A1 | `/v5/direction/driving`，不带 `show_fields` | 确认默认不返回耗时与点串 |
| A2 | `/v5/direction/driving`，`show_fields=cost,polyline` | 耗时在顶层还是 `cost` 下；`steps[].polyline` 的实际结构 |
| A3 | `/v5/direction/walking`，`show_fields=cost,polyline` | 同上 |
| A4 | `/v5/direction/bicycling`、A5 `/v5/direction/electrobike` | 与腾讯骑行 / 电动车路线的耗时对比 |
| A6 | `/v5/direction/transit/integrated`，`city1=023&city2=023&AlternativeRoute=1` | `city1` 是否只接受 citycode；`segments` 内 `walking` / `bus` 的点串结构 |
| A7 | `/v5/place/text`，`keywords` + `region=重庆` + `city_limit=true` | `pois[]` 基础字段；空值字段的类型（空数组还是缺省） |
| A8 | `/v5/place/text`，`types` + `region=500103`（区县 adcode） | `region` 能否精确到区县 |
| A9 | `/v5/place/around`，`radius=1000` + `types` + `sortrule=distance` | `distance` 是否按升序返回 |
| A10 | `/v5/place/polygon`，矩形两个顶点 | 矩形简写是否生效 |
| A11 | `/v3/config/district`，`keywords=重庆` | Web 服务 Key 能否调用 v3 接口；是否返回 `citycode` |
| A12 | 同一请求，带与不带 `platform=WXJS` 各一次 | 确认 Web 服务 Key 不需要、也不排斥 SDK 标识参数 |
| A13 | 一个无法到达的起终点（例如江面上的坐标） | v5 无路线时的返回形态 |
| A14 | 连续请求直到触发 QPS 限制 | 记录实际 `infocode` 与新 Key 的 QPS |

---

## 5. 细化设计

以下为设计定稿方向，实施时按「文件级差异清单」立 spec。

### 5.1 出行方式模型与路段判定

```ts
/** 行程级出行方式（两派） */
export type TravelStyle = 'self_drive' | 'car_free';
/** 路段级出行方式，与地图接口 mode 对齐 */
export type SegmentMode = 'walking' | 'bicycling' | 'ebicycling' | 'transit' | 'driving';
```

- `Trip.travelStyle?: TravelStyle`，缺省 `car_free`。在攻略生成页与地图页顶部胶囊可切换；进入 `aiGuide` 的入参（供姊妹文档使用）。
- 细分方式由系统按实际路线自动判定，不让用户逐段手选。

```ts
export const SEGMENT_MODE_RULES = {
  /** 直线小于该值视为重合，不生成路段（沿用现状） */
  skipUnderMeters: 20,
  carFree: {
    walkMaxMinutes: 25,       // 步行可接受上限，约 1.8 ~ 2 公里实际路程
    rideMaxMinutes: 25,       // 骑行类可接受上限，按 bicycling 矩阵时长衡量
    rideMode: 'ebicycling',   // 画线与文案：电动车 / 自行车
    allowRide: true,          // 亲子、长者行程可关闭
  },
  selfDrive: {
    walkUnderMeters: 300,     // 停车后步行游览
  },
  /** 行前阶段直线 ≥ 该值才补查备选方式（沿用现状，省配额） */
  altModeFromMeters: 1500,
};
```

**非自驾（`car_free`）**，对同一天内的每个相邻路段：

1. 本地直线距离 < 20 米：跳过，不请求。
2. 查步行矩阵。步行时长 ≤ `walkMaxMinutes`：取**步行**。
3. 否则（且 `allowRide`）查骑行矩阵。骑行时长 ≤ `rideMaxMinutes`：取**骑行类**，画线用 `rideMode`。
4. 否则取**公交**（`direction/v1/transit`，耗时取 `routes[0].duration`）。
5. 任一步没有数据（121、113、网络失败、`element.status = 4`）：退回直线估算并标记 `estimated`，方式按直线距离兜底（≤ 1.5 公里步行、≤ 5 公里骑行、其余公交）。

**为什么用骑行矩阵而不是电动车矩阵做判定**：电动车矩阵无法开通（实测返回 113，已确认），骑行矩阵在配额表内。骑行比电动车慢，用骑行时长做门槛是偏保守的选择。这是定稿方案，没有待开通的分支。

**自驾（`self_drive`）**：

1. 直线距离 < 20 米：跳过。
2. 直线距离 < 300 米：取**步行**（停车后步行游览）。
3. 其余取**驾车**（`policy` 默认 `LEAST_TIME`）。

**输出结构**：

```ts
interface SegmentInfo {
  mode: SegmentMode;
  distance: number;   // 米
  duration: number;   // 分钟
  estimated: boolean; // true = 直线估算，界面需可辨识
  alt?: { mode: SegmentMode; duration: number }; // 备选方式，仅行前且直线 ≥ 1500 米时计算
}
```

**请求账**：矩阵按对计费，相邻路段没有公共起点，多对多只会多算；并发额度又是每秒 5 对。因此每个路段单独发「1 起点 → 1 终点」请求，每个请求只算 1 对，经限速器 4 次/秒，恰好不超并发。以一天 6 个点、5 个路段为例：步行矩阵 5 次；未达步行门槛的路段再查骑行矩阵；仍未达门槛的查公交路线；最后每个路段按选定方式取 1 次路线。

### 5.2 适配层接口扩展

调用方仍只面向 `poisearch.ts` 与 `routematrix.ts`。

```ts
// routematrix.ts
type MatrixMode = 'driving' | 'walking' | 'bicycling' | 'straight';
type RouteMode = 'driving' | 'walking' | 'bicycling' | 'ebicycling' | 'transit';

distanceMatrix(mode: MatrixMode, from, toList): Promise<MatrixSeg[]>;          // 修正解析；toList 只传 1 个终点
// distanceMatrixMany（多对多）不纳入本期：个人开发者并发额度为 5，多对多请求会超并发；仅商业授权（并发 625）后可用
routePolyline(mode: RouteMode, from, to): Promise<RoutePath | null>;           // 扩方式
decideSegmentModes(style: TravelStyle, seq: PointSequence[]): Promise<SegmentInfo[]>;

// poisearch.ts
poiSearch(keyword, city): Promise<PlaceHit>;                                   // 签名不变，内部改走输入提示
suggest(keyword, opts): Promise<PlaceCandidate[]>;                              // 输入提示
searchPlaces(opts: SearchOptions): Promise<PlaceCandidate[]>;                   // 多候选 + boundary + filter + 分页
districtChildren(adcode: string): Promise<District[]>;                          // 区县与中心点

interface PlaceCandidate {
  id: string; title: string; address: string; lat: number; lng: number;
  category?: string; categoryCode?: string; adcode?: string; district?: string;
  distanceM?: number;   // 周边搜索返回
}
interface SearchOptions {
  keyword: string;
  boundary: { type: 'region'; city: string; autoExtend?: 0 | 1 | 2; near?: { lat: number; lng: number } }
          | { type: 'nearby'; lat: number; lng: number; radius: number; autoExtend?: 0 | 1 }
          | { type: 'rectangle'; southwest: Point; northeast: Point };
  category?: string[]; page?: number; pageSize?: number;
}
```

**腾讯源（`qqmap.ts`）**

- `requestJson` 出错时带上 `status`、接口族 `api`、方式 `mode`，供熔断定位。
- `distanceMatrix`：统一请求 `/distance/v1/matrix`；改读 `result.rows[0].elements[i]`；`duration` 秒转分钟；`element.status === 4` 按无数据处理。
- `routePolyline`：`transit` 拼接 `routes[0].steps[].polyline` 后再解压，并返回换乘摘要（线路名、上车站、下车站、票价）。
- 新增 `searchPlaces`、`suggest`、`districtChildren`。

**高德源（`amap.ts`）** —— 按 §4.5 迁移到 Web 服务 Key 与 2.0 接口后：

- 新增 `amapRequest(endpoint, params, group)`：唯一请求出口，只带业务参数与 `key`，8 秒超时，`status !== "1"` 时抛出带 `infocode` 的 `AmapApiError`。不再经 SDK，从根上解决「status 为 0 时不回调」。
- 路线：`/v5/direction/{driving|walking|bicycling|electrobike}` 与 `/v5/direction/transit/integrated`，统一 `show_fields=cost,polyline`；耗时解析兼容顶层与 `cost` 两种形态（见 §4.5.3）。
- 搜索：`/v5/place/text`（名称找坐标与区域搜索）、`/v5/place/around`（周边）、`/v5/place/polygon`（矩形）。
- 城市元数据：v3 `/v3/config/district`，取 `citycode` 与下级区县。
- 不再接入：SDK 的 `getTransitRoute` / `getRidingRoute`、`/v3/distance`（直线距离改为本地计算）。

**统一层能力对等表**

| 能力 | 腾讯主源 | 高德备源（迁移后，见 §4.5.5） | 本地兜底 |
|---|---|---|---|
| 名称 → 坐标（多候选） | 输入提示 | `/v5/place/text` | 坐标缓存 |
| 区域 / 周边 / 矩形 / 分类搜索 | 地点搜索 | `/v5/place/text`、`/v5/place/around`、`/v5/place/polygon`（`types` 过滤） | 无结果 |
| 步行矩阵 | 距离矩阵 `walking` | 逐对 v5 步行路线耗时 | 直线估算 |
| 骑行矩阵 | 距离矩阵 `bicycling` | 逐对 v5 骑行路线耗时 | 直线估算 |
| 驾车矩阵 | 距离矩阵 `driving` | 逐对 v5 驾车路线耗时 | 直线估算 |
| 直线矩阵 | 距离矩阵 `straight` | 不请求，本地 `haversineDistance` | 同左 |
| 步行 / 驾车 / 骑行 / 电动车路线 | `direction` | v5 同名方式 | 虚线 |
| 公交路线 | `direction transit` | v5 `transit/integrated`（需 `citycode`） | 虚线 |
| 区县列表 | `district getchildren` | v3 `/v3/config/district`；缓存 30 天 | 城市中心点 |

### 5.3 接口级熔断

```ts
type QuotaApi = 'place.search' | 'place.suggestion' | 'distance' | 'direction' | 'district' | 'geocoder' | 'weather';

interface QuotaState {
  source: MapSource;
  api: QuotaApi;
  mode?: string;                                   // 路线与矩阵按方式再分
  status: number;                                  // 触发时的业务状态码或 infocode
  reason: string;
  at: number;
  kind: 'daily' | 'unauthorized' | 'permanent';
}

// 存储 key
// 当日耗尽：   quota:v2:{source}:{api}[:{mode}]:{yyyyMMdd}
// 未授权：     quota:v2:{source}:{api}[:{mode}]:unauthorized   （不带日期，跨日持续）
// 配置异常：   quota:v2:{source}:{api}[:{mode}]:permanent
```

**腾讯**（按 §3.6 状态码表）：

- 121 → `daily`，次日自动失效。
- 113 → `unauthorized`，跨日持续。控制台开通后由 `clearQuotaBlocked` 手动清除，或每 7 天复检一次。
- 120、5xx、网络失败 → 不熔断，退避重试 1 次。同一接口连续 3 次超时 → 该接口 5 分钟内不再请求。
- 数据类状态码 → 不熔断。

**高德**：配额按服务组合并计量，熔断粒度取服务组而不是单个端点：

```ts
type AmapGroup = 'search' | 'lbs' | 'weather';
// quota:v2:amap:{group}:{yyyyMMdd}
```

- 10003、10044 → `daily`。
- 40000 → `permanent`。
- 10002、10012 → 该端点 `unauthorized`（例如 v4 电动车路线）。
- 10009 → 该源 `permanent`。
- 10004、10015、10019、10020、10021 → 瞬时失败，退避重试 1 次。
- 迁移到 2.0 接口后（§4.5），`amapRequest` 抛出的错误自带 `infocode`，`isAmapQuotaError` 改为查上表判定，不再对错误文案做字符串匹配。
- 搜索类备源另设本地日预算（默认 120 次/日，`amap:search:{yyyyMMdd}`）：超出后跳过高德搜索，直接走本地兜底。原因见 §4.5.5。

**调用方式**：`isQuotaBlocked(source, api, mode?)`；日志里写明具体接口与方式，例如 `[geoCache] 熔断: tencent distance walking 当日额度耗尽`。

**旧数据迁移**：读到旧的 `quota:{source}:{date}` 时，视为该源「地点搜索 + 全部矩阵与路线方式」当日熔断，写入新 key 后删除旧 key。

### 5.4 配额预算

以 5 天 × 每天 4 个点（20 个点、约 20 个路段）的行程为例，行前打开一次地图页。下表数字为估算，用于说明量级：

| 场景 | 距离矩阵（计算次数） | 路线规划（次） | 备注 |
|---|---|---|---|
| 非自驾 | 步行 20 + 骑行约 8 + 备选驾车约 6 | 约 25（步行 / 骑行 / 公交各占一部分） | 各方式独立计额，均远低于 6,000 |
| 自驾 | 驾车 20 | 驾车约 18 + 步行约 2 | 同上 |

第二次打开同一行程时全部命中 72 小时缓存，消耗为 0。真正紧张的是地点搜索（200 次/日）：

| 用途 | 现状消耗 | 调整后消耗 |
|---|---|---|
| 攻略坐标校验（每次约 18 ~ 21 个点位） | 地点搜索 18 ~ 21 次 | 输入提示 18 ~ 21 次（6,000 次/日额度） |
| 地图校准 | 地点搜索 1 ~ 3 次 | 输入提示 + 少量地点搜索 |
| AI 候选池（每次生成） | 不使用 | **输入提示约 9 ~ 15 次**（区级 region + 分类 filter，已实测可行；6,000 次/日），按查询词缓存 24 小时 |

按调整后的口径，地点搜索的日额度可以全部留给「按区域 / 分类发现新点位」。

高德侧同理。腾讯熔断后压到高德的请求同样要算账：路线类记在基础 LBS（150,000 次/月），压力不大；搜索类记在基础搜索（5,000 次/月），是整个双源体系里最紧的一档。因此 §4.5.5 给搜索类备源设了本地日预算。

### 5.5 地图页展示

- **顶部胶囊**增加出行方式切换（自驾 / 非自驾）。切换后路段判定与路线重新计算，结果按方式分别缓存，互不覆盖。
- **路段文案**：`步行 12 分`、`骑行 8 分`、`电动车 6 分`、`公交 25 分`、`驾车 15 分`。估算值写成「约 N 分」，详情里注明「按直线估算」。
- **路线样式**（只引用设计令牌）：步行实线 `$color-primary`；骑行与电动车实线 `$color-accent`；驾车实线 `$color-primary` 加粗；公交实线 `$color-accent` 带箭头。降级虚线沿用现状。
- **列表行**：方式图标 + 耗时 + 距离。需要在 [icons.ts](../../../src/components/Icon/icons.ts) 按同一风格增补 `walk`、`bike`、`bus`、`car` 四个图标。
- **公交摘要**：点击公交路段行展开换乘信息（线路、上车站、下车站、票价），数据来自 `direction transit` 的 `lines[]`。
- **顺路优化**：改用当前出行方式对应的矩阵时长做最近邻，替代直线距离。
- **性能**：路段判定结果与路线数据继续全部 `useMemo`，不依赖「选中项」这类高频状态；异步结果维持约 400 毫秒节流合并；地图属性不随出行方式切换以外的状态重算。

### 5.6 三类搜索的落地场景与校准体验

| 搜索类型 | 接口 | 落地场景 |
|---|---|---|
| 城市 / 区域搜索 | `region(city 或 adcode[,0\|1\|2][,lat,lng])` | AI 候选池按日区县检索（姊妹文档）；校准候选限定区县（`auto_extend=2`），防止同名异地；攻略点位校验限定当前城市（`auto_extend=0`，现状已是如此） |
| 周边搜索 | `nearby(lat,lng,radius ≤ 1000[,auto_extend])` + `orderby=_distance` | 以当日区域中心、住宿或当前定位为圆心「附近找吃的」（`filter=category=美食`）；行中「附近有什么」；点位名检索无果时的候选扩展 |
| 矩形搜索 | `rectangle(西南,东北)` | 以当前地图视野为界「在这一片找」。视野范围用 `MapContext.getRegion` 获取（开发者工具中的可用性待验证，不行则退回点位包围盒） |

**校准交互**（替代现状「进入即搜单候选」）：

1. 进入校准态，顶部搜索框预填点位名，自动触发 `suggest`（防抖 300 毫秒），下拉显示最多 8 条提示（名称 + 地址 + 区县）。
2. 回车或点击搜索，调用 `searchPlaces({ boundary: { type: 'region', city, autoExtend: 0, near: 当日中心 } , pageSize: 10 })`，候选列表展示名称、地址、距离、区县、分类。
3. 点击候选，地图聚焦（`FOCUS_SCALE`）并显示确认卡；候选标记可再次点选切换。
4. 保留地图空白点选与 POI 点选，作为配额耗尽时的零请求兜底。
5. 确认后回传 `{ lat, lng, poiId, title }`，攻略页可一并回写 `poiQuery`。
6. 双源失败时提示「搜索暂不可用，请在地图上点选」，不弹错误打断。

**攻略点位坐标校验同步升级**：

- `poiSearch(keyword, city)` 签名不变，内部改为输入提示优先、地点搜索兜底。缓存 key `geo:{city}:{keyword}` 不变，已有缓存继续有效。
- 取前 5 条候选，按规则消歧：首条与点位名完全一致则直接采信；多条同名不同区县时，选与当日其它点位最近的一条；无结果则保留原值。

### 5.7 降级矩阵

| 场景 | 系统行为 | 用户可见状态 |
|---|---|---|
| 某方式矩阵 121 或 113 | 该方式不再请求，判定进入下一方式 | 该方式不出现，其余正常 |
| 距离矩阵无数据 | 直线估算 | 「约 N 分」+ 详情注明估算 |
| 公交无方案（327 / 328 / 335） | 该路段降为驾车估算 | 「暂无公交方案」 |
| 双源路线都失败 | 直线虚线 | 顶部提示「N 段暂无路线 · 虚线示意」 |
| 搜索双源失败 | 进入地图点选 | 「搜索暂不可用，请在地图上点选」 |
| 行政区划接口失败 | 用城市中心点代替区县中心 | 无感 |
| 高德公交备源拿不到城市 `citycode` | 不请求高德公交，按驾车估算 | 「暂无公交方案」 |
| 高德搜索当日预算用尽 | 跳过高德搜索，用坐标缓存或地图点选 | 「搜索暂不可用，请在地图上点选」 |
| 高德 v5 返回空方案（`status=1`、方案列表为空） | 按无数据降级，不熔断、不重试 | 同「搜索无结果」或「双源路线都失败」 |

---

## 6. 文件级差异清单（供后续立 spec，本次不实施）

| 文件 | 改动 | 对应问题 |
|---|---|---|
| [src/utils/qqmap.ts](../../../src/utils/qqmap.ts) | 修正矩阵解析与 URL；`duration` 单位处理；`routePolyline` 扩 5 种方式并拼接公交点串；新增 `searchPlaces`、`suggest`、`districtChildren`；错误对象带 `api` / `mode` / `status`；`page` 改 `page_index` | P-1、P-4、P-9 |
| [src/utils/amap.ts](../../../src/utils/amap.ts) | 按 §4.5 重写：`amapRequest` 直调取代 SDK；路线迁到 `/v5/direction/*`（5 种方式）；搜索迁到 `/v5/place/*`；新增 `amapSearchPlaces`、`amapCityMeta`；Key 换为 Web服务类型 | P-8 |
| [src/libs/amap-wx.js](../../../src/libs/amap-wx.js) 与根目录 `libs/amap-wx.130.js` | 迁移完成后删除，SDK 不再被引用 | P-8 |
| [src/utils/ratelimit.ts](../../../src/utils/ratelimit.ts) | `amapLimiter` 按新 Key 的控制台 QPS 调整 | P-8 |
| [src/utils/geoCache.ts](../../../src/utils/geoCache.ts) | 熔断改为「源 + 接口 + 方式」三类状态；旧 key 迁移；新增区划缓存；高德按 `infocode` 判定与搜索日预算 | P-2 |
| [src/utils/routematrix.ts](../../../src/utils/routematrix.ts) | `MatrixMode` / `RouteMode` 类型；`decideSegmentModes`；能力对等 failover；路线接口增加可选城市上下文（高德公交用） | P-1、P-4、P-5 |
| [src/utils/poisearch.ts](../../../src/utils/poisearch.ts) | `poiSearch` 内部改走输入提示；新增 `suggest`、`searchPlaces`、`districtChildren`；`verifyGuideCoords` 多候选消歧 | P-3、P-7、P-9 |
| [src/utils/constants.ts](../../../src/utils/constants.ts) | `SEGMENT_MODE_RULES`、`TRAVEL_STYLE_OPTIONS`、POI 分类编码双映射（腾讯编码 / 高德分类码） | P-5、P-6、P-9 |
| [src/types/index.ts](../../../src/types/index.ts) | `TravelStyle`、`SegmentMode`、`Trip.travelStyle`、`PlaceCandidate` | P-6 |
| [src/subpackages/review/pages/map/index.tsx](../../../src/subpackages/review/pages/map/index.tsx) | 路段判定改调 `decideSegmentModes`；出行方式切换；路段文案与样式；搜索框与候选列表；顺路优化改用矩阵 | P-5、P-7、P-10 |
| [src/pages/guide/view.tsx](../../../src/pages/guide/view.tsx) | 回传结构扩展；顺路排序改用矩阵 | P-10 |
| [src/pages/guide/generate.tsx](../../../src/pages/guide/generate.tsx) | 出行方式选择并入参 `aiGuide` | P-6 |
| [src/pages/trip/create.tsx](../../../src/pages/trip/create.tsx) 与 [cloudfunctions/trips/index.js](../../../cloudfunctions/trips/index.js) L89-L117 | 创建行程时写入 `travelStyle` | P-6 |
| [src/components/Icon/icons.ts](../../../src/components/Icon/icons.ts) | 增补 `walk`、`bike`、`bus`、`car` | 展示 |

---

## 7. 分期与验收

| 期 | 内容 | 验收要点 |
|---|---|---|
| **P0** | 修正矩阵解析并统一请求 `/distance/v1/matrix`；熔断细化到接口 × 方式；名称找坐标改走输入提示 | 步行与驾车矩阵实测返回真实耗时且与路线耗时一致；步行矩阵熔断后驾车矩阵仍可请求；一次攻略校验后控制台地点搜索计数不增加 |
| **P0.5** | 高德新接口迁移（§4.5）：换 Web 服务 Key；`amapRequest` 直调取代 SDK；路线迁到 `/v5/direction/*`（5 种方式）；搜索迁到 `/v5/place/*`；错误按 infocode 判定；搜索日预算 | 关闭腾讯 Key 后驾车 / 步行 / 骑行 / 电动车 / 公交路线均可用；关闭后名称找坐标与区域 / 周边 / 矩形搜索可用；高德搜索日预算用尽后走地图点选；按 §4.5.6 清单用 Web 服务 Key 实测并回填 |
| **P1** | 出行方式模型、路段判定、5 种方式路线、地图页展示 | 直线 2.3 公里但步行 6.7 公里的相邻点判为非步行；切换自驾 / 非自驾后路段方式与路线随之变化；估算值可辨识 |
| **P2** | 校准搜索框与多候选；搜索适配层按能力对等路由到高德（高德端点已在 P0.5 就位） | 同名点位可从候选中选择；关闭腾讯 Key 后区域 / 周边 / 矩形搜索仍可用 |
| **P3** | 周边 / 视野内搜索；顺路优化改用矩阵 | 「附近找吃的」按距离升序；优化后按矩阵耗时计算的总移动时间下降 |

每期仍按 `AGENTS.md` 验收清单执行：`npm run build:weapp` 与 `npm run build:h5` 通过、改动文件 `tsc` 无新增错误、开发者工具实测留证、无 emoji、降级可辨识。

---

## 8. 开放问题

1. **已确认**：账户类型是个人开发者，本文的 200 / 6,000 口径适用；电动车矩阵无法开通，路段判定按 §5.1 的方案定稿。
2. **步行矩阵 11-27 返回 121 的消耗来源待查**：121 表示当日用量已达上限，次日已恢复。可以在控制台「调用统计」查看当天步行一行的实际用量；额度是账号下全部 Key 共用的，其它 Key 的调用也会计入。
3. **`MapContext.getRegion`** 在开发者工具中的可用性尚未验证；不可用时矩形搜索退回点位包围盒。
4. ~~高德 `getRidingRoute` 返回结构~~ **已解决**：实测为 `route.paths[].rides[]`（每条含 distance / duration / action / road / instruction / polyline），见 P19 与配套实测文档 §3.2。
5. **骑行门槛是否按城市区分**：重庆这类山地城市骑行偏少，是否默认关闭骑行类（`allowRide=false`）或按城市配置。
6. 企业认证后地点搜索额度从 200 提升到 2,000、其余接口到 300,000，是否在计划内。
7. **矩阵并发额度的实际表现**：官方口径是每秒计算的对数不超过 5，超过时是否被限流、返回什么状态码，未实测。
8. **Web 服务 Key 的三项控制台设置**需确认：IP 白名单为空、数字签名关闭、个人 QPS 数值（决定 `amapLimiter` 的参数）。
9. **v5 公交的 `city1` 是否只接受 citycode**（文档口径）。若城市元数据接口不可用，公交备源整体不可用，需评估是否保留一张「直辖市 citycode」静态表兜底。
10. **四项只有文档口径的细节**需 Web 服务 Key 实测：v5 无路线时的返回形态、`region` 能否精确到区县 adcode、`polygon` 的矩形简写、`segments` 内的点串结构。清单见 §4.5.6。
11. **是否保留小程序 Key 作为第二备源**（两把 Key 各带一套请求封装）。本方案按单 Key 迁移设计，不保留；若希望迁移期零风险，可让 SDK 路径保留到 §4.5.6 验证通过后再删除。

---

## 附录 A：探测记录（2026-11-27）

共 17 个只读请求（腾讯 10 个、高德 7 个），使用项目现有 Key，脚本放在仓库外。另有 2026-11-28 的控制台账户额度截图，以及你在示例中心做的一次步行矩阵在线测试（`status 0`，结构为 `rows[].elements[]`，含 `duration`）。坐标为重庆（GCJ-02），解放碑 `29.5567,106.5768`、洪崖洞 `29.5648,106.5786`、磁器口 `29.5817,106.4507`、李子坝 `29.5536,106.5189`。

| # | 请求 | 结果 | 结论 |
|---|---|---|---|
| T1 | 腾讯 `/ws/distance/v1/?mode=walking`，1 起点 → 3 终点 | `status 121` 此 key 每日调用量已达到上限 | 步行矩阵当日已耗尽（次日恢复，在线测试正常）；旧路径能被服务端识别，但控制台列出的地址是 `/distance/v1/matrix`，实施时统一 |
| T2 | 腾讯 `/ws/distance/v1/matrix?mode=ebicycling` | `status 113` 此功能未被授权 | 电动车矩阵未授权（已确认无法开通） |
| T3 | 腾讯 `mode=straight`，1 → 2 | `status 0`；`rows[0].elements = [{distance: 917}, {distance: 5611}]` | 结构为 `rows / elements`；直线无时长 |
| T13 | 腾讯 `mode=driving`，1 → 2 | `status 0`；`[{distance: 4577, duration: 641}, {distance: 9409, duration: 1155}]` | 时长单位秒；驾车矩阵有额度；证实 P-1 |
| T4 | 腾讯 `/ws/direction/v1/transit/`，解放碑 → 磁器口 | `status 0`；距离 34407、耗时 115；`steps[0].mode = WALKING`，点串在步骤内 | 公交无整体点串；耗时单位分钟 |
| T5 | 腾讯 `/ws/direction/v1/ebicycling/`，解放碑 → 李子坝 | `status 0`；`mode EBICYCLING`，距离 12093、耗时 38，点串 2052 个数 | 电动车路线可用；压缩格式同驾车 |
| T6 | 腾讯 地点搜索，矩形 + `page_index` + `added_fields=category_code` | `status 0`；`count 249`，返回 10 条；含 `category_code`（如 221700）、`ad_info` | 矩形搜索、分页、分类编码可用 |
| T7 | 腾讯 地点搜索，周边 1000 米 + `filter=category=美食` + `orderby=_distance` | `status 0`；`_distance` 34.51 → 50.86 → 54.24 升序；`category` 为「美食:火锅」 | 周边搜索、分类过滤、距离排序可用 |
| T8 | 腾讯 `/ws/place/v1/suggestion`，`keyword=洪崖` | `status 0`；`count 100`，返回 10 条；含同名不同类的点位 | 输入提示可用；多候选有必要 |
| T9 | 腾讯 `/ws/district/v1/getchildren?id=500000` | `status 0`；37 个区县及中心点；`data_version 20260917` | 可作每日地理范围的依据 |
| T10 | 高德 `/v3/distance`，`destination` 两个 | `status 0`，`INVALID_PARAMS`（20000） | `destination` 只支持 1 个 |
| T10' | 高德 `/v3/distance`，`type=1`，单目的地 | `status 1`；距离 9733、时长 1148 秒 | 驾车距离测量可直调 |
| T14 | 高德 `/v3/distance`，`type=3`（步行） | `status 1`；距离 1108、时长 1346 秒 | 步行距离测量可直调（5 公里内） |
| T11 | 高德 `/v4/direction/electrobike` | `errcode 10012 INSUFFICIENT_PRIVILEGES` | 旧版无权限 |
| T15 | 高德 `/v5/direction/electrobike`，`show_fields=cost,polyline` | `status 1`；距离 11166 米、时长 2735 秒，带分步点串 | v5 电动车路线可直调 |
| T12 | 高德 `/v3/place/text`，`keywords=洪崖洞&city=重庆` | `status 1`；`count 98`；含 `typecode`、`biz_ext{rating, open_time}` | 关键字搜索可直调，字段比输入提示丰富 |

探测脚本与输出保存在仓库外的临时目录，未进入工作区。工作区内本轮只新增本文档、姊妹文档与配套实测文档。

> 2026-11-28 增补：第二轮全量核测 P1~P20（腾讯 12 + 高德 8，全部成功）已单独成文：[2026-11-28-map-api-call-reference.md](./2026-11-28-map-api-call-reference.md)，含逐接口调用规范、返回结构实测字段与待修改接口清单（§4）。新增的关键结论：骑行矩阵与骑行路线可用；输入提示支持区级 region + 分类 filter（候选发现走输入提示）；区划 search 有同名干扰需按 level 过滤；高德全部端点直调可用、骑行结构为 `paths[].rides[]`。
