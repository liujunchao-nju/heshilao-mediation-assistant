/**
 * B4 确定性验收：真实模型适配层、工具循环、失败语义、上下文限制。
 *
 * 全部用桩替身拦截网络与模型输出，**不联网、不消耗模型额度**。
 * 真实验收在另一个脚本里单独跑，见 scripts/b4_real.ts。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TaskStore } from '../src/store.js';
import { getValidators } from '../src/validation.js';
import { buildApp as _unused } from '../src/app.js';
import { createDeepSeekModel, createMetrics } from '../src/model/deepseekModel.js';
import { buildDecisionPrompt, type RuleSummary } from '../src/model/prompts.js';
import { ModelCallError } from '../src/model/openaiClient.js';
import type { ModelPort, DecideInput, Material, ToolRequest } from '../src/ports.js';
import type { ModelDecision, ModelReport } from '../src/types/api.js';
import type { ReleaseBundle } from '../src/content/release.js';

void _unused;

const v = getValidators();
const RELEASE_ID = 'b4-dev-release-001';

function K(id: string, over: Partial<Record<string, unknown>> = {}) {
  return {
    id,
    kind: 'law' as const,
    title: `【开发模拟】依据 ${id}`,
    locator: '第一条',
    excerpt: `【开发模拟】${id} 摘录`,
    sourceText: `【开发模拟】${id} 完整原文，末尾无标点`,
    releaseId: RELEASE_ID,
    metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国' },
    ...over,
  };
}

function bundle(over: Partial<ReleaseBundle> = {}): ReleaseBundle {
  return {
    releaseId: RELEASE_ID,
    reviewed: false,
    developmentOnly: true,
    knowledge: [K('B4-LAW-1'), K('B4-CASE-1', { kind: 'case', title: '【开发模拟】案例 B4-CASE-1' })],
    rules: [],
    readiness: ['开发模拟'],
    ...over,
  };
}

function report(over: Partial<ModelReport> = {}): ModelReport {
  return {
    summary: '【开发模拟】相邻关系渗漏分析',
    issues: [{ title: '责任归属', analysis: '需查明成因', citationIds: ['B4-LAW-1'] }],
    options: [{ title: '快速和解', content: '限期维修', conditions: '责任清楚', citationIds: ['B4-CASE-1'] }],
    talkingPoints: ['先核实事实'],
    agreementDraft: '【开发模拟】协议草案',
    importantUnknowns: [
      { item: '成因', whyItMatters: '决定责任归属', howToObtain: '现场勘验并出具书面结论' },
    ],
    notices: [{ level: 'info', text: '【开发模拟】提示', citationIds: [] }],
    citations: [{ id: 'B4-LAW-1' }],
    ...over,
  };
}

function toolDecision(matchedRuleIds: string[] = []): ModelDecision {
  return {
    action: 'tools',
    matchedRuleIds,
    requests: [{ name: 'search_knowledge', arguments: { query: '漏水 赔偿', kinds: ['law', 'case'] } }],
  };
}

function finishDecision(over: Partial<ModelReport> = {}, matchedRuleIds: string[] = []): ModelDecision {
  return {
    action: 'finish',
    matchedRuleIds,
    status: 'completed',
    report: report(over),
  };
}

function clarifyDecision(): ModelDecision {
  return {
    action: 'clarify',
    matchedRuleIds: [],
    caseSummary: '【开发模拟】相邻关系纠纷',
    questions: [{ id: 'q-amount', text: '争议金额大约是多少？', reason: '金额影响方案' }],
  };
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
  tools?: { run(req: ToolRequest): Promise<Material[]> };
  mode?: 'development' | 'production';
  store?: TaskStore;
  now?: () => number;
  maxModelCallsPerTask?: number;
  taskDeadlineMs?: number;
} = {}): Harness {
  let clockNow = 1_700_000_000_000;
  const clock = opts.now ?? (() => clockNow);
  const config = loadConfig({
    mode: opts.mode ?? 'development',
    taskTtlMs: 600_000,
    taskDeadlineMs: opts.taskDeadlineMs ?? 120_000,
    maxBodyBytes: 8192,
    maxModelCallsPerTask: opts.maxModelCallsPerTask ?? 8,
  });
  const store = opts.store ?? new TaskStore({ ttlMs: config.taskTtlMs, deadlineMs: config.taskDeadlineMs, now: clock });
  const rel = 'bundle' in opts ? opts.bundle : bundle();
  const { app } = buildApp({
    config,
    store,
    release: rel,
    ...(opts.model ? { model: opts.model } : {}),
    ...(opts.tools ? { tools: opts.tools } : {}),
  });
  return { app, store };
}

function valid(payload: unknown, label: string): void {
  assert.ok(v.response(payload), `${label} 不符合 api.schema.json：${v.describe(v.response)}`);
}

/* ------------------------------------------------------------------ *
 * 1. 工具循环
 * ------------------------------------------------------------------ */

