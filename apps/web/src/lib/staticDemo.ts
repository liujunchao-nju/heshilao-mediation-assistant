import captured from './staticDemoCases.json' with { type: 'json' };
import type { AnswerRequest, Response } from '../types/api.js';
import { PreviewError, type AnalysisAdapter } from './preview.js';

type CaseKey = keyof typeof captured;

interface StaticTask {
  key: CaseKey;
  questionIds: string[];
  clarificationId?: string;
  answerKey?: string;
  result?: Response;
  busy: boolean;
}

function abortError(): DOMException {
  return new DOMException('已取消本次演示等待。', 'AbortError');
}

function wait(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function safeUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function pickCaseKey(narrative: string): CaseKey {
  const text = narrative.trim();
  if (/家暴|殴打|拳打|暴力|威胁|报警|保护令|打人|拘禁|摔砸/.test(text)) {
    return 'domestic_violence';
  }
  if (/欠薪|工资|劳务|泥瓦工|包工头|拖欠|结算|工钱|薪酬/.test(text)) {
    return 'wage_arrears';
  }
  if (/押金|租房|退租|房东|承租|划痕|扣留|租赁/.test(text)) {
    return 'deposit_dispute';
  }
  return 'water_leak';
}

function cloneResponse(raw: unknown, taskId: string, clarificationId?: string): Response {
  const res = structuredClone(raw) as Response;
  res.taskId = taskId;
  res.expiresAt = '2099-01-01T00:00:00+08:00';
  if (res.status === 'needs_clarification' && clarificationId) {
    res.clarificationId = clarificationId;
  }
  return res;
}

export async function getStaticDemoDirectReport(delayMs = 250, signal?: AbortSignal): Promise<Response> {
  await wait(delayMs, signal);
  const taskId = `preview-demo-direct-${safeUuid()}`;
  return cloneResponse(captured.water_leak.step2, taskId);
}

/** Static GitHub Pages replay adapter backed by curated production snapshots (v15-20261120). */
export function createStaticDemoAdapter(delayMs = 550): AnalysisAdapter {
  const tasks = new Map<string, StaticTask>();
  const delay = Number.isFinite(delayMs) ? Math.max(0, delayMs) : 550;

  return {
    async create(input, signal) {
      await wait(delay, signal);
      if (!input.narrative.trim()) {
        throw new PreviewError(
          { code: 'INVALID_REQUEST', message: '请先填写案件描述。', retryable: false },
          400,
        );
      }

      const key = pickCaseKey(input.narrative);
      const entry = captured[key];
      const taskId = `preview-demo-${safeUuid()}`;
      const clarificationId = `${taskId}-clarification`;
      const response = cloneResponse(entry.step1, taskId, clarificationId);

      if (response.status === 'needs_clarification') {
        tasks.set(taskId, {
          key,
          questionIds: response.questions.map((q) => q.id),
          clarificationId: response.clarificationId,
          busy: false,
        });
      } else {
        tasks.set(taskId, {
          key,
          questionIds: [],
          result: structuredClone(response),
          busy: false,
        });
      }
      return response;
    },

    async answer(taskId: string, input: AnswerRequest, signal?: AbortSignal) {
      if (signal?.aborted) throw abortError();
      const task = tasks.get(taskId);
      if (!task) {
        throw new PreviewError(
          { code: 'TASK_EXPIRED', message: '当前演示任务已失效，请重新发起。', retryable: false },
          410,
        );
      }
      if (task.busy || !task.clarificationId || input.clarificationId !== task.clarificationId) {
        throw new PreviewError(
          { code: 'TASK_CONFLICT', message: '当前任务状态已变更，请勿重复提交。', retryable: false },
          409,
        );
      }

      const supplied = new Map<string, string | null>();
      for (const ans of input.answers) {
        if (supplied.has(ans.questionId) || !task.questionIds.includes(ans.questionId)) {
          throw new PreviewError(
            { code: 'INVALID_REQUEST', message: '请求内容不符合要求，请检查后重试。', retryable: false },
            400,
          );
        }
        supplied.set(ans.questionId, ans.answer?.trim() || null);
      }
      const answerKey = JSON.stringify(task.questionIds.map((id) => supplied.get(id) ?? null));
      if (task.answerKey !== undefined && task.answerKey !== answerKey) {
        throw new PreviewError(
          { code: 'TASK_CONFLICT', message: '已提交的补充回答不可更改。', retryable: false },
          409,
        );
      }

      task.busy = true;
      try {
        await wait(delay, signal);
        if (!task.result) {
          const entry = captured[task.key];
          const step2Payload = entry.step2 ?? entry.step1;
          task.result = cloneResponse(step2Payload, taskId);
          task.answerKey = answerKey;
        }
        return structuredClone(task.result);
      } finally {
        task.busy = false;
      }
    },
  };
}
