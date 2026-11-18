import fixtures from '../../fixtures/responses.json';
import type { AnswerRequest, CreateRequest, Error as ApiError, Response } from '../types/api.js';

export type PreviewScenario = 'standard' | 'single' | 'direct' | 'risk' | 'limited' | 'stopped' | 'error';

export const previewScenarios: { id: PreviewScenario; label: string }[] = [
  { id: 'standard', label: '两题后查看报告' },
  { id: 'single', label: '一题后查看报告' },
  { id: 'direct', label: '直接查看报告' },
  { id: 'risk', label: '风险优先' },
  { id: 'limited', label: '信息不足' },
  { id: 'stopped', label: '规则停止' },
  { id: 'error', label: '请求失败' },
];

export interface AnalysisAdapter {
  create(input: CreateRequest, signal?: AbortSignal): Promise<Response>;
  answer(taskId: string, input: AnswerRequest, signal?: AbortSignal): Promise<Response>;
}

export class PreviewError extends Error {
  readonly code: ApiError['code'];
  readonly retryable: boolean;
  readonly httpStatus: number;

  constructor(error: ApiError, httpStatus: number) {
    super(error.message);
    this.name = 'PreviewError';
    this.code = error.code;
    this.retryable = error.retryable;
    this.httpStatus = httpStatus;
  }
}

interface PreviewTask {
  questionIds: string[];
  clarificationId?: string;
  answerKey?: string;
  result?: Response;
  busy: boolean;
}

function responseFixture(id: string): Response {
  const fixture = fixtures.scenarios.find((item) => item.id === id);
  if (!fixture || fixture.httpStatus !== 200) throw new Error('预览素材未配置。');
  // Each payload is checked against the canonical Schema by fixtures/check.py.
  return structuredClone(fixture.payload) as unknown as Response;
}

function errorFixture(id: string): PreviewError {
  const fixture = fixtures.scenarios.find((item) => item.id === id);
  if (!fixture || fixture.httpStatus === 200) throw new Error('预览错误素材未配置。');
  return new PreviewError(structuredClone(fixture.payload) as unknown as ApiError, fixture.httpStatus);
}

function abortError(): DOMException {
  return new DOMException('已取消本次预览等待。', 'AbortError');
}

function wait(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const timer = setTimeout(() => { cleanup(); resolve(); }, delayMs);
    const onAbort = () => { clearTimeout(timer); cleanup(); reject(abortError()); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function safeUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Fixed, explicitly selected simulations. No network, storage, logging, or input classification. */
export function createPreviewAdapter(scenario: PreviewScenario = 'standard', delayMs = 650): AnalysisAdapter {
  const tasks = new Map<string, PreviewTask>();
  const delay = Number.isFinite(delayMs) ? Math.max(0, delayMs) : 650;

  return {
    async create(input, signal) {
      await wait(delay, signal);
      if (!input.narrative.trim()) throw errorFixture('error-invalid_request');
      if (scenario === 'error') throw errorFixture('error-model_unavailable');

      const fixtureId = {
        standard: 'clarification-two', single: 'clarification-one', direct: 'completed-full', risk: 'risk-priority',
        limited: 'limited-insufficient_information', stopped: 'limited-stopped_by_rule',
      }[scenario];
      const response = responseFixture(fixtureId);
      response.taskId = `preview-${safeUuid()}`;
      if (response.status === 'needs_clarification') {
        response.clarificationId = `${response.taskId}-clarification`;
        tasks.set(response.taskId, {
          questionIds: response.questions.map((question) => question.id),
          clarificationId: response.clarificationId, busy: false,
        });
      } else {
        tasks.set(response.taskId, { questionIds: [], result: structuredClone(response), busy: false });
      }
      return response;
    },

    async answer(taskId, input, signal) {
      if (signal?.aborted) throw abortError();
      const task = tasks.get(taskId);
      if (!task) throw errorFixture('error-task_expired');
      if (task.busy || !task.clarificationId || input.clarificationId !== task.clarificationId) {
        throw errorFixture('error-task_conflict');
      }

      const supplied = new Map<string, string | null>();
      for (const answer of input.answers) {
        if (supplied.has(answer.questionId) || !task.questionIds.includes(answer.questionId)) {
          throw errorFixture('error-invalid_request');
        }
        supplied.set(answer.questionId, answer.answer?.trim() || null);
      }
      const answerKey = JSON.stringify(task.questionIds.map((id) => supplied.get(id) ?? null));
      if (task.answerKey !== undefined && task.answerKey !== answerKey) throw errorFixture('error-task_conflict');

      task.busy = true;
      try {
        await wait(delay, signal);
        if (!task.result) {
          task.result = responseFixture('completed-full');
          task.result.taskId = taskId;
          task.answerKey = answerKey;
        }
        return structuredClone(task.result);
      } finally {
        task.busy = false;
      }
    },
  };
}
