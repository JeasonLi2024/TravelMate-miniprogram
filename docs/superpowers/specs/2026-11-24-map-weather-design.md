# 三阶段地图 × 天气拓展设计（地图页 / 天气服务 / 路线回顾）

> 日期：2026-11-24 · 状态：已实现（M1–M4 落地，M5 验证完成）· 依据：2026-11-22 三阶段拓展设计 + 竞品检索（Placify / 迷雾 / 旅迹 PhotoTrail / 猫途鹰足迹 / 腾讯位置服务与和风天气官方文档）
>
> ## 实现状态（2026-11-24）
> - **M1 天气链路** ✅：weather 云函数（qweather 主源 + caiyun/amapWeather 接口预留 + 3h weathercache）已部署并配置环境变量（注意：和风响应为 gzip，云函数侧已做 zlib 解压）；types/weatherApi/mock/详情页 WeatherBar 组件（天气条 + 半屏抽屉 + 城市搜索）双端验证，小程序端真实天气已跑通。
> - **M2 地图页骨架** ✅：`subpackages/review/pages/map/index`（stage=planning|ongoing|finished）+ 腾讯 WebService 薄封装 `src/utils/qqmap.ts`（未引 SDK，避免改 package.json；Key 在常量）+ 行前/行中/行后三入口。planning 模式点位 callout + 底部列表 ⇄ 地图联动 + 相邻点步行/驾车耗时（失败降级 haversine）双端验证。
> - **M3 互动层** ✅：finished 照片气泡（customCallout + CoverImage，cloud:// 经 getTempFileURL，失败退化纯计数）+ 统计条；ongoing「📍我到了这里」（getLocation → trips.updateMyLocation）+ 成员位置点；回放彩蛋复用活点地图 canvas（修复 projectPoints 旧签名 bug）并新增 ⏸/‹› Day 逐日切换。
> - **M4 联动增强** ✅：reminder_scan 行前提醒（D-3/D-1）注入天气文案（失败降级普通文案）已部署；清单 weatherAdjust（雨→雨具/高温→防晒/低温→保暖，生成时按天气加项并 toast）H5 验证；ai recommend/blindbox/guide 入参 `weather?` 预留字段；H5 mock 补齐。
> - **已知边界**：app.json 已声明 `scope.userLocation` + `requiredPrivateInfos:getLocation`；小程序后台 request 域名 `https://apis.map.qq.com` 已配置；seed 数据照片为假 cloud:// fileID，气泡缩略图自动退化为计数（真实上传照片会显示缩略图）。
## 1. 背景与目标

三阶段主线（行前共创 / 行中记录 / 行后回顾）已落地打包清单、AA 账本、行程提醒、回顾海报。本次补齐空间与自然两条体验线：

- **地图元素**：行前看地点分布、行中看今日路线与同伴位置、行后看全程路线回放（竞品验证：地图是旅行产品"回看与分享"的核心载体）
- **天气组件**：场景化展示 + 城市搜索 + 提醒/清单/AI 联动（行前"带伞"类决策是刚需）

### 已确认的关键决策

| 决策点 | 结论 |
|---|---|
| 架构 | **方案二**：全屏地图页（分包新页面，stage 参数分模式）+ 详情页轻入口；首页不加地图/天气入口 |
| 成员位置 | **静态点位 + 轻量汇报**（"我到了这里"按钮触发上报，无后台持续定位） |
| 天气结合深度 | 四场景全做：展示+搜索 / 提醒联动 / 清单联动 / AI 预留字段 |
| 行后回顾形式 | **A+B 组合**：照片气泡地图为默认视图，▶ 逐日回放动画为触发式彩蛋 |
| 外部服务 | 多供应商降级；**本期只实现主源，适配器接口预留**（备源 Key 到位后补实现） |
| 回顾海报 | 路线缩略图融入海报（原方案 C）作为可选增强，延后评估 |

## 2. 数据模型（13 → 14 集合，仅新增 1 个）

```jsonc
// weathercache（新增）：天气缓存，同一 cityKey 3 小时内复用
{ "_id", "cityKey", "cityName", "updatedAt", "forecast": { "provider", "days": [...] } }

// trips（扩展字段）：行中轻量位置汇报，成员少故内嵌文档
trips.memberLocations: { "<openid>": { "lat", "lng", "updatedAt" } }

// checkins / itineraries / votes.options：零改动，已有 lat/lng（GCJ-02）
```

坐标系统一 GCJ-02（微信 map 组件与腾讯/高德 API 原生一致，无需纠偏）。

## 3. 云函数（新建 1 个 + 扩展 2 个）

| 云函数 | action | 说明 |
|---|---|---|
| `weather`（新建） | `getForecast(city)` / `searchCity(keyword)` | 服务端调和风天气（GeoAPI 城市检索 + 每日预报），结果写 weathercache（3h TTL）；入参 `{action, payload}`、返回 `{code,message,data}` |
| `trips`（扩展） | `updateMyLocation(tripId, lat, lng)` | 校验成员身份，写 `memberLocations.<openid>`；getTrip 顺带返回该字段 |
| `reminder_scan`（扩展） | — | 行前提醒（出发前 3 天/1 天）调 weather 取天气拼入文案，失败降级为普通文案 |

### 天气 Provider 适配器（本期只实现主源）

```ts
interface WeatherProvider {
  name: string;
  getForecast(city: { name?: string; lat?: number; lng?: number }): Promise<Forecast>;
  searchCity(keyword: string): Promise<City[]>;
}
// providers: qweather（已实现）；caiyun / amapWeather（接口已留，备源 Key 到位后补）
// 环境变量 QWEATHER_PROVIDERS=qweather（逗号分隔，按序自动切换）
```

