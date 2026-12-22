# 校园版 DLC 问题与风险排查报告

- 排查日期：2026-12-16
- 排查范围：最近两次提交 `7874b94`（校园生活 DLC 三阶段：H5 体验、核心闭环、AI 回顾）与 `509af63`（校园广场社交模块、学生身份标识、方案二 UI Kit），以及任务记录文档 `.trae/specs/campus-dlc-progress.md` 中 Stage 1 至 Stage 4D 的完成说明。
- 排查方式：逐文件交叉核对 `git show` 变更、当前源码、H5 Mock 与云函数实现，并执行 `npx tsc --noEmit`；不修改任何源码。
- 排查结论：未发现阻断级（P0）问题；确认 **3 项高优先级（P1）**、**6 项中优先级（P2）**、**5 项低优先级（P3）** 需要收口的问题与风险。首次分析中提出的「H5 无用户偏好」「足迹长图仅长按提示」等条目经复核不成立或已修复，不再列入待办（见第三节）。

---

## 一、问题总览

| 编号 | 优先级 | 问题摘要 | 涉及模块 | 二次确认结论 |
|---|---|---|---|---|
| P1-1 | 高 | 取消招募申请后未同步退出关联同行行程，成员数与成员列表漂移 | `cloudfunctions/square`、`src/data/square.ts` | 确认必改 |
| P1-2 | 高 | 社会身份主题入口把主题名写入「目的地具体地点」，详情与透明卡展示错位 | `src/pages/discover`、`src/pages/index`、`src/pages/trip/create` | 确认必改 |
| P1-3 | 高 | 广场列表向客户端返回 `_openid` 与全部申请人 openid，存在隐私泄露 | `cloudfunctions/square`、`src/data/square.ts`、`src/subpackages/social` | 确认必改 |
| P2-1 | 中 | 预算档位改版缺少旧档案兼容与云端白名单，旧档位用户出现空选中与口径残留 | `constants`、`travel-profile`、`onboarding`、`login`、`matchScore`、`tripCheck` | 确认需收口 |
| P2-2 | 中 | 隐藏学校全称/身份变更仅同步 `open` 招募，满员招募仍暴露旧校名 | `cloudfunctions/login` | 确认需收口 |
| P2-3 | 中 | 身份切换与引导保存未清理校园偏好字段，大众身份仍可能触发门禁/学生提示 | `onboarding`、`cloudfunctions/ai`、`guide/generate` | 确认需收口 |
| P2-4 | 中 | 体检预约关键词缺少「博物院」，演示行程中的南京博物院不触发预约提醒 | `src/utils/tripCheck.ts` | 确认需收口 |
| P2-5 | 中 | 校园 AI 提示词与 H5 Mock 双实现，且文档声称导出的函数实际未导出 | `src/services/cloudai.ts`、`src/data/ai.ts`、进度文档 | 确认需收口 |
| P2-6 | 中 | 广场 H5 Mock 与云函数行为漂移（计数口径、tripId 校验、脱敏正则） | `src/data/square.ts`、`cloudfunctions/square` | 确认需收口 |
| P3-1 | 低 | 3 处历史 TypeScript 错误位于本轮修改过的文件，掩盖新增问题 | `src/pages/guide/view.tsx`、`src/pages/stats/index.tsx` | 建议顺手修 |
| P3-2 | 低 | 广场申请/取消的多步读改写非事务，存在并发超员与计数漂移可能 | `cloudfunctions/square` | 可延后 |
| P3-3 | 低 | 招募列表查询形态未被已声明的复合索引完整覆盖，属于规模风险 | `cloudfunctions/init_db`、`cloudfunctions/square` | 可延后 |
| P3-4 | 低 | H5 桌面预览壳使用宽泛类名通配选择器，存在误伤其他页面回归风险 | `src/index.html` | 可延后 |
| P3-5 | 低 | 场景映射分散在三处，新增场景需多处同步 | `constants`、`checklistTemplates`、`TaskSection` | 结构性优化 |

---

## 二、问题详细说明

### P1-1 取消招募申请后未同步退出关联同行行程

