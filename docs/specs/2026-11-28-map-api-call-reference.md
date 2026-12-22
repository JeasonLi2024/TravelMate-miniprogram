# 地图服务接口调用规范与实测记录（2026-11-28 全量核测）

> 日期：2026-11-28 · 状态：**实测记录 · 已核测（未实施，未改任何代码）**
> 定位：本文是地图适配层全部接口的「调用规范 + 实测记录」总表，与 [2026-11-27-map-service-refinement-design.md](./2026-11-27-map-service-refinement-design.md)（细化设计，含文件级差异清单）配套阅读；该设计文档回答「怎么改」，本文回答「接口到底怎么调、返回什么、能不能用」。
> 记录编号：`T1~T15` 为 2026-11-27 的 17 个请求（见细化设计附录 A），`P1~P20` 为本文 2026-11-28 的 20 个请求；`A1~A14` 为高德 Web 服务 Key 的待验证项（见 §3.3 与细化设计 §4.5.6，尚未执行）。
> 测试坐标（重庆，GCJ-02）：解放碑 `29.5567,106.5768`、洪崖洞 `29.5648,106.5786`、磁器口 `29.5817,106.4507`、李子坝 `29.5536,106.5189`；高德坐标经度在前。

---

## 0. 计量与配额（已确认）

距离矩阵官方概述与控制台口径（2026-11-28 确认）：

- **按「计算次数」计量（非请求次数）**：每计算一对起终点距离计 1 次。
- **并发计算量**：以秒为单位，一秒内计算 1 对计 1 次。官方示例：一次请求计算 10×10 = 100 对，同一秒发 5 次请求，并发计算量为 500 次/秒。
- 本 Key 为**个人开发者**：距离矩阵每个可用 mode **分别**享有 6,000 次/日 + 5 次/秒并发；额度是账号下全部 Key 共用的。
- **推论（设计已固化）**：一次「1 起点 → N 终点」请求就是 N 的并发，会超个人开发者的 5 并发限制。**矩阵只能发单对（1 起点 → 1 终点）请求**，限速 4 次/秒恰好不超并发。「一对多 ≤ 200 / 多对多 ≤ 625」只是接口格式上限，商业授权（并发 625）才可用。
- 控制台「账户额度」页显示的是**分配比例**（已分配 / 总额度），不是当日剩余量；当日用量看「调用统计」（有 1~24 小时延时）。

其余接口配额（个人开发者，来自配额页 + 控制台）：地点搜索 200 次/日、输入提示 6,000 次/日、行政区划 6,000 次/日、路径规划各方式 6,000 次/日；高德按**月**按服务组合并计量（基础 LBS 15 万、基础搜索 5,000）。

---

## 1. 接口可行性总表

