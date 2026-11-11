/**
 * 任务推进：模型决定 clarify / tools / finish，后端执行并校验。
 *
 * 三条硬边界（协作约定 AGENTS.md）：
 *  1. 轮次、预算由服务端累计，不看客户端上送
 *  2. 模型只给引用 ID，出处由后端从**本任务实际取得的材料**补齐
 *  3. 引用不到的材料一律丢弃，不拿整库里的同 ID 顶替（B3 会在这里加严校验）
 */

import type { Config } from './config.js';
import type { Task, Question } from './store.js';
import { AppError } from './errors.js';
import type { ModelPort, ToolPort, Material, DecideInput } from './ports.js';
import type { ModelDecision, Report, ModelReport } from './types/api.js';

export interface AgentDeps {
  model: ModelPort;
  tools: ToolPort;
  config: Config;
}

export type AdvanceResult =
  | { kind: 'clarify'; caseSummary: string; clarificationId: string; questions: Question[] }
  | {
      kind: 'report';
      caseSummary: string;
      status: 'completed' | 'risk_priority' | 'limited';
      report: Report;
      limitedReason?: string;
    };

const MAX_TOOL_HOPS = 3;

export async function advance(task: Task, deps: AgentDeps): Promise<AdvanceResult> {
  const materials: Material[] = [];
  let decision: ModelDecision | null = null;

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

    decision = await deps.model.decide(input);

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
        for (const m of found) {
          if (!materials.some((x) => x.id === m.id)) materials.push(m);
          task.materialIds.add(m.id);
        }
      }
      continue;
    }

    if (decision.action === 'clarify') {
      task.caseSummary = decision.caseSummary;
      const questions = decision.questions.slice(0, deps.config.maxQuestionsPerRound).map((q) => ({
        id: q.id,
        text: q.text,
        reason: q.reason,
      }));
      return {
        kind: 'clarify',
        caseSummary: decision.caseSummary,
        clarificationId: `${task.id}-r${task.round + 1}`,
        questions,
      };
    }

    if (!task.caseSummary) {
      // caseSummary 在 Schema 里必填且非空；模型没给就退回到陈述摘要，避免返回非法响应
      task.caseSummary = truncate(task.narrative, 60);
    }
    const modelReport = decision.report;
    const byId = new Map(materials.map((m) => [m.id, m]));
    const citedIds = collectCitationIds(modelReport);
    const citations = citedIds
      .map((id) => byId.get(id))
      .filter((m): m is Material => Boolean(m))
      .map((m) => ({
        id: m.id,
        kind: m.kind,
        title: m.title,
        locator: m.locator,
        excerpt: m.excerpt,
        sourceText: m.sourceText,
        ...(m.metadata ? { metadata: m.metadata } : {}),
      }));

    const report: Report = {
      summary: modelReport.summary,
      issues: modelReport.issues.map((i) => ({
        title: i.title,
        analysis: i.analysis,
        citationIds: i.citationIds.filter((id) => byId.has(id)),
      })),
      options: modelReport.options.map((o) => ({
        title: o.title,
        content: o.content,
        conditions: o.conditions,
        citationIds: o.citationIds.filter((id) => byId.has(id)),
      })),
      talkingPoints: modelReport.talkingPoints,
      agreementDraft: modelReport.agreementDraft,
      importantUnknowns: modelReport.importantUnknowns,
      notices: modelReport.notices.map((n) => ({
        level: n.level,
        text: n.text,
        citationIds: n.citationIds.filter((id) => byId.has(id)),
      })),
      citations,
    };

    return {
      kind: 'report',
      caseSummary: task.caseSummary,
      status: decision.status,
      report,
      ...(decision.limitedReason ? { limitedReason: decision.limitedReason } : {}),
    };
  }

  throw new AppError('SERVICE_UNAVAILABLE', '工具调用轮次过多，已中止本次分析。', true);
}

function collectCitationIds(report: ModelReport): string[] {
  const ids = new Set<string>();
  for (const i of report.issues) i.citationIds.forEach((id) => ids.add(id));
  for (const o of report.options) o.citationIds.forEach((id) => ids.add(id));
  for (const n of report.notices) n.citationIds.forEach((id) => ids.add(id));
  for (const c of report.citations as { id?: string }[]) {
    if (c && typeof c.id === 'string') ids.add(c.id);
  }
  return [...ids];
}

function truncate(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : t.slice(0, n) + '…';
}
