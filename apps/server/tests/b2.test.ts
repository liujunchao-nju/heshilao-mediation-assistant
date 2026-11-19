/**
 * B2 行为验收：两个接口的状态机、错误码、幂等与过期。
 * 用 fastify.inject 走完整路由，不启真实端口；响应逐条按 api.schema.json 校验。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TaskStore } from '../src/store.js';
import { getValidators } from '../src/validation.js';
import { DEV_RELEASE } from '../src/content/devRelease.js';

const v = getValidators();

interface Harness {
  app: ReturnType<typeof buildApp>['app'];
  store: TaskStore;
  advance: (ms: number) => void;
}

function makeApp(opts: { mode?: 'development' | 'production'; release?: typeof DEV_RELEASE | null } = {}): Harness {
  let now = 1_700_000_000_000;
  const clock = () => now;
  const config = loadConfig({
    mode: opts.mode ?? 'development',
    llmApiKey: '',
    llmModel: '',
    taskTtlMs: 60_000,
    maxBodyBytes: 2048,
  });
  const store = new TaskStore({ ttlMs: config.taskTtlMs, now: clock });
  const release = 'release' in opts ? opts.release ?? null : DEV_RELEASE;
  const { app } = buildApp({ config, store, release });
  return { app, store, advance: (ms: number) => { now += ms; } };
}

function assertValidResponse(payload: unknown, label: string): void {
  const ok = v.response(payload);
  assert.ok(ok, `${label} 不符合 api.schema.json：${v.describe(v.response)}`);
}

function assertValidError(payload: unknown, label: string): void {
  const ok = v.errorSchema(payload);
  assert.ok(ok, `${label} 不符合 Error Schema：${v.describe(v.errorSchema)}`);
}

async function createTask(h: Harness, narrative: string) {
  const res = await h.app.inject({ method: 'POST', url: '/api/analysis', payload: { narrative } });
  return res;
}

const NARRATIVE = '楼上卫生间漏水，我家客厅天花板渗水发霉，找过楼上两次都说不是他家的问题。';

test('创建任务：返回 needs_clarification，响应符合契约', async () => {
  const h = makeApp();
  const res = await createTask(h, NARRATIVE);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assertValidResponse(body, 'needs_clarification');
  assert.equal(body.status, 'needs_clarification');
  assert.equal(body.mode, 'development');
  assert.equal(body.schemaVersion, '1.0');
  assert.ok(Array.isArray(body.questions) && body.questions.length >= 1);
  assert.ok(body.questions[0].reason, '每个问题都要带理由');
  assert.ok(body.clarificationId);
  assert.equal(body.report, undefined);
});

test('补答后成文：completed 报告、引用来自本任务材料', async () => {
  const h = makeApp();
  const created = (await createTask(h, NARRATIVE)).json();

  const res = await h.app.inject({
    method: 'POST',
    url: `/api/analysis/${created.taskId}/answers`,
    payload: {
      clarificationId: created.clarificationId,
      answers: created.questions.map((q: { id: string }) => ({ questionId: q.id, answer: '三千元左右' })),
    },
  });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assertValidResponse(body, 'completed');
  assert.equal(body.status, 'completed');
  assert.equal(body.taskId, created.taskId);
  assert.ok(body.report.citations.length > 0, '引用应由后端从工具材料补齐');
  for (const c of body.report.citations) {
    assert.ok(c.sourceText && c.sourceText.length > 0, '每条依据都要带可展开原文');
    assert.ok(c.locator, '每条依据都要有定位串');
  }
  const citedIds = new Set(body.report.citations.map((c: { id: string }) => c.id));
  for (const issue of body.report.issues) {
    for (const id of issue.citationIds) assert.ok(citedIds.has(id), '争点引用的 ID 必须在 citations 里');
  }
});

test('answers=[] 表示全部跳过，仍能成文且不编造事实', async () => {
  const h = makeApp();
  const created = (await createTask(h, NARRATIVE)).json();
  const res = await h.app.inject({
    method: 'POST',
    url: `/api/analysis/${created.taskId}/answers`,
    payload: { clarificationId: created.clarificationId, answers: [] },
  });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assertValidResponse(body, 'answers=[] 后的响应');
  assert.ok(body.report.importantUnknowns.length > 0, '跳过应体现为待核实项');
});

test('null 与空白回答都按未知处理，不报错', async () => {
  const h = makeApp();
  const created = (await createTask(h, NARRATIVE)).json();
  const res = await h.app.inject({
    method: 'POST',
    url: `/api/analysis/${created.taskId}/answers`,
    payload: {
      clarificationId: created.clarificationId,
      answers: [
        { questionId: created.questions[0].id, answer: null },
        ...(created.questions[1] ? [{ questionId: created.questions[1].id, answer: '   ' }] : []),
      ],
    },
  });
  assert.equal(res.statusCode, 200);
  assertValidResponse(res.json(), 'null/空白回答后的响应');
});

test('未知或重复的 questionId 返回 400', async () => {
  const h = makeApp();
  const created = (await createTask(h, NARRATIVE)).json();
  const url = `/api/analysis/${created.taskId}/answers`;

  const unknown = await h.app.inject({
    method: 'POST',
    url,
    payload: { clarificationId: created.clarificationId, answers: [{ questionId: 'not-exist', answer: 'x' }] },
  });
  assert.equal(unknown.statusCode, 400);
  assertValidError(unknown.json(), '400 错误体');

  const dup = await h.app.inject({
    method: 'POST',
    url,
    payload: {
      clarificationId: created.clarificationId,
      answers: [
        { questionId: created.questions[0].id, answer: 'a' },
        { questionId: created.questions[0].id, answer: 'b' },
      ],
    },
  });
  assert.equal(dup.statusCode, 400);
});

test('旧轮 clarificationId 返回 409', async () => {
  const h = makeApp();
  const created = (await createTask(h, NARRATIVE)).json();
  const res = await h.app.inject({
    method: 'POST',
    url: `/api/analysis/${created.taskId}/answers`,
    payload: { clarificationId: 'stale-clarification', answers: [] },
  });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().code, 'TASK_CONFLICT');
});

test('同一轮同内容重放返回缓存响应，不重复消耗预算', async () => {
  const h = makeApp();
  const created = (await createTask(h, NARRATIVE)).json();
  const payload = {
    clarificationId: created.clarificationId,
    answers: created.questions.map((q: { id: string }) => ({ questionId: q.id, answer: '三千元' })),
  };
  const url = `/api/analysis/${created.taskId}/answers`;

  const first = await h.app.inject({ method: 'POST', url, payload });
  assert.equal(first.statusCode, 200);
  const budgetAfterFirst = h.store.get(created.taskId).budget.modelCalls;

  const replay = await h.app.inject({ method: 'POST', url, payload });
  assert.equal(replay.statusCode, 200);
  assert.deepEqual(replay.json(), first.json(), '重放必须返回同一份响应');
  assert.equal(h.store.get(created.taskId).budget.modelCalls, budgetAfterFirst, '重放不得再调用模型');
});

test('同一轮不同内容返回 409', async () => {
  const h = makeApp();
  const created = (await createTask(h, NARRATIVE)).json();
  const url = `/api/analysis/${created.taskId}/answers`;
  const mk = (amount: string) => ({
    clarificationId: created.clarificationId,
    answers: created.questions.map((q: { id: string }) => ({ questionId: q.id, answer: amount })),
  });

  assert.equal((await h.app.inject({ method: 'POST', url, payload: mk('三千元') })).statusCode, 200);
  const conflict = await h.app.inject({ method: 'POST', url, payload: mk('五千元') });
  assert.equal(conflict.statusCode, 409);
});

test('并发提交返回 409', async () => {
  const h = makeApp();
  const created = (await createTask(h, NARRATIVE)).json();
  const task = h.store.get(created.taskId);
  const unlock = h.store.lock(task);

  try {
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/analysis/${created.taskId}/answers`,
      payload: { clarificationId: created.clarificationId, answers: [] },
    });
    assert.equal(res.statusCode, 409);
  } finally {
    unlock();
  }

  const after = await h.app.inject({
    method: 'POST',
    url: `/api/analysis/${created.taskId}/answers`,
    payload: { clarificationId: created.clarificationId, answers: [] },
  });
  assert.equal(after.statusCode, 200, '锁释放后应能正常处理');
});

test('任务过期返回 410，且不存在的 taskId 也是 410', async () => {
  const h = makeApp();
  const created = (await createTask(h, NARRATIVE)).json();

  const missing = await h.app.inject({
    method: 'POST',
    url: '/api/analysis/not-a-task/answers',
    payload: { clarificationId: created.clarificationId, answers: [] },
  });
  assert.equal(missing.statusCode, 410);
  assert.equal(missing.json().code, 'TASK_EXPIRED');

  h.advance(61_000);
  const expired = await h.app.inject({
    method: 'POST',
    url: `/api/analysis/${created.taskId}/answers`,
    payload: { clarificationId: created.clarificationId, answers: [] },
  });
  assert.equal(expired.statusCode, 410);
});

test('终态后：相同重放给缓存，新内容给 409', async () => {
  const h = makeApp();
  const created = (await createTask(h, NARRATIVE)).json();
  const url = `/api/analysis/${created.taskId}/answers`;
  const payload = { clarificationId: created.clarificationId, answers: [] };

  const first = await h.app.inject({ method: 'POST', url, payload });
  assert.equal(first.statusCode, 200);
  assert.equal(first.json().status, 'completed');

  // 契约：仅「已成功请求的相同重放」可以返回缓存，避免前端重试变成重复消耗
  const replay = await h.app.inject({ method: 'POST', url, payload });
  assert.equal(replay.statusCode, 200);
  assert.deepEqual(replay.json(), first.json());

  // 同一轮换内容：不允许事后改已处理的回答
  const changed = await h.app.inject({
    method: 'POST',
    url,
    payload: {
      clarificationId: created.clarificationId,
      answers: [{ questionId: created.questions[0].id, answer: '三千元' }],
    },
  });
  assert.equal(changed.statusCode, 409);

  // 终态后又冒出一个新轮次：同样 409
  const newRound = await h.app.inject({
    method: 'POST',
    url,
    payload: { clarificationId: 'another-round', answers: [] },
  });
  assert.equal(newRound.statusCode, 409);
});

test('超大请求体返回 413，非法 JSON 返回 400', async () => {
  const h = makeApp();

  const big = await h.app.inject({
    method: 'POST',
    url: '/api/analysis',
    payload: { narrative: 'a'.repeat(3000) },
  });
  assert.equal(big.statusCode, 413);
  assert.equal(big.json().code, 'REQUEST_TOO_LARGE');

  const bad = await h.app.inject({
    method: 'POST',
    url: '/api/analysis',
    headers: { 'content-type': 'application/json' },
    payload: '{"narrative": ',
  });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().code, 'INVALID_REQUEST');
});

test('空白陈述返回 400；超出契约字段也返回 400', async () => {
  const h = makeApp();

  const blank = await createTask(h, '    ');
  assert.equal(blank.statusCode, 400);

  const extra = await h.app.inject({
    method: 'POST',
    url: '/api/analysis',
    payload: { narrative: '楼上漏水', round: 3 },
  });
  assert.equal(extra.statusCode, 400, 'additionalProperties=false，客户端不能上送轮次');
});

test('生产模式没有发布包时返回 503', async () => {
  const h = makeApp({ mode: 'production', release: null });
  const res = await createTask(h, NARRATIVE);
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().code, 'SERVICE_UNAVAILABLE');
});

test('与纠纷无关的陈述给出 limited，而不是硬编方案', async () => {
  const h = makeApp();
  const res = await createTask(h, '今天天气不错，适合出去走走。');
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assertValidResponse(body, 'limited');
  assert.equal(body.status, 'limited');
  assert.equal(body.limitedReason, 'out_of_scope');
  assert.equal(body.report.agreementDraft, null, '超范围不得给协议草案');
  assert.equal(body.report.options.length, 0);
});