| # | 源 | 接口 | 状态 | 关键结论 |
|---|---|---|---|---|
| P1 | 腾讯 | 矩阵 `walking` 单对 | 可用 | 距离 1094 米、时长 994 秒；昨日 121 已重置 |
| P2 | 腾讯 | 矩阵 `bicycling` 单对 | 可用 | **首次实测可用**：11616 米、3671 秒 |
| P3 | 腾讯 | 矩阵 `driving` **POST** 1→2 | 可用 | POST JSON 表单可用；时长含实时路况 |
| T13 | 腾讯 | 矩阵 `driving` GET 1→2 | 可用 | `rows[].elements[]` 结构 |
| T3 | 腾讯 | 矩阵 `straight` | 可用 | 只有 `distance`，无 `duration` |
| T2 | 腾讯 | 矩阵 `ebicycling` | 不可用 113 | **已确认无法开通** |
| P4 | 腾讯 | 路线 `driving` | 可用 | 26 分钟（分钟单位）；含 `taxi_fare` / `restriction` |
| P5 | 腾讯 | 路线 `walking` | 可用 | 1197 米、18 分钟 |
| P6 | 腾讯 | 路线 `bicycling` | 可用 | **首次实测可用**：11616 米、61 分钟，与矩阵一致 |
| T5 | 腾讯 | 路线 `ebicycling` | 可用 | 12093 米、38 分钟，压缩格式同驾车 |
| T4 | 腾讯 | 路线 `transit` | 可用 | 无整体点串，点串在 `steps[].polyline` |
| P7 | 腾讯 | 地点搜索 `region(adcode,2)` | 可用 | **区县级限定有效**：491 条全部在渝中区 |
| P8 | 腾讯 | 地点搜索 `filter=category=编码` + 第 2 页 | 可用 | 编码过滤与 `page_index` 分页均有效 |
| T6 | 腾讯 | 地点搜索 `rectangle` | 可用 | 矩形 + `category_code` 可用 |
| T7 | 腾讯 | 地点搜索 `nearby` + `orderby` | 可用 | 周边搜索按距离排序可用 |
| P9 | 腾讯 | 输入提示 `region=渝中区`（区级） | 可用 | **区级限定有效**：结果全部在渝中区 |
| P10 | 腾讯 | 输入提示 + `filter=category=文化场馆`（名称） | 可用 | count 23，全部为渝中区博物馆 |
| P11 | 腾讯 | 输入提示 + `filter=category=230000`（编码） | 可用 | 与名称过滤结果完全一致 |
| P12 | 腾讯 | 行政区划 `search` | 可用 | **有同名干扰项**（长春「重庆街道」等），须按 `level` 过滤 |
| T9 | 腾讯 | 行政区划 `getchildren` | 可用 | 重庆 37 区县 + 中心点 |
| P13 | 高德 | `/v3/place/text` `types=110200` | 可用 | 按类型检索可用，count 600 |
| P14 | 高德 | `/v3/place/around` 直调（radius/分页/排序） | 可用 | **比 SDK 方法参数完整**：支持 radius=1000、offset、sortrule |
| P15 | 高德 | `/v3/assistant/inputtips` | 可用 | tips 带 id / adcode / typecode |
| P16 | 高德 | `/v3/direction/driving` 直调 | 可用 | 9621 米、1607 秒；steps 带 `lng,lat;...` 点串 |
| P17 | 高德 | `/v3/direction/walking` 直调 | 可用 | 1108 米、886 秒 |
| P18 | 高德 | `/v3/direction/transit/integrated` 直调 | 可用 | 5 个方案；segments 含 walking + buslines |
| P19 | 高德 | `/v3/direction/riding` 直调 | 可用 | **结构确认：`route.paths[].rides[]`**（非 steps） |
| P20 | 高德 | `/v3/distance` `type=0` 直线 | 可用 | 918 米，`duration` 为 `"0"` |
| T12 | 高德 | `/v3/place/text` keywords | 可用 | count 98，含 `biz_ext.rating` |
| T10' | 高德 | `/v3/distance` `type=1` 驾车 | 可用 | 9733 米、1148 秒 |
| T14 | 高德 | `/v3/distance` `type=3` 步行 | 可用 | 1108 米、1346 秒（仅 ≤5 公里） |
| T15 | 高德 | `/v5/direction/electrobike` | 可用 | 11166 米、2735 秒，带分步点串 |
| T11 | 高德 | `/v4/direction/electrobike` | 不可用 10012 | 无权限，现行文档是 v5 |
| T10 | 高德 | `/v3/distance` 多目的地 | 不可用 20000 | `destination` 只支持 1 个 |

本轮 20 个请求全部成功；两轮合计 37 个只读请求。

---

## 2. 腾讯位置服务：调用规范与实测

### 2.1 距离矩阵 `/ws/distance/v1/matrix`

**调用规范**（GET 与 POST 均实测）：

```text
GET  /ws/distance/v1/matrix?mode={mode}&from={lat,lng}&to={lat,lng}&key=...
POST /ws/distance/v1/matrix?mode={mode}   body: {"key":"...","from":"lat,lng","to":"lat,lng;lat,lng"}
mode: driving | walking | bicycling | ebicycling | straight
```

