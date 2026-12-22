# 地图服务优化计划（双源统一架构）

> 日期：2026-11-27
> 状态：规划中（现状盘点完成，优化分期待排期）
> 上游文档：`2026-11-24-map-weather-design.md`（地图/天气原始设计）、`2026-11-25-ai-guide-design.md`（攻略坐标闭环）
> 参考文档：
> - 微信小程序 map 组件：https://developers.weixin.qq.com/miniprogram/dev/component/map.html
> - WebService API 小程序使用指南：https://lbs.qq.com/service/webService/webServiceGuide/miniprogram

---

## 1. 背景与目标

行程地图页（`subpackages/review/pages/map`）与攻略坐标校验已上线，地图能力从「单源腾讯 + 直连线」演进为「**腾讯主源 + 高德备源**」双源架构。本文档：

1. 盘点小程序中已使用的腾讯位置服务与双源适配层现状；
2. 对照官方文档列出可优化点（按价值排序），每项标注双源实现视角；
3. 固化「**一套代码兼容两个底层地图服务**」的架构规范，作为后续所有地图功能的开发约束。

核心目标：调用方永远只面向统一适配层编程，双源差异（接口形态/坐标顺序/错误码/QPS）全部收敛在适配层内，降低开发与纠错成本。

---

## 2. 现状盘点

### 2.1 WebService 数据层（双源已落地）

```
调用方（generate/view/map 页面）
   │  只 import 统一适配层
   ▼
poisearch.ts ─ poiSearch() 主源失败自动切高德
             └ verifyGuideCoords() 攻略坐标混合校验（4 worker + 限速）
routematrix.ts ─ distanceMatrix() 腾讯批量(≤10终点) → 失败切高德逐对
   │
   ├── qqmap.ts   腾讯源实现（placeSearch / distanceMatrix）
   ├── amap.ts    高德源实现（amapPlaceSearch / amapRouteSeg，官方 SDK amap-wx.js）
   └── ratelimit.ts  滑动窗口限速（qqmapLimiter=4/s、amapLimiter=2/s）
```

| 能力 | 腾讯（主源） | 高德（备源） | 统一签名 |
|---|---|---|---|
| POI 搜索 | `/ws/place/v1/search/`（`location.lat/lng` 数值） | `getInputtips`（v3/assistant/inputtips，`location:"lng,lat"` 字符串，经度在前；部分提示词无坐标需跳过） | `poiSearch(keyword, city) → PlaceHit{id,title,address,lat,lng}` |
| 距离矩阵 | `/ws/distance/v1/`（单请求 ≤10 终点） | `getDrivingRoute/getWalkingRoute`（**单对起终点**，备源逐对请求） | `distanceMatrix(mode, from, toList) → DistanceSeg[]{distance,duration}` |
| 路径规划 polyline | 未使用 | 已有单对实现（amapRouteSeg 仅返回 distance/duration，未取 polyline） | ——（优化点 §4.1） |

**双源关键差异（纠错备忘）**：
- 坐标系均为 GCJ-02，结果直接互换，无需转换；
- 高德 key 为「微信小程序」平台类型，**必须经 amap-wx SDK 调用**（直连 REST 报 `USERKEY_PLAT_NOMATCH`），域名白名单需含 `restapi.amap.com`；
- amap-wx SDK 对 status 0（配额/QPS 错误）**success/fail 均不回调**——amap.ts 的 `sdkCall` 以 8s 超时兜底防 Promise 悬置；
- 腾讯配额错误 `status:121`（日配额耗尽）；高德个人 key 实测 inputtips QPS=3（`CUQPS_HAS_EXCEEDED_THE_LIMIT`）；
- QPS 拒绝是瞬时失败（高德源自动重试 1 次，400ms 退避）；「搜索无结果」是确定性结果不重试；
- H5 端 WebService 跨域受限（CORS），`verifyGuideCoords` 直接跳过返回原值。

### 2.2 map 组件层（单源，无双源问题）

[map/index.tsx](../../src/subpackages/review/pages/map/index.tsx)：

| 能力 | 现状 |
|---|---|
| markers | 行程点 + 照片打卡点 + 成员位置点三类，id 分段（行程/打卡从 0、成员从 10000） |
| callout | 文字气泡（白底 #FFFFFF / 边框 #EBE3D5 / 圆角 8 / ALWAYS 常显） |
| customCallout | 打卡点照片气泡（cover-view slot='callout'，marker-id 关联，display ALWAYS） |
| polyline | **点位直连**（#B98E5F width4 arrowLine），行中=今日顺序、行后=全程打卡顺序——非真实道路路径 |
| include-points | 全点位自动缩放视野 |
| show-location | 行中阶段显示当前定位点 |
| 定位 API | `Taro.getLocation`(gcj02)：打卡发布取坐标、地图页「📍我到了这里」汇报成员位置 |

