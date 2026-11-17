import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AnswerRequest, Response } from '../types/api.js';
import { createPreviewAdapter, PreviewError, previewScenarios } from './preview.js';

const input = { narrative: '【虚构】仅用于界面流程预览。' };

function questions(response: Response) {
  if (response.status !== 'needs_clarification') throw new Error('Expected preview questions');
  return response;
}

function report(response: Response) {
  if (response.status === 'needs_clarification') throw new Error('Expected preview report');
  return response;
}

function isPreviewError(code: PreviewError['code'], httpStatus: number) {
  return (error: unknown): boolean => error instanceof PreviewError && error.code === code && error.httpStatus === httpStatus;
}

test('standard gives exactly two questions and accepts one combined answer request', async () => {
  const adapter = createPreviewAdapter('standard', 0);
  const first = questions(await adapter.create(input));
  assert.equal(first.questions.length, 2);
  assert.equal(first.mode, 'development');
  const result = report(await adapter.answer(first.taskId, {
    clarificationId: first.clarificationId,
    answers: first.questions.map((question) => ({ questionId: question.id, answer: '不知道' })) as AnswerRequest['answers'],
  }));
  assert.equal(result.status, 'completed');
  assert.equal(result.taskId, first.taskId);
  assert.equal(result.report.issues.length, 2);
  assert.equal(result.report.options.length, 2);
  assert.ok(result.report.citations.some((citation) => citation.kind === 'law' && citation.sourceText));
  assert.ok(result.report.citations.some((citation) => citation.kind === 'case' && citation.sourceText));
});

test('direct returns a report without clarification', async () => {
  const result = report(await createPreviewAdapter('direct', 0).create(input));
  assert.equal(result.status, 'completed');
  assert.equal(result.mode, 'development');
  assert.match(result.report.summary, /虚构/);
});

test('skipping the whole round returns the same fixed report and may be replayed', async () => {
  const adapter = createPreviewAdapter('standard', 0);
  const first = questions(await adapter.create(input));
  const skipped: AnswerRequest = { clarificationId: first.clarificationId, answers: [] };
  const result = report(await adapter.answer(first.taskId, skipped));
  const replay = await adapter.answer(first.taskId, {
    clarificationId: first.clarificationId,
    answers: first.questions.map((question) => ({ questionId: question.id, answer: null })) as AnswerRequest['answers'],
  });
  assert.deepEqual(replay, result);
  result.report.summary = 'mutated by caller';
  assert.notEqual(report(await adapter.answer(first.taskId, skipped)).report.summary, 'mutated by caller');
});

test('answer replay is independent of array order and rejects a changed answer', async () => {
  const adapter = createPreviewAdapter('standard', 0);
  const first = questions(await adapter.create(input));
  const answers = first.questions.map((question) => ({ questionId: question.id, answer: '待核对' })) as AnswerRequest['answers'];
  const request: AnswerRequest = { clarificationId: first.clarificationId, answers };
  const result = await adapter.answer(first.taskId, request);
  assert.deepEqual(await adapter.answer(first.taskId, { ...request, answers: [...answers].reverse() as AnswerRequest['answers'] }), result);
  await assert.rejects(adapter.answer(first.taskId, {
    ...request, answers: [{ questionId: first.questions[0].id, answer: '不同的回答' }],
  }), isPreviewError('TASK_CONFLICT', 409));
});

test('explicit scenarios select risk, limited and stopped states without ordinary plans', async () => {
  assert.deepEqual(previewScenarios.map((scenario) => scenario.id), ['standard', 'single', 'direct', 'risk', 'limited', 'stopped', 'error']);
  for (const scenario of ['risk', 'limited', 'stopped'] as const) {
    const result = report(await createPreviewAdapter(scenario, 0).create(input));
    assert.equal(result.status, scenario === 'risk' ? 'risk_priority' : 'limited');
    if (result.status === 'limited') {
      assert.equal(result.limitedReason, scenario === 'stopped' ? 'stopped_by_rule' : 'insufficient_information');
    }
    assert.deepEqual(result.report.options, []);
    assert.equal(result.report.agreementDraft, null);
  }
});

test('preview never classifies input or turns user text into legal analysis', async () => {
  const adapter = createPreviewAdapter('standard', 0);
  const a = questions(await adapter.create({ narrative: '【虚构】紧急风险、规则停止、金额12345。' }));
  const b = questions(await adapter.create({ narrative: '【虚构】没有争议，完全不同的描述。' }));
  assert.deepEqual(a.questions, b.questions);
  assert.equal(a.caseSummary, b.caseSummary);
  const direct = createPreviewAdapter('direct', 0);
  const c = report(await direct.create({ narrative: '【虚构】任意甲方输入。' }));
  const d = report(await direct.create({ narrative: '【虚构】任意乙方输入。' }));
  assert.deepEqual(c.report, d.report);
  assert.notEqual(c.taskId, d.taskId);
});

test('error scenario rejects with the canonical error fields and makes no real request', async (t) => {
  const originalFetch = globalThis.fetch;
  let networkCalls = 0;
  globalThis.fetch = async () => { networkCalls += 1; throw new Error('No network expected'); };
  t.after(() => { globalThis.fetch = originalFetch; });
  await assert.rejects(createPreviewAdapter('error', 0).create(input), (error: unknown) => {
    assert.ok(error instanceof PreviewError);
    assert.equal(error.code, 'MODEL_UNAVAILABLE');
    assert.equal(error.httpStatus, 503);
    assert.equal(error.retryable, true);
    return true;
  });
  assert.equal(networkCalls, 0);
});

test('create supports an already-aborted signal and cancellation while waiting', async () => {
  const adapter = createPreviewAdapter('standard', 15);
  const already = new AbortController();
  already.abort();
  await assert.rejects(adapter.create(input, already.signal), { name: 'AbortError' });
  const controller = new AbortController();
  const pending = adapter.create(input, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(questions(await adapter.create(input)).questions.length, 2);
});

test('aborting an answer keeps the round retryable and releases the in-memory lock', async () => {
  const adapter = createPreviewAdapter('standard', 15);
  const first = questions(await adapter.create(input));
  const request: AnswerRequest = { clarificationId: first.clarificationId, answers: [] };
  const controller = new AbortController();
  const pending = adapter.answer(first.taskId, request, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(report(await adapter.answer(first.taskId, request)).status, 'completed');
});

test('unknown tasks, stale rounds, duplicate IDs and overlapping answers stay explicit errors', async () => {
  const adapter = createPreviewAdapter('standard', 15);
  await assert.rejects(adapter.answer('not-a-task', { clarificationId: 'none', answers: [] }), isPreviewError('TASK_EXPIRED', 410));
  const first = questions(await adapter.create(input));
  await assert.rejects(adapter.answer(first.taskId, { clarificationId: 'stale-round', answers: [] }), isPreviewError('TASK_CONFLICT', 409));
  const answer = { questionId: first.questions[0].id, answer: null };
  await assert.rejects(adapter.answer(first.taskId, {
    clarificationId: first.clarificationId, answers: [answer, answer],
  }), isPreviewError('INVALID_REQUEST', 400));
  await assert.rejects(adapter.answer(first.taskId, {
    clarificationId: first.clarificationId, answers: [{ questionId: 'unknown-question', answer: null }],
  }), isPreviewError('INVALID_REQUEST', 400));
  const request: AnswerRequest = { clarificationId: first.clarificationId, answers: [] };
  const pending = adapter.answer(first.taskId, request);
  await assert.rejects(adapter.answer(first.taskId, request), isPreviewError('TASK_CONFLICT', 409));
  assert.equal(report(await pending).status, 'completed');
});