test('工具循环：请求工具→收到结果→再成文，引用由后端从本任务材料补齐', async () => {
  const seen: number[] = [];
  const model: ModelPort = {
    async decide(input: DecideInput): Promise<ModelDecision> {
      seen.push(input.materials.length);
      if (input.materials.length === 0) return toolDecision();
      return finishDecision();
    },
  };
  const materials: Material[] = [K('B4-LAW-1') as unknown as Material, K('B4-CASE-1') as unknown as Material];
  const h = makeApp({ model, tools: { async run() { return materials; } } });

  const res = await h.app.inject({
    method: 'POST',
    url: '/api/analysis',
    payload: { narrative: '楼上漏水，楼下天花板渗水，双方协商不成。' },
  });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, '工具循环成文');
  assert.equal(body.status, 'completed');
  assert.equal(seen.length, 2, '先请求工具，拿到材料后才成文');
  assert.deepEqual(seen, [0, 2], '第一次没有材料，第二次带上工具结果');
  assert.equal(body.report.citations.length, 2, '引用由后端补齐，不是模型给的');
  const law = body.report.citations.find((c: { id: string }) => c.id === 'B4-LAW-1');
  assert.equal(law.sourceText, '【开发模拟】B4-LAW-1 完整原文，末尾无标点');
  assert.ok(body.report.issues[0].citationIds.length === 1);
  // 不能只断言段落标题：引用内容必须来自发布包
  assert.equal(body.report.citations[0].locator, '第一条');
});

test('白名单之外的工具被拒绝，且不可重试', async () => {
  const model: ModelPort = {
    async decide(): Promise<ModelDecision> {
      return {
        action: 'tools',
        matchedRuleIds: [],
        requests: [{ name: 'delete_all_cases', arguments: { query: 'x' } }],
      } as unknown as ModelDecision;
    },
  };
  const h = makeApp({ model });
  const res = await h.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '楼上漏水' },
  });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().code, 'MODEL_UNAVAILABLE');
  assert.equal(res.json().retryable, false);
  assert.match(res.json().message, /白名单之外/);
});

test('越界的检索参数被拒绝（kinds 含非法值、query 为空）', async () => {
  for (const args of [{ query: '漏水', kinds: ['web'] }, { query: '', kinds: ['law'] }]) {
    const model: ModelPort = {
      async decide(): Promise<ModelDecision> {
        return { action: 'tools', matchedRuleIds: [], requests: [{ name: 'search_knowledge', arguments: args }] } as unknown as ModelDecision;
      },
    };
    const h = makeApp({ model });
    const res = await h.app.inject({
      method: 'POST', url: '/api/analysis', payload: { narrative: '楼上漏水' },
    });
    assert.equal(res.statusCode, 503, JSON.stringify(args));
    assert.match(res.json().message, /检索参数不符合契约/);
  }
});

test('单次工具请求条数超过上限被拒绝', async () => {
  const model: ModelPort = {
    async decide(): Promise<ModelDecision> {
      return {
        action: 'tools',
        matchedRuleIds: [],
        requests: Array.from({ length: 5 }, () => ({
          name: 'search_knowledge', arguments: { query: '漏水', kinds: ['law'] },
        })),
      } as unknown as ModelDecision;
    },
  };
  const h = makeApp({ model });
  const res = await h.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '楼上漏水' },
  });
  assert.equal(res.statusCode, 503);
  assert.match(res.json().message, /工具条数超过上限/);
});

/* ------------------------------------------------------------------ *
 * 2. 失败语义
 * ------------------------------------------------------------------ */