### 2.3 配额治理现状

| 项 | 状态 |
|---|---|
| 限速 | ✅ ratelimit.ts 滑动窗口（腾讯 4/s 留余量、高德 2/s 留余量） |
| failover | ✅ 适配层自动切换（配额/QPS/网络失败均触发） |
| **熔断** | ❌ 无——腾讯 121 后仍逐点试跑空（2026-11-26 实证 18 点位全空） |
| **结果缓存** | ❌ 无——重复生成攻略重复消耗配额 |

---

## 3. 架构规范：一套代码兼容双源（后续开发约束）

**规则 1：调用方禁止直接 import qqmap.ts / amap.ts。** 新增任何地图数据能力（搜索、路径、地理编码、逆解析……）一律在统一适配层加函数，双源各自实现，调用方只面向适配层签名编程。

**规则 2：适配层输出统一数据结构。** 两源差异（字段名、坐标顺序、类型、压缩格式）在源实现内消化：
- 坐标统一 `{lat, lng}` 数值对象（高德 `"lng,lat"` 字符串在 amap.ts 内拆分）；
- 距离/时长统一 `{distance(米), duration(分钟)}`；
- 路线点串统一 `[{latitude, longitude}]`（优化点 §4.1 落地时新建）。

**规则 3：failover 语义分级。** 适配层按错误类别决定行为：

| 错误类别 | 腾讯特征 | 高德特征 | 行为 |
|---|---|---|---|
| 日配额耗尽 | `status:121` | SDK 超时+配额类 info | 切备源 + 置当日熔断标志（P0 待做） |
| QPS 超限 | —— | `CUQPS_HAS_EXCEEDED_THE_LIMIT` | 限速器已防；拒绝为瞬时失败重试 1 次 |
| 无结果 | `POI 搜索无结果` | 同 | 确定性结果，**不切备源不重试**（白耗配额） |
| 网络失败 | errMsg | 同 | 切备源 |

**规则 4：限速按源独立。** 新接口沿用所在源的 limiter（腾讯 4/s、高德 2/s），不得新增裸 `Taro.request`/SDK 调用。

**规则 5：map 组件属性与 MapContext 能力（§4 中非 WebService 项）不涉及双源**，直接使用微信原生能力，无需适配层。

---

## 4. 可优化点（按价值排序）

> 双源标注：`[双源]` 需适配层双实现；`[原生]` map 组件/MapContext 能力，与数据源无关。

### P1-1 真实路线规划 polyline `[双源]`
**现状**：polyline 点位直连，地图上穿越建筑/水域，观感与导航预期不符。
**方案**：适配层新增 `routePolyline(mode, from, to) → {points: [{latitude,longitude}], distance, duration}`：
- 腾讯：`/ws/direction/v1/walking|driving/`，返回压缩点串需前向差分解压（`coors[i] = coors[i-2] + coors[i]/1e6`，官方文档实例 2）；
- 高德：amap-wx `getWalkingRoute/getDrivingRoute` 已有单对实现，扩展返回 `steps[].polyline`（同样逗号分隔字符串拆分，注意可能含 `;` 分段）。
**落地**：行中「今日路线」逐段画真实路径；失败降级现有直连线（双源均失败时）。

### P1-2 polyline 分段文字 segmentTexts `[原生]`
**现状**：路段时长需点开 callout 才能看到。
**方案**：map 组件 polyline `segmentTexts` + `textStyle`（基础库 2.22.0）——distanceMatrix 已产出每段 duration，直接渲染「步行 12 分钟」在路上。与 P1-1 叠加效果最佳。

### P1-3 配额熔断 + 关键词坐标缓存 `[双源·治理]`
**现状**：2026-11-26 腾讯日配额耗尽（status 121）后 verifyGuideCoords 仍 18 点逐个试跑空；POI 坐标几乎不变但重复生成重复消耗。
**方案**：
- 熔断：适配层捕获 121 后置 `quota:tencent:{yyyyMMdd}=true`（storage 持久化），当日后续调用直接跳腾讯源；高德同理（超时+配额 info）；
- 缓存：`geo:{city}:{keyword}`（keyword trim 归一）→ `{lat,lng,title,address}`，命中零 API；「未找到」也缓存（TTL 1 天）防无效关键词反复消耗；
- 收益：攻略重复验证/多用户同城场景配额消耗大幅下降，双源容量近似翻倍基础上再省一截。