**现状与证据**
- 云端 `apply` 在招募绑定 `tripId` 时，会把申请人加入 `trips.memberOpenids` 并对 `memberCount` 执行 `_.inc(1)`（`cloudfunctions/square/index.js:347-368`）。
- 云端 `cancelApply` 只从 `recruits.applicantOpenids` 移除当前用户并刷新 `joinedCount / status`，完全没有回退 `trips.memberOpenids / memberCount`（`cloudfunctions/square/index.js:381-428`）。
- H5 Mock 存在同样缺口：`apply` 会把用户 push 进 `trip.memberOpenids` 并重算成员（`src/data/square.ts:479-489`），`cancelApply` 只改招募记录（`src/data/square.ts:497-510`）。

**触发路径**
1. 用户在广场对一条绑定行程的招募（例如 `t_weekend_nj` 的「南京周末2日同行」）点击「立即申请上车」，系统提示「已加入同行行程」。
2. 用户随后在抽屉点击「取消申请」。
3. 招募侧显示已取消，但目标行程的成员列表仍包含该用户，且 `memberCount` 不减。

**潜在影响**
- 业务数据不一致：用户已取消但仍出现在同行行程成员、打车/AA 账单分摊对象与行程动态中，且仍能访问该行程内容。
- 若后续基于 `memberCount` 做满员判断、AA 结算或提醒推送，会出现人数与账实不符。
- 与「取消申请」按钮语义直接冲突，容易被演示或验收发现。

**二次确认是否有必要处理**
有必要。问题在云端与 H5 Mock 两条链路同时存在、路径短且必现，属于核心新功能（广场拼车拼房联动行程）的数据一致性缺陷。修复时需注意区分「本身就是该行程成员」的用户：不能简单地在取消时无条件把用户移出行程，建议在招募文档记录通过本次招募加入的用户集合（如 `tripJoinedOpenids`），或记录加入来源，取消时仅移除本次招募带入的成员并同步递减 `memberCount`。

**修复建议**
- 云端与 Mock 同步修改 `cancelApply`：仅移除由当前招募带入行程的成员，重算 `memberCount`（Mock 还需同步 `memberAvatars`）。
- 增加幂等保护：重复取消不重复扣减。
- 若行程成员已被发起人手动保留，需明确产品口径（建议在 `apply` 时记录加入来源）。

---

### P1-2 社会身份主题入口把主题名写入「目的地具体地点」

**现状与证据**
- 社会身份首页快捷入口把主题名作为 `name` 参数传给创建页：
  - `src/pages/index/index.tsx:96-108`：「自驾公路」`?city=成都&days=4&name=自驾公路`，「美食周末」`?city=泉州&days=2&name=美食周末`。
  - `src/pages/discover/discover.tsx:55-58`：`goTheme` 以同样方式拼接 `name=${theme.label}`。
- 创建页把 `name` 参数作为「具体地点（选填）」的初值：`src/pages/trip/create.tsx:67,108,300-308`，提交时写入 `destination.name = destName.trim() || city.trim()`（`src/pages/trip/create.tsx:203-206`）。
- 详情页与透明卡优先展示 `destination.name`：`src/pages/trip/detail.tsx:751,776`、`src/pages/trip/sharecard.tsx:157`。

**触发路径**
1. 社会身份用户从首页快捷入口点击「自驾公路」或从发现页点击「美食周末」等主题卡片。
2. 创建页「具体地点」输入框被预填为「自驾公路」或「美食周末」。
3. 直接创建后，详情页头图信息显示「自驾公路 · 4 天」，而不是「成都 · 4 天」；透明卡同样以主题名代替目的地。

**潜在影响**
- 新主流程可见文案错误：目的地城市被主题标签替换，用户需要手动删除「具体地点」输入框内容。
- 攻略生成、天气查询等后续流程读取 `destination.city` 不受影响，但详情/透明卡/故事等展示与地图标题会使用 `destination.name`，造成数据污染。
- 分享透明卡给同行人时目的地信息失真。

**二次确认是否有必要处理**
有必要。这是 Stage 4D 新功能的主入口，问题稳定复现，修复成本低，只需调整参数语义（不传 `name`，或为模板主题增加独立的 `title`/`themeName` 参数）。

