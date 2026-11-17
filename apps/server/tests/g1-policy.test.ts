import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { clarificationLimits, loadConfig, type Config } from '../src/config.js';
import type { ReleasedKnowledge } from '../src/content/release.js';
import type { DecideInput, ModelPort, ToolPort } from '../src/ports.js';
import type { ModelDecision, Response } from '../src/types/api.js';
import { getValidators } from '../src/validation.js';

const MODEL_OFF = { mode: 'development' as const, llmApiKey: '', llmModel: '', llmBaseUrl: '' };
const RID = 'g1-policy-synthetic';
const LAW: ReleasedKnowledge = {
  id: 'G1-POLICY-LAW', kind: 'law', title: '【虚构】补问策略测试材料',
  locator: '虚构测试位置', excerpt: '仅检验检索接线', sourceText: '【虚构】不是法律内容。',
  releaseId: RID,
  metadata: { effectStatus: 'current', effectiveFrom: '2026-01-01', jurisdiction: '虚构测试' },
};

function policyConfig(overrides: Partial<Config> = {}): Config {
  return loadConfig({ ...overrides, ...MODEL_OFF });
}

function withPolicyEnv(rounds: string | undefined, questions: string | undefined, check: () => void): void {
  const values = { HESHILAO_MAX_ROUNDS: rounds, HESHILAO_MAX_QUESTIONS: questions };
  const previous = new Map(Object.keys(values).map((key) => [key, process.env[key]]));
  try {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    check();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function finish(): ModelDecision {
  return {
    action: 'finish', matchedRuleIds: [], status: 'completed',
    report: {
      summary: '【虚构】仅检验补问策略。', issues: [], options: [], talkingPoints: [],
      agreementDraft: null, importantUnknowns: [], notices: [], citations: [],
    },
  };
}

function clarify(count: number, prefix = 'first'): ModelDecision {
  assert.ok(count >= 1);
  const question = (i: number) => ({
    id: `${prefix}-${i + 1}`, text: `【虚构】问题 ${i + 1}`, reason: '仅检验问题数量。',
  });
  return {
    action: 'clarify', matchedRuleIds: [], caseSummary: '【虚构】待补充的测试信息。',
    questions: [question(0), ...Array.from({ length: count - 1 }, (_, i) => question(i + 1))],
  };
}

function harness(
  t: TestContext, config: Config, decide: ModelPort['decide'], tools?: ToolPort,
) {
  const h = buildApp({
    config,
    release: {
      releaseId: RID, reviewed: false, developmentOnly: true,
      knowledge: [LAW], rules: [], readiness: ['【虚构】仅用于补问策略测试'],
    },
    model: {
      async decide(input) {
        const decision = await decide(input);
        const v = getValidators();
        assert.ok(v.modelDecision(decision), v.describe(v.modelDecision));
        return decision;
      },
    },
    tools: tools ?? { async run() { return []; } },
  });
  t.after(() => h.app.close());
  return h;
}

async function create(h: ReturnType<typeof harness>) {
  const res = await h.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '【虚构】用于测试补问数量与轮次。' },
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(getValidators().response(res.json()));
  return res.json();
}

test('G1/T3：默认策略固定最多一轮、两题', () => {
  withPolicyEnv(undefined, undefined, () => {
    assert.deepEqual(clarificationLimits(policyConfig()), {
      maxClarificationRounds: 1, maxQuestionsPerRound: 2,
    });
  });
});

test('G1/T3：历史环境配置和 overrides 均不能放宽产品上限', () => {
  for (const value of ['2', '9', '999']) {
    withPolicyEnv(value, value, () => {
      const config = policyConfig();
      assert.equal(config.maxClarificationRounds, 1, value);
      assert.equal(config.maxQuestionsPerRound, 2, value);
      const overridden = policyConfig({ maxClarificationRounds: 8, maxQuestionsPerRound: 8 });
      assert.equal(overridden.maxClarificationRounds, 1);
      assert.equal(overridden.maxQuestionsPerRound, 2);
    });
  }
});

test('G1/T3：环境配置与 overrides 可收紧为零轮、零题或一题', () => {
  withPolicyEnv('0', '0', () => {
    const config = policyConfig();
    assert.equal(config.maxClarificationRounds, 0);
    assert.equal(config.maxQuestionsPerRound, 0);
  });
  withPolicyEnv('1', '1', () => {
    assert.equal(policyConfig().maxQuestionsPerRound, 1);
    const config = policyConfig({ maxClarificationRounds: 0, maxQuestionsPerRound: 0 });
    assert.equal(config.maxClarificationRounds, 0);
    assert.equal(config.maxQuestionsPerRound, 0);
  });
});

test('G1/T3：无效数字使用安全缺省，有限小数向下取整', () => {
  for (const value of [NaN, Infinity, -Infinity, -1]) {
    const direct = { maxClarificationRounds: value, maxQuestionsPerRound: value };
    assert.deepEqual(clarificationLimits(direct), {
      maxClarificationRounds: 1, maxQuestionsPerRound: 2,
    });
    const config = policyConfig(direct);
    assert.equal(config.maxClarificationRounds, 1);
    assert.equal(config.maxQuestionsPerRound, 2);
  }
  for (const value of ['NaN', 'Infinity', '-1']) {
    withPolicyEnv(value, value, () => {
      const config = policyConfig();
      assert.equal(config.maxClarificationRounds, 1);
      assert.equal(config.maxQuestionsPerRound, 2);
    });
  }
  assert.deepEqual(clarificationLimits({ maxClarificationRounds: 0.9, maxQuestionsPerRound: 1.9 }), {
    maxClarificationRounds: 0, maxQuestionsPerRound: 1,
  });
});

for (const count of [0, 1, 2]) {
  test(`G1/T3：模型需要 ${count} 题时正常结束，答完或跳过后不能再补问`, async (t) => {
    let calls = 0;
    const h = harness(t, policyConfig(), async () => {
      calls += 1;
      if (count === 0) return finish();
      if (calls === 1) return clarify(count);
      if (calls === 2) return clarify(1, 'forbidden-second-round');
      return finish();
    });
    const first = await create(h);
    if (count === 0) {
      assert.equal(first.status, 'completed');
      assert.equal(calls, 1);
      return;
    }
    assert.equal(first.status, 'needs_clarification');
    assert.equal(first.questions.length, count);
    const res = await h.app.inject({
      method: 'POST', url: `/api/analysis/${first.taskId}/answers`,
      payload: {
        clarificationId: first.clarificationId,
        answers: count === 1 ? [] : first.questions.map((q: { id: string }) => ({ questionId: q.id, answer: '不知道' })),
      },
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.ok(getValidators().response(res.json()));
    assert.equal(res.json().status, 'completed');
    assert.equal(h.store.get(first.taskId).round, 1);
  });
}

test('G1/T3：直接构造或修改 Config 不能绕过运行时的一轮两题上限', async (t) => {
  const inputs: DecideInput[] = [];
  let calls = 0;
  const config = { ...policyConfig(), maxClarificationRounds: 9, maxQuestionsPerRound: 9 };
  const h = harness(t, config, async (input) => {
    inputs.push(input);
    calls += 1;
    return calls < 3 ? clarify(5, `round-${calls}`) : finish();
  });
  const first = await create(h);
  assert.equal(first.questions.length, 2);
  const res = await h.app.inject({
    method: 'POST', url: `/api/analysis/${first.taskId}/answers`,
    payload: { clarificationId: first.clarificationId, answers: [] },
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().status, 'completed');
  assert.ok(inputs.every((input) => input.maxRounds === 1 && input.maxQuestions === 2));
});

test('G1/T3：直接传入无效 Config 时，Agent 仍使用有限的安全补问上限', async (t) => {
  for (const value of [NaN, Infinity, -Infinity, -1]) {
    const config = { ...policyConfig(), maxClarificationRounds: value, maxQuestionsPerRound: value };
    const h = harness(t, config, async (input) => {
      assert.equal(input.maxRounds, 1);
      assert.equal(input.maxQuestions, 2);
      return finish();
    });
    assert.equal((await create(h)).status, 'completed');
  }
});

test('G1/T3：更严格的一题配置在实际响应中保留', async (t) => {
  const h = harness(t, policyConfig({ maxQuestionsPerRound: 1 }), async (input) => {
    assert.equal(input.maxQuestions, 1);
    return clarify(2);
  });
  const first = await create(h);
  assert.equal(first.status, 'needs_clarification');
  assert.equal(first.questions.length, 1);
});

for (const limits of [
  { maxClarificationRounds: 0, maxQuestionsPerRound: 2 },
  { maxClarificationRounds: 1, maxQuestionsPerRound: 0 },
]) {
  test(`G1/T3：${limits.maxClarificationRounds} 轮/${limits.maxQuestionsPerRound} 题禁止补问时直接成文`, async (t) => {
    let calls = 0;
    const inputs: DecideInput[] = [];
    const h = harness(t, policyConfig(limits), async (input) => {
      inputs.push(input);
      return ++calls === 1 ? clarify(1) : finish();
    });
    const body = await create(h);
    assert.equal(body.status, 'completed');
    assert.equal(h.store.get(body.taskId).round, 0);
    assert.equal(h.store.get(body.taskId).pending, undefined);
    assert.ok(inputs.every((input) =>
      input.maxRounds === limits.maxClarificationRounds && input.maxQuestions === limits.maxQuestionsPerRound));
  });
}

test('G1/T3：补问禁用后仍能基于已取得材料再检索', async (t) => {
  const seenMaterialCounts: number[] = [];
  let calls = 0;
  let searches = 0;
  const h = harness(t, policyConfig({ maxClarificationRounds: 0, maxQuestionsPerRound: 0 }), async (input) => {
    seenMaterialCounts.push(input.materials.length);
    if (++calls < 3) return {
      action: 'tools', matchedRuleIds: [],
      requests: [{ name: 'search_knowledge', arguments: { query: `虚构检索 ${calls}`, kinds: ['law'] } }],
    };
    return finish();
  }, { async run() { searches += 1; return [LAW]; } });
  const body = await create(h);
  assert.equal(body.status, 'completed');
  assert.equal(searches, 2);
  assert.deepEqual(seenMaterialCounts, [0, 1, 1]);
  assert.equal(h.store.get(body.taskId).budget.toolCalls, 2);
});

test('G1/T3：默认开发假模型在零题配置下直接返回报告', async (t) => {
  const h = buildApp({ config: loadConfig({ ...MODEL_OFF, maxQuestionsPerRound: 0 }) });
  t.after(() => h.app.close());
  const res = await h.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '【虚构】测试默认开发模式的零题流程。' },
  });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json<Response>();
  assert.ok(getValidators().response(body));
  assert.ok(body.status !== 'needs_clarification');
  assert.ok(body.report);
  assert.equal(h.store.get(body.taskId).pending, undefined);
});
