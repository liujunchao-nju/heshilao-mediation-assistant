/**
 * 任务推进：模型决定 clarify / tools / finish，后端执行并校验。
 *
 * 三条硬边界（AGENTS.md / 后端任务卡 B3）：
 *  1. 轮次、预算由服务端累计，不看客户端上送；
 *  2. 模型只给引用 ID 与规则 ID，出处由后端从**本任务实际取得的材料**、
 *     effect 由后端从**当前发布包**解析，不信任模型自报；
 *  3. 每个模型动作（含 tools / clarify）执行前都检查 matchedRuleIds，
 *     urgent / stop 立即短路，不等 finish；风险跨请求累积在 task.ruleState 上。
 */

import type { Config } from './config.js';
import type { Task } from './store.js';
import { AppError } from './errors.js';
import { getValidators } from './validation.js';
import type { ModelPort, ToolPort, Material, DecideInput, ToolRequest } from './ports.js';
import type { ModelDecision, Report } from './types/api.js';
import type { ReleaseBundle } from './content/release.js';
import type { RuleState } from './rules.js';
import {
  resolveMatchedRules, mergeRuleState, dominantEffect, effectOutcome,
  type RuleOutcome, type LimitedReason,
} from './rules.js';
import {
  makeAudit, registerRuleBasis, collectCitationIds, buildCitations, filterCitationIds,
  type CitationAudit,
} from './citations.js';

export interface AgentDeps {
  model: ModelPort;
  tools: ToolPort;
  config: Config;
  release: ReleaseBundle;
  /** 时钟；与任务存储保持一致，测试可用假时钟推进 */
  now?: () => number;
}

export type AdvanceResult =
  | { kind: 'clarify'; caseSummary: string; clarificationId: string; questions: import('./store.js').Question[] }
  | {
      kind: 'report';
      caseSummary: string;
      status: 'completed' | 'risk_priority' | 'limited';
      report: Report;
      limitedReason?: LimitedReason;
    };

const MAX_TOOL_HOPS = 3;

/** 模型侧错误的已知码；其他异常一律按内部错误处理，不把上游原文透给前端 */
const MODEL_ERROR_CODES = new Set([
  'NO_MODEL', 'MODEL_TIMEOUT', 'MODEL_HTTP', 'MODEL_NETWORK',
  'BAD_JSON', 'EMPTY_CONTENT', 'BAD_DECISION',
]);

function toAppError(err: unknown): AppError {
  const e = err as { code?: unknown; message?: unknown; retryable?: unknown };
  if (e && typeof e.code === 'string' && MODEL_ERROR_CODES.has(e.code) && typeof e.message === 'string') {
    // 预算已耗尽时不可重试；其余按模型调用是否可恢复决定
    const retryable = e.retryable !== false;
    return new AppError('MODEL_UNAVAILABLE', e.message, retryable);
  }
  return new AppError('MODEL_UNAVAILABLE', '模型调用失败，本次分析未完成。', true);
}

/** 白名单外的工具名与越界参数一律拒绝，不「尽力执行」 */
function validateToolRequest(req: { name: string; arguments: unknown }): void {
  const v = getValidators();
  const name = String(req.name);
  const args = req.arguments as Record<string, unknown>;
  if (name === 'search_knowledge') {
    if (!v.knowledgeQuery(args)) {
      throw new AppError(
        'MODEL_UNAVAILABLE',
        `模型请求的检索参数不符合契约：${v.describe(v.knowledgeQuery)}`,
        false,
      );
    }
    return;
  }
  if (name === 'search_official_sources') {
    if (!v.webQuery(args)) {
      throw new AppError(
        'MODEL_UNAVAILABLE',
        `模型请求的联网参数不符合契约：${v.describe(v.webQuery)}`,
        false,
      );
    }
    return;
  }
  throw new AppError('MODEL_UNAVAILABLE', `模型请求了白名单之外的工具：${name}`, false);
}

