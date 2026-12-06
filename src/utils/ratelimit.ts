// ============================================
// 共享滑动窗口限速器（按源独立实例）
// 背景：腾讯 WebService QPS 上限 5 次/秒（限 4 留余量）；
// 高德 Web 服务 Key 各服务并发上限 3 次/秒（控制台 2026-11-28 截图；A14 连发第 5 次即
// 10021 CUQPS_HAS_EXCEEDED_THE_LIMIT）→ 限 2 留余量
// B0-3：由「固定 1s 窗口重置计数」改为真滑动窗口——固定窗口在秒边界可放过 2×rate
// 的瞬时并发（4+4=8 对/秒 > 腾讯矩阵 5/秒），存在触发限频的残余风险；
// 滑动窗口记录窗口内通过时间戳，满员时按最早一次的精确到期时间等待。
// acquire 的同步段（淘汰+判断+入队）无 await，单线程下并发调用各自原子完成。
// ============================================

export interface RateLimiter {
  acquire: () => Promise<void>;
}

/** 创建独立滑动窗口限速器（1s 窗口；满员时精确等待到最早一次过期） */
export function createRateLimiter(ratePerSec: number): RateLimiter {
  const stamps: number[] = [];
  return {
    acquire: async () => {
      for (;;) {
        const now = Date.now();
        // 淘汰滑出 1s 窗口的旧时间戳
        while (stamps.length && now - stamps[0] >= 1000) stamps.shift();
        if (stamps.length < ratePerSec) {
          stamps.push(now);
          return;
        }
        // 精确等待：到最早一次通过满 1s（+5ms 容差防过早醒）
        const wait = 1000 - (now - stamps[0]) + 5;
        await new Promise((r) => setTimeout(r, Math.max(20, wait)));
      }
    }
  };
}

/** 腾讯位置服务源限速（接口上限 5/s） */
export const qqmapLimiter = createRateLimiter(4);

/** 高德源限速（Web 服务 Key：各服务并发 3 次/秒，限 2 留余量） */
export const amapLimiter = createRateLimiter(2);
