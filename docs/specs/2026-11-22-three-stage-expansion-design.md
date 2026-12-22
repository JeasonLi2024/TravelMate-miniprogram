# 三阶段体验拓展设计（打包清单 / AA 账本 / 行程提醒 / 回顾海报）

> 日期：2026-11-22 · 状态：已确认 · 依据：docs/01-PRD（F01-F13）+ 竞品检索

## 1. 背景与目标

PRD 三阶段主线（行前共创 / 行中记录 / 行后回顾）中存在两个空档：行前缺"准备"环节（打包/分工），行中缺"协作与提醒"环节（账本/提醒）。竞品检索证实这四项功能为市场验证过的刚需（Packr/满当当 打包清单、百事AA 旅行账本、Tripsy 行程提醒、雁过留痕 回顾海报）。

本次拓展：**4 个新功能 + 行程详情页阶段化呈现**，架构采用方案 A（轻量原生扩展，零外部依赖，LLM/订阅消息到位后平滑升级）。

## 2. 数据模型（新增 3 集合，10 → 13）

### checklists（打包清单，每人一份）
```json
{ "_id", "tripId", "ownerOpenid", "scene": "亲子|徒步|城市|海岛|冬雪",
  "items": [{ "id", "name", "category": "证件|衣物|数码|洗护|药品|其他", "checked": false }],
  "generatedBy": "template", "updatedAt" }
```
生成规则：场景模板 × 行程天数 × 成员兴趣标签（例：海岛+3天 → 防晒霜数量提示、泳衣×2）。纯规则库实现；`generatedBy: "llm"` 字段预留 AI 升级。

### bills（AA 账本）
```json
{ "_id", "tripId", "payerOpenid", "payerNickname", "payerAvatar",
  "amount": 86.5, "title", "category": "餐饮|住宿|交通|门票|其他",
  "involvedOpenids": [], "createdAt" }
```
分摊与结清计算在前端：净额 = 应付(均摊) − 已付；最少转账用贪心匹配（债务人→债权人）。

### reminders（站内提醒）
```json
{ "_id", "tripId", "type": "trip_start|trip_end|vote_deadline|itinerary_slot",
  "title", "fireAt", "targetOpenids": [], "readBy": [] }
```
触发源：行程开始日 08:00 / 行程结束日 / 投票截止前 2h / 行程项按时段估算（morning 09:00 / afternoon 14:00 / evening 18:00）。

## 3. 云函数

| 云函数 | action | 说明 |
|---|---|---|
| trips（扩展） | getMyChecklist / saveChecklist / listReminders / markRemindersRead | 清单按 tripId+openid 惟一 |
| bills（新建） | addBill / listBills / deleteBill | 校验调用者为行程成员 |
| reminder_scan（新建+定时触发器） | （cron 每 5 分钟） | 扫描未来 24h 事项写入 reminders，幂等（同 tripId+type+fireAt 去重）；订阅消息模板 ID 到位后在此加推送分支 |

`config.json` 示例：`{ "triggers": [{ "name": "scan-5min", "type": "timer", "config": "0 */5 * * * * *" }] }`

## 4. 新页面交互

1. **打包清单 `subpackages/review/pages/checklist`**：场景选择（可换模板，覆盖确认）→ 分类分组勾选 → 进度环（行李箱隐喻）→ 行程结束作为返程检查清单。数据整单保存，勾选即时同步。
2. **AA 账本 `subpackages/review/pages/bills`**：流水列表 + 成员净额条（+绿−红）+ 结清建议卡（"阿澈 → 泡泡 ¥86"，实时计算不落库，成员线下转账后自行删改账目）+ 记一笔表单（金额/类别/备注/参与人默认全体可裁剪）。
3. **提醒呈现**：不新增页面。首页铃铛角标+未读数 → 半屏抽屉列表；详情页顶部阶段化提示条（"⏰ 10:00 该去木格措了，点击打卡"）。
4. **回顾海报 `subpackages/review/pages/poster`**：Canvas 2d 羊皮纸长图：城市大字+日期 → 四格统计（天数/打卡/照片/里程）→ 精选 3-4 张打卡照（取照片最多行程项）→ 结语。`saveImageToPhotosAlbum` 保存分享。照片下载需在 mp 后台 downloadFile 域名加 `https://picsum.photos`；cloud:// 图走 getTempFileURL。

## 5. 呈现优化：行程详情阶段化

| 阶段 | Tab 集 | 默认 Tab |
|---|---|---|
| planning | 🎒准备 / 🗳️投票 / 🧭攻略 / 👥成员 | 🎒准备 |
| ongoing | 📋行程 / 💰账本 / 📷动态 / 👥成员 | 📋行程 |
| finished | 🎞️回顾 / 📊统计 / 🗺️地图 / 👥成员 | 🎞️回顾 |

顶部三段进度条（行前→行中→行后，当前高亮）；首页 TripCard 徽章带待办数（"🎒 3 项待准备"）；"我的出行 N 次"统计入口移至首页铃铛旁。

## 6. 分期实现（每期完成后构建验证）✅ 已全部完成（2026-11-22）

1. ✅ 期1：3 集合（checklists/bills/reminders 已建）+ trips 扩展 4 action + bills / reminder_scan 云函数（已部署）+ 打包清单页 `subpackages/review/pages/checklist`
2. ✅ 期2：AA 账本页 `subpackages/review/pages/bills`（净额条 + 贪心结清建议 + 记一笔抽屉）
3. ✅ 期3：详情页阶段化 Tab（行前🎒/行中📋/行后🎞，共 10 Tab）+ 三段进度条 + 首页 TripCard「🎒 N 项待准备」徽章
4. ✅ 期4：定时触发器（reminder_scan 每 5 分钟，config.json 随部署同步）+ 首页铃铛角标/半屏提醒抽屉 + 详情页行中提醒条
5. ✅ 期5：回顾海报 Canvas 2d 羊皮纸长图 `subpackages/review/pages/poster` + 全链路冒烟（13/13 通过：云函数读写 + 3 新页面导航）

## 7. 边界与未来升级

- 清单 AI 化：`generatedBy: 'llm'` 已预留，密钥到位后生成接口按 env 分支
- 提醒推送：模板 ID 到位后 reminder_scan 加 sendSubscribeMessage
- 小票 AI 记账：bills.addBill 已按结构化入参设计，前端加拍照识别入口即可
- 位置共享 / IM：需重型能力，明确排除在本次范围外
