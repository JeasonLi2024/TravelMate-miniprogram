// ============================================
// 端侧 AI 客户端（CloudBase AI · wx.cloud.extend.AI）
// 设计：LLM 调用走小程序端（规避云函数 60s 上限）；
// 天气/坐标数据由端侧预取后注入 prompt（实测小程序 SDK generateText
// 不支持 tools/maxSteps 参数——返回 {error} 而非抛错，故不走工具调用）；
// H5 端走 mock（与 data/ai.ts 共用构造逻辑）
// ============================================
import Taro from '@tarojs/taro';
import { weatherApi } from './api';
import { callFunction } from './cloud';
import { fetchCityDistricts, poiSearch } from '../utils/poisearch';
import { buildCandidatePool, poolFind, poolPickAlternatives, type CandidatePool } from '../utils/candidatePool';
import { runGeoCheck } from '../utils/geoCheck';
import { haversineDistance } from '../utils/geo';
import { SEGMENT_MODE_RULES, CANDIDATE_POOL_RULES } from '../utils/constants';
import { buildCampusPromptNote, type CampusPromptProfile } from '../utils/campusPrompt';
import { buildGuide, refineGuideMock, buildPlanBMock } from '@/data/ai';
import type {
  CityGeoContext,
  GuideData,
  GuideDay,
  GuideItem,
  PlanBPlan,
  PlanBSuggestion,
  SearchCandidate,
  TravelStyle
} from '@/types';

export { buildCampusPromptNote, type CampusPromptProfile };

const isWeapp = process.env.TARO_ENV === 'weapp';
/** 体验模型（免 key，控制台开通 AI 服务后可用；可用 env 无法注入端侧，常量按需调整） */
const AI_MODEL = 'deepseek-v4.1-flash';
/** B2-7：429/空响应备选模型（官方口径：不同模型资源池相互独立，换池重试可绕开并发限制） */
const AI_MODEL_FALLBACK = 'hy4-flash';
const AI_TIMEOUT_MS = 90000;

type ThinkingMode = 'disabled' | 'low' | 'none';
const THINKING_MODES: ThinkingMode[] = ['disabled', 'low', 'none'];
const THINKING_PARAM_ERR_RE = /AI_MODEL_PARAM_INVALID|param|thinking|unsupported/i;
const STREAM_UNSUPPORTED_RE = /STREAM_UNSUPPORTED|streamText.*not.*function|not supported.*stream/i;
const TIMEOUT_OR_499_RE = /499|REQUEST_CANCELED|超时|timeout/i;

/** 多模态消息内容片段（OpenAI 风格；R5-M3 spike 实测 generateText 支持 image_url 数组，仅收 https 链接） */
type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

/** 提取 LLM 文本中的 JSON（兼容 ```json 包裹） */
function extractJson(text: string): any {
  const cleaned = String(text)
    .replace(/^```(json)?/gim, '')
    .replace(/```$/gim, '')
    .trim();
  const start = cleaned.search(/[[{]/);
  const end = Math.max(cleaned.lastIndexOf(']'), cleaned.lastIndexOf('}'));
  if (start < 0 || end < 0) throw new Error('AI 未返回 JSON');
  return JSON.parse(cleaned.slice(start, end + 1));
}

/** 端侧模型实例（wx.cloud.extend.AI；Taro 类型定义尚未覆盖 extend.AI） */
function createModel(): any {
  const cloud: any = isWeapp ? (Taro as any).cloud : null;
  if (!cloud || !cloud.extend || !cloud.extend.AI) {
    throw new Error('端侧 AI 不可用（需基础库 ≥3.15.1 并开通云开发 AI 服务）');
  }
  return cloud.extend.AI.createModel('cloudbase');
}

/** 预取城市未来 3 天天气简述（端侧注入 prompt，替代模型工具调用） */
async function fetchWeatherBrief(city: string): Promise<string> {
  try {
    const f = await weatherApi.getForecast({ name: city || undefined });
    return (
      (f.days || [])
        .map((d) => `${d.date}:${d.text} ${d.tempMin}~${d.tempMax}°`)
        .join('；') || ''
    );
  } catch (e) {
    return '';
  }
}

/** 非 Error 拒绝归一化（SDK 可能以 {errCode,errMsg} 等普通对象 reject） */
function normalizeErr(e: any): Error {
  const msg =
    e?.message ||
    e?.errMsg ||
    (typeof e === 'object' && e !== null ? JSON.stringify(e).slice(0, 200) : String(e));
  return new Error(String(msg || '未知错误'));
}

// ============================================
// R5 §6.1/§6.2 图片输入前置：本地临时文件 → 云存储 fileID → https 临时 URL
// spike 结论：模型 image_url 只收 https，fileID 必须换链；H5 无云存储 → 返回 []（调用方降级）
// ============================================

export async function uploadImagesToUrls(tempFilePaths: string[]): Promise<string[]> {
  if (!isWeapp) return [];
  const paths = (tempFilePaths || []).filter((p) => typeof p === 'string' && !!p);
  if (paths.length === 0) return [];
  const cloud: any = (Taro as any).cloud;
  if (
    !cloud ||
    typeof cloud.uploadFile !== 'function' ||
    typeof cloud.getTempFileURL !== 'function'
  ) {
    throw new Error('云存储不可用，无法上传截图');
  }
  const fileIds: string[] = [];
  for (let i = 0; i < paths.length; i++) {
    const extMatch = /\.([A-Za-z0-9]{1,5})$/.exec(paths[i]);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
    try {
      const upRes = await cloud.uploadFile({
        cloudPath: `ai-upload/${Date.now()}_${i}_${Math.floor(Math.random() * 1000000)}.${ext}`,
        filePath: paths[i]
      });
      if (!upRes || !upRes.fileID) throw new Error('上传结果缺少 fileID');
      fileIds.push(upRes.fileID as string);
    } catch (e: any) {
      throw new Error(`第 ${i + 1} 张截图上传失败：${String(e?.message || e).slice(0, 80)}`);
    }
  }
  try {
    const urlRes = await cloud.getTempFileURL({ fileList: fileIds });
    const list: any[] = (urlRes && urlRes.fileList) || [];
    const urls = fileIds
      .map((id) => list.find((f: any) => f && f.fileID === id))
      .map((f: any) => (f && f.tempFileURL) || '')
      .filter((u) => typeof u === 'string' && u.indexOf('https://') === 0);
    if (urls.length !== fileIds.length) {
      throw new Error('临时链接获取不完整');
    }
    return urls;
  } catch (e: any) {
    throw new Error(`截图临时链接获取失败：${String(e?.message || e).slice(0, 80)}`);
  }
}

// ============================================
// R5-M1 用量审计与协作式限频（spec N4：端侧限频是成本控制而非安全边界）：
// 生成前 ai.checkQuota 预检（超限 code:1 → callFunction 抛 Error(场景文案)，页面 catch toast）；
// 生成后 ai.logUsage 异步上报一条（fire-and-forget，失败只告警，不影响生成结果）。
// ============================================

/** 服务端超限场景文案（与 ai 云函数 QUOTA_MESSAGES 对齐；用于区分「超限拒绝」与「预检链路故障」） */
const QUOTA_DENIED_TEXTS = [
  '今天的推荐次数用完了，明天再来',
  '今天的 3 次手气用完了',
  '今天的故事生成次数用完了，明天再来',
  '今天的素材包生成次数用完了，明天再来',
  '今天的攻略生成次数用完了，明天再来',
  '今天的导入次数用完了，明天再来',
  '今天的识别次数用完了，明天再来'
];

/** 限频预检：超限（code:1）向上抛 Error(场景文案) 由页面 catch toast；预检链路故障静默放行（不阻断核心流程，AGENTS 1.8） */
async function precheckQuota(action: 'guide' | 'guideRefine' | 'import' | 'ocr'): Promise<void> {
  try {
    await callFunction('ai', { action: 'checkQuota', payload: { action } });
  } catch (e: any) {
    const msg = String(e?.message || '');
    if (QUOTA_DENIED_TEXTS.includes(msg)) {
      throw e instanceof Error ? e : new Error(msg);
    }
    console.warn('[checkQuota] 预检失败，放行（协作式限频）:', msg || String(e));
  }
}

/** 一次动作内的端侧 token 用量累计（aiGuide 会发起多次 generateText，合计后按动作上报一条） */
let usageAcc: { prompt: number; completion: number } | null = null;
/** 最近一次实际使用的模型（429 换备选模型后仍准确） */
let lastClientModel = AI_MODEL;

/** 从 generateText 结果提取 usage 并累计（兼容 {prompt_tokens} / {promptTokens} 两种命名） */
function accModelUsage(result: any): void {
  if (!usageAcc) return;
  const u = result && result.usage;
  if (!u) return;
  const pt = Number(u.prompt_tokens != null ? u.prompt_tokens : u.promptTokens);
  const ct = Number(u.completion_tokens != null ? u.completion_tokens : u.completionTokens);
  if (Number.isFinite(pt) && pt >= 0) usageAcc.prompt += pt;
  if (Number.isFinite(ct) && ct >= 0) usageAcc.completion += ct;
}

/** fire-and-forget 上报端侧用量：失败只 console.warn，绝不影响生成结果（estimatedCost 由服务端按 MODEL_PRICES 重算） */
function logClientUsage(base: {
  action: 'guide' | 'guideRefine' | 'planB' | 'import' | 'ocr';
  ok: boolean;
  latencyMs: number;
}): void {
  try {
    const payload: Record<string, any> = { ...base, attempts: 1, model: lastClientModel || AI_MODEL };
    if (usageAcc && usageAcc.prompt > 0 && usageAcc.completion > 0) {
      payload.promptTokens = usageAcc.prompt;
      payload.completionTokens = usageAcc.completion;
    }
    callFunction('ai', { action: 'logUsage', payload }).catch((e: any) =>
      console.warn('[logUsage] 端侧用量上报失败:', e?.message || String(e))
    );
  } catch (e: any) {
    console.warn('[logUsage] 端侧用量上报异常:', e?.message || String(e));
  }
}

/** 带 timer 清理的超时包装（避免 Promise.race 挂起或定时器泄漏） */
function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<T>((_, rej) => {
    timer = setTimeout(() => rej(new Error(message)), ms);
  });
  return Promise.race([promise, timeoutPromise]).then(
    (val) => {
      if (timer !== null) clearTimeout(timer);
      return val;
    },
    (err) => {
      if (timer !== null) clearTimeout(timer);
      throw err;
    }
  );
}

/** 构造模型请求体（避免三元分支对象字面量，AGENTS 1.9） */
function buildChatRequestData(
  modelName: string,
  messages: ChatMessage[],
  thinkingMode: ThinkingMode
): Record<string, any> {
  const data: Record<string, any> = {
    model: modelName,
    messages
  };
  if (thinkingMode === 'disabled') {
    data.thinking = { type: 'disabled' };
  } else if (thinkingMode === 'low') {
    data.reasoning_effort = 'low';
  }
  return data;
}

/** 是否含非零 token 用量（防止空占位 chunk 提前拦截 res.usage） */
function hasValidUsage(u: any): boolean {
  if (!u || typeof u !== 'object') return false;
  const pt = Number(u.prompt_tokens != null ? u.prompt_tokens : u.promptTokens);
  const ct = Number(u.completion_tokens != null ? u.completion_tokens : u.completionTokens);
  return (Number.isFinite(pt) && pt > 0) || (Number.isFinite(ct) && ct > 0);
}

/** 提取异步迭代器（不使用 for await，规避 Taro/Babel 小程序编译兼容问题） */
function getAsyncIterator(
  stream: any
): { next: () => Promise<IteratorResult<any>>; return?: () => Promise<any> } | null {
  if (!stream) return null;
  const symAsync =
    typeof Symbol !== 'undefined' && (Symbol as any).asyncIterator
      ? (Symbol as any).asyncIterator
      : null;
  if (symAsync && typeof stream[symAsync] === 'function') {
    return stream[symAsync]();
  }
  if (typeof Symbol !== 'undefined' && typeof stream[Symbol.iterator] === 'function') {
    return stream[Symbol.iterator]();
  }
  if (typeof stream.next === 'function') {
    return stream;
  }
  if (typeof stream.getReader === 'function') {
    const reader = stream.getReader();
    return {
      next: () => reader.read(),
      return: () => reader.cancel()
    };
  }
  return null;
}

/** 是否为超时 / 网关取消 / 网络错误（外层不再重复叠加超时等待） */
function isTimeoutOrNetworkError(e: any): boolean {
  const msg = String(e?.message || e || '');
  return /499|REQUEST_CANCELED|超时|timeout|ECONNRESET|ENOTFOUND|ETIMEDOUT|network|request:fail|断网|网络/i.test(
    msg
  );
}

/** 提取流/响应 error 字段的文本 */
function formatAiErrorField(errField: any): string {
  const msg =
    typeof errField === 'string'
      ? errField
      : errField?.message || JSON.stringify(errField);
  return `AI 调用失败：${String(msg).slice(0, 120)}`;
}

/** 单次流式调用（含显式异步迭代器消费 SSE/对象/纯文本流，仅采集正式正文 delta.content） */
async function streamOnceWithMode(
  model: any,
  modelName: string,
  messages: ChatMessage[],
  thinkingMode: ThinkingMode
): Promise<string> {
  const state = { aborted: false, iter: null as { next: () => Promise<IteratorResult<any>>; return?: () => Promise<any> } | null };

  const task = (async () => {
    let res: any;
    try {
      res = await Promise.resolve().then(() =>
        model.streamText({ data: buildChatRequestData(modelName, messages, thinkingMode) })
      );
    } catch (e: any) {
      throw normalizeErr(e);
    }
    if (res && res.error) {
      throw new Error(formatAiErrorField(res.error));
    }
    let stream: any = null;
    let isTextOnlyStream = false;
    let streamName = 'none';
    if (res && res.eventStream) {
      stream = res.eventStream;
      streamName = 'eventStream';
    } else if (res && res.dataStream) {
      stream = res.dataStream;
      streamName = 'dataStream';
    } else if (res && res.textStream) {
      stream = res.textStream;
      isTextOnlyStream = true;
      streamName = 'textStream';
    }
    const iter = getAsyncIterator(stream);
    if (!iter) {
      throw new Error(`STREAM_UNSUPPORTED: 缺少可读流（${streamName}）`);
    }
    state.iter = iter;

    let content = '';
    let latestUsage: any = null;

    while (!state.aborted) {
      let step: IteratorResult<any>;
      try {
        step = await iter.next();
      } catch (e: any) {
        if (state.aborted) break;
        throw normalizeErr(e);
      }
      if (state.aborted || !step || step.done) break;
      const item = step.value;
      if (item == null) continue;

      if (isTextOnlyStream) {
        if (typeof item === 'string') {
          content += item;
        } else if (typeof item === 'object' && item.error) {
          throw new Error(formatAiErrorField(item.error));
        }
        continue;
      }

      let raw = item;
      let eventType = '';
      if (typeof item === 'object') {
        if (item.error) {
          throw new Error(formatAiErrorField(item.error));
        }
        if (typeof item.event === 'string') {
          eventType = item.event;
        }
        if ('data' in item) {
          raw = item.data;
        }
      }
      if (raw == null || raw === '') continue;

      let parsed: any = null;
      if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) continue;
        if (trimmed === '[DONE]') break;
        const payloadStr =
          trimmed.indexOf('data:') === 0 ? trimmed.slice(5).trim() : trimmed;
        if (payloadStr === '[DONE]') break;
        try {
          parsed = JSON.parse(payloadStr);
        } catch (parseErr) {
          if (eventType === 'error') {
            throw new Error(formatAiErrorField(payloadStr));
          }
          continue;
        }
      } else if (typeof raw === 'object') {
        parsed = raw;
      }

      if (!parsed || typeof parsed !== 'object') continue;
      if (parsed.error) {
        throw new Error(formatAiErrorField(parsed.error));
      }
      if (parsed.usage && hasValidUsage(parsed.usage)) {
        latestUsage = parsed.usage;
      }
      const delta = parsed.choices && parsed.choices[0] && parsed.choices[0].delta;
      // 仅提取正式正文 delta.content，不混入 reasoning_content
      if (delta && typeof delta.content === 'string' && delta.content) {
        content += delta.content;
      }
    }

    if (latestUsage) {
      accModelUsage({ usage: latestUsage });
    } else if (res && res.usage) {
      try {
        const resolvedUsage = await withTimeout(
          Promise.resolve(res.usage),
          2000,
          'usage 读取超时'
        );
        if (resolvedUsage && hasValidUsage(resolvedUsage)) {
          accModelUsage({ usage: resolvedUsage });
        }
      } catch (usageErr) {
        // usage 采集失败不影响正文返回
      }
    }

    lastClientModel = modelName;
    if (!content) {
      throw new Error(`AI 返回为空（stream: ${streamName}）`);
    }
    return content;
  })();

  try {
    return await withTimeout(task, AI_TIMEOUT_MS, 'AI 生成超时，请重试');
  } catch (e) {
    state.aborted = true;
    if (state.iter && typeof state.iter.return === 'function') {
      try {
        const ret = state.iter.return();
        if (ret && typeof ret.catch === 'function') {
          ret.catch(() => undefined);
        }
      } catch (closeErr) {
        // 忽略关闭异常
      }
    }
    throw e;
  }
}

