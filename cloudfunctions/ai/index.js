const cloud = require('wx-server-sdk');
const https = require('https');
const crypto = require('crypto');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV, timeout: 60000 });
const db = cloud.database();
const recommendationsCol = db.collection('recommendations');
const blindboxesCol = db.collection('blindboxes');
const tripsCol = db.collection('trips');
const checkinsCol = db.collection('checkins');
const storiesCol = db.collection('stories');
const videopacksCol = db.collection('videopacks');
const planbCol = db.collection('planb');
// R5-M1：LLM 用量审计与限频（集合由 init_db 创建）
const aiUsageCol = db.collection('ai_usage');
// R5-M2 §5.5 消费点：旅行偏好档案（login 云函数维护 users.travelProfile）
const usersCol = db.collection('users');
const _ = db.command;

// 内容安全共享契约（R5「违规图片不进入动态流」/ N3）：hidden 清空照片数组；photoReview.rejected 的原始下标从照片数组副本剔除
function stripRejectedPhotos(doc) {
  if (!doc || doc.hidden === true) return { photos: [], photoUrls: [] };
  const review = doc.photoReview;
  const rejected =
    review && typeof review === 'object' && Array.isArray(review.rejected) ? review.rejected : [];
  if (rejected.length === 0) return { photos: doc.photos || [], photoUrls: doc.photoUrls || [] };
  return {
    photos: (doc.photos || []).filter((_, i) => !rejected.includes(i)),
    photoUrls: (doc.photoUrls || []).filter((_, i) => !rejected.includes(i))
  };
}

const now = () => new Date().toISOString();

// ============ LLM 调用封装（双通道：CloudBase AI 免 key 优先 → OpenAI 兼容自配 key 兜底） ============
const AI_MODEL = process.env.AI_MODEL || process.env.LLM_MODEL || 'deepseek-v4.1-flash';
const AI_MODEL_FALLBACK = process.env.AI_MODEL_FALLBACK || 'hy4-flash';
const LLM_MODEL = process.env.LLM_MODEL || 'doubao-lite-32k';
const LLM_BASE_URL = process.env.LLM_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3';
const LLM_API_KEY = process.env.LLM_API_KEY || '';

function httpsPostJson(url, body, headers) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const data = JSON.stringify(body);
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
          ...headers
        },
        timeout: 60000
      },
      (res) => {
        let buf = '';
        res.on('data', (c) => (buf += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(buf));
          } catch (e) {
            reject(new Error('LLM 响应解析失败'));
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('LLM 请求超时')));
    req.write(data);
    req.end();
  });
}

