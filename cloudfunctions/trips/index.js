const cloud = require('wx-server-sdk');
const { checkTextOrReject } = require('./secCheck');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const tripsCol = db.collection('trips');
const itinerariesCol = db.collection('itineraries');
const votesCol = db.collection('votes');
const usersCol = db.collection('users');
const checklistsCol = db.collection('checklists');
const remindersCol = db.collection('reminders');
const reviewsCol = db.collection('reviews');
const planbCol = db.collection('planb');
// R5-M3 T21/T22：预约票据 / 分工任务 / 点位评论（集合由 init_db 创建）
const bookingsCol = db.collection('bookings');
const tasksCol = db.collection('trip_tasks');
const itemCommentsCol = db.collection('item_comments');

const now = () => new Date().toISOString();

async function fillMembers(trip) {
  const openids = trip.memberOpenids || [];
  if (openids.length === 0) return { ...trip, members: [] };
  const users = await usersCol.where({ _openid: _.in(openids) }).get();
  trip.members = openids.map((o) => {
    const u = users.data.find((x) => x._openid === o);
    const rawUniversity = u && u.socialProfile && u.socialProfile.university;
    const hideSchoolFull = !!(u && u.privacy && u.privacy.hideSchoolFull);
    const cityFallback =
      (u && u.socialProfile && u.socialProfile.homeCity) ||
      (u && u.travelProfile && u.travelProfile.campusCity) ||
      '同城';
    const university = rawUniversity
      ? (hideSchoolFull ? `${cityFallback}高校` : rawUniversity)
      : undefined;
    return {
      openid: o,
      nickname: (u && u.nickname) || o.slice(0, 6),
      avatarUrl: (u && u.avatarUrl) || '',
      isCreator: o === trip.creatorOpenid,
      // 兴趣标签（攻略偏好融合用）
      interestTags: (u && u.interestTags) || [],
      // 靠谱档案（可能缺省，前端按「新搭子」渲染）
      trustProfile: (u && u.trustProfile) || undefined,
      // 只读社交快照字段（Stage 4）
      identity: u && u.identity ? u.identity : undefined,
      homeCity: u && u.socialProfile && u.socialProfile.homeCity ? u.socialProfile.homeCity : undefined,
      university,
      sleepStyle:
        u && u.socialProfile && u.socialProfile.sleepStyle ? u.socialProfile.sleepStyle : undefined,
      mbti: u && u.socialProfile && u.socialProfile.mbti ? u.socialProfile.mbti : undefined
    };
  });
  return trip;
}

/**
 * 拉黑过滤（G-14/T14 契约）：按调用方 users.blockedOpenids（数组，可能缺省）剔除被拉黑成员——
 * members 数组整体剔除（头像 avatarUrl 随成员条目一并消失）、memberLocations 对象剔除被拉黑的 key。
 * 不动 memberOpenids / memberCount（计数口径不变，仅视图过滤）。
 */
async function filterBlockedForViewer(trip, viewerOpenid) {
  if (!viewerOpenid || !trip) return;
  const meRes = await usersCol.where({ _openid: viewerOpenid }).limit(1).get();
  const blocked = (meRes.data[0] && meRes.data[0].blockedOpenids) || [];
  if (!Array.isArray(blocked) || blocked.length === 0) return;
  const blockedSet = new Set(blocked);
  if (Array.isArray(trip.members)) {
    trip.members = trip.members.filter((m) => !(m && blockedSet.has(m.openid)));
  }
  if (trip.memberLocations && typeof trip.memberLocations === 'object') {
    for (const k of Object.keys(trip.memberLocations)) {
      if (blockedSet.has(k)) delete trip.memberLocations[k];
    }
  }
}

/** 成员互评聚合：按被评者聚合三维均分（avgStar 为三维均分的均值） */
async function attachRatingSummaries(trip, reviews) {
  const byTo = new Map();
  for (const r of reviews) {
    const cur = byTo.get(r.toOpenid) || { count: 0, p: 0, f: 0, s: 0 };
    cur.count += 1;
    cur.p += r.dims.punctual;
    cur.f += r.dims.friendly;
    cur.s += r.dims.safety;
    byTo.set(r.toOpenid, cur);
  }
  trip.ratingSummaries = {};
  for (const [openid, agg] of byTo.entries()) {
    const pa = agg.p / agg.count;
    const fa = agg.f / agg.count;
    const sa = agg.s / agg.count;
    trip.ratingSummaries[openid] = {
      count: agg.count,
      punctual: Math.round(pa * 10) / 10,
      friendly: Math.round(fa * 10) / 10,
      safety: Math.round(sa * 10) / 10,
      avgStar: Math.round(((pa + fa + sa) / 3) * 10) / 10
    };
  }
}

async function getTripDetail(tripId, viewerOpenid, opts = {}) {
  const res = await tripsCol.doc(tripId).get();
  const trip = res.data;
  if (!trip) throw new Error('出行不存在');
  // 软删出行（T13）：所有读取路径一律视为不存在；唯一例外是创建人经 getTrip 回看自己删除的行程（恢复入口），
  // 由调用方显式传 allowDeleted —— 详情 / 加入后回读 / 开始 / 结束 / 设日期等其余路径仍拒绝
  if (trip.deletedAt && !opts.allowDeleted) throw new Error('出行不存在');
  const [itins, votes, reviews] = await Promise.all([
    itinerariesCol.where({ tripId }).orderBy('dayIndex', 'asc').orderBy('seq', 'asc').get(),
    votesCol.where({ tripId }).orderBy('createdAt', 'desc').get(),
    reviewsCol.where({ tripId }).get()
  ]);
  trip.itineraries = itins.data;
  trip.votes = votes.data;
  await fillMembers(trip);
  await attachRatingSummaries(trip, reviews.data);
  // 当前查看者已互评的成员（互评引导条/去重用）
  trip.myRatedOpenids = viewerOpenid
    ? reviews.data.filter((r) => r.fromOpenid === viewerOpenid).map((r) => r.toOpenid)
    : [];
  // 拉黑过滤（T14 契约）：返回前按调用方黑名单剔除 members（含头像）与 memberLocations
  await filterBlockedForViewer(trip, viewerOpenid);
  return trip;
}

/** 某天某时段的下一个可用 seq（现有最大 seq 加 1；无记录为 0） */
async function nextSeqOf(tripId, dayIndex, timeSlot) {
  const res = await itinerariesCol.where({ tripId, dayIndex, timeSlot }).get();
  const seqs = res.data.map((d) => Number(d.seq) || 0);
  return seqs.length ? Math.max(...seqs) + 1 : 0;
}