**修复建议**
- 首页与发现页的主题入口不再把主题名传给 `name`；如需保留主题作为行程标题，可改为新增 `title` 参数或在创建页根据主题标识生成 `title`，`destination.name` 留空回退为城市名。
- 如需兼容已有链接，可在创建页明确区分「目的地具体地点」与「来源主题名」两个语义。

---

### P1-3 广场列表向客户端返回 `_openid` 与全部申请人 openid

**现状与证据**
- 云端 `list` 直接返回经过脱敏副本的完整招募文档（`cloudfunctions/square/index.js:151-159`），字段包含 `_openid`、`applicantOpenids`（所有申请人 openid 数组）以及 `authorSnapshot.openid`（`cloudfunctions/square/index.js:57-70`）。
- 虽然 `sanitizeRecruitForViewer` 只处理校名与路线，但并没有剥离上述标识字段（`cloudfunctions/square/index.js:76-92`）。
- H5 Mock 同样返回完整对象（`src/data/square.ts:62-80,352-360`）。
- 客户端依赖这些字段完成判断：`selectedPost._openid === myOpenid` 与 `selectedPost.applicantOpenids.includes(myOpenid)`（`src/subpackages/social/pages/square/index.tsx:335-337`）。

**潜在影响**
- 任何登录用户均可通过直接调用 `square` 云函数（或查看 H5 Mock 返回）获取其他用户的 openid 标识，以及每条招募的全部申请者 openid 列表，属于用户标识与社交关系链隐私暴露。
- 与隐私开关（隐藏学校全称）等校园隐私设计的口径不一致，存在合规风险。

**二次确认是否有必要处理**
有必要。该问题在当前接口响应结构中直接存在，不是理论风险；且修复可通过服务端派生字段平滑迁移。虽然项目为比赛演示项目，但在真机/评审场景下仍属于应当收口的隐私问题。

**修复建议**
- 云端 `list` 返回前裁剪字段：移除 `_openid`、`applicantOpenids`、`authorSnapshot.openid`，改为返回布尔与计数派生字段，例如 `isMine`、`hasApplied`、`applicantCount`。
- 同步调整 `RecruitPost` 类型、H5 Mock 以及广场抽屉的判断逻辑（`isMine = post.isMine`、`hasApplied = post.hasApplied`）。
- `apply / cancelApply / close` 的返回体也遵循同一裁剪规则；`authorSnapshot` 中的 openid 仅保留在服务端内部。

---

### P2-1 预算档位改版缺少旧档案兼容与云端白名单

**现状与证据**
- 前置版本 `5e3a363` 的 `BUDGET_LEVELS` 为：`经济穷游`（人均 1500 以内）、`舒适出行`（1500-4000）、`轻奢度假`（4000-8000）、`不设上限`（体验优先）。
- 当前 `src/utils/constants.ts:39-44` 已改为：`极限特种兵`（300 以内）、`学生穷游`（300-800）、`经济穷游`（800-1500）、`舒适出行`（1500-4000），`轻奢度假` 与 `不设上限` 被移除。
- 偏好页直接回填云端值且不做合法性校验：`src/pages/profile/travel-profile.tsx:85`；保存时原样上送（`:128-140`）。
- 3 步身份引导同样直接回填：`src/subpackages/social/pages/onboarding/index.tsx:102-109`。
- 云函数 `updateTravelProfile` 只限制 `budgetLevel` 为非空且长度不超过 20，不校验枚举（`cloudfunctions/login/index.js:152-155`）。
- 相关口径残留：
  - `src/utils/matchScore.ts:46-52` 的 `BUDGET_RANK` 仍包含 `轻奢度假: 4`，不包含 `不设上限`，旧档案命中时按未知档位回退 78 分。
  - `src/utils/tripCheck.ts:79-87` 注释与 `BUDGET_LEVEL_TRIP_CAP` 仍列 `轻奢度假: 8000`，注释仍写「不设上限（跳过检查）」。
  - 攻略生成与盲盒抽取已做合法性回退（`generate.tsx:50-55`、`blindbox/draw.tsx:29-34`），但偏好页与引导页未做。

**触发路径**
- 历史云端账号或本地持久化 `travelProfile.budgetLevel` 为 `轻奢度假` 或 `不设上限` 的用户，进入「我的 → 旅行偏好」或「编辑身份与名片」时，预算档位四个选项均无选中态，说明文案为空；若用户不重新选择直接保存，旧值继续落库。
- 广场契合度计算与出发前体检对该用户使用未知档位回退。

