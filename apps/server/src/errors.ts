/**
 * 统一错误。业务码到 HTTP 状态的映射直接读 contracts/v1/http.json，
 * 不在代码里另抄一份，避免两处不一致。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findContractsDir } from './validation.js';

export type ErrorCode =
  | 'INVALID_REQUEST'
  | 'TASK_EXPIRED'
  | 'TASK_CONFLICT'
  | 'REQUEST_TOO_LARGE'
  | 'MODEL_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE';

const FALLBACK_STATUS: Record<ErrorCode, number> = {
  INVALID_REQUEST: 400,
  TASK_EXPIRED: 410,
  TASK_CONFLICT: 409,
  REQUEST_TOO_LARGE: 413,
  MODEL_UNAVAILABLE: 503,
  RATE_LIMITED: 429,
  SERVICE_UNAVAILABLE: 503,
};

let httpMap: Record<string, number> | null = null;

function loadHttpMap(): Record<string, number> {
  if (httpMap) return httpMap;
  try {
    const dir = findContractsDir();
    const raw = JSON.parse(readFileSync(path.join(dir, 'http.json'), 'utf8')) as {
      httpErrors?: Record<string, number>;
    };
    httpMap = raw.httpErrors && Object.keys(raw.httpErrors).length ? raw.httpErrors : FALLBACK_STATUS;
  } catch {
    httpMap = FALLBACK_STATUS;
  }
  return httpMap;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = loadHttpMap()[code] ?? FALLBACK_STATUS[code];
    this.retryable = retryable;
  }

  toBody(): { code: ErrorCode; message: string; retryable: boolean } {
    return { code: this.code, message: this.message, retryable: this.retryable };
  }
}

export function invalidRequest(message: string): AppError {
  return new AppError('INVALID_REQUEST', message, false);
}
