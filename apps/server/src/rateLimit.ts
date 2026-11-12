/**
 * B7 可准备部分：限额（单客户端速率 + 全局并发）。
 *
 * 硬约束（后端任务卡 B7 资源项）：
 *  - 全局与单客户端限额都要验证；超时、并发锁、过期清理有确定行为；
 *  - 限额状态是**进程内**的，单进程默认实现；多实例部署必须替换为共享存储
 *    （Redis 等）并在平台确定后接，否则每个实例各算一份，限额形同虚设。
 *  - 被限额的请求不得消耗模型/工具预算：限额判定发生在建任务与调用模型之前。
 *  - 每个 acquire 返回**独立**的 release 闭包，释放的只能是自己占的那个槽；
 *    迟到的异步结果重复 release 不会误释放别的请求（幂等）。
 *
 * 身份键由调用方从请求侧提取（如反代后的真实 IP），不信任客户端自报字段；
 * 本模块不记录身份键本身到任何日志，只做计数。
 */

export interface RateLimitConfig {
  /** 全局同时在处理的请求数上限 */
  maxGlobalInFlight: number;
  /** 单身份键在窗口内允许的请求数 */
  maxPerClient: number;
  /** 滑动窗口长度（毫秒） */
  windowMs: number;
}

export const DEFAULT_RATE_LIMIT: RateLimitConfig = {
  maxGlobalInFlight: 8,
  maxPerClient: 30,
  windowMs: 60_000,
};

export interface RateLimitDecision {
  allowed: boolean;
  /** 被拒的原因码，用于脱敏事件与错误提示；不含身份键 */
  reason?: 'GLOBAL_BUSY' | 'CLIENT_BUSY' | 'CLIENT_EXHAUSTED';
  /** 建议的重试等待毫秒；前端可据此退避 */
  retryAfterMs?: number;
  /** 放行时的独占释放句柄；只允许释放自己占的槽，重复调用无效 */
  release?: () => void;
}

export interface RateLimiter {
  /** 预检：不占槽位，只判断当前是否放行 */
  check(key: string): RateLimitDecision;
  /** 进入处理：占全局并发槽 + 单客户端窗口计数；调用方必须在 finally 调用 decision.release() */
  acquire(key: string): RateLimitDecision;
  /** 当前全局在途数，供健康检查聚合；不暴露任何身份键 */
  inFlight(): number;
  /** 清理窗口内已无时间戳的空桶，返回清理条数；由定时清理调用 */
  prune(now?: number): number;
}

export function createRateLimiter(
  config: RateLimitConfig,
  now: () => number = () => Date.now(),
): RateLimiter {
  const global = Math.max(1, Math.floor(config.maxGlobalInFlight));
  const perClient = Math.max(1, Math.floor(config.maxPerClient));
  const windowMs = Math.max(1, Math.floor(config.windowMs));
  /** 身份键 -> 窗口内的时间戳队列（只存数字，不存身份对应的业务数据） */
  const windows = new Map<string, number[]>();
  let inFlightCount = 0;

  function pruneWindow(key: string, t: number): number[] {
    const cutoff = t - windowMs;
    const kept = (windows.get(key) ?? []).filter((ts) => ts > cutoff);
    if (kept.length) windows.set(key, kept);
    else windows.delete(key);
    return kept;
  }

  function check(key: string): RateLimitDecision {
    const t = now();
    if (inFlightCount >= global) {
      return { allowed: false, reason: 'GLOBAL_BUSY', retryAfterMs: 1000 };
    }
    const bucket = pruneWindow(key, t);
    if (bucket.length >= perClient) {
      const oldest = bucket[0]!;
      return {
        allowed: false,
        reason: 'CLIENT_EXHAUSTED',
        retryAfterMs: Math.max(1, oldest + windowMs - t),
      };
    }
    return { allowed: true };
  }

  return {
    check,
    acquire(key) {
      const decision = check(key);
      if (!decision.allowed) return decision;
      // 记录本次请求的时间戳（速率限制按发起次数计，不随 release 回退）
      const bucket = windows.get(key) ?? [];
      bucket.push(now());
      windows.set(key, bucket);
      // 独立释放句柄：幂等，且只减自己占的全局槽
      let released = false;
      inFlightCount += 1;
      const release = () => {
        if (released) return;
        released = true;
        inFlightCount = Math.max(0, inFlightCount - 1);
      };
      return { allowed: true, release };
    },
    inFlight() {
      return inFlightCount;
    },
    prune(t = now()) {
      let n = 0;
      for (const key of [...windows.keys()]) {
        const before = windows.get(key)!.length;
        const kept = pruneWindow(key, t);
        if (before > 0 && kept.length === 0) n += 1;
      }
      return n;
    },
  };
}
