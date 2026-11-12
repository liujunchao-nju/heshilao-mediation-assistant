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
import type { ModelPort, ToolPort, Material, DecideInput } from './ports.js';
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

export async function advance(task: Task, deps: AgentDeps): Promise<AdvanceResult> {
  // 材料与规则状态都挂在 Task 上：补问后的下一轮仍能引用上一轮取得的依据，
  // 且上一轮命中的风险不会因为后续模型漏报而消失。
  const materials = task.materials;
  const audit: CitationAudit = makeAudit();

  for (let hop = 0; hop <= MAX_TOOL_HOPS; hop += 1) {
    if (task.budget.modelCalls >= deps.config.maxModelCallsPerTask) {
      throw new AppError('MODEL_UNAVAILABLE', '本次任务的分析次数已达上限，请稍后重试或新建任务。', true);
    }
    task.budget.modelCalls += 1;

    const input: DecideInput = {
      narrative: task.narrative,
      answers: task.answers.map((a) => ({ round: a.round, questionId: a.questionId, answer: a.answer })),
      round: task.round,
      maxQuestions: deps.config.maxQuestionsPerRound,
      maxRounds: deps.config.maxClarificationRounds,
      materials,
    };

    const decision: ModelDecision = await deps.model.decide(input);

    // 规则在任何动作之前解析并执行；未知 ID 抛错，草稿/停用不进入 active
    const resolution = resolveMatchedRules(decision.matchedRuleIds ?? [], deps.release);
    task.ruleState = mergeRuleState(task.ruleState, resolution);
    registerRuleBasis(deps.release, resolution.active, task, materials, audit);

    const outcome = effectOutcome(dominantEffect(task.ruleState), task.ruleState);
    if (outcome?.shortCircuit) {
      return ruleDrivenReport(task, deps.release, materials, task.ruleState, outcome, audit);
    }

    if (decision.action === 'tools') {
      for (const req of decision.requests) {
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
