/**
 * B3 行为验收：发布包加载、规则动作、引用校验、版本锁定。
 *
 * 全部用虚构开发样例，不接真实模型、不联网、不读私有语料。
 * 涉及响应形状的用例都用 getValidators().response 逐条过 api.schema.json。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TaskStore, type Task } from '../src/store.js';
import { getValidators } from '../src/validation.js';
import { DEV_RELEASE } from '../src/content/devRelease.js';
import {
  normalizeRelease, loadReleaseDocument, assertBundleInvariants, isProductionReady,
  type ReleaseBundle, type ReleaseRule, type ReleasedKnowledge,
} from '../src/content/release.js';
import { buildCitations, makeAudit, filterCitationIds } from '../src/citations.js';
import type { ModelPort, ToolPort, Material, DecideInput } from '../src/ports.js';
import type { ModelDecision, ModelReport, Question } from '../src/types/api.js';

const v = getValidators();
const RELEASE_ID = 'b3-dev-release-001';
const NARRATIVE = '楼上卫生间漏水，客厅天花板渗水发霉，双方就维修和赔偿谈不拢。';

function K(id: string, over: Partial<ReleasedKnowledge> = {}): ReleasedKnowledge {
  return {
    id,
    kind: 'law',
    title: `【开发模拟】依据 ${id}`,
    locator: '第一条',
    excerpt: `【开发模拟】${id} 摘录`,
    sourceText: `【开发模拟】${id} 完整原文，末尾无标点`,
    releaseId: RELEASE_ID,
    metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国' },
    ...over,
  };
}

/** 构造被工具检索到的 Material，使其 id 进入 task.materialIds 成为可引用依据 */
function mat(id: string, kind: 'law' | 'case' = 'law', over: Partial<Material> = {}): Material {
  return {
    id, kind,
    title: `【开发模拟】依据 ${id}`,
    locator: '第一条',
    excerpt: `【开发模拟】${id} 摘录`,
    sourceText: `【开发模拟】${id} 完整原文`,
    releaseId: RELEASE_ID,
    metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国' },
    ...over,
  } as Material;
}

function R(id: string, effect: ReleaseRule['effect'], over: Partial<ReleaseRule> = {}): ReleaseRule {
  return {
    id,
    group: effect === 'limit' ? 'report' : 'scope_risk',
    title: `【开发模拟】规则 ${id}`,
    instruction: `【开发模拟】规则 ${id} 已由后台执行，非业务判断`,
    effect,
    basisIds: ['B3-LAW-1'],
    example: '虚构样例',
    status: 'reviewed',
    reviewedBy: '【开发模拟】技术测试',
    reviewedOn: '2026-11-12',
    ...over,
  };
}

function defaultBundle(over: Partial<ReleaseBundle> = {}): ReleaseBundle {
  return {
    releaseId: RELEASE_ID,
    reviewed: false,
    developmentOnly: true,
    knowledge: [
      K('B3-LAW-1'),
      K('B3-CASE-1', { kind: 'case', title: '【开发模拟】案例 B3-CASE-1', locator: 'DEV-CASE-001' }),
    ],
    rules: [
      R('B3-URGENT', 'urgent'),
      R('B3-STOP', 'stop'),
      R('B3-LIMIT', 'limit', { basisIds: ['B3-CASE-1'] }),
      R('B3-DRAFT', 'stop', { status: 'draft', reviewedBy: undefined, reviewedOn: undefined }),
      R('B3-RETIRED', 'urgent', { status: 'retired' }),
      R('B3-BASIS', 'guide', { group: 'retrieval' }),
    ],
    readiness: ['开发模拟规则未经业务审核'],
    ...over,
  };
}