/** 流式调用带思考参数兼容兜底：disabled -> reasoning_effort: 'low' -> 不传思考参数 */
async function streamWithThinkingFallback(
  model: any,
  modelName: string,
  messages: ChatMessage[]
): Promise<string> {
  let lastErr: any = null;
  for (let i = 0; i < THINKING_MODES.length; i++) {
    const mode = THINKING_MODES[i];
    try {
      return await streamOnceWithMode(model, modelName, messages, mode);
    } catch (e: any) {
      lastErr = e;
      const msg = String(e?.message || '');
      if (STREAM_UNSUPPORTED_RE.test(msg)) {
        throw e;
      }
      if (i < THINKING_MODES.length - 1 && THINKING_PARAM_ERR_RE.test(msg)) {
        const nextMode = THINKING_MODES[i + 1];
        console.warn(
          `[streamText] 模型 ${modelName} 不支持思考参数模式 ${mode}，降级为 ${nextMode} 重试:`,
          msg.slice(0, 120)
        );
        continue;
      }
      throw e;
    }
  }
  throw lastErr || new Error('AI 生成失败');
}

/** 非流式兜底调用（同样带思考参数兼容兜底） */
async function generateTextWithThinkingFallback(
  model: any,
  modelName: string,
  messages: ChatMessage[]
): Promise<string> {
  let lastErr: any = null;
  for (let i = 0; i < THINKING_MODES.length; i++) {
    const mode = THINKING_MODES[i];
    try {
      const reqPromise = Promise.resolve()
        .then(() => model.generateText(buildChatRequestData(modelName, messages, mode)))
        .catch(normalizeErr);
      const result: any = await withTimeout(reqPromise, AI_TIMEOUT_MS, 'AI 生成超时，请重试');
      if (result && result.error) {
        throw new Error(formatAiErrorField(result.error));
      }
      // R5-M1：提取 usage 累计 + 记录实际使用的模型（429 换备选后仍准确）
      accModelUsage(result);
      lastClientModel = modelName;
      const text =
        (result && result.text) ||
        (result &&
          result.choices &&
          result.choices[0] &&
          result.choices[0].message &&
          result.choices[0].message.content);
      if (!text) {
        throw new Error(
          `AI 返回为空（keys: ${result ? Object.keys(result).join(',') : 'null'}）`
        );
      }
      return text as string;
    } catch (e: any) {
      lastErr = e;
      const msg = String(e?.message || '');
      if (i < THINKING_MODES.length - 1 && THINKING_PARAM_ERR_RE.test(msg)) {
        const nextMode = THINKING_MODES[i + 1];
        console.warn(
          `[generateText] 模型 ${modelName} 不支持思考参数模式 ${mode}，降级为 ${nextMode} 重试:`,
          msg.slice(0, 120)
        );
        continue;
      }
      throw e;
    }
  }
  throw lastErr || new Error('AI 生成失败');
}

/** 端侧单次调用（优先 streamText 规避网关非流式 60s 硬超时，不可用时降级 generateText）
 * 实测：小程序端不支持 tools/maxSteps——传入会返回 {error:...}；
 * 裸响应形态 {choices,usage,...}（choices[0].message.content）；
 * node-sdk 封装形态为 {text,usage,messages}——两种都兼容
 */
