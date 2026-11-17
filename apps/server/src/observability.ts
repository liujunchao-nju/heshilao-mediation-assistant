/**
 * B7 可准备部分：脱敏可观测性落点。
 *
 * 硬约束（AGENTS.md 第 48 行 / 后端任务卡 B7）：
 *  - 日志不记录案情、回答、模型原文、密钥或 taskId；
 *  - 只记录可聚合的计数、固定枚举的原因码、耗时桶、releaseId；
 *  - 写入前对每条事件做脱敏断言，任何可疑值一律拒绝写入并计数，不因漏检而泄露。
 *
 * 本模块是进程内落点，不写磁盘、不联网、不接第三方。真实平台的日志收集/落盘
 * 属 B7 公网交付部分，依赖平台确定后再接，本卡只保证「送进来的事件本身是干净的」。
 */

import type { CitationAudit } from './citations.js';

/** 事件类型：全部是可聚合的运维信号，不含业务正文 */
export type EventType =
  | 'http_request'        // 一次业务请求的结果
  | 'rate_limited'        // 限额拦截
  | 'citation_audit'      // 引用校验的拦截/纠正计数
  | 'task_purged'         // 过期任务清理
  | 'sensitive_dropped';  // 脱敏断言拒绝写入的次数

/** 结果/原因一律用固定枚举，不用自由文本，避免把模型或案情写进日志 */
export type OutcomeCode =
  | 'completed'
  | 'needs_clarification'
  | 'risk_priority'
  | 'limited'
  | 'invalid_request'
  | 'task_expired'
  | 'task_conflict'
  | 'rate_limited'
  | 'model_unavailable'
  | 'service_unavailable'
  | 'request_too_large'
  | 'ok';

/** 允许写入的事件字段。刻意不包含 narrative / answer / report / sourceText / taskId / key。 */
export interface SafeEvent {
  type: EventType;
  /** 固定枚举结果码 */
  outcome: OutcomeCode;
  /** 非负整数计数；耗时用毫秒整数，不用浮点 */
  count?: number;
  durationMs?: number;
  /** 发布包版本标识，属于版本元数据，不是案情 */
  releaseId?: string;
  /** 固定枚举的引用拒绝原因码（由白名单映射得来） */
  reasons?: string[];
}

/** 引用拒绝原因白名单：citations.ts 的中文原因串映射成固定码，不落中文原文 */
const REASON_CODE_MAP: Record<string, string> = {
  '重复 ID': 'DUP_ID',
  '整库存在但本任务未实际取得': 'NOT_IN_TASK',
  '引用不存在于本任务材料': 'ID_NOT_FOUND',
  '跨 release 材料': 'CROSS_RELEASE',
  '发布包中无此依据': 'NO_CANONICAL',
  '网页依据缺 URL 或取得时间': 'WEB_MISSING_META',
  '跨 release 工具结果未登记': 'CROSS_RELEASE_TOOL',
  '规则 basisId 在发布包中不存在，不予登记': 'BASIS_NOT_FOUND',
};

/** 动态原因（含「错误xxx内容被拦截」）只保留大类，不保留拼接的细节 */
function reasonToCode(reason: string): string {
  if (REASON_CODE_MAP[reason]) return REASON_CODE_MAP[reason];
  if (reason.includes('错误') && reason.includes('拦截')) return 'FORGED_CONTENT';
  if (reason.includes('覆盖')) return 'CANONICAL_OVERRIDE';
  return 'OTHER';
}

/**
 * 脱敏断言：拒绝任何把敏感内容混进事件字段的写法。
 * 采取「白名单字段 + 值形态检查」双保险，未知字段直接拒绝，不静默放行。
 */
const SAFE_KEYS = new Set(['type', 'outcome', 'count', 'durationMs', 'releaseId', 'reasons']);
const KEY_FINGERPRINT = /^sk-[A-Za-z0-9._-]{16,}$/;
const TASK_ID_FINGERPRINT = /^[a-f0-9]{32}$/i;
/** 正文特征：长文本、换行、常见案情/回答措辞。原因码都是短 ASCII，不会命中 */
const BODY_LIKE = /[\r\n]|当事人|案情|原告|被告|漏水|欠|回答|协议|第[一二三四五六七八九十百]+条/;

export interface SanitizeResult {
  ok: boolean;
  event: SafeEvent | null;
  droppedReason?: string;
}

