# 搭子信任与安全层设计（靠谱档案 / 行程透明卡 / 安全确认）

> 日期：2026-11-24 · 状态：**已实现并通过双端验证（2026-11-25）** · 依据：2026-11-24 市场调研（墨鱼旅行停摆暴露的搭子信任危机 / Polarsteps 旅行记录与隐私理念 / 携程 AI 行程规划 / Spotify Wrapped 2026）+ 既有《三阶段地图 × 天气拓展》架构
>
> 实施记录（2026-11-25）：
> - **T1 互评闭环** ✅ reviews 集合 + rateTripmates 幂等互评 + 半屏互评抽屉 + 引导条（weapp 云端验证：t_dali 5 位待评 → 互评聚合 avgStar 正确）
> - **T2 靠谱档案** ✅ trustProfile 聚合（finishTrip 全员 completedTrips/lastTripAt，互评原子更新 ratings）+ 成员 Tab 星级 + TrustDrawer + login 透传（weapp 验证：★4.7/★4/暂无评价/新搭子 保护规则全部正确）
> - **T3 安全确认** ✅ reminder_scan D-2 08:00 safety_confirm 提醒（已部署）+ confirmSafety 幂等留痕（云端验证：首确认 code 0，重复 already:true）+ 确认卡/应急三格 UI（H5 验证：1/2 → 确认 → 2/2）
> - **T4 透明卡** ✅ getTripPublicCard 免登录脱敏接口 + H5 sharecard 页（@cloudbase/js-sdk CDN 1.3.0）+ 小程序预览页（信誉墙/进度/应急/脚标全要素渲染验证通过）+「报平安」入口 + 复制链接
> - **T4 补充（2026-11-25 双端全通）**：H5 数据通道落地为**独立 `publiccard` 云函数 + 未登录模式直调**——微信云开发匿名登录不可用（100007），改用「未登录用户访问云资源」+ 云函数安全规则函数级放行（`{"publiccard": {"invoke": true}}`，优先级高于通配符 `auth != null`）；weapp/统一通道亦切换至 publiccard（main 兼容 `{tripId}` 与 `{action,payload}` 两种入参）；云端 trips 保留 getTripPublicCard 分支未删
> - **待办**：无（H5 透明卡已完整渲染验证：封面/信誉墙/进度/应急/脚标全通过）；后续轮次 C（AI 攻略）→ B（年度报告）→ D（协作增强）

## 0. 迭代路线图（本轮为 A，后续 C→B→D）

本轮市场调研确定四个迭代方向，按序拆分实施，每轮走独立「设计→计划→实现」循环：

1. **A. 搭子信任与安全层**（本轮）—— 直击搭子赛道最大痛点：信任缺失
2. **C. AI 攻略升级** —— LLM 接入攻略生成 + 路线优化，为后续方向解锁 AI 能力
3. **B. 年度旅行报告** —— Wrapped 式 AI 旁白回顾（依赖 C 的 LLM 能力）
4. **D. 协作记录增强** —— Travel Buddies 式共同书写（依赖 A 的信任体系）

## 1. 背景与目标

- **行业痛点**：头部搭子平台墨鱼旅行（2000 万用户）停摆，媒体曝光大量搭子骗局——信任缺失是赛道最大的流失原因
- **产品机会**：本项目是熟人/半熟人搭子（微信分享加入），天然具备信任基础；把「信任」产品化，形成对外可展示、对内可积累的信誉体系
- **目标**：①行程结束形成互评闭环沉淀靠谱档案 ②对外提供免登录行程透明卡（报平安）③出发前安全要素确认 + 应急信息
- **非目标**：不做实时位置共享（隐私红线，对齐 Polarsteps 理念）；不收集紧急联系人等敏感个人信息（合规风险）；不引入强实名（小程序能力边界）

## 2. 已确认的关键决策

