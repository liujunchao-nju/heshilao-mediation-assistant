/** Independent second-review behavior tests against PR #2 @ 184b2f9. Fake data/model only. */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { TaskStore } from '../../src/store.js';
import { ModelCallError } from '../../src/model/openaiClient.js';
import { buildDecisionPrompt } from '../../src/model/prompts.js';
import { getValidators } from '../../src/validation.js';

const RID = 'rereview-dev-001';
const LAW = {
  id: 'RR-LAW-1', kind: 'law', title: '【开发模拟】维修依据', locator: '虚构第一条',
  excerpt: '【开发模拟】只讨论维修。', sourceText: '【开发模拟】只讨论维修，不构成实际法律依据。',
  releaseId: RID, metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国' },
};
const report = (over: any = {}) => ({
  summary: '【开发模拟】费用已经支付。', issues: [], options: [], talkingPoints: [],
  agreementDraft: null, importantUnknowns: [], notices: [], citations: [], ...over,
});
const finish = (over: any = {}) => ({ action: 'finish', matchedRuleIds: [], status: 'completed', report: report(over) });
const clarify = (id = 'q-1') => ({
  action: 'clarify', matchedRuleIds: [], caseSummary: '【开发模拟】支付事实待核实。',
  questions: [{ id, text: '【开发模拟】费用是否已经支付？', reason: '确认支付事实' }],
});
const search = () => ({ action: 'tools', matchedRuleIds: [], requests: [
  { name: 'search_knowledge', arguments: { query: '【开发模拟】维修', kinds: ['law'] } },
] });

function harness(t: TestContext, decide: (input: any) => any, options: any = {}) {
  let time = 1_700_000_000_000;
  const config = loadConfig({ mode: 'development', llmApiKey: '', llmModel: '',
    maxPerClientWindow: 1000, taskTtlMs: 1_800_000, taskDeadlineMs: 120_000, ...options.config });
  const store = new TaskStore({ ttlMs: config.taskTtlMs, deadlineMs: config.taskDeadlineMs, now: () => time });
  const release = { releaseId: RID, reviewed: false, developmentOnly: true,
    knowledge: [LAW], rules: [], readiness: ['虚构技术复审'] };
  const built = buildApp({ config, store, release, model: {
    async decide(input: any) {
      const output = await decide(input);
      const v = getValidators();
      assert.ok(v.modelDecision(output), 'stub must satisfy ModelDecision: ' + v.describe(v.modelDecision));
      return output;
    },
  }, ...options.deps } as any);
  t.after(() => built.app.close());
  return { ...built, config, advanceTime(ms: number) { time += ms; } };
}
async function create(h: ReturnType<typeof harness>, allowTechnicalFailure = false) {
  const res = await h.app.inject({ method: 'POST', url: '/api/analysis',
    payload: { narrative: '【开发模拟】费用支付与维修争议，仅用于技术验证。' } });
  if (allowTechnicalFailure && res.statusCode === 503) {
    assert.ok(getValidators().errorSchema(res.json()));
    assert.ok(['MODEL_UNAVAILABLE', 'SERVICE_UNAVAILABLE'].includes(res.json().code));
    return res.json();
  }
  assert.equal(res.statusCode, 200);
  assert.ok(getValidators().response(res.json()));
  return res.json();
}
function answer(h: ReturnType<typeof harness>, p: any) {
  return h.app.inject({ method: 'POST', url: `/api/analysis/${p.taskId}/answers`, payload: {
    clarificationId: p.clarificationId, answers: p.questions.map((q: any) => ({ questionId: q.id, answer: '是，已经全部支付。' })),
  } });
}

test('RR1 / R6: one valid citation must not authorize a conclusion also relying on a rejected citation', async t => {
  let calls = 0;
  const badText = '【开发模拟】付款金额完全来自未取得的 RR-NOT-ACQUIRED。';
  const h = harness(t, () => ++calls === 1 ? search() : finish({
    issues: [{ title: '【开发模拟】金额', analysis: badText, citationIds: [LAW.id, 'RR-NOT-ACQUIRED'] }],
    options: [{ title: '【开发模拟】付款', content: badText, conditions: '仅虚构', citationIds: [LAW.id, 'RR-NOT-ACQUIRED'] }],
    citations: [{ id: LAW.id }, { id: 'RR-NOT-ACQUIRED' }],
  }), { deps: { tools: { async run() { return [LAW]; } } } });
  const p = await create(h, true);
  if (p.code) return;
  t.diagnostic(JSON.stringify({ status: p.status, keptOptions: p.report.options.length,
    remainingIds: p.report.options[0]?.citationIds }));
  assert.ok(!JSON.stringify(p.report).includes(badText), 'reject, repair, or remove conclusions whose stated dependencies were rejected');
});

test('RR2 / R6: rejected dependent recommendation must not survive in talking points or agreement', async t => {
  const badText = '【开发模拟】依据未取得的 RR-NOT-ACQUIRED，必须支付12345元。';
  const h = harness(t, () => finish({
    issues: [{ title: '虚构金额', analysis: badText, citationIds: ['RR-NOT-ACQUIRED'] }],
    options: [{ title: '虚构付款', content: badText, conditions: '虚构', citationIds: ['RR-NOT-ACQUIRED'] }],
    talkingPoints: [badText], agreementDraft: badText, citations: [{ id: 'RR-NOT-ACQUIRED' }],
  }));
  const p = await create(h, true);
  if (p.code) return;
  t.diagnostic(JSON.stringify({ status: p.status, issues: p.report.issues.length,
    options: p.report.options.length, talkingPoints: p.report.talkingPoints.length, agreementPreserved: p.report.agreementDraft !== null }));
  assert.ok(!JSON.stringify(p.report).includes(badText), 'removing an option must not preserve its exact rejected obligation elsewhere');
});