function baseReport(over: Partial<ModelReport> = {}): ModelReport {
  return {
    summary: '【开发模拟】相邻关系渗漏责任分析',
    issues: [{ title: '渗漏责任', analysis: '需查明成因', citationIds: ['B3-LAW-1'] }],
    options: [{ title: '快速和解', content: '限期维修', conditions: '责任清楚', citationIds: ['B3-CASE-1'] }],
    talkingPoints: ['先核实发现时间'],
    agreementDraft: '【开发模拟】协议草案',
    importantUnknowns: [
      { item: '渗漏成因', whyItMatters: '决定责任归属', howToObtain: '现场勘验并出具书面结论' },
    ],
    notices: [{ level: 'info', text: '【开发模拟】一般提示', citationIds: [] }],
    citations: [{ id: 'B3-LAW-1' }, { id: 'B3-CASE-1' }],
    ...over,
  };
}

function tools(matchedRuleIds: string[] = []): ModelDecision {
  return {
    action: 'tools',
    matchedRuleIds,
    requests: [{ name: 'search_knowledge', arguments: { query: '漏水 赔偿', kinds: ['law', 'case'] } }],
  };
}

function finish(opts: {
  matchedRuleIds?: string[];
  status?: 'completed' | 'risk_priority' | 'limited';
  report?: ModelReport;
  limitedReason?: 'insufficient_information' | 'insufficient_sources' | 'out_of_scope' | 'stopped_by_rule';
} = {}): ModelDecision {
  return {
    action: 'finish',
    matchedRuleIds: opts.matchedRuleIds ?? [],
    status: opts.status ?? 'completed',
    report: opts.report ?? baseReport(),
    ...(opts.limitedReason ? { limitedReason: opts.limitedReason } : {}),
  };
}

function clarify(matchedRuleIds: string[] = []): ModelDecision {
  const questions: [Question, ...Question[]] = [
    { id: 'q-amount', text: '争议金额大约是多少？', reason: '金额影响履行安排' },
  ];
  return { action: 'clarify', matchedRuleIds, caseSummary: '【开发模拟】相邻关系纠纷', questions };
}

function scripted(decisions: ModelDecision[]): ModelPort {
  let i = 0;
  return {
    async decide(_input: DecideInput): Promise<ModelDecision> {
      const d = decisions[Math.min(i, decisions.length - 1)]!;
      i += 1;
      return d;
    },
  };
}

interface Harness {
  app: ReturnType<typeof buildApp>['app'];
  store: TaskStore;
}

function makeApp(opts: {
  bundle?: ReleaseBundle | null;
  model?: ModelPort;
  tools?: ToolPort;
  mode?: 'development' | 'production';
  store?: TaskStore;
} = {}): Harness {
  const config = loadConfig({
    mode: opts.mode ?? 'development',
    taskTtlMs: 60_000,
    maxBodyBytes: 8192,
  });
  const store = opts.store ?? new TaskStore({ ttlMs: config.taskTtlMs });
  const bundle = 'bundle' in opts ? opts.bundle : defaultBundle();
  const { app } = buildApp({
    config,
    store,
    release: bundle,
    ...(opts.model ? { model: opts.model } : {}),
    ...(opts.tools ? { tools: opts.tools } : {}),
  });
  return { app, store };
}

function valid(payload: unknown, label: string): void {
  assert.ok(v.response(payload), `${label} 不符合 api.schema.json：${v.describe(v.response)}`);
}

async function create(h: Harness, narrative = NARRATIVE) {
  return h.app.inject({ method: 'POST', url: '/api/analysis', payload: { narrative } });
}

function fixedTools(materials: Material[]): ToolPort {
  return { async run() { return materials; } };
}

/** 造一个内容相同但版本不同的发布包，用于验证任务锁版本 */
function retarget(bundle: ReleaseBundle, releaseId: string): ReleaseBundle {
  return { ...bundle, releaseId, knowledge: bundle.knowledge.map((k) => ({ ...k, releaseId })) };
}

/* ------------------------------------------------------------------ *
 * 1. 发布包加载与运行时校验
 * ------------------------------------------------------------------ */