export async function advance(task: Task, deps: AgentDeps): Promise<AdvanceResult> {
  const now = deps.now ?? (() => Date.now());
  // 材料与规则状态都挂在 Task 上：补问后的下一轮仍能引用上一轮取得的依据，
  // 且上一轮命中的风险不会因为后续模型漏报而消失。
  const materials = task.materials;
  const audit: CitationAudit = makeAudit();
  // B7：把审计引用挂到任务上，HTTP 层据此落一条脱敏计数事件；
  // 审计对象只含材料 ID 与原因码，不含案情/回答/原文，不会因悬挂而泄露正文。
  task.lastAudit = audit;
  /** 有界修正：模型输出不合契约时，最多带修正提示重试一次 */
  let repairHint: string | undefined;
  /** 已有材料后仍要求检索，最多提示一次 */
  let composeReminderSent = false;

  for (let hop = 0; hop <= MAX_TOOL_HOPS; hop += 1) {
    if (task.budget.modelCalls >= deps.config.maxModelCallsPerTask) {
      // 整任务预算耗尽：不可重试，用户继续补答也只会再次耗尽
      throw new AppError(
        'MODEL_UNAVAILABLE',
        '本次任务的模型调用预算已用尽，请新建任务重新开始。',
        false,
      );
    }
    if (task.deadlineAt <= now()) {
      throw new AppError('MODEL_UNAVAILABLE', '本次任务已超出技术时限，请新建任务重新开始。', false);
    }
    task.budget.modelCalls += 1;

    const input: DecideInput = {
      narrative: task.narrative,
      answers: task.answers.map((a) => ({ round: a.round, questionId: a.questionId, answer: a.answer, questionText: a.questionText })),
      round: task.round,
      maxQuestions: deps.config.maxQuestionsPerRound,
      maxRounds: deps.config.maxClarificationRounds,
      materials,
      ...(repairHint ? { repairHint } : {}),
    };

    let decision: ModelDecision;
    try {
      decision = await deps.model.decide(input);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (!repairHint && (code === 'BAD_JSON' || code === 'BAD_DECISION')) {
        // 一次有界重试：带上契约错误说明，重试照样计入预算
        repairHint = `上一次输出不符合约定：${(err as { message?: string }).message ?? ''}。请只输出符合约定的一个 JSON 对象。`;
        continue;
      }
      throw toAppError(err);
    }
    repairHint = undefined;
    // 迟到结果隔离：模型调用耗时把任务推过截止时间后到达的结果不再采用，
    // 但已发生的调用照样计入预算。
    if (task.deadlineAt <= now()) {
      throw new AppError('MODEL_UNAVAILABLE', '本次任务已超出技术时限，请新建任务重新开始。', false);
    }

    // 规则在任何动作之前解析并执行；未知 ID 抛错，草稿/停用不进入 active
    const resolution = resolveMatchedRules(decision.matchedRuleIds ?? [], deps.release);
    task.ruleState = mergeRuleState(task.ruleState, resolution);
    registerRuleBasis(deps.release, resolution.active, task, materials, audit);

    const outcome = effectOutcome(dominantEffect(task.ruleState), task.ruleState);
    if (outcome?.shortCircuit) {
      return ruleDrivenReport(task, deps.release, materials, task.ruleState, outcome, audit);
    }

    if (decision.action === 'tools') {
      if (materials.length > 0) {
        // 已有材料还要求检索：提示一次直接成文；再犯就是模型没有收敛
        if (composeReminderSent) {
          throw new AppError(
            'MODEL_UNAVAILABLE',
            '模型在已取得材料的情况下仍反复要求检索，本次分析未完成。',
            false,
          );
        }
        composeReminderSent = true;
        repairHint = '你已经取得材料，请直接用 action=finish 成文，不要再请求工具。';
        continue;
      }
      if (decision.requests.length > deps.config.maxToolRequestsPerCall) {
        throw new AppError('MODEL_UNAVAILABLE', '模型单次请求的工具条数超过上限。', false);
      }
      for (const req of decision.requests) {
        validateToolRequest(req);
        if (task.budget.toolCalls >= deps.config.maxToolCallsPerTask) {
          throw new AppError('SERVICE_UNAVAILABLE', '本次任务的检索次数已达上限。', true);
        }
        task.budget.toolCalls += 1;
        const found = await deps.tools.run({
          name: req.name,
          arguments: req.arguments as unknown as Record<string, unknown>,
        });
        registerMaterials(found, task, materials, audit);
      }
      continue;
    }

    if (decision.action === 'clarify') {
      task.caseSummary = decision.caseSummary;
      const questions = decision.questions.slice(0, deps.config.maxQuestionsPerRound).map((q) => ({
        id: q.id, text: q.text, reason: q.reason,
      }));
      return {
        kind: 'clarify',
        caseSummary: decision.caseSummary,
        clarificationId: `${task.id}-r${task.round + 1}`,
        questions,
      };
    }

    if (!task.caseSummary) task.caseSummary = truncate(task.narrative, 60);
    return finishReport(task, decision, materials, deps.release, outcome, audit);
  }

  throw new AppError('SERVICE_UNAVAILABLE', '工具调用轮次过多，已中止本次分析。', true);
}

