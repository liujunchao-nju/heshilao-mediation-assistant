/** 编译后真实 HTTP 冒烟：仅本机端口、虚构输入与内置假模型，不读取密钥或私有资料。 */
import assert from 'node:assert/strict';

for (const key of Object.keys(process.env)) {
  if (key.startsWith('HESHILAO_') || key === 'OPENAI_API_KEY' || key === 'DEEPSEEK_API_KEY') {
    delete process.env[key];
  }
}

const { buildApp } = await import('../dist/app.js');
const { loadConfig } = await import('../dist/config.js');
const { getValidators } = await import('../dist/validation.js');
const { app, store } = buildApp({ config: loadConfig({ mode: 'development', llmApiKey: '', llmModel: '' }) });

try {
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const request = async (path, body) => {
    const response = await fetch(address + path, {
      ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(5000),
    });
    return { status: response.status, body: await response.json() };
  };
  const health = await request('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.model, 'fake');
  assert.equal(health.body.mode, 'development');

  const first = await request('/api/analysis', { narrative: '【开发模拟】楼上漏水，双方对维修安排有争议。' });
  assert.equal(first.status, 200);
  assert.ok(getValidators().response(first.body));
  assert.equal(first.body.status, 'needs_clarification');
  assert.ok(first.body.questions.length > 0 && first.body.questions.length <= 2);

  const path = `/api/analysis/${first.body.taskId}/answers`;
  const payload = { clarificationId: first.body.clarificationId, answers: [] };
  const final = await request(path, payload);
  assert.equal(final.status, 200);
  assert.ok(getValidators().response(final.body));
  assert.equal(final.body.status, 'completed');
  assert.equal(final.body.caseSummary, final.body.report.summary);
  const calls = store.get(first.body.taskId).budget.modelCalls;
  const replay = await request(path, payload);
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body, final.body);
  assert.equal(store.get(first.body.taskId).budget.modelCalls, calls);

  const invalid = await request('/api/analysis', { narrative: '' });
  assert.equal(invalid.status, 400);
  console.log(JSON.stringify({ health: 200, clarification: 200, questions: first.body.questions.length,
    skippedAnswers: 200, report: final.body.status, replay: 200, invalidInput: 400,
    schemasValid: true, model: 'fake', realModelCalls: 0 }));
} finally {
  await app.close();
}