test('无命中不是错误：引用为空，报告照常返回（R6：无引用依赖的结论保留）', async () => {
  const h = makeApp({
    model: scripted([
      toolDecision(),
      finishDecision({
        issues: [{ title: '责任归属', analysis: '需查明成因', citationIds: [] }],
        options: [{ title: '快速和解', content: '限期维修', conditions: '责任清楚', citationIds: [] }],
        citations: [],
      }),
    ]),
    tools: { async run() { return []; } },
  });
  const res = await h.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '楼上漏水' },
  });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, '无命中');
  assert.equal(body.report.citations.length, 0);
  assert.equal(body.report.issues.length, 1, '无引用依赖的争点保留');
  assert.deepEqual(body.report.issues[0].citationIds, []);
});

test('模型预算耗尽：明确失败且 retryable=false', async () => {
  const h = makeApp({ model: scripted([clarifyDecision(), toolDecision()]), maxModelCallsPerTask: 1 });
  const created = await h.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '楼上漏水' },
  });
  assert.equal(created.statusCode, 200);
  const body = created.json();
  // 第一轮用掉唯一一次预算，第二轮追问时即耗尽
  const res = await h.app.inject({
    method: 'POST',
    url: `/api/analysis/${body.taskId}/answers`,
    payload: { clarificationId: body.clarificationId, answers: [] },
  });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().code, 'MODEL_UNAVAILABLE');
  assert.equal(res.json().retryable, false);
  assert.match(res.json().message, /预算已用尽/);
});

test('技术 deadline 到点按技术失败处理，不是业务受限', async () => {
  let now = 1_700_000_000_000;
  const model: ModelPort = {
    async decide(): Promise<ModelDecision> {
      now += 200_000; // 模型调用耗时把任务推过截止时间
      return finishDecision();
    },
  };
  const h = makeApp({ model, now: () => now, taskDeadlineMs: 60_000 });
  const res = await h.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '楼上漏水' },
  });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().code, 'MODEL_UNAVAILABLE');
  assert.equal(res.json().retryable, false);
  assert.match(res.json().message, /技术时限/);
});

test('模型 JSON 无效：按模型失败返回，不静默当成正常决策', async () => {
  const model: ModelPort = {
    async decide(): Promise<ModelDecision> {
      throw new ModelCallError('BAD_JSON', '模型输出不是合法 JSON，未按契约完成。', true);
    },
  };
  const h = makeApp({ model });
  const res = await h.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '楼上漏水' },
  });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().code, 'MODEL_UNAVAILABLE');
  assert.equal(res.json().retryable, true);
});

test('不同请求不串任务：材料与规则状态各自独立', async () => {
  const materials: Material[] = [K('B4-LAW-1') as unknown as Material];
  const model: ModelPort = {
    async decide(input: DecideInput): Promise<ModelDecision> {
      if (input.materials.length === 0) return toolDecision();
      return finishDecision();
    },
  };
  const h = makeApp({ model, tools: { async run() { return materials; } } });
  const a = (await h.app.inject({ method: 'POST', url: '/api/analysis', payload: { narrative: '甲案：楼上漏水' } })).json();
  const b = (await h.app.inject({ method: 'POST', url: '/api/analysis', payload: { narrative: '乙案：楼下漏水' } })).json();
  assert.notEqual(a.taskId, b.taskId);
  const taskA = h.store.get(a.taskId);
  const taskB = h.store.get(b.taskId);
  assert.equal(taskA.materialIds.has('B4-LAW-1'), true);
  assert.equal(taskB.materialIds.has('B4-LAW-1'), true);
  assert.notEqual(taskA.materials, taskB.materials, '材料缓冲不得共享');
  assert.notEqual(taskA.ruleState, taskB.ruleState);
});

/* ------------------------------------------------------------------ *
 * 3. 真实模型适配层（桩替身，不联网）
 * ------------------------------------------------------------------ */

function stubFetch(handler: () => { status: number; body: string }): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    const r = handler();
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      text: async () => r.body,
    };
  }) as unknown as typeof fetch;
  return () => { globalThis.fetch = original; };
}