/** 严格 'YYYY-MM-DD' 校验（Date.UTC rollover 探测，口径同 reminder_scan 的 toDateStr） */
function isValidDateStr(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const p = v.split('-').map(Number);
  const probe = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return (
    probe.getUTCFullYear() === p[0] &&
    probe.getUTCMonth() === p[1] - 1 &&
    probe.getUTCDate() === p[2]
  );
}

/**
 * 预约时间归一化为北京时间 'YYYY-MM-DD HH:mm'（去秒）：
 * 表单与端侧 OCR 均产出该形态；ISO 带 Z/+08:00 时折算成北京时间；
 * 无时区标记时按北京时间语义处理（云函数运行在 UTC，与 reminder_scan 的 TZ_ANCHOR 口径一致）。
 * 非法（含日历 rollover 如 02-31、时刻越界）返回 ''。
 */
function toBookingDateTimeStr(v) {
  const s = String(v || '').trim();
  const m = s.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})?$/
  );
  if (!m) return '';
  if (Number(m[4]) > 23 || Number(m[5]) > 59 || (m[6] && Number(m[6]) > 59)) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const cal = new Date(Date.UTC(y, mo - 1, d));
  if (cal.getUTCFullYear() !== y || cal.getUTCMonth() !== mo - 1 || cal.getUTCDate() !== d) {
    return '';
  }
  if (m[7]) {
    // 带时区：先取时间戳再折算北京时间
    const ms = new Date(
      `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}${m[7]}`
    ).getTime();
    if (Number.isNaN(ms)) return '';
    const bj = new Date(ms + 8 * 3600 * 1000);
    return `${bj.getUTCFullYear()}-${String(bj.getUTCMonth() + 1).padStart(2, '0')}-${String(
      bj.getUTCDate()
    ).padStart(2, '0')} ${String(bj.getUTCHours()).padStart(2, '0')}:${String(
      bj.getUTCMinutes()
    ).padStart(2, '0')}`;
  }
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
}

/** 预约 / 分工 / 评论共用的成员校验：出行存在、未软删、调用方是成员（软删口径同 getTripDetail） */
async function requireActiveMemberTrip(tripId, openid) {
  if (!tripId) throw new Error('参数不完整');
  const tripRes = await tripsCol.doc(tripId).get();
  const trip = tripRes.data;
  if (!trip) throw new Error('出行不存在');
  if (trip.deletedAt) throw new Error('出行不存在');
  if (!(trip.memberOpenids || []).includes(openid)) throw new Error('仅成员可操作');
  return trip;
}

