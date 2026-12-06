const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const reportsCol = db.collection('reports');
const usersCol = db.collection('users');
const tripsCol = db.collection('trips');
const checkinsCol = db.collection('checkins');
const votesCol = db.collection('votes');

const REPORT_TARGET_TYPES = ['user', 'trip', 'checkin', 'vote', 'comment'];
const REPORT_REASONS = ['骚扰', '不当内容', '诈骗引流', '其他'];
const REPORT_STATUSES = ['pending', 'handled', 'dismissed'];
const PAGE_SIZE = 20;

const now = () => new Date().toISOString();

/** 管理员判定：环境变量 ADMIN_OPENID 与调用方 OPENID 一致 */
const isAdmin = () => {
  const { OPENID } = cloud.getWXContext();
  return !!process.env.ADMIN_OPENID && OPENID === process.env.ADMIN_OPENID;
};

/** 目标存在性校验（comment 集合 M3 才有，暂不校验） */
async function targetExists(targetType, targetId) {
  if (targetType === 'user') {
    const res = await usersCol.where({ _openid: targetId }).limit(1).get();
    return res.data.length > 0;
  }
  if (targetType === 'trip') {
    const res = await tripsCol.doc(targetId).get().catch(() => null);
    return !!(res && res.data && !res.data.deletedAt);
  }
  if (targetType === 'checkin') {
    const res = await checkinsCol.doc(targetId).get().catch(() => null);
    return !!(res && res.data);
  }
  if (targetType === 'vote') {
    const res = await votesCol.doc(targetId).get().catch(() => null);
    return !!(res && res.data);
  }
  // comment：M3 上线评论集合后再校验，先放行留痕
  return true;
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action, payload = {} } = event;
  try {
    // ---- 提交举报（用户侧；reports 新增一条 status: 'pending' 记录） ----
    if (action === 'createReport') {
      const { targetType, targetId, tripId, reason, detail } = payload;
      if (!REPORT_TARGET_TYPES.includes(targetType)) {
        return { code: 1, message: '举报对象类型不合法', data: null };
      }
      const tid = typeof targetId === 'string' ? targetId.trim() : '';
      if (!tid) return { code: 1, message: '缺少举报对象', data: null };
      // user 型 targetId 即 openid；其他类型校验目标存在（user 型在库校验同一语义）
      const exists = await targetExists(targetType, tid).catch(() => false);
      if (!exists) return { code: 1, message: '举报对象不存在', data: null };
      if (!REPORT_REASONS.includes(reason)) {
        return { code: 1, message: '举报原因不合法', data: null };
      }
      const doc = {
        _openid: OPENID,
        reporterOpenid: OPENID,
        targetType,
        targetId: tid,
        ...(typeof tripId === 'string' && tripId ? { tripId } : {}),
        reason,
        detail: String(detail || '').trim().slice(0, 200),
        status: 'pending',
        createdAt: now()
      };
      if (!doc.detail) delete doc.detail;
      const added = await reportsCol.add({ data: doc });
      return { code: 0, message: 'ok', data: { ...doc, _id: added._id } };
    }

    // ---- 举报列表（管理端） ----
    if (action === 'listReports') {
      if (!isAdmin()) return { code: 403, message: '无权限', data: null };
      const status = REPORT_STATUSES.includes(payload.status) ? payload.status : 'pending';
      const page = Math.max(1, Number(payload.page) || 1);
      const totalRes = await reportsCol.where({ status }).count();
      const res = await reportsCol
        .where({ status })
        .orderBy('createdAt', 'desc')
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .get();
      return {
        code: 0,
        message: 'ok',
        data: { list: res.data, total: totalRes.total, page }
      };
    }

    // ---- 处理举报（管理端；handled / dismissed，可勾选下架内容） ----
    if (action === 'resolveReport') {
      if (!isAdmin()) return { code: 403, message: '无权限', data: null };
      const { reportId, decision, hideContent } = payload;
      if (!reportId) return { code: 1, message: '缺少 reportId', data: null };
      if (!['handled', 'dismissed'].includes(decision)) {
        return { code: 1, message: '处理结果不合法', data: null };
      }
      const res = await reportsCol.doc(reportId).get().catch(() => null);
      const report = res && res.data;
      if (!report) return { code: 1, message: '举报不存在', data: null };
      const patch = {
        status: decision,
        handledAt: now(),
        handledBy: OPENID
      };
      await reportsCol.doc(reportId).update({ data: patch });
      // 下架内容：仅打卡与评论类目标置 hidden（评论集合 M3 才有，容错跳过）
      if (hideContent === true && (report.targetType === 'checkin' || report.targetType === 'comment')) {
        if (report.targetType === 'checkin') {
          await checkinsCol.doc(report.targetId).update({ data: { hidden: true } }).catch(() => undefined);
        } else {
          // comments 集合尚未创建（M3）：优雅跳过，举报处理不受影响
          await db
            .collection('comments')
            .doc(report.targetId)
            .update({ data: { hidden: true } })
            .catch(() => undefined);
        }
      }
      return { code: 0, message: 'ok', data: { ...report, ...patch } };
    }

    return { code: 1, message: `未知 action: ${action}`, data: null };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