function chatBody(content: string): string {
  return JSON.stringify({
    model: 'test-model',
    choices: [{ message: { content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 20 },
  });
}

const config = loadConfig({ mode: 'development', llmModel: 'test-model', llmApiKey: 'stub-key' });

test('适配层：合法 JSON 决策被接受，并记录模型标识与用量', async () => {
  const decision = { action: 'finish', matchedRuleIds: [], status: 'completed', report: report() };
  const restore = stubFetch(() => ({ status: 200, body: chatBody(JSON.stringify(decision)) }));
  try {
    const metrics = createMetrics();
    const model = createDeepSeekModel({ config, rules: [], metrics });
    const out = await model.decide({
      narrative: '楼上漏水', answers: [], round: 0, maxQuestions: 2, maxRounds: 2, materials: [],
    });
    assert.equal(out.action, 'finish');
    assert.equal(metrics.calls, 1);
    assert.equal(metrics.lastModel, 'test-model');
    assert.equal(metrics.promptTokens, 10);
  } finally {
    restore();
  }
});

test('适配层：JSON 非法 → BAD_JSON；不合契约 → BAD_DECISION', async () => {
  const restore = stubFetch(() => ({ status: 200, body: chatBody('这不是 JSON') }));
  try {
    const model = createDeepSeekModel({ config, rules: [] });
    await assert.rejects(
      () => model.decide({ narrative: 'x', answers: [], round: 0, maxQuestions: 2, maxRounds: 2, materials: [] }),
      (e: unknown) => e instanceof ModelCallError && e.code === 'BAD_JSON',
    );
  } finally {
    restore();
  }

  const restore2 = stubFetch(() => ({ status: 200, body: chatBody(JSON.stringify({ action: 'fly' })) }));
  try {
    const model = createDeepSeekModel({ config, rules: [] });
    await assert.rejects(
      () => model.decide({ narrative: 'x', answers: [], round: 0, maxQuestions: 2, maxRounds: 2, materials: [] }),
      (e: unknown) => e instanceof ModelCallError && e.code === 'BAD_DECISION',
    );
  } finally {
    restore2();
  }
});

test('适配层：HTTP 错误按状态区分可重试性，错误信息脱敏', async () => {
  for (const [status, retryable] of [[429, true], [500, true], [400, false]] as const) {
    const restore = stubFetch(() => ({ status, body: '{"error":"sk-secret-leak"}' }));
    try {
      const model = createDeepSeekModel({ config, rules: [] });
      await assert.rejects(
        () => model.decide({ narrative: 'x', answers: [], round: 0, maxQuestions: 2, maxRounds: 2, materials: [] }),
        (e: unknown) => {
          assert.ok(e instanceof ModelCallError);
          assert.equal(e.code, 'MODEL_HTTP');
          assert.equal(e.retryable, retryable);
          assert.ok(!e.message.includes('sk-secret-leak'), '上游响应体不得进入错误信息');
          return true;
        },
      );
    } finally {
      restore();
    }
  }
});

test('适配层：citations 多带字段时只留 id，status 非法但有合法原因时归一为 limited', async () => {
  const decision = {
    action: 'finish',
    matchedRuleIds: [],
    status: 'out_of_scope',
    limitedReason: 'out_of_scope',
    report: {
      summary: '超出人民调解范围',
      issues: [], options: [], talkingPoints: [], agreementDraft: null,
      importantUnknowns: [], notices: [{ level: 'info', text: '提示', citationIds: [] }],
      citations: [{ id: 'B4-LAW-1', title: '自造标题', sourceText: '自造原文' }],
    },
  };
  const restore = stubFetch(() => ({ status: 200, body: chatBody(JSON.stringify(decision)) }));
  try {
    const model = createDeepSeekModel({ config, rules: [] });
    const out = await model.decide({
      narrative: 'x', answers: [], round: 0, maxQuestions: 2, maxRounds: 2, materials: [],
    });
    assert.equal(out.action, 'finish');
    assert.equal(out.status, 'limited');
    assert.equal(out.limitedReason, 'out_of_scope');
    const citations = (out as { report: { citations: { id: string }[] } }).report.citations;
    assert.deepEqual(citations, [{ id: 'B4-LAW-1' }], 'citations 只保留 id');
  } finally {
    restore();
  }
});

test('决策不合契约时允许一次带修正提示的有界重试，重试计入预算', async () => {
  let calls = 0;
  const hints: (string | undefined)[] = [];
  const model: ModelPort = {
    async decide(input: DecideInput): Promise<ModelDecision> {
      calls += 1;
      hints.push(input.repairHint);
      if (calls === 1) throw new ModelCallError('BAD_DECISION', '模型决策不符合契约：/status 缺失', true);
      return finishDecision();
    },
  };
  const h = makeApp({ model });
  const res = await h.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '楼上漏水' },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(calls, 2);
  assert.ok(hints[0] === undefined, '第一次不带修正提示');
  assert.ok(String(hints[1]).includes('不符合契约'), '第二次带上契约错误说明');
  const task = h.store.get(res.json().taskId);
  assert.equal(task.budget.modelCalls, 2, '重试照样计入任务预算');
});

test('已有材料仍允许后续检索，但反复请求工具由轮次/预算上限终止（不靠 materials 非空阻断）', async () => {
  let calls = 0;
  const model: ModelPort = {
    async decide(input: DecideInput): Promise<ModelDecision> {
      calls += 1;
      // 无论是否已取得材料都继续要求检索（模拟失控循环）
      return toolDecision();
    },
  };
  const materials: Material[] = [K('B4-LAW-1') as unknown as Material];
  const h = makeApp({ model, tools: { async run() { return materials; } } });
  const res = await h.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '楼上漏水' },
  });
  // R3：首次检索后已取得材料，模型再次要检索时仍被允许执行（非「materials 非空即阻断」）
  assert.ok(calls >= 2, '已取得材料后模型仍应被允许继续检索，而非立即阻断');
  // 防循环改由轮次/预算上限负责：反复请求工具最终被中止为可重试的服务错误
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().code, 'SERVICE_UNAVAILABLE');
  assert.equal(res.json().retryable, true);
  assert.match(res.json().message, /工具调用轮次过多|检索次数已达上限/);
});

