/**
 * PR #2 复审 RR1–RR8 回归测试（朋友 HarryQu2007 @ 184b2f9 再审查）。
 * 每项独立验证，随后端修复逐项纳入默认回归（npm test 覆盖 tests/*.test.ts）。
 *
 * 设计：使用注入的 decide 桩，不依赖 createFakeModel / DEV_RELEASE，
 * 避免与假模型集成在单进程多文件下相互干扰，保证 RR 验证信号干净。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TaskStore } from '../src/store.js';
import { getValidators } from '../src/validation.js';
import type { Material, DecideInput } from '../src/ports.js';
import { buildDecisionPrompt } from '../src/model/prompts.js';

const RID = 'rr-test-release';
const MAT_A = {
  id: 'MAT-A',
  kind: 'law',
  title: '材料A',
  locator: '测试定位',
  excerpt: '测试片段',
  sourceText: '测试完整原文',
  releaseId: RID,
  metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国' },
} as const;

/** RR5：规则依据材料（limit 规则的 basisIds 指向它） */
const MAT_B = {
  id: 'MAT-B',
  kind: 'law',
  title: '规则依据材料B',
  locator: '规则依据定位',
  excerpt: '依据片段',
  sourceText: '依据完整原文',
  releaseId: RID,
  metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国' },
} as const;

const RULE_LIMIT = {
  id: 'R-LIMIT',
  group: 'report',
  title: '限额规则',
  instruction: '超出法定限额的部分不予支持',
  effect: 'limit',
  basisIds: ['MAT-B'],
  example: '',
  status: 'reviewed',
  reviewedBy: 'rr-reviewer',
  reviewedOn: '2026-11-12',
} as const;

interface Harness {
  app: ReturnType<typeof buildApp>['app'];
  store: TaskStore;
  advanceTime(ms: number): void;
}

function harness(
  decide: (input: any) => any,
  options: { config?: Record<string, unknown>; tools?: any; release?: any } = {},
): Harness {
  let time = 1_700_000_000_000;
  const config = loadConfig({
    mode: 'development',
    llmApiKey: '',
    llmModel: '',
    taskTtlMs: 1_800_000,
    taskDeadlineMs: 120_000,
    maxPerClientWindow: 1000,
    ...(options.config ?? {}),
  });
  const store = new TaskStore({ ttlMs: config.taskTtlMs, deadlineMs: config.taskDeadlineMs, now: () => time });
  const release =
    options.release ??
    { releaseId: RID, reviewed: false, developmentOnly: true, knowledge: [MAT_A], rules: [], readiness: ['rr'] };
  const built = buildApp({
    config,
    store,
    release,
    model: {
      async decide(input: any) {
        const out = await decide(input);
        const v = getValidators();
        assert.ok(v.modelDecision(out), 'RR 桩必须符合 ModelDecision 契约：' + v.describe(v.modelDecision));
        return out;
      },
    } as any,
    ...(options.tools ? { tools: options.tools } : {}),
  });
  return { app: built.app, store, advanceTime(ms: number) { time += ms; } };
}

async function create(h: Harness, narrative = 'RR 测试案情') {
  const res = await h.app.inject({ method: 'POST', url: '/api/analysis', payload: { narrative } });
  assert.equal(res.statusCode, 200, 'create 应返回 200：' + JSON.stringify(res.json()).slice(0, 300));
  return res.json();
}

async function answer(h: Harness, previous: any, answers?: any[]) {
  const ans = answers ?? previous.questions.map((q: any) => ({ questionId: q.id, answer: '是' }));
  return h.app.inject({
    method: 'POST',
    url: `/api/analysis/${previous.taskId}/answers`,
    payload: { clarificationId: previous.clarificationId, answers: ans },
  });
}

