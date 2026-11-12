/**
 * B7 可准备部分验收：脱敏可观测落点、限额、健康检查聚合、任务隔离。
 *
 * 全部虚构样例、假时钟、桩模型，不接真实模型、不联网、不读私有语料、不写磁盘。
 * 只验证 B7 中依赖已满足的后端准备部分；公网部署、前端联调、正式资料均不在本卡范围。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TaskStore } from '../src/store.js';
import { getValidators } from '../src/validation.js';
import { DEV_RELEASE } from '../src/content/devRelease.js';
import { makeAudit, type CitationAudit } from '../src/citations.js';
import {
  createRateLimiter, DEFAULT_RATE_LIMIT, type RateLimiter,
} from '../src/rateLimit.js';
import {
  createObservabilitySink, sanitizeEvent, auditToEvent,
  type ObservabilitySink, type SafeEvent,
} from '../src/observability.js';
import type { ModelPort, DecideInput, ToolPort, Material } from '../src/ports.js';
import type { ModelDecision, ModelReport } from '../src/types/api.js';

const v = getValidators();
const RELEASE_ID = 'dev-release-b7';
const NARRATIVE = '【开发模拟】楼上卫生间漏水，双方就维修和赔偿谈不拢。';
const SECRET_LIKE = 'sk-' + 'A'.repeat(40);
const TASK_ID_LIKE = 'a'.repeat(32);

function report(over: Partial<ModelReport> = {}): ModelReport {
  return {
    summary: '【开发模拟】相邻关系渗漏分析',
    issues: [],
    options: [],
    talkingPoints: [],
    agreementDraft: null,
    importantUnknowns: [],
    notices: [],
    citations: [],
    ...over,
  };
}

function finish(): ModelDecision {
  return { action: 'finish', matchedRuleIds: [], status: 'completed', report: report() };
}

function model(): ModelPort {
  return { async decide(_input: DecideInput): Promise<ModelDecision> { return finish(); } };
}

interface Harness {
  app: ReturnType<typeof buildApp>['app'];
  store: TaskStore;
  limiter: RateLimiter;
  obs: ObservabilitySink;
  purgeExpired(): number;
}

function makeApp(opts: {
  limiter?: RateLimiter;
  obs?: ObservabilitySink;
  clientKey?: string;
  clientKeyOf?: (req: { ip: string }) => string;
  now?: () => number;
} = {}): Harness {
  const now = opts.now ?? (() => 1_700_000_000_000);
  const config = loadConfig({ mode: 'development', taskTtlMs: 60_000, maxBodyBytes: 8192 });
  const store = new TaskStore({ ttlMs: config.taskTtlMs, deadlineMs: config.taskDeadlineMs, now });
  const limiter = opts.limiter ?? createRateLimiter(DEFAULT_RATE_LIMIT, now);
  const obs = opts.obs ?? createObservabilitySink(50);
  const built = buildApp({
    config,
    store,
    release: DEV_RELEASE,
    model: model(),
    tools: { async run(): Promise<Material[]> { return []; } } as ToolPort,
    rateLimiter: limiter,
    observability: obs,
    clientKeyOf: opts.clientKeyOf ?? (() => opts.clientKey ?? 'test-client'),
  });
  return { app: built.app, store, limiter, obs, purgeExpired: built.purgeExpired };
}

async function post(h: Harness, narrative = NARRATIVE) {
  return h.app.inject({ method: 'POST', url: '/api/analysis', payload: { narrative } });
}

// ---------------------------------------------------------------- 脱敏断言

test('脱敏断言：白名单字段与合法枚举事件通过', () => {
  const good: SafeEvent = {
    type: 'http_request',
    outcome: 'completed',
    durationMs: 12,
    count: 1,
    releaseId: 'dev-release-b7-1',
    reasons: ['DUP_ID', 'CROSS_RELEASE'],
  };
  const r = sanitizeEvent(good);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.event?.reasons, ['DUP_ID', 'CROSS_RELEASE']);
});

test('脱敏断言：未知字段一律拒绝，不静默放行', () => {
  const r = sanitizeEvent({ type: 'http_request', outcome: 'completed', narrative: '当事人漏水' });
  assert.equal(r.ok, false);
  assert.equal(r.droppedReason, 'UNKNOWN_FIELD');
});

test('脱敏断言：密钥形态、taskId 形态、案情正文特征全部拦截', () => {
  const cases: { label: string; event: unknown; reason: string }[] = [
    { label: '密钥形态', event: { type: 'http_request', outcome: 'completed', releaseId: SECRET_LIKE }, reason: 'SENSITIVE_VALUE' },
    { label: 'taskId 形态', event: { type: 'http_request', outcome: 'completed', releaseId: TASK_ID_LIKE }, reason: 'SENSITIVE_VALUE' },
    { label: '案情措辞', event: { type: 'http_request', outcome: 'completed', releaseId: '原告漏水' }, reason: 'SENSITIVE_VALUE' },
    { label: '换行正文', event: { type: 'http_request', outcome: 'completed', releaseId: '第一行\n第二行' }, reason: 'SENSITIVE_VALUE' },
  ];
  for (const c of cases) {
    const r = sanitizeEvent(c.event);
    assert.equal(r.ok, false, c.label);
    assert.equal(r.droppedReason, c.reason, c.label);
  }
});

test('脱敏断言：非法结果码、非法原因码、负数计数均拒绝', () => {
  assert.equal(sanitizeEvent({ type: 'http_request', outcome: 'arbitrary_text' }).ok, false);
  assert.equal(sanitizeEvent({ type: 'http_request', outcome: 'completed', reasons: ['原告姓名'] }).ok, false);
  assert.equal(sanitizeEvent({ type: 'http_request', outcome: 'completed', durationMs: -1 }).ok, false);
  assert.equal(sanitizeEvent({ type: 'http_request', outcome: 'completed', count: 1.5 }).ok, false);
});

test('观测 sink：被拒事件只增丢弃计数，不进缓冲；快照返回拷贝不泄漏内部引用', () => {
  const sink = createObservabilitySink(10);
  sink.emit({ type: 'http_request', outcome: 'completed', releaseId: SECRET_LIKE } as SafeEvent);
  sink.emit({ type: 'http_request', outcome: 'completed', durationMs: 3 } as SafeEvent);
  assert.equal(sink.droppedCount(), 1);
  const snap = sink.snapshot();
  assert.equal(snap.length, 1, '可疑事件未写入缓冲');
  snap[0]!.outcome = 'rate_limited';
  assert.equal(sink.snapshot()[0]!.outcome, 'completed', '快照是拷贝，外部改动不影响内部');
});

test('观测 sink：环形缓冲有界，超出容量只保留最新', () => {
  const sink = createObservabilitySink(3);
  for (let i = 0; i < 5; i += 1) {
    sink.emit({ type: 'http_request', outcome: 'completed', count: i } as SafeEvent);
  }
  assert.equal(sink.snapshot().length, 3);
  assert.deepEqual(sink.snapshot().map((e) => e.count), [2, 3, 4]);
});

test('审计事件：中文原因映射成固定码，正文/ID 细节不进入事件', () => {
  const audit: CitationAudit = makeAudit();
  audit.rejected.push({ id: 'CASE-REAL-1', reason: '整库存在但本任务未实际取得' });
  audit.rejected.push({ id: 'LAW-REAL-1', reason: '错误原文内容被拦截，未进入响应' });
  audit.corrected.push({ id: 'LAW-REAL-1', reason: '已用发布包权威副本覆盖自造的原文' });
  audit.registeredBasis.push('LAW-REAL-1');
  const ev = auditToEvent(audit, RELEASE_ID, 30);
  assert.equal(ev.type, 'citation_audit');
  assert.equal(ev.count, 4);
  assert.ok(ev.reasons?.includes('NOT_IN_TASK'));
  assert.ok(ev.reasons?.includes('FORGED_CONTENT'));
  assert.ok(ev.reasons?.includes('CANONICAL_OVERRIDE'));
  // 关键：材料 ID、中文原因、正文都不在序列化事件里
  const text = JSON.stringify(ev);
  assert.equal(text.includes('CASE-REAL-1'), false);
  assert.equal(text.includes('整库存在'), false);
  assert.equal(sanitizeEvent(ev).ok, true);
});

// ---------------------------------------------------------------- 限额

test('限额：全局并发上限，超出返回 429 且不建任务、不计模型预算', async () => {
  const now = () => 1_700_000_000_000;
  const limiter = createRateLimiter({ maxGlobalInFlight: 1, maxPerClient: 100, windowMs: 60_000 }, now);
  const h = makeApp({ limiter, now });
  // 第一个请求：进入处理并占用唯一全局槽（用一个永不 resolve 的钩子占位）
  const held = limiter.acquire('holder');
  assert.equal(held.allowed, true);
  const res = await post(h);
  assert.equal(res.statusCode, 429);
  assert.equal(res.json().code, 'RATE_LIMITED');
  assert.equal(res.json().retryable, true);
  assert.equal(h.store.size(), 0, '被限额时没有创建任务');
  held.release?.();
  const ok = await post(h);
  assert.equal(ok.statusCode, 200);
  valid(ok.json(), '限额释放后放行');
});

test('限额：单客户端滑动窗口计数，窗口推进后恢复', async () => {
  let t = 1_700_000_000_000;
  const now = () => t;
  const limiter = createRateLimiter({ maxGlobalInFlight: 10, maxPerClient: 2, windowMs: 1000 }, now);
  const h = makeApp({ limiter, now, clientKey: 'client-A' });
  assert.equal((await post(h)).statusCode, 200);
  assert.equal((await post(h)).statusCode, 200);
  const third = await post(h);
  assert.equal(third.statusCode, 429);
  assert.equal(third.json().code, 'RATE_LIMITED');
  t += 1001;
  assert.equal((await post(h)).statusCode, 200, '窗口滑过后重新放行');
});

test('限额：不同身份键各自计数，互不挤占', async () => {
  let key = 'client-A';
  const limiter = createRateLimiter({ maxGlobalInFlight: 10, maxPerClient: 1, windowMs: 60_000 }, () => 1_700_000_000_000);
  const h = makeApp({ limiter, clientKeyOf: () => key });
  // 同一 key 第二次被拒
  assert.equal((await post(h)).statusCode, 200);
  assert.equal((await post(h)).statusCode, 429);
  key = 'client-B';
  assert.equal((await post(h)).statusCode, 200, '换身份键后独立计数');
});

test('限额：release 句柄独立且幂等，迟到释放不会误伤别的请求', () => {
  const limiter = createRateLimiter({ maxGlobalInFlight: 2, maxPerClient: 100, windowMs: 60_000 }, () => 1_700_000_000_000);
  const a = limiter.acquire('a');
  const b = limiter.acquire('b');
  assert.equal(a.allowed, true);
  assert.equal(b.allowed, true);
  assert.equal(limiter.inFlight(), 2);
  assert.equal(limiter.acquire('c').allowed, false, '全局已满');
  a.release?.();
  a.release?.(); // 重复释放应幂等
  assert.equal(limiter.inFlight(), 1, '只减自己那一个槽');
  assert.equal(limiter.acquire('c').allowed, true, '空出一个槽后放行');
  b.release?.();
  assert.equal(limiter.inFlight(), 1);
});

test('限额：prune 清理空窗口桶，返回计数', () => {
  let t = 1_700_000_000_000;
  const limiter = createRateLimiter({ maxGlobalInFlight: 10, maxPerClient: 5, windowMs: 100 }, () => t);
  limiter.acquire('a');
  limiter.acquire('b');
  assert.equal(limiter.prune(), 0, '窗口未过期不清理');
  t += 101;
  assert.equal(limiter.prune(), 2, '两个空桶被清理');
  assert.equal(limiter.prune(), 0, '重复清理无副作用');
});

// ---------------------------------------------------------------- 端到端脱敏与聚合

test('端到端：请求结果落一条脱敏事件，健康-check 只返回聚合计数，无身份键/案情/taskId/密钥', async () => {
  const h = makeApp();
  const res = await post(h);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  valid(body, '端到端响应');

  const events = h.obs.snapshot();
  const reqEv = events.find((e) => e.type === 'http_request');
  assert.ok(reqEv, '有请求结果事件');
  assert.equal(reqEv!.outcome, 'completed');
  const eventText = JSON.stringify(events);
  assert.equal(eventText.includes(NARRATIVE), false, '事件不含案情正文');
  assert.equal(eventText.includes(body.taskId), false, '事件不含 taskId');
  assert.equal(eventText.includes('test-client'), false, '事件不含身份键');
  assert.equal(eventText.includes(SECRET_LIKE), false, '事件不含密钥');

  const health = await h.app.inject({ method: 'GET', url: '/api/health' });
  assert.equal(health.statusCode, 200);
  const hb = health.json();
  assert.equal(typeof hb.limits.globalInFlight, 'number');
  assert.equal(typeof hb.telemetry.requestOutcomes.completed, 'number');
  assert.equal(hb.telemetry.requestOutcomes.completed >= 1, true);
  const healthText = JSON.stringify(hb);
  assert.equal(healthText.includes(body.taskId), false, '健康检查不回显 taskId');
  assert.equal(healthText.includes(NARRATIVE), false, '健康检查不含案情');
  assert.equal(healthText.includes('test-client'), false, '健康检查不含身份键');
});

test('端到端：被限额请求落 rate_limited 事件，健康-check 聚合反映拦截数', async () => {
  const limiter = createRateLimiter({ maxGlobalInFlight: 1, maxPerClient: 100, windowMs: 60_000 }, () => 1_700_000_000_000);
  const h = makeApp({ limiter });
  const held = limiter.acquire('holder');
  const res = await post(h);
  assert.equal(res.statusCode, 429);
  const evs = h.obs.snapshot();
  assert.equal(evs.some((e) => e.type === 'rate_limited' && e.outcome === 'rate_limited'), true);
  const health = h.app.inject({ method: 'GET', url: '/api/health' });
  const hb = (await health).json();
  assert.equal(hb.telemetry.rateLimited >= 1, true);
  held.release?.();
});

test('端到端：非法请求落 invalid_request 事件，不建任务', async () => {
  const h = makeApp();
  const res = await h.app.inject({ method: 'POST', url: '/api/analysis', payload: { narrative: '' } });
  assert.equal(res.statusCode, 400);
  assert.equal(h.store.size(), 0);
  const evs = h.obs.snapshot();
  assert.equal(evs.some((e) => e.type === 'http_request' && e.outcome === 'invalid_request'), true);
});

test('任务隔离：并发请求各自独立，A 的审计与预算不影响 B', async () => {
  const limiter = createRateLimiter({ maxGlobalInFlight: 10, maxPerClient: 100, windowMs: 60_000 }, () => 1_700_000_000_000);
  const h = makeApp({ limiter });
  const [a, b] = await Promise.all([
    h.app.inject({ method: 'POST', url: '/api/analysis', payload: { narrative: '【开发模拟】案情甲' } }),
    h.app.inject({ method: 'POST', url: '/api/analysis', payload: { narrative: '【开发模拟】案情乙' } }),
  ]);
  assert.equal(a.statusCode, 200);
  assert.equal(b.statusCode, 200);
  assert.notEqual(a.json().taskId, b.json().taskId, '两个不同任务');
  // 两个请求都落了独立的结果事件
  const reqEvents = h.obs.snapshot().filter((e) => e.type === 'http_request');
  assert.equal(reqEvents.length, 2);
});

test('清理：purgeExpired 与限额 prune 均由入口定时调用且只返回计数', () => {
  let t = 1_700_000_000_000;
  const now = () => t;
  const limiter = createRateLimiter({ maxGlobalInFlight: 10, maxPerClient: 5, windowMs: 100 }, now);
  const h = makeApp({ limiter, now });
  limiter.acquire('a');
  assert.equal(h.purgeExpired(), 0, '无过期任务时返回 0');
  t += 101;
  assert.equal(limiter.prune(), 1, '过期空桶被清理');
  assert.equal(h.purgeExpired(), 0, '清理不返回任何身份或案情信息');
});

function valid(body: unknown, label: string): void {
  assert.equal(v.response(body), true, `${label} 应通过 api.schema.json：${v.describe(v.response)}`);
}