const releaseDoc = (over: Record<string, unknown> = {}) => ({
  schemaVersion: '1.0',
  releaseId: 'b3-doc-001',
  knowledge: [{
    id: 'DOC-LAW-1', kind: 'law', status: 'reviewed',
    lawName: '【开发模拟】示例法', articleNo: '第一条', text: '【开发模拟】示例条文',
    effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国',
    sourceLabel: '开发模拟', sourceLocator: '第一条',
    reviewedBy: '【开发模拟】技术测试', reviewedOn: '2026-11-12',
  }],
  rules: [{
    id: 'DOC-RULE-1', group: 'report', title: '【开发模拟】示例规则', status: 'reviewed',
    appliesWhen: '虚构条件', instruction: '虚构指令', effect: 'guide',
    example: '虚构样例', reviewedBy: '【开发模拟】技术测试', reviewedOn: '2026-11-12',
    basisIds: ['DOC-LAW-1'],
  }],
  ...over,
});

test('loadReleaseDocument：Schema 与业务可用性检查都通过后载入，但不冒充已审核', () => {
  const b = loadReleaseDocument(releaseDoc());
  assert.equal(b.releaseId, 'b3-doc-001');
  assert.equal(b.knowledge.length, 1);
  assert.equal(b.rules.length, 1);
  assert.equal(b.reviewed, false, 'B3 无正式审核凭据，不得标为生产可用');
  assert.equal(b.developmentOnly, false);
  assert.equal(isProductionReady(b), false);
  assert.equal(b.knowledge[0]!.sourceText, '【开发模拟】示例条文');
});

test('loadReleaseDocument：空资料、空规则、basisId 悬空都被运行时检查拦截', () => {
  assert.throws(() => loadReleaseDocument(releaseDoc({ knowledge: [] })), /业务可用性检查未通过/);
  assert.throws(() => loadReleaseDocument(releaseDoc({ rules: [] })), /业务可用性检查未通过/);
  const badRules = [{
    id: 'DOC-RULE-X', group: 'report', title: '虚构', status: 'reviewed',
    appliesWhen: '虚构', instruction: '虚构', effect: 'guide', example: '虚构',
    reviewedBy: '虚构', reviewedOn: '2026-11-12', basisIds: ['NOT-EXIST'],
  }];
  assert.throws(() => loadReleaseDocument(releaseDoc({ rules: badRules })), /basisId 不在本发布包/);
  assert.throws(() => loadReleaseDocument({ schemaVersion: '1.0', releaseId: 'x', knowledge: [], rules: [] }), /不符合契约|业务可用性检查未通过/);
});

test('normalizeRelease：B2 开发包统一成发布包，且开发包不能标已审核', () => {
  const b = normalizeRelease(DEV_RELEASE);
  assert.ok(b);
  assert.equal(b.reviewed, false);
  assert.equal(b.developmentOnly, true);
  assert.equal(b.knowledge.length, 2);
  assert.ok(b.rules.length > 0);
  assert.equal(isProductionReady(b), false);
  assert.throws(
    () => assertBundleInvariants({ ...b!, reviewed: true }),
    /开发模拟包不得标为已审核/,
  );
});

test('isProductionReady：即使标了 reviewed，空资料、空规则或草稿规则也不算生产可用', () => {
  const base = {
    ...defaultBundle(),
    reviewed: true,
    developmentOnly: false,
    rules: defaultBundle().rules.filter((r) => r.status === 'reviewed'),
  };
  assert.equal(isProductionReady(base), true);
  assert.equal(isProductionReady({ ...base, knowledge: [] }), false);
  assert.equal(isProductionReady({ ...base, rules: [] }), false);
  assert.equal(isProductionReady({ ...base, rules: [R('B3-DRAFT', 'stop', { status: 'draft' })] }), false);
  assert.equal(isProductionReady({ ...base, developmentOnly: true }), false);
  assert.equal(isProductionReady(null), false);
});