async function generateWithModel(modelName: string, messages: ChatMessage[]): Promise<string> {
  const model = createModel();
  if (typeof model.streamText === 'function') {
    try {
      return await streamWithThinkingFallback(model, modelName, messages);
    } catch (e: any) {
      const msg = String(e?.message || '');
      if (!STREAM_UNSUPPORTED_RE.test(msg)) {
        throw e;
      }
      console.warn('[generateWithModel] streamText 不可用，降级 generateText:', msg.slice(0, 120));
    }
  }
  return await generateTextWithThinkingFallback(model, modelName, messages);
}

/** 端侧单次调用入口（B2-7）：429/EXCEED_CONCURRENT、空响应或单次超时/499 时换备选模型重试 1 次 */
async function generateOnce(messages: ChatMessage[]): Promise<string> {
  try {
    return await generateWithModel(AI_MODEL, messages);
  } catch (e: any) {
    const msg = String(e?.message || '');
    const is429 = /429|EXCEED_CONCURRENT/i.test(msg);
    const isTimeoutOr499 = TIMEOUT_OR_499_RE.test(msg);
    const isEmpty = msg.includes('AI 返回为空');
    if (is429 || isTimeoutOr499 || isEmpty) {
      let reason = '空响应';
      if (is429) {
        reason = '429/并发受限';
      } else if (isTimeoutOr499) {
        reason = '超时/499';
      }
      console.warn(
        `[generateOnce] ${reason}，换备选模型 ${AI_MODEL_FALLBACK} 重试 1 次`
      );
      return await generateWithModel(AI_MODEL_FALLBACK, messages);
    }
    throw e;
  }
}

function validateGuideJson(json: any): void {
  if (!json || !Array.isArray(json.days) || json.days.length === 0) {
    throw new Error('AI 未返回有效 days');
  }
  for (const d of json.days) {
    if (typeof d.dayIndex !== 'number' || !Array.isArray(d.slots)) {
      throw new Error('days 结构不完整');
    }
    for (const s of d.slots) {
      if (!s.timeSlot) throw new Error('timeSlot 缺失');
      for (const it of s.items || []) {
        if (!it.poiName) throw new Error('item 缺 poiName');
        if (typeof it.estMinutes !== 'number') {
          it.estMinutes = Number(it.estMinutes) || 60;
        }
      }
    }
  }
}

/** 分天并行的每日骨架（地理分区不重叠——避免并行后各天混玩全市） */
interface DaySkeleton {
  dayIndex: number;
  theme: string;
  area: string;
}
interface GuideSkeleton {
  dayThemes: DaySkeleton[];
  budgetSummary: string;
  tips: string[];
}

/** 区县表注入文本（名称｜距市中心直线公里｜核心/远郊） */
function geoDistrictsBlock(geo: CityGeoContext | null): string {
  if (!geo || geo.districts.length === 0) return '';
  const lines = geo.districts.map((d) => {
    const km = haversineDistance(d.lat, d.lng, geo.center.lat, geo.center.lng) / 1000;
    const remote = km > SEGMENT_MODE_RULES.coreDistrictKm;
    return `${d.name}｜${km.toFixed(0)}km｜${remote ? '远郊' : '核心'}`;
  });
  return `【区县表】（名称｜距市中心直线公里｜核心/远郊）\n${lines.join('\n')}`;
}

function styleText(style: TravelStyle): string {
  return style === 'self_drive'
    ? '自驾（点间移动以驾车为主）'
    : '非自驾（点间移动以步行/骑行/公交为主）';
}

// ============================================
// S8：候选池选点式生成（接地链路）
// 骨架与选点合并为 1 次调用（LLM 总次数保持 1 + N）；
// 提示词只允许输出池内 poiId，程序丢弃未知 ID、不足补齐、失败回退自由链路
// ============================================

interface DaySkeletonGrounded {
  dayIndex: number;
  theme: string;
  areaAdcode: string;
  poiIds: string[];
  indoorBackupPoiIds: string[];
}

/**
 * B2-3/F6：骨架提示词候选——按「区县×类别」分组各取前 perBucket 个（保持池顺序），
 * 全局均匀覆盖不挤掉小类别；骨架 token -40~60%。分日编排与 sanitize 补齐仍用全池。
 */
function skeletonCandidateBrief(pool: CandidatePool, perBucket: number): string {
  const groups = new Map<string, string[]>();
  for (const c of pool.candidates) {
    const key = `${c.district || c.adcode || ''}|${(c.category || '').split(':')[0] || '未分类'}`;
    let arr = groups.get(key);
    if (!arr) {
      arr = [];
      groups.set(key, arr);
    }
    if (arr.length < perBucket) {
      arr.push(
        `${c.id}|${c.title}|${(c.category || '').split(':')[0] || '未分类'}|${c.district || ''}`
      );
    }
  }
  return [...groups.values()].flat().join('\n');
}

/** 接地骨架 sanitize：未知 ID 丢弃、每日 <3 补齐、areaAdcode 校验；返回空数组表示需要重试/回退 */
function sanitizeGroundedSkeleton(
  json: any,
  pool: CandidatePool,
  geo: CityGeoContext
): { themes: DaySkeletonGrounded[]; dropped: number } {
  const raw = Array.isArray(json?.dayThemes) ? json.dayThemes : [];
  const themes: DaySkeletonGrounded[] = [];
  let dropped = 0;
  const used = new Set<string>();
  for (const t of raw) {
    const poiIds = (Array.isArray(t?.poiIds) ? t.poiIds : [])
      .map(String)
      .filter((id) => {
        if (poolFind(pool, id)) return true;
        dropped += 1;
        return false;
      });
    // 每日 <3：同区县同类候选按池顺序补齐（未被任何天使用）
    const areaName = String(t?.areaAdcode || '');
    if (poiIds.length < 3) {
      const districtName =
        geo.districts.find((d) => d.adcode === areaName)?.name || '';
      const fill = pool.candidates.filter(
        (c) =>
          !poiIds.includes(c.id) &&
          !used.has(c.id) &&
          (c.adcode === areaName || (districtName && c.district === districtName))
      );
      while (poiIds.length < 3 && fill.length) {
        poiIds.push(fill.shift()!.id);
      }
    }
    if (poiIds.length === 0) continue;
    poiIds.forEach((id) => used.add(id));
    themes.push({
      dayIndex: Number(t?.dayIndex) || themes.length + 1,
      theme: String(t?.theme || '行程'),
      areaAdcode: String(t?.areaAdcode || ''),
      poiIds,
      indoorBackupPoiIds: (Array.isArray(t?.indoorBackupPoiIds) ? t.indoorBackupPoiIds : [])
        .map(String)
        .filter((id) => !!poolFind(pool, id))
        .slice(0, 3)
    });
  }
  return { themes, dropped };
}

/** S8 ①骨架与选点（1 次 LLM）：提示词只允许输出池内 poiId */
async function generateGroundedSkeleton(
  payload: {
    destination: string;
    days: number;
    preferences: string[];
    budget: string;
    memberTags?: string[];
    campusProfile?: CampusPromptProfile;
  },
  weatherBrief: string,
  style: TravelStyle,
  geo: CityGeoContext,
  pool: CandidatePool
): Promise<{ themes: DaySkeletonGrounded[]; budgetSummary: string; tips: string[] }> {
  const { days } = payload;
  // B2-6：稳定内容前置（区县表+候选池+规则紧跟 system），动态内容（偏好/天气）挪后缀——
  // DeepSeek 系厂商侧自动硬盘缓存按字节前缀命中，同城市跨会话生成可吃到区县表+候选池大块缓存
  const briefLines = skeletonCandidateBrief(pool, CANDIDATE_POOL_RULES.skeletonPerBucket);
  const campusNote = buildCampusPromptNote(payload.budget, payload.campusProfile);
  const base = `【区县表】\n${geoDistrictsBlock(geo)}
【候选点位】每行：poiId | 名称 | 分类 | 区县（只能从这些点位中选择，不得编造）\n${briefLines}
【规则】
1. 每天安排在一个区县内，或中心点相距不超过 15 公里（自驾 40 公里）的相邻区县
2. 非自驾不要安排远郊区县，除非整天都在该区县
3. 每天选 4 到 6 个点位，覆盖多数人的兴趣，景点与餐食交错
4. 各天的区域尽量不重复
【需求】目的地「${payload.destination}」，偏好：${payload.preferences.join('、') || '不限'}，预算档位「${payload.budget}」。${
    payload.memberTags && payload.memberTags.length
      ? `同行搭子兴趣标签：${payload.memberTags.join('、')}（点位需覆盖多数人兴趣）。`
      : ''
  }${campusNote ? `\n${campusNote}` : ''}
出行方式：${styleText(style)}
【天气】未来 3 天天气：${weatherBrief || '暂无数据（请安排室内外均衡点位）'}
只输出合法 JSON：
{"dayThemes":[{"dayIndex":1,"theme":"主题","areaAdcode":"区县adcode","poiIds":["候选池内的id"],"indoorBackupPoiIds":["雨天备用id"]}],"budgetSummary":"人均预算一句话","tips":["1","2","3"]}`;

  let feedback = '';
  let lastErr: any = null;
  for (let attempt = 0; attempt <= CANDIDATE_POOL_RULES.retries; attempt++) {
    const user = feedback
      ? `${base}\n【上次输出问题】${feedback}。请严格只使用候选点位列表中的 poiId 重新输出。`
      : base;
    // 网络/超时/499 由 generateOnce 直接抛给外层回退自由链路，不原地重跑第 2 轮
    const text = await generateOnce([
      { role: 'system', content: GUIDE_SYSTEM },
      { role: 'user', content: user }
    ]);
    let json: any;
    try {
      json = extractJson(text);
    } catch (e: any) {
      if (isTimeoutOrNetworkError(e)) throw e;
      lastErr = e;
      feedback = '上次输出不是合法 JSON';
      continue;
    }
    const { themes, dropped } = sanitizeGroundedSkeleton(json, pool, geo);
    const okThemes = themes.filter((t) => t.poiIds.length >= 3);
    if (okThemes.length >= Math.min(days, 2)) {
      console.warn(
        `[groundedSkeleton] ok: ${okThemes.length} 天，丢弃未知 ID ${dropped} 个（骨架注入候选 ${briefLines ? briefLines.split('\n').length : 0} 行）`
      );
      return {
        themes: okThemes.slice(0, days),
        budgetSummary: String(json?.budgetSummary || ''),
        tips: Array.isArray(json?.tips) ? json.tips.map(String).slice(0, 5) : []
      };
    }
    lastErr = null;
    feedback = dropped > 0 ? `输出了 ${dropped} 个候选池之外的 poiId` : '有效点位不足';
  }
  throw lastErr || new Error('接地骨架校验失败（重试后仍不合规）');
}