test('RR1: 混合引用的结论必须整条移除，不能用有效引用替无效引用背书', async (t) => {
  let calls = 0;
  const h = harness(
    async () => {
      calls++;
      if (calls === 1) {
        return { action: 'tools', matchedRuleIds: [], requests: [{ name: 'search_knowledge', arguments: { query: 'q', kinds: ['law'] } }] };
      }
      return {
        action: 'finish',
        matchedRuleIds: [],
        status: 'completed',
        report: {
          summary: 'RR1 摘要',
          issues: [
            { title: '全部有效', analysis: 'a', citationIds: ['MAT-A'] },
            { title: '全部无效', analysis: 'b', citationIds: ['MAT-UNKNOWN'] },
            { title: '混合', analysis: 'c', citationIds: ['MAT-A', 'MAT-UNKNOWN'] },
          ],
          options: [
            { title: '全部有效方案', content: 'c1', conditions: '', citationIds: ['MAT-A'] },
            { title: '混合方案', content: 'c2', conditions: '', citationIds: ['MAT-A', 'MAT-UNKNOWN'] },
          ],
          talkingPoints: ['tp1'],
          agreementDraft: null,
          importantUnknowns: [],
          notices: [],
          citations: [{ id: 'MAT-A' }],
        },
      };
    },
    { tools: { async run() { return [MAT_A as unknown as Material]; } } },
  );

  const body = await create(h);
  const issueTitles = body.report.issues.map((i: any) => i.title);
  const optTitles = body.report.options.map((o: any) => o.title);
  assert.ok(issueTitles.includes('全部有效'), '全部有效结论应保留');
  assert.ok(!issueTitles.includes('全部无效'), '全部无效结论应移除');
  assert.ok(!issueTitles.includes('混合'), '混合引用结论应整条移除，不能靠 MAT-A 背书');
  assert.ok(optTitles.includes('全部有效方案'), '全部有效方案应保留');
  assert.ok(!optTitles.includes('混合方案'), '混合方案应移除');
  assert.deepEqual(
    body.report.citations.map((c: any) => c.id).sort(),
    ['MAT-A'],
    '报告引用只含已取得且有效的 MAT-A',
  );
  t.diagnostic(JSON.stringify({ issueTitles, optTitles, citations: body.report.citations.map((c: any) => c.id) }));
});

test('RR2-A: 话术/协议若依赖被拒引用（如 MAT-UNKNOWN），必须整条移除，不得残留被拒义务', async (t) => {
  let calls = 0;
  const h = harness(
    async () => {
      calls++;
      if (calls === 1) {
        return { action: 'tools', matchedRuleIds: [], requests: [{ name: 'search_knowledge', arguments: { query: 'q', kinds: ['law'] } }] };
      }
      return {
        action: 'finish',
        matchedRuleIds: [],
        status: 'completed',
        report: {
          summary: 'RR2 摘要',
          issues: [{ title: '有效争点', analysis: 'a', citationIds: ['MAT-A'] }],
          options: [{ title: '有效方案', content: 'c', conditions: '', citationIds: ['MAT-A'] }],
          // 依赖被拒引用 MAT-UNKNOWN 的义务性话术与协议草案
          talkingPoints: [{ text: '甲方必须支付12345元', citationIds: ['MAT-UNKNOWN'] }],
          agreementDraft: { text: '甲方必须于三日内支付12345元', citationIds: ['MAT-UNKNOWN'] },
          importantUnknowns: [],
          notices: [],
          citations: [{ id: 'MAT-A' }],
        },
      };
    },
    { tools: { async run() { return [MAT_A as unknown as Material]; } } },
  );

  const body = await create(h);
  assert.deepEqual(body.report.talkingPoints, [], '依赖被拒引用的话术必须整条剔除');
  assert.equal(body.report.agreementDraft, null, '依赖被拒引用的协议草案必须整份置 null，不得残留被拒义务');
  t.diagnostic(JSON.stringify({ talkingPoints: body.report.talkingPoints, agreementDraft: body.report.agreementDraft }));
});

