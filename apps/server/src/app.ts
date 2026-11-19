/**
 * HTTP 层：两个业务接口 + 统一错误映射。
 *
 * 不在代码里另抄错误码：业务码到 HTTP 状态由 errors.ts 从 contracts/v1/http.json 读取。
 * 请求校验用 Ajv 加载同一份 api.schema.json；响应形状由测试按 Schema 逐条校验。
 */

import { appendFileSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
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
import { createRateLimiter, type RateLimiter, type RateLimitDecision } from './rateLimit.js';
import {
  createObservabilitySink, auditToEvent, type ObservabilitySink, type SafeEvent,
} from './observability.js';

export interface AppDeps {
  config: Config;
  /** B2 的 Release 或 B3 的 ReleaseBundle 都可注入，内部统一成发布包 */
  release?: Release | ReleaseBundle | null;
  store?: TaskStore;
  model?: ModelPort;
  tools?: ToolPort;
  /** B7：可注入限额器与观测落点；测试用假时钟与快照断言 */
  rateLimiter?: RateLimiter;
  observability?: ObservabilitySink;
  /** B7：从请求侧提取身份键（反代后的真实 IP），不信任客户端自报字段 */
  clientKeyOf?: (req: { ip: string }) => string;
}

export interface AppHandle {
  app: FastifyInstance;
  store: TaskStore;
  /** B7：暴露给定时任务与测试，用于限额窗口清理与脱敏事件快照 */
  rateLimiter: RateLimiter;
  observability: ObservabilitySink;
  purgeExpired(): number;
}

export function buildApp(deps: AppDeps): AppHandle {
  const { config } = deps;
  const rawRelease = deps.release === undefined ? DEV_RELEASE : deps.release;
  const bundle = normalizeRelease(rawRelease);
  const store = deps.store ?? new TaskStore({ ttlMs: config.taskTtlMs, deadlineMs: config.taskDeadlineMs });
  const rateLimiter = deps.rateLimiter ?? createRateLimiter({
    maxGlobalInFlight: config.maxGlobalInFlight,
    maxPerClient: config.maxPerClientWindow,
    windowMs: config.rateLimitWindowMs,
  }, store.clock);
  const observability = deps.observability ?? createObservabilitySink(config.observabilityCapacity);
  const clientKeyOf = deps.clientKeyOf ?? ((req: { ip: string }) => req.ip || 'unknown');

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

  /** B7：把限额拒绝转成脱敏事件 + 429；不含身份键，不消耗业务预算 */
  function rejectLimited(decision: RateLimitDecision, startedAt: number): never {
    observability.emit({
      type: 'rate_limited',
      outcome: 'rate_limited',
      durationMs: Math.max(0, Math.floor(store.clock() - startedAt)),
      ...(decision.reason ? { reasons: [decision.reason] } : {}),
    } as SafeEvent);
    const wait = decision.retryAfterMs ?? 1000;
    throw new AppError('RATE_LIMITED', `请求过于频繁，请约 ${Math.ceil(wait / 1000)} 秒后重试。`, true);
  }

  /** B7：审理结果落一条脱敏信号；只带状态枚举与耗时，不带案情/回答/taskId */
  function emitOutcome(outcome: SafeEvent['outcome'], startedAt: number, releaseId?: string): void {
    observability.emit({
      type: 'http_request',
      outcome,
      durationMs: Math.max(0, Math.floor(store.clock() - startedAt)),
      ...(releaseId ? { releaseId } : {}),
    } as SafeEvent);
  }

  /** B7：把应用错误映射成脱敏结果码，不读取 message（message 可能含检索片段） */
  function outcomeFromError(err: unknown): SafeEvent['outcome'] {
    const code = err instanceof AppError ? err.code : 'SERVICE_UNAVAILABLE';
    const map: Record<string, SafeEvent['outcome']> = {
      INVALID_REQUEST: 'invalid_request',
      TASK_EXPIRED: 'task_expired',
      TASK_CONFLICT: 'task_conflict',
      REQUEST_TOO_LARGE: 'request_too_large',
      RATE_LIMITED: 'rate_limited',
      MODEL_UNAVAILABLE: 'model_unavailable',
      SERVICE_UNAVAILABLE: 'service_unavailable',
    };
    return map[code] ?? 'service_unavailable';
  }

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
    const startedAt = store.clock();
    // B7：限额先于一切业务处理，被拒不计预算、不建任务
    const limit = rateLimiter.acquire(clientKeyOf(req));
    if (!limit.allowed) rejectLimited(limit, startedAt);
    let outcome: SafeEvent['outcome'] = 'service_unavailable';
    let releaseId: string | undefined;
    try {
      const body = req.body as unknown;
      if (!v.createRequest(body)) throw invalidRequest('请求不符合契约：' + v.describe(v.createRequest));
      const { narrative } = body as { narrative: string };
      if (!narrative.trim()) throw invalidRequest('案情描述不能为空。');

      const rel = requireRelease();
      releaseId = rel.releaseId;
      const task = store.create({ narrative, releaseId: rel.releaseId, mode: config.mode });
      const unlock = store.lock(task);
      try {
        const result = await advance(task, agentDeps);
        // B7：引用校验审计落点，只带原因码与计数，不含材料正文或案情
        observability.emit(auditToEvent(
          task.lastAudit ?? { rejected: [], corrected: [], registeredBasis: [] },
          rel.releaseId,
          Math.max(0, Math.floor(store.clock() - startedAt)),
        ) as SafeEvent);
        const payload = toResponse(task, result);
        outcome = result.kind === 'clarify' ? 'needs_clarification' : result.status;
        reply.code(200).send(payload);
        return reply;
      } finally {
        unlock();
      }
    } catch (err) {
      outcome = outcomeFromError(err);
      throw err;
    } finally {
      // 每个被限额放行的请求恰好落一条结果事件，且在释放并发槽之前完成
      emitOutcome(outcome, startedAt, releaseId);
      limit.release?.();
    }
  });

  app.post<{ Params: { taskId: string } }>('/api/analysis/:taskId/answers', async (req, reply) => {
    const startedAt = store.clock();
    const limit = rateLimiter.acquire(clientKeyOf(req));
    if (!limit.allowed) rejectLimited(limit, startedAt);
    let outcome: SafeEvent['outcome'] = 'service_unavailable';
    try {
      const body = req.body as unknown;
      if (!v.answerRequest(body)) throw invalidRequest('请求不符合契约：' + v.describe(v.answerRequest));
      const { answers, clarificationId } = body as {
        answers: { questionId: string; answer: string | null }[];
        clarificationId: string;
      };

      const task = store.get(req.params.taskId);
      assertSameRelease(task);

      const cachedEntry = task.replays.get(clarificationId);

      // 先查重放缓存：上一轮已成功处理过的同一份内容要原样返回（成功重放语义），
      // 这时候 task.pending 已经清空，不能先被「没有待答问题」拦成 409。
      if (cachedEntry) {
        const cachedNormalized = normalizeAnswers(answers, cachedEntry.questionIds);
        const cachedHash = hashAnswers(cachedNormalized);
        if (cachedEntry.hash !== cachedHash) {
          throw new AppError('TASK_CONFLICT', '同一轮的回答已提交过，内容不同不能覆盖。', false);
        }
        outcome = task.status === 'pending' ? 'needs_clarification' : task.status;
        reply.code(200).send(cachedEntry.response);
        return reply;
      }

      // RR7：无重放缓存时先占锁再校验。首次补答进入模型后 pending 已清空、锁仍被占用，
      // 此时并发的同一份补答必须在加锁处直接 409 TASK_CONFLICT（可重试），
      // 既不会重复调用模型，也不能先按空问题集把合法回答误判为 400 INVALID_REQUEST。
      const unlock = store.lock(task);
      try {
        const pending = task.pending;
        if (!pending) {
          throw new AppError(
            'TASK_CONFLICT',
            '该任务当前没有待回答的问题，可能正在处理或已结束；请稍后重试或刷新。',
            true,
          );
        }
        if (pending.clarificationId !== clarificationId) {
          throw new AppError('TASK_CONFLICT', '提交的 clarificationId 不是当前轮次，请刷新后重试。', false);
        }
        const questionsOfRound = pending.questions;
        const normalized = normalizeAnswers(answers, questionsOfRound.map((q) => q.id));
        const hash = hashAnswers(normalized);
        const round = task.round + 1;
        const prevAnswersLen = task.answers.length;
        const prevRound = task.round;
        const prevPending = task.pending;
        for (const a of normalized) {
          const q = questionsOfRound.find((x) => x.id === a.questionId);
          task.answers.push({
            round,
            questionId: a.questionId,
            answer: a.answer,
            questionText: q?.text ?? a.questionId,
          });
        }
        task.round = round;
        task.pending = undefined;

        let result: AdvanceResult;
        try {
          result = await advance(task, agentDeps);
        } catch (err) {
          // R1：成功前就改状态，模型失败后再改会损坏可重试状态。
          // 失败时回滚本轮改动，保留同一 clarificationId 供重试；
          // 已发生的模型/工具预算（task.budget）不回滚、继续累计。
          task.answers.length = prevAnswersLen;
          task.round = prevRound;
          task.pending = prevPending;
          throw err;
        }
        // B7：补问轮的引用审计同样落点，只带原因码与计数
        observability.emit(auditToEvent(
          task.lastAudit ?? { rejected: [], corrected: [], registeredBasis: [] },
          task.releaseId,
          Math.max(0, Math.floor(store.clock() - startedAt)),
        ) as SafeEvent);
        const payload = toResponse(task, result);
        task.replays.set(clarificationId, {
          hash,
          response: payload,
          questionIds: questionsOfRound.map((q) => q.id),
        });
        outcome = result.kind === 'clarify' ? 'needs_clarification' : result.status;
        reply.code(200).send(payload);
        return reply;
      } finally {
        unlock();
      }
    } catch (err) {
      outcome = outcomeFromError(err);
      throw err;
    } finally {
      emitOutcome(outcome, startedAt);
      limit.release?.();
    }
  });

  /** B7：健康检查增强。只暴露可聚合的脱敏信号，不含身份键、案情、回答、密钥、taskId */
  app.get('/api/health', async () => {
    const events = observability.snapshot();
    const byOutcome: Record<string, number> = {};
    let rateLimited = 0;
    let citationAudits = 0;
    let sensitiveDropped = observability.droppedCount();
    for (const e of events) {
      if (e.type === 'http_request') byOutcome[e.outcome] = (byOutcome[e.outcome] ?? 0) + 1;
      if (e.type === 'rate_limited') rateLimited += 1;
      if (e.type === 'citation_audit') citationAudits += 1;
    }
    return {
      ok: true,
      mode: config.mode,
      releaseId: bundle ? bundle.releaseId : null,
      releaseReviewed: bundle ? bundle.reviewed : false,
      model: realModelReady(config) ? 'real' : 'fake',
      tasks: store.size(),
      // B7 脱敏聚合信号：全是计数，不回显任何事件明细或身份键
      limits: {
        globalInFlight: rateLimiter.inFlight(),
        maxGlobalInFlight: config.maxGlobalInFlight,
        maxPerClient: config.maxPerClientWindow,
        windowMs: config.rateLimitWindowMs,
      },
      telemetry: {
        requestOutcomes: byOutcome,
        rateLimited,
        citationAudits,
        sensitiveDropped,
        buffer: events.length,
      },
    };
  });

  /** 脱敏留存为典型案例待审草稿（不写入真实身份信息，需法学审核后方可入库） */
  app.post('/api/cases/archive-draft', async (req, reply) => {
    const startedAt = store.clock();
    const limit = rateLimiter.acquire(clientKeyOf(req));
    if (!limit.allowed) rejectLimited(limit, startedAt);
    try {
      const raw = (req.body ?? {}) as Record<string, unknown>;
      const disputeType = typeof raw.disputeType === 'string' ? raw.disputeType.trim().slice(0, 60) : '';
      const summary = typeof raw.summary === 'string' ? raw.summary.trim().slice(0, 1200) : '';
      if (!summary) {
        throw invalidRequest('缺少案情概括，无法留存典型案例草稿。');
      }
      const maskSensitive = (text: string) =>
        text
          .replace(/\b1[3-9]\d{9}\b/g, '[已脱敏手机号]')
          .replace(/\b\d{17}[\dXx]\b/g, '[已脱敏身份证号]')
          .replace(/([张王李赵刘陈杨黄周吴徐孙胡朱高林何郭马罗梁宋郑谢韩唐冯于董萧程曹袁邓许傅沈曾彭吕苏卢蒋蔡贾丁魏薛叶阎余潘杜戴夏钟汪田任姜范方石姚谭廖邹熊金陆郝孔白崔康毛邱秦江史顾侯邵孟龙万段漕钱汤尹黎易常武乔贺赖龚文][某先生女士])/g, '当事人');

      const draftId = `DRAFT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const entry = {
        id: draftId,
        status: 'draft_pending_review',
        archivedAt: new Date().toISOString(),
        disputeType: disputeType || '民间纠纷',
        summary: maskSensitive(summary),
        issues: Array.isArray(raw.issues) ? raw.issues.slice(0, 5).map((x) => maskSensitive(String(x))) : [],
        options: Array.isArray(raw.options) ? raw.options.slice(0, 4).map((x) => maskSensitive(String(x))) : [],
        citationIds: Array.isArray(raw.citationIds) ? raw.citationIds.slice(0, 10).map((x) => String(x)) : [],
        source: '工作台实务脱敏沉淀（待审核）',
      };

      const releasesBase = config.releasesDir || path.resolve(process.cwd(), 'content/releases');
      const draftFile = path.resolve(releasesBase, '..', 'private', 'case-drafts.jsonl');
      mkdirSync(path.dirname(draftFile), { recursive: true });
      try {
        if (statSync(draftFile).size >= 5 * 1024 * 1024) {
          throw new AppError('SERVICE_UNAVAILABLE', '待审案例草稿暂存区已达上限，请联系维护人员归档清理。', false);
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
      appendFileSync(draftFile, JSON.stringify(entry) + '\n', 'utf8');

      reply.code(200).send({
        ok: true,
        id: draftId,
        message: '已完成隐私脱敏并留存为典型案例待审草稿，经人工审核后将纳入知识库。',
      });
      return reply;
    } finally {
      limit.release?.();
    }
  });

  return { app, store, rateLimiter, observability, purgeExpired: () => store.purgeExpired() };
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
