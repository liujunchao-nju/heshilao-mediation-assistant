import assert from 'node:assert/strict';
import test from 'node:test';
import fixtures from '../../fixtures/responses.json' with { type: 'json' };
import { ApiClientError, createHttpAdapter, validateResponsePayload } from './api.js';

function jsonResponse(body: unknown, status = 200): globalThis.Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function scenarioPayload(id: string) {
  const item = fixtures.scenarios.find((s) => s.id === id);
  assert.ok(item, `Missing fixture ${id}`);
  return structuredClone(item.payload);
}

test('create sends POST /api/analysis and returns validated Response', async () => {
  const calls: { url: string; method?: string; body?: string }[] = [];
  const adapter = createHttpAdapter({
    fetchFn: async (input, init) => {
      calls.push({ url: String(input), method: init?.method, body: String(init?.body ?? '') });
      return jsonResponse(scenarioPayload('clarification-two'), 200);
    },
  });

  const res = await adapter.create({ narrative: '虚构案情：楼上漏水沟通测试。' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, '/api/analysis');
  assert.equal(calls[0]!.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0]!.body!), { narrative: '虚构案情：楼上漏水沟通测试。' });
  assert.equal(res.status, 'needs_clarification');
});

test('create rejects blank narrative locally without network call', async () => {
  let fetched = false;
  const adapter = createHttpAdapter({
    fetchFn: async () => {
      fetched = true;
      return jsonResponse({}, 200);
    },
  });

  await assert.rejects(
    () => adapter.create({ narrative: '   \n\t  ' }),
    (err: unknown) => err instanceof ApiClientError && err.code === 'INVALID_REQUEST' && err.httpStatus === 400 && !err.retryable,
  );
  assert.equal(fetched, false);
});

test('answer sends exact clarificationId and answers to /api/analysis/{taskId}/answers', async () => {
  const calls: { url: string; body: unknown }[] = [];
  const adapter = createHttpAdapter({
    fetchFn: async (input, init) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) });
      return jsonResponse(scenarioPayload('completed-full'), 200);
    },
  });

  const res = await adapter.answer('task/with spaces', {
    clarificationId: 'clarify-123',
    answers: [{ questionId: 'q1', answer: null }],
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, '/api/analysis/task%2Fwith%20spaces/answers');
  assert.deepEqual(calls[0]!.body, {
    clarificationId: 'clarify-123',
    answers: [{ questionId: 'q1', answer: null }],
  });
  assert.equal(res.status, 'completed');
});

test('maps 400, 409, 410, 413, 429, 503 HTTP errors accurately', async () => {
  const cases: { status: number; code: ApiErrorCode; retryable: boolean }[] = [
    { status: 400, code: 'INVALID_REQUEST', retryable: false },
    { status: 409, code: 'TASK_CONFLICT', retryable: true },
    { status: 410, code: 'TASK_EXPIRED', retryable: false },
    { status: 413, code: 'REQUEST_TOO_LARGE', retryable: false },
    { status: 429, code: 'RATE_LIMITED', retryable: true },
    { status: 503, code: 'MODEL_UNAVAILABLE', retryable: false },
  ];

  type ApiErrorCode = ApiClientError['code'];

  for (const tc of cases) {
    const adapter = createHttpAdapter({
      fetchFn: async () =>
        jsonResponse({ code: tc.code, message: `msg-${tc.status}`, retryable: tc.retryable }, tc.status),
    });

    await assert.rejects(
      () => adapter.create({ narrative: '虚构案情：测试错误映射。' }),
      (err: unknown) =>
        err instanceof ApiClientError &&
        err.httpStatus === tc.status &&
        err.code === tc.code &&
        err.retryable === tc.retryable &&
        err.message === `msg-${tc.status}`,
    );
  }
});

test('rejects non-JSON proxy errors and schema-invalid 200 payloads explicitly', async () => {
  const htmlAdapter = createHttpAdapter({
    fetchFn: async () => new Response('<html>Bad Gateway</html>', { status: 502 }),
  });

  await assert.rejects(
    () => htmlAdapter.create({ narrative: '虚构案情：网关异常测试。' }),
    (err: unknown) => err instanceof ApiClientError && err.code === 'SERVICE_UNAVAILABLE' && err.retryable === true && err.httpStatus === 502,
  );

  const malformed200 = createHttpAdapter({
    fetchFn: async () => jsonResponse({ schemaVersion: '1.0', status: 'completed', taskId: 't1' }, 200),
  });

  await assert.rejects(
    () => malformed200.create({ narrative: '虚构案情：响应校验测试。' }),
    (err: unknown) => err instanceof ApiClientError && err.code === 'SERVICE_UNAVAILABLE' && err.retryable === false,
  );
});

test('network failure returns retryable error while AbortError propagates cleanly', async () => {
  const netAdapter = createHttpAdapter({
    fetchFn: async () => {
      throw new TypeError('Failed to fetch');
    },
  });

  await assert.rejects(
    () => netAdapter.answer('t1', { clarificationId: 'c1', answers: [] }),
    (err: unknown) =>
      err instanceof ApiClientError &&
      err.code === 'SERVICE_UNAVAILABLE' &&
      err.retryable === true &&
      err.message.includes('无法确认服务端是否已处理'),
  );

  const abortAdapter = createHttpAdapter({
    fetchFn: async () => {
      throw new DOMException('Aborted', 'AbortError');
    },
  });

  await assert.rejects(
    () => abortAdapter.create({ narrative: '虚构案情：取消测试。' }),
    (err: unknown) => err instanceof DOMException && err.name === 'AbortError',
  );
});

test('validateResponsePayload validates all 4 status shapes', () => {
  assert.equal(validateResponsePayload(scenarioPayload('clarification-one')), true);
  assert.equal(validateResponsePayload(scenarioPayload('completed-full')), true);
  assert.equal(validateResponsePayload(scenarioPayload('risk-priority')), true);
  assert.equal(validateResponsePayload(scenarioPayload('limited-stopped_by_rule')), true);
  assert.equal(validateResponsePayload({ schemaVersion: '2.0', status: 'completed' }), false);
});
