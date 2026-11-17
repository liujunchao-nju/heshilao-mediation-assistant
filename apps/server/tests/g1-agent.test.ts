/** G1：引用依赖跨字段处置、同文规则通知、累计预算；全部为虚构材料与受控模型。 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TaskStore } from '../src/store.js';
import { getValidators } from '../src/validation.js';
import { ModelCallError } from '../src/model/openaiClient.js';

const RID = 'g1-agent-dev';
const law = (id: string) => ({ id, kind: 'law', title: '【开发模拟】依据', locator: '虚构位置',
  excerpt: '虚构片段', sourceText: '【开发模拟】完整原文，仅供程序验证。', releaseId: RID,
  metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国' } });
const A = law('G1-A');
const B = law('G1-B');
const report = (over: any = {}) => ({ summary: '【开发模拟】纠纷摘要', issues: [], options: [],
  talkingPoints: [], agreementDraft: null, importantUnknowns: [], notices: [], citations: [], ...over });
const finish = (over: any = {}) => ({ action: 'finish', matchedRuleIds: [], status: 'completed', report: report(over) });
const search = () => ({ action: 'tools', matchedRuleIds: [], requests: [
  { name: 'search_knowledge', arguments: { query: '虚构查询', kinds: ['law'] } },
] });
const clarify = () => ({ action: 'clarify', matchedRuleIds: [], caseSummary: '【开发模拟】待补答',
  questions: [{ id: 'q-1', text: '虚构付款是否发生？', reason: '核实陈述' }] });

function harness(t: TestContext, decide: (input: any) => any, opts: any = {}) {
  let now = 1_700_000_000_000;
  const config = loadConfig({ mode: 'development', llmApiKey: '', llmModel: '', maxPerClientWindow: 1000,
    taskDeadlineMs: 120_000, ...opts.config });
  const store = new TaskStore({ ttlMs: config.taskTtlMs, deadlineMs: config.taskDeadlineMs, now: () => now });
  const release = { releaseId: RID, reviewed: false, developmentOnly: true,
    knowledge: [A, B], rules: opts.rules ?? [], readiness: ['虚构开发包'] };
  const built = buildApp({ config, store, release, model: { async decide(input: any) {
    const result = await decide(input);
    const v = getValidators();
    assert.ok(v.modelDecision(result), v.describe(v.modelDecision));
    return result;
  } }, tools: opts.tools ?? { async run() { return [A, B]; } } } as any);
  t.after(() => built.app.close());
  return { ...built, config, advanceTime(ms: number) { now += ms; } };
}
async function create(h: ReturnType<typeof harness>) {
  const res = await h.app.inject({ method: 'POST', url: '/api/analysis',
    payload: { narrative: '【开发模拟】双方对维修安排有争议。' } });
  assert.equal(res.statusCode, 200);
  assert.ok(getValidators().response(res.json()));
  return res.json();
}
function answer(h: ReturnType<typeof harness>, first: any) {
  return h.app.inject({ method: 'POST', url: `/api/analysis/${first.taskId}/answers`,
    payload: { clarificationId: first.clarificationId, answers: [] } });
}

for (const shape of ['string', 'missing', 'empty', 'mixed'] as const) {
  test(`G1-T1: ${shape} advice cannot carry a rejected dependency into unannotated fields`, async t => {
    let calls = 0;
    const rejected = '【开发模拟】甲方必须承担虚构的98765元义务';
    const ids = shape === 'mixed' ? [A.id, 'NOT-ACQUIRED'] : [];
    const advice = shape === 'string' ? rejected : { text: rejected,
      ...(shape === 'missing' ? {} : { citationIds: ids }) };
    const h = harness(t, () => ++calls === 1 ? search() : finish({
      summary: rejected,
      issues: [
        { title: '有效争点', analysis: '【开发模拟】核对有效材料。', citationIds: [A.id] },
        { title: '失效争点', analysis: rejected, citationIds: ['NOT-ACQUIRED'] },
        { title: '未声明依赖', analysis: rejected, citationIds: [] },
      ],
      options: [
        { title: '有效方案', content: '【开发模拟】按有效材料核对维修。', conditions: '', citationIds: [A.id] },
        { title: rejected, content: rejected, conditions: rejected, citationIds: ['NOT-ACQUIRED'] },
        { title: '未声明依赖的方案', content: rejected, conditions: '', citationIds: [] },
      ],
      talkingPoints: [advice, { text: '【开发模拟】有效话术', citationIds: [A.id] }],
      agreementDraft: advice, agreementOption: rejected,
      caseProfile: { disputeType: rejected, parties: [{ role: rejected, name: rejected }],
        amounts: [{ label: rejected, value: rejected }],
        facts: [{ text: rejected, evidenceStatus: 'claim_only', needMaterial: rejected }] },
      keyDeadlines: [{ label: rejected, when: rejected }],
      negotiation: { claim: rejected, likelyDefense: rejected, settlableRange: rejected },
      fallback: rejected,
      importantUnknowns: [{ item: rejected, whyItMatters: rejected, howToObtain: rejected }],
      notices: [{ level: 'info', text: rejected, citationIds: [] }],
    }));
    const body = await create(h);
    assert.equal(JSON.stringify(body.report).includes(rejected), false);
    assert.deepEqual(body.report.issues.map((i: any) => i.title), ['有效争点']);
    assert.deepEqual(body.report.options.map((o: any) => o.title), ['有效方案']);
    assert.deepEqual(body.report.talkingPoints, ['【开发模拟】有效话术']);
    assert.equal(body.report.agreementDraft, null);
    assert.equal(body.report.agreementOption, null);
    assert.ok(body.report.summary.startsWith('【当事人陈述】'));
    assert.ok(body.report.notices.some((n: any) => n.text.includes('引用未通过校验')));
  });
}

test('G1-T1: valid draft survives independently but cannot point at an excluded option', async t => {
  let calls = 0;
  const h = harness(t, () => ++calls === 1 ? search() : finish({
    options: [{ title: '失效方案', content: '【开发模拟】排除这项。', conditions: '', citationIds: ['NOT-ACQUIRED'] }],
    agreementDraft: { text: '【开发模拟】有效材料支持的独立草案', citationIds: [A.id] },
    agreementOption: '失效方案',
  }));
  const body = await create(h);
  assert.equal(body.report.agreementDraft, '【开发模拟】有效材料支持的独立草案');
  assert.equal(body.report.agreementOption, null);
  assert.deepEqual(body.report.options, []);
});

test('G1-T1: canonical source correction does not count as rejected report dependency', async t => {
  let calls = 0;
  const h = harness(t, () => ++calls === 1 ? search() : finish({
    talkingPoints: ['【开发模拟】先听取双方陈述。'], agreementDraft: '【开发模拟】协商草案',
    citations: [{ id: A.id }],
  }), { tools: { async run() { return [{ ...A, sourceText: '工具错误原文' }]; } } });
  const body = await create(h);
  assert.deepEqual(body.report.talkingPoints, ['【开发模拟】先听取双方陈述。']);
  assert.equal(body.report.agreementDraft, '【开发模拟】协商草案');
  assert.equal(body.report.citations[0].sourceText, A.sourceText);
});

const limitRule = (id: string, basis: string, effect = 'limit') => ({ id, title: '【开发模拟】规则',
  group: 'report', appliesWhen: '虚构触发条件', instruction: '【开发模拟】先核对维修材料。', effect,
  basisIds: [basis], example: '虚构正反例', status: 'reviewed',
  reviewedBy: '【开发模拟】审核人', reviewedOn: '2026-11-17' });

for (const mode of ['echo', 'wrong', 'two-rules', 'stop', 'stop-urgent'] as const) {
  test(`G1-T4: ${mode} matching notices retain all server evidence and severity`, async t => {
    const rules = mode === 'stop-urgent' ? [limitRule('STOP', A.id, 'stop'), limitRule('URGENT', B.id, 'urgent')]
      : mode === 'stop' ? [limitRule('STOP', A.id, 'stop'), limitRule('LIMIT', B.id)]
      : mode === 'two-rules' ? [limitRule('LIMIT-A', A.id), limitRule('LIMIT-B', B.id)]
      : [limitRule('LIMIT', A.id)];
    const h = harness(t, () => ({ ...finish({ notices: [{ level: 'info', text: rules[0]!.instruction,
      citationIds: mode === 'wrong' ? ['NOT-ACQUIRED'] : [] }] }), matchedRuleIds: rules.map(r => r.id) }), { rules });
    const body = await create(h);
    const notices = body.report.notices.filter((n: any) => n.text === rules[0]!.instruction);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].level, mode === 'stop-urgent' ? 'urgent' : 'important');
    assert.deepEqual(notices[0].citationIds.sort(), [...new Set(rules.flatMap(r => r.basisIds))].sort());
    for (const id of notices[0].citationIds) assert.ok(body.report.citations.some((c: any) => c.id === id));
    if (mode === 'stop' || mode === 'stop-urgent') {
      assert.equal(body.limitedReason, 'stopped_by_rule');
      assert.deepEqual(body.report.options, []);
      assert.equal(body.report.agreementDraft, null);
    }
  });
}

test('G1-T4: echoed model evidence merges with a different rule basis and replay stays identical', async t => {
  let calls = 0;
  const rule = limitRule('LIMIT', B.id);
  const h = harness(t, () => {
    calls++;
    if (calls === 1) return clarify();
    if (calls === 2) return search();
    return { ...finish({ notices: [{ level: 'info', text: rule.instruction, citationIds: [A.id] }] }),
      matchedRuleIds: [rule.id] };
  }, { rules: [rule] });
  const first = await create(h);
  const res = await answer(h, first);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  const notices = body.report.notices.filter((n: any) => n.text === rule.instruction);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].level, 'important');
  assert.deepEqual(notices[0].citationIds.sort(), [A.id, B.id]);
  const replay = await answer(h, first);
  assert.deepEqual(replay.json(), body);
  assert.equal(calls, 3);
});

for (const failure of ['model-timeout', 'late-success', 'tool-failure', 'late-tool'] as const) {
  test(`G1-T5: exhausted processing budget is immediately permanent for ${failure}`, async t => {
    let calls = 0;
    const h = harness(t, () => {
      calls++;
      if (calls === 1) { h.advanceTime(70_000); return clarify(); }
      if (failure.startsWith('tool') || failure === 'late-tool') return search();
      h.advanceTime(70_000);
      if (failure === 'model-timeout') throw new ModelCallError('MODEL_TIMEOUT', '模型调用超时。', true);
      return finish();
    }, { tools: { async run() {
      h.advanceTime(70_000);
      if (failure === 'tool-failure') throw new Error('虚构工具故障');
      return [A];
    } } });
    const first = await create(h);
    h.advanceTime(500_000); // 用户等待不计处理预算。
    const failed = await answer(h, first);
    assert.equal(failed.statusCode, 503);
    assert.equal(failed.json().retryable, false);
    const callsBeforeRetry = calls;
    const retry = await answer(h, first);
    assert.equal(retry.statusCode, 503);
    assert.equal(retry.json().retryable, false);
    assert.equal(calls, callsBeforeRetry);
    assert.ok(h.store.get(first.taskId).processedMs >= 120_000);
    assert.equal(h.store.get(first.taskId).locked, false);
  });
}

test('G1-T5: transient failure within remaining budget can retry the same clarification', async t => {
  let calls = 0;
  const h = harness(t, () => {
    calls++; h.advanceTime(1000);
    if (calls === 1) return clarify();
    if (calls === 2) throw new ModelCallError('MODEL_TIMEOUT', '模型调用超时。', true);
    return finish();
  });
  const first = await create(h);
  const failed = await answer(h, first);
  assert.equal(failed.statusCode, 503);
  assert.equal(failed.json().retryable, true);
  assert.equal(h.store.get(first.taskId).pending?.clarificationId, first.clarificationId);
  const retry = await answer(h, first);
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.json().status, 'completed');
});

test('G1-T5: last available model call failing is not retryable even with time remaining', async t => {
  let calls = 0;
  const h = harness(t, () => {
    if (++calls === 1) return clarify();
    throw new ModelCallError('MODEL_TIMEOUT', '模型调用超时。', true);
  }, { config: { maxModelCallsPerTask: 2 } });
  const first = await create(h);
  const failed = await answer(h, first);
  assert.equal(failed.statusCode, 503);
  assert.equal(failed.json().retryable, false);
  await answer(h, first);
  assert.equal(calls, 2);
});
