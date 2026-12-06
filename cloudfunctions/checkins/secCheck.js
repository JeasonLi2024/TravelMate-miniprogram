/**
 * 内容安全审核辅助（云函数内拷贝）
 *
 * - 文本 security.msgSecCheck（version 2；scene：1 资料 / 2 评论 / 3 论坛 / 4 社交日志）——
 *   与 bills/login/trips/votes 的拷贝一致
 * - 图片 security.mediaCheckAsync（异步送审）：提交即返回，审核结果由微信服务器推送
 *   wxa_media_check 事件到 seccheck_callback 云函数，按 trace_id 回写终态；
 *   仅 checkins（提交侧）与 reminder_scan（补偿复投）使用图片侧
 * 原则：内容违规（risky / review）→ 拦截；
 *       接口故障（提交失败 / 推送超时）→ 留痕重试（photoPendingIdx / photoReviewRetries），
 *       不阻断核心流程。
 * 注意：日志一律不输出送审内容明文。
 */
const cloud = require('wx-server-sdk');

/** 文本拒绝的统一提示文案 */
const TEXT_REJECT_MSG = '内容含敏感信息，请修改后重试';

/**
 * 异步送审回调结果的追溯时效：trace 超过此时长仍无推送，视为推送丢失，
 * 由 reminder_scan 补偿扫描复投（官方承诺结果 30 分钟内推送，35min 留余量）
 */
const MEDIA_TRACE_TTL_MS = 35 * 60 * 1000;

/** 提交失败里的「瞬时类」错误码：不计入 photoReviewRetries（避免部署初期权限缓存窗口误 gaveup） */
const MEDIA_TRANSIENT_ERR_CODES = [61010, 44991, -604101];

/**
 * 文本送审
 * @returns {{ ok: true, skipped?: true } | { ok: false }}
 *   ok: false    → 内容被判定 risky / review（熟人场景宁严勿松），写入方应拒绝
 *   ok + skipped → 审核接口异常（非内容违规），放行并由调用方标记 secCheck: 'skipped'
 */
async function checkText(openid, content, scene) {
  const text = String(content || '');
  if (!text.trim()) return { ok: true };
  try {
    const res = await cloud.openapi.security.msgSecCheck({
      openid,
      scene: Number(scene) || 2,
      version: 2,
      content: text
    });
    const suggest = res && res.result && res.result.suggest;
    if (suggest === 'pass') return { ok: true };
    if (suggest === 'risky' || suggest === 'review') return { ok: false };
    // 未返回结果体（异常响应）：按接口故障放行留痕
    console.warn('[secCheck] msgSecCheck 未返回 suggest，放行留痕');
    return { ok: true, skipped: true };
  } catch (e) {
    console.warn(
      '[secCheck] msgSecCheck 调用失败，放行留痕',
      (e && (e.errCode || e.message)) || e
    );
    return { ok: true, skipped: true };
  }
}

/**
 * 图片异步送审（mediaCheckAsync）
 * @param {string} openid 送审用户（须近 2 小时访问过小程序；打卡提交场景天然满足）
 * @param {Array<{ idx: number, fileID: string }>} items 原始下标 + 云存储 fileID
 * @param {string} checkinId 打卡 ID（trace_id 前缀，回调据此回溯）
 * @returns {{ traces: Array<{ idx: number, traceId: string }>, failedIdx: number[], transientIdx: number[] }}
 *   traces:      提交成功、等待推送的项（附提交时间戳 ts，供补偿扫描时效判定）
 *   failedIdx:   提交失败的下标（保留在待审集合，由补偿扫描复投）
 *   transientIdx: failedIdx 中属瞬时类错误码的子集（调用方决定是否计入重试）
 */
async function submitMediaChecks(openid, items, checkinId) {
  const traces = [];
  const failedIdx = [];
  const transientIdx = [];
  const list = Array.isArray(items) ? items.filter((x) => x && x.fileID) : [];
  if (list.length === 0) return { traces, failedIdx, transientIdx };
  // 1) cloud:// → 公网可下载的临时 https 链接（签名期内免鉴权，无需改存储 ACL；批量 ≤50）
  const urlMap = {};
  try {
    const res = await cloud.getTempFileURL({
      fileList: list.slice(0, 50).map((x) => x.fileID)
    });
    for (const f of (res && res.fileList) || []) {
      if (f && f.fileID && f.tempFileURL) urlMap[f.fileID] = f.tempFileURL;
    }
  } catch (e) {
    console.warn('[secCheck] getTempFileURL 失败', (e && (e.errCode || e.message)) || e);
    return { traces, failedIdx: list.map((x) => x.idx), transientIdx };
  }
  // 2) 逐张提交异步送审（scene 4 社交日志；结果异步推送，接口只返回受理）
  for (const item of list) {
    const mediaUrl = urlMap[item.fileID];
    if (!mediaUrl) {
      // 取不到临时链接（fileID 失效等）：持久性失败，计入重试
      console.warn('[secCheck] 无临时链接，转补偿', item.idx);
      failedIdx.push(item.idx);
      continue;
    }
    const tsMark = Date.now();
    try {
      // 实测（2026-12-04 矩阵实验）：云调用链路传自定义 trace_id 会稳定报 47001
      // data format error，scene 可传；关联改用响应返回的微信生成 traceId
      const res = await cloud.openapi.security.mediaCheckAsync({
        openid,
        scene: 4,
        version: 2,
        media_type: 2,
        media_url: mediaUrl
      });
      const resTraceId = res && (res.traceId || res.trace_id);
      if (res && res.errCode === 0 && resTraceId) {
        traces.push({ idx: item.idx, traceId: resTraceId, ts: tsMark });
      } else {
        console.warn('[secCheck] mediaCheckAsync 非 0 返回，转补偿', item.idx, res && res.errCode);
        failedIdx.push(item.idx);
        transientIdx.push(item.idx);
      }
    } catch (e) {
      const errCode = e && e.errCode;
      console.warn(
        '[secCheck] mediaCheckAsync 调用失败，转补偿',
        item.idx,
        errCode || (e && e.message) || e
      );
      failedIdx.push(item.idx);
      if (MEDIA_TRANSIENT_ERR_CODES.indexOf(errCode) !== -1) transientIdx.push(item.idx);
    }
  }
  return { traces, failedIdx, transientIdx };
}

/**
 * 文本送审便捷方法：被拒时返回统一文案，通过（含接口故障放行）返回 null
 */
async function checkTextOrReject(openid, content, scene) {
  const verdict = await checkText(openid, content, scene);
  return verdict.ok ? null : TEXT_REJECT_MSG;
}

module.exports = {
  TEXT_REJECT_MSG,
  MEDIA_TRACE_TTL_MS,
  checkText,
  submitMediaChecks,
  checkTextOrReject
};