/** 任务指派站内提醒（Plan-B 直写样式：pushStatus pending 交由 reminder_scan 推送补偿；写失败不阻塞主流程） */
async function addTaskAssignedReminder(tripId, assigneeOpenid, taskTitle) {
  try {
    await remindersCol.add({
      data: {
        tripId,
        type: 'task_assigned',
        title: `「你有新的分工任务：${taskTitle}」`,
        fireAt: now(),
        targetOpenids: [assigneeOpenid],
        readBy: [],
        pushStatus: 'pending',
        pushRetry: 0,
        createdAt: now(),
        pushData: {
          main: `「${taskTitle}」待完成`,
          note: '新的分工任务'
        }
      }
    });
  } catch (e) {
    console.error('[trips] 任务指派提醒写入失败', e && e.message);
  }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action, payload = {} } = event;
  try {
    // ---- 创建出行 ----
    if (action === 'createTrip') {
      const { title, startDate, endDate, destination, travelStyle, sourceType, sourceRefId } = payload;
      if (!title || !startDate || !endDate || !(destination && destination.city)) {
        throw new Error('参数不完整');
      }
      // ---- 内容安全：出行标题送审（scene 1 资料） ----
      const safeTitle = String(title).slice(0, 20);
      const verdict = await checkTextOrReject(OPENID, safeTitle, 1);
      if (verdict) return { code: 1, message: verdict, data: null };
      const me = await usersCol.where({ _openid: OPENID }).limit(1).get();
      const trip = {
        title: safeTitle,
        creatorOpenid: OPENID,
        creatorNickname: (me.data[0] && me.data[0].nickname) || '',
        memberOpenids: [OPENID],
        memberCount: 1,
        startDate,
        endDate,
        destination: {
          city: String(destination.city).slice(0, 12),
          name: String(destination.name || destination.city).slice(0, 20),
          lat: destination.lat,
          lng: destination.lng
        },
        status: 'planning',
        travelStyle: travelStyle === 'self_drive' ? 'self_drive' : 'car_free',
        sourceType: sourceType || 'manual',
        sourceRefId: sourceRefId || '',
        createdAt: now(),
        updatedAt: now()
      };
      const added = await tripsCol.add({ data: trip });
      return { code: 0, message: 'ok', data: { ...trip, _id: added._id } };
    }

    // ---- 我的出行列表（软删出行不返回：deletedAt 不存在为条件 + JS 兜底双保险） ----
    if (action === 'listMyTrips') {
      const res = await tripsCol
        .where({ memberOpenids: OPENID, deletedAt: _.exists(false) })
        .orderBy('updatedAt', 'desc')
        .limit(50)
        .get();
      // 兜底（T13.1）：若个别环境 exists(false) 语义未生效，再在 JS 侧剔除，保证软删文档绝不出现在列表
      const list = res.data.filter((t) => !t.deletedAt);
      return { code: 0, message: 'ok', data: list };
    }

    // ---- 出行详情 ----
    if (action === 'getTrip') {
      // 软删行程：创建人可回看（详情页展示恢复入口），其他成员视为不存在（T13/T14 交界修复）
      const rawRes = await tripsCol.doc(payload.tripId).get();
      const raw = rawRes.data;
      if (raw && raw.deletedAt && raw.creatorOpenid !== OPENID) {
        throw new Error('出行不存在');
      }
      const trip = await getTripDetail(payload.tripId, OPENID, {
        allowDeleted: !!(raw && raw.deletedAt)
      });
      return { code: 0, message: 'ok', data: trip };
    }

    // ---- 加入出行 ----
    if (action === 'joinTrip') {
      const tripRes = await tripsCol.doc(payload.tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      // 软删出行（T13.1）：不可加入
      if (trip.deletedAt) throw new Error('出行不存在');
      if (trip.memberOpenids.includes(OPENID)) {
        return { code: 0, message: 'ok', data: trip };
      }
      await tripsCol.doc(payload.tripId).update({
        data: {
          memberOpenids: _.push(OPENID),
          memberCount: _.inc(1),
          updatedAt: now()
        }
      });
      // 拉黑告知（G-14/T14 契约）：加入者在创建人黑名单内时，仍允许加入，但向创建人写一条站内提醒
      // （样式与 createPlanBVote 的 Plan B 提醒一致，pushStatus 置 pending 交由 reminder_scan 推送补偿）
      try {
        const creatorRes = await usersCol
          .where({ _openid: trip.creatorOpenid })
          .limit(1)
          .get();
        const creatorBlocked =
          (creatorRes.data[0] && creatorRes.data[0].blockedOpenids) || [];
        if (Array.isArray(creatorBlocked) && creatorBlocked.includes(OPENID)) {
          await remindersCol.add({
            data: {
              tripId: payload.tripId,
              type: 'join_blocked',
              title: `「${trip.title}」有被你拉黑的成员加入了出行`,
              fireAt: now(),
              targetOpenids: [trip.creatorOpenid],
              readBy: [],
              pushStatus: 'pending',
              pushRetry: 0,
              createdAt: now(),
              pushData: {
                main: '出行成员变动提醒',
                note: '被拉黑成员加入了出行'
              }
            }
          });
        }
      } catch (e) {
        // 提醒写失败不阻塞加入主流程
        console.error('[trips.joinTrip] 拉黑告知提醒写入失败', e && e.message);
      }
      const updated = await getTripDetail(payload.tripId, OPENID);
      return { code: 0, message: 'ok', data: updated };
    }

    // ---- 开始出行 ----
    if (action === 'startTrip') {
      const tripRes = await tripsCol.doc(payload.tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (trip.creatorOpenid !== OPENID) throw new Error('仅创建人可开始出行');
      const openVotes = await votesCol.where({ tripId: trip._id, status: 'open' }).count();
      if (openVotes.total > 0) throw new Error('存在未落锁投票，请先截止或等待落锁');
      await tripsCol.doc(payload.tripId).update({ data: { status: 'ongoing', updatedAt: now() } });
      return { code: 0, message: 'ok', data: await getTripDetail(payload.tripId, OPENID) };
    }

    // ---- 删除出行（T13.1 软删除：仅创建人；进行中需二次确认；幂等——已删直接成功） ----
    if (action === 'deleteTrip') {
      const { tripId, confirmOngoing } = payload;
      if (!tripId) throw new Error('参数不完整');
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (trip.creatorOpenid !== OPENID) throw new Error('仅创建人可删除出行');
      // 幂等：已软删直接返回成功，不重复写 deletedAt（物理清理交由 reminder_scan 30 天后执行）
      if (trip.deletedAt) {
        return { code: 0, message: 'ok', data: { alreadyDeleted: true } };
      }
      if (trip.status === 'ongoing' && confirmOngoing !== true) {
        return { code: 1, message: '行程进行中，请二次确认后删除', data: null };
      }
      const deletedAt = now();
      await tripsCol.doc(tripId).update({
        data: { deletedAt, updatedAt: deletedAt }
      });
      return { code: 0, message: 'ok', data: { tripId, deletedAt } };
    }

    // ---- 恢复出行（T13.1：软删 30 天内可恢复；仅创建人；恢复后重新可见） ----
    if (action === 'restoreTrip') {
      const { tripId } = payload;
      if (!tripId) throw new Error('参数不完整');
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (trip.creatorOpenid !== OPENID) throw new Error('仅创建人可恢复出行');
      if (!trip.deletedAt) throw new Error('该出行未被删除，无需恢复');
      await tripsCol.doc(tripId).update({
        data: { deletedAt: _.remove(), updatedAt: now() }
      });
      return { code: 0, message: 'ok', data: await getTripDetail(tripId, OPENID) };
    }

    // ---- 结束出行 ----
    if (action === 'finishTrip') {
      const tripRes = await tripsCol.doc(payload.tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (trip.creatorOpenid !== OPENID) throw new Error('仅创建人可结束出行');
      await tripsCol.doc(payload.tripId).update({ data: { status: 'finished', updatedAt: now() } });
      // 靠谱档案：全体成员完成行程数 +1（未获评价也计数，与互评解耦）
      const members = trip.memberOpenids || [];
      if (members.length > 0) {
        await usersCol
          .where({ _openid: _.in(members) })
          .update({
            data: {
              'trustProfile.completedTrips': _.inc(1),
              'trustProfile.lastTripAt': now()
            }
          });
      }
      return { code: 0, message: 'ok', data: await getTripDetail(payload.tripId, OPENID) };
    }

    // ---- 行程互评（结束后成员互评，沉淀靠谱档案） ----
    if (action === 'rateTripmates') {
      const { tripId, ratings } = payload;
      if (!tripId || !Array.isArray(ratings) || ratings.length === 0) {
        throw new Error('参数不完整');
      }
      // ---- 内容安全：评语合并为一次送审（scene 2 评论；空评语跳过），拒绝则不写库 ----
      const comments = [];
      for (const r of ratings) {
        const text = String((r && r.comment) || '').slice(0, 100);
        if (text.trim()) comments.push(text);
      }
      if (comments.length > 0) {
        const verdict = await checkTextOrReject(OPENID, comments.join('\n'), 2);
        if (verdict) return { code: 1, message: verdict, data: null };
      }
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (trip.status !== 'finished') throw new Error('行程结束后才能互评');
      if (!(trip.memberOpenids || []).includes(OPENID)) throw new Error('仅成员可互评');
      const existing = await reviewsCol
        .where({ tripId, fromOpenid: OPENID })
        .get();
      const ratedSet = new Set(existing.data.map((r) => r.toOpenid));
      let written = 0;
      let skipped = 0;
      for (const r of ratings) {
        const { toOpenid, punctual, friendly, safety, comment } = r || {};
        if (!toOpenid || toOpenid === OPENID) {
          skipped++;
          continue;
        }
        if (!(trip.memberOpenids || []).includes(toOpenid)) {
          skipped++;
          continue;
        }
        if (ratedSet.has(toOpenid)) {
          skipped++; // 幂等：已评过拒绝重复
          continue;
        }
        const dims = { punctual, friendly, safety };
        for (const v of Object.values(dims)) {
          if (!Number.isInteger(v) || v < 1 || v > 5) {
            throw new Error('评分需为 1-5 整数');
          }
        }
        await reviewsCol.add({
          data: {
            tripId,
            fromOpenid: OPENID,
            toOpenid,
            dims,
            comment: String(comment || '').slice(0, 100),
            createdAt: now()
          }
        });
        // 原子更新被评者档案（sum 累加三维得分，count 累加维度数）
        await usersCol
          .where({ _openid: toOpenid })
          .update({
            data: {
              'trustProfile.ratings.sum': _.inc(punctual + friendly + safety),
              'trustProfile.ratings.count': _.inc(3)
            }
          });
        ratedSet.add(toOpenid);
        written++;
      }
      return { code: 0, message: 'ok', data: { written, skipped } };
    }

    // ---- 安全要素确认（出发前 48h 至出发日有效，成员留痕幂等） ----
    if (action === 'confirmSafety') {
      const { tripId } = payload;
      if (!tripId) throw new Error('参数不完整');
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (!(trip.memberOpenids || []).includes(OPENID)) throw new Error('仅成员可确认');
      const startMs = new Date(`${trip.startDate}T00:00:00+08:00`).getTime();
      const DAY_MS = 24 * 3600 * 1000;
      const nowMs = Date.now();
      if (!Number.isFinite(startMs)) throw new Error('行程日期异常');
      if (nowMs < startMs - 2 * DAY_MS || nowMs >= startMs + DAY_MS) {
        throw new Error('安全确认窗口为出发前 48 小时至出发日');
      }
      const confirmed = (trip.safetyConfirm && trip.safetyConfirm.openids) || [];
      if (confirmed.includes(OPENID)) {
        return { code: 0, message: 'ok', data: { openids: confirmed, already: true } };
      }
      const next = [...confirmed, OPENID];
      await tripsCol.doc(tripId).update({
        data: { 'safetyConfirm.openids': next, 'safetyConfirm.updatedAt': now() }
      });
      return { code: 0, message: 'ok', data: { openids: next, already: false } };
    }

    // ---- 行中轻量位置汇报（「我到了这里」；按本人位置隐私三态处理，G-15/T15） ----
    if (action === 'updateMyLocation') {
      const { tripId, lat, lng } = payload;
      if (!tripId || typeof lat !== 'number' || typeof lng !== 'number') {
        throw new Error('参数不完整');
      }
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (!(trip.memberOpenids || []).includes(OPENID)) throw new Error('仅成员可汇报位置');
      // 位置隐私（G-15/T15）：exact 缺省 = 现状；approx 服务端模糊到 2 位小数；hidden 未到期拒写
      const privacy = trip.memberPrivacy && trip.memberPrivacy[OPENID];
      let mode = (privacy && privacy.mode) || 'exact';
      if (mode === 'hidden') {
        const untilMs = privacy.hiddenUntil
          ? new Date(privacy.hiddenUntil).getTime()
          : 0;
        if (untilMs > Date.now()) {
          // 隐身中：不写入坐标，静默跳过（返回 hidden: true，不是错误）
          return {
            code: 0,
            message: 'ok',
            data: { tripId, openid: OPENID, hidden: true, privacyMode: 'hidden' }
          };
        }
        // 已过期（或缺 hiddenUntil）：恢复精确，并清掉过期的隐身字段
        mode = 'exact';
        try {
          await tripsCol.doc(tripId).update({
            data: { [`memberPrivacy.${OPENID}`]: { mode: 'exact' } }
          });
        } catch (e) {
          console.error('[trips.updateMyLocation] 过期隐身标记清理失败', e && e.message);
        }
      }
      const writeLat = mode === 'approx' ? Math.round(lat * 100) / 100 : lat;
      const writeLng = mode === 'approx' ? Math.round(lng * 100) / 100 : lng;
      await tripsCol.doc(tripId).update({
        data: {
          [`memberLocations.${OPENID}`]: { lat: writeLat, lng: writeLng, updatedAt: now() },
          updatedAt: now()
        }
      });
      return {
        code: 0,
        message: 'ok',
        data: { tripId, openid: OPENID, lat: writeLat, lng: writeLng, updatedAt: now(), privacyMode: mode }
      };
    }

    // ---- 位置隐私三态设置（成员本人可改；hidden 的 hiddenUntil 服务端生成，G-15/T15） ----
    if (action === 'updateLocationPrivacy') {
      const { tripId, mode } = payload;
      if (!tripId) throw new Error('参数不完整');
      if (mode !== 'exact' && mode !== 'approx' && mode !== 'hidden') {
        throw new Error('隐私模式不合法');
      }
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (!(trip.memberOpenids || []).includes(OPENID)) throw new Error('仅成员可设置位置隐私');
      const privacyData = { mode };
      if (mode === 'hidden') {
        // hiddenUntil 一律服务端生成 now + 24h，忽略客户端传值
        privacyData.hiddenUntil = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      }
      // 整对象覆盖（T21.4 遗留清理）：update 对对象字段是合并语义，直接写 { mode } 会让旧 hiddenUntil 残留；
      // 先移除该成员的整个隐私子对象，再写入完整对象，确保切回 exact/approx 时 hiddenUntil 真正消失
      await tripsCol.doc(tripId).update({
        data: { [`memberPrivacy.${OPENID}`]: _.remove() }
      });
      await tripsCol.doc(tripId).update({
        data: {
          [`memberPrivacy.${OPENID}`]: privacyData,
          updatedAt: now()
        }
      });
      return {
        code: 0,
        message: 'ok',
        data: { tripId, openid: OPENID, ...privacyData }
      };
    }

    // ---- 攻略写入行程（补偿式整组替换：先写新批次，全部成功后再删旧 AI 项） ----
    if (action === 'writeItineraries') {
      const { tripId, guide } = payload;
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (trip.status === 'ongoing' || trip.status === 'finished') {
        throw new Error('行程已开始，仅可查看');
      }
      const batchId = `b_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
      // 各时段下一个可用 seq：接在该时段现有项（含投票写入项）之后；同一时段只查一次库
      const slotSeq = new Map();
      const allocSeq = async (dayIndex, timeSlot) => {
        const key = `${dayIndex}_${timeSlot}`;
        if (!slotSeq.has(key)) {
          slotSeq.set(key, await nextSeqOf(tripId, dayIndex, timeSlot));
        }
        const seq = slotSeq.get(key);
        slotSeq.set(key, seq + 1);
        return seq;
      };
      let written = 0;
      try {
        for (const day of guide.days || []) {
          for (const slot of day.slots || []) {
            for (const it of slot.items || []) {
              const seq = await allocSeq(day.dayIndex, slot.timeSlot);
              // 测试桩：供「构造第 N 条 add 失败」验收用（WRITE_ITINERARIES_FAIL_AT 为 1 起的写入序号）
              if (process.env.WRITE_ITINERARIES_FAIL_AT && Number(process.env.WRITE_ITINERARIES_FAIL_AT) === written + 1) {
                throw new Error('stub: write failure');
              }
              await itinerariesCol.add({
                data: {
                  tripId,
                  dayIndex: day.dayIndex,
                  timeSlot: slot.timeSlot,
                  seq,
                  poiName: String(it.poiName || '').slice(0, 30),
                  poiType: it.type || 'sight',
                  poiId: it.poiId ? String(it.poiId) : '',
                  category: it.category ? String(it.category).slice(0, 40) : '',
                  adcode: it.adcode ? String(it.adcode) : '',
                  grounded: it.grounded === false ? false : true,
                  lat: it.lat,
                  lng: it.lng,
                  estMinutes: Number(it.estMinutes) || 60,
                  costEstimate: it.costEstimate || '',
                  note: it.note || '',
                  checkedInOpenids: [],
                  fromVoteId: '',
                  batchId,
                  createdAt: now()
                }
              });
              written++;
            }
          }
        }
        // 新批次全部落库后才删除旧 AI 项（含没有 batchId 字段的历史数据）；投票写入项保留
        await itinerariesCol
          .where({ tripId, fromVoteId: '', batchId: _.neq(batchId) })
          .remove();
      } catch (e) {
        // 任一步失败：回滚本批次已写入的记录后原样抛出（调用方得到 code: 1）
        try {
          await itinerariesCol.where({ tripId, batchId }).remove();
        } catch (rollbackErr) {
          console.error('[trips.writeItineraries] rollback failed', batchId, rollbackErr);
        }
        throw e;
      }
      await tripsCol.doc(tripId).update({ data: { updatedAt: now() } });
      return { code: 0, message: 'ok', data: { written } };
    }

    // ---- 投票结果写入行程（poiId/category 由前端经 verifyGuideCoords 校准后传入，进攻略候选池） ----
    if (action === 'writeVoteResult') {
      const { tripId, voteId } = payload;
      const voteRes = await votesCol.doc(voteId).get();
      const vote = voteRes.data;
      if (!vote || vote.tripId !== tripId) throw new Error('数据不存在');
      if (!vote.resultOptionId) throw new Error('投票尚未产生结果');
      const winner = (vote.options || []).find((o) => o.id === vote.resultOptionId);
      if (!winner) throw new Error('结果选项缺失');
      const exists = await itinerariesCol.where({ tripId, fromVoteId: voteId }).count();
      if (exists.total > 0) return { code: 0, message: 'ok', data: { written: 0 } };
      // 行程项落点：dayIndex/timeSlot 可由前端覆盖，缺省第 1 天上午；seq 仍按该时段续起
      const dayIndex =
        Number.isInteger(payload.dayIndex) && payload.dayIndex >= 1 ? payload.dayIndex : 1;
      const timeSlot =
        typeof payload.timeSlot === 'string' && payload.timeSlot ? payload.timeSlot : 'morning';
      const seq = await nextSeqOf(tripId, dayIndex, timeSlot);
      await itinerariesCol.add({
        data: {
          tripId,
          dayIndex,
          timeSlot,
          seq,
          poiName: winner.poiName || winner.label,
          poiType: 'sight',
          poiId: typeof payload.poiId === 'string' ? payload.poiId.slice(0, 64) : '',
          category: payload.category ? String(payload.category).slice(0, 40) : '',
          lat: winner.lat,
          lng: winner.lng,
          estMinutes: 120,
          note: '来自投票结果',
          checkedInOpenids: [],
          fromVoteId: voteId,
          createdAt: now()
        }
      });
      await tripsCol.doc(tripId).update({ data: { updatedAt: now() } });
      return { code: 0, message: 'ok', data: { written: 1 } };
    }

    // ---- 行中「附近惊喜」：周边推荐点加入当天行程（R5 §6.6；仅 ongoing/planning，成员可写） ----
    // 重排省略：直接追加到该时段末尾（seq 用 nextSeqOf 续起），不改动已有项顺序
    if (action === 'addItineraryItem') {
      const { tripId, dayIndex, timeSlot, poiName, poiType, lat, lng, poiId, address } = payload;
      if (!tripId || !Number.isInteger(dayIndex) || dayIndex < 1) {
        throw new Error('参数不完整');
      }
      if (timeSlot !== 'morning' && timeSlot !== 'afternoon' && timeSlot !== 'evening') {
        throw new Error('时段不合法');
      }
      const safeName = String(poiName || '').trim().slice(0, 30);
      if (!safeName) throw new Error('参数不完整');
      const trip = await requireActiveMemberTrip(tripId, OPENID);
      if (trip.status !== 'ongoing' && trip.status !== 'planning') {
        throw new Error('仅行中或行前可加入附近推荐');
      }
      const seq = await nextSeqOf(tripId, dayIndex, timeSlot);
      const item = {
        tripId,
        dayIndex,
        timeSlot,
        seq,
        poiName: safeName,
        poiType: ['sight', 'food', 'transport', 'hotel'].includes(poiType) ? poiType : 'sight',
        poiId: typeof poiId === 'string' ? poiId.slice(0, 64) : '',
        grounded: true,
        estMinutes: 60,
        note: '来自附近推荐',
        checkedInOpenids: [],
        fromVoteId: '',
        createdAt: now()
      };
      if (typeof lat === 'number' && typeof lng === 'number') {
        item.lat = lat;
        item.lng = lng;
      }
      if (address) item.address = String(address).trim().slice(0, 60);
      const added = await itinerariesCol.add({ data: item });
      await tripsCol.doc(tripId).update({ data: { updatedAt: now() } });
      return { code: 0, message: 'ok', data: { ...item, _id: added._id } };
    }

    // ---- 设置出行日期（日期投票结果落地；仅创建人，planning/voting 可改） ----
    if (action === 'setDates') {
      const { tripId, dateStart, dateEnd } = payload;
      if (!tripId || !isValidDateStr(dateStart) || !isValidDateStr(dateEnd)) {
        throw new Error('参数不完整或日期格式错误');
      }
      if (dateStart > dateEnd) throw new Error('开始日期不能晚于结束日期');
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (trip.creatorOpenid !== OPENID) throw new Error('仅创建人可设置日期');
      if (trip.status !== 'planning' && trip.status !== 'voting') {
        throw new Error('行程已开始或已结束，日期不可修改');
      }
      await tripsCol.doc(tripId).update({
        data: { startDate: dateStart, endDate: dateEnd, updatedAt: now() }
      });
      // 已写入的行程项不做自动重排，返回最新行程详情供前端刷新
      return { code: 0, message: 'ok', data: await getTripDetail(tripId, OPENID) };
    }

    // ---- 获取我的打包清单（tripId + openid 惟一） ----
    if (action === 'getMyChecklist') {
      const res = await checklistsCol
        .where({ tripId: payload.tripId, ownerOpenid: OPENID })
        .limit(1)
        .get();
      return { code: 0, message: 'ok', data: res.data[0] || null };
    }

    // ---- 保存打包清单（整单覆盖写入） ----
    if (action === 'saveChecklist') {
      const { tripId, scene, items, generatedBy } = payload;
      const tripRes = await tripsCol.doc(tripId).get();
      if (!tripRes.data) throw new Error('出行不存在');
      const data = {
        tripId,
        ownerOpenid: OPENID,
        scene: String(scene || '城市'),
        items: Array.isArray(items) ? items.slice(0, 200) : [],
        generatedBy: generatedBy === 'llm' ? 'llm' : 'template',
        updatedAt: now()
      };
      const exist = await checklistsCol
        .where({ tripId, ownerOpenid: OPENID })
        .limit(1)
        .get();
      // ---- 内容安全：仅送审新增条目名（与已存清单差集，勾选等操作不重复消耗配额；scene 2 评论） ----
      const prevNames = new Set(
        ((exist.data[0] && exist.data[0].items) || []).map((it) =>
          String((it && it.name) || '')
        )
      );
      const newNames = [];
      for (const it of data.items) {
        const name = String((it && it.name) || '').slice(0, 60);
        if (name && !prevNames.has(name)) newNames.push(name);
      }
      if (newNames.length > 0) {
        const verdict = await checkTextOrReject(
          OPENID,
          newNames.join('\n').slice(0, 2000),
          2
        );
        if (verdict) return { code: 1, message: verdict, data: null };
      }
      if (exist.data.length > 0) {
        await checklistsCol.doc(exist.data[0]._id).update({ data });
        return { code: 0, message: 'ok', data: { ...exist.data[0], ...data, _id: exist.data[0]._id } };
      }
      const added = await checklistsCol.add({ data });
      return { code: 0, message: 'ok', data: { ...data, _id: added._id } };
    }

    // ---- 我的提醒列表（已到触发时间的，fireAt 倒序） ----
    if (action === 'listReminders') {
      const nowMs = Date.now();
      const where = { targetOpenids: OPENID };
      if (payload.tripId) where.tripId = payload.tripId;
      const res = await remindersCol
        .where(where)
        .orderBy('fireAt', 'desc')
        .limit(50)
        .get();
      const fired = res.data.filter(
        (r) => new Date(r.fireAt).getTime() <= nowMs
      );
      return { code: 0, message: 'ok', data: fired };
    }

    // ---- 标记提醒已读（按 tripId 全部，或指定 id 列表） ----
    if (action === 'markRemindersRead') {
      const where = { targetOpenids: OPENID, readBy: _.neq(OPENID) };
      if (payload.tripId) {
        where.tripId = payload.tripId;
      } else if (Array.isArray(payload.ids) && payload.ids.length > 0) {
        where._id = _.in(payload.ids);
      }
      await remindersCol.where(where).update({ data: { readBy: _.push(OPENID) } });
      return { code: 0, message: 'ok', data: { done: true } };
    }

    // ---- 顺路排序：按提交顺序重写某日行程项 seq ----
    if (action === 'reorderItinerary') {
      const { tripId, dayIndex, orderedIds } = payload;
      if (!tripId || typeof dayIndex !== 'number' || !Array.isArray(orderedIds) || orderedIds.length === 0) {
        throw new Error('参数不完整');
      }
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (trip.status === 'ongoing' || trip.status === 'finished') {
        throw new Error('行程已开始，仅可查看');
      }
      if (!(trip.memberOpenids || []).includes(OPENID)) throw new Error('仅成员可调整行程');
      const res = await itinerariesCol.where({ tripId, dayIndex }).get();
      const idSet = new Set(res.data.map((d) => d._id));
      // 校验 orderedIds 均属于该日且无重复
      if (new Set(orderedIds).size !== orderedIds.length) throw new Error('orderedIds 存在重复');
      const orderedSet = new Set(orderedIds);
      const notInDay = orderedIds.filter((id) => !idSet.has(id));
      if (notInDay.length > 0) throw new Error('存在不属于该日的行程项');
      let written = 0;
      for (let seq = 0; seq < orderedIds.length; seq++) {
        const doc = res.data.find((d) => d._id === orderedIds[seq]);
        if (doc && doc.seq !== seq) {
          await itinerariesCol.doc(orderedIds[seq]).update({ data: { seq } });
          written++;
        }
      }
      // 未在 orderedIds 中的该日项（若有）排到末尾
      const leftovers = res.data
        .filter((d) => !orderedSet.has(d._id))
        .sort((a, b) => (a.seq || 0) - (b.seq || 0));
      for (const doc of leftovers) {
        const seq = orderedIds.length + leftovers.indexOf(doc);
        if (doc.seq !== seq) {
          await itinerariesCol.doc(doc._id).update({ data: { seq } });
          written++;
        }
      }
      await tripsCol.doc(tripId).update({ data: { updatedAt: now() } });
      return { code: 0, message: 'ok', data: { written } };
    }

    // ---- Plan B 建议查询（成员可见，返回最新一条） ----
    if (action === 'getPlanB') {
      const { tripId } = payload;
      if (!tripId) throw new Error('参数不完整');
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (!(trip.memberOpenids || []).includes(OPENID)) throw new Error('仅成员可查看');
      const res = await planbCol
        .where({ tripId })
        .orderBy('createdAt', 'desc')
        .limit(1)
        .get();
      return { code: 0, message: 'ok', data: res.data[0] || null };
    }

    // ---- 保存出发前体检报告（R5 §6.4；报告由端侧规则引擎产出，这里只做校验落库，无 LLM 调用） ----
    if (action === 'saveCheckReport') {
      const { tripId, report } = payload;
      if (!tripId || !report) throw new Error('参数不完整');
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      // 软删出行不可写入（T13 口径一致）
      if (trip.deletedAt) throw new Error('出行不存在');
      if (!(trip.memberOpenids || []).includes(OPENID)) throw new Error('仅成员可保存体检报告');
      const score = Number(report.score);
      if (!Number.isInteger(score) || score < 0 || score > 100) {
        throw new Error('体检分数需为 0-100 整数');
      }
      const DIMENSIONS = ['strength', 'commute', 'time', 'budget', 'booking', 'weather'];
      const SEVERITIES = ['warn', 'fail', 'remind'];
      const issues = [];
      if (Array.isArray(report.issues)) {
        for (const raw of report.issues.slice(0, 30)) {
          if (!raw || !DIMENSIONS.includes(raw.dimension) || !SEVERITIES.includes(raw.severity)) {
            continue;
          }
          const message = String(raw.message || '').trim().slice(0, 120);
          if (!message) continue;
          const item = { dimension: raw.dimension, severity: raw.severity, message };
          if (Number.isInteger(raw.dayIndex) && raw.dayIndex >= 1) item.dayIndex = raw.dayIndex;
          if (raw.poiName) item.poiName = String(raw.poiName).slice(0, 30);
          issues.push(item);
        }
      }
      const saved = {
        score,
        issues,
        checkedAt: typeof report.checkedAt === 'string' && report.checkedAt ? report.checkedAt : now()
      };
      await tripsCol.doc(tripId).update({
        data: { checkReport: saved, updatedAt: now() }
      });
      return { code: 0, message: 'ok', data: saved };
    }

    // ---- Plan B 发起投票（每条建议一个投票，pickedIndexes ≤3 防刷屏） ----
    if (action === 'createPlanBVote') {
      const { tripId, planBId, pickedIndexes } = payload;
      if (!tripId || !planBId || !Array.isArray(pickedIndexes) || pickedIndexes.length === 0) {
        throw new Error('参数不完整');
      }
      if (pickedIndexes.length > 3) throw new Error('一次最多发起 3 个投票');
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      if (trip.status === 'ongoing' || trip.status === 'finished') {
        throw new Error('行程已开始，无法调整');
      }
      if (!(trip.memberOpenids || []).includes(OPENID)) throw new Error('仅成员可发起投票');
      const pbRes = await planbCol.doc(planBId).get();
      const plan = pbRes.data;
      if (!plan || plan.tripId !== tripId) throw new Error('Plan B 建议不存在');
      // 幂等：该 planb 已发起过投票
      const voted = await votesCol.where({ tripId, planBId }).limit(1).get();
      if (voted.data.length > 0) {
        return { code: 0, message: 'ok', data: { already: true, created: 0 } };
      }
      const deadline = new Date(
        `${trip.startDate}T22:00:00+08:00`
      ).toISOString();
      const members = trip.memberOpenids || [];
      let created = 0;
      for (const idx of pickedIndexes) {
        const s = plan.suggestions[idx];
        if (!s) continue;
        await votesCol.add({
          data: {
            tripId,
            planBId,
            title: `🌧️ 雨天改去哪：${s.originalPoi}`,
            options: [
              {
                id: 'keep',
                label: `按原计划去 ${s.originalPoi}`,
                poiName: s.originalPoi,
                voteCount: 0
              },
              {
                id: 'planb',
                label: `改去 ${s.suggestPoi}（${s.reason}）`,
                poiName: s.suggestPoi,
                lat: s.lat,
                lng: s.lng,
                voteCount: 0
              }
            ],
            maxVotesPerUser: 1,
            deadline,
            status: 'open',
            createdBy: OPENID,
            creatorNickname: (
              (await usersCol.where({ _openid: OPENID }).limit(1).get()).data[0] || {}
            ).nickname || '',
            myOptionIds: [],
            createdAt: now()
          }
        });
        created++;
      }
      if (created > 0) {
        await remindersCol.add({
          data: {
            tripId,
            type: 'vote_deadline',
            title: `🗳️「${trip.title}」有 ${created} 个雨天 Plan B 投票等你参与`,
            fireAt: deadline,
            targetOpenids: members,
            readBy: [],
            pushStatus: 'pending',
            pushRetry: 0,
            createdAt: now(),
            pushData: {
              main: trip.title,
              dest: (trip.destination && trip.destination.city) || '',
              note: '有雨天 Plan B 投票等你参与'
            }
          }
        });
      }
      await tripsCol.doc(tripId).update({ data: { updatedAt: now() } });
      return { code: 0, message: 'ok', data: { already: false, created } };
    }

    // ================= R5-M3 T21 预约与票据卡片（G-20） =================

    // ---- 录入预约/票据（成员可写；标题+备注先审后写；照片存 fileID 原样不做 imgSecCheck——后续需要再补复审） ----
    if (action === 'addBooking') {
      const { tripId, kind, note, visibility } = payload;
      if (!tripId || !kind || !payload.title || !payload.startAt) throw new Error('参数不完整');
      if (kind !== 'hotel' && kind !== 'transport' && kind !== 'ticket') {
        throw new Error('票据类型不合法');
      }
      await requireActiveMemberTrip(tripId, OPENID);
      const safeTitle = String(payload.title).trim().slice(0, 60);
      if (!safeTitle) throw new Error('标题不能为空');
      const startAt = toBookingDateTimeStr(payload.startAt);
      if (!startAt) throw new Error('开始时间格式不正确（需 YYYY-MM-DD HH:mm）');
      const endAt = payload.endAt ? toBookingDateTimeStr(payload.endAt) : '';
      if (payload.endAt && !endAt) throw new Error('结束时间格式不正确（需 YYYY-MM-DD HH:mm）');
      // ---- 内容安全：标题+备注合并一次送审（scene 2 评论），拒绝则不写库 ----
      const reviewText = [safeTitle, note ? String(note).trim().slice(0, 200) : '']
        .filter(Boolean)
        .join('\n');
      const verdict = await checkTextOrReject(OPENID, reviewText, 2);
      if (verdict) return { code: 1, message: verdict, data: null };
      const booking = {
        tripId,
        _openid: OPENID,
        kind,
        title: safeTitle,
        startAt,
        photos: Array.isArray(payload.photos)
          ? payload.photos.filter((p) => typeof p === 'string' && p).slice(0, 9)
          : [],
        visibility: visibility === 'self' ? 'self' : 'all',
        source: payload.source === 'ocr' ? 'ocr' : 'manual',
        createdAt: now()
      };
      if (endAt) booking.endAt = endAt;
      if (payload.confirmCode) booking.confirmCode = String(payload.confirmCode).trim().slice(0, 40);
      if (payload.address) booking.address = String(payload.address).trim().slice(0, 100);
      if (payload.poiName) booking.poiName = String(payload.poiName).trim().slice(0, 30);
      if (typeof payload.lat === 'number') booking.lat = payload.lat;
      if (typeof payload.lng === 'number') booking.lng = payload.lng;
      if (note) booking.note = String(note).trim().slice(0, 200);
      const added = await bookingsCol.add({ data: booking });
      return { code: 0, message: 'ok', data: { ...booking, _id: added._id } };
    }

    // ---- 预约/票据列表（开始时间升序；「仅自己」的条目只对录入者本人可见） ----
    if (action === 'listBookings') {
      await requireActiveMemberTrip(payload.tripId, OPENID);
      const res = await bookingsCol
        .where({ tripId: payload.tripId })
        .orderBy('startAt', 'asc')
        .limit(100)
        .get();
      const list = res.data.filter(
        (b) => b.visibility !== 'self' || b._openid === OPENID
      );
      return { code: 0, message: 'ok', data: list };
    }

    // ---- 删除预约/票据（录入者本人或出行创建人；硬删除） ----
    if (action === 'deleteBooking') {
      if (!payload.bookingId) throw new Error('参数不完整');
      const res = await bookingsCol.doc(payload.bookingId).get();
      const booking = res.data;
      if (!booking) throw new Error('预约记录不存在');
      let isCreator = false;
      try {
        const tripRes = await tripsCol.doc(booking.tripId).get();
        isCreator = !!(tripRes.data && tripRes.data.creatorOpenid === OPENID);
      } catch (e) {
        // 出行可能已被物理清理：只保留录入者本人的删除权
      }
      if (booking._openid !== OPENID && !isCreator) {
        throw new Error('仅录入者或出行创建人可删除');
      }
      await bookingsCol.doc(booking._id).remove();
      return { code: 0, message: 'ok', data: { bookingId: booking._id, deleted: true } };
    }

    // ================= R5-M3 T22 任务分工与点位评论（G-22） =================

    // ---- 分工任务列表（创建时间升序） ----
    if (action === 'listTasks') {
      await requireActiveMemberTrip(payload.tripId, OPENID);
      const res = await tasksCol
        .where({ tripId: payload.tripId })
        .orderBy('createdAt', 'asc')
        .limit(100)
        .get();
      return { code: 0, message: 'ok', data: res.data };
    }

    // ---- 新建分工任务（标题先审后写；直接带指派对象时与 assignTask 同口径写提醒） ----
    if (action === 'addTask') {
      const { tripId, assigneeOpenid, dueAt } = payload;
      if (!tripId || !payload.title) throw new Error('参数不完整');
      await requireActiveMemberTrip(tripId, OPENID);
      const safeTitle = String(payload.title).trim().slice(0, 40);
      if (!safeTitle) throw new Error('任务标题不能为空');
      const verdict = await checkTextOrReject(OPENID, safeTitle, 2);
      if (verdict) return { code: 1, message: verdict, data: null };
      const task = { tripId, title: safeTitle, done: false, createdBy: OPENID, createdAt: now() };
      if (typeof assigneeOpenid === 'string' && assigneeOpenid) {
        task.assigneeOpenid = assigneeOpenid;
      }
      if (dueAt) task.dueAt = String(dueAt).trim().slice(0, 30);
      const added = await tasksCol.add({ data: task });
      if (task.assigneeOpenid && task.assigneeOpenid !== OPENID) {
        await addTaskAssignedReminder(tripId, task.assigneeOpenid, safeTitle);
      }
      return { code: 0, message: 'ok', data: { ...task, _id: added._id } };
    }

    // ---- 指派/改派任务（新指派给他人时立即写站内提醒；对象未变化不重复提醒） ----
    if (action === 'assignTask') {
      const { taskId, assigneeOpenid } = payload;
      if (!taskId) throw new Error('参数不完整');
      const res = await tasksCol.doc(taskId).get();
      const task = res.data;
      if (!task) throw new Error('任务不存在');
      const trip = await requireActiveMemberTrip(task.tripId, OPENID);
      const next = typeof assigneeOpenid === 'string' && assigneeOpenid ? assigneeOpenid : '';
      if (next && !(trip.memberOpenids || []).includes(next)) {
        throw new Error('被指派人不在出行成员中');
      }
      if (next) {
        await tasksCol.doc(taskId).update({ data: { assigneeOpenid: next } });
      } else {
        await tasksCol.doc(taskId).update({ data: { assigneeOpenid: _.remove() } });
      }
      if (next && next !== OPENID && task.assigneeOpenid !== next) {
        await addTaskAssignedReminder(task.tripId, next, task.title);
      }
      return { code: 0, message: 'ok', data: { taskId: task._id, assigneeOpenid: next } };
    }

    // ---- 勾选/取消任务（任务负责人或任务创建人） ----
    if (action === 'toggleTask') {
      const { taskId, done } = payload;
      if (!taskId || typeof done !== 'boolean') throw new Error('参数不完整');
      const res = await tasksCol.doc(taskId).get();
      const task = res.data;
      if (!task) throw new Error('任务不存在');
      await requireActiveMemberTrip(task.tripId, OPENID);
      if (task.assigneeOpenid !== OPENID && task.createdBy !== OPENID) {
        throw new Error('仅任务负责人或创建人可更新');
      }
      const doneAt = done ? now() : null;
      await tasksCol.doc(taskId).update({ data: { done, doneAt } });
      return { code: 0, message: 'ok', data: { ...task, done, doneAt } };
    }

    // ---- 点位评论（成员可写；先审后写；作者昵称/头像与成员档案同源） ----
    if (action === 'addComment') {
      const { tripId, itineraryId, text } = payload;
      if (!tripId || !itineraryId || !text) throw new Error('参数不完整');
      await requireActiveMemberTrip(tripId, OPENID);
      const safeText = String(text).trim().slice(0, 200);
      if (!safeText) throw new Error('评论内容不能为空');
      const verdict = await checkTextOrReject(OPENID, safeText, 2);
      if (verdict) return { code: 1, message: verdict, data: null };
      const me = await usersCol.where({ _openid: OPENID }).limit(1).get();
      const comment = {
        tripId,
        itineraryId,
        _openid: OPENID,
        text: safeText,
        createdAt: now(),
        nickname: (me.data[0] && me.data[0].nickname) || OPENID.slice(0, 6),
        avatarUrl: (me.data[0] && me.data[0].avatarUrl) || ''
      };
      const added = await itemCommentsCol.add({ data: comment });
      return { code: 0, message: 'ok', data: { ...comment, _id: added._id } };
    }

    // ---- 点位评论列表（时间升序最近 50 条；hidden === true 不返回） ----
    if (action === 'listComments') {
      const { itineraryId } = payload;
      if (!itineraryId) throw new Error('参数不完整');
      const itinRes = await itinerariesCol.doc(itineraryId).get();
      const itin = itinRes.data;
      if (!itin || !itin.tripId) throw new Error('行程项不存在');
      await requireActiveMemberTrip(itin.tripId, OPENID);
      const res = await itemCommentsCol
        .where({ itineraryId })
        .orderBy('createdAt', 'asc')
        .limit(50)
        .get();
      const list = res.data.filter((c) => c.hidden !== true);
      return { code: 0, message: 'ok', data: list };
    }

    // ---- 删除评论（仅作者；硬删除） ----
    if (action === 'deleteComment') {
      if (!payload.commentId) throw new Error('参数不完整');
      const res = await itemCommentsCol.doc(payload.commentId).get();
      const comment = res.data;
      if (!comment) throw new Error('评论不存在');
      if (comment._openid !== OPENID) throw new Error('仅评论作者可删除');
      await itemCommentsCol.doc(comment._id).remove();
      return { code: 0, message: 'ok', data: { commentId: comment._id, deleted: true } };
    }

    return { code: 1, message: `未知 action: ${action}`, data: null };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