test('RR2-B: 话术/协议依赖有效引用时，应保留文字（公开 Report 仅保留纯文本）', async (t) => {
  let calls = 0;
  const h = harness(
    async () => {
      calls++;
      if (calls === 1) {
        return { action: 'tools', matchedRuleIds: [], requests: [{ name: 'search_knowledge', arguments: { query: 'q', kinds: ['law'] } }] };
      }
      return {
        action: 'finish',
        matchedRuleIds: [],
        status: 'completed',
        report: {
          summary: 'RR2 摘要',
          issues: [{ title: '有效争点', analysis: 'a', citationIds: ['MAT-A'] }],
          options: [{ title: '有效方案', content: 'c', conditions: '', citationIds: ['MAT-A'] }],
          talkingPoints: [
            { text: '甲方必须支付12345元', citationIds: ['MAT-A'] },
            { text: '建议友好协商', citationIds: [] },
          ],
          agreementDraft: { text: '甲方必须于三日内支付12345元', citationIds: ['MAT-A'] },
          importantUnknowns: [],
          notices: [],
          citations: [{ id: 'MAT-A' }],
        },
      };
    },
    { tools: { async run() { return [MAT_A as unknown as Material]; } } },
  );

  const body = await create(h);
  assert.ok(body.report.talkingPoints.includes('甲方必须支付12345元'), '依赖有效引用的义务话术应保留');
  assert.ok(body.report.talkingPoints.includes('建议友好协商'), '无引用话术应保留');
  assert.equal(body.report.agreementDraft, '甲方必须于三日内支付12345元', '依赖有效引用的协议草案应保留文本');
  t.diagnostic(JSON.stringify({ talkingPoints: body.report.talkingPoints, agreementDraft: body.report.agreementDraft }));
});

test('RR2-C: 旧版纯字符串话术/协议草案向后兼容，应原样保留', async (t) => {
  let calls = 0;
  const h = harness(
    async () => {
      calls++;
      if (calls === 1) {
        return { action: 'tools', matchedRuleIds: [], requests: [{ name: 'search_knowledge', arguments: { query: 'q', kinds: ['law'] } }] };
      }
      return {
        action: 'finish',
        matchedRuleIds: [],
        status: 'completed',
        report: {
          summary: 'RR2 摘要',
          issues: [{ title: '有效争点', analysis: 'a', citationIds: ['MAT-A'] }],
          options: [{ title: '有效方案', content: 'c', conditions: '', citationIds: ['MAT-A'] }],
          // 旧版纯字符串形状
          talkingPoints: ['甲方必须支付12345元'],
          agreementDraft: '甲方必须于三日内支付12345元',
          importantUnknowns: [],
          notices: [],
          citations: [{ id: 'MAT-A' }],
        },
      };
    },
    { tools: { async run() { return [MAT_A as unknown as Material]; } } },
  );

  const body = await create(h);
  assert.deepEqual(body.report.talkingPoints, ['甲方必须支付12345元'], '纯字符串话术应原样保留');
  assert.equal(body.report.agreementDraft, '甲方必须于三日内支付12345元', '纯字符串协议草案应原样保留');
  t.diagnostic(JSON.stringify({ talkingPoints: body.report.talkingPoints, agreementDraft: body.report.agreementDraft }));
});

