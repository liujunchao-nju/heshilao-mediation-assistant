/** G1/T2：每个内部引用字段均可独立取得权威出处；仅使用虚构资料和假模型。 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { collectCitationIds } from '../src/citations.js';
import { getValidators } from '../src/validation.js';
import type { Material } from '../src/ports.js';
import type { ModelDecision, ModelReport, Response } from '../src/types/api.js';
import type { ReleaseBundle, ReleasedKnowledge } from '../src/content/release.js';

const RELEASE_ID = 'g1-citations-development';
const LAW: ReleasedKnowledge = {
  id: 'G1-LAW', kind: 'law', title: '【开发模拟】依据', locator: '虚构条目',
  excerpt: '【开发模拟】摘录', sourceText: '【开发模拟】完整原文，仅供技术验证。',
  releaseId: RELEASE_ID,
  metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国' },
};
const CASE: ReleasedKnowledge = {
  id: 'G1-CASE', kind: 'case', title: '【开发模拟】案例', locator: '虚构案例条目',
  excerpt: '【开发模拟】案例摘录', sourceText: '【开发模拟】案例完整原文，仅供技术验证。',
  releaseId: RELEASE_ID,
};
const UNFETCHED: ReleasedKnowledge = { ...LAW, id: 'G1-LIBRARY-ONLY' };
const UNFETCHED_CASE: ReleasedKnowledge = { ...CASE, id: 'G1-CASE-LIBRARY-ONLY' };
const RELEASE: ReleaseBundle = {
  releaseId: RELEASE_ID, reviewed: false, developmentOnly: true,
  knowledge: [LAW, CASE, UNFETCHED, UNFETCHED_CASE], rules: [], readiness: ['虚构技术测试'],
};

function report(overrides: Partial<ModelReport> = {}): ModelReport {
  return {
    summary: '【开发模拟】事实摘要', issues: [], options: [], talkingPoints: [],
    agreementDraft: null, importantUnknowns: [], notices: [], citations: [], ...overrides,
  };
}

function harness(t: TestContext, draft: ModelReport, acquired: Material[] = [LAW, CASE]) {
  let calls = 0;
  const validators = getValidators();
  const built = buildApp({
    config: loadConfig({
      mode: 'development', llmApiKey: '', llmModel: '', llmBaseUrl: '',
      maxPerClientWindow: 1000,
    }),
    release: RELEASE,
    tools: { async run() { return acquired; } },
    model: {
      async decide(): Promise<ModelDecision> {
        const decision: ModelDecision = ++calls === 1
          ? { action: 'tools', matchedRuleIds: [], requests: [
              { name: 'search_knowledge', arguments: { query: '虚构维修资料', kinds: ['law', 'case'] } },
            ] }
          : { action: 'finish', status: 'completed', matchedRuleIds: [], report: draft };
        assert.ok(validators.modelDecision(decision), validators.describe(validators.modelDecision));
        return decision;
      },
    },
  });
  t.after(() => built.app.close());
  return built;
}

async function create(h: ReturnType<typeof harness>) {
  const response = await h.app.inject({
    method: 'POST', url: '/api/analysis',
    payload: { narrative: '【开发模拟】双方就维修安排发生纠纷，仅供技术验证。' },
  });
  assert.equal(response.statusCode, 200, response.body);
  const body = response.json<Response>();
  assert.ok(getValidators().response(body));
  assert.ok(body.status !== 'needs_clarification', '本测试应返回报告');
  return body;
}

test('G1-T2: 依据只在话术对象出现时保留话术并补齐权威原文', async t => {
  const text = '【开发模拟】可结合材料讨论维修安排。';
  const body = await create(harness(t, report({ talkingPoints: [{ text, citationIds: [LAW.id] }] })));
  assert.deepEqual(body.report.talkingPoints, [text]);
  assert.deepEqual(body.report.citations.map((c: { id: string }) => c.id), [LAW.id]);
  assert.ok(body.report.citations[0]);
  assert.equal(body.report.citations[0].sourceText, LAW.sourceText);
});

test('G1-T2: 依据只在协议对象出现时保留草案并补齐权威出处', async t => {
  const text = '【开发模拟】双方另行确认维修日期。';
  const body = await create(harness(t, report({ agreementDraft: { text, citationIds: [LAW.id] } })));
  assert.equal(body.report.agreementDraft, text);
  assert.deepEqual(body.report.citations.map((c: { id: string }) => c.id), [LAW.id]);
  assert.ok(body.report.citations[0]);
  assert.equal(body.report.citations[0].locator, LAW.locator);
});

test('G1-T2: 同一依据跨字段出现只补齐一次，省略或空引用不伪造依据', async t => {
  const draft = report({
    issues: [{ title: '【开发模拟】争点', analysis: '【开发模拟】分析', citationIds: [LAW.id] }],
    talkingPoints: [
      '【开发模拟】先听取双方意见。',
      { text: '【开发模拟】不申报依据的表达。' },
      { text: '【开发模拟】空引用表达。', citationIds: [] },
      { text: '【开发模拟】结合依据讨论。', citationIds: [LAW.id] },
    ],
    agreementDraft: { text: '【开发模拟】双方另行协商。', citationIds: [LAW.id] },
    citations: [{ id: LAW.id }],
  });
  assert.deepEqual(collectCitationIds(draft), [LAW.id]);
  const body = await create(harness(t, draft));
  assert.equal(body.report.talkingPoints.length, 4);
  assert.deepEqual(body.report.citations.map((c: { id: string }) => c.id), [LAW.id]);
});

test('G1-T2: 整库存在但未取得的对象依据仍被拒绝，不因补收字段而放行', async t => {
  const text = '【开发模拟】依赖未取得依据的表达。';
  const body = await create(harness(t, report({
    talkingPoints: [{ text, citationIds: [UNFETCHED.id] }],
    agreementDraft: { text, citationIds: [UNFETCHED.id] },
  })));
  assert.deepEqual(body.report.talkingPoints, []);
  assert.equal(body.report.agreementDraft, null);
  assert.deepEqual(body.report.citations, []);
});

test('G1-T2: 对象混合有效与无效依据时拒绝整条内容，保留独立有效内容', async t => {
  const kept = '【开发模拟】有依据的独立讨论。';
  const body = await create(harness(t, report({
    talkingPoints: [
      { text: '【开发模拟】混合依据的表达。', citationIds: [LAW.id, UNFETCHED.id] },
      { text: kept, citationIds: [LAW.id] },
    ],
    agreementDraft: { text: '【开发模拟】混合依据的协议。', citationIds: [LAW.id, UNFETCHED.id] },
  })));
  assert.deepEqual(body.report.talkingPoints, [kept]);
  assert.equal(body.report.agreementDraft, null);
  assert.deepEqual(body.report.citations.map((c: { id: string }) => c.id), [LAW.id]);
});

test('G1-T2: 类案仅在caseNotes出现时仍补齐已取得案例及参考点', async t => {
  const note = '【开发模拟】本案可对照维修履行安排。';
  const body = await create(harness(t, report({ caseNotes: [{ citationId: CASE.id, note }] })));
  assert.deepEqual(body.report.citations.map((c: { id: string }) => c.id), [CASE.id]);
  assert.ok(body.report.citations[0]);
  assert.equal(body.report.citations[0].referenceNote, note);
  assert.equal(body.report.citations[0].sourceText, CASE.sourceText);
});

test('G1-T2: caseNotes不能把未取得或不存在的案例提升为本任务引用', async t => {
  const body = await create(harness(t, report({ caseNotes: [
    { citationId: UNFETCHED_CASE.id, note: '【开发模拟】未取得案例。' },
    { citationId: 'G1-UNKNOWN-CASE', note: '【开发模拟】不存在的案例。' },
  ] })));
  assert.deepEqual(body.report.citations, []);
});