### P2-1 点聚合 + marker 碰撞 `[原生]`
**现状**：行后阶段全程点位可 30+，密集区气泡压盖。
**方案**：`MapContext.initMarkerCluster` + marker `joinCluster:true`（行程点/打卡点参与，成员位置点不参与）；3.4.3+ 的 `collision/collisionRelation` 防气泡互压。

### P2-2 一键导航 openMapApp `[原生]`
**现状**：点 marker 仅 focusPoint 居中，无「去这里」出口，攻略→行动闭环断裂。
**方案**：MapContext `openMapApp({latitude, longitude, destination})` 拉起地图 APP 导航；行程点 callout/底部详情卡加「导航」按钮。

### P2-3 poitap 点选补坐标 `[原生]`
**方案**：map `bind:poitap`（2.3.0+ 返回 `{name, longitude, latitude}`）/ `bind:tap`（2.9.0+ 返回经纬度）——攻略草稿中 verifyGuideCoords 未命中的点位，提供「地图上点选校准」入口。**零 API 消耗**，是配额耗尽时的人工兜底终态。

### P3-1 真地图轨迹回放 moveAlong `[原生]`
**现状**：marauders 羊皮纸 canvas 回放（自绘投影，品牌特色）。
**方案**：MapContext `moveAlong`（marker 移动轨迹回放，`interpolatepoint` 事件）加「真实地图回放」开关——打卡照片气泡沿途弹出，行后分享场景增强。羊皮纸版保留。

### P3-2 视觉与体验增强 `[原生]`
| 项 | 方案 |
|---|---|
| 实时路况 | `enable-traffic`（行中开启，判断景点间通勤压力） |
| 3D 楼块 | `enable-3D` + `enable-overlooking`（景点密集区） |
| 碰头圈 | `circles` 成员位置 200m 圆（配合「我到了这里」会合场景） |
| 缩放保护 | `min-scale`/`max-scale` 防误操作缩到星图 |

### P3-3 个性化地图样式 `[付费·可选]`
`subkey` + `layer-style` 定制背景/道路/POI 颜色为 #FAF6EF 暖纸色系（与品牌视觉统一）。需 MP 平台付费管理开通，按预算决策。

---

## 5. 实施分期

| 期 | 内容 | 涉及文件 | 依赖 |
|---|---|---|---|
| **P0** | P1-3 熔断+缓存 | poisearch.ts / ratelimit.ts（或新建 geocache.ts） | 无 |
| **P1** | P1-1 真实路线 polyline + P1-2 segmentTexts | routematrix.ts（加 routePolyline）、qqmap.ts、amap.ts、map/index.tsx | 无 |
| **P2** | P2-1 点聚合 / P2-2 openMapApp / P2-3 poitap 点选 | map/index.tsx、guide/view.tsx（点选校准入口） | 无 |
| **P3** | P3-1 moveAlong / P3-2 视觉增强 / P3-3 个性化样式 | map/index.tsx | 个性化样式需付费开通 |

验收要点：
- P0：模拟腾讯 121（临时错误 key）验证熔断生效；重复生成攻略验证缓存命中数；
- P1：真实路线与直连线在弱网/双源失败下正确降级；segmentTexts 在基础库 <2.22.0 设备上不报错（特性检测）；
- P2：聚合后点击簇展开正常；openMapApp 真机验证（开发者工具不支持拉起地图 APP）；poitap 校准后写入云端坐标。

---

## 6. 风险与注意

1. **配额预算**：双源并行后总配额 ≈ 腾讯日配额 + 高德日配额，但高德个人 key QPS=3 低于腾讯 5——限速器参数（4/2）勿随接口增加而放宽；
2. **基础库版本**：segmentTexts(2.22.0)/collision(3.4.3)/moveAlong 需特性检测降级，低版本走现状；
3. **amap-wx SDK 无类型**：`@ts-ignore` 引入（src/libs/amap-wx.js V1.3.0），升级 SDK 需回归 sdkCall 超时兜底；
4. **polyline 解压陷阱**：腾讯压缩串是**扁平数组**（lat,lng 交替），解压公式依赖前两项原值，不得分段乱序处理；高德 steps[].polyline 是 `"lng,lat;lng,lat"` 字符串且经度在前——统一适配层必须各自消化后再输出统一结构；
5. **H5 端**：所有 WebService 能力维持 CORS 跳过现状；map 组件能力（聚合/segmentTexts 等）在 H5 由 Taro 组件映射，部分属性无效但不报错，验证以 weapp 为准。