/* ------------------------------------------------------------------ *
 * 4. 送模上下文限制
 * ------------------------------------------------------------------ */

const rules: RuleSummary[] = [{
  id: 'R-1', title: '【开发模拟】规则', effect: 'urgent', instruction: '【开发模拟】命中后不给方案',
  appliesWhen: '虚构条件', whenUnknown: '未知即记未知', exceptions: '无', basisIds: ['B4-LAW-1'],
}];

/* 预算常量说明（2026-11-12 报告结构 v2）：系统提示词增加 v2 字段样例与 14-18 条规则后，
   固定部分约 3.8k 字符。原先 4000 的总预算已装不下一条材料块（会被整体丢弃），
   被测语义是「裁剪时保留尾句与适用前提」，不是「预算刚好 4000 时怎么办」，
   因此把总预算提到 6000，保持被断言的语义不变。生产默认上限仍为 12000。 */
test('送模上下文：材料条数与片段长度受控，但尾句与适用前提不丢', () => {
  const long = '甲'.repeat(5000) + '尾句必须保留没有标点';
  const materials: Material[] = [{
    id: 'B4-LAW-1', kind: 'law', title: '超长依据', locator: '第一条',
    excerpt: '片段', sourceText: long, releaseId: RELEASE_ID,
    metadata: { applicabilityNote: '限本院受理的相邻关系纠纷', appliesTo: '相邻关系' },
  }];
  const built = buildDecisionPrompt(
    { narrative: '案情', answers: [], round: 0, maxQuestions: 2, maxRounds: 2, materials },
    rules,
    { maxMaterials: 4, maxSnippetChars: 200, maxContextChars: 6000 },
  );
  assert.ok(built.system.includes('尾句必须保留没有标点'), '截断不得丢掉原文结尾');
  assert.ok(built.system.includes('限本院受理的相邻关系纠纷'), '适用前提必须保留');
  assert.ok(built.system.includes('第一条'), '来源定位必须保留');
  assert.ok(!built.system.includes('甲'.repeat(500)), '不得把整段长原文送进模型');
  assert.ok(built.system.includes('R-1'), '规则清单必须完整给出');
});

test('送模上下文：超出条数上限的材料被排除，并如实计数', () => {
  const materials: Material[] = Array.from({ length: 9 }, (_, i) => ({
    id: `B4-LAW-${i}`, kind: 'law' as const, title: `依据${i}`, locator: '第一条',
    excerpt: '片段', sourceText: '正文', releaseId: RELEASE_ID,
  }));
  const built = buildDecisionPrompt(
    { narrative: '案情', answers: [], round: 0, maxQuestions: 2, maxRounds: 2, materials },
    [],
    { maxMaterials: 4, maxSnippetChars: 200, maxContextChars: 6000 },
  );
  assert.equal(built.droppedMaterials, 5);
  assert.ok(built.system.includes('B4-LAW-3'));
  assert.ok(!built.system.includes('B4-LAW-8'));
});