**潜在影响**
- 存量用户表单状态不明确，易误保存；展示空档位。
- 新旧口径在匹配、体检、AI 提示词中不一致，后续统计难以对齐。
- 若后续把预算档位作为强枚举，脏数据会持续扩散。

**二次确认是否有必要处理**
有必要。属于 Stage 2 改版引入的兼容缺口，存量云端账号（包括此前开发者工具测过的账号）可能真实命中；即使演示数据都用新档位，也建议用最小映射表收口。

**修复建议**
- 在 `constants.ts` 增加旧档位迁移映射（如 `轻奢度假 → 舒适出行`、`不设上限 → 舒适出行`，具体口径由产品确认）。
- 偏好页与引导页回填时若未命中当前 `BUDGET_LEVELS`，按映射回退或默认档位展示。
- 云函数 `updateTravelProfile` 增加 `BUDGET_LEVELS` 白名单校验（与前端同源或同步维护）。
- 清理 `matchScore.ts`、`tripCheck.ts` 中旧档位分支与注释，或明确列为历史兼容。

---

### P2-2 隐藏学校全称/身份变更仅同步 `open` 招募，满员招募仍暴露旧校名

**现状与证据**
- `login.updateSocialProfile` 更新用户资料后，仅同步 `status: 'open'` 的招募快照：`cloudfunctions/login/index.js:407-410`。
- 招募满员后状态变为 `full`（`cloudfunctions/square/index.js:326-331`），列表仍会返回 `full` 状态的招募（`list` 仅排除 `closed`，见 `:132-142`）。
- 因此用户在发布招募后开启「对外隐藏学校全称」，或把身份从学生变为大众，只要该招募已满员，其 `authorSnapshot.schoolDisplay` / `identity` 仍为旧值。

**触发路径**
1. 学生用户发布一条校内招募，且未开启隐藏学校全称。
2. 其他用户申请至满员，招募状态变为 `full`。
3. 作者在「我的」开启「对外隐藏学校全称」或切换身份。
4. 广场列表仍展示该满员招募，抽屉中的学校仍显示完整校名与旧身份。

**潜在影响**
- 隐私开关承诺失效，满员招募是列表里最常被浏览的内容之一，用户可见隐私泄露。
- 身份切换后列表内同一作者在不同招募中的身份标识可能不一致。

**二次确认是否有必要处理**
有必要。隐私开关是 Stage 4A/4C 的明确承诺，且状态过滤条件是一行代码级缺口，修复成本低。

**修复建议**
- 将同步条件从 `status: 'open'` 扩展为所有仍会展示的状态（至少包含 `open` 与 `full`），或干脆移除 `status` 条件只按 `_openid` 匹配。
- 若身份切为大众，需明确已发布的校内招募如何处理（自动关闭、保留但按大众身份展示、或提示用户），避免校内圈出现非学生身份的活跃招募。

---

### P2-3 身份切换与引导保存未清理校园偏好字段

**现状与证据**
- 3 步引导保存资料时，`nextTravelProfile` 展开旧偏好但未重设 `dormCurfew`，也未在切为大众时清理 `companion` 中的 `roommates` / `club`：`src/subpackages/social/pages/onboarding/index.tsx:249-259`。
- 引导「暂不设置，先逛逛」只调用 `updateSocialProfile`，不同步 `travelProfile`：`src/subpackages/social/pages/onboarding/index.tsx:193-212`。
- 引导同步 `travelProfile` 失败只打印 warn，不同步兜底提示：`:261-269`。
- 云端匹配/盲盒逻辑读取 `tp.hasStudentId` / `tp.dormCurfew` 时未判断当前身份：`cloudfunctions/ai/index.js:414-418,514-521`。
- 攻略生成页的校园偏好提示条也仅判断 `profile.hasStudentId` / `dormCurfew`，未判断 `user.identity`：`src/pages/guide/generate.tsx:81-86,187-191,503`。
- 偏好页保存时才会强制大众身份置 `hasStudentId: false`、`dormCurfew: 'none'`（`src/pages/profile/travel-profile.tsx:134-135`），引导页没有同等处理。

