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

import { clarificationLimits, type Config } from './config.js';
import type { Task } from './store.js';
import { AppError } from './errors.js';
import { getValidators } from './validation.js';
import type { ModelPort, ToolPort, Material, DecideInput, ToolRequest } from './ports.js';
import type { ModelDecision, Report, ModelReport } from './types/api.js';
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

const MAX_TOOL_HOPS = 4;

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
  const startedAt = now();
  // 首版策略也在执行入口封顶，防止调用者直接构造或事后修改 Config 绕过 loadConfig。
  const limits = clarificationLimits(deps.config);
  // RR8：处理时限改为**累计活跃处理预算**。跨创建/补答/失败重试累计在 task.processedMs，
  // 本次只使用「剩余额度」，不再每次重置完整时限；用户等待时间不计入（只统计 advance 内耗时）。
  const remaining = deps.config.taskDeadlineMs - task.processedMs;
  if (remaining <= 0) {
    // 预算已耗尽：不可通过重试恢复（重试只会再次耗尽），明确 retryable=false
    throw new AppError(
      'MODEL_UNAVAILABLE',
      '本次任务的处理预算已耗尽，无法通过重试恢复，请新建任务重新开始。',
      false,
    );
  }
  task.deadlineAt = startedAt + remaining;
  try {
  // 材料与规则状态都挂在 Task 上：补问后的下一轮仍能引用上一轮取得的依据，
  // 且上一轮命中的风险不会因为后续模型漏报而消失。
  const materials = task.materials;
  const audit: CitationAudit = makeAudit();
  // B7：把审计引用挂到任务上，HTTP 层据此落一条脱敏计数事件；
  // 审计对象只含材料 ID 与原因码，不含案情/回答/原文，不会因悬挂而泄露正文。
  task.lastAudit = audit;
  /** 有界修正：模型输出不合契约时，最多带修正提示重试一次 */
  let repairHint: string | undefined;
  let schemaRetried = false;
  /** RR4：已达追问上限后，要求模型按现有事实成文（不再追问）；模型仍坚持追问则技术失败 */
  let forceFinish = false;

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
      maxQuestions: limits.maxQuestionsPerRound,
      maxRounds: limits.maxClarificationRounds,
      materials,
      ...(repairHint ? { repairHint } : {}),
    };

    let decision: ModelDecision;
    try {
      decision = await deps.model.decide(input);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (!schemaRetried && (code === 'BAD_JSON' || code === 'BAD_DECISION')) {
        // 一次有界重试：带上契约错误说明（即使此前刚经过 tools 阶段也允许修一次），重试照样计入预算
        schemaRetried = true;
        repairHint = `上一次输出不符合约定：${(err as { message?: string }).message ?? ''}。请严格对照字段白名单，只输出符合约定的一个 JSON 对象。`;
        continue;
      }
      throw toAppError(err);
    }
    // RR4：超轮强制成文期间保留提示，避免经 tools 中继后丢失「禁止再提问、直接成文」指令
    repairHint = forceFinish
      ? '已达到服务端追问轮数上限，禁止再提出任何问题，请直接 action=finish 基于已确认事实成文。'
      : undefined;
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
      if (hop >= MAX_TOOL_HOPS) {
        throw new AppError('SERVICE_UNAVAILABLE', '工具调用轮次过多，已中止本次分析。', true);
      }
      if (decision.requests.length > deps.config.maxToolRequestsPerCall) {
        throw new AppError('MODEL_UNAVAILABLE', '模型单次请求的工具条数超过上限。', false);
      }
      for (const req of decision.requests) {
        validateToolRequest(req);
        if (task.budget.toolCalls >= deps.config.maxToolCallsPerTask) {
          throw new AppError('SERVICE_UNAVAILABLE', '本次任务的检索次数已达上限。', false);
        }
        task.budget.toolCalls += 1;
        const found = await deps.tools.run({
          name: req.name,
          arguments: req.arguments as unknown as Record<string, unknown>,
        });
        if (task.deadlineAt <= now()) {
          throw new AppError('SERVICE_UNAVAILABLE', '本次任务已超出技术时限，请新建任务重新开始。', false);
        }
        registerMaterials(found, task, materials, audit);
      }
      // R3：已取得材料（含规则依据登记）仍允许有理由的后续检索；
      // 防循环改由 task.budget.toolCalls 预算负责，不再以 materials 非空直接阻断。
      // 仅在已存在材料时软提示模型评估充分性；检索为空时明确提示停止空转并按规则 9 成文。
      const isLastHop = hop + 1 >= MAX_TOOL_HOPS;
      const baseHint = isLastHop
        ? (materials.length > 0
          ? '【最后一步】已达到本次检索轮数上限，禁止再输出 action=tools；请立即基于现有材料输出 action=finish 成文' + (!forceFinish && task.round < limits.maxClarificationRounds ? '（或确有必要时输出 action=clarify）' : '') + '。'
          : '【最后一步】已达到本次检索轮数上限且未命中任何资料，禁止再输出 action=tools；请直接输出 action=finish、status="limited"、limitedReason="insufficient_sources"。')
        : (materials.length > 0
          ? '你已经取得材料，请评估是否充分；如确需补充检索请说明必要性，否则用 action=finish 成文。'
          : '本次检索未命中任何资料。请勿用同义词重复空转检索；若无其他必要检索角度，请直接输出 action=finish、status="limited"、limitedReason="insufficient_sources"。');
      repairHint = forceFinish
        ? `已达到服务端追问轮数上限，禁止再提出任何问题。${baseHint}`
        : baseHint;
      continue;
    }

    if (decision.action === 'clarify') {
      // R5：追问轮数上限由后台强制，不信任模型自行遵守提示词
      if (task.round >= limits.maxClarificationRounds || limits.maxQuestionsPerRound === 0) {
        if (forceFinish) {
          // RR4：已强制要求成文、模型仍坚持追问 → 视为无法在剩余预算内完成，技术失败
          throw new AppError('MODEL_UNAVAILABLE', '已达追问上限且模型仍坚持追问，无法在剩余预算内成文。', false);
        }
        // RR4：超轮不直接判用户事实不足；要求模型按现有事实成文（不再追问），剩余预算内给一次 finish 机会
        forceFinish = true;
        repairHint = '已达到服务端追问轮数上限，禁止再提出任何问题；请基于已确认的当事人陈述与已取得材料，直接 action=finish 成文，确实无法判断的事项写入 importantUnknowns。';
        continue;
      }
      task.caseSummary = decision.caseSummary;
      // R5：本轮问题 ID 必须唯一，且不得与已问过的问题重复
      const askedIds = new Set(task.answers.map((a) => a.questionId));
      const seenIds = new Set<string>();
      const questions = decision.questions
        .filter((q) => {
          if (!q.id || seenIds.has(q.id) || askedIds.has(q.id)) return false;
          seenIds.add(q.id);
          return true;
        })
        .slice(0, limits.maxQuestionsPerRound)
        .map((q) => ({ id: q.id, text: q.text, reason: q.reason }));
      if (questions.length === 0) {
        if (forceFinish) {
          // RR4：已强制要求成文、模型仍未给出有效问题 → 技术失败
          throw new AppError('MODEL_UNAVAILABLE', '已达追问上限且模型仍未给出有效问题，无法在剩余预算内成文。', false);
        }
        // RR4：模型未给出有效新问题，同样要求按现有事实成文，不再追问
        forceFinish = true;
        repairHint = '你未提出新的有效问题，请基于已确认的当事人陈述与已取得材料，直接 action=finish 成文，确实无法判断的事项写入 importantUnknowns。';
        continue;
      }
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
  } catch (err) {
    // 错误决定先于 finally 累计耗时，必须把本次已消耗时间一起判断。
    // 上游的临时可重试错误不能恢复整任务已耗尽的时间或模型调用预算。
    const exhausted = task.deadlineAt <= now()
      || task.budget.modelCalls >= deps.config.maxModelCallsPerTask;
    if (exhausted && err instanceof AppError && err.retryable) {
      throw new AppError(err.code, err.message, false);
    }
    if (exhausted && !(err instanceof AppError)) {
      throw new AppError('SERVICE_UNAVAILABLE', '本次任务的处理预算已耗尽，请新建任务重新开始。', false);
    }
    throw err;
  } finally {
    // RR8：无论成功 / 业务受限 / 技术失败 / 中止，都把本次实际处理耗时计入累计预算；
    // 只在 advance 内累计，用户补答之间的等待时间天然不计入。
    task.processedMs += Math.max(0, now() - startedAt);
  }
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
  // RR5：规则依据由后台受控读取并登记为本任务材料，纳入引用校验与公开 citations，不依赖模型重复引用
  const ids = [...collectCitationIds(modelReport), ...task.ruleState.basisIds];
  const { citations, validIds } = buildCitations(ids, materials, bundle, task, audit);
  // caseNotes / lawNotes 是候选引用的注记，无效注记只丢该条；主报告中的失效依赖才触发全报告处置。
  const hasRejectedDependencies = collectCitationIds({ ...modelReport, caseNotes: [], lawNotes: [] })
    .some((id) => !validIds.has(id));

  // v2：类案参考点与法条适用分析只按有效引用注入，防止无效 ID 污染主报告。
  const byId = new Map(citations.map((c) => [c.id, c]));
  if (modelReport.caseNotes?.length) {
    const noted = new Set<string>();
    for (const cn of modelReport.caseNotes) {
      if (!validIds.has(cn.citationId) || noted.has(cn.citationId)) continue;
      const target = byId.get(cn.citationId);
      if (!target || target.kind !== 'case') continue;
      noted.add(cn.citationId);
      target.referenceNote = cn.note;
    }
  }
  if (modelReport.lawNotes?.length) {
    const notedLaw = new Set<string>();
    for (const ln of modelReport.lawNotes) {
      if (!validIds.has(ln.citationId) || notedLaw.has(ln.citationId)) continue;
      const target = byId.get(ln.citationId);
      if (!target || target.kind !== 'law') continue;
      notedLaw.add(ln.citationId);
      target.referenceNote = ln.note;
    }
  }
  for (const c of citations) {
    if (c.kind === 'case' && !c.referenceNote?.trim()) {
      const metaHint = c.metadata?.applicabilityNote || c.metadata?.appliesTo;
      c.referenceNote = metaHint
        ? `参考要点：${metaHint}（具体适用边界请核对案例原文）。`
        : '本案例与本案同属同类纠纷，可参考其调解组织协同与情理法结合的沟通方法（具体适用边界请核对原文）。';
    }
  }

  // RR1（R6 强化）：依赖被拒引用的结论不能「只删 id 当成功」，更不能靠其它有效引用替它背书。
  // 已发现被拒依赖时，空引用不是独立性证明：所有未声明依赖的自由文本一并排除，
  // 不能把同一义务改写到话术、协议或 v2 字段后继续输出。明确使用全部有效依据的内容仍保留。
  // 无被拒依赖时兼容旧版纯文本，避免无条件删除正常报告。
  const supported = (ids: string[]) => (!hasRejectedDependencies || ids.length > 0)
    && ids.every((id) => validIds.has(id));
  for (const i of modelReport.issues) {
    if (!supported(i.citationIds)) {
      audit.rejected.push({ id: `issue:${i.title}`, reason: '争点结论引用的依据均不可用，已移除该结论而非仅删引用' });
    }
  }
  for (const o of modelReport.options) {
    if (!supported(o.citationIds)) {
      audit.rejected.push({ id: `option:${o.title}`, reason: '方案结论引用的依据均不可用，已移除该方案而非仅删引用' });
    }
  }
  for (const n of modelReport.notices) {
    if (!supported(n.citationIds)) {
      audit.rejected.push({ id: `notice:${n.level}`, reason: '提示引用的依据均不可用，已移除该提示而非仅删引用' });
    }
  }

  // 协议草案与「基于哪一档方案」必须同进同退：草案被整份剔除时该说明也一并清空
  const agreementDraft = normalizeAgreement(modelReport.agreementDraft, supported);
  const options = modelReport.options
    .filter((o) => supported(o.citationIds))
    .map((o) => ({
      title: o.title,
      content: o.content,
      conditions: o.conditions,
      citationIds: filterCitationIds(o.citationIds, validIds),
    }));
  if (hasRejectedDependencies) {
    audit.rejected.push({ id: 'report:unattributed', reason: '报告含被拒依赖，未声明依据的内容已移除' });
  }

  const report: Report = {
    summary: hasRejectedDependencies ? `【当事人陈述】${truncate(task.narrative, 60)}` : modelReport.summary,
    // v2（报告结构_v2.md）：新增段一律由后端兜底，保证前端拿到的结构确定；
    // 模型没给就退化为空结构，不替它编事实、编诉求、编区间。
    caseProfile: (!hasRejectedDependencies && modelReport.caseProfile)
      || { disputeType: '', parties: [], amounts: [], facts: [] },
    keyDeadlines: hasRejectedDependencies ? [] : (modelReport.keyDeadlines ?? []),
    issues: modelReport.issues
      .filter((i) => supported(i.citationIds))
      .map((i) => ({
        title: i.title,
        analysis: i.analysis,
        citationIds: filterCitationIds(i.citationIds, validIds),
      })),
    negotiation: (!hasRejectedDependencies && modelReport.negotiation)
      || { claim: '', likelyDefense: '', settlableRange: '' },
    options,
    // RR2（R6 强化）：话术与协议草案同样适用「任一引用被拒即整条移除」规则。
    // 依赖被拒引用的话术整条剔除；依赖被拒引用的协议草案整份置 null，不得残留被拒义务。
    talkingPoints: normalizeTalkingPoints(modelReport.talkingPoints, supported),
    agreementDraft,
    agreementOption: agreementDraft !== null && options.some((o) => o.title === modelReport.agreementOption)
      ? modelReport.agreementOption! : null,
    fallback: hasRejectedDependencies ? null : (modelReport.fallback ?? null),
    importantUnknowns: hasRejectedDependencies ? [] : modelReport.importantUnknowns,
    notices: modelReport.notices
      .filter((n) => supported(n.citationIds))
      .map((n) => {
        const cids = filterCitationIds(n.citationIds, validIds);
        if (cids.length === 0 && !hasRejectedDependencies && /司法确认|人民调解法|三十日内/.test(n.text)) {
          const medLawIds = citations
            .filter((c) => c.kind === 'law' && /人民调解法.*(第二十九条|第三十三条)/.test(`${c.title} ${c.locator}`))
            .map((c) => c.id);
          if (medLawIds.length > 0) return { level: n.level, text: n.text, citationIds: medLawIds };
        }
        return {
          level: n.level,
          text: n.text,
          citationIds: cids,
        };
      }),
    citations,
  };
  if (hasRejectedDependencies) {
    report.notices.push({
      level: 'important',
      text: '部分引用未通过校验，相关内容及未声明依据的补充文字已移除，请核对后再使用。',
      citationIds: [],
    });
  }

  let status = decision.status;
  let limitedReason: LimitedReason | undefined = decision.limitedReason;

  if (outcome?.status) {
    status = outcome.status;
    if (outcome.clearOptions) report.options = [];
    if (outcome.clearAgreement) {
      report.agreementDraft = null;
      report.agreementOption = null;
    }
    // R8：规则的 instruction（limit / urgent / stop）必须进入报告 notices，
    // 即使模型未在 report.notices 中自带该规则提示也强制注入（按文案去重）。
    // RR5：注入的通知携带本通知对应规则的 basisIds（mergeRuleState 已填），而不是笼统的全部 basis，
    // 保证「各通知与其规则依据正确对应」，且不依赖模型重复引用。
    report.notices = mergeNotices(report.notices, noticesForOutcome(task.ruleState, outcome), validIds);
    if (status === 'limited') {
      limitedReason = decision.limitedReason ?? outcome.limitedReason ?? 'insufficient_sources';
    } else {
      limitedReason = undefined;
    }
  }

  return {
    kind: 'report',
    // R9：终态 caseSummary 必须采用最终已核验的报告摘要（可能含补答带来的新事实），
    // 而非早前 clarify 阶段的概括。
    caseSummary: report.summary,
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
  if (!task.caseSummary) task.caseSummary = truncate(task.narrative, 100);
  const { citations, validIds } = buildCitations(state.basisIds, materials, bundle, task, audit);
  // RR5：每条规则通知携带其自身规则的 basisIds，保证通知与依据一一对应
  const notices = mergeNotices([], noticesForOutcome(state, outcome), validIds);
  if (outcome.status === 'risk_priority' && !notices.some((n) => n.level === 'urgent')) {
    notices.push({
      level: 'urgent',
      text: '已按发布包规则进入风险优先处理，方案与协议草案不予生成。',
      citationIds: [],
    });
  }

  const isUrgent = outcome.status === 'risk_priority';
  const matchedRules = bundle.rules.filter(
    (r) => state.matchedIds.includes(r.id) && (r.effect === 'urgent' || r.effect === 'stop'),
  );
  const defaultBasis = [...validIds];
  const issues: Report['issues'] = matchedRules.length > 0
    ? matchedRules.map((r) => ({
        title: `${r.effect === 'urgent' ? '安全风险阻断' : '受案边界阻断'}：${r.title}`,
        analysis: r.instruction,
        citationIds: filterCitationIds(r.basisIds, validIds),
      }))
    : [
        {
          title: isUrgent ? '安全风险阻断：优先保障当事人安全' : '受案边界阻断：超出人民调解常规处理范围',
          analysis: notices[0]?.text ?? '本案命中发布包安全或受案边界规则，暂停常规调解方案与协议草案生成。',
          citationIds: defaultBasis,
        },
      ];

  const talkingPoints: Report['talkingPoints'] = isUrgent
    ? [
        '对受害或受威胁一方（单独沟通）：您的安全是第一位的。面临人身伤害或现实威胁时不必勉强同处一室协商；请先确保自身与未成年人处于安全环境，及时固定伤情照片、就医记录或聊天证据，必要时立即拨打 110 报警、拨打 12338 妇联维权热线，或向人民法院申请人身安全保护令。',
        '对另一方或随行家属（分开释明）：家庭矛盾或民间纠纷绝不能靠暴力、殴打或威胁解决。存在人身安全风险时，按《反家庭暴力法》与人民调解规范必须先行止暴、依法处置，调解委员会不能在安全没有保障的情况下强行劝和。',
        '现场处置与转介步骤：立即将双方当事人分开接待，避免当场发生言语刺激或肢体冲突；如实做好接访记录，协助联系辖区派出所、妇联、社区网格员或民政救助机构跟进。',
      ]
    : [
        '对申请调解人：您反映的核心事项涉及法定专门程序或行政、司法职权范围，人民调解委员会无权直接作出确权、处罚或效力认定；建议先保存好现有合同、凭证与沟通记录，按法定渠道向有权机关申请处理。',
        '对另一方当事人：虽然本项核心请求不由人民调解直接处理，但双方仍应保持理性克制，不得采取过激行为或私力救济激化矛盾，配合有关部门依法核查。',
        '双方共同推进：若除专门程序事项外，双方还存在可依法协商的附随民事给付（如抚养费数额、探望安排或已查明损失的赔偿履行方式），可在法定程序明确边界后，再就具体履行安排进行协调，或联系法律援助机构获取指引。',
      ];

  const importantUnknowns: Report['importantUnknowns'] = isUrgent
    ? [
        {
          item: '当事人及随行未成年人当前的人身安全与伤情状况',
          whyItMatters: '决定是否需立即协助报警出警、紧急送医、临时庇护或代为申请人身安全保护令',
          howToObtain: '将双方隔离后单独询问受害方，观察并记录外伤情况，核实是否已报警或就医',
        },
        {
          item: '是否存在持续威胁、持械、同住报复风险或既往报警记录',
          whyItMatters: '评估现实危险程度，防止当事人在离开调解场所后遭受二次伤害',
          howToObtain: '向当事人、村（居）委会网格员及辖区派出所联动核实',
        },
      ]
    : [
        {
          item: '公安、行政主管部门或人民法院是否已立案受理',
          whyItMatters: '决定转介衔接方向及是否存在可附随协调的民事事项',
          howToObtain: '向当事人核对受案回执、立案通知书或行政投诉记录',
        },
      ];

  const primaryRuleTitle = matchedRules[0]?.title;
  const disputeType = isUrgent
    ? `高危风险优先处置${primaryRuleTitle ? `（${primaryRuleTitle}）` : ''}`
    : `受案边界转介处置${primaryRuleTitle ? `（${primaryRuleTitle}）` : ''}`;

  const report: Report = {
    summary: task.caseSummary,
    caseProfile: {
      disputeType,
      parties: [],
      amounts: [],
      facts: [
        {
          text: truncate(task.narrative, 140),
          evidenceStatus: 'claim_only',
          needMaterial: isUrgent ? '报警回执、医院诊疗记录、伤情照片或威胁记录' : '相关合同凭证、行政受案回执或诉讼材料',
        },
      ],
    },
    keyDeadlines: [],
    issues,
    negotiation: { claim: '', likelyDefense: '', settlableRange: '' },
    options: [],
    talkingPoints,
    agreementDraft: null,
    agreementOption: null,
    fallback: isUrgent
      ? '本案优先保障人身安全：请立即视现场情况协助拨打 110 报警、120 急救或 12338 妇联维权热线，并引导向人民法院申请人身安全保护令或依法提起诉讼。'
      : '本案核心事项超出人民调解受理范围：请引导当事人依法向公安机关、行政主管部门或人民法院办理，必要时转介当地法律援助机构。',
    importantUnknowns,
    notices,
    citations,
  };
  const status = outcome.status ?? 'limited';
  return {
    kind: 'report',
    // R9：终态 caseSummary 采用最终报告摘要（规则优先前缀版本），而非早前 clarify 概括。
    caseSummary: report.summary,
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

/** 同文通知合并全部有效依据，级别取最高值，模型复述不能遮蔽后台规则依据。 */
function noticesForOutcome(state: RuleState, outcome: RuleOutcome): Report['notices'] {
  const selectedText = new Set(outcome.notices.map((n) => n.text));
  // 保持主动作及不同文案的既有筛选；同文的其他已命中规则也必须贡献依据与级别。
  return [...outcome.notices, ...state.notices.filter((n) => selectedText.has(n.text))];
}

function mergeNotices(
  existing: Report['notices'],
  authoritative: Report['notices'],
  validIds: Set<string>,
): Report['notices'] {
  const levels = { info: 0, important: 1, urgent: 2 };
  const byText = new Map<string, Report['notices'][number]>();
  for (const notice of [...existing, ...authoritative]) {
    const previous = byText.get(notice.text);
    byText.set(notice.text, {
      text: notice.text,
      level: previous && levels[previous.level] > levels[notice.level] ? previous.level : notice.level,
      citationIds: filterCitationIds([...(previous?.citationIds ?? []), ...notice.citationIds], validIds),
    });
  }
  return [...byText.values()];
}

/** RR2：话术归一为 {text, citationIds}，再按与 issues/options 相同的规则过滤（任一引用被拒即整条移除） */
function normalizeTalkingPoints(
  tps: ModelReport['talkingPoints'],
  supported: (ids: string[]) => boolean,
): string[] {
  return tps
    .map((tp) =>
      typeof tp === 'string'
        ? { text: tp, citationIds: [] as string[] }
        : { text: tp.text, citationIds: tp.citationIds ?? [] },
    )
    .filter((tp) => supported(tp.citationIds))
    .map((tp) => tp.text);
}

/** RR2：协议草案归一为 {text, citationIds} 或 null；依赖被拒引用则整份置 null，不得保留被拒义务 */
function normalizeAgreement(
  ad: ModelReport['agreementDraft'],
  supported: (ids: string[]) => boolean,
): string | null {
  if (ad == null) return null;
  const text = typeof ad === 'string' ? ad : ad.text;
  const ids = typeof ad === 'string' ? [] : (ad.citationIds ?? []);
  return supported(ids) ? text : null;
}