export function sanitizeEvent(input: unknown): SanitizeResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, event: null, droppedReason: 'NOT_OBJECT' };
  }
  const raw = input as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!SAFE_KEYS.has(key)) return { ok: false, event: null, droppedReason: 'UNKNOWN_FIELD' };
  }
  // 先做敏感形态扫描，再做字段格式校验：让案情/密钥/taskId 被明确归类为
  // SENSITIVE_VALUE，而不是先被某字段的 ASCII 正则误判为格式错误。
  // 防止把正文/密钥/taskId 伪装进任何字符串字段。
  const scan: string[] = [];
  for (const key of ['type', 'outcome', 'releaseId'] as const) {
    if (typeof raw[key] === 'string') scan.push(raw[key] as string);
  }
  if (Array.isArray(raw.reasons)) {
    for (const r of raw.reasons) if (typeof r === 'string') scan.push(r);
  }
  for (const v of scan) {
    if (KEY_FINGERPRINT.test(v) || TASK_ID_FINGERPRINT.test(v) || BODY_LIKE.test(v) || v.length > 64) {
      return { ok: false, event: null, droppedReason: 'SENSITIVE_VALUE' };
    }
  }

  if (typeof raw.type !== 'string' || !['http_request', 'rate_limited', 'citation_audit', 'task_purged', 'sensitive_dropped'].includes(raw.type)) {
    return { ok: false, event: null, droppedReason: 'BAD_TYPE' };
  }
  if (typeof raw.outcome !== 'string' || ![
    'completed', 'needs_clarification', 'risk_priority', 'limited', 'invalid_request',
    'task_expired', 'task_conflict', 'rate_limited', 'model_unavailable',
    'service_unavailable', 'request_too_large', 'ok',
  ].includes(raw.outcome)) {
    return { ok: false, event: null, droppedReason: 'BAD_OUTCOME' };
  }
  for (const key of ['count', 'durationMs'] as const) {
    const v = raw[key];
    if (v !== undefined && (!Number.isInteger(v) || (v as number) < 0)) {
      return { ok: false, event: null, droppedReason: 'BAD_NUMBER' };
    }
  }
  if (raw.releaseId !== undefined && (typeof raw.releaseId !== 'string' || !/^[A-Za-z0-9._:-]{1,64}$/.test(raw.releaseId))) {
    return { ok: false, event: null, droppedReason: 'BAD_RELEASE_ID' };
  }
  if (raw.reasons !== undefined) {
    if (!Array.isArray(raw.reasons) || raw.reasons.length > 32) {
      return { ok: false, event: null, droppedReason: 'BAD_REASONS' };
    }
    for (const r of raw.reasons) {
      if (typeof r !== 'string' || !/^[A-Z_]{1,32}$/.test(r)) {
        return { ok: false, event: null, droppedReason: 'BAD_REASON_CODE' };
      }
    }
  }

  return {
    ok: true,
    event: {
      type: raw.type as EventType,
      outcome: raw.outcome as OutcomeCode,
      ...(typeof raw.count === 'number' ? { count: raw.count } : {}),
      ...(typeof raw.durationMs === 'number' ? { durationMs: raw.durationMs } : {}),
      ...(typeof raw.releaseId === 'string' ? { releaseId: raw.releaseId } : {}),
      ...(Array.isArray(raw.reasons) ? { reasons: raw.reasons as string[] } : {}),
    },
  };
}

/** 内存环形缓冲；只存脱敏后的事件，掉电即失，不写磁盘 */
export interface ObservabilitySink {
  emit(event: SafeEvent): void;
  /** 只返回脱敏事件的拷贝，供排查与健康检查聚合；不含 taskId/案情 */
  snapshot(): SafeEvent[];
  /** 脱敏断言拒绝写入的累计次数 */
  droppedCount(): number;
}

export function createObservabilitySink(capacity = 200): ObservabilitySink {
  const max = Math.max(1, Math.floor(capacity));
  const events: SafeEvent[] = [];
  let dropped = 0;
  return {
    emit(event) {
      const result = sanitizeEvent(event);
      if (!result.ok || !result.event) {
        dropped += 1;
        return;
      }
      events.push(result.event);
      if (events.length > max) events.shift();
    },
    snapshot() {
      return events.map((e) => ({ ...e, ...(e.reasons ? { reasons: [...e.reasons] } : {}) }));
    },
    droppedCount() {
      return dropped;
    },
  };
}

/** 把 B3 的引用审计转成脱敏事件：只带计数与原因码，不含 ID 对应的正文或案情 */
export function auditToEvent(audit: CitationAudit, releaseId: string, durationMs: number): SafeEvent {
  const reasons = [
    ...audit.rejected.map((r) => reasonToCode(r.reason)),
    ...audit.corrected.map((r) => 'CANONICAL_OVERRIDE'),
  ];
  return {
    type: 'citation_audit',
    outcome: 'ok',
    count: audit.rejected.length + audit.corrected.length + audit.registeredBasis.length,
    durationMs,
    releaseId,
    ...(reasons.length ? { reasons: [...new Set(reasons)].slice(0, 32) } : {}),
  };
}
