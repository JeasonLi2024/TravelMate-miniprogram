// ============================================
// Mock：votes 云函数
// createVote / castVote / withdrawVote / getVote / resolveTie / closeExpired
// 与云端一致：kind 日期投票、四向意向（selections）、intentScore 重算、不参与不占票额
// ============================================
import dayjs from 'dayjs';
import { VOTES, VOTE_RECORDS, TRIPS, ME, openidOf } from './_db';
import type { Vote, VoteIntent, VoteMemberIntent, VoteOption } from '@/types';

const ME_OPENID = 'mock_me';

/** 明细（mock 种子数据无 intent 字段，读取时按「想去」兼容） */
type MockVoteRecord = {
  _id: string;
  voteId: string;
  optionId: string;
  _openid: string;
  createdAt: string;
  intent?: VoteIntent;
};

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 350): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

const INTENT_VALUES: number[] = [2, 1, -1, -2];

/** 四向意向归一化：2/1/-1/-2 之外一律按 1（想去，兼容存量明细） */
function normalizeIntent(v: unknown): VoteIntent {
  const n = Number(v);
  return INTENT_VALUES.includes(n) ? (n as VoteIntent) : 1;
}

function recordsOf(voteId: string): MockVoteRecord[] {
  return VOTE_RECORDS.filter((r) => r.voteId === voteId);
}

function myRecordsOf(voteId: string): MockVoteRecord[] {
  return recordsOf(voteId).filter((r) => r._openid === ME_OPENID);
}

/** intentScore 重算：按该投票全部明细求 Σ intent */
function recomputeScores(vote: Vote) {
  const score: Record<string, number> = {};
  for (const r of recordsOf(vote._id)) {
    score[r.optionId] = (score[r.optionId] || 0) + normalizeIntent(r.intent);
  }
  for (const o of vote.options) o.intentScore = score[o.id] || 0;
}

/** 日期可用性网格：行=成员，intents 键为 optionId（仅 kind='date' 附加） */
function memberIntentsOf(vote: Vote): VoteMemberIntent[] {
  const trip = TRIPS.find((t) => t._id === vote.tripId);
  const openids = (trip && trip.memberOpenids) || [];
  return openids.map((o) => {
    const intents: Record<string, VoteIntent> = {};
    for (const r of recordsOf(vote._id)) {
      if (r._openid === o) intents[r.optionId] = normalizeIntent(r.intent);
    }
    return { openid: o, nickname: openidOf(o)?.nickname || o.slice(0, 6), intents };
  });
}

function withMine(vote: Vote): Vote {
  const mine = myRecordsOf(vote._id);
  const myIntents: Record<string, VoteIntent> = {};
  for (const r of mine) myIntents[r.optionId] = normalizeIntent(r.intent);
  const out: Vote = { ...vote, myOptionIds: mine.map((r) => r.optionId), myIntents };
  if (vote.kind === 'date') out.memberIntents = memberIntentsOf(vote);
  return out;
}

/** 校验并返回投票 */
function mustGetVote(voteId: string): Vote {
  const vote = VOTES.find((v) => v._id === voteId);
  if (!vote) throw new Error('投票不存在');
  return vote;
}

