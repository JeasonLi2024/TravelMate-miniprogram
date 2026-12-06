const cloud = require('wx-server-sdk');
const { checkTextOrReject } = require('./secCheck');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const votesCol = db.collection('votes');
const voteRecordsCol = db.collection('vote_records');
const tripsCol = db.collection('trips');
const usersCol = db.collection('users');

const now = () => new Date().toISOString();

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

/** 四向意向归一化：2/1/-1/-2 之外一律按 1（想去，兼容存量明细） */
function normalizeIntent(v) {
  const n = Number(v);
  return n === 2 || n === 1 || n === -1 || n === -2 ? n : 1;
}

/**
 * 落锁判定：只返回要写入库的补丁（status / closedAt / resultOptionId，平票时附 tieBreaker），
 * 不回写整篇文档（整篇回写会把 _id 等一并带入，且永远不会把 status 置为 closed）
 * 日期投票（kind='date'）：额外按 intentScore 取最高日期段写 resultDateStart/resultDateEnd；
 * 意向分并列时同样交创建人决断（两字段置空）。票数平票且意向分可分高下时写 tieBreakNote 供参考。
 */
function closeLogic(vote) {
  const patch = { status: 'closed', closedAt: now(), resultOptionId: '' };
  const options = vote.options || [];
  const sorted = [...options].sort((a, b) => (b.voteCount || 0) - (a.voteCount || 0));
  const top = sorted[0];
  if (!top) return patch;
  const isTie = sorted.length > 1 && (sorted[1].voteCount || 0) === (top.voteCount || 0);
  if (isTie) {
    patch.tieBreaker = 'creator';
    // 平票参考：同票数组的选项意向分有差异时，留一句备注（落锁判定仍按票数）
    const tied = sorted.filter((o) => (o.voteCount || 0) === (top.voteCount || 0));
    const scoreSet = new Set(tied.map((o) => Number(o.intentScore) || 0));
    if (scoreSet.size > 1) {
      patch.tieBreakNote = '票数相同，已按意向分排序供发起人参考';
    }
  } else if ((top.voteCount || 0) === 0) {
    patch.resultOptionId = options[0].id;
  } else {
    patch.resultOptionId = top.id;
  }
  if (vote.kind === 'date') {
    const byScore = [...options].sort(
      (a, b) => (Number(b.intentScore) || 0) - (Number(a.intentScore) || 0)
    );
    const topScored = byScore[0];
    const scoreTie =
      byScore.length > 1 &&
      (Number(byScore[1].intentScore) || 0) === (Number(topScored.intentScore) || 0);
    if (topScored && !scoreTie) {
      patch.resultDateStart = topScored.dateStart || '';
      patch.resultDateEnd = topScored.dateEnd || '';
    } else {
      patch.resultDateStart = '';
      patch.resultDateEnd = '';
      patch.tieBreaker = 'creator';
    }
  }
  return patch;
}

/** intentScore 重算：按该投票当前全部明细求 Σ intent（票量小，全量查询最简单可靠） */
async function recomputeIntentScores(vote) {
  const res = await voteRecordsCol.where({ voteId: vote._id }).get();
  const scoreByOption = {};
  for (const r of res.data) {
    const intent = normalizeIntent(r.intent);
    scoreByOption[r.optionId] = (scoreByOption[r.optionId] || 0) + intent;
  }
  for (const opt of vote.options || []) {
    opt.intentScore = scoreByOption[opt.id] || 0;
  }
}

async function closeExpiredOf(voteId) {
  const res = await votesCol.doc(voteId).get();
  const vote = res.data;
  if (vote && vote.status === 'open' && new Date(vote.deadline).getTime() < Date.now()) {
    const patch = closeLogic(vote);
    await votesCol.doc(voteId).update({ data: patch });
    Object.assign(vote, patch);
  }
  return vote;
}

/** 日期可用性网格：行=成员，intents 键为 optionId（仅 kind='date' 时附加） */
async function buildMemberIntents(vote, records) {
  let openids = [];
  try {
    const tripRes = await tripsCol.doc(vote.tripId).get();
    openids = (tripRes.data && tripRes.data.memberOpenids) || [];
  } catch (e) {
    console.error('[votes.buildMemberIntents] trip read failed', vote.tripId, e);
    return [];
  }
  if (openids.length === 0) return [];
  const usersRes = await usersCol.where({ _openid: _.in(openids) }).get();
  return openids.map((o) => {
    const u = usersRes.data.find((x) => x._openid === o);
    const intents = {};
    for (const r of records) {
      if (r._openid === o) intents[r.optionId] = normalizeIntent(r.intent);
    }
    return { openid: o, nickname: (u && u.nickname) || o.slice(0, 6), intents };
  });
}

