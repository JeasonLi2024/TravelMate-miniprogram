const cloud = require('wx-server-sdk');
// 内容安全共享契约（与 checkins/secCheck.js 同内容拷贝）：
// 补偿扫描只用图片侧 submitMediaChecks（mediaCheckAsync 复投）与 trace 时效常量
const { MEDIA_TRACE_TTL_MS, submitMediaChecks } = require('./secCheck.js');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const tripsCol = db.collection('trips');
const votesCol = db.collection('votes');
const itinerariesCol = db.collection('itineraries');
const remindersCol = db.collection('reminders');
const planbCol = db.collection('planb');
const usersCol = db.collection('users');
const checkinsCol = db.collection('checkins');
const aiUsageCol = db.collection('ai_usage');

const TZ_ANCHOR = '+08:00'; // 统一按北京时间折算
const DAY_MS = 24 * 3600 * 1000;
const HORIZON_MS = 24 * 3600 * 1000; // 只扫描未来 24h 内事项
const SLOT_HOUR = { morning: 9, afternoon: 14, evening: 18 };
const BJ_OFFSET_MS = 8 * 3600 * 1000;

// ---- R5-M1 T6.5 订阅消息推送 ----
const PUSH_BATCH_LIMIT = 40; // 每轮最多处理的推送提醒条数（60s 超时预算内）
const PUSH_RETRY_LIMIT = 20; // 每轮重试扫描的提醒上限
const RUN_BUDGET_MS = 50 * 1000; // 单轮运行预算：到点即止，剩余项留待下轮（60s 超时留余量）
// ---- R5-M1 T5.5 照片补偿复审 ----
const PHOTO_SWEEP_LIMIT = 20; // 每种状态每轮最多复审的打卡条数
const PHOTO_REVIEW_MAX_RETRIES = 3; // 复审重试上限，达到即放弃（清空照片并通知）
const PHOTO_PER_DOC_LIMIT = 9; // 单条打卡最多复审照片数（与端侧上传上限一致）
// ---- R5-M2 T13.3 软删出行的物理级联清理 ----
const CLEANUP_TRIP_LIMIT = 3; // 每轮最多物理清理的出行数（50s 运行预算内小步走，剩余留待下轮）
const DELETE_FILE_CHUNK = 50; // cloud.deleteFile 单批文件数上限
// 级联清理的关联集合（tripId 维度全删；末三项为 M3 未来集合，未建表时按 no-op 处理）
const CLEANUP_COLLECTIONS = [
  'itineraries',
  'votes',
  'vote_records',
  'checkins',
  'bills',
  'reminders',
  'checklists',
  'planb',
  'guide_history',
  'reviews',
  'stories',
  'videopacks',
  'bookings',
  'trip_tasks',
  'item_comments'
];

// 运行级状态（云函数实例可能跨调用复用，main 开头重置）
let pushQueue = []; // 本轮新增提醒的待推送队列
const warnedTplKeys = {}; // 模板 ID 缺失：每轮只 warn 一次，不逐条刷屏

/**
 * 日期字段归一化（防坏数据）：接受 'YYYY-MM-DD[THH:mm[:ss]][Z|+08:00]' / 'YYYY/M/D' 等形态，
 * 返回 'YYYY-MM-DD'；非法返回 ''。
 * 背景（2026-11-30 故障）：测试数据曾写入 '2026-11-34'（Invalid Date → fireIso 抛 RangeError）
 * 与 '2026-11-31'（V8 对带时间的 ISO 串会 rollover 成 12-01、静默算错提醒时间）——
 * 读回校验用 Date.UTC 构造后比对年月日，两种形态都拦截，且无时区依赖。
 */