/**
 * S8 ②分日编排（N 次 LLM）：只引用当日 poiIds；餐食可新增（grounded=false）。
 * 点位名称/坐标由程序从候选池回填，LLM 只做顺序、停留时长、贴士与费用。
 */
async function generateGroundedDayPlan(
  payload: {
    destination: string;
    preferences: string[];
    budget: string;
    memberTags?: string[];
    campusProfile?: CampusPromptProfile;
  },
  theme: DaySkeletonGrounded,
  areaName: string,
  dayCandidates: SearchCandidate[],
  weatherBrief: string,
  style: TravelStyle
): Promise<any> {
  const dayList = dayCandidates
    .map((c) => `${c.id}|${c.title}|${(c.category || '').split(':')[0] || '未分类'}`)
    .join('\n');
  const user = `${guideUserPrefix(payload, weatherBrief)}
今天是第 ${theme.dayIndex} 天，主题「${theme.theme}」，区域「${areaName}」，出行方式：${styleText(style)}。
当日候选点位（只能使用这些 poiId，不得编造）：\n${dayList}
请编排 morning/afternoon/evening 三个时段，每时段 1 到 2 个点位，给出顺序、停留分钟数、费用估算与 12 字内贴士；雨天在 weatherNote 给出室内调整建议。
候选中没有合适餐食时，可新增餐食点位：只填 poiName（真实存在的店名），不带 poiId。
只输出合法 JSON：
{"dayIndex":${theme.dayIndex},"weatherNote":"25字内贴士","slots":[{"timeSlot":"morning","items":[{"poiId":"候选id","poiName":"仅新增餐食时填","estMinutes":90,"costEstimate":"约50元","note":"12字内"}]}]}`;

  const text = await generateOnce([
    { role: 'system', content: GUIDE_SYSTEM },
    { role: 'user', content: user }
  ]);
  const json = extractJson(text);
  // 组装：poiId 命中池 → 程序回填；仅 poiName → grounded=false
  const itemsOf = (slot: any): GuideItem[] => {
    const out: GuideItem[] = [];
    for (const it of Array.isArray(slot?.items) ? slot.items : []) {
      const est = Number(it?.estMinutes) || 60;
      const pid = String(it?.poiId || '');
      if (pid) {
        const c = dayCandidates.find((x) => x.id === pid);
        if (!c) continue; // 不在当日候选：丢弃
        out.push({
          poiName: c.title,
          type: (c.category || '').includes('美食') || (c.category || '').includes('餐饮') ? 'food' : 'sight',
          estMinutes: est,
          costEstimate: String(it?.costEstimate || ''),
          note: String(it?.note || '').slice(0, 24),
          poiQuery: c.title,
          poiId: c.id,
          category: c.category,
          adcode: c.adcode,
          grounded: true,
          lat: c.lat,
          lng: c.lng
        });
      } else if (String(it?.poiName || '').trim()) {
        const name = String(it.poiName).trim().slice(0, 30);
        out.push({
          poiName: name,
          type: 'food',
          estMinutes: est,
          costEstimate: String(it?.costEstimate || ''),
          note: String(it?.note || '').slice(0, 24),
          poiQuery: `${name} ${payload.destination}`,
          grounded: false
        });
      }
    }
    return out;
  };
  const slots = (Array.isArray(json?.slots) ? json.slots : [])
    .map((s: any) => ({ timeSlot: String(s?.timeSlot || 'morning'), items: itemsOf(s) }))
    .filter((s: any) => s.items.length > 0);
  return {
    dayIndex: Number(json?.dayIndex) || theme.dayIndex,
    weatherNote: String(json?.weatherNote || '').slice(0, 30),
    slots: slots.length ? slots : [{ timeSlot: 'morning', items: itemsOf({ items: dayCandidates.slice(0, 3).map((c) => ({ poiId: c.id })) }) }]
  };
}

// ============================================
// S9：修复闭环（程序优先，LLM 兜底）+ RepairLog
// ============================================

export interface RepairLog {
  dayIndex: number;
  action: 'reorder' | 'replace' | 'drop' | 'fill';
  poiName: string;
  reason: string;
}

function flatItems(day: GuideDay): { slot: GuideDay['slots'][number]; idx: number; item: GuideItem }[] {
  const out: { slot: GuideDay['slots'][number]; idx: number; item: GuideItem }[] = [];
  for (const slot of day.slots) {
    slot.items.forEach((item, idx) => {
      if (typeof item.lat === 'number' && typeof item.lng === 'number') out.push({ slot, idx, item });
    });
  }
  return out;
}

import type { GeoViolation } from '../utils/geoCheck';

/** 程序化修复：R1 替换较远端点 → R3 剔除最远点 → 不足 3 个补位；全程记 RepairLog */
function programRepair(
  days: GuideDay[],
  structured: GeoViolation[],
  pool: CandidatePool | null,
  logs: RepairLog[]
): GuideDay[] {
  if (!structured.length) return days;
  const byDay = new Map<number, GeoViolation[]>();
  structured.forEach((v) => {
    const arr = byDay.get(v.dayIndex) || [];
    arr.push(v);
    byDay.set(v.dayIndex, arr);
  });
  return days.map((day) => {
    const vs = byDay.get(day.dayIndex);
    if (!vs) return day;
    const flat = flatItems(day);
    const usedIds = flat.map((f) => f.item.poiId).filter(Boolean) as string[];
    const removedIdx = new Set<number>();
    let dayChanged = false;

    // R1：替换距当日重心更远的端点（同区县同类候选，从后往前处理避免索引位移）
    const r1 = vs
      .filter((v): v is GeoViolation & { farIndex: number } => v.rule === 'R1' && v.farIndex !== undefined)
      .sort((a, b) => b.farIndex - a.farIndex);
    for (const v of r1) {
      const target = flat[v.farIndex];
      if (!target || removedIdx.has(v.farIndex) || !pool) continue;
      // 段端点为 segIndex 与 segIndex+1：far 命中前者则另一端为 segIndex+1，否则为 segIndex
      const otherIdx = v.farIndex === v.segIndex ? v.segIndex! + 1 : v.segIndex!;
      const other = flat[otherIdx];
      const adcode = target.item.adcode || '';
      if (!adcode) continue;
      const alts = poolPickAlternatives(
        pool,
        adcode,
        (target.item.category || '').split(':')[0] || '',
        usedIds,
        other ? { lat: other.item.lat!, lng: other.item.lng! } : undefined
      );
      const alt = alts[0];
      if (!alt) continue;
      target.slot.items[target.idx] = {
        poiName: alt.title,
        type: (alt.category || '').includes('美食') || (alt.category || '').includes('餐饮') ? 'food' : 'sight',
        estMinutes: target.item.estMinutes,
        costEstimate: target.item.costEstimate,
        note: target.item.note,
        poiQuery: alt.title,
        poiId: alt.id,
        category: alt.category,
        adcode: alt.adcode,
        grounded: true,
        lat: alt.lat,
        lng: alt.lng
      };
      usedIds.push(alt.id);
      removedIdx.add(v.farIndex);
      logs.push({ dayIndex: day.dayIndex, action: 'replace', poiName: target.item.poiName, reason: v.detail });
      dayChanged = true;
    }

    // R3：剔除距当日重心最远的点（保留 ≥3 个）
    for (const v of vs.filter(
      (x): x is GeoViolation & { farIndex: number } => x.rule === 'R3' && x.farIndex !== undefined
    )) {
      if (flatItems(day).length <= 3) break;
      const target = flat[v.farIndex];
      if (!target || removedIdx.has(v.farIndex)) continue;
      target.slot.items.splice(target.idx, 1);
      removedIdx.add(v.farIndex);
      logs.push({ dayIndex: day.dayIndex, action: 'drop', poiName: target.item.poiName, reason: v.detail });
      dayChanged = true;
    }

    // 剔除后不足 3 个：同区县候选补位
    const afterFlat = flatItems(day);
    if (afterFlat.length < 3 && pool) {
      const anchor = afterFlat[0];
      const adcode = anchor ? anchor.item.adcode || '' : '';
      if (adcode) {
        const alts = poolPickAlternatives(
          pool,
          adcode,
          '',
          usedIds,
          anchor ? { lat: anchor.item.lat!, lng: anchor.item.lng! } : undefined
        );
        const lastSlot = day.slots[day.slots.length - 1];
        for (let i = 0; i < Math.min(3 - afterFlat.length, alts.length); i++) {
          const alt = alts[i];
          lastSlot.items.push({
            poiName: alt.title,
            type: 'sight',
            estMinutes: 60,
            costEstimate: '',
            note: '自动补位',
            poiQuery: alt.title,
            poiId: alt.id,
            category: alt.category,
            adcode: alt.adcode,
            grounded: true,
            lat: alt.lat,
            lng: alt.lng
          });
          usedIds.push(alt.id);
          logs.push({ dayIndex: day.dayIndex, action: 'fill', poiName: alt.title, reason: '补足每日最少 3 个点位' });
        }
        dayChanged = true;
      }
    }
    return dayChanged ? { ...day } : day;
  });
}