**触发路径**
- 原先为学生的用户通过引导页切换为大众身份，若其偏好中原有 `dormCurfew: '23:00'` 或学生证开关为开，未经过「旅行偏好」保存时，生成攻略、体检或 AI 推荐仍可能带入宿舍门禁提醒/学生证优惠提示。

**潜在影响**
- 与 Stage 4D 确立的「大众身份折叠并禁用校园设置」规则相冲突，双身份差异化不彻底。
- 体检的晚间门禁提醒、AI 提示词中的门禁/学生证约束会出现在大众用户场景，影响策略正确性。

**二次确认是否有必要处理**
有必要。属于跨身份状态残留造成的组织口径不一致，且涉及多个下游（体检、AI、攻略提示）。建议与 P2-1 一并处理。

**修复建议**
- 引导保存时按身份归一化校园字段：大众身份固定 `hasStudentId: false`、`dormCurfew: 'none'` 并清理 `roommates/club`；学生身份缺省补 `dormCurfew: '23:00'`。
- 「暂不设置」若身份已确定，也同步归一化偏好或至少在前端展示时按身份过滤。
- 云函数 `ai` 与 `generate.tsx` 对校园提示词的注入增加 `identity === 'student'` 判断（或服务端读取用户身份后决定）。

---

### P2-4 体检预约关键词缺少「博物院」

**现状与证据**
- `src/utils/tripCheck.ts:95`：`BOOKING_KEYWORDS = /博物馆|纪念馆|美术馆|科技馆|高校|大学/`。
- 演示行程 `t_weekend_nj` 的第 1 天下午 1 包含「南京博物院」（`src/data/_db.ts:472`），攻略主题中也将「南京博物院」作为核心亮点。
- 任务记录文档 Stage 3 的「过程中发现的问题」已记录该差异，但未修复（`.trae/specs/campus-dlc-progress.md` Stage 3 第 102 行）。

**触发路径**
- 对包含「南京博物院」「故宫博物院」等以「博物院」结尾景点的行程执行出发前体检，预约维度不会产生提醒；上一轮实测确认改用「南京博物馆」才会触发。

**潜在影响**
- 真实高频景点漏报预约提醒，演示行程的核心景点恰好命中该缺口。
- 用户出游当天才发现需要预约，影响体检功能的信任度。

**二次确认是否有必要处理**
有必要。修复只需扩充正则并补一条单测断言，收益直接且可验证。

**修复建议**
- 将 `BOOKING_KEYWORDS` 补充 `博物院`，可一并考虑 `展览馆|故居|遗址` 等常见需预约场馆词，但需避免过度命中。
- 补充/更新 `verify_stage3_unit.mjs` 相关断言，确认「南京博物院」触发 `booking` 维度 `remind`。

---

### P2-5 校园 AI 提示词与 H5 Mock 双实现，且文档声称已导出但实际未导出

**现状与证据**
- `src/services/cloudai.ts:37`：`buildCampusPromptNote` 声明为普通函数，未加 `export`；仅内部在 `guideUserPrefix` 与 `generateGroundedSkeleton` 中调用（`:444,925`）。
- 进度文档 Stage 3 完成说明写的是「新增并导出 `CampusPromptProfile` 与 `buildCampusPromptNote`」（`.trae/specs/campus-dlc-progress.md:83`），与当前代码不一致。
- H5 Mock 在 `src/data/ai.ts:85-201` 独立实现了一套校园逻辑（`hasStudentId` / `campusProfile`、青旅估算、学生证门票、门禁提示），与 `cloudai.ts:37-59` 的注入口径（预算档位触发、`roommates/club` 文案等）并非同一份实现。
- `cloudfunctions/ai/index.js` 另有第三份 `recommend/blindbox` 校园注入逻辑（`:414-521`）。

**潜在影响**
- 端侧 AI、H5 Mock、云函数三处文案/触发条件容易漂移，出现「H5 有门禁提示、真机没有」或相反现象，影响答辩演示的一致性。
- 文档与代码不一致，后续维护者按文档引用导出函数会踩坑。

**二次确认是否有必要处理**
有必要但可排在中优先级。它不是当前可见故障，但随功能迭代会持续产生双实现差异，且已有文档失真。