test('生产模式：无发布包、开发模拟包、空资料、空规则一律 503', async () => {
  const cases: Array<[string, ReleaseBundle | null]> = [
    ['无发布包', null],
    ['开发模拟包', defaultBundle()],
    ['空资料', defaultBundle({ knowledge: [], rules: [R('B3-URGENT', 'urgent', { basisIds: [] })] })],
    ['空规则', defaultBundle({ rules: [] })],
  ];
  for (const [label, bundle] of cases) {
    const h = makeApp({ mode: 'production', bundle });
    const res = await create(h);
    assert.equal(res.statusCode, 503, `${label} 应返回 503`);
    assert.equal(res.json().code, 'SERVICE_UNAVAILABLE', label);
  }
});

/* ------------------------------------------------------------------ *
 * 2. 规则动作
 * ------------------------------------------------------------------ */

test('草稿与停用规则不执行，命中只进 inactiveIds', async () => {
  const h = makeApp({ model: scripted([finish({ matchedRuleIds: ['B3-DRAFT', 'B3-RETIRED'] })]) });
  const res = await create(h);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, '草稿/停用不生效');
  assert.equal(body.status, 'completed', 'draft 的 stop 与 retired 的 urgent 都不得执行');
  const taskId = body.taskId;
  const state = h.store.get(taskId).ruleState;
  assert.deepEqual(state.inactiveIds.sort(), ['B3-DRAFT', 'B3-RETIRED']);
  assert.equal(state.effects.length, 0);
});

test('未知规则 ID 被拒绝，不静默忽略', async () => {
  const h = makeApp({ model: scripted([finish({ matchedRuleIds: ['NOT-A-RULE'] })]) });
  const res = await create(h);
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().code, 'MODEL_UNAVAILABLE');
  assert.match(res.json().message, /NOT-A-RULE/);
});

test('urgent 覆盖普通成文：risk_priority、无方案无协议、含 urgent 提示', async () => {
  const h = makeApp({ model: scripted([tools(), finish({ matchedRuleIds: ['B3-URGENT'] })]) });
  const res = await create(h);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, 'urgent 覆盖');
  assert.equal(body.status, 'risk_priority');
  assert.equal(body.report.options.length, 0);
  assert.equal(body.report.agreementDraft, null);
  assert.ok(body.report.notices.some((n: { level: string }) => n.level === 'urgent'));
});

test('urgent 在 tools 阶段命中即短路，不再执行工具调用', async () => {
  const h = makeApp({ model: scripted([tools(['B3-URGENT']), finish()]) });
  const res = await create(h);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, 'tools 阶段短路');
  assert.equal(body.status, 'risk_priority');
  assert.equal(h.store.get(body.taskId).budget.toolCalls, 0, '不得等到 finish 才处理');
});

test('urgent 在 clarify 阶段命中即短路，不返回补问', async () => {
  const h = makeApp({ model: scripted([clarify(['B3-URGENT'])]) });
  const res = await create(h);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, 'clarify 阶段短路');
  assert.equal(body.status, 'risk_priority');
  assert.equal(body.questions, undefined);
});

test('stop 返回 limited / stopped_by_rule，方案与协议清空', async () => {
  const h = makeApp({ model: scripted([tools(), finish({ matchedRuleIds: ['B3-STOP'] })]) });
  const res = await create(h);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, 'stop');
  assert.equal(body.status, 'limited');
  assert.equal(body.limitedReason, 'stopped_by_rule');
  assert.equal(body.report.options.length, 0);
  assert.equal(body.report.agreementDraft, null);
});

test('limit 不清空其他有依据部分（R6：仅移除引用不被支持的依赖结论）', async () => {
  const retrieved = [mat('B3-LAW-1', 'law'), mat('B3-CASE-1', 'case')];
  const h = makeApp({
    model: scripted([tools(), finish({ matchedRuleIds: ['B3-LIMIT'] })]),
    tools: fixedTools(retrieved),
  });
  const res = await create(h);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, 'limit');
  assert.equal(body.status, 'limited');
  assert.ok(body.limitedReason);
  assert.equal(body.report.issues.length, 1, '有依据(B3-LAW-1)的争点保留');
  assert.equal(body.report.talkingPoints.length, 1, '话术保留');
  assert.equal(body.report.options.length, 1, '有依据(B3-CASE-1)的方案保留，不像 urgent/stop 那样清空');
  assert.notEqual(body.report.agreementDraft, null, '协议草案保留');
});