- 统一用 **`/distance/v1/matrix`**（控制台列出的地址）。项目代码现用的旧路径 `/distance/v1/` 也能被服务端识别（T1），但实施时应统一。
- 计量：每对起终点 1 次计算次数 + 每秒对数计入并发量；个人开发者每 mode 独立 6,000 次/日 + 5 并发 → **只发单对请求**。
- `straight` 只返回 `distance`；`driving` 时长含实时路况（同一点对不同日实测 641 → 778 秒），72 小时缓存会固化某个时段的估计，可接受。

**返回结构（实测确认）**：

```json
{ "status": 0, "result": { "rows": [ { "elements": [ { "distance": 1094, "duration": 994 } ] } ] } }
```

- `distance` 米；`duration` **秒**（可能缺省）；`elements[].status = 4` 表示附近无路（此时 distance 为直线、无 duration）。
- **代码缺陷（P0）**：[qqmap.ts](../../../src/utils/qqmap.ts) L67-L73 解析的是 `result.elements`，恒为空 → 修正为 `result.rows[0].elements[i]`。

**实测记录**：

| 编号 | 请求 | 结果 |
|---|---|---|
| P1 | walking，解放碑→洪崖洞 | 1094 米 / 994 秒（≈16.6 分） |
| P2 | bicycling，解放碑→李子坝 | 11616 米 / 3671 秒（≈61 分） |
| P3 | POST driving，解放碑→{洪崖洞, 李子坝} | 4577 米 / 778 秒；9409 米 / 1503 秒 |
| T13 | GET driving（同 P3 点对，前一日） | 4577 米 / 641 秒；9409 米 / 1155 秒 |
| T3 | straight，解放碑→{洪崖洞, 李子坝} | 917 米；5611 米（无时长） |

### 2.2 路径规划 `/ws/direction/v1/{方式}/`

**调用规范**：`GET /ws/direction/v1/{driving|walking|bicycling|ebicycling|transit}/?from={lat,lng}&to={lat,lng}&key=...`

| 方式 | 实测编号 | 关键参数 | 返回要点 |
|---|---|---|---|
| `driving` | P4 | `policy=LEAST_TIME`（默认）等；`waypoints` ≤30 | `duration` **分钟**；`toll` / `taxi_fare.fare` / `restriction` / `traffic_light_count` / `tags`；`steps[].polyline_idx` |
| `walking` | P5 | 无专有参数 | `steps[].type`（0 普通道路 / 1 天桥 / 2 地下通道 / 3 人行横道）、`road_class` |
| `bicycling` | P6 | `added_fields=ferry_count` 可选 | 同步行 |
| `ebicycling` | T5 | 同 `bicycling` | 同步行 |
| `transit` | T4 | `policy`（LEAST_TIME / LEAST_TRANSFER / LEAST_WALKING / RECOMMEND + NO_SUBWAY 等） | `price`、`bounds`、`duration_1m`；**无整体 polyline**，点串在 `steps[].polyline`（`mode` 为 WALKING / TRANSIT）；TRANSIT 步骤带 `lines[]`（vehicle / title / geton / getoff / price 分 / running_status） |

- 点串统一为前向差分扁平数组（纬度在前），解压公式 `coors[i] = coors[i-2] + coors[i]/1e6`；`polyline_idx = [起, 止]`。
- 矩阵与路线对同一点对的估计差约 8~15%（P1 994 秒 vs P5 18 分钟），属正常，统一以「路线自带值优先」为原则（现状已如此）。
- 距离限制：步行 10 米~300 公里、骑行 10 米~500 公里；起终点附近无道路返回 377~384 系列状态码。

### 2.3 地点搜索 `/ws/place/v1/search/`

**调用规范**：