| 决策点 | 结论 |
|---|---|
| 靠谱档案机制 | **数据 + 互评**：自动统计（完成行程数/搭子龄）+ 行程结束三维度互评（准点靠谱/好相处/安全意识），不做违规扣分公示 |
| 行程透明卡形态 | **H5 只读行程卡**：免登录、定时快照式数据、不暴露实时位置 |
| 安全确认内容 | **要素确认 + 应急卡**：行程要素留痕确认 + 自动生成应急信息（紧急电话/目的地天气），不收集敏感信息 |
| 透明卡成员信息颗粒度 | **星级公开**：卡片展示 `★总分 · N 次同行`；保护规则——不足 2 次行程显示「新搭子」、无人评价显示「暂无评价」，互评明细仅同行成员小程序内可见 |
| 架构 | **轻量内嵌**：透明卡复用 Taro H5 端（免登录只读页 + 脱敏接口），互评/档案挂现有 trips/users 云函数 |

## 3. 数据模型（14 → 15 集合，新增 reviews）

```jsonc
// reviews（新增）：行程互评，tripId+fromOpenid+toOpenid 唯一
{ "_id", "tripId", "fromOpenid", "toOpenid",
  "dims": { "punctual": 1-5, "friendly": 1-5, "safety": 1-5 },
  "comment": "", "createdAt" }

// users（扩展字段）：靠谱档案聚合值
users.trustProfile: { "completedTrips", "joinedAt", "ratings": { "sum", "count" }, "lastTripAt" }
// completedTrips / lastTripAt：trips 云函数 finishTrip 时为全体成员原子更新（与互评解耦，未获评价也计数）
// ratings.sum / ratings.count：仅由互评提交时原子更新

// trips（扩展字段）
trips.safetyConfirm: { "openids": [], "updatedAt" }   // 安全要素确认留痕
```

## 4. 云函数（trips 扩展 3 个 action + login/reminder_scan 扩展）

| action | 说明 |
|---|---|
| `rateTripmates(tripId, ratings[])` | 仅行程 finished 且本人是成员可评；ratings: `[{toOpenid, punctual, friendly, safety, comment?}]`；逐条写 reviews（幂等：from+to+tripId 已存在则拒绝，前端显示已评）；每条原子更新被评者 trustProfile.ratings（sum/count）；completedTrips/lastTripAt 由 finishTrip 统一更新（见 §3） |
| `finishTrip`（既有，扩展） | 结束出行时为全体成员原子更新 trustProfile.completedTrips +1、lastTripAt |
| `confirmSafety(tripId)` | 出发前 48h 至出发日有效；成员留痕 push 进 trips.safetyConfirm.openids（幂等去重） |
| `getTripPublicCard(tripId)` | **免登录脱敏只读**：`{title, startDate, endDate, destination:{city,name}, status, dayProgress, checkinCount, photoCount, members:[{nickname, avatarUrl, star?, completedTrips, isNewcomer}], weather:{text, tempMin, tempMax}, emergency}`；成员星级=trustProfile.ratings 总均分（保留 1 位小数）；不返回 openid/手机号/互评明细/实时位置 |

- **login**：返回附带 `trustProfile`
- **reminder_scan**：新增 D-2 08:00 `safety_confirm` 提醒（与既有 D-3/D-1 天气提醒并存，幂等键 tripId+type+fireAt）
- **应急数据**（emergency）：静态规则库生成——全球领保 12308、110/120/119、目的地实时天气（复用 weather 云函数，失败降级省略天气格）

## 5. 小程序端交互

- **靠谱档案（成员 Tab）**：成员行右侧信誉摘要 `★4.8 · 3 次同行` / `新搭子` / `暂无评价`；点击成员行 → 档案半屏抽屉（三维度均分、完成行程数、搭子龄、最近同行；互评明细仅同行成员可展开）
- **互评闭环**：行程 finished 后详情页顶部引导条「给同行搭子打个分吧」→ 半屏互评页（每成员一行，三维度星级默认 5 星可调 + 可选评语）；已评则引导条消失、成员行显示「已互评 ✓」
- **安全确认**：D-2 触发后详情页顶部确认卡（时间/目的地/天数/关键行程点摘要 +「我已确认 ✓」+ `N/M 人已确认`）；应急信息卡（emergency 规则数据）
- **透明卡入口**：详情页「报平安 · 行程透明卡」入口行 → 小程序内预览页（与 H5 同样式）+「复制链接」/「保存海报」（二维码复用 poster 能力）

