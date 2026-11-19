import type { AnswerRequest, CreateRequest, Error as ApiError, Response } from '../types/api.js';
import type { AnalysisAdapter } from './preview.js';

export class ApiClientError extends Error {
  readonly code: ApiError['code'];
  readonly retryable: boolean;
  readonly httpStatus: number;

  constructor(error: ApiError, httpStatus: number) {
    super(error.message);
    this.name = 'ApiClientError';
    this.code = error.code;
    this.retryable = error.retryable;
    this.httpStatus = httpStatus;
  }
}

const VALID_ERROR_CODES = new Set<ApiError['code']>([
  'INVALID_REQUEST',
  'TASK_EXPIRED',
  'TASK_CONFLICT',
  'REQUEST_TOO_LARGE',
  'MODEL_UNAVAILABLE',
  'RATE_LIMITED',
  'SERVICE_UNAVAILABLE',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function defaultErrorForStatus(status: number): ApiError {
  if (status === 400) return { code: 'INVALID_REQUEST', message: '请求内容不符合要求，请检查后重试。', retryable: false };
  if (status === 409) return { code: 'TASK_CONFLICT', message: '当前任务状态已变更，请勿重复提交。', retryable: false };
  if (status === 410) return { code: 'TASK_EXPIRED', message: '当前分析任务已过期或服务已重启，请重新开始。', retryable: false };
  if (status === 413) return { code: 'REQUEST_TOO_LARGE', message: '输入内容过大，请精简后再试。', retryable: false };
  if (status === 429) return { code: 'RATE_LIMITED', message: '当前请求过多，请稍后再试。', retryable: true };
  return { code: 'SERVICE_UNAVAILABLE', message: '服务暂时不可用，请稍后重试。', retryable: true };
}

function parseErrorPayload(raw: unknown, status: number): ApiError {
  const fallback = defaultErrorForStatus(status);
  if (!isRecord(raw)) return fallback;

  const code = typeof raw.code === 'string' && VALID_ERROR_CODES.has(raw.code as ApiError['code'])
    ? (raw.code as ApiError['code'])
    : fallback.code;
  const message = isNonEmptyString(raw.message) ? raw.message : fallback.message;
  const retryable = typeof raw.retryable === 'boolean' ? raw.retryable : fallback.retryable;

  // Enforce non-retryable semantics for terminal client errors regardless of malformed payloads
  if (status === 400 || status === 410 || status === 413) {
    return { code, message, retryable: false };
  }
  return { code, message, retryable };
}

function validateQuestion(q: unknown): boolean {
  return isRecord(q) && isNonEmptyString(q.id) && isNonEmptyString(q.text) && isNonEmptyString(q.reason);
}

function validateReportShape(report: unknown): boolean {
  if (!isRecord(report)) return false;
  return (
    typeof report.summary === 'string' &&
    isRecord(report.caseProfile) &&
    Array.isArray(report.issues) &&
    Array.isArray(report.options) &&
    Array.isArray(report.talkingPoints) &&
    Array.isArray(report.notices) &&
    Array.isArray(report.citations) &&
    Array.isArray(report.importantUnknowns) &&
    isRecord(report.negotiation)
  );
}

export function validateResponsePayload(raw: unknown): raw is Response {
  if (!isRecord(raw)) return false;
  if (raw.schemaVersion !== '1.0') return false;
  if (!isNonEmptyString(raw.taskId) || !isNonEmptyString(raw.expiresAt) || !isNonEmptyString(raw.releaseId)) {
    return false;
  }
  if (typeof raw.caseSummary !== 'string') return false;
  if (raw.mode !== 'development' && raw.mode !== 'production') return false;

  if (raw.status === 'needs_clarification') {
    if (!isNonEmptyString(raw.clarificationId)) return false;
    if (!Array.isArray(raw.questions) || raw.questions.length === 0) return false;
    return raw.questions.every(validateQuestion);
  }

  if (raw.status === 'completed' || raw.status === 'risk_priority') {
    return validateReportShape(raw.report);
  }

  if (raw.status === 'limited') {
    const validReasons = new Set([
      'insufficient_information',
      'insufficient_sources',
      'out_of_scope',
      'stopped_by_rule',
    ]);
    return (
      typeof raw.limitedReason === 'string' &&
      validReasons.has(raw.limitedReason) &&
      validateReportShape(raw.report)
    );
  }

  return false;
}

export interface HttpAdapterOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

export function createHttpAdapter(options: HttpAdapterOptions = {}): AnalysisAdapter {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const fetchImpl = options.fetchFn ?? globalThis.fetch.bind(globalThis);

  async function postJson(path: string, body: unknown, signal?: AbortSignal, isAnswer = false): Promise<Response> {
    let res: globalThis.Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      throw new ApiClientError(
        {
          code: 'SERVICE_UNAVAILABLE',
          message: isAnswer
            ? '网络连接中断，无法确认服务端是否已处理本次补充，请检查网络后重试。'
            : '无法连接到分析服务，请检查网络或服务是否已启动。',
          retryable: true,
        },
        0,
      );
    }

    let parsed: unknown;
    try {
      const text = await res.text();
      parsed = text ? JSON.parse(text) : null;
    } catch {
      throw new ApiClientError(
        {
          code: 'SERVICE_UNAVAILABLE',
          message: res.ok ? '服务端返回了无法解析的响应格式。' : `服务响应异常（HTTP ${res.status}），请稍后重试。`,
          retryable: !res.ok && res.status >= 500,
        },
        res.status,
      );
    }

    if (!res.ok) {
      throw new ApiClientError(parseErrorPayload(parsed, res.status), res.status);
    }

    if (!validateResponsePayload(parsed)) {
      throw new ApiClientError(
        {
          code: 'SERVICE_UNAVAILABLE',
          message: '服务端响应不符合契约格式，请稍后重试或联系维护人员。',
          retryable: false,
        },
        res.status,
      );
    }

    return parsed;
  }

  return {
    create(input: CreateRequest, signal?: AbortSignal) {
      if (!input.narrative.trim()) {
        return Promise.reject(
          new ApiClientError({ code: 'INVALID_REQUEST', message: '请先填写案件描述。', retryable: false }, 400),
        );
      }
      return postJson('/api/analysis', { narrative: input.narrative }, signal, false);
    },

    answer(taskId: string, input: AnswerRequest, signal?: AbortSignal) {
      if (!taskId.trim()) {
        return Promise.reject(
          new ApiClientError({ code: 'TASK_EXPIRED', message: '当前任务无效，请重新开始。', retryable: false }, 410),
        );
      }
      return postJson(`/api/analysis/${encodeURIComponent(taskId)}/answers`, input, signal, true);
    },
  };
}

export interface ArchiveDraftPayload {
  disputeType: string;
  summary: string;
  issues: string[];
  options: string[];
  citationIds: string[];
}

export async function archiveCaseDraft(
  payload: ArchiveDraftPayload,
  isPreview = false,
): Promise<{ ok: boolean; id: string; message: string }> {
  if (isPreview) {
    return {
      ok: true,
      id: 'DRAFT-PREVIEW',
      message: '演示模式下已完成隐私脱敏模拟，正式服务将留存为待审案例草稿。',
    };
  }
  const response = await fetch('/api/cases/archive-draft', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !raw || raw.ok !== true) {
    throw new Error((raw?.message as string) || '脱敏留存失败，请稍后重试。');
  }
  return {
    ok: true,
    id: String(raw.id || ''),
    message: String(raw.message || '已脱敏留存为典型案例待审草稿。'),
  };
}