```text
boundary=nearby(lat,lng,radius[,auto_extend])        radius 10~1000 米；auto_extend=0 不扩大 / 1 逐级扩大
boundary=region(city|adcode[,auto_extend][,lat,lng]) auto_extend=0 仅当前城市 / 1 自动扩大 / 2 限制区县（需区级名称或 adcode）
boundary=rectangle(西南lat,lng,东北lat,lng)
filter=category=名称1,名称2 | 编码1,编码2（≤5 个；category<> 排除；tel<>null 有电话）
orderby=_distance（仅周边搜索）；page_size ≤20；page_index 从 1 起；added_fields=category_code
```

**实测结论**：

- **区县级限定有效**（P7）：`region(500103,2)` + 关键词「景点」→ 491 条，返回全部 `adcode=500103 渝中区`。这是按日约束候选池地理范围的正确姿势。
- **`region(城市,0)` 是整个城市**（P8）：返回含永川区点位——城市级搜索天然覆盖全部远郊区县，「每天的点位限制在某区县」必须用区县 adcode，不能靠城市 + 关键词。
- **编码过滤与分页有效**（P8）：`filter=category=100000`（美食一级编码）+ `page_index=2` 正常翻页。
- 返回字段：`id`、`title`、`address`、`tel`、`category`、`category_code`（需 `added_fields`）、`type`（0 普通 / 1 公交站 / 2 地铁站 / 3 线路 / 4 区划）、`location{lat,lng}`、`ad_info{adcode,province,city,district}`、`_distance`（周边或带定位点的城市搜索）。
- 分类编码实测样例：旅游景点 220000（国家级景点 221700、水族馆 221400、公园 221100）、文化场馆 230000（博物馆 231000、展览馆 231100）、美食 100000（火锅）。

### 2.4 关键词输入提示 `/ws/place/v1/suggestion`

**调用规范**：`GET /ws/place/v1/suggestion?keyword=...&region={城市|区县}&region_fix=1&filter=category=...&key=...`

**实测结论（重要设计变更）**：

- **`region` 支持区县级名称**（P9）：`region=渝中区&region_fix=1` → 结果全部在渝中区。
- **`filter` 同时支持分类名称与编码**（P10 / P11 结果完全一致）：`filter=category=文化场馆` ≡ `filter=category=230000`，count 23，全部为渝中区博物馆。
- 返回字段：`id`、`title`、`address`、`category`、`category_code`、`type`、`location`、`adcode`、`province`、`city`、`district`（平铺，非 `ad_info` 嵌套）；单查询最多 100 条、`page_size` ≤20（需与 `page_index` 同用）。
- **设计结论**：输入提示可以承担「区级 + 分类过滤」的候选发现功能，且额度是地点搜索的 30 倍（6,000 vs 200 次/日）。AI 候选池（联合规划文档 S2）与校准搜索框应**默认走输入提示**，地点搜索只留给必须用 `_distance` 排序、周边半径或矩形的场景。

### 2.5 行政区划 `/ws/district/v1/search` 与 `/getchildren`

- `search?keyword=重庆`（P12）：返回重庆市（`id=500000`、`level=1`、中心点 `29.562686,106.55172`），**同时返回同名干扰项**（吉林长春「重庆街道」、河南洛阳「重庆路街道」，`level=4`）。调用方必须按 `level ≤ 2` 过滤或 `fullname` 精确匹配。
- `getchildren?id=500000`（T9）：37 个区县 + 各自中心点，`data_version 20260917`。
- 返回 `id` / `name` / `fullname` / `level` / `location` / `cidx`；`polygon` 经度在前（与路线点串纬度在前相反）。
- 区划数据极少变化，缓存 30 天。

---

## 3. 高德：调用规范与实测

§3.1 与 §3.2 的实测全部经 WXJS 公共参数直调（旧微信小程序 Key）；**S4 已迁移到 Web 服务 Key + 2.0 接口（§3.3 已实测，代码同步重写），§3.1/§3.2 保留作 v3 行为档案**。

### 3.1 搜索类