test('RR3: 首版最多一轮追问；答完 q-1 后模型再问 q-2 必须收尾成文，不再返回新一轮 needs_clarification', async (t) => {
  let calls = 0;
  const h = harness(
    async () => {
      calls++;
      if (calls === 1) {
        return {
          action: 'clarify',
          matchedRuleIds: [],
          caseSummary: 'RR3 案情',
          questions: [{ id: 'q-1', text: '问题一', reason: '理由一' }],
        };
      }
      // 第二轮：模型试图再问 q-2，但首版只允许一轮（maxClarificationRounds 默认 1）；
      // RR4：后端强制按现有事实成文，模型配合返回报告（不再给新一轮问题）
      return {
        action: 'finish',
        matchedRuleIds: [],
        status: 'completed',
        report: {
          summary: 'RR3 终态摘要',
          issues: [{ title: '争点', analysis: '基于已确认事实', citationIds: [] }],
          options: [{ title: '方案', content: 'c', conditions: '', citationIds: [] }],
          talkingPoints: [],
          agreementDraft: null,
          importantUnknowns: [],
          notices: [],
          citations: [],
        },
      };
    },
  );

  const createBody = await create(h);
  assert.equal(createBody.status, 'needs_clarification', '首轮应返回 needs_clarification');
  assert.ok(
    Array.isArray(createBody.questions) && createBody.questions.length === 1 && createBody.questions[0].id === 'q-1',
    '首轮应只问 q-1',
  );

  const ansRes = await h.app.inject({
    method: 'POST',
    url: `/api/analysis/${createBody.taskId}/answers`,
    payload: { clarificationId: createBody.clarificationId, answers: [{ questionId: 'q-1', answer: '是' }] },
  });
  assert.equal(ansRes.statusCode, 200, '补答应返回 200：' + JSON.stringify(ansRes.json()).slice(0, 300));
  const ansBody = ansRes.json();
  assert.notEqual(
    ansBody.status,
    'needs_clarification',
    '答完 q-1 后模型再追问不得返回新一轮 needs_clarification；应直接收尾成文',
  );
  assert.ok(ansBody.report, '应返回报告');
  assert.equal(ansBody.caseSummary, 'RR3 终态摘要', '终态 caseSummary 应等于 report.summary');
  t.diagnostic(JSON.stringify({ calls, status: ansBody.status, caseSummary: ansBody.caseSummary }));
});

test('RR4: 超轮后要求模型按现有事实成文，而非直接判事实不足；终态 caseSummary 统一取 report.summary', async (t) => {
  let calls = 0;
  const h = harness(
    async () => {
      calls++;
      if (calls === 1) {
        return {
          action: 'clarify',
          matchedRuleIds: [],
          caseSummary: 'RR4 案情',
          questions: [{ id: 'q-1', text: '已付多少', reason: '确认金额' }],
        };
      }
      if (calls === 2) {
        // 用户已回答后，模型仍追问同一事实（超轮）
        return {
          action: 'clarify',
          matchedRuleIds: [],
          caseSummary: 'RR4 案情',
          questions: [{ id: 'q-2', text: '再确认已付多少', reason: '重复追问' }],
        };
      }
      // 第三次：后端强制成文，模型基于已确认事实给出报告
      return {
        action: 'finish',
        matchedRuleIds: [],
        status: 'completed',
        report: {
          summary: 'RR4 终态摘要',
          issues: [{ title: '已付款事实', analysis: '当事人已确认支付12345元', citationIds: [] }],
          options: [{ title: '方案', content: '核对转账记录', conditions: '', citationIds: [] }],
          talkingPoints: ['建议核对转账记录'],
          agreementDraft: null,
          importantUnknowns: [],
          notices: [],
          citations: [],
        },
      };
    },
  );

  const createBody = await create(h);
  assert.equal(createBody.status, 'needs_clarification', '首轮应返回 needs_clarification');
  const ansRes = await h.app.inject({
    method: 'POST',
    url: `/api/analysis/${createBody.taskId}/answers`,
    payload: { clarificationId: createBody.clarificationId, answers: [{ questionId: 'q-1', answer: '已付12345元' }] },
  });
  assert.equal(ansRes.statusCode, 200, '补答应返回 200：' + JSON.stringify(ansRes.json()).slice(0, 300));
  const ansBody = ansRes.json();
  assert.equal(ansBody.status, 'completed', '超轮后模型应基于已有事实成文，而不应直接判 limited/事实不足');
  assert.equal(ansBody.caseSummary, 'RR4 终态摘要', '终态 caseSummary 应等于 report.summary');
  assert.equal(ansBody.report.summary, 'RR4 终态摘要', 'report.summary 应与终态 caseSummary 一致');
  assert.ok(
    ansBody.report.issues.length >= 1 && ansBody.report.issues[0].analysis.includes('12345'),
    '报告应包含基于已确认事实的分析，而非空分析',
  );
  t.diagnostic(JSON.stringify({ calls, status: ansBody.status, caseSummary: ansBody.caseSummary }));
});