/** S9 模型修复（1 轮）：违规日并行 ≤5，输入当日计划 + 结构化违规 + 同区县候选 */
async function generateRepairDayPlan(
  day: GuideDay,
  violations: GeoViolation[],
  pool: CandidatePool,
  style: TravelStyle
): Promise<GuideDay | null> {
  const dayList = day.slots
    .map((s) => `${s.timeSlot}: ${s.items.map((it) => `${it.poiId || it.poiName}(${it.poiName})`).join('、')}`)
    .join('\n');
  const districtName = day.area?.name || '';
  const alts = pool.candidates
    .filter((c) => c.adcode === day.area?.adcode || (districtName && c.district === districtName))
    .slice(0, 30)
    .map((c) => `${c.id}|${c.title}|${(c.category || '').split(':')[0]}`)
    .join('\n');
  const vList = violations.map((v) => v.detail).join('；');
  const user = `第 ${day.dayIndex} 天（区域「${districtName}」，出行方式：${styleText(style)}）。
当日计划：\n${dayList}
可达性违规：${vList}
同区县可用候选（poiId|名称|分类）：\n${alts}
请修订当日计划消除违规：只能使用当日已有点位或候选中的 poiId；保持 4~6 个点位、时段结构不变。
只输出合法 JSON：{"slots":[{"timeSlot":"morning","items":[{"poiId":"...","estMinutes":90,"costEstimate":"约50元","note":"12字内"}]}]}`;
  const text = await generateOnce([
    { role: 'system', content: GUIDE_SYSTEM },
    { role: 'user', content: user }
  ]);
  const json = extractJson(text);
  const dayFlat = day.slots.flatMap((s) => s.items);
  const itemsOf = (slot: any): GuideItem[] => {
    const out: GuideItem[] = [];
    for (const it of Array.isArray(slot?.items) ? slot.items : []) {
      const pid = String(it?.poiId || '');
      const est = Number(it?.estMinutes) || 60;
      const known = dayFlat.find((x) => x.poiId === pid);
      if (known) {
        out.push({ ...known, estMinutes: est, note: String(it?.note || known.note || '').slice(0, 24), costEstimate: String(it?.costEstimate || known.costEstimate || '') });
      } else {
        const c = pool.candidates.find((x) => x.id === pid);
        if (!c) continue;
        out.push({
          poiName: c.title,
          type: (c.category || '').includes('美食') ? 'food' : 'sight',
          estMinutes: est,
          costEstimate: String(it?.costEstimate || ''),
          note: String(it?.note || '').slice(0, 24),
          poiQuery: c.title,
          poiId: c.id,
          category: c.category,
          adcode: c.adcode,
          grounded: true,
          lat: c.lat,
          lng: c.lng
        });
      }
    }
    return out;
  };
  const slots = (Array.isArray(json?.slots) ? json.slots : [])
    .map((s: any) => ({ timeSlot: String(s?.timeSlot || 'morning'), items: itemsOf(s) }))
    .filter((s: any) => s.items.length > 0);
  if (!slots.length) return null;
  return { ...day, slots: slots as GuideDay['slots'] };
}

/**
 * S9 修复闭环：geoCheck → 程序修复（替换/剔除/补位）→ 再校验 → 仍有违规 → 模型修复 1 轮
 * （程序+模型合计 ≤ repairRounds）。返回修复后天数、quality 与 RepairLog。
 */
async function repairPipeline(
  days: GuideDay[],
  pool: CandidatePool | null,
  style: TravelStyle,
  geo: CityGeoContext | null,
  ctx: { city: string },
  onStage?: (s: string) => void
): Promise<{ days: GuideDay[]; quality: NonNullable<GuideData['quality']>; repairLogs: RepairLog[] }> {
  const check1 = await runGeoCheck(days, style, geo && geo.districts.length ? geo : null, ctx);
  let current = check1.days;
  let structured = check1.structured;
  const repairLogs: RepairLog[] = [];
  const notes: string[] = [...check1.notes];
  const before = check1.violationsBefore;
  let rounds = 0;

  // 轮次 1：程序化修复（零 LLM）
  if (structured.length) {
    onStage?.('正在自动修复可达性问题…');
    current = programRepair(current, structured, pool, repairLogs);
    // B2-1/F1：check2 增量——只重算被程序修复改动的天（RepairLog 按 dayIndex 分组），
    // 未动天沿用 check1 的校验结果（violations/travelSummary/geoViolations 不变）
    const touched = new Set(repairLogs.map((l) => l.dayIndex));
    if (touched.size > 0) {
      const sub = await runGeoCheck(
        current.filter((d) => touched.has(d.dayIndex)),
        style,
        geo && geo.districts.length ? geo : null,
        ctx
      );
      current = current.map((d) => {
        const r = sub.days.find((x) => x.dayIndex === d.dayIndex);
        return touched.has(d.dayIndex) && r ? r : d;
      });
      structured = check1.structured
        .filter((v) => !touched.has(v.dayIndex))
        .concat(sub.structured);
      notes.push(...sub.notes.filter((n) => !notes.includes(n)));
      console.warn(
        `[repairPipeline] 增量校验：程序修复改动 ${touched.size}/${days.length} 天（未动天沿用 check1）`
      );
    }
    rounds += 1;
    if (repairLogs.length) {
      notes.push(
        `自动修复 ${repairLogs.length} 处：${repairLogs.map((l) => `${l.action === 'replace' ? '换' : l.action === 'drop' ? '删' : '补'}${l.poiName}`).slice(0, 4).join('、')}`
      );
    }
  }

  // 轮次 2：模型修复（仍有违规且有池时）
  if (structured.length && pool && rounds < CANDIDATE_POOL_RULES.repairRounds) {
    onStage?.('正在请 AI 调整违规日程…');
    const byDay = new Map<number, GeoViolation[]>();
    structured.forEach((v) => {
      const arr = byDay.get(v.dayIndex) || [];
      arr.push(v);
      byDay.set(v.dayIndex, arr);
    });
    const dayKeys = [...byDay.keys()];
    const fixed = await mapLimit(dayKeys, 5, async (dayIndex) => {
      const day = current.find((d) => d.dayIndex === dayIndex);
      if (!day) return null;
      try {
        return await generateRepairDayPlan(day, byDay.get(dayIndex)!, pool, style);
      } catch (e: any) {
        console.warn(`[repair] 第 ${dayIndex} 天模型修复失败:`, e?.message || String(e));
        return null;
      }
    });
    const merged = current.map((d) => {
      const fi = dayKeys.indexOf(d.dayIndex);
      const nd = fi >= 0 ? fixed[fi] : null;
      if (nd) repairLogs.push({ dayIndex: d.dayIndex, action: 'reorder', poiName: '', reason: 'AI 调整当日计划消除违规' });
      return nd || d;
    });
    // B2-1/F1：check3 增量——只重算模型修复成功的天
    const modelTouched = new Set<number>();
    fixed.forEach((nd, fi) => {
      if (nd) modelTouched.add(dayKeys[fi]);
    });
    if (modelTouched.size > 0) {
      const sub3 = await runGeoCheck(
        merged.filter((d) => modelTouched.has(d.dayIndex)),
        style,
        geo && geo.districts.length ? geo : null,
        ctx
      );
      current = merged.map((d) => {
        const r = sub3.days.find((x) => x.dayIndex === d.dayIndex);
        return modelTouched.has(d.dayIndex) && r ? r : d;
      });
      structured = structured
        .filter((v) => !modelTouched.has(v.dayIndex))
        .concat(sub3.structured);
      notes.push(...sub3.notes.filter((n) => !notes.includes(n)));
      console.warn(
        `[repairPipeline] 增量校验：模型修复改动 ${modelTouched.size}/${dayKeys.length} 天`
      );
    } else {
      current = merged;
    }
    rounds += 1;
  }

  const after = structured.length;
  if (after > 0) {
    notes.push(`仍有 ${after} 处违规，已在草稿页标出，可手动调整`);
  }
  return { days: current, quality: { violationsBefore: before, violationsAfter: after, notes }, repairLogs };
}

const GUIDE_SYSTEM =
  '你是「轻行搭子」小程序的旅行规划引擎。推荐的点位必须真实存在、信息保守可靠。最终回复必须是单个合法 JSON，不要任何解释。';

/** 并发池：limit 个 worker 消费 list，保序返回（体验模型并发上限 5） */
async function mapLimit<T, R>(
  list: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const idx = cursor++;
      out[idx] = await fn(list[idx]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, list.length) }, () => worker())
  );
  return out;
}

function guideUserPrefix(
  payload: {
    destination: string;
    preferences: string[];
    budget: string;
    memberTags?: string[];
    campusProfile?: CampusPromptProfile;
  },
  weatherBrief: string
): string {
  const { destination, preferences, budget, memberTags, campusProfile } = payload;
  const campusNote = buildCampusPromptNote(budget, campusProfile);
  return `目的地「${destination}」，偏好：${preferences.join('、') || '不限'}，预算档位「${budget}」。${
    memberTags && memberTags.length
      ? `同行搭子兴趣标签：${memberTags.join('、')}（点位需覆盖多数人兴趣）。`
      : ''
  }${campusNote ? `\n${campusNote}` : ''}
未来 3 天天气：${weatherBrief || '暂无数据（请安排室内外均衡点位）'}`;
}

/** ①骨架调用（串行前置，~300 token）：每日主题+地理分区 + 预算 + 贴士（S5：出行方式 + 区县接地） */
async function generateSkeleton(
  payload: {
    destination: string;
    days: number;
    preferences: string[];
    budget: string;
    memberTags?: string[];
    campusProfile?: CampusPromptProfile;
  },
  weatherBrief: string,
  style: TravelStyle,
  geo: CityGeoContext | null
): Promise<GuideSkeleton> {
  const { days } = payload;
  const geoBlock = geoDistrictsBlock(geo);
  const user = `${guideUserPrefix(payload, weatherBrief)}
出行方式：${styleText(style)}
${geoBlock ? `${geoBlock}\n` : ''}请先做总体骨架规划：把 ${days} 天按地理分区安排（每天一个主题+一个集中区域，区域尽量不重叠避免跨城跑），并给出人均预算一句话与 3 条实用贴士。${
    geoBlock
      ? `\n分区硬约束：area 必须从区县表中选择一个区县名；每天只安排在一个区县内或相邻区县（中心点直线距离非自驾 ≤15 公里、自驾 ≤40 公里）；${
          style === 'self_drive' ? '' : '非自驾不要安排远郊区县，除非整天都在该区县；'
        }各天的区域尽量不重复。`
      : ''
  }
只输出合法 JSON：
{"dayThemes":[{"dayIndex":1,"theme":"主题名","area":"区县名（有区县表时从中选择，否则为集中区域描述）"}],"budgetSummary":"人均预算一句话","tips":["1","2","3"]}
候选点位必须真实存在（供后续编排参考，可增删）。`;

  let lastErr: any = null;
  for (let i = 0; i < 2; i++) {
    // 仅在 JSON 解析/字段校验失败时重试；网络/超时/499 由 generateOnce 直接向上抛出，不叠加等待
    const text = await generateOnce([
      { role: 'system', content: GUIDE_SYSTEM },
      { role: 'user', content: user }
    ]);
    try {
      const json = extractJson(text);
      if (!Array.isArray(json.dayThemes) || json.dayThemes.length === 0) {
        throw new Error('骨架缺 dayThemes');
      }
      return {
        dayThemes: json.dayThemes.slice(0, days),
        budgetSummary: String(json.budgetSummary || ''),
        tips: Array.isArray(json.tips) ? json.tips.map(String).slice(0, 5) : []
      };
    } catch (e: any) {
      if (isTimeoutOrNetworkError(e)) throw e;
      lastErr = e;
    }
  }
  throw lastErr || new Error('骨架生成失败');
}