## 6. H5 透明卡页（/pages/trip/sharecard?tripId=x）

- **数据通道**：`@cloudbase/js-sdk`（CDN 引入 src/index.html，不改 package.json）匿名登录 → 调 `getTripPublicCard`；需在云开发控制台开启「匿名登录」；失败降级为静态提示卡
- **UI 规格**（品牌体系：羊皮纸米白 `#FAF6EF` / 卡片 `#FFF` / 墨绿 `#2E4B3F` / 赭金 `#B98E5F` / 描边 `#EBE3D5`，Georgia 衬线标题，卡片圆角 24rpx）：
  1. **封面区**：墨绿实底圆角卡——目的地衬线大字（36rpx 白）+ 状态徽章（半透明白胶囊）+ 日期/天数（22rpx 白 82% 透明）；全卡唯一深色块
  2. **信誉墙（视觉焦点）**：白卡「同行搭子 · 信誉墙」（12px 墨绿加宽字距）；成员行 = 头像圈 26px（赭金字）+ 昵称 + 右对齐赭金摘要；行分隔 1px `#F0EADD`
  3. **进度 + 应急**：进度白卡三列（第 N 天/打卡/照片，衬线大数字 + 11px 灰标签）；应急条三格羊皮纸底（12308 / 110·120 / 目的地天气）
  4. **品牌脚标**：「出行搭子 · 透明行程卡」10px 加宽字距居中弱化
- **布局**：移动优先单列，`max-width: 480px` 居中；加载骨架屏（米灰占位块，数据到达 150ms 淡入）；纯只读、无滚动嵌套、无外链
- **小程序预览页**：复用同套样式（rpx 换算），预览即所得

## 7. 降级与异常

| 场景 | 处理 |
|---|---|
| 匿名登录不可用/超时 | 透明卡显示封面区 +「行程详情请向分享人了解」静态提示卡，脚标不变 |
| 互评写入失败 | toast 重试提示，不阻塞页面 |
| trustProfile 缺失 | 按「新搭子」渲染，不报错 |
| 重复互评 | 云函数幂等拒绝，前端显示已评状态 |
| weather 不可用 | 应急条省略天气格，保留紧急电话 |

## 8. 隐私与安全边界

- 透明卡对外零敏感数据：无 openid、无手机号、无实时位置、无互评明细
- 星级保护：`completedTrips < 2` 显示「新搭子」；无人评价显示「暂无评价」（防误伤）
- 互评仅同行成员可见明细；评语自由文本入库时截断 100 字
- getTripPublicCard 免登录但只读脱敏，不暴露任何可枚举能力（无列表类接口）

## 9. 分期实现（每期 build:weapp + build:h5 验证）

1. **T1 互评闭环**：reviews 集合（init_db）+ rateTripmates + 互评半屏页 + 详情页引导条
2. **T2 靠谱档案**：trustProfile 聚合展示 + 成员 Tab 星级 + 档案抽屉 + login 返回档案
3. **T3 安全确认**：reminder_scan D-2 提醒 + 确认卡 + confirmSafety + 应急信息卡
4. **T4 透明卡**：getTripPublicCard + H5 sharecard 页 + cloudbase CDN 接入（需控制台开启匿名登录）+ 小程序预览与分享入口
5. **T5 全链路验证**：双端冒烟（互评→档案→透明卡→降级路径）+ 设计文档状态更新

## 10. 边界与后续

- 互评激励（连续互评徽章）、举报通道、黑名单：延后评估（当前熟人场景优先级低）
- 实体旅行书/Polarsteps Trip Reels 式视频：归入 B（年度报告）方向评估
- D-2 安全确认与既有提醒推送共用订阅消息通道（接入订阅消息模板后统一处理）