/** 完整意向集替换：想去/超级想去占票额并计 voteCount；不想/不参与不占；未列出的选项视为撤回 */
function applySelections(
  vote: Vote,
  selections: { optionId: string; intent: VoteIntent }[]
) {
  // 撤旧：旧明细若为想去/超级想去，先回退 voteCount
  for (const r of myRecordsOf(vote._id)) {
    const oldIntent = normalizeIntent(r.intent);
    const opt = vote.options.find((o) => o.id === r.optionId);
    if (opt && (oldIntent === 1 || oldIntent === 2)) {
      opt.voteCount = Math.max(0, opt.voteCount - 1);
    }
    const idx = VOTE_RECORDS.indexOf(r);
    if (idx > -1) VOTE_RECORDS.splice(idx, 1);
  }
  // 投新（一人一选项一条明细）
  for (const s of selections) {
    const opt = vote.options.find((o) => o.id === s.optionId);
    if (opt && (s.intent === 1 || s.intent === 2)) opt.voteCount += 1;
    const rec: MockVoteRecord = {
      _id: `vr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      voteId: vote._id,
      optionId: s.optionId,
      _openid: ME_OPENID,
      intent: s.intent,
      createdAt: dayjs().toISOString()
    };
    VOTE_RECORDS.push(rec);
  }
  recomputeScores(vote);
}

export default function votesHandler(data: Payload) {
  const action = data?.action;
  const p = data?.payload || {};

  switch (action) {
    case 'createVote': {
      const { tripId, title, kind, options, maxVotesPerUser, deadline } = p;
      const isDate = kind === 'date';
      const vote: Vote = {
        _id: `v_${Date.now()}`,
        tripId,
        kind: isDate ? 'date' : 'option',
        title,
        options: options.map((o: any, i: number) => {
          const opt: VoteOption = {
            id: `opt_${Date.now()}_${i}`,
            label: o.label,
            voteCount: 0,
            intentScore: 0
          };
          if (isDate) {
            opt.dateStart = o.dateStart;
            opt.dateEnd = o.dateEnd;
          } else {
            opt.poiName = o.poiName;
            opt.lat = o.lat;
            opt.lng = o.lng;
          }
          return opt;
        }),
        maxVotesPerUser,
        deadline,
        status: 'open',
        createdBy: ME_OPENID,
        createdAt: dayjs().toISOString(),
        myOptionIds: [],
        creatorNickname: ME.nickname
      };
      VOTES.unshift(vote);
      const trip = TRIPS.find((t) => t._id === tripId);
      if (trip && trip.status === 'planning') trip.status = 'voting';
      return delay(withMine(vote), 500);
    }

    case 'castVote': {
      const vote = mustGetVote(p.voteId);
      if (vote.status !== 'open') throw new Error('投票已截止');
      if (dayjs(vote.deadline).isBefore(dayjs())) {
        closeVote(vote);
        throw new Error('投票已截止');
      }
      // selections（四向意向）优先；optionIds（旧入参）默认想去
      let selections: { optionId: string; intent: VoteIntent }[];
      if (Array.isArray(p.selections)) {
        selections = p.selections
          .map((s: any) => ({
            optionId: String(s?.optionId || ''),
            intent: normalizeIntent(s?.intent)
          }))
          .filter((s) => s.optionId);
      } else {
        selections = ((p.optionIds || []) as string[]).map((id) => ({
          optionId: id,
          intent: 1 as VoteIntent
        }));
      }
      // 同一选项去重（后值覆盖前值）
      const dedup = new Map<string, { optionId: string; intent: VoteIntent }>();
      for (const s of selections) dedup.set(s.optionId, s);
      const finalSelections = [...dedup.values()];
      for (const s of finalSelections) {
        if (!vote.options.some((o) => o.id === s.optionId)) throw new Error('选项不存在');
      }
      // 想去/超级想去占票额；不想/不参与不占
      const positive = finalSelections.filter((s) => s.intent === 1 || s.intent === 2);
      if (positive.length > vote.maxVotesPerUser) {
        throw new Error(`每人限投 ${vote.maxVotesPerUser} 票`);
      }
      applySelections(vote, finalSelections);
      return delay(withMine(vote), 400);
    }

    case 'withdrawVote': {
      const vote = mustGetVote(p.voteId);
      if (vote.status !== 'open') throw new Error('投票已截止，不可改票');
      applySelections(vote, []);
      return delay(withMine(vote), 300);
    }

    case 'getVote': {
      const vote = mustGetVote(p.voteId);
      // 模拟截止自动落锁
      if (vote.status === 'open' && dayjs(vote.deadline).isBefore(dayjs())) {
        closeVote(vote);
      }
      return delay(withMine(vote));
    }

    case 'resolveTie': {
      const vote = mustGetVote(p.voteId);
      if (vote.status !== 'closed') throw new Error('投票未截止');
      if (vote.resultOptionId) throw new Error('已产生结果');
      if (vote.createdBy !== ME_OPENID) throw new Error('仅创建人可决断');
      vote.resultOptionId = p.optionId;
      vote.tieBreaker = 'creator';
      // 日期投票：决断所选日期段同步写入结果
      if (vote.kind === 'date') {
        const opt = vote.options.find((o) => o.id === p.optionId);
        vote.resultDateStart = opt?.dateStart || '';
        vote.resultDateEnd = opt?.dateEnd || '';
      }
      return delay(withMine(vote), 400);
    }

    case 'closeExpired': {
      // 返回与云端一致：{ closed: 本次落锁数, closedVotes }（管理页运维按钮 toast 用）
      let closed = 0;
      VOTES.forEach((v) => {
        if (v.status === 'open' && dayjs(v.deadline).isBefore(dayjs())) {
          closeVote(v);
          closed++;
        }
      });
      return delay({ closed, closedVotes: [] });
    }

    default:
      throw new Error(`未知 action: ${action}`);
  }
}

/**
 * 落锁：票数定 resultOptionId（平票 → 创建人决断），票数平票且意向分可分高下时写 tieBreakNote；
 * 日期投票另按 intentScore 取最高日期段写 resultDateStart/resultDateEnd（并列时空置待决断）
 */
function closeVote(vote: Vote) {
  vote.status = 'closed';
  vote.closedAt = dayjs().toISOString();
  recomputeScores(vote);
  const sorted = [...vote.options].sort((a, b) => b.voteCount - a.voteCount);
  const top = sorted[0];
  if (!top) return;
  const isTie = sorted.length > 1 && sorted[1].voteCount === top.voteCount;
  if (isTie) {
    vote.tieBreaker = 'creator';
    vote.resultOptionId = undefined;
    const tied = sorted.filter((o) => o.voteCount === top.voteCount);
    const scoreSet = new Set(tied.map((o) => o.intentScore || 0));
    if (scoreSet.size > 1) {
      vote.tieBreakNote = '票数相同，已按意向分排序供发起人参考';
    }
  } else if (top.voteCount === 0) {
    vote.resultOptionId = vote.options[0].id;
  } else {
    vote.resultOptionId = top.id;
  }
  if (vote.kind === 'date') {
    const byScore = [...vote.options].sort(
      (a, b) => (b.intentScore || 0) - (a.intentScore || 0)
    );
    const topScored = byScore[0];
    const scoreTie =
      byScore.length > 1 && (byScore[1].intentScore || 0) === (topScored.intentScore || 0);
    if (topScored && !scoreTie) {
      vote.resultDateStart = topScored.dateStart || '';
      vote.resultDateEnd = topScored.dateEnd || '';
    } else {
      vote.resultDateStart = '';
      vote.resultDateEnd = '';
      vote.tieBreaker = 'creator';
    }
  }
}