/** ②单天行程（独立重试 1 次）：引用骨架当天主题/分区，只输出该天 JSON */
async function generateDayPlan(
  payload: {
    destination: string;
    preferences: string[];
    budget: string;
    memberTags?: string[];
    campusProfile?: CampusPromptProfile;
  },
  skeleton: DaySkeleton,
  weatherBrief: string,
  style: TravelStyle
): Promise<any> {
  const user = `${guideUserPrefix(payload, weatherBrief)}
今天是第 ${skeleton.dayIndex} 天，主题「${skeleton.theme}」，集中区域「${skeleton.area}」（点位尽量落在该区域内，减少跨城通勤）。
出行方式：${styleText(style)}${style === 'self_drive' ? '' : '，点位之间控制在步行/骑行/公交可达的范围内'}。
请编排当天行程：morning/afternoon/evening 三个时段，每时段 1-2 个点位（全天 ≤6 个），雨天增加室内备选并在 weatherNote 说明。只输出合法 JSON：
{"dayIndex":${skeleton.dayIndex},"weatherNote":"25字内当日天气/节奏贴士","slots":[{"timeSlot":"morning","items":[{"poiName":"点位名","type":"sight|food|transport|hotel","estMinutes":90,"costEstimate":"约50元或免费","note":"12字内贴士","poiQuery":"点位名 ${payload.destination}"}]}]}
每个点位必须真实存在并填写 poiQuery（格式「点位名 城市」，供地图搜索校准坐标）。`;

  let lastErr: any = null;
  for (let i = 0; i < 2; i++) {
    // 仅在 JSON 解析/字段校验失败时重试；网络/超时/499 由 generateOnce 直接向上抛出，不叠加等待
    const text = await generateOnce([
      { role: 'system', content: GUIDE_SYSTEM },
      { role: 'user', content: user }
    ]);
    try {
      const json = extractJson(text);
      if (typeof json.dayIndex !== 'number' || !Array.isArray(json.slots)) {
        throw new Error('天计划结构不完整');
      }
      return json;
    } catch (e: any) {
      if (isTimeoutOrNetworkError(e)) throw e;
      lastErr = e;
    }
  }
  throw lastErr || new Error(`第 ${skeleton.dayIndex} 天计划生成失败`);
}

/** 降级保底：单次全量生成（骨架/并行流程失败时走旧路径） */
async function legacyFullGuide(
  payload: {
    destination: string;
    days: number;
    preferences: string[];
    budget: string;
    memberTags?: string[];
    travelStyle?: TravelStyle;
    campusProfile?: CampusPromptProfile;
  },
  weatherBrief: string
): Promise<GuideData> {
  const { days } = payload;
  const user = `${guideUserPrefix(payload, weatherBrief)}
出行方式：${styleText(payload.travelStyle === 'self_drive' ? 'self_drive' : 'car_free')}
请规划 ${days} 天行程（按天×时段 morning/afternoon/evening，雨天增加室内备选并在 weatherNote 说明），最终只输出一个合法 JSON，schema：
{"days":[{"dayIndex":1,"weatherNote":"30字内当日天气/节奏贴士","slots":[{"timeSlot":"morning","items":[{"poiName":"点位名","type":"sight|food|transport|hotel","estMinutes":120,"costEstimate":"约x元或免费","note":"20字内贴士","poiQuery":"点位名 城市"}]}]}],"budgetSummary":"人均预算汇总一句话","tips":["贴士1","贴士2","贴士3"]}
每个点位必须真实存在并填写 poiQuery。`;

  let lastErr: any = null;
  for (let i = 0; i < 2; i++) {
    try {
      const text = await generateOnce([
        { role: 'system', content: GUIDE_SYSTEM },
        { role: 'user', content: user }
      ]);
      const json = extractJson(text);
      validateGuideJson(json);
      return json as GuideData;
    } catch (e: any) {
      lastErr = e;
    }
  }
  throw new Error(lastErr?.message || 'AI 生成失败');
}

/** aiGuide 入参（公开签名不变：抽出别名供入口与实现共用） */
type AiGuidePayload = {
  destination: string;
  days: number;
  preferences: string[];
  budget: string;
  memberTags?: string[];
  travelStyle?: TravelStyle;
  tripId?: string;
  /** B1-2/W1：页面已取到的 3 天简报透传（「日期:天气 min~max°」拼接；缺省自动拉取） */
  weatherBrief?: string;
  campusProfile?: CampusPromptProfile;
  onStage?: (s: string) => void;
};

/** 攻略生成主体（端侧·提速版 + S5 地理接地）：天气/区县预取 → ①骨架（出行方式 + 区县约束）→ ②N 天并行编排 → 生成后可达性校验与重排；失败逐级降级 */
async function aiGuideCore(payload: AiGuidePayload): Promise<GuideData> {
  const { destination, days } = payload;
  if (!isWeapp) {
    // H5：mock 直出（含演示坐标，与端侧 AI 共用 resolveCampusPromptFlags 触发口径）
    return buildGuide(destination, days, 0, payload.campusProfile, payload.budget);
  }
  const style: TravelStyle = payload.travelStyle === 'self_drive' ? 'self_drive' : 'car_free';
  const onStage = payload.onStage;
  // B1-2/W1：天气（页面已透传则零云函数往返）与区县接地并行
  onStage?.('正在获取天气与区县信息…');
  const [weatherBrief, geoRes] = await Promise.all([
    payload.weatherBrief ? Promise.resolve(payload.weatherBrief) : fetchWeatherBrief(destination),
    // 区县接地（缓存 30 天）；失败退化为无区县约束的自由分区
    fetchCityDistricts(destination).catch((e: any) => {
      console.warn('[aiGuide] 区县接地失败，骨架退化为自由分区:', e?.message || String(e));
      return null;
    })
  ]);
  const geo: CityGeoContext | null = geoRes;

  // ---- S8 接地链路（候选池可用时）：选点式生成 + 修复闭环 ----
  let pool: CandidatePool | null = null;
  if (geo && geo.districts.length > 0) {
    try {
      const built = await buildCandidatePool(destination, geo, payload.preferences || []);
      if (built.enough) {
        pool = built;
      } else {
        console.warn(
          `[aiGuide] 候选池不足（景点 ${built.sightCount} < ${CANDIDATE_POOL_RULES.minSightCount}），走自由链路`
        );
      }
    } catch (e: any) {
      console.warn('[aiGuide] 候选池构建失败，走自由链路:', e?.message || String(e));
    }
  }
  if (pool && geo) {
    try {
      onStage?.('正在做骨架与选点…');
      const skeleton = await generateGroundedSkeleton(payload, weatherBrief, style, geo, pool);
      console.warn(
        '[aiGuide] grounded skeleton ok:',
        JSON.stringify(skeleton.themes.map((t) => ({ d: t.dayIndex, area: t.areaAdcode, n: t.poiIds.length })))
      );
      onStage?.('正在并行编排每日行程…');
      let done = 0;
      const dayPlans = await mapLimit(skeleton.themes, 5, async (t) => {
        const areaName = geo!.districts.find((d) => d.adcode === t.areaAdcode)?.name || t.areaAdcode;
        const dayCandidates = t.poiIds
          .map((id) => poolFind(pool!, id))
          .filter((c): c is SearchCandidate => !!c);
        const plan = await generateGroundedDayPlan(payload, t, areaName, dayCandidates, weatherBrief, style);
        done += 1;
        onStage?.(`正在编排每日行程 ${done}/${skeleton.themes.length}…`);
        return plan;
      });
      const sorted = dayPlans.sort((a, b) => a.dayIndex - b.dayIndex);
      const daysAssembled: GuideDay[] = sorted.map((plan) => {
        const t = skeleton.themes.find((s) => s.dayIndex === plan.dayIndex);
        const areaName = geo!.districts.find((d) => d.adcode === t?.areaAdcode)?.name || t?.areaAdcode || '';
        return {
          dayIndex: plan.dayIndex,
          slots: plan.slots,
          weatherNote: plan.weatherNote,
          area: t?.areaAdcode ? { adcode: t.areaAdcode, name: areaName } : undefined
        };
      });
      // grounded=false 的餐食补坐标（B1-1/W2：4 并发 worker——poiSearch 源内限速+坐标缓存；失败保留原值）
      onStage?.('正在补全餐食点位坐标…');
      const ungrounded = daysAssembled
        .flatMap((d) => d.slots.flatMap((s) => s.items))
        .filter((it) => it.grounded === false && typeof it.lat !== 'number');
      await mapLimit(ungrounded, 4, async (it) => {
        try {
          const hit = await poiSearch(it.poiQuery || it.poiName, destination);
          it.lat = hit.lat;
          it.lng = hit.lng;
        } catch (e: any) {
          console.warn('[aiGuide] 餐食补坐标失败:', it.poiName, e?.message || String(e));
        }
      });
      onStage?.('正在校验可达性…');
      const repair = await repairPipeline(
        daysAssembled,
        pool,
        style,
        geo,
        { city: destination },
        onStage
      );
      const guide: GuideData = {
        days: repair.days,
        budgetSummary: skeleton.budgetSummary,
        tips: skeleton.tips,
        travelStyle: style,
        quality: repair.quality
      };
      validateGuideJson(guide);
      return guide;
    } catch (e: any) {
      console.warn('[aiGuide] 接地链路失败，回退自由链路:', e?.message || String(e));
    }
  }

  // ---- 自由链路（S5 版；候选池不可用/接地失败时） ----
  try {
    onStage?.('正在规划每日主题与分区…');
    const skeleton = await generateSkeleton(payload, weatherBrief, style, geo);
    console.warn('[aiGuide] skeleton ok:', JSON.stringify(skeleton.dayThemes));
    onStage?.('正在并行编排每日行程…');
    let done = 0;
    const dayPlans = await mapLimit(skeleton.dayThemes, 5, async (s) => {
      const plan = await generateDayPlan(payload, s, weatherBrief, style);
      done += 1;
      onStage?.(`正在编排每日行程 ${done}/${skeleton.dayThemes.length}…`);
      return plan;
    });
    console.warn('[aiGuide] day plans done:', dayPlans.length);
    const sorted = dayPlans.sort((a, b) => a.dayIndex - b.dayIndex);
    // 骨架 dayThemes 的 area（区县名）按 dayIndex 回填到分天结果（分天输出不含 area）
    const daysWithArea = sorted.map((day) => {
      const theme = skeleton.dayThemes.find((s) => s.dayIndex === day.dayIndex);
      const areaStr = String(theme?.area || '').trim();
      if (!areaStr) return day;
      const hit =
        geo?.districts.find(
          (d) => d.name === areaStr || d.name.includes(areaStr) || areaStr.includes(d.name)
        ) || null;
      return { ...day, area: { adcode: hit ? hit.adcode : '', name: hit ? hit.name : areaStr } };
    });
    // 可达性校验在 generate 页坐标补全后执行（LLM 阶段无坐标），见 generate.tsx
    const guide: GuideData = {
      days: daysWithArea,
      budgetSummary: skeleton.budgetSummary,
      tips: skeleton.tips,
      travelStyle: style
    };
    validateGuideJson(guide);
    return guide;
  } catch (e: any) {
    console.warn('[aiGuide] 分天并行失败，降级单次全量:', e?.message || String(e));
    onStage?.('正在整份重新规划…');
    const legacy = await legacyFullGuide(payload, weatherBrief);
    return { ...legacy, travelStyle: style };
  }
}