async function withMyRecords(vote, openid) {
  const res = await voteRecordsCol.where({ voteId: vote._id }).get();
  const mine = res.data.filter((r) => r._openid === openid);
  vote.myOptionIds = mine.map((r) => r.optionId);
  const myIntents = {};
  for (const r of mine) myIntents[r.optionId] = normalizeIntent(r.intent);
  vote.myIntents = myIntents;
  if (vote.kind === 'date') {
    vote.memberIntents = await buildMemberIntents(vote, res.data);
  }
  return vote;
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action, payload = {} } = event;
  try {
    // ---- 创建投票（kind: option 地点选项 / date 日期段，缺省 option 兼容存量） ----
    if (action === 'createVote') {
      const { tripId, title, options, maxVotesPerUser, deadline } = payload;
      if (!tripId || !title || !Array.isArray(options) || options.length < 2) {
        throw new Error('参数不完整');
      }
      const kind = payload.kind === 'date' ? 'date' : 'option';
      const picked = options.slice(0, 6);
      // 日期投票：校验每段日期格式与顺序，非法直接拒绝
      if (kind === 'date') {
        for (const o of picked) {
          if (!isValidDateStr(o.dateStart) || !isValidDateStr(o.dateEnd)) {
            throw new Error('日期格式应为 YYYY-MM-DD');
          }
          if (o.dateStart > o.dateEnd) throw new Error('开始日期不能晚于结束日期');
        }
      }
      // ---- 内容安全：标题与选项文案合并为一次送审（scene 2 评论），送审在任何写入之前 ----
      const safeTitle = String(title).slice(0, 20);
      const optionLabels = picked.map((o) => String(o.label || '').slice(0, 20));
      const merged = [safeTitle].concat(optionLabels).filter(Boolean).join('\n');
      if (merged) {
        const verdict = await checkTextOrReject(OPENID, merged, 2);
        if (verdict) return { code: 1, message: verdict, data: null };
      }
      const me = await usersCol.where({ _openid: OPENID }).limit(1).get();
      const vote = {
        tripId,
        kind,
        title: safeTitle,
        options: picked.map((o, i) => {
          const opt = {
            id: `opt_${Date.now()}_${i}`,
            label: optionLabels[i],
            voteCount: 0,
            intentScore: 0
          };
          if (kind === 'date') {
            opt.dateStart = o.dateStart;
            opt.dateEnd = o.dateEnd;
          } else {
            opt.poiName = o.poiName || '';
            opt.lat = o.lat;
            opt.lng = o.lng;
          }
          return opt;
        }),
        maxVotesPerUser: Math.min(3, Math.max(1, Number(maxVotesPerUser) || 1)),
        deadline,
        status: 'open',
        createdBy: OPENID,
        creatorNickname: (me.data[0] && me.data[0].nickname) || '',
        createdAt: now()
      };
      const added = await votesCol.add({ data: vote });
      // 状态流转：planning → voting
      const tripRes = await tripsCol.doc(tripId).get();
      if (tripRes.data && tripRes.data.status === 'planning') {
        await tripsCol.doc(tripId).update({ data: { status: 'voting', updatedAt: now() } });
      }
      return {
        code: 0,
        message: 'ok',
        data: await withMyRecords({ ...vote, _id: added._id }, OPENID)
      };
    }

    // ---- 投票（四向意向；限票内，改票=按提交的完整意向集整体替换） ----
    if (action === 'castVote') {
      const vote = await closeExpiredOf(payload.voteId);
      if (!vote) throw new Error('投票不存在');
      if (vote.status !== 'open') throw new Error('投票已截止');
      // 兼容两种入参：selections（新，四向意向，存在时优先）与 optionIds（旧，意向默认 1）
      let selections;
      if (Array.isArray(payload.selections)) {
        selections = payload.selections
          .map((s) => ({
            optionId: String((s && s.optionId) || ''),
            intent: normalizeIntent(s && s.intent)
          }))
          .filter((s) => s.optionId);
      } else {
        const optionIds = Array.isArray(payload.optionIds) ? payload.optionIds : [];
        selections = optionIds.map((id) => ({ optionId: String(id), intent: 1 }));
      }
      // 同一选项去重（后值覆盖前值；一人一选项一条明细）
      const dedup = new Map();
      for (const s of selections) dedup.set(s.optionId, s);
      selections = [...dedup.values()];
      for (const s of selections) {
        if (!vote.options.some((o) => o.id === s.optionId)) throw new Error('选项不存在');
      }
      // 想去/超级想去占票额；不想/不参与不占票额、也不计 voteCount
      const positive = selections.filter((s) => s.intent === 1 || s.intent === 2);
      if (positive.length > vote.maxVotesPerUser) {
        throw new Error(`每人限投 ${vote.maxVotesPerUser} 票`);
      }
      // 撤旧：旧明细若为想去/超级想去，先回退 voteCount
      const olds = await voteRecordsCol
        .where({ voteId: vote._id, _openid: OPENID })
        .get();
      for (const r of olds.data) {
        const oldIntent = normalizeIntent(r.intent);
        const opt = vote.options.find((o) => o.id === r.optionId);
        if (opt && (oldIntent === 1 || oldIntent === 2)) {
          opt.voteCount = Math.max(0, opt.voteCount - 1);
        }
        await voteRecordsCol.doc(r._id).remove();
      }
      // 投新：明细带 intent；只有想去/超级想去推高 voteCount
      for (const s of selections) {
        await voteRecordsCol.add({
          data: { voteId: vote._id, optionId: s.optionId, _openid: OPENID, intent: s.intent, createdAt: now() }
        });
        const opt = vote.options.find((o) => o.id === s.optionId);
        if (opt && (s.intent === 1 || s.intent === 2)) opt.voteCount += 1;
      }
      // intentScore 重算（按当前全部明细求和）后随选项一并回写
      await recomputeIntentScores(vote);
      await votesCol.doc(vote._id).update({
        data: { options: vote.options, updatedAt: now() }
      });
      return {
        code: 0,
        message: 'ok',
        data: await withMyRecords({ ...vote, status: 'open' }, OPENID)
      };
    }

    // ---- 撤回我的选票 ----
    if (action === 'withdrawVote') {
      const voteRes = await votesCol.doc(payload.voteId).get();
      const vote = voteRes.data;
      if (!vote) throw new Error('投票不存在');
      if (vote.status !== 'open') throw new Error('投票已截止，不可改票');
      const olds = await voteRecordsCol
        .where({ voteId: vote._id, _openid: OPENID })
        .get();
      for (const r of olds.data) {
        const oldIntent = normalizeIntent(r.intent);
        const opt = vote.options.find((o) => o.id === r.optionId);
        if (opt && (oldIntent === 1 || oldIntent === 2)) {
          opt.voteCount = Math.max(0, opt.voteCount - 1);
        }
        await voteRecordsCol.doc(r._id).remove();
      }
      await recomputeIntentScores(vote);
      await votesCol.doc(vote._id).update({ data: { options: vote.options } });
      return {
        code: 0,
        message: 'ok',
        data: await withMyRecords(vote, OPENID)
      };
    }

    // ---- 获取投票（含过期自动落锁） ----
    if (action === 'getVote') {
      const vote = await closeExpiredOf(payload.voteId);
      if (!vote) throw new Error('投票不存在');
      return { code: 0, message: 'ok', data: await withMyRecords(vote, OPENID) };
    }

    // ---- 平票决断（创建人 24h 内；日期投票同时把所选日期段写入结果） ----
    if (action === 'resolveTie') {
      const voteRes = await votesCol.doc(payload.voteId).get();
      const vote = voteRes.data;
      if (!vote) throw new Error('投票不存在');
      if (vote.status !== 'closed') throw new Error('投票未截止');
      if (vote.resultOptionId) throw new Error('已产生结果');
      if (vote.createdBy !== OPENID) throw new Error('仅创建人可决断');
      const chosen = (vote.options || []).find((o) => o.id === payload.optionId);
      if (!chosen) throw new Error('选项不存在');
      const patch = { resultOptionId: payload.optionId, tieBreaker: 'creator' };
      if (vote.kind === 'date') {
        patch.resultDateStart = chosen.dateStart || '';
        patch.resultDateEnd = chosen.dateEnd || '';
      }
      await votesCol.doc(vote._id).update({ data: patch });
      vote.resultOptionId = payload.optionId;
      vote.tieBreaker = 'creator';
      if (vote.kind === 'date') {
        vote.resultDateStart = patch.resultDateStart;
        vote.resultDateEnd = patch.resultDateEnd;
      }
      return { code: 0, message: 'ok', data: await withMyRecords(vote, OPENID) };
    }

    // ---- 过期落锁（定时触发器亦可调用） ----
    if (action === 'closeExpired') {
      const open = await votesCol.where({ status: 'open' }).limit(100).get();
      const closedVotes = [];
      for (const v of open.data) {
        if (new Date(v.deadline).getTime() < Date.now()) {
          const patch = closeLogic(v);
          await votesCol.doc(v._id).update({ data: patch });
          // 参与人数：该投票明细的去重 _openid 数（订阅消息 number3 字段用；落锁量小，逐票查一次）
          const recRes = await voteRecordsCol.where({ voteId: v._id }).get();
          const participantCount = new Set(recRes.data.map((r) => r._openid)).size;
          const tie = patch.tieBreaker === 'creator';
          const winner = (v.options || []).find((o) => o.id === patch.resultOptionId);
          closedVotes.push({
            voteId: v._id,
            tripId: v.tripId,
            title: v.title,
            createdBy: v.createdBy,
            resultOptionId: patch.resultOptionId,
            tie,
            resultLabel: tie ? '平票' : (winner && (winner.label || winner.poiName)) || '',
            resultDateStart: patch.resultDateStart || '',
            resultDateEnd: patch.resultDateEnd || '',
            participantCount
          });
        }
      }
      return { code: 0, message: 'ok', data: { closed: closedVotes.length, closedVotes } };
    }

    return { code: 1, message: `未知 action: ${action}`, data: null };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