test('同任务已命中的风险跨轮不因模型漏报而消失', async () => {
  const h = makeApp({
    model: scripted([clarify(['B3-LIMIT']), tools(), finish({ matchedRuleIds: [] })]),
  });
  const created = (await create(h)).json();
  assert.equal(created.status, 'needs_clarification');
  const res = await h.app.inject({
    method: 'POST',
    url: `/api/analysis/${created.taskId}/answers`,
    payload: { clarificationId: created.clarificationId, answers: [] },
  });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, '跨轮风险保留');
  assert.equal(body.status, 'limited', '第二轮模型漏报规则，仍须保持受限');
  assert.equal(h.store.get(created.taskId).ruleState.matchedIds.includes('B3-LIMIT'), true);
});

test('规则 basisIds 经受控读取登记后才可引用（R6：未被登记/检索的依据其依赖结论被移除）', async () => {
  const h = makeApp({ model: scripted([finish({ matchedRuleIds: ['B3-BASIS'] })]) });
  const res = await create(h);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, 'basis 受控读取');
  // 模型未调用工具；只有规则 basisId 经受控读取登记的 B3-LAW-1 可引用，
  // 整库里存在但本任务未取得的 B3-CASE-1 不被登记
  assert.equal(body.report.citations.length, 1);
  assert.equal(body.report.citations[0].id, 'B3-LAW-1');
  assert.equal(body.report.issues.length, 1, '引用经登记依据(B3-LAW-1)的争点保留');
  assert.equal(body.report.options.length, 0, '引用未登记依据(B3-CASE-1)的方案被移除而非仅清引用');
});

/* ------------------------------------------------------------------ *
 * 3. 引用负例
 * ------------------------------------------------------------------ */

test('整库存在但本任务未取得：依赖该引用的结论被移除（R6，非仅清引用）', async () => {
  const h = makeApp({ model: scripted([finish()]) }); // 无 tools，材料为空
  const res = await create(h);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, '未取得材料');
  assert.equal(body.report.citations.length, 0);
  assert.equal(body.report.issues.length, 0, '依赖未取得依据(B3-LAW-1)的争点被移除');
  assert.equal(body.report.options.length, 0, '依赖未取得依据(B3-CASE-1)的方案被移除');
});

test('引用不存在的 ID 被拦截：依赖结论被移除，不留悬空引用（R6）', async () => {
  const h = makeApp({
    model: scripted([tools(), finish({
      report: baseReport({
        issues: [{ title: '争点', analysis: '分析', citationIds: ['GHOST-ID'] }],
        options: [{ title: '方案', content: '内容', conditions: '条件', citationIds: ['GHOST-ID'] }],
        citations: [{ id: 'GHOST-ID' }],
      }),
    })]),
  });
  const res = await create(h);
  const body = res.json();
  valid(body, '不存在引用');
  assert.equal(body.report.citations.length, 0, 'GHOST-ID 不进入 citations');
  assert.equal(body.report.issues.length, 0, '依赖 GHOST-ID 的争点被移除');
  assert.equal(body.report.options.length, 0, '依赖 GHOST-ID 的方案被移除');
});

test('跨 release 的工具结果不登记，引用被拦截', async () => {
  const b = defaultBundle();
  const forged: Material[] = [{
    id: 'B3-LAW-1', kind: 'law', title: '伪造标题', locator: '第一条',
    excerpt: '伪造片段', sourceText: '伪造原文', releaseId: 'another-release',
  }];
  const h = makeApp({ bundle: b, tools: fixedTools(forged), model: scripted([tools(), finish()]) });
  const res = await create(h);
  const body = res.json();
  valid(body, '跨 release');
  assert.equal(body.report.citations.length, 0);
  assert.equal(h.store.get(body.taskId).materialIds.has('B3-LAW-1'), false);
});

