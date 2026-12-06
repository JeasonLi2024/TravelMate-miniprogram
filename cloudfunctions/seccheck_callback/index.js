// ============================================
// seccheck_callback：内容安全异步审核结果回调
//
// 微信服务器把 security.mediaCheckAsync 的审核结果以 wxa_media_check 事件推送到
// 本函数（云开发控制台「设置 - 其他设置 - 消息推送」配置，推送模式 = 云函数）。
// 职责：按 trace_id 回写 checkins 照片审核终态（剔除违规图）；推送失败 / 迟到 /
// 丢失的项交由 reminder_scan 补偿扫描复投。本函数只写库，不调用任何 openapi。
//
// traceId 为微信受理时生成的 UUID（云调用不支持自定义 trace_id，实测 47001），
// 与 checkins.photoTraces[].traceId 匹配 —— 推送不含业务信息，需查库定位文档。
// 直调测试：wx.cloud.callFunction({ name: 'seccheck_callback', data: { ...__debug: true } })
// ============================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const checkinsCol = db.collection('checkins');

/** 判定为违规的建议值（与同步期「宁严勿松」口径一致，review 也拦截） */
const REJECT_SUGGESTS = ['risky', 'review'];

/** 按推送 traceId 查库定位打卡文档与其 photoTraces 项 */
async function findTraceDoc(traceId) {
  const res = await checkinsCol
    .where({ 'photoTraces.traceId': traceId })
    .limit(1)
    .get()
    .catch(() => null);
  const doc = res && res.data && res.data[0];
  if (!doc) return null;
  const traces = Array.isArray(doc.photoTraces) ? doc.photoTraces : [];
  const matchedTrace = traces.find((t) => t && t.traceId === traceId);
  if (!matchedTrace) return null;
  return { doc, idx: matchedTrace.idx };
}

/**
 * 消费单个 trace 并按需落终态。
 * 写入分两层，全部只用实测可靠的操作：
 * 1) 条件消费（纯命令 where().update()：pull/addToSet —— trace 被编辑替换 / 重复推送
 *    消费则 0 行命中，自动忽略，幂等且无竞态）
 * 2) 终态写入（doc().update()）：仅当消费后 photoPendingIdx 与 photoTraces 均为空
 *    （即无新拉起的送审轮次）才写；编辑/复投重新拉起时跳过，交由其自身回调或补偿扫描
 * 注：服务端 where().update() 混合「普通字段 + 命令」会稳定报 -502001（实测），
 *     终态里对象值（photoReview:{rejected}）必须用 _.set 包裹，否则同样 -502001。
 */
async function resolveAndFinalize(traceId, rejected, debug) {
  const found = await findTraceDoc(traceId);
  if (!found) return { matched: false, note: 'trace-gone' };
  const checkinId = found.doc._id;
  const idx = found.idx;
  const pendingIdx = Array.isArray(found.doc.photoPendingIdx) ? found.doc.photoPendingIdx : [];
  const isLast = pendingIdx.filter((i) => i !== idx).length === 0;

  // 1) 条件消费自身（纯命令）
  const consume = {
    photoTraces: _.pull({ traceId }),
    photoPendingIdx: _.pull(idx)
  };
  if (rejected) consume.photoRejectedIdx = _.addToSet(idx);
  const upd = await checkinsCol
    .where({ _id: checkinId, 'photoTraces.traceId': traceId })
    .update({ data: consume })
    .catch((e) => {
      if (debug) debug.consumeError = (e && (e.errCode || e.message)) || String(e);
      return null;
    });
  const matched = !!(upd && upd.stats && upd.stats.updated > 0);
  if (!matched) return { matched: false, note: 'trace-gone' };
  if (!isLast) return { matched: true, note: 'pulled' };

  // 2) 最后一张：消费后读回，确认无新拉起的送审轮次再落终态
  const res2 = await checkinsCol.doc(checkinId).get().catch(() => null);
  const doc2 = res2 && res2.data;
  if (!doc2) return { matched: true, note: 'finalize-skipped-no-doc' };
  const pending2 = Array.isArray(doc2.photoPendingIdx) ? doc2.photoPendingIdx : [];
  const traces2 = Array.isArray(doc2.photoTraces) ? doc2.photoTraces : [];
  if (pending2.length > 0 || traces2.length > 0) {
    return { matched: true, note: 'finalize-skipped-repending' };
  }
  const rejectedIdx = Array.isArray(doc2.photoRejectedIdx) ? doc2.photoRejectedIdx : [];
  const photos = Array.isArray(doc2.photos) ? doc2.photos : [];
  const photoUrls = Array.isArray(doc2.photoUrls) ? doc2.photoUrls : [];
  const data = { photoReview: 'done' };
  if (rejectedIdx.length > 0) {
    data.photos = photos.filter((_, i) => rejectedIdx.indexOf(i) === -1);
    data.photoUrls = photoUrls.filter((_, i) => rejectedIdx.indexOf(i) === -1);
    // 对象字面量直接赋值会被服务端 SDK 报 -502001（实测），必须用 _.set 显式包裹
    data.photoReview = _.set({ rejected: rejectedIdx });
  }
  await checkinsCol.doc(checkinId).update({
    data: {
      ...data,
      photoPendingIdx: _.remove(),
      photoTraces: _.remove(),
      photoRejectedIdx: _.remove()
    }
  });
  if (debug) debug.finalized = true;
  return { matched: true, note: 'finalized' };
}

/** 推送 errcode ≠ 0（如 -1008 下载失败）：仅作废该 trace，下标留在待审集合等复投 */
async function markTraceDead(traceId) {
  const found = await findTraceDoc(traceId);
  if (!found) return;
  await checkinsCol
    .where({ _id: found.doc._id, 'photoTraces.traceId': traceId })
    .update({ data: { photoTraces: _.pull({ traceId }) } });
}

exports.main = async (event = {}) => {
  const debug = event.__debug ? {} : null;
  try {
    // 云开发托管推送：event 即微信消息包体；非本事件（客服消息等）直接忽略
    if (event.Event !== 'wxa_media_check') {
      return { errcode: 0, errmsg: 'ok', ...(debug ? { debug: { ignored: true } } : {}) };
    }
    const traceId = event.trace_id || event.traceId;
    if (!traceId) return { errcode: 0, errmsg: 'ok', ...(debug ? { debug: { noTrace: true } } : {}) };
    if (Number(event.errcode) !== 0) {
      await markTraceDead(traceId);
      return { errcode: 0, errmsg: 'ok', ...(debug ? { debug: { traceDead: true } } : {}) };
    }
    const suggest = event.result && event.result.suggest;
    if (!suggest) return { errcode: 0, errmsg: 'ok', ...(debug ? { debug: { noSuggest: true } } : {}) };
    const result = await resolveAndFinalize(
      traceId,
      REJECT_SUGGESTS.indexOf(suggest) !== -1,
      debug
    );
    if (debug) debug.result = result;
    return { errcode: 0, errmsg: 'ok', ...(debug ? { debug } : {}) };
  } catch (e) {
    // 应答恒为成功，避免微信反复重投；失败项由补偿扫描按 trace 时效兜底
    console.error('[seccheck_callback] 处理失败', (e && (e.errCode || e.message)) || e);
    return {
      errcode: 0,
      errmsg: 'ok',
      ...(debug ? { debug: { fatal: (e && (e.errCode || e.message)) || String(e) } } : {})
    };
  }
};
