/**
 * HTTP 层：两个业务接口 + 统一错误映射。
 *
 * 不在代码里另抄错误码：业务码到 HTTP 状态由 errors.ts 从 contracts/v1/http.json 读取。
 * 请求校验用 Ajv 加载同一份 api.schema.json；响应形状由测试按 Schema 逐条校验。
 */

import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from './config.js';
import { realModelReady } from './config.js';
import { AppError, invalidRequest } from './errors.js';
import { TaskStore, type Question, type Task } from './store.js';
import { getValidators } from './validation.js';
import { advance, type AgentDeps } from './agent.js';
import type { Release } from './content/devRelease.js';
import { DEV_RELEASE } from './content/devRelease.js';
import {
  normalizeRelease, assertProductionReady, EMPTY_DEV_BUNDLE, type ReleaseBundle,
} from './content/release.js';
import { createReleaseSearchTools } from './content/releaseSearch.js';
import { createFakeModel } from './dev/fakeModel.js';
import { createDeepSeekModel } from './model/deepseekModel.js';
import type { RuleSummary } from './model/prompts.js';
import type { ModelPort, ToolPort } from './ports.js';

export interface AppDeps {
  config: Config;
  /** B2 的 Release 或 B3 的 ReleaseBundle 都可注入，内部统一成发布包 */
  release?: Release | ReleaseBundle | null;
  store?: TaskStore;
  model?: ModelPort;
  tools?: ToolPort;
}

export interface AppHandle {
  app: FastifyInstance;
  store: TaskStore;
}

export function buildApp(deps: AppDeps): AppHandle {
  const { config } = deps;
  const rawRelease = deps.release === undefined ? DEV_RELEASE : deps.release;
  const bundle = normalizeRelease(rawRelease);
  const store = deps.store ?? new TaskStore({ ttlMs: config.taskTtlMs, deadlineMs: config.taskDeadlineMs });

  // 真实模型优先：配置齐全就用真实模型，否则回落假模型（开发态）。
  // 生产模式没有真实模型时一律拒绝，不允许用假模型冒充正式服务。
  const usingRealModel = realModelReady(config);
  const model: ModelPort = deps.model ?? (usingRealModel
    ? createDeepSeekModel({ config, rules: ruleSummaries(bundle) })
    : createFakeModel());

  // 工具只在同一 release 内检索（B1 的目录接发布包）
  const tools: ToolPort | null = deps.tools ?? (bundle ? createReleaseSearchTools(bundle) : null);

  const agentDeps: AgentDeps = {
    model,
    tools: tools ?? {
      async run() {
        return [];
      },
    },
    config,
    release: bundle ?? EMPTY_DEV_BUNDLE,
    now: store.clock,
  };

  const app = Fastify({ logger: false, bodyLimit: config.maxBodyBytes });
  const v = getValidators();

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppError) {
      reply.code(err.httpStatus).send(err.toBody());
      return;
    }
    const code = (err as { code?: string }).code || '';
    if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      reply.code(413).send({ code: 'REQUEST_TOO_LARGE', message: '请求体过大，请精简后重试。', retryable: false });
      return;
    }
    if (code === 'FST_ERR_CTP_INVALID_JSON_BODY' || code === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
      reply.code(400).send({ code: 'INVALID_REQUEST', message: '请求体不是合法 JSON。', retryable: false });
      return;
    }
    reply.code(500).send({ code: 'SERVICE_UNAVAILABLE', message: '服务内部错误。', retryable: true });
  });

  /** 生产模式必须有已审核且非空资料／规则的发布包，并已接入真实模型 */
  function requireRelease(): ReleaseBundle {
    if (config.mode === 'production' && !realModelReady(config)) {
      throw new AppError('SERVICE_UNAVAILABLE', '正式服务尚未接入真实模型，请稍后再试。', false);
    }
    return assertProductionReady(bundle, config.mode);
  }

  /** 同一任务锁定发布版本，中途发布包换版一律拒绝，不静默切版本 */
  function assertSameRelease(task: { releaseId: string }): void {
    if (task.releaseId !== requireRelease().releaseId) {
      throw new AppError(
        'SERVICE_UNAVAILABLE',
        '任务资料版本不一致，当前发布包已换版，请重新开始分析。',
        false,
      );
    }
  }

  app.post('/api/analysis', async (req, reply) => {
    const body = req.body as unknown;
    if (!v.createRequest(body)) {
      throw invalidRequest('请求不符合契约：' + v.describe(v.createRequest));
    }
    const { narrative } = body as { narrative: string };
    if (!narrative.trim()) throw invalidRequest('案情描述不能为空。');

    const rel = requireRelease();
    const task = store.create({ narrative, releaseId: rel.releaseId, mode: config.mode });
    const unlock = store.lock(task);
    try {
      const result = await advance(task, agentDeps);
      const payload = toResponse(task, result);
      reply.code(200).send(payload);
      return reply;
    } finally {
      unlock();
    }
  });

  app.post<{ Params: { taskId: string } }>('/api/analysis/:taskId/answers', async (req, reply) => {
    const body = req.body as unknown;
    if (!v.answerRequest(body)) {
      throw invalidRequest('请求不符合契约：' + v.describe(v.answerRequest));
    }
    const { answers, clarificationId } = body as {
      answers: { questionId: string; answer: string | null }[];
      clarificationId: string;
    };

    const task = store.get(req.params.taskId);
    assertSameRelease(task);

    const cachedEntry = task.replays.get(clarificationId);
    const allowedIds = cachedEntry
      ? cachedEntry.questionIds
      : (task.pending?.questions ?? []).map((q) => q.id);
    const normalized = normalizeAnswers(answers, allowedIds);
    const hash = hashAnswers(normalized);

    // 先查重放缓存：上一轮已成功处理过的同一份内容要原样返回，
    // 这时候 task.pending 已经清空，不能先被「没有待答问题」拦成 409。
    if (cachedEntry) {
      if (cachedEntry.hash !== hash) {
        throw new AppError('TASK_CONFLICT', '同一轮的回答已提交过，内容不同不能覆盖。', false);
      }
      reply.code(200).send(cachedEntry.response);
      return reply;
    }

    if (!task.pending) {
      throw new AppError('TASK_CONFLICT', '该任务当前没有待回答的问题，可能已结束或已提交过。', false);
    }
    if (task.pending.clarificationId !== clarificationId) {
      throw new AppError('TASK_CONFLICT', '提交的 clarificationId 不是当前轮次，请刷新后重试。', false);
    }

    const unlock = store.lock(task);
    try {
      const questionsOfRound = task.pending.questions;
      const round = task.round + 1;
      for (const a of normalized) {
        task.answers.push({ round, questionId: a.questionId, answer: a.answer });
      }
      task.round = round;
      task.pending = undefined;

      const result = await advance(task, agentDeps);
      const payload = toResponse(task, result);
      task.replays.set(clarificationId, {
        hash,
        response: payload,
        questionIds: questionsOfRound.map((q) => q.id),
      });
      reply.code(200).send(payload);
      return reply;
    } finally {
      unlock();
    }
  });

  app.get('/api/health', async () => ({
    ok: true,
    mode: config.mode,
    releaseId: bundle ? bundle.releaseId : null,
    releaseReviewed: bundle ? bundle.reviewed : false,
    model: realModelReady(config) ? 'real' : 'fake',
    tasks: store.size(),
  }));

  return { app, store };
}

