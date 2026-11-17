/** Third review of PR #2 @ 1f4f1ab. Fake model, fake materials, no network. */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { TaskStore } from '../../src/store.js';
import { getValidators } from '../../src/validation.js';
import { ModelCallError } from '../../src/model/openaiClient.js';

const RID = 'round3-dev-001';
const LAW = { id: 'R3-LAW', kind: 'law', title: '【开发模拟】依据', locator: '虚构条目',
  excerpt: '【开发模拟】片段', sourceText: '【开发模拟】完整原文，仅供技术验证。', releaseId: RID,
  metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国' } };
const baseReport = (over: any = {}) => ({ summary: '【开发模拟】事实摘要', issues: [], options: [],
  talkingPoints: [], agreementDraft: null, importantUnknowns: [], notices: [], citations: [], ...over });
const finish = (over: any = {}) => ({ action: 'finish', status: 'completed', matchedRuleIds: [], report: baseReport(over) });
const clarify = (id = 'q-1') => ({ action: 'clarify', matchedRuleIds: [], caseSummary: '【开发模拟】待补答',
  questions: [{ id, text: '【开发模拟】是否已支付？', reason: '核实虚构事实' }] });
const search = () => ({ action: 'tools', matchedRuleIds: [], requests: [
  { name: 'search_knowledge', arguments: { query: '【开发模拟】依据', kinds: ['law'] } },
] });

function harness(t: TestContext, decide: (input: any) => any, options: any = {}) {
  let now = 1_700_000_000_000;
  const config = loadConfig({ mode: 'development', llmApiKey: '', llmModel: '',
    taskTtlMs: 1_800_000, taskDeadlineMs: 120_000, maxPerClientWindow: 1000, ...options.config });
  const store = new TaskStore({ ttlMs: config.taskTtlMs, deadlineMs: config.taskDeadlineMs, now: () => now });
  const release = { releaseId: RID, reviewed: false, developmentOnly: true, knowledge: [LAW], rules: [], readiness: ['虚构'] };
  const built = buildApp({ config, store, release,
    model: { async decide(input: any) {
      const result = await decide(input);
      const v = getValidators();
      assert.ok(v.modelDecision(result), 'stub must satisfy actual ModelDecision: ' + v.describe(v.modelDecision));
      return result;
    } }, ...options.deps } as any);
  t.after(() => built.app.close());
  return { ...built, config, advanceTime(ms: number) { now += ms; } };
}
async function create(h: ReturnType<typeof harness>) {
  const res = await h.app.inject({ method: 'POST', url: '/api/analysis',
    payload: { narrative: '【开发模拟】付款与维修纠纷，仅供技术检查。' } });
  assert.equal(res.statusCode, 200);
  assert.ok(getValidators().response(res.json()));
  return res.json();
}
function answer(h: ReturnType<typeof harness>, first: any) {
  return h.app.inject({ method: 'POST', url: `/api/analysis/${first.taskId}/answers`, payload: {
    clarificationId: first.clarificationId, answers: first.questions.map((q: any) => ({ questionId: q.id, answer: '是' })),
  } });
}

test('R3-B1: references used only in new talkingPoint/agreement objects must be collected and preserved', async t => {
  let calls = 0;
  const tp = '【开发模拟】按有效依据协商维修。';
  const agreement = '【开发模拟】双方按有效依据协商维修。';
  const h = harness(t, () => ++calls === 1 ? search() : finish({
    talkingPoints: [{ text: tp, citationIds: [LAW.id] }],
    agreementDraft: { text: agreement, citationIds: [LAW.id] },
    // Valid according to ModelDecision: dependencies may appear here without appearing in issues/options/citations.
  }), { deps: { tools: { async run() { return [LAW]; } } } });
  const p = await create(h);
  t.diagnostic(JSON.stringify({ acquired: h.store.get(p.taskId).materialIds.has(LAW.id),
    talkingPoints: p.report.talkingPoints, agreementDraft: p.report.agreementDraft, citations: p.report.citations.length }));
  assert.deepEqual(p.report.talkingPoints, [tp], 'valid acquired material referenced only by the new field must not be rejected');
  assert.equal(p.report.agreementDraft, agreement);
  assert.ok(p.report.citations.some((c: any) => c.id === LAW.id));
});

test('R3-B2: HESHILAO_MAX_ROUNDS=2 must not bypass the confirmed first-release single-round policy', async t => {
  const previous = process.env.HESHILAO_MAX_ROUNDS;
  let calls = 0;
  let h: ReturnType<typeof harness>;
  process.env.HESHILAO_MAX_ROUNDS = '2';
  try { h = harness(t, () => ++calls <= 2 ? clarify(`q-${calls}`) : finish()); }
  finally {
    if (previous === undefined) delete process.env.HESHILAO_MAX_ROUNDS;
    else process.env.HESHILAO_MAX_ROUNDS = previous;
  }
  const first = await create(h!);
  const res = await answer(h!, first);
  t.diagnostic(JSON.stringify({ configuredRounds: h!.config.maxClarificationRounds, http: res.statusCode,
    returnedStatus: res.json().status, nextQuestion: res.json().questions?.[0]?.id }));
  assert.notEqual(res.json().status, 'needs_clarification', 'configuration must not widen the first-release product cap');
});

test('R3-B3: a model-echoed limit notice without citations must still receive its server-owned basis', async t => {
  const instruction = '【开发模拟】仅讨论维修。';
  const rule = { id: 'R3-LIMIT', title: '【开发模拟】限制', group: 'report', appliesWhen: '虚构条件',
    instruction, effect: 'limit', basisIds: [LAW.id], example: '虚构正反例', status: 'reviewed',
    reviewedBy: '【开发模拟】审核人', reviewedOn: '2026-11-12' };
  const h = harness(t, () => ({ ...finish({ notices: [{ level: 'important', text: instruction, citationIds: [] }] }),
    matchedRuleIds: [rule.id] }), { deps: { release: {
      releaseId: RID, reviewed: false, developmentOnly: true, knowledge: [LAW], rules: [rule], readiness: ['虚构'],
    } } });
  const p = await create(h);
  t.diagnostic(JSON.stringify({ citations: p.report.citations.map((c: any) => c.id), notices: p.report.notices }));
  assert.ok(p.report.notices.some((n: any) => n.text === instruction && n.citationIds.includes(LAW.id)),
    'matching text must not suppress server-owned rule evidence');
});

test('R3-B4: timeout that exhausts cumulative processing budget must already return retryable=false', async t => {
  let calls = 0;
  const h = harness(t, () => {
    calls++; h.advanceTime(70_000);
    if (calls === 1) return clarify();
    throw new ModelCallError('MODEL_TIMEOUT', '模型调用超时。', true);
  });
  const first = await create(h);
  const res = await answer(h, first);
  const state = h.store.get(first.taskId);
  t.diagnostic(JSON.stringify({ configuredMs: h.config.taskDeadlineMs, processedMs: state.processedMs,
    http: res.statusCode, retryable: res.json().retryable }));
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().retryable, false, 'unrecoverable task budget must override a transient upstream error');
});