test('RR3 / R5: default server must enforce the confirmed single round for the whole task', async t => {
  let calls = 0;
  const h = harness(t, () => ++calls < 3 ? clarify(`q-${calls}`) : finish());
  const first = await create(h);
  const res = await answer(h, first);
  t.diagnostic(JSON.stringify({ defaultRounds: h.config.maxClarificationRounds, status: res.json().status,
    secondQuestion: res.json().questions?.[0]?.id }));
  assert.notEqual(res.json().status, 'needs_clarification', 'a second clarification contradicts the confirmed first-release scope');
});

test('RR4 / R5,R9: an extra clarify after all answers must not be manufactured into factual insufficiency', async t => {
  let calls = 0;
  const h = harness(t, () => ++calls < 3 ? clarify(`q-${calls}`) : finish(), { config: { maxClarificationRounds: 1 } });
  const first = await create(h);
  const res = await answer(h, first);
  const p = res.json();
  t.diagnostic(JSON.stringify({ http: res.statusCode, status: p.status, reason: p.limitedReason,
    unknowns: p.report?.importantUnknowns, summariesMatch: p.caseSummary === p.report?.summary }));
  assert.ok(!(p.status === 'limited' && p.limitedReason === 'insufficient_information'),
    'cap is a protocol constraint; repair the model or return a technical failure without inventing a missing fact');
});

test('RR5 / R8: a server-added limit notice must include its acquired authoritative basis', async t => {
  const rule = { id: 'RR-LIMIT', title: '【开发模拟】局部限制', group: 'report', appliesWhen: '虚构条件',
    instruction: '【开发模拟】仅讨论维修，不得给出赔偿金额结论。', effect: 'limit', basisIds: [LAW.id],
    example: '虚构正反例', status: 'reviewed', reviewedBy: '【开发模拟】审核人', reviewedOn: '2026-11-12' };
  const h = harness(t, () => ({ ...finish(), matchedRuleIds: [rule.id] }), { deps: { release: {
    releaseId: RID, reviewed: false, developmentOnly: true, knowledge: [LAW], rules: [rule], readiness: ['虚构'],
  } } });
  const p = await create(h);
  t.diagnostic(JSON.stringify({ registeredBasis: h.store.get(p.taskId).materialIds.has(LAW.id),
    returnedCitations: p.report.citations.length, noticeIds: p.report.notices[0]?.citationIds }));
  assert.ok(p.report.citations.some((c: any) => c.id === LAW.id));
  assert.ok(p.report.notices.some((n: any) => n.citationIds.includes(LAW.id)));
});

test('RR6 / R10: final material header and fallback text must count toward total prompt limit', t => {
  const input: any = { narrative: '【开发模拟】费用争议。', answers: [], round: 0, maxQuestions: 2, maxRounds: 1, materials: [] };
  const limits = { maxMaterials: 8, maxSnippetChars: 600, maxContextChars: 100_000 };
  const probe = buildDecisionPrompt(input, [], limits);
  input.narrative += '虚'.repeat(12001 - probe.system.length - probe.user.length);
  assert.ok(getValidators().createRequest({ narrative: input.narrative }));
  limits.maxContextChars = 12_000;
  let actual;
  try { actual = buildDecisionPrompt(input, [], limits); } catch { return; }
  const count = actual.system.length + actual.user.length;
  t.diagnostic(JSON.stringify({ configured: limits.maxContextChars, actual: count }));
  assert.ok(count <= limits.maxContextChars, 'final assembly must fit, or fail before sending');
});

test('RR7 / R1: real concurrent answer with question IDs must return 409 while the first call is running', async t => {
  let calls = 0;
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>(r => { enter = r; });
  const gate = new Promise<void>(r => { release = r; });
  const h = harness(t, async () => {
    if (++calls === 1) return clarify();
    enter(); await gate; return finish();
  });
  const first = await create(h);
  const inflight = Promise.resolve(answer(h, first));
  await entered;
  let duplicate;
  try { duplicate = await answer(h, first); }
  finally { release(); await inflight; }
  t.diagnostic(JSON.stringify({ duplicateHttp: duplicate.statusCode, code: duplicate.json().code, modelCalls: calls }));
  assert.equal(duplicate.statusCode, 409, 'lock conflict must take precedence over transient pending state');
});

test('RR8 / R4: retries must preserve cumulative server processing budget while excluding user wait', async t => {
  let calls = 0;
  const h = harness(t, () => {
    calls++; h.advanceTime(70_000);
    if (calls === 1) return clarify();
    if (calls === 2) throw new ModelCallError('MODEL_TIMEOUT', '模型调用超时。', true);
    return finish();
  });
  const first = await create(h);
  h.advanceTime(121_000); // user wait: excluded from processing budget
  const failed = await answer(h, first);
  const retry = await answer(h, first);
  t.diagnostic(JSON.stringify({ configuredProcessingMs: h.config.taskDeadlineMs, activeProcessingMs: 210_000,
    firstFailure: failed.statusCode, retryHttp: retry.statusCode, retryable: retry.json().retryable }));
  assert.equal(retry.statusCode, 503, 'a retry must not allocate a new full task processing budget');
  assert.equal(retry.json().retryable, false);
});