type AdvanceResult = Awaited<ReturnType<typeof advance>>;

/** 把发布包里的已审核规则整理成送模用的清单；草稿与停用不进提示词 */
export function ruleSummaries(bundle: ReleaseBundle | null): RuleSummary[] {
  if (!bundle) return [];
  return bundle.rules
    .filter((r) => r.status === 'reviewed')
    .map((r) => ({
      id: r.id,
      title: r.title,
      effect: r.effect,
      instruction: r.instruction,
      ...(r.appliesWhen ? { appliesWhen: r.appliesWhen } : {}),
      ...(r.whenUnknown ? { whenUnknown: r.whenUnknown } : {}),
      ...(r.exceptions ? { exceptions: r.exceptions } : {}),
      basisIds: r.basisIds,
    }));
}

function baseOf(task: Task): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    taskId: task.id,
    expiresAt: new Date(task.expiresAt).toISOString(),
    caseSummary: task.caseSummary || '（暂无案情概括）',
    releaseId: task.releaseId,
    mode: task.mode,
  };
}

function toResponse(task: Task, result: AdvanceResult): Record<string, unknown> {
  if (result.kind === 'clarify') {
    task.status = 'needs_clarification';
    task.pending = { clarificationId: result.clarificationId, questions: result.questions };
    return {
      ...baseOf(task),
      caseSummary: result.caseSummary,
      status: 'needs_clarification',
      clarificationId: result.clarificationId,
      questions: result.questions,
    };
  }

  task.status = result.status;
  const payload: Record<string, unknown> = {
    ...baseOf(task),
    caseSummary: result.caseSummary,
    status: result.status,
    report: result.report,
  };
  if (result.status === 'limited' && result.limitedReason) {
    payload.limitedReason = result.limitedReason;
  }
  return payload;
}

function normalizeAnswers(
  submitted: { questionId: string; answer: string | null }[],
  questionIds: string[],
): { questionId: string; answer: string | null }[] {
  const allowed = new Set(questionIds);
  const given = new Map<string, string | null>();

  for (const item of submitted) {
    if (!allowed.has(item.questionId)) {
      throw invalidRequest(`问题 ID 不属于本轮：${item.questionId}`);
    }
    if (given.has(item.questionId)) {
      throw invalidRequest(`问题 ID 重复提交：${item.questionId}`);
    }
    const raw = item.answer;
    const value = typeof raw === 'string' ? raw.trim() : raw;
    given.set(item.questionId, value === '' ? null : value);
  }

  // answers=[] 或漏答：本轮问题一律记未知，不替当事人补事实
  return questionIds.map((id) => ({ questionId: id, answer: given.has(id) ? given.get(id) ?? null : null }));
}

function hashAnswers(list: { questionId: string; answer: string | null }[]): string {
  return JSON.stringify([...list].sort((a, b) => a.questionId.localeCompare(b.questionId)));
}