test('RR4-b: 超轮后模型仍坚持追问且无有效问题 → 技术失败 503，不静默判事实不足', async (t) => {
  let calls = 0;
  const h = harness(
    async () => {
      calls++;
      if (calls === 1) {
        return {
          action: 'clarify',
          matchedRuleIds: [],
          caseSummary: 'RR4b 案情',
          questions: [{ id: 'q-1', text: '问题', reason: 'r' }],
        };
      }
      // 之后一直 clarify（即便被强制也继续追问）
      return {
        action: 'clarify',
        matchedRuleIds: [],
        caseSummary: 'RR4b 案情',
        questions: [{ id: `q-${calls}`, text: '再问', reason: 'r' }],
      };
    },
  );

  const createBody = await create(h);
  const ansRes = await h.app.inject({
    method: 'POST',
    url: `/api/analysis/${createBody.taskId}/answers`,
    payload: { clarificationId: createBody.clarificationId, answers: [{ questionId: 'q-1', answer: '是' }] },
  });
  assert.equal(ansRes.statusCode, 503, '模型无法在剩余预算内成文应返回技术失败 503');
  t.diagnostic(JSON.stringify({ calls, statusCode: ansRes.statusCode }));
});

test('RR5: 命中 limit 规则时，后台通知携带该规则已取得、经校验的依据，不依赖模型引用', async (t) => {
  const h = harness(
    async () => ({
      action: 'finish',
      matchedRuleIds: ['R-LIMIT'],
      status: 'completed',
      report: {
        summary: 'RR5 摘要',
        issues: [],
        options: [],
        talkingPoints: [],
        agreementDraft: null,
        importantUnknowns: [],
        // 模型不主动给规则通知，也不引用 MAT-B
        notices: [],
        citations: [],
      },
    }),
    {
      release: {
        releaseId: RID,
        reviewed: false,
        developmentOnly: true,
        knowledge: [MAT_A, MAT_B],
        rules: [RULE_LIMIT],
        readiness: ['rr'],
      },
    },
  );

  const body = await create(h);
  assert.equal(body.status, 'limited', '命中 limit 规则后状态应为 limited');
  const notices: any[] = body.report.notices ?? [];
  const ruleNotice = notices.find((n) => typeof n.text === 'string' && n.text.includes('超出法定限额'));
  assert.ok(ruleNotice, '应注入 limit 规则的通知（模型未自带也要强制注入）');
  assert.deepEqual(ruleNotice.citationIds, ['MAT-B'], '规则通知应携带该规则已取得、经校验的依据 MAT-B');
  assert.ok(
    body.report.citations.some((c: any) => c.id === 'MAT-B'),
    '报告 citations 应包含规则依据 MAT-B，即使模型未引用',
  );
  t.diagnostic(
    JSON.stringify({ status: body.status, notices, citations: body.report.citations.map((c: any) => c.id) }),
  );
});

/** RR6：构造最小 DecideInput */
function decideInput(materials: Material[]): DecideInput {
  return {
    narrative: '当事人陈述：一笔借款纠纷，金额尚未确认。',
    answers: [],
    round: 0,
    maxQuestions: 2,
    maxRounds: 1,
    materials,
  };
}