| 接口 | 编号 | 关键参数 | 返回要点 |
|---|---|---|---|
| `/v3/place/text` | P13 / T12 | `keywords` 或 `types`（二选一）；`city` + `citylimit=true`；`offset` ≤25；`page` | `pois[]`：`id`、`name`、`typecode`、`location "lng,lat"`、`adname`、`biz_ext{rating, cost, open_time}`、`photos` |
| `/v3/place/around` | P14 | `location`、`keywords`、`radius=1000`、`offset`、`page`、`sortrule=distance` | 同上 + `distance`（米，仅周边搜索返回）；**直调参数比 SDK `getPoiAround` 完整**（SDK 不透传 radius/分页/排序，默认 radius 5000） |
| `/v3/assistant/inputtips` | P15 | `keywords`、`city`、`citylimit` | `tips[]`：`id`、`name`、`district`、`adcode`、`location`（部分 tips 无坐标）、`typecode` |

### 3.2 路线类（全部实测）

| 接口 | 编号 | 返回结构（实测字段） |
|---|---|---|
| `/v3/direction/driving` | P16 | `route.paths[]`：`distance` 米、`duration` **秒**、`strategy`、`tolls`、`restriction`、`traffic_lights`；`steps[].polyline` 为 `"lng,lat;lng,lat"` 字符串（经度在前） |
| `/v3/direction/walking` | P17 | `route.paths[].steps[]`：`instruction`、`polyline`、`walk_type` |
| `/v3/direction/transit/integrated` | P18 | `route.distance`、`route.transits[]`：`cost`、`duration` 秒、`nightflag`、`walking_distance`、`segments[]`（段内 `walking.steps` + `bus.buslines[]` + `entrance` / `exit` / `railway`）；`city` 必填、跨城加 `cityd` |
| `/v3/direction/riding` | P19 | **`route.paths[].rides[]`**（不是 steps）：每条 `distance`、`duration`、`action`、`road`、`orientation`、`instruction`、`polyline "lng,lat;..."`。官方未文档化，以此为准 |
| `/v5/direction/electrobike` | T15 | `route.paths[]`（`show_fields=cost,polyline` 时带分步点串）；v4 无权限 |
| `/v3/distance` | P20 / T10' / T14 | `results[]`：`distance` 米、`duration` 秒；`type=0` 直线（duration 为 "0"）/ `1` 驾车 / `3` 步行（≤5 公里）；`origins` ≤100 个用 `\|` 分隔、`destination` 仅 1 个 |

**跨源一致性**（解放碑→李子坝，驾车）：腾讯矩阵 9409 米 / 腾讯路线 9498 米 / 高德路线 9621 米 / 高德测距 9733 米，差异 < 4%；步行（解放碑→洪崖洞）：腾讯 1094~1197 米 / 高德 1108 米。双源互换时坐标与量纲统一后可直接互备。

### 3.3 路径规划 2.0 与搜索 POI 2.0（Web 服务 Key · **已实测 2026-11-28**）

