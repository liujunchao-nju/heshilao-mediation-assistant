import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateResponsePayload } from './api.js';
import { createStaticDemoAdapter, getStaticDemoDirectReport } from './staticDemo.js';
import type { AnswerRequest } from '../types/api.js';

test('static demo replays water_leak clarification flow and yields contract-valid report', async () => {
  const adapter = createStaticDemoAdapter(0);
  const first = await adapter.create({ narrative: '楼上302装修后我家渗水发霉。' });
  assert.equal(validateResponsePayload(first), true);
  assert.equal(first.status, 'needs_clarification');
  assert.ok(first.taskId.startsWith('preview-demo-'));
  const second = await adapter.answer(first.taskId, {
    clarificationId: first.clarificationId,
    answers: first.questions.map((q) => ({ questionId: q.id, answer: '有渗水照片。' })) as AnswerRequest['answers'],
  });
  assert.equal(validateResponsePayload(second), true);
  assert.equal(second.status, 'completed');
  if ('report' in second) {
    assert.ok(second.report.citations.length >= 1);
  }
});

test('static demo routes wage_arrears, deposit_dispute, and domestic_violence accurately', async () => {
  const adapter = createStaticDemoAdapter(0);
  const wage = await adapter.create({ narrative: '包工头拖欠45天泥瓦工劳务工资10400元。' });
  assert.equal(validateResponsePayload(wage), true);
  assert.equal(wage.status, 'completed');

  const deposit = await adapter.create({ narrative: '退租时房东无理扣留2200元租房押金。' });
  assert.equal(validateResponsePayload(deposit), true);
  assert.equal(deposit.status, 'completed');

  const dv = await adapter.create({ narrative: '配偶多次酒后动手殴打并威胁不准报警。' });
  assert.equal(validateResponsePayload(dv), true);
  assert.equal(dv.status, 'risk_priority');
});

test('static demo direct report produces contract-valid completed report', async () => {
  const direct = await getStaticDemoDirectReport(0);
  assert.equal(validateResponsePayload(direct), true);
  assert.equal(direct.status, 'completed');
});