test('RR6: 上下文总长计入标题/空提示/块间换行，返回前复核实际总长（无材料/单条/多条/恰好上限/超1字符）', (t) => {
  const limits = { maxMaterials: 8, maxSnippetChars: 600, maxContextChars: 100_000 };

  // 无材料：空提示必须计入
  const empty = buildDecisionPrompt(decideInput([]), [], limits);
  assert.ok(empty.system.includes('本次尚未取得任何材料'), '无材料应带空提示');

  // 单条
  const one = buildDecisionPrompt(decideInput([MAT_A as unknown as Material]), [], limits);
  assert.ok(one.system.includes('MAT-A'), '单条材料应出现');
  assert.ok(one.system.length + one.user.length <= limits.maxContextChars, '单条总长不得超过上限');

  // 多条：两条都在，且块间存在换行连接符
  const many = buildDecisionPrompt(decideInput([MAT_A, MAT_B] as unknown as Material[]), [], limits);
  assert.ok(many.system.includes('MAT-A') && many.system.includes('MAT-B'), '多条材料都应出现');
  assert.ok(/MAT-A[\s\S]*\n[\s\S]*MAT-B/.test(many.system), '多条材料块之间应以换行连接');

  // 测量无材料时的实际总长，作为「恰好上限 / 超 1 字符」基准
  const floorLen = empty.system.length + empty.user.length;
  const exact = buildDecisionPrompt(decideInput([]), [], { ...limits, maxContextChars: floorLen });
  assert.equal(exact.system.length + exact.user.length, floorLen, '恰好上限应成功且实际总长等于上限');

  assert.throws(
    () => buildDecisionPrompt(decideInput([]), [], { ...limits, maxContextChars: floorLen - 1 }),
    /超过.*上限|总上限/,
    '无材料超 1 字符必须显式报错，不得静默返回超限提示',
  );

  // 多条：恰好上限（含块间换行）应成功；略紧时不得超限（可裁剪材料，但绝不溢出）
  const manyTotal = many.system.length + many.user.length;
  const manyExact = buildDecisionPrompt(decideInput([MAT_A, MAT_B] as unknown as Material[]), [], { ...limits, maxContextChars: manyTotal });
  assert.equal(manyExact.system.length + manyExact.user.length, manyTotal, '多条材料恰好上限应成功（含块间换行）');
  const manyTight = buildDecisionPrompt(decideInput([MAT_A, MAT_B] as unknown as Material[]), [], { ...limits, maxContextChars: manyTotal - 10 });
  assert.ok(manyTight.system.length + manyTight.user.length <= manyTotal - 10, '多条材料略紧时不得超限');

  t.diagnostic(JSON.stringify({ floorLen, oneTotal: one.system.length + one.user.length, manyTotal }));
});

test('RR7: 首次补答处理中提交相同答案应返回 409 TASK_CONFLICT（不重复调模型、不误报 400），成功重放仍保留', { timeout: 15_000 }, async (t) => {
  let calls = 0;
  let enteredResolve!: () => void;
  const entered = new Promise<void>((res) => { enteredResolve = res; });
  let gateResolve!: () => void;
  const gate = new Promise<void>((res) => { gateResolve = res; });

  const h = harness(async () => {
    calls++;
    if (calls === 1) {
      return {
        action: 'clarify',
        matchedRuleIds: [],
        caseSummary: 'RR7 案情',
        questions: [{ id: 'q-1', text: '已付多少', reason: '确认金额' }],
      };
    }
    // 首次补答进入模型：通知测试「已进入」并挂起，模拟真实处理中的并发
    enteredResolve();
    await gate;
    return {
      action: 'finish',
      matchedRuleIds: [],
      status: 'completed',
      report: {
        summary: 'RR7 终态',
        issues: [{ title: '争点', analysis: '基于已确认事实', citationIds: [] }],
        options: [],
        talkingPoints: [],
        agreementDraft: null,
        importantUnknowns: [],
        notices: [],
        citations: [],
      },
    };
  });

  const createBody = await create(h);
  assert.equal(createBody.status, 'needs_clarification', '首轮应返回 needs_clarification');
  const payload = {
    clarificationId: createBody.clarificationId,
    answers: [{ questionId: 'q-1', answer: '已付12345元' }],
  };
  const url = `/api/analysis/${createBody.taskId}/answers`;

  // 首次补答：不要 await，让它进入模型并挂起（锁已占用、pending 已清空）
  const firstPromise = h.app.inject({ method: 'POST', url, payload });
  await entered;

  // 此时并发提交完全相同的非空答案
  const secondRes = await h.app.inject({ method: 'POST', url, payload });
  assert.equal(secondRes.statusCode, 409, '真正处理中的并发相同补答应返回 409，而非 400');
  assert.equal(secondRes.json().code, 'TASK_CONFLICT', '错误码应为 TASK_CONFLICT');
  assert.equal(calls, 2, '并发冲突不应再次调用模型');

  // 释放首次补答，确认其正常完成
  gateResolve();
  const firstRes = await firstPromise;
  assert.equal(firstRes.statusCode, 200, '首次补答应正常返回 200');
  assert.equal(calls, 2, '全程只应调用模型两次（首轮 clarify + 补答 finish）');

  // 首次成功后，相同内容再次提交是成功重放（200 缓存），不是 409
  const replayRes = await h.app.inject({ method: 'POST', url, payload });
  assert.equal(replayRes.statusCode, 200, '首次成功后相同重放应返回 200 缓存');
  assert.equal(calls, 2, '重放不应再调用模型');

  t.diagnostic(JSON.stringify({ secondStatus: secondRes.statusCode, calls }));
});