> 来源：[路径规划 2.0](https://lbs.amap.com/api/webservice/guide/api/newroute)、[搜索 POI 2.0](https://lbs.amap.com/api/webservice/guide/api-advanced/newpoisearch)。2026-11-28 用新申请的 Web 服务 Key 完成 A1~A14 验证（细化设计 §4.5.6 清单；QPS 类干扰已避开配额窗口），**本节结论与实现一致**（`src/utils/amap.ts` 已按此重写）。
> 账户口径（控制台截图）：基础 LBS 15 万次/月、基础搜索 5,000 次/月、天气 5,000 次/月，**各服务并发上限 3 次/秒**。

**A1~A14 结果汇总**（与文档口径的差异以「实测修正」标注）：

| # | 请求 | 结果与结论 |
|---|---|---|
| A1 | `/v5/direction/driving` 无 `show_fields` | 可用；默认**不返回**耗时与点串（仅 distance 与分段文字） |
| A2 | driving `show_fields=cost,polyline` | `paths[0]` 键为 `distance,restriction,cost,steps`——**顶层无 duration**，耗时在 `cost.duration`（秒，字符串）；`steps[]` 键为 `instruction,orientation,road_name,step_distance,cost,polyline`，`polyline` 为 `"lng,lat;..."` 字符串 |
| A3 | walking `show_fields=cost,polyline` | 同 A2：只有 `cost.duration`（886 秒，解放碑→洪崖洞 1108 米） |
| A4 | bicycling | **顶层 `duration`**（3831 秒）——与 driving/walking 不一致，解析两处都读 |
| A5 | electrobike | 顶层 `duration`（2731 秒），与 T15 一致 |
| A6+补测 | transit/integrated `city1=023&city2=023&AlternativeRoute=1` | 可用，返回 1 条方案；`transits[0]` 键 `cost,distance,walking_distance,nightflag,segments`，耗时在 `cost.duration`（4339 秒，含等车）；**段内 `walking.steps[].polyline` / `bus.buslines[].polyline` 是 `{polyline:"lng,lat;..."}` 包裹对象**（不是字符串），拼接前需 unwrap；地铁线路 name=轨道交通1号线 |
| A7 | `/v5/place/text` keywords+region+city_limit | 可用；pois 基础字段 `id,name,location,typecode,adcode,citycode,adname,address,pname,cityname,pcode,parent,distance`；未带 `show_fields=business` 时无 tel/biz_ext（空值形态为缺省而非空数组） |
| A8 | `/v5/place/text` `types=110200` + `region=500103`（区县 adcode） | **区县级限定有效**——返回全部 `adname=渝中区` |
| A9 | `/v5/place/around` radius=1000+types+sortrule=distance | 距离升序返回（1,19,20,20,25 米） |
| A10 | `/v5/place/polygon` 矩形两顶点（左上\|右下） | **矩形简写有效**，命中区间内景点 |
| A11 | `/v3/config/district` keywords=重庆 | Web 服务 Key **可调 v3 接口**；返回 `citycode=023`、adcode=500000、center |
| A12 | 同请求带与不带 `platform=WXJS` | **带 WXJS 即报 `10009 USERKEY_PLAT_NOMATCH`**——Web Key 必须完全裸调；这也意味着旧小程序 Key + 新代码、或新 Key + 旧 SDK 两条混用路径都不成立 |
| A13 | driving，长江江面两点 | **仍返回 157 米路线**（吸附最近道路）——「无路线」只能按 `paths/transits` 空列表判定，不能靠起终点位置预判 |
| A14 | 连发 6 次 place/text | 第 5、6 次返回 `status=0 infocode=10021 CUQPS_HAS_EXCEEDED_THE_LIMIT`，确认 **QPS=3 次/秒**；10021 归瞬时失败（请求层退避重试 1 次，不熔断） |

**实测修正（相对细化设计 §4.5.3 的文档口径）**：

1. 耗时字段位置按方式分裂：driving/walking 仅 `cost.duration`；bicycling/electrobike 仅顶层 `duration`；transit 在 `transits[0].cost.duration`。实现统一「`cost.duration ?? duration` 两处都读」。
2. transit 段内点串是包裹对象（文档写「参考 v3」，v3 是字符串）。
3. `region` 支持区县 adcode（A8）——细化设计 §4.5.5 原把它列为「需实测」项，现确认可用。
4. A13：无路线判定只看空方案列表；无法到达场景未能构造（江面点也能算路）。
5. A12：任何 SDK 标识参数都会触发 10009——混用路径排除，换 Key 与代码必须同批（已执行）。

**端到端实测（开发者工具，2026-11-28，failed=0）**：注入腾讯全源熔断后——15 段高德 v5 实线路线、9 条矩阵兜底缓存（样例 driving 3178 米/18 分）、无 10009；校准搜索经 `/v5/place/text` 命中「洪崖洞民俗风貌区」；搜索日预算 120 次/日保护触发正常。

---

## 4. 待修改 / 完善 / 优化的接口清单（实施排期依据）

按优先级排列；「文件」列为实现位置，详见细化设计 §6 的文件级差异清单。

| # | 优先级 | 接口 / 能力 | 改动内容 | 文件 |
|---|---|---|---|---|
| 1 | **P0** | 腾讯距离矩阵 | 解析修正为 `result.rows[0].elements[i]`；URL 统一 `/distance/v1/matrix`；`duration` 秒→分钟；`element.status=4` 按无数据处理；**只发单对请求** | qqmap.ts、routematrix.ts |
| 2 | **P0** | 熔断（全部接口） | 粒度细化到 `source + api + mode`；121→daily、113→unauthorized（跨日）、120/5xx 退避不熔断；高德按服务组熔断 | geoCache.ts、qqmap.ts、amap.ts、poisearch.ts、routematrix.ts |
| 3 | **P0** | 名称找坐标 | `poiSearch` 内部改走输入提示（6,000 次/日），地点搜索（200 次/日）仅兜底 | poisearch.ts、qqmap.ts、amap.ts |
| 4 | **P0.5** | 高德新接口迁移 | 换 Web 服务 Key；`amapRequest` 直调取代 SDK（不再带 WXJS 标识参数）；路线迁到 `/v5/direction/*`（5 种方式，`show_fields=cost,polyline`）；搜索迁到 `/v5/place/text`、`around`、`polygon`；v3 `/v3/config/district` 取 `citycode`；错误按 infocode 判定；搜索日预算；删除 SDK 文件。详见细化设计 §4.5 | amap.ts、geoCache.ts、ratelimit.ts、constants.ts、poisearch.ts、routematrix.ts |
| 5 | P1 | 路线规划 | `routePolyline` 扩 5 种方式；`transit` 拼接 `steps[].polyline` 并返回换乘摘要；路线接口增加可选城市上下文 | qqmap.ts、routematrix.ts |
| 6 | P1 | 距离矩阵 | mode 扩 `bicycling`、`straight`（单对）；`decideSegmentModes` 按矩阵时长判定路段方式 | qqmap.ts、routematrix.ts、constants.ts |
| 7 | P1 | 出行方式模型 | `TravelStyle` / `SegmentMode` / `SEGMENT_MODE_RULES`；`Trip.travelStyle` 落库 | types、constants、trips 云函数、generate 页 |
| 8 | P1 | 地图页展示 | 路段文案 / 线型按方式区分；方式切换；增补 walk / bike / bus / car 图标 | map/index.tsx、icons.ts |
| 9 | P2 | 搜索适配层 | 新增 `suggest`、`searchPlaces`（三类 boundary + filter）、`districtChildren`；按能力对等路由到高德（高德端点已在 #4 就位） | poisearch.ts、qqmap.ts、amap.ts |
| 10 | P2 | 校准体验 | 地图内搜索框 + 输入提示下拉 + 多候选列表；保留零配额点选兜底 | map/index.tsx、guide/view.tsx |
| 11 | P2 | 坐标校验消歧 | `verifyGuideCoords` 取多候选按同名/同区县/距离消歧 | poisearch.ts |
| 12 | P3 | AI 候选池 | 输入提示（区级 + 分类）做候选发现——已实测可行，不再占用地点搜索额度 | 见联合规划文档 S2 |
| 13 | P3 | 顺路优化 | 按出行方式矩阵时长做最近邻替代直线 | map/index.tsx、guide/view.tsx |
| 14 | P3 | 周边 / 视野内搜索 | `nearby`（附近找吃）、`rectangle`（视野内找点，依赖 `MapContext.getRegion` 可用性） | map/index.tsx |

---

## 5. 测试执行说明

- 脚本：仓库外临时目录（`%TEMP%\trae-map-probe\probe*.mjs`），Node 直发 HTTPS，只读 GET / POST，不落仓库、不进版本管理。
- Key：运行时从 [qqmap.ts](../../../src/utils/qqmap.ts) / [amap.ts](../../../src/utils/amap.ts) 源码常量读取，未在脚本或输出中留存明文。
- 频控：腾讯间隔 350ms（≈3 次/秒 < QPS 5）、高德间隔 650ms（≈1.5 次/秒 < 实测 QPS 3）；矩阵每请求只算 1 对，不超并发 5。
- 消耗：两轮合计 37 个请求——距离矩阵 8 对（walking 2、bicycling 1、driving 4、straight 1）、路线 9、搜索 12、输入提示 4、区划 2、高德测距 3；占个人开发者日额度比例极小（矩阵 ≤ 0.2%，地点搜索 ≤ 6%）。
- 未实测项：`MapContext.getRegion`（开发者工具）、矩阵并发超限（>5 对/秒）的具体表现、`get_subpois`、`search_by_polygon`（个人开发者配额为 0）、POST 大批量矩阵（商业授权场景）；Web 服务 Key 下的全部 2.0 端点与 v3 行政区划接口（A1 ~ A14，见 §3.3）。

---

## 6. 开发顺序（建议时间线）

三份文档的分工：本文是规范与验收依据，不是开发对象；细化设计是地图侧主干；联合规划是 AI 侧设计。两侧共享矩阵数据、出行方式与适配层扩展，所以按依赖合并成一条时间线，而不是做完一份再做另一份。

| 阶段 | 内容 | 来源 | 前置依赖 |
|---|---|---|---|
| S1 | 矩阵解析修正、统一 `/distance/v1/matrix`、只发单对请求 | §4-1 | 无 |
| S2 | 熔断细化到 `source + api + mode`。腾讯侧完整落地；高德侧先落 key 结构，判定逻辑待 S4 切到 infocode | §4-2 | S1；可与 S3 并行 |
| S3 | `poiSearch` 改走输入提示 + 多候选消歧 | §4-3、§4-11 | 可与 S2 并行 |
| S4 | 高德新接口迁移：Web 服务 Key + 路径规划 2.0 + 搜索 POI 2.0 | §4-4；细化设计 §4.5 | S2；外部前置：Web 服务 Key 已创建 |
| S5 | 出行方式模型 + 区县接地 + 生成后校验重排（联合规划 M1） | §4-7；联合规划 §8 M1 | S1、S3 |
| S6 | 路段按矩阵时长判定 5 种方式 + 路线扩展 + 地图页展示 | §4-5、§4-6、§4-8 | S1、S4、S5 |
| S7 | 搜索适配层扩展 + 校准搜索框多候选 | §4-9、§4-10 | S4、S6 |
| S8 | 候选池选点式生成（联合规划 M2） | §4-12；联合规划 §8 M2 | S5、S7 |
| S9 | 修复闭环 + 周边 / 视野内搜索 + 顺路优化按矩阵（联合规划 M3） | §4-13、§4-14；联合规划 §8 M3 | S7、S8 |

依赖说明：

- **S4 必须早于 S6 与 S7**：新增的骑行 / 电动车 / 公交三种路线方式，以及区域 / 周边 / 矩形搜索，高德备源都由迁移后的 2.0 端点提供。
- **高德熔断只做一遍**：S2 先把 `quota:v2:amap:{服务组}:{日期}` 的 key 结构落好，S4 迁移时只替换判定来源（字符串匹配改为 `infocode`）。
- **S7 之前不动 AI 提示词**：候选池没就位时，选点式生成只会空转。
- 可合并的项：S1 ~ S3 改动小且互不依赖，可作为一个 P0 期一次交付；S9 的「顺路优化按矩阵」若 S6 顺手，可以提前。

每阶段照例走 `build:weapp`、`build:h5`、改动文件 `tsc`、开发者工具实测；解析与参数以本文 §1 ~ §3 为准。