/** 工具结果登记为本任务材料；跨 release 的材料不登记，也不进引用 */
function registerMaterials(
  found: Material[],
  task: Task,
  materials: Material[],
  audit: CitationAudit,
): void {
  for (const m of found) {
    if (m.releaseId && m.releaseId !== task.releaseId) {
      audit.rejected.push({ id: m.id, reason: '跨 release 工具结果未登记' });
      continue;
    }
    if (!task.materialIds.has(m.id)) {
      task.materialIds.add(m.id);
      materials.push(m);
    }
  }
}

function finishReport(
  task: Task,
  decision: Extract<ModelDecision, { action: 'finish' }>,
  materials: Material[],
  bundle: ReleaseBundle,
  outcome: RuleOutcome | null,
  audit: CitationAudit,
): AdvanceResult {
  const modelReport = decision.report;
  const ids = collectCitationIds(modelReport);
  const { citations, validIds } = buildCitations(ids, materials, bundle, task, audit);

  const report: Report = {
    summary: modelReport.summary,
    issues: modelReport.issues.map((i) => ({
      title: i.title,
      analysis: i.analysis,
      citationIds: filterCitationIds(i.citationIds, validIds),
    })),
    options: modelReport.options.map((o) => ({
      title: o.title,
      content: o.content,
      conditions: o.conditions,
      citationIds: filterCitationIds(o.citationIds, validIds),
    })),
    talkingPoints: modelReport.talkingPoints,
    agreementDraft: modelReport.agreementDraft,
    importantUnknowns: modelReport.importantUnknowns,
    notices: modelReport.notices.map((n) => ({
      level: n.level,
      text: n.text,
      citationIds: filterCitationIds(n.citationIds, validIds),
    })),
    citations,
  };

  let status = decision.status;
  let limitedReason: LimitedReason | undefined = decision.limitedReason;

  if (outcome?.status) {
    status = outcome.status;
    if (outcome.clearOptions) report.options = [];
    if (outcome.clearAgreement) report.agreementDraft = null;
    if (status === 'risk_priority' && !report.notices.some((n) => n.level === 'urgent')) {
      for (const n of outcome.notices) {
        report.notices.push({
          level: n.level,
          text: n.text,
          citationIds: filterCitationIds(task.ruleState.basisIds, validIds),
        });
      }
    }
    if (status === 'limited') {
      limitedReason = decision.limitedReason ?? outcome.limitedReason ?? 'insufficient_sources';
    } else {
      limitedReason = undefined;
    }
  }

  return {
    kind: 'report',
    caseSummary: task.caseSummary,
    status,
    report,
    ...(status === 'limited' && limitedReason ? { limitedReason } : {}),
  };
}

/** urgent / stop 在 tools 或 clarify 阶段命中也要立即成文，不等模型 finish */
function ruleDrivenReport(
  task: Task,
  bundle: ReleaseBundle,
  materials: Material[],
  state: RuleState,
  outcome: RuleOutcome,
  audit: CitationAudit,
): AdvanceResult {
  if (!task.caseSummary) task.caseSummary = truncate(task.narrative, 60);
  const { citations, validIds } = buildCitations(state.basisIds, materials, bundle, task, audit);
  const notices = outcome.notices.map((n) => ({
    level: n.level,
    text: n.text,
    citationIds: filterCitationIds(state.basisIds, validIds),
  }));
  if (outcome.status === 'risk_priority' && !notices.some((n) => n.level === 'urgent')) {
    notices.push({
      level: 'urgent',
      text: '已按发布包规则进入风险优先处理，方案与协议草案不予生成。',
      citationIds: [],
    });
  }

  const report: Report = {
    summary: `【规则优先】${task.caseSummary}`,
    issues: [],
    options: [],
    talkingPoints: [],
    agreementDraft: null,
    importantUnknowns: [],
    notices,
    citations,
  };
  const status = outcome.status ?? 'limited';
  return {
    kind: 'report',
    caseSummary: task.caseSummary,
    status,
    report,
    ...(status === 'limited'
      ? { limitedReason: outcome.limitedReason ?? 'stopped_by_rule' as LimitedReason }
      : {}),
  };
}

function truncate(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : t.slice(0, n) + '…';
}