- 和风专属 API Host：通过云函数环境变量 `QWEATHER_API_HOST` / `QWEATHER_API_KEY` 配置（Key 已在会话中提供，**不写入代码库与文档**）
- 失败/超配额/解析异常 → 按序切下一个 provider；全部失败返回 code≠0，前端静默降级

## 4. 地图页（`subpackages/review/pages/map`）

全屏地图页，参数 `?tripId=x&stage=planning|ongoing|finished`。底层微信 `<map>` 组件（腾讯图层，平台唯一）；POI 搜索/逆解析/路线规划走 `qqmap-wx-jssdk` 前端直连 `https://apis.map.qq.com`（腾讯 KEY 前端常量 + 域名白名单防盗用）。

### 三阶段模式

| 模式 | 地图内容 | 交互 |
|---|---|---|
| **planning** | 目的地城市 + 全部行程项 marker（赭金圆点） | 底部抽屉列表 ⇅ 地图双向联动；marker callout 显示名称/预计时长/备注摘要；相邻点显示步行·驾车耗时；"搜索附近的点"仅作参考**不写库** |
| **ongoing** | 顶部精简天气条 + 今日行程实线 polyline + 已打卡点照片气泡 + 成员位置点（彩色头像 marker） | 「📍我到了这里」按钮 → `wx.getLocation` → `updateMyLocation`；成员点点击显示昵称+时间 |
| **finished** | 全程路线 + 全部打卡照片气泡 + 底部统计条（📷 打卡数 · 🛣️ haversine 里程估算） | 右上角「▶ 回放」：路线按 Day 逐段生长 + 照片随停留点浮现，⏸ 暂停 / ‹› 切换 Day；纯前端动画不落库 |

### 详情页集成点

- 行前/行中：顶部天气条（今/明两天），点击展开半屏抽屉（未来 3 天逐日预报，和风配额支持时至多 7 天 + 🔍 任意城市搜索）
- 行中 📋行程 Tab：顶部「🗺️ 打开地图」胶囊 → stage=ongoing
- 行后 🗺️地图 Tab：改为入口卡（路线缩略示意 + 统计 + 「进入回顾地图」）→ stage=finished
- 行前 🎒准备 Tab：加「查看目的地地图」入口行 → stage=planning

## 5. 天气呈现与联动（四场景）

1. **展示 + 搜索**：详情页天气条 + 半屏抽屉（weather.getForecast / searchCity）
2. **提醒联动**：reminder_scan 行前提醒文案注入天气（"明天大理小雨，记得带伞"）
3. **清单联动**：checklistTemplates 规则库新增 `weatherAdjust(weather)` —— 距出发 ≤3 天生成清单时按天气加项（雨→雨具 / 高温→防晒 / 低温→保暖），页面提示"已按天气调整 N 项"
4. **AI 预留**：ai 云函数 recommend/blindbox/guide 入参增加可选 `weather` 字段，规则实现暂忽略，LLM 接入后生效

## 6. 降级策略（多供应商 + 零依赖兜底）

```
天气：qweather → (预留 caiyun/amapWeather) → 静默降级（隐藏天气条 / 提醒普通文案 / 清单不调整）
地图数据（路线/POI）：qqmap-wx-jssdk → (预留高德 WebService) → 直线连接 + haversine 距离估算
地图显示：腾讯 <map>（平台限制不可换）→ KEY 失效时提示卡 + 列表模式兜底
定位：授权被拒 → 仅「我到了」按钮引导开启，其余不受影响
```

原则：**任何外部服务不可用，核心浏览与协作功能不受影响**；降级全部静默，不打断用户。

## 7. H5 端

- `src/data/weather.ts` / `src/data/mapPoi.ts` mock 模块（`export default data => result`），cloud.ts 静态映射注册
- 地图区以静态示意图 + 列表联动呈现（H5 无 map 组件），三阶段交互逻辑与 weapp 一致

## 8. 分期实现（每期 `build:weapp` 验证）

1. **期 M1 · 天气链路**：weather 云函数（控制台配置 `QWEATHER_API_HOST`/`QWEATHER_API_KEY` 环境变量）+ weathercache 集合（init_db 重建）+ provider 适配器 + api/mock + 详情页天气条与搜索抽屉
2. **期 M2 · 地图页骨架**：map 页三阶段渲染 + qqmap-wx-jssdk 接入（KEY 常量）+ mp 后台 request 域名加 `https://apis.map.qq.com` + 行前列表联动
3. **期 M3 · 互动层**：行后照片气泡 + 统计条 + ▶ 逐日回放动画 + 行中"我到了"汇报（trips.updateMyLocation）+ 成员位置点
4. **期 M4 · 联动增强**：reminder_scan 天气文案 + 清单 weatherAdjust + ai 预留字段 + H5 mock 补齐
5. **期 M5 · 验证**：全链路冒烟（三阶段导航 / 天气抽屉 / 回放动画 / 降级路径）

## 9. 边界与未来升级

- **跨行程足迹地图**（方案三方向）：聚合所有行程的跨城足迹，独立产品线，本轮明确不做，架构上 stage 参数已为其留扩展位
- **海报路线缩略图**：回顾海报加"全程路线 + 里程"块，作为独立小增强延后
- **回放导出视频**：借鉴 Placify 动态旅行视频，依赖 Canvas 逐帧导出，延后
- **订阅消息推送**：天气预警推送，依赖订阅消息模板，与既有提醒推送同批接入
- **备源实现**：彩云/高德 Key 申请到位后，按 provider 接口补 ~100 行实现即可生效