function extractJson(text) {
  const cleaned = String(text)
    .replace(/^```(json)?/gim, '')
    .replace(/```$/gim, '')
    .trim();
  const start = cleaned.search(/[[{]/);
  const end = Math.max(cleaned.lastIndexOf(']'), cleaned.lastIndexOf('}'));
  if (start < 0 || end < 0) throw new Error('LLM 未返回 JSON');
  return JSON.parse(cleaned.slice(start, end + 1));
}

function formatAiErr(e) {
  if (!e) return '';
  const code = e.code ? `[${e.code}] ` : '';
  const msg = e.message || String(e);
  return `${code}${msg}`;
}

function isNonRetryableChannelError(msg) {
  return /\b403\b|AI_CHANNEL_NOT_ALLOWED|INVALID_PARAM/i.test(msg);
}

function isThinkingParamError(msg) {
  return /AI_MODEL_PARAM_INVALID|thinking|reasoning_effort|unsupported|\bparams?\b|\bparameters?\b/i.test(
    msg
  );
}

function isSwitchModelError(msg) {
  return /\b429\b|EXCEED_CONCURRENT|返回为空|empty/i.test(msg);
}

function buildGenerateTextReq(modelName, system, user, thinkingMode) {
  const req = {
    model: modelName,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ]
  };
  if (thinkingMode === 0) {
    req.thinking = { type: 'disabled' };
  } else if (thinkingMode === 1) {
    req.reasoning_effort = 'low';
  }
  return req;
}

/**
 * callLLM：JSON Schema 校验 + 3 次重试 + 指数退避
 * 通道 1：CloudBase AI（(userCloud || cloud).ai()，免 key，需携带小程序用户态实例）
 * 通道 2：OpenAI 兼容自配 key（LLM_API_KEY/LLM_BASE_URL/LLM_MODEL 环境变量）
 * R5-M1：每次调用结束（成功或最终失败）写一条 ai_usage（fire-and-forget，见 recordAiUsage）
 * @param {object} opts { action, system, user, temperature, maxTokens, validate, userCloud }
 * @returns {object} 校验通过的 JSON
 */
async function callLLM(opts) {
  const {
    system,
    user,
    temperature = 0.7,
    maxTokens = 4096,
    validate,
    action = 'unknown',
    userCloud = null
  } = opts;
  const startedAt = Date.now();
  let totalAttempts = 0; // 两通道累计实际尝试次数
  let usedModel = null; // 实际成功（或最后尝试）通道对应的模型名
  let usage = null; // 上游返回的 token 用量（{prompt_tokens,completion_tokens} 形态）
  let result = null;
  let lastErr = null;
  const attempt = async (fn) => {
    let lastErr = null;
    for (let i = 0; i < 3; i++) {
      totalAttempts += 1;
      try {
        const json = await fn();
        if (validate) {
          const err = validate(json);
          if (err) throw new Error(`JSON 校验失败: ${err}`);
        }
        return json;
      } catch (e) {
        lastErr = e;
        if (i < 2) await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, i)));
      }
    }
    throw new Error((lastErr && lastErr.message) || '未知错误');
  };

  // 通道 1：CloudBase AI（免 key，优先使用携带小程序用户身份的 userCloud 实例）
  try {
    const ai = (userCloud || cloud).ai();
    const model = ai.createModel('cloudbase');
    let activeModel = AI_MODEL;
    let thinkingMode = 0; // 0: thinking disabled -> 1: reasoning_effort low -> 2: 无思考参数
    let switchedFallback = false;
    let ch1LastErr = null;
    for (let i = 0; i < 3; i++) {
      let res;
      let innerErr = null;
      while (true) {
        totalAttempts += 1;
        usedModel = activeModel;
        try {
          res = await model.generateText(buildGenerateTextReq(activeModel, system, user, thinkingMode));
          if (res && res.error) {
            throw new Error(`CloudBase AI 错误: ${JSON.stringify(res.error)}`);
          }
          innerErr = null;
          break;
        } catch (e) {
          innerErr = e;
          const msg = formatAiErr(e);
          if (/\b403\b|AI_CHANNEL_NOT_ALLOWED/i.test(msg)) {
            break;
          }
          if (thinkingMode < 2 && isThinkingParamError(msg)) {
            const nextMode = thinkingMode + 1;
            console.warn(
              `[ai] ${activeModel} 思考参数不兼容（mode ${thinkingMode} -> ${nextMode}）:`,
              msg
            );
            thinkingMode = nextMode;
            continue;
          }
          break;
        }
      }
      try {
        if (innerErr) throw innerErr;
        usage = (res && res.usage) || null;
        const content = res && res.text;
        if (!content) throw new Error('CloudBase AI 返回为空');
        const json = extractJson(content);
        if (validate) {
          const err = validate(json);
          if (err) throw new Error(`JSON 校验失败: ${err}`);
        }
        result = json;
        break;
      } catch (e) {
        ch1LastErr = e;
        const msg = formatAiErr(e);
        if (isNonRetryableChannelError(msg)) {
          console.warn('[ai] 通道 1 命中确定性不可重试错误，立即跳过重试:', msg);
          break;
        }
        if (i < 2) {
          if (!switchedFallback && activeModel !== AI_MODEL_FALLBACK && isSwitchModelError(msg)) {
            console.warn(`[ai] ${activeModel} 触发切换条件，改用备选模型 ${AI_MODEL_FALLBACK}:`, msg);
            activeModel = AI_MODEL_FALLBACK;
            thinkingMode = 0;
            switchedFallback = true;
            await new Promise((r) => setTimeout(r, 300));
          } else {
            await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, i)));
          }
        }
      }
    }
    if (!result) {
      throw new Error(formatAiErr(ch1LastErr) || '未知错误');
    }
  } catch (e) {
    lastErr = e;
    console.warn('CloudBase AI 通道失败，尝试自配 key 通道:', e.message);
  }
  // 通道 2：OpenAI 兼容自配 key
  if (!result) {
    if (!LLM_API_KEY) {
      recordAiUsage({
        action,
        model: usedModel || AI_MODEL,
        ok: false,
        attempts: totalAttempts,
        latencyMs: Date.now() - startedAt
      });
      throw new Error(
        `AI 生成失败：${lastErr && lastErr.message}（提示：请在云开发控制台开通 AI 大模型服务，或为 ai 函数配置 LLM_API_KEY）`
      );
    }
    try {
      result = await attempt(async () => {
        const resp = await httpsPostJson(
          `${LLM_BASE_URL}/chat/completions`,
          {
            model: LLM_MODEL,
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: user }
            ],
            temperature,
            max_tokens: maxTokens,
            response_format: { type: 'json_object' }
          },
          { Authorization: `Bearer ${LLM_API_KEY}` }
        );
        usedModel = LLM_MODEL;
        usage = (resp && resp.usage) || null;
        const content =
          resp.choices && resp.choices[0] && resp.choices[0].message
            ? resp.choices[0].message.content
            : null;
        if (!content) throw new Error('LLM 返回为空');
        return extractJson(content);
      });
    } catch (e) {
      recordAiUsage({ action, model: LLM_MODEL, ok: false, attempts: totalAttempts, latencyMs: Date.now() - startedAt });
      throw new Error(`AI 生成失败：${e.message}`);
    }
  }
  recordAiUsage({ action, model: usedModel, ok: true, attempts: totalAttempts, latencyMs: Date.now() - startedAt, usage });
  return result;
}

// ============ R5-M1 用量审计与限频（ai_usage 记账 + 北京时间日配额） ============
const TZ_ANCHOR = '+08:00'; // 与 reminder_scan 一致：统一按北京时间折算

/** 模型单价表（分 / 1k tokens，prompt 与 completion 分开计）：estimatedCost = ceil(prompt/1000*p + completion/1000*c)；新增模型补一行，未收录走 default */
const MODEL_PRICES = {
  'deepseek-v4.1-flash': { prompt: 0.1, completion: 0.4 },
  'hy4-flash': { prompt: 0.1, completion: 0.4 },
  'doubao-lite-32k': { prompt: 0.03, completion: 0.06 },
  default: { prompt: 0.1, completion: 0.4 }
};

/** 每日限额（次 / openid / 北京自然日；只统计 ok:true 记录，guideRefine 并入 guide，spec N4；R5 §6.1 攻略导入 import 10 次/日；R5 §6.2 截图识别 ocr 10 次/日） */
const QUOTA_LIMITS = { recommend: 10, blindbox: 3, story: 5, videopack: 5, guide: 30, import: 10, ocr: 10 };
/** 超限场景文案（与 spec 固定口径一致） */
const QUOTA_MESSAGES = {
  recommend: '今天的推荐次数用完了，明天再来',
  blindbox: '今天的 3 次手气用完了',
  story: '今天的故事生成次数用完了，明天再来',
  videopack: '今天的素材包生成次数用完了，明天再来',
  guide: '今天的攻略生成次数用完了，明天再来',
  import: '今天的导入次数用完了，明天再来',
  ocr: '今天的识别次数用完了，明天再来'
};

/** 限频口径归一化：guideRefine 与 guide 合计（云端/端侧记录统一存归一化 action） */
function normalizeQuotaAction(action) {
  return action === 'guideRefine' ? 'guide' : action;
}

/** 数值清洗：非负有限数取整并封顶，非法返回 null（端侧上报白名单用） */
function toCappedInt(v, max) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(Math.round(n), max);
}