test('错误原文/标题/URL 被拦截，响应只呈现发布包权威副本', async () => {
  const b = defaultBundle();
  const forged: Material[] = b.knowledge.map((k) => ({
    id: k.id, kind: k.kind, title: '模型自造标题', locator: k.locator,
    excerpt: '模型自造片段', sourceText: '模型自造原文', releaseId: RELEASE_ID,
    url: 'https://example.invalid/forged',
  }));
  const h = makeApp({ bundle: b, tools: fixedTools(forged), model: scripted([tools(), finish()]) });
  const res = await create(h);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, '权威副本覆盖');
  for (const c of body.report.citations) {
    assert.equal(c.title, b.knowledge.find((k) => k.id === c.id)!.title, '标题不得来自模型');
    assert.equal(c.sourceText, b.knowledge.find((k) => k.id === c.id)!.sourceText, '原文不得来自模型');
    assert.equal(c.url, undefined, '非 web 依据不得带自造 URL');
  }
});

test('buildCitations 直接拒绝重复 ID', () => {
  const b = defaultBundle();
  const store = new TaskStore({ ttlMs: 60_000 });
  const task: Task = store.create({ narrative: NARRATIVE, releaseId: RELEASE_ID, mode: 'development' });
  const k0 = b.knowledge[0]!;
  const material = {
    id: 'B3-LAW-1', kind: 'law' as const, title: k0.title,
    locator: k0.locator, excerpt: k0.excerpt,
    sourceText: k0.sourceText, releaseId: RELEASE_ID,
  };
  task.materialIds.add('B3-LAW-1');
  const audit = makeAudit();
  const { citations, validIds } = buildCitations(
    ['B3-LAW-1', 'B3-LAW-1'], [material], b, task, audit,
  );
  assert.equal(citations.length, 1);
  assert.ok(audit.rejected.some((r) => r.reason === '重复 ID'));
  assert.deepEqual(filterCitationIds(['B3-LAW-1', 'B3-LAW-1', 'GHOST'], validIds), ['B3-LAW-1']);
});

test('网页依据缺 URL 或取得时间被拦截', () => {
  const b = defaultBundle({
    knowledge: [K('B3-WEB-1', { kind: 'web', sourceText: '网页正文', metadata: {} })],
  });
  const store = new TaskStore({ ttlMs: 60_000 });
  const task = store.create({ narrative: NARRATIVE, releaseId: RELEASE_ID, mode: 'development' });
  const k = b.knowledge[0]!;
  const material: Material = {
    id: k.id, kind: 'web', title: k.title, locator: k.locator,
    excerpt: k.excerpt, sourceText: k.sourceText, releaseId: RELEASE_ID,
    metadata: { retrievedAt: '2026-11-12T10:00:00Z' },
  };
  task.materialIds.add(k.id);
  const audit = makeAudit();
  const { citations } = buildCitations([k.id], [material], b, task, audit);
  assert.equal(citations.length, 0);
  assert.ok(audit.rejected.some((r) => /网页依据缺 URL/.test(r.reason)));
});

/* ------------------------------------------------------------------ *
 * 4. 版本锁定
 * ------------------------------------------------------------------ */

test('同一任务发布后换版：补答被拒绝，不静默切版本', async () => {
  const store = new TaskStore({ ttlMs: 60_000 });
  const first = makeApp({ store, model: scripted([clarify()]) });
  const created = (await create(first)).json();
  assert.equal(created.status, 'needs_clarification');

  const second = makeApp({
    store,
    bundle: retarget(defaultBundle(), 'b3-dev-release-002'),
    model: scripted([tools(), finish()]),
  });
  const res = await second.app.inject({
    method: 'POST',
    url: `/api/analysis/${created.taskId}/answers`,
    payload: { clarificationId: created.clarificationId, answers: [] },
  });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().code, 'SERVICE_UNAVAILABLE');
  assert.match(res.json().message, /版本不一致/);
});