**修复建议**
- 抽出纯函数模块（例如 `src/utils/campusPrompt.ts`）承载 `CampusPromptProfile` / `buildCampusPromptNote`，由 `cloudai.ts` 与 `data/ai.ts` 共同引用，避免 `cloudai` 与 `data/ai` 循环依赖。
- 云函数 JS 侧同步口径，或补一份共享口径单测覆盖三端关键触发条件（学生证、门禁、室友/社团）。
- 修正进度文档 Stage 3 的「已导出」描述，避免继续误导。

---

### P2-6 广场 H5 Mock 与云函数行为漂移

**现状与证据**
1. **计数口径不同**
   - 云端 `list` 在应用 `scope / category / keyword` 过滤前统计 `counts`（`cloudfunctions/square/index.js:141-159`）。
   - H5 Mock 先按 `category / keyword` 过滤得到 `activeBase`，再统计 `counts`（`src/data/square.ts:329-345`）。选择分类筛选后 H5 圈层计数会变小，云端不变。
2. **`tripId` 校验不同**
   - 云端 `create` 对不存在或非成员行程直接报错拒绝（`cloudfunctions/square/index.js:236-248`）。
   - H5 Mock 找不到合法行程时静默忽略 `tripId` 并成功发布（`src/data/square.ts:407-416`）。
3. **校内路线脱敏正则不同**
   - 云端正则含 `\d+\s*(号院|号楼|栋|单元|室|弄|巷|号(?!线))` 且不压缩空白（`cloudfunctions/square/index.js:33-40`）。
   - H5 Mock 正则为 `\d+号(?:院|栋|单元|室|弄|巷)?` 并压缩空白（`src/data/square.ts:44-52`），对「3 栋」「2 单元」等文本脱敏结果不一致。
4. **重跑守则**：Mock 在 `create` 中会 `RECRUITS.unshift` 修改模块级数组，云端不修改测试数据，属于预期差异，不单独列问题。

**潜在影响**
- H5 演示与小程序真机表现不一致，验收脚本可能只覆盖一端。
- 脱敏不一致可能导致同一文本在一端泄露更具体的门牌信息。

**二次确认是否有必要处理**
有必要。Mock 是 H5 演示与自动化验证的主要载体，与云端契约漂移会降低验证可信度。

**修复建议**
- 以云端行为为基准对齐 Mock：`counts` 在过滤前统计；`tripId` 非法时报错或明确产品口径；统一脱敏正则。
- 抽出共享的纯函数脱敏实现（H5 Mock 与云函数同源复制时用注释标明同步关系），并补充对比断言。

---

### P3-1 3 处历史 TypeScript 错误位于本轮修改过的文件

**现状与证据**
执行 `npx tsc --noEmit 2>&1 | Select-String "^src/"` 当前输出：
- `src/pages/guide/view.tsx(70,7)` TS6133：`emptyDay` 声明未使用。
- `src/pages/guide/view.tsx(758,9)` TS2322：`days` 映射结果与 `GuideDay[]` 类型不匹配。
- `src/pages/stats/index.tsx(4,1)` TS6133：`Empty` 导入未使用。

其中 `src/pages/guide/view.tsx` 与 `src/pages/stats/index.tsx` 均在 `7874b94` 中被修改过。

**潜在影响**
- 与 AGENTS「改动文件零新增错误」不冲突于当下，但保留旧错误会让后续在该文件内的真实类型问题被淹没。
- `guide/view.tsx:758` 的类型不匹配可能掩盖 `GuideDay` 字段（如 `area`、`travelSummary`）实际结构偏差。

**二次确认是否有必要处理**
建议顺手处理，低优先级。清理成本低。

**修复建议**
- 删除未使用的 `emptyDay` 与 `Empty` 导入。
- 修正 `view.tsx:758` 的 `days` 映射类型（确认是补充默认值还是调整 `GuideDay` 字段类型），使 `tsc` 对改动文件完全零错误。

---

### P3-2 广场申请/取消的多步读改写非事务

**现状与证据**
- 云端 `apply` 先 `addToSet` 更新申请人，再 `get` 读回，再第二次 `update` 写 `joinedCount / status`（`cloudfunctions/square/index.js:314-345`），联动加入行程也是独立更新（`:347-368`）。
- `cancelApply` 同样为「更新 → 读回 → 更新」（`:392-416`）。