/** 攻略生成（入口）：端侧限频预检（超限抛场景文案由页面 toast）+ 成功/失败各上报一条 ai_usage（fire-and-forget）；H5 mock 直出 */
export async function aiGuide(payload: AiGuidePayload): Promise<GuideData> {
  if (!isWeapp) {
    return aiGuideCore(payload);
  }
  await precheckQuota('guide');
  usageAcc = { prompt: 0, completion: 0 };
  const startedAt = Date.now();
  try {
    const guide = await aiGuideCore(payload);
    logClientUsage({ action: 'guide', ok: true, latencyMs: Date.now() - startedAt });
    return guide;
  } catch (e: any) {
    logClientUsage({ action: 'guide', ok: false, latencyMs: Date.now() - startedAt });
    throw e;
  }
}

/** aiGuideRefine 入参（公开签名不变） */
type AiGuideRefinePayload = {
  previousGuide: GuideData;
  directive: string;
  destination?: string;
};

/** 攻略追问再生成主体（端侧）：保留未涉及部分，按指令调整；S9 起对被修改的天做可达性校验（瞬时空响应重试 1 次） */
async function aiGuideRefineCore(payload: AiGuideRefinePayload): Promise<GuideData> {
  const { previousGuide, directive, destination } = payload;
  if (!isWeapp) {
    return refineGuideMock(previousGuide, directive, destination);
  }
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        '你是「轻行搭子」小程序的旅行规划引擎。最终回复必须是单个合法 JSON，与输入攻略相同的 schema。'
    },
    {
      role: 'user',
      content: `这是用户当前的一版${destination || ''}旅行攻略 JSON：\n${JSON.stringify(
        previousGuide
      )}\n请根据修改指令「${directive}」调整：保留未涉及的部分，只改需要改的天/时段/点位。改动点位的 poiQuery 必填（格式「点位名 城市」，供地图搜索校准坐标）。输出与原攻略完全一致的 JSON schema。`
    }
  ];
  let lastErr: any = null;
  for (let i = 0; i < 2; i++) {
    try {
      const text = await generateOnce(messages);
      const json = extractJson(text);
      validateGuideJson(json);
      const refined = json as GuideData;
      // B0-1 加固：LLM 输出可能丢接地字段——名称未变时按 poiName 从旧草稿回填
      // （poiId/category/adcode/grounded/坐标；改过名不回填，视为新点走 grounded=false 语义）
      refined.days.forEach((d) => {
        const old = previousGuide.days.find((x) => x.dayIndex === d.dayIndex);
        const oldItems = old ? old.slots.flatMap((s) => s.items) : [];
        d.slots.forEach((s) =>
          s.items.forEach((it) => {
            if (it.poiId) return;
            const src = oldItems.find((oi) => oi.poiName === it.poiName && !!oi.poiId);
            if (!src) return;
            it.poiId = src.poiId;
            it.category = it.category || src.category;
            it.adcode = it.adcode || src.adcode;
            if (it.grounded === undefined) it.grounded = src.grounded;
            if (typeof it.lat !== 'number' && typeof src.lat === 'number') {
              it.lat = src.lat;
              it.lng = src.lng;
            }
          })
        );
      });
      // S9：只对被修改的天做可达性校验（无候选池，不做模型修复轮）
      const changedIdx: number[] = [];
      refined.days.forEach((d) => {
        const old = previousGuide.days.find((x) => x.dayIndex === d.dayIndex);
        if (!old || JSON.stringify(old.slots) !== JSON.stringify(d.slots)) changedIdx.push(d.dayIndex);
      });
      if (changedIdx.length && destination) {
        try {
          const style: TravelStyle =
            refined.travelStyle === 'self_drive' ? 'self_drive' : 'car_free';
          const geo = await fetchCityDistricts(destination).catch(() => null);
          const sub = refined.days.filter((d) => changedIdx.includes(d.dayIndex));
          const res = await runGeoCheck(sub, style, geo && geo.districts.length ? geo : null, {
            city: destination
          });
          refined.days = refined.days.map((d) => {
            const r = res.days.find((x) => x.dayIndex === d.dayIndex);
            return changedIdx.includes(d.dayIndex) && r ? r : d;
          });
          refined.quality = {
            violationsBefore: res.violationsBefore,
            violationsAfter: res.violationsAfter,
            notes: [...res.notes, `追问调整了 ${changedIdx.length} 天，已重新校验`]
          };
        } catch (e: any) {
          console.warn('[aiGuideRefine] 修改天校验失败，跳过:', e?.message || String(e));
        }
      }
      return refined;
    } catch (e: any) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('AI 调整失败');
}

/** 攻略追问再生成（入口）：端侧限频预检（guideRefine 并入 guide 合计 30 次/日）+ 用量上报；H5 mock 直出 */
export async function aiGuideRefine(payload: AiGuideRefinePayload): Promise<GuideData> {
  if (!isWeapp) {
    return aiGuideRefineCore(payload);
  }
  await precheckQuota('guideRefine');
  usageAcc = { prompt: 0, completion: 0 };
  const startedAt = Date.now();
  try {
    const refined = await aiGuideRefineCore(payload);
    logClientUsage({ action: 'guideRefine', ok: true, latencyMs: Date.now() - startedAt });
    return refined;
  } catch (e: any) {
    logClientUsage({ action: 'guideRefine', ok: false, latencyMs: Date.now() - startedAt });
    throw e;
  }
}

// ============================================
// R5 §6.1 G-18「抄作业」攻略导入（文本通道）：端侧解析粘贴的攻略原文 →
// 提取真实地点按就近原则分天，输出与 aiGuide 同 schema（days/slots/items），
// 坐标校准与可达性校验复用页面既有链路（verifyGuideCoords → runGeoCheck）。
// ============================================

/** 导入原文上限（R5 §6.1：≤5000 字，超长截断并在提示词中告知模型） */
const IMPORT_TEXT_MAX = 5000;
/** 导入截图上限（R5 §6.1 验收：最多 9 张，多张可能来自同一篇攻略，重复地点只保留一个） */
const IMPORT_IMAGE_MAX = 9;

const IMPORT_SYSTEM =
  '你是「轻行搭子」小程序的旅行攻略解析引擎。从用户粘贴的攻略原文中提取真实存在的地点，保持保守可靠，绝不编造原文没有的地点。最终回复必须是单个合法 JSON，不要任何解释。';

/** aiImportGuide 入参 */
type AiImportGuidePayload = {
  /** 用户粘贴的攻略原文（≤5000 字，超长截断；与截图二选一或并用） */
  text: string;
  /** 目的地（用于分天聚类提示与后续坐标校准） */
  destination?: string;
  /** 天数提示（原文未明确分天时按此聚类） */
  days?: number;
  /** R5 §6.1 截图导入：https 临时 URL（≤9，uploadImagesToUrls 产出；与文本可并用，跨图去重在页面侧） */
  imageUrls?: string[];
};