/** 按 MODEL_PRICES 估算单次调用费用（分）；仅在拿到完整 token 用量时调用 */
function estimateCost(model, promptTokens, completionTokens) {
  const price = MODEL_PRICES[model] || MODEL_PRICES.default;
  return Math.ceil((promptTokens / 1000) * price.prompt + (completionTokens / 1000) * price.completion);
}

/**
 * 北京时间当日零点：先按 TZ_ANCHOR 折算出当日 ISO（+08:00 形态），
 * 再统一为 UTC ISO——与落库 createdAt（now() = toISOString 的 Z 形态）同构，
 * 同构定长字符串的字典序即时间序，gte 比较跨日/跨月均正确。
 */
function beijingDayStartIso() {
  const bj = new Date(Date.now() + 8 * 3600 * 1000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  return new Date(`${y}-${m}-${d}T00:00:00${TZ_ANCHOR}`).toISOString();
}

/** 当日（北京时间）某归一化动作的 ok:true 记录数（云端 + 端侧记录同集合同口径）；统计失败放行（协作式限频不阻断核心流程） */
async function countTodayUsage(openid, normAction) {
  try {
    const res = await aiUsageCol
      .where({ _openid: openid, action: normAction, ok: true, createdAt: _.gte(beijingDayStartIso()) })
      .count();
    return res.total || 0;
  } catch (e) {
    console.warn('[ai_usage] 限频统计失败，放行:', e.message);
    return 0;
  }
}

/** 限频预检：返回 null 放行；返回场景文案表示超限（调用方直接 code:1 拒绝，不进入 LLM 流程、不写 ai_usage） */
async function precheckQuota(openid, rawAction) {
  const norm = normalizeQuotaAction(rawAction);
  const limit = QUOTA_LIMITS[norm];
  if (!limit) return null;
  const used = await countTodayUsage(openid, norm);
  if (used >= limit) return QUOTA_MESSAGES[norm];
  return null;
}

/**
 * 云端用量记账：每次 callLLM 结束（成功或最终失败）写一条 ai_usage，fire-and-forget。
 * 记账失败只 console.warn，绝不影响业务动作。usage 兼容 {prompt_tokens} / {promptTokens} 命名。
 */
function recordAiUsage({ action, model, ok, attempts, latencyMs, usage }) {
  try {
    const { OPENID } = cloud.getWXContext();
    const doc = {
      _openid: OPENID || '',
      channel: 'cloud',
      action: normalizeQuotaAction(action),
      model: model || AI_MODEL,
      ok: !!ok,
      attempts: attempts || 0,
      latencyMs: latencyMs || 0,
      createdAt: now()
    };
    if (ok && usage) {
      const pt = Number(usage.prompt_tokens != null ? usage.prompt_tokens : usage.promptTokens);
      const ct = Number(usage.completion_tokens != null ? usage.completion_tokens : usage.completionTokens);
      if (Number.isFinite(pt) && pt >= 0 && Number.isFinite(ct) && ct >= 0) {
        doc.promptTokens = Math.round(pt);
        doc.completionTokens = Math.round(ct);
        doc.estimatedCost = estimateCost(doc.model, doc.promptTokens, doc.completionTokens);
      }
    }
    aiUsageCol.add({ data: doc }).catch((e) => console.warn('[ai_usage] 云端记账失败:', e.message));
  } catch (e) {
    console.warn('[ai_usage] 云端记账异常:', e.message);
  }
}

// ============ 各 action 的 Prompt 与 Schema ============
const SYSTEM_BASE = '你是「轻行搭子」小程序的旅行规划引擎，只输出合法 JSON，不输出解释。推荐的目的地必须真实存在、信息保守可靠，不编造具体店铺名。';

function validateRecommend(data) {
  const arr = data.results || data.candidates || data;
  if (!Array.isArray(arr) || arr.length === 0) return '缺 results';
  if (arr.length > 5) return 'results 超过 5 个';
  for (const c of arr) {
    if (!c.name || !c.city) return '候选缺 name/city';
  }
  return null;
}

function validateBlindbox(data) {
  const arr = data.candidates || data.cities || data;
  if (!Array.isArray(arr) || arr.length !== 3) return '需要 3 个候选';
  for (const c of arr) {
    if (!c.city || !c.teaser || !Array.isArray(c.highlights) || c.highlights.length < 3) {
      return '候选缺 city/teaser/highlights';
    }
  }
  return null;
}

function validateGuide(data) {
  if (!Array.isArray(data.days) || data.days.length === 0) return '缺 days';
  for (const d of data.days) {
    if (typeof d.dayIndex !== 'number') return 'dayIndex 缺失';
    if (!Array.isArray(d.slots)) return '缺 slots';
    if (d.weatherNote != null && typeof d.weatherNote !== 'string') return 'weatherNote 非字符串';
    for (const s of d.slots) {
      if (!['morning', 'afternoon', 'evening'].includes(s.timeSlot)) return 'timeSlot 非法';
      for (const it of s.items || []) {
        if (!it.poiName) return 'item 缺 poiName';
        if (typeof it.estMinutes !== 'number') return 'item 缺 estMinutes';
        if (it.lat != null && typeof it.lat !== 'number') return 'lat 非数值';
        if (it.lng != null && typeof it.lng !== 'number') return 'lng 非数值';
      }
    }
  }
  if (typeof data.budgetSummary !== 'string') return '缺 budgetSummary';
  return null;
}

function validateStory(data) {
  if (!Array.isArray(data.chapters) || data.chapters.length === 0) return '缺 chapters';
  for (const c of data.chapters) {
    if (typeof c.dayIndex !== 'number') return 'chapter 缺 dayIndex';
    if (!c.title || !c.content) return 'chapter 缺 title/content';
    if (c.content.length < 40) return 'content 过短';
  }
  return null;
}

function validateVideopack(data) {
  if (!Array.isArray(data.storyboard) || data.storyboard.length === 0) return '缺 storyboard';
  let total = 0;
  for (const s of data.storyboard) {
    if (typeof s.durationSec !== 'number') return '缺 durationSec';
    if (!s.caption) return '缺 caption';
    total += s.durationSec;
  }
  if (total < 10 || total > 45) return `总时长 ${total}s 超出 10-45s`;
  if (!data.bgm || !data.script) return '缺 bgm/script';
  return null;
}

function validatePlanB(data) {
  const arr = data.suggestions || data.results || data;
  if (!Array.isArray(arr) || arr.length === 0) return '缺 suggestions';
  if (arr.length > 5) return '建议超过 5 条';
  for (const s of arr) {
    if (typeof s.dayIndex !== 'number') return 'dayIndex 缺失';
    if (!s.originalPoi || !s.suggestPoi) return '缺 originalPoi/suggestPoi';
    if (!['morning', 'afternoon', 'evening'].includes(s.timeSlot)) return 'timeSlot 非法';
    if (!s.reason) return '缺 reason';
  }
  return null;
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const { action, payload = {} } = event;
  // 2026-12-24 治理要求：小程序成长计划内置模型调用需携带小程序用户身份实例；数据库继续用模块级 cloud.database()
  let userCloud = null;
  if (typeof cloud.createNewInstance === 'function' && context) {
    try {
      userCloud = cloud.createNewInstance({
        env: cloud.DYNAMIC_CURRENT_ENV,
        user: { event, context }
      });
    } catch (e) {
      console.warn('[ai] createNewInstance 失败，回退默认实例:', e.message);
    }
  }
  try {
    // ================= 兴趣推荐（refresh=true 跳过缓存重新生成，即「换一批」） =================
    if (action === 'recommend') {
      // R5-M1 限频预检：超限直接拒绝（不进入 LLM 流程，也不写 ai_usage）
      const denied = await precheckQuota(OPENID, 'recommend');
      if (denied) return { code: 1, message: denied, data: null };
      const tags = Array.isArray(payload.tags) ? payload.tags : [];
      const refresh = payload.refresh === true;
      if (tags.length < 3) throw new Error('兴趣标签不足 3 个');
      // R5-M2 §5.5 消费点：旅行偏好注入（一句话追加；无档案/读取失败时保持原 prompt 不变）
      let prefNote = '';
      try {
        const found = await usersCol.where({ _openid: OPENID }).limit(1).get();
        const userDoc = found.data[0];
        const isPublic = userDoc && userDoc.identity === 'public';
        const tp = userDoc && userDoc.travelProfile;
        if (tp && typeof tp === 'object') {
          const PACE_LABELS = { relaxed: '轻松', moderate: '适中', intense: '紧凑' };
          const COMPANION_LABELS = {
            solo: '独自出行',
            couple: '情侣两人',
            family_kids: '亲子家庭',
            family_elder: '携老人家庭',
            friends: '朋友结伴',
            roommates: '室友/宿舍结伴',
            club: '社团/班级团建'
          };
          const parts = [];
          if (tp.pace && PACE_LABELS[tp.pace]) parts.push(`节奏${PACE_LABELS[tp.pace]}`);
          if (tp.budgetLevel) parts.push(`预算档${String(tp.budgetLevel)}`);
          const companionKey =
            isPublic && (tp.companion === 'roommates' || tp.companion === 'club')
              ? undefined
              : tp.companion;
          if (companionKey && COMPANION_LABELS[companionKey]) {
            parts.push(`同行构成${COMPANION_LABELS[companionKey]}`);
          }
          if (tp.campusCity && String(tp.campusCity).trim()) {
            parts.push(
              `${isPublic ? '出发城市' : '出发高校所在城市'}${String(tp.campusCity).trim()}`
            );
          }
          if (!isPublic && tp.hasStudentId === true) {
            parts.push('持有学生证，优先推荐对学生免票或半价的高性价比目的地');
          }
          if (!isPublic && tp.dormCurfew && tp.dormCurfew !== 'none') {
            parts.push(`宿舍门禁${String(tp.dormCurfew)}`);
          }
          if (Array.isArray(tp.dietary) && tp.dietary.length) {
            parts.push(`饮食偏好${tp.dietary.join('、')}`);
          }
          if (Array.isArray(tp.avoid) && tp.avoid.length) {
            parts.push(`排除项${tp.avoid.join('、')}（尽量避开）`);
          }
          if (parts.length > 0) prefNote = `用户旅行偏好：${parts.join('、')}。`;
        }
      } catch (prefErr) {
        console.warn('[recommend] 旅行偏好读取失败，忽略注入:', prefErr.message);
      }
      // 24h 缓存（「换一批」不读缓存）
      if (!refresh) {
        const cache = await recommendationsCol
          .where({ inputTags: tags })
          .orderBy('createdAt', 'desc')
          .limit(1)
          .get();
        if (
          cache.data.length > 0 &&
          Date.now() - new Date(cache.data[0].createdAt).getTime() < 24 * 3600 * 1000
        ) {
          const cached = cache.data[0];
          return {
            code: 0,
            message: 'ok',
            data: { ...cached, cached: true }
          };
        }
      }
      const json = await callLLM({
        action: 'recommend',
        userCloud,
        system: SYSTEM_BASE,
        temperature: 0.7,
        user: `用户兴趣标签：${tags.join('、')}。${prefNote}请推荐 5 个真实存在的目的地，按匹配度降序。输出 JSON：{"results":[{"name":"目的地名称","city":"城市","region":"省份","matchScore":88,"reason":"50字以内推荐理由","bestSeason":"最佳季节","tags":["标签1","标签2","标签3"]}]}`,
        validate: validateRecommend
      });
      const rec = {
        _openid: OPENID,
        inputTags: tags,
        results: (json.results || json.candidates || json).slice(0, 5),
        cached: false,
        createdAt: now()
      };
      // 换一批：清掉同标签旧缓存，避免文档堆积（生成成功后才清，失败不影响旧缓存）
      if (refresh) {
        await recommendationsCol.where({ inputTags: tags }).remove();
      }
      const added = await recommendationsCol.add({ data: rec });
      return { code: 0, message: 'ok', data: { ...rec, _id: added._id } };
    }

    // ================= 盲盒抽取（密封：不下发候选与 chosenIndex；R5-M2 抽取幂等） =================
    if (action === 'blindbox') {
      const { budget, days, season, departure, excludes } = payload;
      // R5-M2 抽取幂等：10 分钟内同 drawKey 且未揭晓的盒子直接返回原 blindboxId，
      // 不调 LLM、不写 ai_usage、不消耗每日额度（顺序：drawKey → 重放判重 → 限频预检 → LLM）
      const drawKey = crypto
        .createHash('sha1')
        .update(
          [OPENID, budget, days, season, departure || '', (excludes || []).sort().join('|')].join('|')
        )
        .digest('hex');
      const tenMinutesAgoIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      try {
        const replay = await blindboxesCol
          .where({ _openid: OPENID, drawKey, revealed: false, createdAt: _.gte(tenMinutesAgoIso) })
          .limit(1)
          .get();
        if (replay.data.length > 0) {
          const box = replay.data[0];
          return {
            code: 0,
            message: 'ok',
            data: { blindboxId: box._id, candidateCount: (box.candidates || []).length, replayed: true }
          };
        }
      } catch (replayErr) {
        // 判重失败（如索引未建）不阻断抽取，退化为一次真实抽取
        console.warn('[blindbox] drawKey 判重失败，按新抽取处理:', replayErr.message);
      }
      // R5-M1 限频预检：每日 3 次，只对真实新抽取计数（超限文案固定「今天的 3 次手气用完了」）
      const denied = await precheckQuota(OPENID, 'blindbox');
      if (denied) return { code: 1, message: denied, data: null };
      // 校园偏好安全注入（独立 try/catch，读取失败不阻断抽取）
      let campusBlindboxNote = '';
      const campusNotes = [];
      try {
        const found = await usersCol.where({ _openid: OPENID }).limit(1).get();
        const userDoc = found.data && found.data[0];
        const isPublic = userDoc && userDoc.identity === 'public';
        const tp = userDoc && userDoc.travelProfile;
        if (!isPublic && (budget === '极限特种兵' || budget === '学生穷游')) {
          campusNotes.push('学生穷游偏好：优先推荐高校高铁可达、学生证半价/免票景区多、青旅与平价小吃密集的城市');
        }
        if (tp && typeof tp === 'object') {
          if (!isPublic && tp.hasStudentId === true && campusNotes.length === 0) {
            campusNotes.push('学生友好偏好：优先推荐对学生证半价或免票友好的高性价比城市');
          }
          if (tp.campusCity && String(tp.campusCity).trim()) {
            campusNotes.push(
              `${isPublic ? '常住出发城市' : '出发高校所在城市'}「${String(tp.campusCity).trim()}」`
            );
          }
          if (!isPublic && tp.dormCurfew && tp.dormCurfew !== 'none') {
            campusNotes.push(`宿舍门禁「${String(tp.dormCurfew)}」，兼顾日间便利往返节奏`);
          }
          if (!isPublic && tp.companion === 'roommates') {
            campusNotes.push('同行为室友/宿舍结伴（适合 AA 平摊与夜宵聚餐）');
          } else if (!isPublic && tp.companion === 'club') {
            campusNotes.push('同行为社团/班级团建（适合集体破冰与交通集中）');
          }
        }
      } catch (prefErr) {
        console.warn('[blindbox] 校园偏好读取失败，忽略注入:', prefErr.message);
      }
      if (campusNotes.length > 0) {
        campusBlindboxNote = `校园出行补充约束：${campusNotes.join('；')}。`;
      }
      const json = await callLLM({
        action: 'blindbox',
        userCloud,
        system: SYSTEM_BASE,
        temperature: 1.0,
        user: `请给出 3 个真实存在的候选目的地（彼此风格差异大）。约束：预算档位「${budget}」，时长 ${days} 天，偏好季节「${season}」，出发城市「${departure || '不限'}」，排除项：${(excludes || []).join('、') || '无'}。${campusBlindboxNote}输出 JSON：{"candidates":[{"city":"城市名","teaser":"60字以内悬念文案，不直接点名地标","highlights":["玩法1","玩法2","玩法3"]}]}`,
        validate: validateBlindbox
      });
      const candidates = json.candidates || json.cities || [];
      const doc = {
        _openid: OPENID,
        drawKey,
        constraints: { budget, days, season, departure, excludes: excludes || [] },
        candidates,
        chosenIndex: Math.floor(Math.random() * candidates.length),
        revealed: false,
        createdAt: now()
      };
      const added = await blindboxesCol.add({ data: doc });
      // 只回 ID 与数量，密封
      return {
        code: 0,
        message: 'ok',
        data: { blindboxId: added._id, candidateCount: candidates.length }
      };
    }

    // ================= 盲盒揭晓（只能开自己的盒子） =================
    if (action === 'reveal') {
      const res = await blindboxesCol.doc(payload.blindboxId).get();
      const box = res.data;
      if (!box) throw new Error('盲盒不存在');
      // 密封性：归属校验，非本人不可揭晓
      if (box._openid !== OPENID) throw new Error('只能打开自己的盲盒');
      if (!box.revealed) {
        await blindboxesCol.doc(payload.blindboxId).update({ data: { revealed: true } });
        box.revealed = true;
      }
      const chosen = box.candidates[box.chosenIndex];
      if (!chosen) throw new Error('盲盒数据异常');
      // R5-M2 记录续开：揭晓页不依赖路由参数，constraints 随返回体回填
      return { code: 0, message: 'ok', data: { _id: box._id, ...chosen, constraints: box.constraints || null } };
    }

    // ================= 盲盒记录档案（全部：待开启严格密封，已揭晓返回结果 + 今日剩余次数） =================
    if (action === 'myBlindboxes') {
      const [res, todayUsed] = await Promise.all([
        blindboxesCol
          .where({ _openid: OPENID })
          .orderBy('createdAt', 'desc')
          .limit(30)
          .get(),
        countTodayUsage(OPENID, 'blindbox')
      ]);
      const todayLimit = QUOTA_LIMITS.blindbox;
      const todayRemaining = Math.max(0, todayLimit - todayUsed);
      const list = (res.data || []).map((b) => {
        const revealed = b.revealed === true;
        const item = {
          _id: b._id,
          constraints: b.constraints || null,
          candidateCount: (b.candidates || []).length,
          revealed,
          createdAt: b.createdAt
        };
        if (revealed && Array.isArray(b.candidates)) {
          const chosen = b.candidates[b.chosenIndex];
          if (chosen && chosen.city) {
            item.chosen = {
              city: String(chosen.city),
              teaser: String(chosen.teaser || ''),
              highlights: Array.isArray(chosen.highlights) ? chosen.highlights.slice(0, 3).map(String) : []
            };
          }
        }
        return item;
      });
      return {
        code: 0,
        message: 'ok',
        data: { list, todayUsed, todayLimit, todayRemaining }
      };
    }

    // ================= R5-M2 盲盒分享小程序码（wxacode.getUnlimited，失败降级为无码分享卡） =================
    if (action === 'wxacode') {
      try {
        const res = await cloud.openapi.wxacode.getUnlimited({
          scene: 'from=blindbox',
          page: 'pages/blindbox/draw',
          checkPath: false,
          width: 280
        });
        const buffer = res && (res.buffer || res.data);
        if (!buffer) throw new Error('小程序码数据为空');
        return { code: 0, message: 'ok', data: { base64: Buffer.from(buffer).toString('base64') } };
      } catch (qrErr) {
        console.error('[wxacode] 小程序码生成失败:', qrErr.message || qrErr);
        return { code: 1, message: '小程序码生成失败', data: null };
      }
    }

    // ================= 攻略生成（坐标 + 搭子偏好 + 天气注入） =================
    if (action === 'guide') {
      // R5-M1 限频预检：guide 与 guideRefine 合计每日 30 次
      const denied = await precheckQuota(OPENID, 'guide');
      if (denied) return { code: 1, message: denied, data: null };
      const { destination, days, preferences, budget, memberTags, weatherBrief } = payload;
      const json = await callLLM({
        action: 'guide',
        userCloud,
        system: SYSTEM_BASE,
        temperature: 0.4,
        user: `目的地「${destination}」，${days} 天，偏好：${(preferences || []).join('、') || '不限'}，预算档位「${budget}」。${
          Array.isArray(memberTags) && memberTags.length
            ? `同行搭子兴趣标签：${memberTags.join('、')}（请让点位覆盖多数人的兴趣，兼顾冷门出片点）。`
            : ''
        }${
          weatherBrief
            ? `出发时段天气参考：${weatherBrief}（若为雨天，请增加室内/备选点位并在 weatherNote 说明）。`
            : ''
        }按天×时段输出结构化攻略。timeSlot 仅可为 morning/afternoon/evening；type 仅可为 sight/food/transport/hotel。每个 item 需给出 poiQuery（用于地图搜索的「点位名 城市」短语）与尽力而为的 lat/lng（不确定则省略，禁止编造精确坐标）。输出 JSON：{"days":[{"dayIndex":1,"weatherNote":"30字内当日天气/节奏贴士，无天气参考则给节奏建议","slots":[{"timeSlot":"morning","items":[{"poiName":"点位名","type":"sight","estMinutes":120,"costEstimate":"约x元或免费","note":"20字内贴士","poiQuery":"点位名 ${destination}","lat":25.69,"lng":100.16}]}]}],"budgetSummary":"人均预算汇总一句话","tips":["贴士1","贴士2","贴士3"]}`,
        validate: validateGuide
      });
      return { code: 0, message: 'ok', data: json };
    }

    // ================= 攻略追问再生成（保留未涉及部分，重生成涉及部分） =================
    if (action === 'guideRefine') {
      // R5-M1 限频预检：guideRefine 归一化为 guide 计数（合计每日 30 次）
      const denied = await precheckQuota(OPENID, 'guideRefine');
      if (denied) return { code: 1, message: denied, data: null };
      const { previousGuide, directive, destination } = payload;
      if (!previousGuide || !directive) throw new Error('参数不完整');
      const json = await callLLM({
        action: 'guideRefine',
        userCloud,
        system: SYSTEM_BASE,
        temperature: 0.8,
        maxTokens: 4096,
        user: `这是用户当前的一版${destination ? `${destination}` : ''}旅行攻略 JSON：\n${JSON.stringify(
          previousGuide
        )}\n请根据修改指令「${directive}」调整攻略：保留未涉及的部分，只改需要改的天/时段/点位。输出与原攻略完全一致的 JSON schema（days[].weatherNote/slots[].items[].poiName/poiQuery/lat/lng/type/estMinutes/costEstimate/note + budgetSummary + tips）。lat/lng 尽力保留原值，改动后的点位可省略坐标等待地图校验。`,
        validate: validateGuide
      });
      return { code: 0, message: 'ok', data: json };
    }

    // ================= 照片故事（生成即落库，覆盖式） =================
    if (action === 'story') {
      // R5-M1 限频预检：超限直接拒绝（不进入 LLM 流程，也不写 ai_usage）
      const denied = await precheckQuota(OPENID, 'story');
      if (denied) return { code: 1, message: denied, data: null };
      const tripId = payload.tripId;
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      const cks = await checkinsCol
        .where({ tripId })
        .orderBy('checkedAt', 'asc')
        .limit(100)
        .get();
      // 内容安全（T5.4）：hidden 打卡跳过，photoReview.rejected 照片剔除后再组装故事
      const checkins = cks.data
        .filter((c) => c.hidden !== true)
        .map((c) => {
          const cleaned = stripRejectedPhotos(c);
          return { ...c, photos: cleaned.photos, photoUrls: cleaned.photoUrls };
        });
      if (checkins.length === 0) throw new Error('暂无打卡记录，无法生成故事');

      // 按自然日聚合上下文（照片只传 URL 引用）
      const byDay = {};
      for (const c of checkins) {
        const date = c.checkedAt.slice(0, 10);
        (byDay[date] = byDay[date] || []).push(c);
      }
      const days = Object.keys(byDay).sort();
      const context = days
        .map((date, i) => {
          const list = byDay[date];
          const pois = [...new Set(list.map((c) => c.poiName))].join('、');
          const notes = list.map((c) => c.note).filter(Boolean).join('；');
          return `第${i + 1}日(${date})：去过 ${pois}${notes ? `；备注：${notes}` : ''}`;
        })
        .join('\n');

      const json = await callLLM({
        action: 'story',
        userCloud,
        system: SYSTEM_BASE,
        temperature: 0.8,
        user: `以下是一次出行「${trip.title}」（${trip.destination.city}）的打卡流水，按天写旅行故事章节，每章 80-150 字、第二人称、温柔手账风。\n${context}\n输出 JSON：{"chapters":[{"dayIndex":1,"date":"${days[0]}","title":"章节标题","content":"80-150字"}]}`,
        validate: validateStory
      });

      // 组装章节：photoFileIds/photoUrls/locationNames 由本地打卡数据回填
      const chapters = (json.chapters || []).map((ch, i) => {
        const date = days[Math.min(i, days.length - 1)];
        const list = byDay[date] || [];
        return {
          dayIndex: ch.dayIndex || i + 1,
          date: ch.date || date,
          title: ch.title,
          content: ch.content,
          photoFileIds: list.flatMap((c) => c.photos || []).slice(0, 9),
          photoUrls: list.flatMap((c) => c.photoUrls || []).slice(0, 9),
          locationNames: [...new Set(list.map((c) => c.poiName))]
        };
      });

      const story = {
        tripId,
        chapters,
        model: LLM_MODEL,
        createdAt: now()
      };
      // 覆盖式：按 tripId upsert
      const exist = await storiesCol.where({ tripId }).limit(1).get();
      if (exist.data.length > 0) {
        await storiesCol.doc(exist.data[0]._id).update({ data: story });
        story._id = exist.data[0]._id;
      } else {
        const added = await storiesCol.add({ data: story });
        story._id = added._id;
      }
      return { code: 0, message: 'ok', data: story };
    }

    // ================= 短视频素材包（生成即落库，覆盖式） =================
    if (action === 'videopack') {
      // R5-M1 限频预检：超限直接拒绝（不进入 LLM 流程，也不写 ai_usage）
      const denied = await precheckQuota(OPENID, 'videopack');
      if (denied) return { code: 1, message: denied, data: null };
      const tripId = payload.tripId;
      const template = payload.durationTemplate || '30s';
      const tripRes = await tripsCol.doc(tripId).get();
      const trip = tripRes.data;
      if (!trip) throw new Error('出行不存在');
      const cks = await checkinsCol
        .where({ tripId })
        .orderBy('checkedAt', 'asc')
        .limit(100)
        .get();
      // 内容安全（T5.4）：hidden 打卡跳过，photoReview.rejected 照片剔除后再组装素材包
      const visibleCheckins = cks.data
        .filter((c) => c.hidden !== true)
        .map((c) => {
          const cleaned = stripRejectedPhotos(c);
          return { ...c, photos: cleaned.photos, photoUrls: cleaned.photoUrls };
        });
      const photos = [];
      for (const c of visibleCheckins) {
        (c.photos || []).forEach((f, i) => {
          photos.push({
            ref: f,
            url: (c.photoUrls || [])[i] || '',
            poi: c.poiName,
            time: c.checkedAt
          });
        });
      }
      if (photos.length < 5) throw new Error('照片不足 5 张，先多打卡几张吧');

      const photoList = photos
        .map((p, i) => `P${i}(poi:${p.poi})`)
        .join('，');
      const json = await callLLM({
        action: 'videopack',
        userCloud,
        system: SYSTEM_BASE,
        temperature: 0.6,
        user: `为出行「${trip.title}」（${trip.destination.city}）编排 ${template} 短视频分镜（10-16 镜，总时长 25-35s）。可用照片：${photoList}。输出 JSON：{"storyboard":[{"shotId":"s1","photoRef":"P0","durationSec":2,"caption":"10字内字幕","transition":"叠化|闪切|运镜|定格开场|定格结尾","filter":"复古胶片|暖阳|清透|对比"}],"bgm":{"mood":"风格","bpm":"区间","styleTags":["标签"],"tracks":["选曲方向1","选曲方向2","选曲方向3"]},"script":{"open":"开场文案","ending":"结尾文案"}}。photoRef 必须引用 P 编号。`,
        validate: validateVideopack
      });

      // photoRef → 真实 fileID / url
      const storyboard = (json.storyboard || []).map((s, i) => {
        const idx = parseInt(String(s.photoRef).replace(/^P/i, ''), 10) || i;
        const photo = photos[idx] || photos[i] || {};
        return { ...s, photoRef: photo.ref || '', photoUrl: photo.url || '' };
      });

      const pack = {
        tripId,
        durationTemplate: template,
        storyboard,
        bgm: json.bgm,
        script: json.script,
        createdAt: now()
      };
      const exist = await videopacksCol.where({ tripId }).limit(1).get();
      if (exist.data.length > 0) {
        await videopacksCol.doc(exist.data[0]._id).update({ data: pack });
        pack._id = exist.data[0]._id;
      } else {
        const added = await videopacksCol.add({ data: pack });
        pack._id = added._id;
      }
      return { code: 0, message: 'ok', data: pack };
    }

    // ================= 雨天 Plan B（行程点室内替换建议） =================
    if (action === 'planB') {
      const { tripId, forecast, itineraryBrief, destination } = payload;
      if (!tripId || !forecast || !Array.isArray(itineraryBrief) || itineraryBrief.length === 0) {
        throw new Error('参数不完整');
      }
      const json = await callLLM({
        action: 'planB',
        userCloud,
        system: SYSTEM_BASE,
        temperature: 0.6,
        maxTokens: 2048,
        user: `目的地「${destination || ''}」，出行日天气预报：「${forecast.text} ${forecast.tempMin}~${forecast.tempMax}°」。原行程点位：${itineraryBrief.join('；')}。请挑出最不适合雨天的户外点位，各给一个真实存在的室内/避雨替代点位（博物馆/室内市集/温泉/体验馆等），最多 5 条。输出 JSON：{"suggestions":[{"dayIndex":1,"timeSlot":"afternoon","seq":0,"originalPoi":"原点位","suggestPoi":"替代点位","reason":"30字内替换理由","poiQuery":"替代点位 ${destination || ''}","lat":25.69,"lng":100.16}]}`,
        validate: validatePlanB
      });
      const suggestions = (json.suggestions || json.results || []).slice(0, 5);
      const doc = {
        tripId,
        forecast,
        suggestions,
        createdAt: now()
      };
      const added = await planbCol.add({ data: doc });
      return { code: 0, message: 'ok', data: { ...doc, _id: added._id } };
    }

    // ================= R5-M1 用量限频查询（端侧协作式预检；超限 code:1 + 场景文案） =================
    if (action === 'checkQuota') {
      const norm = normalizeQuotaAction(payload.action);
      const limit = QUOTA_LIMITS[norm];
      if (!limit) return { code: 1, message: `不限频或未知 action: ${payload.action}`, data: null };
      const used = await countTodayUsage(OPENID, norm);
      const remaining = Math.max(0, limit - used);
      if (remaining <= 0) {
        return { code: 1, message: QUOTA_MESSAGES[norm], data: null };
      }
      return { code: 0, message: 'ok', data: { allowed: true, remaining } };
    }

    // ================= R5-M1 端侧用量上报（协作式记账：白名单清洗；上报失败由调用方兜底，不影响业务） =================
    if (action === 'logUsage') {
      const known = ['recommend', 'blindbox', 'guide', 'guideRefine', 'story', 'videopack', 'planB', 'import', 'ocr'];
      if (!known.includes(payload.action)) {
        return { code: 1, message: `未知 action: ${payload.action}`, data: null };
      }
      const doc = {
        _openid: OPENID,
        channel: 'client',
        action: normalizeQuotaAction(payload.action),
        ok: payload.ok === true,
        createdAt: now()
      };
      const attempts = toCappedInt(payload.attempts, 20);
      doc.attempts = attempts != null && attempts > 0 ? attempts : 1;
      if (typeof payload.model === 'string' && payload.model.trim()) {
        doc.model = payload.model.trim().slice(0, 64);
      }
      const latencyMs = toCappedInt(payload.latencyMs, 10 * 60 * 1000);
      if (latencyMs != null) doc.latencyMs = latencyMs;
      if (doc.ok) {
        const pt = toCappedInt(payload.promptTokens, 1000000);
        const ct = toCappedInt(payload.completionTokens, 1000000);
        if (pt != null && ct != null) {
          doc.promptTokens = pt;
          doc.completionTokens = ct;
          // 单价表只在服务端：按端侧上报的 model 与 token 用量重算，不信任端侧报价
          doc.estimatedCost = estimateCost(doc.model, pt, ct);
        } else {
          const ec = toCappedInt(payload.estimatedCost, 100000);
          if (ec != null) doc.estimatedCost = ec;
        }
      }
      await aiUsageCol.add({ data: doc });
      return { code: 0, message: 'ok', data: null };
    }

    // ================= R5-M2 §5.9 极简管理页：AI 用量聚合（仅管理员，纯读） =================
    if (action === 'usageSummary') {
      if (!process.env.ADMIN_OPENID || OPENID !== process.env.ADMIN_OPENID) {
        return { code: 403, message: '无权限', data: null };
      }
      const days = payload.days === 7 ? 7 : 1;
      // 北京时间窗口：含今日共 N 个自然日，起点为 N 天前当日零点。
      // 复用 beijingDayStartIso（UTC-Z 定长 ISO），字典序 gte 比较跨日/跨月均正确
      const windowStartIso = new Date(
        new Date(beijingDayStartIso()).getTime() - (days - 1) * 24 * 3600 * 1000
      ).toISOString();
      const res = await aiUsageCol
        .where({ createdAt: _.gte(windowStartIso) })
        .orderBy('createdAt', 'desc')
        .limit(500)
        .get();
      const docs = res.data || [];
      let okCount = 0;
      let costFen = 0;
      const actionMap = {};
      const userMap = {};
      for (const d of docs) {
        const cost = Number(d.estimatedCost) || 0;
        costFen += cost;
        if (d.ok === true) okCount++;
        const a =
          actionMap[d.action] ||
          (actionMap[d.action] = { action: d.action || 'unknown', count: 0, costFen: 0 });
        a.count++;
        a.costFen += cost;
        const uid = d._openid || '';
        const u =
          userMap[uid] ||
          (userMap[uid] = { openidMasked: String(uid).slice(-4) || '****', count: 0, costFen: 0 });
        u.count++;
        u.costFen += cost;
      }
      const byAction = Object.values(actionMap)
        .sort((x, y) => y.count - x.count)
        .slice(0, 8);
      const topUsers = Object.values(userMap)
        .sort((x, y) => y.count - x.count)
        .slice(0, 10);
      const data = {
        days,
        calls: docs.length,
        okCount,
        failCount: docs.length - okCount,
        costFen,
        byAction,
        topUsers
      };
      // 日预算（分）：环境变量配置时下发，管理页对「今日」口径做超预算标红（R5 §5.9）
      const budgetFen = Number(process.env.AI_DAILY_BUDGET_FEN);
      if (Number.isFinite(budgetFen) && budgetFen > 0) {
        data.budgetFen = Math.round(budgetFen);
      }
      return { code: 0, message: 'ok', data };
    }

    return { code: 1, message: `未知 action: ${action}`, data: null };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