**潜在影响**
- 两名用户并发申请最后一个名额时，可能都通过前置检查并写入，出现 `joinedCount > needSpots` 或状态未及时变为 `full`。
- 同一用户并发重复申请或取消时，`memberCount` 存在漂移可能。
- 演示/小流量场景概率低，不影响当前验收。

**二次确认是否有必要处理**
可延后。建议在开放真实流量前改为事务或使用条件更新（`where({ _id, status: 'open', joinedCount: _.lt(needSpots) })`）实现原子占位。

---

### P3-3 招募列表查询未被复合索引完整覆盖

**现状与证据**
- `cloudfunctions/init_db/index.js:98-100` 声明的索引为 `scope_1_status_1_createdAt_-1` 与 `_openid_1_createdAt_-1`。
- `square.list` 实际查询为 `.where({ status: _.neq('closed') }).orderBy('createdAt', 'desc').limit(300)`（`cloudfunctions/square/index.js:132-136`），条件以 `status` 开头且未带 `scope`，与既有复合索引前缀不一致。

**潜在影响**
- 当前 `recruits` 集合只有 6 条演示数据，功能正常；数据量增长或在新建环境中表现为慢查询/全表扫描。
- 新环境建库时容易误以为索引已覆盖列表查询。

**二次确认是否有必要处理**
可延后但目前应记录。建议补一条 `status_1_createdAt_-1` 索引声明，或在索引清单中说明当前查询依赖小集合扫描。

---

### P3-4 H5 桌面预览壳使用宽泛类名通配选择器

**现状与证据**
- `src/index.html:42-66` 使用 `[class*="index-module__fab___"]`、`[class*="index-module__mask___"]`、`[class*="index-module__overlay___"]` 等属性通配选择器，统一设置 `max-width: 430px; left: 50%; transform: translateX(-50%)`。
- 所有页面文件名均为 `index.tsx`，编译后的 CSS Module 类名形如 `index-module__mask___xxxxx`；目前命中的 `bills`、`checklist` 等 `.mask` 恰好都是全屏 fixed 遮罩，暂未造成可见问题（Stage 4B 已因 `.footer` 误伤做过一次重命名修复）。

**潜在影响**
- 后续任何页面在 `index.module.scss` 中新增局部 `.mask`、`.overlay`、`.fab` 布局，都会在桌面 H5 预览时被强制居中定宽，出现难以定位的样式回归。

**二次确认是否有必要处理**
可延后。建议后续新增固定浮层时统一使用带语义前缀的类名（如 `publishFooter` 的做法），或改为 `data-shell-fixed` 属性标记。

---

### P3-5 场景映射分散在三处

**现状与证据**
- 模板定义：`src/utils/constants.ts` 的 `CAMPUS_TRIP_TEMPLATES`（`graduation / club / weekend / holiday`）。
- 清单场景与映射：`src/utils/checklistTemplates.ts:106-130`（中文字符串键 `毕业旅行 / 社团团建 / 周末轻装`）与 `guessScene`（`:182-192`）。
- 分工模板：`src/components/TaskSection/index.tsx:53-76` 的 `SCENE_TASK_TEMPLATES`（英文键 `club / graduation / weekend / holiday`）。

**潜在影响**
- 新增或调整场景时需同步修改模板定义、清单模板、分工模板三处以及 `guessScene` 映射，漏改会造成详情页场景识别不到分工/清单。

**二次确认是否有必要处理**
可延后。当前 4 个场景映射是完整可用的，不属于现有缺陷；建议在下次新增场景时顺势统一为以 `TemplateKey` 为唯一键的注册表。

---

## 三、二次确认后不列入「待处理问题」的条目

以下条目来自首轮分析或进度文档中的疑点，经再次核对当前源码后确认不成立或已解决，不再作为待办：