/** 导入解析主体：单次调用（2 次重试容错瞬时空响应/坏 JSON）；0 个地点为确定性结果不重试 */
async function aiImportGuideCore(payload: AiImportGuidePayload): Promise<GuideData> {
  const { text, destination } = payload;
  if (!isWeapp) {
    // H5：mock 直出（与 aiGuide 同源演示数据，页面下游链路可完整走通；截图通道无云存储，页面已降级为文本路径）
    return buildGuide(destination || '成都', payload.days || 3);
  }
  const images = (Array.isArray(payload.imageUrls) ? payload.imageUrls : [])
    .filter((u) => typeof u === 'string' && u.indexOf('https://') === 0)
    .slice(0, IMPORT_IMAGE_MAX);
  const raw = String(text || '').trim();
  if (!raw && images.length === 0) throw new Error('请先粘贴攻略文字或添加截图');

  const hints: string[] = [];
  if (destination && destination.trim()) hints.push(`目的地「${destination.trim()}」`);
  if (payload.days && payload.days > 0) hints.push(`共 ${payload.days} 天`);
  const schemaBlock = `只输出合法 JSON（与攻略生成相同的 schema）：
{"days":[{"dayIndex":1,"slots":[{"timeSlot":"morning","items":[{"poiName":"点位名","type":"sight|food|transport|hotel","estMinutes":90,"costEstimate":"约x元或免费","note":"12字内贴士","poiQuery":"点位名 ${destination?.trim() || '城市'}"}]}]}],"budgetSummary":"人均预算一句话（原文未提及则留空）","tips":["贴士1","贴士2"]}
要求：timeSlot 只用 morning/afternoon/evening；每个点位必须真实存在并填写 poiQuery（格式「点位名 城市」，供地图搜索校准坐标）；原文没提的信息宁缺毋滥。`;

  // 截图通道（R5-M3 spike 实测可用）：图片 + 文本指令以 OpenAI 风格 content 数组下发；
  // 纯文本通道的提示词保持原样不动
  let userContent: string | ChatContentPart[];
  if (images.length > 0) {
    const instruction = `${
      raw ? `【补充文字原文】\n${raw.length > IMPORT_TEXT_MAX ? raw.slice(0, IMPORT_TEXT_MAX) : raw}\n` : ''
    }【任务】从以上${raw ? '文字与' : ''}截图内容中提取所有真实存在的地点（景点/美食/店铺/住宿/交通枢纽等，保留原文写法），按地理位置就近分天：内容已明确分天的按原文，未明确分天的按区域聚类（已给天数时输出对应天数）。多张截图可能来自同一篇攻略，重复地点只保留一个。${
      hints.length ? `已知信息：${hints.join('，')}。` : ''
    }
${schemaBlock}`;
    const parts: ChatContentPart[] = images.map((u) => ({
      type: 'image_url',
      image_url: { url: u }
    }));
    parts.push({ type: 'text', text: instruction });
    userContent = parts;
  } else {
    const truncated = raw.length > IMPORT_TEXT_MAX;
    const clipped = truncated ? raw.slice(0, IMPORT_TEXT_MAX) : raw;
    userContent = `【攻略原文】
${clipped}
【原文说明】共 ${raw.length} 字${truncated ? `，超出 ${IMPORT_TEXT_MAX} 字的部分已截断，不参与解析` : ''}${
      hints.length ? `；已知信息：${hints.join('，')}` : ''
    }。
请提取原文中所有真实地点（景点/美食/店铺/住宿/交通枢纽等，保留原文写法），按地理位置就近分天：原文已明确分天的按原文，未明确分天的按区域聚类（已给天数时输出对应天数）。
${schemaBlock}`;
  }

  const messages: ChatMessage[] = [
    { role: 'system', content: IMPORT_SYSTEM },
    { role: 'user', content: userContent }
  ];

  let lastErr: any = null;
  for (let i = 0; i < 2; i++) {
    try {
      const resp = await generateOnce(messages);
      const json = extractJson(resp);
      validateGuideJson(json);
      const guide = json as GuideData;
      // 部分识别容错：type 缺省补默认（estMinutes 已由 validateGuideJson 兜底为 60）
      guide.days.forEach((d) =>
        d.slots.forEach((s) =>
          (s.items || []).forEach((it) => {
            if (!it.type) it.type = 'sight';
          })
        )
      );
      guide.budgetSummary = String(guide.budgetSummary || '');
      guide.tips = Array.isArray(guide.tips) ? guide.tips.map(String) : [];
      const poiCount = guide.days.reduce(
        (n, d) => n + d.slots.reduce((m, s) => m + (s.items || []).length, 0),
        0
      );
      if (poiCount === 0) {
        // 0 个地点为确定性结果：重试无意义，直接抛给页面 toast（spec 场景「没有识别出地点」）
        throw new Error('没认出地点，试试贴文字版或换张更清晰的截图');
      }
      return guide;
    } catch (e: any) {
      if (String(e?.message || '').includes('没认出地点')) throw e;
      lastErr = e;
    }
  }
  throw lastErr || new Error('AI 解析失败，请重试');
}

/** 攻略导入（入口）：端侧限频预检（import 10 次/日）+ 用量上报；H5 mock 直出 */
export async function aiImportGuide(payload: AiImportGuidePayload): Promise<GuideData> {
  if (!isWeapp) {
    return aiImportGuideCore(payload);
  }
  await precheckQuota('import');
  usageAcc = { prompt: 0, completion: 0 };
  const startedAt = Date.now();
  try {
    const guide = await aiImportGuideCore(payload);
    logClientUsage({ action: 'import', ok: true, latencyMs: Date.now() - startedAt });
    return guide;
  } catch (e: any) {
    logClientUsage({ action: 'import', ok: false, latencyMs: Date.now() - startedAt });
    throw e;
  }
}

// ============================================
// R5 §6.2 G-20 票据识别（ocr）：订单/票据截图 → {kind,title,startAt,...} 预填，
// 用户确认后经 trips.addBooking 落库。spike 结论：generateText 支持 OpenAI 风格
// content 数组（image_url 仅收 https，fileID 先经 uploadImagesToUrls 换临时链接）；
// 配额 action 'ocr'（10 次/人/日），与 import 同为协作式预检 + 端侧上报。
// ============================================

const OCR_SYSTEM =
  '你是「轻行搭子」小程序的票据识别引擎。从用户上传的订单/票据截图中提取信息，只依据图中可见内容，看不清的字段填空字符串，绝不编造。最终回复必须是单个合法 JSON，不要任何解释。';

/** 票据时间归一化：'YYYY-MM-DD HH:mm[:ss]' 去秒、'YYYY-MM-DD' 补 00:00、'T' 分隔转空格；非法返回 '' */
function normalizeOcrDateTime(v: any): string {
  const s = String(v == null ? '' : v)
    .trim()
    .replace('T', ' ');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s} 00:00`;
  const m = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})(?::\d{2})?$/.exec(s);
  return m ? m[1] : '';
}

/** 票据识别结果（页面用于预填录入表单） */
export interface OcrBookingResult {
  kind: 'hotel' | 'transport' | 'ticket';
  title: string;
  startAt: string;
  endAt?: string;
  confirmCode?: string;
  address?: string;
}

/** 截图识别一条票据：配额预检 → 上传换链 → 单次多模态抽取 → 校验清洗；无法识别抛描述性错误 */
export async function ocrBookingFromImage(tempFilePath: string): Promise<OcrBookingResult> {
  await precheckQuota('ocr');
  if (!isWeapp) {
    throw new Error('截图识别仅支持小程序端');
  }
  usageAcc = { prompt: 0, completion: 0 };
  const startedAt = Date.now();
  try {
    const urls = await uploadImagesToUrls([tempFilePath]);
    if (urls.length === 0) throw new Error('截图上传失败，请重试');
    const user = `【任务】识别这张订单/票据截图。kind 判断：高铁票/火车票/机票/登机牌/车票 → transport；酒店/民宿订单 → hotel；景点门票/演出票 → ticket。startAt 为出发/入住/使用时间（无法确定具体时刻时给日期并以 00:00 补齐）；endAt 仅在能确定时填写（如酒店离店时间）。输出 JSON：
{"kind":"transport|hotel|ticket","title":"车次/航班/酒店/门票名称","startAt":"YYYY-MM-DD HH:mm","endAt":"YYYY-MM-DD HH:mm 或空字符串","confirmCode":"订单号/凭证号或空字符串","address":"车站/机场/酒店地址或空字符串"}
截图中没有或看不清的字段一律填空字符串，不要编造。`;
    const messages: ChatMessage[] = [
      { role: 'system', content: OCR_SYSTEM },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: urls[0] } },
          { type: 'text', text: user }
        ] as ChatContentPart[]
      }
    ];
    const resp = await generateOnce(messages);
    const json = extractJson(resp);
    const kind = String(json?.kind || '');
    if (kind !== 'hotel' && kind !== 'transport' && kind !== 'ticket') {
      throw new Error('没认出票据类型（住宿/交通/门票），请换张更清晰的截图');
    }
    const title = String(json?.title || '').trim();
    if (!title) throw new Error('没认出票据名称，请手动录入');
    const startAt = normalizeOcrDateTime(json?.startAt);
    if (!startAt) throw new Error('没认出时间，请手动录入');
    const result: OcrBookingResult = { kind, title: title.slice(0, 30), startAt };
    const endAt = normalizeOcrDateTime(json?.endAt);
    if (endAt) result.endAt = endAt;
    const confirmCode = String(json?.confirmCode || '').trim();
    if (confirmCode) result.confirmCode = confirmCode.slice(0, 40);
    const address = String(json?.address || '').trim();
    if (address) result.address = address.slice(0, 60);
    logClientUsage({ action: 'ocr', ok: true, latencyMs: Date.now() - startedAt });
    return result;
  } catch (e: any) {
    logClientUsage({ action: 'ocr', ok: false, latencyMs: Date.now() - startedAt });
    throw e;
  }
}

/** aiPlanB 入参（公开签名不变） */
type AiPlanBPayload = {
  tripId: string;
  destination: string;
  forecast?: { date: string; text: string; tempMin: number; tempMax: number };
  itineraryBrief: string[];
};

/** Plan B 建议主体（端侧生成，纯数据不落库；落库经 ai.planB prefetched 通道） */
async function aiPlanBCore(payload: AiPlanBPayload): Promise<PlanBPlan> {
  const { tripId, destination, forecast, itineraryBrief } = payload;
  if (!isWeapp) {
    return buildPlanBMock({ tripId, destination, forecast, itineraryBrief });
  }
  let fc = forecast;
  if (!fc) {
    try {
      const f = await weatherApi.getForecast({ name: destination });
      const d0 = f?.days?.[0];
      if (d0) {
        fc = { date: d0.date, text: d0.text, tempMin: d0.tempMin, tempMax: d0.tempMax };
      }
    } catch (e) {
      // 无天气数据：模型可自行调工具
    }
  }
  const text = await generateOnce([
    {
      role: 'system',
      content:
        '你是「轻行搭子」小程序的雨天行程助手。最终回复必须是单个合法 JSON。'
    },
    {
      role: 'user',
      content: `目的地「${destination}」，出行日天气：「${fc ? `${fc.text} ${fc.tempMin}~${fc.tempMax}°` : '未知'}」。原行程户外点位：${itineraryBrief.join('；')}。请挑出最不适合雨天的点位（最多 5 条），各给一个真实存在的室内/避雨替代点位。输出 JSON：{"suggestions":[{"dayIndex":1,"timeSlot":"morning","seq":0,"originalPoi":"原点位","suggestPoi":"替代点位","reason":"30字内理由","poiQuery":"替代点位 城市"}]}`,
    }
  ]);
  const json = extractJson(text);
  const suggestions: PlanBSuggestion[] = (json.suggestions || []).slice(0, 5);
  if (suggestions.length === 0) throw new Error('AI 未给出可用建议');
  const doc: PlanBPlan = {
    _id: '',
    tripId,
    forecast: fc || { date: '', text: '未知', tempMin: 0, tempMax: 0 },
    suggestions,
    createdAt: new Date().toISOString()
  };
  return doc;
}

/** Plan B 建议（入口）：planB 不设日限额（无预检），仅上报用量；H5 mock 直出 */
export async function aiPlanB(payload: AiPlanBPayload): Promise<PlanBPlan> {
  if (!isWeapp) {
    return aiPlanBCore(payload);
  }
  usageAcc = { prompt: 0, completion: 0 };
  const startedAt = Date.now();
  try {
    const doc = await aiPlanBCore(payload);
    logClientUsage({ action: 'planB', ok: true, latencyMs: Date.now() - startedAt });
    return doc;
  } catch (e: any) {
    logClientUsage({ action: 'planB', ok: false, latencyMs: Date.now() - startedAt });
    throw e;
  }
}
