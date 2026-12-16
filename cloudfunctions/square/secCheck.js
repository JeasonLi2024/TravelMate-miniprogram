/**
 * 内容安全审核辅助（各云函数内同名同内容拷贝：云函数目录间不能共享模块）
 *
 * - 文本 security.msgSecCheck（version 2；scene：1 资料 / 2 评论 / 3 论坛 / 4 社交日志）
 * - 仅文本侧；图片侧已迁移 mediaCheckAsync（见 checkins/reminder_scan）
 * 原则：内容违规（risky / review / errCode 87014）→ 拦截；
 *       接口故障（非内容违规）→ 放行并留痕（skipped / error），不阻断核心流程。
 * 注意：日志一律不输出送审内容明文。
 */
const cloud = require('wx-server-sdk');

/** 文本拒绝的统一提示文案 */
const TEXT_REJECT_MSG = '内容含敏感信息，请修改后重试';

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
 * 文本送审便捷方法：被拒时返回统一文案，通过（含接口故障放行）返回 null
 */
async function checkTextOrReject(openid, content, scene) {
  const verdict = await checkText(openid, content, scene);
  return verdict.ok ? null : TEXT_REJECT_MSG;
}

module.exports = {
  TEXT_REJECT_MSG,
  checkText,
  checkTextOrReject
};