1. **「H5 全新用户没有 travelProfile，需先保存偏好才出现校园提示」**：不成立。`src/data/_db.ts:37-70` 中 `ME` 默认带有完整 `travelProfile`（`budgetLevel: '学生穷游'`、`hasStudentId: true`、`dormCurfew: '23:00'`、`campusCity: '南京'`），H5 首次进入即有偏好。
2. **「地图页足迹长图入口仅是纯图标且仅长按提示，功能可能不可用」**：实测复核点击事件已绑定 `openFootprintPoster`（`src/subpackages/review/pages/map/index.tsx:2063-2072`），H5/小程序均有绘制与导出分支（`:1407-1491`），长按只是补充文字提示，功能可用；仅图标可发现性属可选 UX 优化。
3. **「`square` 列表 `limit=1` 导致双圈计数偏少」**：已在 Stage 4D 修复，当前云端逻辑先在 `limit` 截断前累计 `counts`（`cloudfunctions/square/index.js:141-159`），`discover` 页可正常展示双圈计数。
4. **「自主身份可被任意用户选择为学生，从而访问校内圈」**：这是 `campus-social-square` 明确采用的设计边界（自主身份、无官方校验），进度文档「后续演进建议」也已说明未来若开放跨校实名活动再接微信官方校验。当前不作为缺陷处理，仅建议对外演示时明确口径。
5. **「`travel-profile.module.scss` 选中态被覆盖」**：Stage 4D 已修复并将 `.chipActive` 调整至 `.pillChipWide` 之后，当前未发现回归。
6. **「H5 构建产物泄漏地图 Key」**：Stage 1 已通过构建配置移除，首轮扫描 32 个构建 chunk 未发现 `qqmap / amap` Key 泄漏，仍符合预期。

---

## 四、建议处理顺序与验收要点

### 第一批（P1，建议对外演示前处理）
1. P1-1 取消申请同步退出同行行程（云端 + Mock 同步，注意保留原有成员）。
2. P1-2 修正社会身份主题入口 `name` 参数语义，避免污染 `destination.name`。
3. P1-3 广场接口响应裁剪 `_openid` 与 `applicantOpenids`，改为派生字段；同步改 Mock、类型与广场页判断。

### 第二批（P2，建议同一轮或下一轮收口）
4. P2-1 预算档位旧值映射 + 云端白名单 + `matchScore / tripCheck` 清理。
5. P2-2 `login.updateSocialProfile` 扩展招募快照同步状态范围，明确切换身份后校内招募的处理。
6. P2-3 引导保存按身份归一化校园偏好字段；AI / 攻略提示按身份过滤。
7. P2-4 `BOOKING_KEYWORDS` 补充「博物院」并补单测。
8. P2-5 抽取校园提示词共享纯函数，修正进度文档描述。
9. P2-6 以云端为准对齐 H5 Mock 的三处行为差异。

### 第三批（P3，择机）
10. P3-1 清理 3 处历史 `tsc` 错误（优先 `view.tsx:758` 类型问题）。
11. P3-2 广场申请/取消改事务或条件原子更新。
12. P3-3 补充 `recruits` 的 `status_1_createdAt_-1` 索引声明。
13. P3-4 H5 桌面壳选择器增加专属标记类。
14. P3-5 统一场景注册表（下次涉及场景开发时）。

### 每批修复后的验收清单
- 构建顺序：`npx tsc --noEmit` 改动文件零新增错误 → `npm run build:h5` → `npm run build:weapp`（最终 `dist/` 必须为小程序产物，无 `dist/index.html` 与 `dist/js` 残留）。
- 云端函数若改动 `square / login / trips / seed_data`，需重新部署到 CloudBase 环境 `cloud1-d3gzdlhfm7897bdd6`，并核对 `Available` 后再真机/模拟器复测。
- H5 与 weapp 双端分别验证：
  - 申请绑定行程的招募 → 取消申请 → 招募状态恢复且行程成员列表不再包含该用户。
  - 社会身份首页与发现页主题卡创建行程 → 详情页与透明卡展示城市而非主题名。
  - 广场列表响应中不包含其他用户 `_openid` 与 `applicantOpenids`，申请/取消/关闭操作正常。
  - 旧预算档位账号进入偏好页与引导页有明确选中态；大众身份不再出现宿舍门禁/学生证提示。
  - 含「南京博物院」的行程体检出现预约提醒。
- 回归检查：保留 `docs/` 文档与本报告，不引入与本次收口无关的新功能。