const toDateStr = (v) => {
  if (typeof v !== 'string') return '';
  const m = v.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?=[ T]|$)/);
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const dd = Number(m[3]);
  if (mo < 1 || mo > 12 || dd < 1 || dd > 31) return '';
  const probe = new Date(Date.UTC(y, mo - 1, dd));
  if (
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() + 1 !== mo ||
    probe.getUTCDate() !== dd
  ) {
    return ''; // 日历溢出（含 rollover）→ 视为非法输入
  }
  return `${m[1]}-${String(mo).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
};

/** 某日某时（北京时间）→ ISO；非法日期返回 null（调用方跳过） */
const fireIso = (dateStr, hour, minute = 0) => {
  const d = toDateStr(dateStr);
  if (!d) return null;
  const dt = new Date(
    `${d}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00${TZ_ANCHOR}`
  );
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
};

/** 某日零点（北京时间）时间戳；非法日期返回 NaN */
const startMsOf = (dateStr) => {
  const iso = fireIso(dateStr, 0);
  return iso ? new Date(iso).getTime() : NaN;
};

/**
 * bookings.startAt → 时间戳（R5-M3 T21 票据提醒）：
 * 'YYYY-MM-DD HH:mm[:ss]' 一律按北京时间锚定——云函数运行在 UTC，直接 new Date 会按 UTC
 * 解析导致提醒提前 8 小时；ISO 带 Z/+08:00 形态按原时区解析。非法返回 NaN。
 */
const bookingStartMs = (v) => {
  if (typeof v !== 'string') return NaN;
  const m = v
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return NaN;
  const dt = new Date(
    `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}${m[7] || TZ_ANCHOR}`
  );
  return Number.isNaN(dt.getTime()) ? NaN : dt.getTime();
};

/** 时间戳 → 北京时间 'HH:mm'（票据提醒标题用） */
const bjHhmm = (ms) => {
  const bj = new Date(ms + BJ_OFFSET_MS);
  return `${String(bj.getUTCHours()).padStart(2, '0')}:${String(bj.getUTCMinutes()).padStart(2, '0')}`;
};

/**
 * 行前天气一句话（经 weather 云函数，全供应商失败/超时降级为空串）
 * 出发前提醒文案注入：「明天大理小雨 9~17°，记得带伞 ☂️」
 */
async function weatherBrief(cityName, dateStr, prefix) {
  if (!cityName || !dateStr) return '';
  try {
    const res = await Promise.race([
      cloud.callFunction({
        name: 'weather',
        data: { action: 'getForecast', payload: { city: { name: cityName } } }
      }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))
    ]);
    const { code, data } = res.result || {};
    if (code !== 0 || !data || !Array.isArray(data.days)) return '';
    const day = data.days.find((d) => d.date === dateStr) || data.days[0];
    if (!day) return '';
    let advice = '';
    if (/雨/.test(day.text)) advice = '，记得带伞 ☂️';
    else if (day.tempMax >= 32) advice = '，注意防晒补水 🧴';
    else if (day.tempMin <= 5) advice = '，注意保暖 🧣';
    return ` ${prefix}${cityName}${day.text} ${day.tempMin}~${day.tempMax}°${advice}`;
  } catch (e) {
    return ''; // 降级为普通文案
  }
}

/**
 * 幂等写入：同 tripId + type + fireAt 去重；
 * 落库即记 pushStatus: 'pending' 并入运行级推送队列（T6.5，扫描收尾统一推送；
 * 队列溢出/推送失败的条目保持 pending，由下轮重试扫描补偿，不会丢提醒）
 */
async function addReminder(tripId, type, title, fireAt, targetOpenids, created, pushData) {
  const exist = await remindersCol
    .where({ tripId, type, fireAt })
    .limit(1)
    .get();
  if (exist.data.length > 0) return false;
  const addRes = await remindersCol.add({
    data: {
      tripId,
      type,
      title,
      fireAt,
      targetOpenids,
      readBy: [],
      pushStatus: 'pending',
      pushRetry: 0,
      createdAt: new Date().toISOString(),
      // 订阅消息字段素材（可选第 7 参）：buildPushData 优先消费，缺失时回退默认文案
      ...(pushData && typeof pushData === 'object' ? { pushData } : {})
    }
  });
  created.count++;
  pushQueue.push({
    _id: addRes && addRes._id,
    tripId,
    type,
    title,
    fireAt,
    targetOpenids,
    pushData: pushData && typeof pushData === 'object' ? pushData : null
  });
  return true;
}

/**
 * D-1 雨天 Plan B（设计文档 §4）：
 * 出发日预报含雨 → ai.planB 生成室内替换建议 → 写 planb 集合 + plan_b 提醒
 * 失败静默跳过（下轮扫描重试，tripId+type 幂等）
 */
async function maybePlanB(trip, startMs, memberOpenids, created) {
  const city = (trip.destination && trip.destination.city) || '';
  if (!city) return;
  // 幂等：该行程已有 planb 记录则跳过
  const exist = await planbCol.where({ tripId: trip._id }).limit(1).get();
  if (exist.data.length > 0) return;
  try {
    const wRes = await Promise.race([
      cloud.callFunction({
        name: 'weather',
        data: { action: 'getForecast', payload: { city: { name: city, lat: trip.destination && trip.destination.lat, lng: trip.destination && trip.destination.lng } } }
      }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))
    ]);
    const { code, data } = wRes.result || {};
    if (code !== 0 || !data || !Array.isArray(data.days)) return;
    const dateStr = new Date(startMs).toISOString().slice(0, 10);
    const day = data.days.find((d) => d.date === dateStr) || data.days[0];
    if (!day || !/雨/.test(day.text || '')) return; // 仅雨天触发
    // 行程项摘要（前 15 项）
    const itins = await itinerariesCol.where({ tripId: trip._id }).limit(50).get();
    const brief = itins.data
      .filter((it) => it.poiType === 'sight')
      .slice(0, 15)
      .map((it) => `D${it.dayIndex}-${it.timeSlot}-seq${it.seq}:${it.poiName}`);
    if (brief.length === 0) return;
    const pbRes = await Promise.race([
      cloud.callFunction({
        name: 'ai',
        data: {
          action: 'planB',
          payload: {
            tripId: trip._id,
            destination: city,
            forecast: { date: dateStr, text: day.text, tempMin: day.tempMin, tempMax: day.tempMax },
            itineraryBrief: brief
          }
        }
      }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 45000))
    ]);
    const pb = pbRes.result || {};
    if (pb.code !== 0 || !pb.data || !Array.isArray(pb.data.suggestions) || pb.data.suggestions.length === 0) return;
    // 提醒（幂等键 tripId+type+fireAt）
    await addReminder(
      trip._id,
      'plan_b',
      `🌧️「${trip.title}」出发日预报 ${day.text}，AI 已备好 ${pb.data.suggestions.length} 条室内替换建议`,
      new Date(startMs - DAY_MS + 9 * 3600 * 1000).toISOString(),
      memberOpenids,
      created,
      { dest: city, note: `出发日预报 ${day.text}` }
    );
  } catch (e) {
    // 静默：不阻塞其他提醒
  }
}

// ============ R5-M1 T6.5 订阅消息推送（reminder_scan 为唯一触发源） ============

/** 推送用纯文本：去除 emoji / 符号区字符并折叠空白（站内 reminders.title 保持原样，不改库内文案） */
function toPlainText(str) {
  return String(str || '')
    .replace(
      /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{FE00}-\u{FE0F}\u{200B}-\u{200D}\u{20E3}\u{FEFF}]/gu,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/** fireAt（ISO）→ 北京时间 'M月D日 HH:mm'（订阅消息 time 字段用；非法回退当前时间） */
function formatFireAt(iso) {
  const t = new Date(iso).getTime();
  const bj = new Date((Number.isFinite(t) ? t : Date.now()) + BJ_OFFSET_MS);
  const m = bj.getUTCMonth() + 1;
  const d = bj.getUTCDate();
  const hh = String(bj.getUTCHours()).padStart(2, '0');
  const mm = String(bj.getUTCMinutes()).padStart(2, '0');
  return `${m}月${d}日 ${hh}:${mm}`;
}

/** 提醒类型 → 订阅模板键：投票结果走 voteClosed（投票结果通知），其余（含投票截止）走 tripRemind（出行通知） */
function templateKeyFor(type) {
  return type === 'vote_result' ? 'voteClosed' : 'tripRemind';
}

/**
 * 订阅消息 thing 字段消毒（2026-12-03 审核通过模板的字段规则）：
 * 去 emoji/符号（toPlainText）、去换行折叠空白、截断 20 字；空值回退 fallback；
 * 纯数字/符号串前缀「提示：」（thing 不允许纯数字或符号）。
 */
function sanitizeThing(v, fallback = '—') {
  let s = toPlainText(v)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
  if (!s) return fallback;
  if (/^[0-9\p{P}\p{S}\p{Z}\s]+$/u.test(s)) s = ('提示：' + s).slice(0, 20);
  return s || fallback;
}

/**
 * 模板键 → 订阅消息 data（字段名以审核通过的模板为准）：
 * 出行通知 TRIP_REMIND：thing2 主文案 / thing4 发车时间 / thing3 目的地 / thing6 乘车地点 / thing5 备注；
 * 投票结果 VOTE_CLOSED：thing1 投票标题 / thing2 投票结果 / number3 参与人数（纯整数）/ thing5 温馨提示。
 * 优先消费提醒 doc.pushData，缺失字段回退默认文案。
 */
function buildPushData(key, reminder, plainTitle, timeText) {
  const pd = reminder.pushData && typeof reminder.pushData === 'object' ? reminder.pushData : {};
  if (key === 'voteClosed') {
    return {
      thing1: { value: sanitizeThing(pd.voteTitle || plainTitle, '投票通知') },
      thing2: { value: sanitizeThing(pd.result || '投票已截止') },
      number3: { value: Math.max(0, Math.round(Number(pd.participants) || 0)) },
      thing5: { value: sanitizeThing(pd.tip) }
    };
  }
  return {
    thing2: { value: sanitizeThing(pd.main || plainTitle, '行程提醒') },
    thing4: { value: sanitizeThing(timeText, formatFireAt(new Date().toISOString())) },
    thing3: { value: sanitizeThing(pd.dest) },
    thing6: { value: sanitizeThing(pd.place) },
    thing5: { value: sanitizeThing(pd.note) }
  };
}

function tplIdFor(key) {
  return key === 'voteClosed'
    ? process.env.SUB_TPL_VOTE_CLOSED
    : process.env.SUB_TPL_TRIP_REMIND;
}

/** 模板 ID 缺失提示：每轮一次（不逐条提醒刷屏） */
function warnMissingTplOnce(key) {
  if (warnedTplKeys[key]) return;
  warnedTplKeys[key] = true;
  console.warn(`[reminder_scan] 订阅消息模板 ID 未配置（${key}），本轮推送全部跳过`);
}

/**
 * 推送单条提醒（订阅记账：users.subscribe[key].count，key ∈ tripRemind / voteClosed）
 * 返回 pushStatus：
 * - 'skipped'：模板 ID 未配置 / 无目标或无人订阅（终态，不重试）
 * - 'sent' | 'partial'：有成功送达（partial = 部分失败）
 * - 'pending'：本次尝试全部失败（非致命），由重试扫描补偿（每条最多 1 次）
 */
async function pushReminder(reminder) {
  const key = templateKeyFor(reminder.type);
  const templateId = tplIdFor(key);
  const docId = reminder._id;
  const setStatus = (patch) => {
    if (!docId) return Promise.resolve();
    return remindersCol.doc(docId).update({ data: patch }).catch((e) => {
      console.error('[reminder_scan] pushStatus 回写失败', (e && e.message) || e);
    });
  };

  if (!templateId) {
    warnMissingTplOnce(key);
    await setStatus({ pushStatus: 'skipped' });
    return 'skipped';
  }

  const targets = Array.isArray(reminder.targetOpenids)
    ? Array.from(new Set(reminder.targetOpenids.filter((o) => o)))
    : [];
  if (targets.length === 0) {
    await setStatus({ pushStatus: 'skipped' });
    return 'skipped';
  }

  let users = [];
  try {
    const usersRes = await usersCol
      .where({ _openid: _.in(targets) })
      .limit(Math.min(targets.length, 100))
      .get();
    users = usersRes.data;
  } catch (e) {
    console.error('[reminder_scan] 订阅用户查询失败', (e && e.message) || e);
    await setStatus({ pushStatus: 'pending', pushError: '订阅用户查询失败' });
    return 'pending';
  }

  const plainTitle = toPlainText(reminder.title).slice(0, 20) || '行程提醒';
  const timeText = formatFireAt(reminder.fireAt);
  // 订阅消息 data：按模板键从 doc.pushData 构建（字段名以审核通过的模板为准）
  const data = buildPushData(key, reminder, plainTitle, timeText);
  let sent = 0;
  let failed = 0;
  let pushError = '';

  for (const u of users) {
    const sub = u.subscribe && u.subscribe[key];
    const count = sub && Number(sub.count) > 0 ? Number(sub.count) : 0;
    if (count <= 0) continue; // 发送次数不足：不调用发送接口，只保留站内提醒
    try {
      const targetPage =
        reminder.page ||
        (reminder.recruitId
          ? `subpackages/social/pages/square/index?scope=${reminder.recruitScope || 'campus'}&recruitId=${reminder.recruitId}`
          : 'pages/trip/detail?tripId=' + (reminder.tripId || ''));
      await cloud.openapi.subscribeMessage.send({
        touser: u._openid,
        templateId,
        page: targetPage,
        data,
        miniprogramState: process.env.MINIPROGRAM_STATE || 'formal'
      });
      sent++;
      // 发送成功：扣减订阅次数（读改写，不低于 0）
      await usersCol
        .doc(u._id)
        .update({
          data: {
            [`subscribe.${key}`]: {
              count: Math.max(0, count - 1),
              updatedAt: new Date().toISOString()
            }
          }
        })
        .catch((e) => {
          console.error('[reminder_scan] 订阅次数扣减失败', (e && e.message) || e);
        });
    } catch (e) {
      const errCode = e && e.errCode;
      const msg = String((e && e.errMsg) || (e && e.message) || e || '');
      console.warn('[reminder_scan] subscribeMessage.send 失败', errCode || '', msg.slice(0, 300));
      if (
        errCode === 43101 ||
        errCode === 47003 ||
        errCode === 43705 ||
        /43101|47003|43705/.test(msg)
      ) {
        // 用户拒收 / 模板字段不符 / 次数用尽：清零该键计数，不重试
        await usersCol
          .doc(u._id)
          .update({
            data: { [`subscribe.${key}`]: { count: 0, updatedAt: new Date().toISOString() } }
          })
          .catch(() => {});
      } else if (!pushError) {
        pushError = String(errCode || msg).slice(0, 120);
      }
      failed++;
    }
  }

  if (sent === 0 && failed === 0) {
    await setStatus({ pushStatus: 'skipped' });
    return 'skipped';
  }
  if (failed === 0) {
    await setStatus({ pushStatus: 'sent' });
    return 'sent';
  }
  if (sent > 0) {
    const patch = { pushStatus: 'partial' };
    if (pushError) patch.pushError = pushError;
    await setStatus(patch);
    return 'partial';
  }
  const patch = { pushStatus: 'pending' };
  if (pushError) patch.pushError = pushError;
  await setStatus(patch);
  return 'pending';
}

/**
 * 待重试推送补偿：提醒创建后即推送；推送失败的提醒由下一轮扫描重试（最多 1 次）。
 * 只筛推送状态仍为 pending 且尚未重试过（pushRetry < 1）的提醒；每轮最多 PUSH_RETRY_LIMIT 条
 */
async function pushRetrySweep(runDeadlineMs) {
  let docs = [];
  try {
    const res = await remindersCol
      .where({
        pushStatus: 'pending',
        pushRetry: _.lt(1)
      })
      .limit(PUSH_RETRY_LIMIT)
      .get();
    docs = res.data;
  } catch (e) {
    console.error('[reminder_scan] 待重试推送查询失败', (e && e.message) || e);
    return { found: 0, retried: 0, pushed: 0 };
  }
  let retried = 0;
  let pushed = 0;
  for (const doc of docs) {
    if (Date.now() > runDeadlineMs) break;
    try {
      await remindersCol.doc(doc._id).update({ data: { pushRetry: _.inc(1) } });
    } catch (e) {
      console.error('[reminder_scan] pushRetry 自增失败', (e && e.message) || e);
      continue; // 自增失败不推送，留待下轮（防重复推送）
    }
    retried++;
    try {
      const st = await pushReminder(doc);
      if (st === 'sent' || st === 'partial') pushed++;
    } catch (e) {
      console.error('[reminder_scan] 重试推送异常', (e && e.message) || e);
    }
  }
  return { found: docs.length, retried, pushed };
}

/**
 * 处理本轮新增提醒的推送队列（上限 PUSH_BATCH_LIMIT，超出/超时部分保持 pending，
 * 由下轮重试扫描补偿——去重保证不会重复建提醒，推送也不会丢）
 */
async function processPushQueue(runDeadlineMs) {
  const queued = pushQueue.length;
  const batch = pushQueue.slice(0, PUSH_BATCH_LIMIT);
  let attempted = 0;
  let pushed = 0;
  for (const r of batch) {
    if (Date.now() > runDeadlineMs) break;
    attempted++;
    try {
      const st = await pushReminder(r);
      if (st === 'sent' || st === 'partial') pushed++;
    } catch (e) {
      console.error('[reminder_scan] 推送异常', (e && e.message) || e);
    }
  }
  return { queued, attempted, pushed };
}

// ============ R5-M1 T5.5 打卡照片补偿复审 ============

/**
 * 复投单条打卡的未决照片（mediaCheckAsync 异步送审，不再下载 Buffer）
 * 返回 { outcome: 'skipped' | 'idle' | 'submitted' | 'error' | 'gaveup', notified? }
 */
async function resubmitSingleCheckin(doc, created) {
  const photos = Array.isArray(doc.photos) ? doc.photos : [];
  // 待审下标：新文档有 photoPendingIdx；同步时代在途的老文档缺省视为全部照片待审
  let pendingIdx = Array.isArray(doc.photoPendingIdx)
    ? doc.photoPendingIdx.slice()
    : photos.slice(0, PHOTO_PER_DOC_LIMIT).map((_, i) => i);
  pendingIdx = pendingIdx.filter(
    (i) => Number.isInteger(i) && i >= 0 && i < photos.length
  );
  if (pendingIdx.length === 0) {
    // 无待审照片却停在 pending/error：按已记录的违规下标正确落终态（回调漏写的兜底）
    const photoUrls = Array.isArray(doc.photoUrls) ? doc.photoUrls : [];
    const rejected = Array.isArray(doc.photoRejectedIdx) ? doc.photoRejectedIdx : [];
    const data = {
      photoReview: 'done',
      photoPendingIdx: _.remove(),
      photoTraces: _.remove(),
      photoRejectedIdx: _.remove()
    };
    if (rejected.length > 0) {
      data.photos = photos.filter((_, i) => rejected.indexOf(i) === -1);
      data.photoUrls = photoUrls.filter((_, i) => rejected.indexOf(i) === -1);
      // 对象字面量直接赋值会被服务端 SDK 报 -502001（实测），必须用 _.set 显式包裹
      data.photoReview = _.set({ rejected });
    }
    await checkinsCol.doc(doc._id).update({ data });
    return { outcome: 'idle' };
  }
  const nowMs = Date.now();
  const traces = Array.isArray(doc.photoTraces) ? doc.photoTraces : [];
  // 在途判定：trace 未超过回调时效（推送通常分钟级到达，超时视为推送丢失）；
  // traceId 为微信生成 UUID（无时间戳尾段），时效取提交时记录的 ts 字段
  const inFlight = pendingIdx.filter((idx) =>
    traces.some((t) => t && t.idx === idx && nowMs - Number(t.ts || 0) < MEDIA_TRACE_TTL_MS)
  );
  if (inFlight.length === pendingIdx.length) return { outcome: 'skipped' };
  const toSubmitIdx = pendingIdx.filter((idx) => inFlight.indexOf(idx) === -1);
  // 有旧 trace 但已过期 → 上轮推送未达，本轮复投按失败轮计重试
  const staleIdx = toSubmitIdx.filter((idx) => traces.some((t) => t && t.idx === idx));
  const { traces: newTraces, failedIdx, transientIdx } = await submitMediaChecks(
    doc._openid || '',
    toSubmitIdx.map((i) => ({ idx: i, fileID: photos[i] })),
    doc._id
  );
  const hardFailed = failedIdx.filter((i) => transientIdx.indexOf(i) === -1);
  const stuckCount = hardFailed.length + staleIdx.length;
  if (stuckCount > 0 && stuckCount >= toSubmitIdx.length) {
    // 整轮无推进（全部提交失败且非瞬时，或全部为超时复投）：计入重试，超限放弃
    const retries = (Number(doc.photoReviewRetries) || 0) + 1;
    if (retries >= PHOTO_REVIEW_MAX_RETRIES) {
      // 放弃：清空两组照片数组（下架），通知上传者（站内 + 订阅消息 tripRemind 通道）
      await checkinsCol.doc(doc._id).update({
        data: {
          photos: [],
          photoUrls: [],
          photoReview: 'gaveup',
          photoReviewRetries: retries,
          photoPendingIdx: _.remove(),
          photoTraces: _.remove(),
          photoRejectedIdx: _.remove()
        }
      });
      const notified = await addReminder(
        doc.tripId || '',
        'photo_review_failed',
        `你有 ${photos.length} 张打卡照片多次审核未完成，已被隐藏`,
        new Date().toISOString(),
        [doc._openid].filter(Boolean),
        created
      );
      return { outcome: 'gaveup', notified };
    }
    await checkinsCol.doc(doc._id).update({
      data: { photoReview: 'error', photoReviewRetries: retries }
    });
    return { outcome: 'error' };
  }
  // 有推进：合并未过期的在途 trace 与本轮新 trace（丢弃过期 trace），维持 pending 等推送
  // traceId 为微信生成 UUID（无时间戳尾段），时效取提交时记录的 ts 字段
  const youngTraces = traces.filter(
    (t) => t && t.idx !== undefined && nowMs - Number(t.ts || 0) < MEDIA_TRACE_TTL_MS
  );
  const merged = youngTraces.concat(newTraces);
  await checkinsCol.doc(doc._id).update({
    data: {
      photoReview: 'pending',
      photoTraces: merged.length > 0 ? merged : _.remove()
    }
  });
  return { outcome: 'submitted' };
}

/**
 * 照片补偿复投扫描：photoReview ∈ ['pending','error']（分两趟查询）
 * 每种状态每轮最多 PHOTO_SWEEP_LIMIT 条（createdAt 旧者优先）；photoReviewRetries ≥ 3 跳过
 */
async function photoReviewSweep(created, runDeadlineMs) {
  const stats = { scanned: 0, skipped: 0, idle: 0, resubmitted: 0, error: 0, gaveUp: 0, notified: 0 };
  for (const statusVal of ['pending', 'error']) {
    if (Date.now() > runDeadlineMs) break;
    let res = null;
    try {
      res = await checkinsCol
        .where({ photoReview: statusVal })
        .orderBy('createdAt', 'asc')
        .limit(PHOTO_SWEEP_LIMIT)
        .get();
    } catch (e) {
      console.error('[reminder_scan] 待复审打卡查询失败 ' + statusVal, (e && e.message) || e);
      continue;
    }
    for (const doc of res.data) {
      if (Date.now() > runDeadlineMs) break;
      if (Number(doc.photoReviewRetries) >= PHOTO_REVIEW_MAX_RETRIES) continue;
      stats.scanned++;
      try {
        const r = await resubmitSingleCheckin(doc, created);
        if (r.outcome === 'skipped') stats.skipped++;
        if (r.outcome === 'idle') stats.idle++;
        if (r.outcome === 'submitted') stats.resubmitted++;
        if (r.outcome === 'error') stats.error++;
        if (r.outcome === 'gaveup') {
          stats.gaveUp++;
          if (r.notified) stats.notified++;
        }
      } catch (e) {
        console.error('[reminder_scan] 打卡复审处理失败 ' + doc._id, (e && e.message) || e);
      }
    }
  }
  return stats;
}

// ============ R5-M1 T4.6 AI 日结与预算告警 ============

/**
 * 北京时间自然日零点（daysAgo 天前）的 UTC ISO（Z 形态）
 * 与 ai 云函数 beijingDayStartIso 同构：Z 形定长字符串字典序即时间序；
 * daysAgo 传 -1 即次日零点（Date.UTC 处理跨月/跨年回退）
 */
function beijingDayStartIso(daysAgo = 0) {
  const bj = new Date(Date.now() + BJ_OFFSET_MS);
  const startUtcMs =
    Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate() - daysAgo) - BJ_OFFSET_MS;
  return new Date(startUtcMs).toISOString();
}

/**
 * 汇总某北京时间自然日 [零点, 次日零点) 的 ai_usage
 * 常规日量远小于 500：直接 fetch+reduce（简化选择，注释留痕）；
 * 命中 500 条上限时退回聚合管道 group by ok（防溢出漏算）
 */
async function sumAiUsageForDay(daysAgo) {
  const startIso = beijingDayStartIso(daysAgo);
  const endIso = beijingDayStartIso(daysAgo - 1);
  const usage = { calls: 0, failed: 0, costFen: 0 };
  let truncated = false;
  try {
    const res = await aiUsageCol
      .where({ createdAt: _.gte(startIso).and(_.lt(endIso)) })
      .limit(500)
      .get();
    for (const doc of res.data) {
      usage.calls++;
      if (doc.ok === false) usage.failed++;
      const c = Number(doc.estimatedCost);
      if (Number.isFinite(c)) usage.costFen += c;
    }
    truncated = res.data.length >= 500;
  } catch (e) {
    console.error('[reminder_scan] ai_usage 日汇总读取失败', (e && e.message) || e);
    return usage;
  }
  if (!truncated) return usage;
  try {
    const $ = db.command.aggregate;
    const aggRes = await db
      .collection('ai_usage')
      .aggregate()
      .match({ createdAt: _.gte(startIso).and(_.lt(endIso)) })
      .group({
        _id: '$ok',
        calls: $.sum(1),
        costFen: $.sum($.ifNull(['$estimatedCost', 0]))
      })
      .end();
    const list = (aggRes && aggRes.list) || [];
    usage.calls = 0;
    usage.failed = 0;
    usage.costFen = 0;
    for (const g of list) {
      usage.calls += g.calls || 0;
      if (g._id === false) usage.failed += g.calls || 0;
      const c = Number(g.costFen);
      if (Number.isFinite(c)) usage.costFen += c;
    }
  } catch (e) {
    console.warn('[reminder_scan] ai_usage 聚合失败，按前 500 条估算', (e && e.message) || e);
  }
  return usage;
}

/**
 * AI 日结 + 预算告警：
 * 当日 estimatedCost 合计 ≥ AI_DAILY_BUDGET_FEN（env，默认 5000 分）→
 * 写 ai_budget_alert 提醒（tripId '' + fireAt=当日零点做当日幂等键，标题纯文本），
 * 经推送通道发给 ADMIN_OPENID（管理员未订阅时只显示站内铃铛）；
 * 连续 3 天（今 + 前两个北京日）超限 → ai_usage 写一条 alertLevel: 'sustained'
 */
async function aiDailySummary(created) {
  const result = { calls: 0, failed: 0, costFen: 0, alerted: false, sustained: false };
  const budgetFen = Number(process.env.AI_DAILY_BUDGET_FEN) || 5000;
  const today = await sumAiUsageForDay(0);
  result.calls = today.calls;
  result.failed = today.failed;
  result.costFen = today.costFen;
  if (today.costFen < budgetFen) return result;
  result.alerted = true;
  const d1 = await sumAiUsageForDay(1);
  const d2 = await sumAiUsageForDay(2);
  if (d1.costFen >= budgetFen && d2.costFen >= budgetFen) {
    result.sustained = true;
    try {
      await aiUsageCol.add({
        data: {
          _openid: 'system',
          channel: 'system',
          action: 'budget_alert',
          ok: true,
          alertLevel: 'sustained',
          createdAt: new Date().toISOString()
        }
      });
    } catch (e) {
      console.error('[reminder_scan] sustained 标记写入失败', (e && e.message) || e);
    }
  }
  await addReminder(
    '',
    'ai_budget_alert',
    `AI 用量告警：今日调用 ${today.calls} 次，估算费用 ${Math.round(today.costFen / 100)} 元，已达预算`,
    beijingDayStartIso(0),
    [process.env.ADMIN_OPENID].filter(Boolean),
    created
  );
  return result;
}

// ============ R5-M2 T13.3 软删出行的物理级联清理 ============

/** 分批删除云存储文件（≤50 一批）；失败仅记日志不中断（孤儿文件下次不重删——文档已清） */
async function deleteFilesChunked(fileList) {
  let deleted = 0;
  for (let i = 0; i < fileList.length; i += DELETE_FILE_CHUNK) {
    const chunk = fileList.slice(i, i + DELETE_FILE_CHUNK).filter(Boolean);
    if (chunk.length === 0) continue;
    try {
      const res = await cloud.deleteFile({ fileList: chunk });
      deleted += ((res && res.fileList) || []).filter((f) => f && f.status === 0).length;
    } catch (e) {
      console.warn(
        '[reminder_scan] deleteFile 批次删除失败',
        (e && e.message) || e
      );
    }
  }
  return deleted;
}

/**
 * 物理级联清理（R5 §5.4）：删除软删超过 TRIP_SOFT_DELETE_DAYS（env，默认 30；开发环境可调小验证）的出行
 * 的全部关联集合记录与云存储照片文件（打卡 checkins.photos + 票据 bookings.photos），最后删除 trips 文档。
 * 门控口径与 AI 日结一致：定时全量扫描只在北京时间 02:00 那一轮执行；管理页可 force:'cleanup' 手动触发。
 * 有界执行：候选先按 deletedAt 时间戳过滤、每轮最多 CLEANUP_TRIP_LIMIT 个出行、全程吃 50s 运行预算。
 */
async function cleanupDeletedTrips(runDeadlineMs) {
  const stats = { trips: 0, docs: 0, files: 0 };
  const daysCfg = parseInt(process.env.TRIP_SOFT_DELETE_DAYS, 10);
  const keepDays = Number.isFinite(daysCfg) && daysCfg >= 0 ? daysCfg : 30;
  const cutoffMs = Date.now() - keepDays * DAY_MS;
  let candidates = [];
  try {
    const res = await tripsCol.where({ deletedAt: _.exists(true) }).limit(20).get();
    // 候选量小：where 只筛 deletedAt 存在，超期判定在 JS 侧按时间戳统一完成（choose simple）
    candidates = res.data
      .filter((t) => t.deletedAt && new Date(t.deletedAt).getTime() < cutoffMs)
      .slice(0, CLEANUP_TRIP_LIMIT);
  } catch (e) {
    console.error('[reminder_scan] 软删出行候选查询失败', (e && e.message) || e);
    return stats;
  }
  for (const trip of candidates) {
    if (Date.now() > runDeadlineMs) break;
    const tripId = trip._id;
    try {
      // 照片 fileID 必须在文档删除前收集（checkins.photos / bookings.photos）
      const photoFileIds = [];
      try {
        const ck = await checkinsCol.where({ tripId }).limit(1000).get();
        for (const c of ck.data) {
          if (Array.isArray(c.photos)) photoFileIds.push(...c.photos);
        }
      } catch (e) {
        console.warn('[reminder_scan] 收集打卡照片失败 ' + tripId, (e && e.message) || e);
      }
      try {
        const bk = await db.collection('bookings').where({ tripId }).limit(1000).get();
        for (const b of bk.data) {
          if (Array.isArray(b.photos)) photoFileIds.push(...b.photos);
        }
      } catch (e) {
        // bookings 为 M3 未来集合，未建表时静默 no-op
      }
      stats.files += await deleteFilesChunked(Array.from(new Set(photoFileIds)));
      // 级联删除关联集合记录（未建表的 M3 集合按 no-op 处理，不中断本轮）
      for (const name of CLEANUP_COLLECTIONS) {
        if (Date.now() > runDeadlineMs) break;
        try {
          const r = await db.collection(name).where({ tripId }).remove();
          stats.docs += (r && r.stats && r.stats.removed) || 0;
        } catch (e) {
          console.warn(`[reminder_scan] 级联清理 ${name} 失败 ${tripId}`, (e && e.message) || e);
        }
      }
      if (Date.now() > runDeadlineMs) break;
      await tripsCol.doc(tripId).remove();
      stats.trips++;
    } catch (e) {
      console.error('[reminder_scan] 出行物理清理失败 ' + tripId, (e && e.message) || e);
    }
  }
  return stats;
}

exports.main = async (event = {}) => {
  const force = (event && event.force) || '';
  // 运行级状态重置（云函数实例可能跨调用复用）
  pushQueue = [];
  Object.keys(warnedTplKeys).forEach((k) => delete warnedTplKeys[k]);
  const runDeadlineMs = Date.now() + RUN_BUDGET_MS;
  const created = { count: 0 };

  // ---- 手动触发（管理页 M2 接入）：只执行指定动作 ----
  if (event && event.action === 'pushNow' && event.reminderId) {
    try {
      const r = await remindersCol.doc(String(event.reminderId)).get().catch(() => null);
      const doc = r && r.data;
      if (!doc) return { code: 1, message: 'reminder not found', data: null };
      if (doc.pushStatus === 'sent') return { code: 0, message: 'ok', data: { status: 'sent' } };
      const status = await pushReminder(doc);
      return { code: 0, message: 'ok', data: { status } };
    } catch (e) {
      console.warn('[reminder_scan] pushNow 失败:', (e && e.message) || e);
      return { code: 1, message: (e && e.message) || 'pushNow failed', data: null };
    }
  }
  if (force === 'photoReview') {
    const photoReview = await photoReviewSweep(created, runDeadlineMs);
    return { code: 0, message: 'ok', data: { photoReview, created: created.count } };
  }
  if (force === 'aiAlert') {
    const aiUsage = await aiDailySummary(created);
    return { code: 0, message: 'ok', data: { aiUsage } };
  }
  if (force === 'pushRetry') {
    const pushRetry = await pushRetrySweep(runDeadlineMs);
    return { code: 0, message: 'ok', data: { pushRetry } };
  }
  // 手动触发物理清理（T13.3；开发环境把 TRIP_SOFT_DELETE_DAYS 调小后可立即验证）
  if (force === 'cleanup') {
    const cleanup = await cleanupDeletedTrips(runDeadlineMs);
    return { code: 0, message: 'ok', data: { cleanup } };
  }

  const nowMs = Date.now();
  const horizonMs = nowMs + HORIZON_MS;
  let scannedTrips = 0;
  let scannedVotes = 0;
  // 本轮扫描到的未软删出行（票据提醒按 tripId 关联成员与标题；T21 booking_remind）
  const scannedTripMap = new Map();

  // ---- 待重试推送补偿（T6.5：上轮推送失败的非致命重试，每条最多 1 次）----
  let pushRetry = { found: 0, retried: 0, pushed: 0 };
  try {
    pushRetry = await pushRetrySweep(runDeadlineMs);
  } catch (e) {
    console.error('[reminder_scan] 推送重试扫描异常', (e && e.message) || e);
  }

  // ---- 行程维度：出发 / 返程 / 行程项 ----
  const tripsRes = await tripsCol
    .where({ status: _.in(['planning', 'voting', 'ongoing']) })
    .limit(100)
    .get();

  for (const trip of tripsRes.data) {
    // 软删出行（T13.2：deletedAt 存在）不再产生任何提醒；where 条件保持 status 查询形态不变，JS 侧跳过
    if (trip.deletedAt) continue;
    scannedTrips++;
    scannedTripMap.set(trip._id, trip);
    const { _id, startDate, endDate, memberOpenids, title } = trip;
    if (!startDate || !endDate) continue;
    // B4-运维修复：日期归一化；非法（如 '2026-11-34'）跳过并留观测日志，防 fireIso 抛错拖垮整轮扫描
    const startDateStr = toDateStr(startDate);
    const endDateStr = toDateStr(endDate);
    if (!startDateStr || !endDateStr) {
      console.warn(
        `[reminder_scan] 非法日期跳过 trip=${_id} title=${title}`,
        JSON.stringify({ startDate, endDate })
      );
      continue;
    }
    const city = (trip.destination && trip.destination.city) || '';

    // 出发前 3 天 08:00（天气 + 清单准备提示）
    const d3Ms = startMsOf(startDateStr) - 3 * DAY_MS;
    if (d3Ms > nowMs && d3Ms <= horizonMs) {
      const brief = await weatherBrief(city, startDateStr, '当天 ');
      await addReminder(
        _id,
        'trip_start',
        `🧳「${title}」3 天后出发，可以按天气准备清单${brief ? `；${brief.trim()}` : ''}`,
        new Date(d3Ms).toISOString(),
        memberOpenids,
        created,
        brief ? { dest: city, note: brief.trim() } : { dest: city }
      );
    }

    // 出发前 2 天 08:00（安全要素确认提示，配合 trips.confirmSafety）
    const d2Ms = startMsOf(startDateStr) - 2 * DAY_MS;
    if (d2Ms > nowMs && d2Ms <= horizonMs) {
      await addReminder(
        _id,
        'safety_confirm',
        `🛡️「${title}」后天出发，请确认行程要素与应急信息`,
        new Date(d2Ms + 8 * 3600 * 1000).toISOString(),
        memberOpenids,
        created,
        { dest: city }
      );
    }

    // 出发日 08:00（D-1 扫描命中，天气注入）
    const startMs = startMsOf(startDateStr);
    if (startMs > nowMs && startMs <= horizonMs) {
      const brief = await weatherBrief(city, startDateStr, '当天 ');
      await addReminder(
        _id,
        'trip_start',
        `⏰「${title}」明天出发，记得核对打包清单${brief}`,
        fireIso(startDateStr, 8),
        memberOpenids,
        created,
        brief ? { dest: city, note: brief.trim() } : { dest: city }
      );
      // 雨天 Plan B：室内替换建议 + 提醒（幂等）
      await maybePlanB(trip, startMs, memberOpenids, created);
    }

    // 结束日 20:00（返程检查；endDateStr 已归一化，endIso 理论不为 null，双保险仍留守卫）
    const endIso = fireIso(endDateStr, 20);
    const endMs = endIso ? new Date(endIso).getTime() : NaN;
    if (endMs > nowMs && endMs <= horizonMs) {
      await addReminder(
        _id,
        'trip_end',
        `🧳「${title}」明天返程，用清单再检查一遍行李`,
        endIso,
        memberOpenids,
        created,
        { dest: city }
      );
    }

    // 进行中行程：按行程项时段提醒（morning 09:00 / afternoon 14:00 / evening 18:00）
    if (trip.status === 'ongoing') {
      const baseMs = startMsOf(startDateStr);
      const itins = await itinerariesCol
        .where({ tripId: _id })
        .limit(100)
        .get();
      for (const it of itins.data) {
        const hour = SLOT_HOUR[it.timeSlot];
        if (!hour) continue;
        const fireMs =
          baseMs + (it.dayIndex - 1) * DAY_MS + hour * 3600 * 1000;
        if (fireMs <= nowMs || fireMs > horizonMs) continue;
        const hh = String(hour).padStart(2, '0');
        await addReminder(
          _id,
          'itinerary_slot',
          `📍 ${trip.destination && trip.destination.city ? trip.destination.city + ' · ' : ''}第${it.dayIndex}天 ${hh}:00 该去${it.poiName}了`,
          new Date(fireMs).toISOString(),
          memberOpenids,
          created,
          { dest: city, place: it.poiName }
        );
      }
    }
  }

  // ---- 投票维度：截止前 2h ----
  const votesRes = await votesCol.where({ status: 'open' }).limit(100).get();
  for (const vote of votesRes.data) {
    scannedVotes++;
    if (!vote.deadline) continue;
    // 防御：deadline 非法（NaN）时比较恒 false → 本轮跳过，不抛错
    const dlMs = new Date(vote.deadline).getTime();
    const fireMs = dlMs - 2 * 3600 * 1000;
    if (fireMs <= nowMs || fireMs > horizonMs) continue;
    const tripDoc = (
      await tripsCol.doc(vote.tripId).get().catch(() => ({ data: null }))
    ).data;
    // 软删出行的投票不再产生提醒（删除后提醒扫描口径：不包含该出行）
    if (!tripDoc || tripDoc.deletedAt) continue;
    await addReminder(
      vote.tripId,
      'vote_deadline',
      `🗳️「${vote.title}」投票 2 小时后截止，快来选出你的心仪选项`,
      new Date(fireMs).toISOString(),
      tripDoc.memberOpenids || [],
      created,
      {
        dest: (tripDoc.destination && tripDoc.destination.city) || '',
        note: '投票 2 小时后截止，快来选出你的心仪选项'
      }
    );
  }

  // ---- R5-M3 T21 票据提醒（booking_remind）：交通出发前 2h / 住宿入住当天北京 14:00 / 门票开始时刻 ----
  // 只扫本轮已扫描的未软删出行；「仅自己」的票据只提醒录入者本人；每轮最多 30 条（剩余留待下轮）
  let scannedBookings = 0;
  let createdBookingReminds = 0;
  const BOOKING_REMIND_LIMIT = 30;
  if (scannedTripMap.size > 0) {
    let bookings = [];
    try {
      const bkRes = await db
        .collection('bookings')
        .where({ tripId: _.in([...scannedTripMap.keys()]) })
        .limit(100)
        .get();
      bookings = bkRes.data;
    } catch (e) {
      // bookings 为 M3 集合（未建表/查询异常）：静默跳过本轮票据提醒，不影响其他提醒
      console.warn('[reminder_scan] bookings 查询失败，跳过票据提醒', (e && e.message) || e);
    }
    for (const booking of bookings) {
      if (createdBookingReminds >= BOOKING_REMIND_LIMIT || Date.now() > runDeadlineMs) break;
      const trip = scannedTripMap.get(booking.tripId);
      if (!trip) continue;
      scannedBookings++;
      const startMs = bookingStartMs(booking.startAt);
      if (!Number.isFinite(startMs)) continue;
      // fireAt：transport 出发前 2h；hotel 入住当天北京 14:00；ticket 开始时刻
      let fireMs = NaN;
      if (booking.kind === 'transport') {
        fireMs = startMs - 2 * 3600 * 1000;
      } else if (booking.kind === 'hotel') {
        const bj = new Date(startMs + BJ_OFFSET_MS);
        const dayStr = `${bj.getUTCFullYear()}-${String(bj.getUTCMonth() + 1).padStart(2, '0')}-${String(
          bj.getUTCDate()
        ).padStart(2, '0')}`;
        const iso = fireIso(dayStr, 14);
        fireMs = iso ? new Date(iso).getTime() : NaN;
      } else if (booking.kind === 'ticket') {
        fireMs = startMs;
      }
      if (!Number.isFinite(fireMs)) continue;
      if (fireMs <= nowMs || fireMs > horizonMs) continue;
      // 站内标题纯文本（新增文案不带 emoji；推送通道另有 toPlainText 兜底）
      const hhmm = bjHhmm(startMs);
      let title = '';
      if (booking.kind === 'hotel') {
        title = `「今日入住：${booking.title}」`;
      } else if (booking.kind === 'transport') {
        title = `「行程提示：${booking.title} ${hhmm} 出发」`;
      } else {
        title = `「行程提示：${booking.title} ${hhmm}」`;
      }
      const targets =
        booking.visibility === 'self'
          ? [booking._openid].filter(Boolean)
          : trip.memberOpenids || [];
      // pushData：main 用票据提醒标题；地址/POI 已知时作 place（缺失时推送侧回退 '—'）
      const pushData = { main: title };
      if (booking.address || booking.poiName) {
        pushData.place = booking.address || booking.poiName;
      }
      const createdOne = await addReminder(
        booking.tripId,
        'booking_remind',
        title,
        new Date(fireMs).toISOString(),
        targets,
        created,
        pushData
      );
      if (createdOne) createdBookingReminds++;
    }
  }

  // ---- 投票落锁：过期投票经 votes.closeExpired 落锁（失败只记日志，不影响本轮扫描） ----
  let closedVotes = 0;
  try {
    const closeRes = await Promise.race([
      cloud.callFunction({ name: 'votes', data: { action: 'closeExpired' } }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000))
    ]);
    const { code, data } = closeRes.result || {};
    if (code === 0 && data && Number.isFinite(data.closed)) {
      closedVotes = data.closed;
      // R5-M1 投票结果通知（spec「投票落锁后发起人收到投票结果通知」）：
      // 每个本轮落锁的投票给发起人补一条 vote_result 提醒（走 voteClosed 模板），
      // 进 pushQueue 由收尾批处理本轮即推；去重键 tripId+type+fireAt（fireAt=落锁时刻，各票不同）
      const closedList = Array.isArray(data.closedVotes) ? data.closedVotes : [];
      for (const entry of closedList) {
        if (!entry || !entry.tripId) continue;
        await addReminder(
          entry.tripId,
          'vote_result',
          `「${entry.title}」投票结果出炉`,
          new Date().toISOString(),
          [entry.createdBy].filter(Boolean),
          created,
          {
            voteTitle: entry.title,
            result: entry.tie ? '平票，待发起人决断' : '当选：' + (entry.resultLabel || '选项'),
            participants: entry.participantCount,
            tip: entry.tie ? '平票请在24小时内决断' : '点击查看结果'
          }
        );
      }
    }
  } catch (e) {
    console.warn('[reminder_scan] votes.closeExpired 落锁失败', e && e.message);
  }

  // ---- 打卡照片补偿复审（T5.5，mediaCheckAsync 复投）----
  let photoReview = { scanned: 0, skipped: 0, idle: 0, resubmitted: 0, error: 0, gaveUp: 0, notified: 0 };
  try {
    photoReview = await photoReviewSweep(created, runDeadlineMs);
  } catch (e) {
    console.error('[reminder_scan] 照片补偿复审异常', (e && e.message) || e);
  }

  // ---- AI 日结与预算告警（T4.6）：仅北京时间 23:00 那一轮执行 ----
  let aiUsage = null;
  try {
    const bjNow = new Date(Date.now() + BJ_OFFSET_MS);
    if (bjNow.getUTCHours() === 23 && bjNow.getUTCMinutes() === 0) {
      aiUsage = await aiDailySummary(created);
    }
  } catch (e) {
    console.error('[reminder_scan] AI 日结告警异常', (e && e.message) || e);
  }

  // ---- 软删出行物理级联清理（T13.3）：门控口径同 AI 日结，仅北京时间 02:00 那一轮执行 ----
  let cleanup = null;
  try {
    const bjNow = new Date(Date.now() + BJ_OFFSET_MS);
    if (bjNow.getUTCHours() === 2 && bjNow.getUTCMinutes() === 0) {
      cleanup = await cleanupDeletedTrips(runDeadlineMs);
    }
  } catch (e) {
    console.error('[reminder_scan] 软删出行物理清理异常', (e && e.message) || e);
  }

  // ---- 订阅消息推送（T6.5）：扫描收尾统一处理本轮新增提醒（有运行预算上限）----
  let push = { queued: 0, attempted: 0, pushed: 0 };
  try {
    push = await processPushQueue(runDeadlineMs);
  } catch (e) {
    console.error('[reminder_scan] 推送批处理异常', (e && e.message) || e);
  }

  const data = {
    scannedTrips,
    scannedVotes,
    scannedBookings,
    bookingReminds: createdBookingReminds,
    created: created.count,
    closedVotes,
    pushRetry,
    photoReview,
    push
  };
  if (aiUsage) data.aiUsage = aiUsage;
  if (cleanup) data.cleanup = cleanup; // 软删清理摘要 { trips, docs, files }（仅 02:00 / force='cleanup' 轮非空）
  return { code: 0, message: 'ok', data };
};
