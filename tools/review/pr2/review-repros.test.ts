/** PR #2 @ 0b327d5 (application code identical to 480b66a). Opt-in review regression tests; no real model calls. */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { TaskStore } from '../../src/store.js';
import { ModelCallError } from '../../src/model/openaiClient.js';
import { buildDecisionPrompt } from '../../src/model/prompts.js';
import { getValidators } from '../../src/validation.js';
import {
  initWorkdir, loadTemplateFields, labelsFor, stringifyCsv, FILE_OF_KIND, KINDS,
  checkWorkdir, approveRelease, publishRelease, CONFIRM_PHRASE, type Kind, type SignedGapList,
} from '../../src/content/releaseTools.js';
import { loadApprovedRelease } from '../../src/content/approvedRelease.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../../..');
const RID = 'review-dev-001';
const limits = { maxMaterials: 8, maxSnippetChars: 600, maxContextChars: 12000 };
const report = (over: any = {}) => ({
  summary: '【开发模拟】仅用于技术审查', issues: [], options: [], talkingPoints: [],
  agreementDraft: null, importantUnknowns: [], notices: [], citations: [], ...over,
});
const finish = (over: any = {}) => ({ action: 'finish', matchedRuleIds: [], status: 'completed', report: report(over) });
const clarify = (id = 'q-1', text = '是否已经支付这笔费用？') => ({
  action: 'clarify', matchedRuleIds: [], caseSummary: '【开发模拟】费用争议',
  questions: [{ id, text, reason: '确定已履行的事实' }],
});
const search = (query: string) => ({ action: 'tools', matchedRuleIds: [], requests: [
  { name: 'search_knowledge', arguments: { query, kinds: ['law', 'case'] } },
] });
const knowledge = (id: string, kind: 'law' | 'case') => ({
  id, kind, title: `【开发模拟】${id}`, locator: '技术审查样例', excerpt: '【开发模拟】片段',
  sourceText: '【开发模拟】完整原文，只用于技术验证', releaseId: RID,
  metadata: kind === 'law'
    ? { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国' }
    : { caseKind: 'mediation', origin: 'team_compiled' },
});
const LAW = knowledge('REVIEW-LAW-1', 'law');
const CASE = knowledge('REVIEW-CASE-1', 'case');
function harness(t: TestContext, decide: (input: any) => any, options: any = {}) {
  let time = 1_700_000_000_000;
  const config = loadConfig({
    mode: 'development', llmApiKey: '', llmModel: '', taskTtlMs: 1_800_000,
    taskDeadlineMs: 120_000, maxPerClientWindow: 1000,
    ...options.config,
  });
  const store = new TaskStore({ ttlMs: config.taskTtlMs, deadlineMs: config.taskDeadlineMs, now: () => time });
  const release = { releaseId: RID, reviewed: false, developmentOnly: true,
    knowledge: [LAW, CASE], rules: [], readiness: ['虚构技术审查'] };
  const built = buildApp({ config, store, release, model: {
    async decide(input: any) {
      const output = await decide(input);
      const v = getValidators();
      assert.ok(v.modelDecision(output), 'review stub must satisfy the real ModelDecision schema: ' + v.describe(v.modelDecision));
      return output;
    },
  }, ...options.deps } as any);
  t.after(() => built.app.close());
  return { ...built, config, advanceTime(ms: number) { time += ms; } };
}
async function create(h: ReturnType<typeof harness>) {
  const response = await h.app.inject({ method: 'POST', url: '/api/analysis',
    payload: { narrative: '【开发模拟】双方对一笔费用是否履行存在争议。' } });
  assert.equal(response.statusCode, 200);
  return response.json();
}
async function answer(h: ReturnType<typeof harness>, previous: any) {
  return h.app.inject({ method: 'POST', url: `/api/analysis/${previous.taskId}/answers`,
    payload: { clarificationId: previous.clarificationId,
      answers: previous.questions.map((q: any) => ({ questionId: q.id, answer: '是' })) } });
}

test('R1: retryable model failure must preserve the unanswered clarification for retry', async t => {
  let calls = 0;
  const h = harness(t, async () => {
    calls++;
    if (calls === 1) return clarify();
    if (calls === 2) throw new ModelCallError('MODEL_TIMEOUT', '模型调用超时。', true);
    return finish();
  });
  const initial = await create(h);
  const failed = await answer(h, initial);
  assert.equal(failed.statusCode, 503);
  assert.equal(failed.json().retryable, true);
  const state = h.store.get(initial.taskId);
  const retried = await answer(h, initial);
  t.diagnostic(JSON.stringify({ first: 503, retryable: true, pendingAfterFailure: Boolean(state.pending),
    roundAfterFailure: state.round, retryStatus: retried.statusCode, retryCode: retried.json().code, modelCalls: calls }));
  assert.equal(retried.statusCode, 200, 'same clarification must remain retryable after a transient model failure');
});

test('R2: the next model prompt must retain the question text that gives a yes/no answer meaning', async t => {
  const questionText = '是否已经支付这笔费用？';
  let calls = 0;
  let captured = '';
  const h = harness(t, async input => {
    if (++calls === 1) return clarify('q-1', questionText);
    const prompt = buildDecisionPrompt(input, [], limits);
    captured = prompt.system + '\n' + prompt.user;
    return finish();
  });
  const initial = await create(h);
  assert.equal((await answer(h, initial)).statusCode, 200);
  t.diagnostic(JSON.stringify({ answerIsPresent: captured.includes('q-1：是'), questionTextIsPresent: captured.includes(questionText) }));
  assert.ok(captured.includes(questionText), 'opaque q-1 plus yes does not identify the fact being confirmed');
});

test('R3: a second targeted retrieval must execute when the first result is insufficient', async t => {
  let calls = 0;
  const queries: string[] = [];
  const h = harness(t, async () => {
    calls++;
    if (calls === 1) return search('首次：责任基础');
    if (calls === 2) return search('追加：费用计算');
    return finish();
  }, { deps: { tools: { async run(req: any) { queries.push(req.arguments.query); return [LAW]; } } } });
  await create(h);
  let guidedCalls = 0;
  const guidedQueries: string[] = [];
  const guideRule = { id: 'RULE-GUIDE', title: '【开发模拟】规则依据', group: 'report',
    appliesWhen: '虚构条件', instruction: '虚构指引', effect: 'guide', basisIds: [LAW.id],
    example: '虚构正反例', status: 'reviewed', reviewedBy: '【开发模拟】审核人', reviewedOn: '2026-11-12' };
  const guided = harness(t, async () => ++guidedCalls === 1
    ? { ...search('首次检索案例'), matchedRuleIds: [guideRule.id] } : finish(),
    { deps: { release: { releaseId: RID, reviewed: false, developmentOnly: true,
      knowledge: [LAW, CASE], rules: [guideRule], readiness: ['虚构技术审查'] },
      tools: { async run(req: any) { guidedQueries.push(req.arguments.query); return [CASE]; } } } });
  await create(guided);
  t.diagnostic(JSON.stringify({ actualQueries: queries, expectedQueries: 2, modelCalls: calls,
    initialSearchQueriesWhenRuleRegistersBasis: guidedQueries }));
  assert.equal(queries.length, 2, 'nonempty material list must not suppress every later retrieval');
  assert.equal(guidedQueries.length, 1, 'registering a rule basis must not suppress the first real search');
});

test('R4: reading and answering clarification within task TTL must not consume model processing deadline', async t => {
  let calls = 0;
  const h = harness(t, async () => ++calls === 1 ? clarify() : finish());
  const initial = await create(h);
  h.advanceTime(121_000);
  const response = await answer(h, initial);
  t.diagnostic(JSON.stringify({ taskAgeSeconds: 121, taskTtlSeconds: 1800, status: response.statusCode, body: response.json() }));
  assert.equal(response.statusCode, 200, 'user still has 28 minutes of advertised TTL to complete clarification');
});

test('R5: server must enforce configured clarification-round maximum independently of the model', async t => {
  let calls = 0;
  const h = harness(t, async () => clarify(`q-${++calls}`), { config: { maxClarificationRounds: 1 } });
  const initial = await create(h);
  const response = await answer(h, initial);
  t.diagnostic(JSON.stringify({ configuredRounds: 1, completedRounds: h.store.get(initial.taskId).round,
    status: response.statusCode, businessStatus: response.json().status, extraQuestion: response.json().questions?.[0]?.id }));
  assert.notEqual(response.json().status, 'needs_clarification', 'model must not force another round after the server maximum');
});

test('R6: an unsupported citation must not leave an unchanged completed recommendation', async t => {
  const v = getValidators();
  const h = harness(t, async () => finish({
    issues: [{ title: '【开发模拟】责任判断', analysis: '【开发模拟】此结论完全依赖未取得的依据。', citationIds: ['REVIEW-LAW-1'] }],
    options: [{ title: '【开发模拟】付款', content: '【开发模拟】据该依据支付固定费用。', conditions: '【开发模拟】需有依据', citationIds: ['REVIEW-LAW-1'] }],
    citations: [{ id: 'REVIEW-LAW-1' }],
  }));
  const response = await h.app.inject({ method: 'POST', url: '/api/analysis',
    payload: { narrative: '【开发模拟】双方对一笔费用是否履行存在争议。' } });
  const payload = response.json();
  if (response.statusCode === 503) {
    assert.ok(v.errorSchema(payload));
    assert.ok(['SERVICE_UNAVAILABLE', 'MODEL_UNAVAILABLE'].includes(payload.code));
    return;
  }
  assert.equal(response.statusCode, 200);
  assert.ok(v.response(payload));
  t.diagnostic(JSON.stringify({ businessStatus: payload.status, citations: payload.report.citations.length,
    issueReferences: payload.report.issues[0]?.citationIds ?? [], optionsPreserved: payload.report.options.length, schemaValid: v.response(payload) }));
  const dependentText = JSON.stringify({ issues: payload.report.issues, options: payload.report.options });
  assert.ok(!dependentText.includes('此结论完全依赖未取得的依据') && !dependentText.includes('据该依据支付固定费用'),
    'a rejected reference must trigger repair, validation failure, or removal of the dependent conclusions');
});

test('R7: gap-list kind must be checked against the actual record so rules cannot be skipped', t => {
  const tempRoot = realpathSync(os.tmpdir());
  const workdir = realpathSync(mkdtempSync(path.join(tempRoot, 'heshilao-pr2-review-')));
  const relative = path.relative(tempRoot, workdir);
  assert.ok(relative.startsWith('heshilao-pr2-review-') && !relative.includes(path.sep));
  t.after(() => {
    assert.equal(realpathSync(workdir), workdir, 'cleanup target must remain the generated temporary directory');
    rmSync(workdir, { recursive: true, force: true });
  });
  initWorkdir(REPO, workdir);
  const fields = loadTemplateFields(REPO);
  const review = { 审核状态: '已审核', 审核人: '【开发模拟】审核人', 审核日期: '2026-11-12' };
  const rows: Record<Kind, Record<string, string>[]> = {
    law: [{ 内部编号: 'LAW-DEV-1', ...review, 法规名称: '【开发模拟】示例法', 条号: '第一条',
      条文原文: '【开发模拟】完整条文', 发布来源: '开发模拟', 原文位置: 'dev://law/1',
      效力状态: '现行', 施行日期: '2021-01-01', 适用地区: '全国' }],
    case: [], guidance: [], template: [],
    rule: ['RULE-KEEP', 'RULE-STOP'].map(id => ({ 规则编号: id, 规则组: '报告',
      规则标题: `【开发模拟】${id}`, 触发条件: '虚构触发', 处理要求: '虚构处理',
      处理动作: id === 'RULE-STOP' ? '停止' : '指导', 例外: '无', 无法确认时: '不适用',
      依据编号: 'LAW-DEV-1', 验证例子: '虚构正反例', ...review })),
  };
  for (const kind of KINDS) writeFileSync(path.join(workdir, FILE_OF_KIND[kind]), stringifyCsv(labelsFor(fields, kind), rows[kind]), 'utf8');
  const gapList: SignedGapList = { schemaVersion: '1.0', releaseId: 'review-gaps',
    decidedBy: '【开发模拟】审核人', decidedOn: '2026-11-12', note: '虚构技术负例',
    entries: [{ id: 'RULE-STOP', kind: 'law', reason: '虚构缺项', source: { file: '业务规则.csv', row: 3 },
      decidedBy: '【开发模拟】审核人', decidedOn: '2026-11-12' }] };
  const result = checkWorkdir({ repoRoot: REPO, workdir, privateRoot: workdir, releaseId: 'review-gaps', gapList });
  let runtimeApproved = false;
  if (result.ok) {
    const opts = { repoRoot: REPO, workdir, privateRoot: workdir, releaseId: 'review-gaps', gapList };
    approveRelease({ ...opts, reviewer: '【开发模拟】审核人', reviewedOn: '2026-11-12', confirm: CONFIRM_PHRASE });
    const releasesDir = path.join(workdir, 'fake-releases');
    publishRelease({ ...opts, releasesDir });
    runtimeApproved = loadApprovedRelease(releasesDir).bundle.reviewed;
  }
  t.diagnostic(JSON.stringify({ checkAccepted: result.ok, remainingRules: result.releaseDoc?.rules.map((r: any) => r.id), runtimeApproved,
    errors: result.issues.filter(i => i.level === 'error') }));
  assert.equal(result.ok, false, 'declaring a real rule ID as kind=law must not remove that rule from a valid release');
});

test('R8: a limit rule must propagate its instruction into the returned report', async t => {
  const instruction = '【开发模拟】仅讨论维修，不得给出赔偿金额结论。';
  const release = { releaseId: RID, reviewed: false, developmentOnly: true, knowledge: [LAW, CASE],
    readiness: ['技术审查'], rules: [{ id: 'RULE-LIMIT', title: '【开发模拟】局部限制', group: 'report',
      appliesWhen: '虚构条件', instruction, effect: 'limit', basisIds: ['REVIEW-LAW-1'], example: '虚构正反例',
      status: 'reviewed', reviewedBy: '【开发模拟】审核人', reviewedOn: '2026-11-12' }] };
  const h = harness(t, async () => ({ ...finish(), matchedRuleIds: ['RULE-LIMIT'] }), { deps: { release } });
  const payload = await create(h);
  t.diagnostic(JSON.stringify({ businessStatus: payload.status, limitedReason: payload.limitedReason, notices: payload.report.notices }));
  assert.ok(payload.report.notices.some((n: any) => n.text.includes(instruction)), 'a rule must reach the user even when the model omits its notice');
});

test('R9: terminal caseSummary must use the final validated report summary, including new facts', async t => {
  let calls = 0;
  const summary = '【开发模拟】补答已确认费用支付，争议转为费用退还。';
  const h = harness(t, async () => ++calls === 1 ? clarify() : finish({ summary }));
  const initial = await create(h);
  const response = await answer(h, initial);
  assert.equal(response.statusCode, 200);
  const payload = response.json();
  t.diagnostic(JSON.stringify({ terminalCaseSummary: payload.caseSummary, finalReportSummary: payload.report.summary }));
  assert.equal(payload.caseSummary, payload.report.summary, 'interface semantics require the final summary instead of the earlier clarification summary');
});

test('R10: configured total prompt limit must cover narrative and system rules as well as material excerpts', t => {
  const narrative = '【开发模拟】' + '虚构陈述'.repeat(3200);
  const v = getValidators();
  assert.ok(v.createRequest({ narrative }), 'the long statement is valid under the agreed input contract');
  const input = { narrative, answers: [], round: 0, maxQuestions: 2, maxRounds: 2, materials: [] };
  let prompt;
  try {
    prompt = buildDecisionPrompt(input, [], limits);
  } catch (error) {
    assert.ok(error instanceof Error && /上限|上下文|长度|过长|context|limit/i.test(error.message),
      'oversized context must fail explicitly instead of crashing');
    return;
  }
  const totalChars = prompt.system.length + prompt.user.length;
  t.diagnostic(JSON.stringify({ allowedNarrativeChars: narrative.length, configuredTotalChars: limits.maxContextChars, actualTotalChars: totalChars }));
  assert.ok(totalChars <= limits.maxContextChars, 'server must constrain total prompt or reject explicitly before calling the model');
});
