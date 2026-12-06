// ============================================
// 订阅消息授权（M1，G-02，R5 §4.2）
// 逻辑模板键（tripRemind / voteClosed）→ 构建期注入的真实模板 ID：
// config/index.ts defineConstants 读取根目录 .env 的 TARO_APP_SUB_TPL_*，缺省兜底为空串。
// 模板 ID 未配置（后台申请前）、非微信端或任何失败都静默放行：不弹窗、不记账、永不阻断调用方流程。
// ============================================
import Taro from '@tarojs/taro';
import { userApi } from '@/services/api';

export type SubscribeTemplateKey = 'tripRemind' | 'voteClosed';

const isWeapp = process.env.TARO_ENV === 'weapp';

/** 逻辑键 → 真实模板 ID（构建期被 defineConstants 替换为字面量，与地图 Key 同一注入方式） */
const TEMPLATE_IDS: Record<SubscribeTemplateKey, string> = {
  tripRemind: process.env.TARO_APP_SUB_TPL_TRIP_REMIND || '',
  voteClosed: process.env.TARO_APP_SUB_TPL_VOTE_CLOSED || ''
};

// Taro 4.1.9 的 AtLeastOne 助手类型在当前 TS 版本下解析为未决条件类型，
// 直接传 { tmplIds } 字面量会误报 TS2345；用函数自身的参数类型收窄规避（仅类型层面，运行时不变）
type RequestSubscribeOption = Parameters<typeof Taro.requestSubscribeMessage>[0];

/**
 * 请求订阅消息授权，对用户 accept 的模板调 login.recordSubscribe 记账（fire-and-forget）。
 * 必须在用户点击事件的处理函数内同步 await（微信手势上下文要求），
 * 不能放进 useEffect，也不能在其他接口 await 之后再调。
 * 模板 ID 均未配置 / 非微信端 / 用户拒绝 / 接口异常一律 resolve(false)，不抛错、不阻断。
 */
export async function requestSubscribes(templateKeys: SubscribeTemplateKey[]): Promise<boolean> {
  try {
    // requestSubscribeMessage 仅微信小程序端可用；H5 直接 no-op
    if (!isWeapp) return false;
    // 逻辑键映射为真实模板 ID，过滤未配置的空串
    const tmplIds: string[] = [];
    const keyById = new Map<string, SubscribeTemplateKey>();
    for (const key of templateKeys) {
      const id = TEMPLATE_IDS[key];
      if (!id || keyById.has(id)) continue;
      tmplIds.push(id);
      keyById.set(id, key);
    }
    // 模板 ID 均未配置（后台申请前）：立即跳过，不弹授权窗
    if (tmplIds.length === 0) return false;
    const res = await Taro.requestSubscribeMessage({ tmplIds } as RequestSubscribeOption);
    for (const [id, key] of keyById) {
      if (res[id] !== 'accept') continue;
      // 记账失败只告警，不影响业务流程
      userApi
        .recordSubscribe([key])
        .catch(() => console.warn(`[subscribe] recordSubscribe 失败: ${key}`));
    }
    return true;
  } catch (e) {
    console.warn('[subscribe] 订阅授权未完成:', e);
    return false;
  }
}