test('RR8: 处理预算按活跃处理时间累计（排除用户等待），耗尽后重试不可恢复', { timeout: 20_000 }, async (t) => {
  let calls = 0;
  const h = harness(
    async () => {
      calls++;
      // 每次模型调用模拟耗时 70 秒（活跃处理时间）
      h.advanceTime(70_000);
      if (calls === 1) {
        return {
          action: 'clarify',
          matchedRuleIds: [],
          caseSummary: 'RR8 案情',
          questions: [{ id: 'q-1', text: '问题', reason: 'r' }],
        };
      }
      return {
        action: 'finish',
        matchedRuleIds: [],
        status: 'completed',
        report: {
          summary: 'RR8 终态',
          issues: [],
          options: [],
          talkingPoints: [],
          agreementDraft: null,
          importantUnknowns: [],
          notices: [],
          citations: [],
        },
      };
    },
    { config: { taskDeadlineMs: 120_000 } },
  );

  // 创建处理约 70 秒 → 200（预算 120 秒，尚有余量 50 秒）
  const createBody = await create(h);
  assert.equal(createBody.status, 'needs_clarification', '创建应返回 needs_clarification');
  const createProcessed = h.store.get(createBody.taskId).processedMs;
  assert.ok(createProcessed >= 70_000, '创建后应累计约 70 秒活跃处理');
  assert.ok(createProcessed < 120_000, '创建后仍在预算内');

  // 用户等待 121 秒（不应计入处理预算）
  h.advanceTime(121_000);

  const url = `/api/analysis/${createBody.taskId}/answers`;
  const payload = { clarificationId: createBody.clarificationId, answers: [{ questionId: 'q-1', answer: '是' }] };

  // 补答需 70 秒，但剩余额度仅 50 秒 → 技术失败，且不可重试
  const ansRes = await h.app.inject({ method: 'POST', url, payload });
  assert.equal(ansRes.statusCode, 503, '补答超出剩余处理额度应技术失败 503');
  assert.equal(ansRes.json().retryable, false, '处理预算超限不可重试');

  const afterProcessed = h.store.get(createBody.taskId).processedMs;
  assert.ok(afterProcessed >= 120_000, '补答失败后累计活跃处理应已达或超过预算');

  // 重试：累计预算已耗尽，直接失败且不可恢复（不能靠重试恢复已用时间）
  const retryRes = await h.app.inject({ method: 'POST', url, payload });
  assert.equal(retryRes.statusCode, 503, '预算耗尽后重试应 503');
  assert.equal(retryRes.json().retryable, false, '预算耗尽后重试不可恢复');

  t.diagnostic(JSON.stringify({ createProcessed, afterProcessed, calls }));
});
