import { test } from 'node:test';
import assert from 'node:assert/strict';
import fixtures from '../../fixtures/responses.json';
import { allowsSettlement, formatReport, safeSourceUrl, citationMetadataEntries, type ReportResponse } from './report-format';

const fixture = (id: string) => structuredClone(fixtures.scenarios.find(s => s.id === id)!.payload) as unknown as ReportResponse;

test('完整报告包含未打开模块、v2事实与未知、草案待填、全部引用原文', () => {
  const response = fixture('completed-full');
  const text = formatReport(response);
  for (const value of [response.report.summary, ...response.report.issues.map(i => i.analysis),
    ...response.report.options.map(o => o.content), ...response.report.talkingPoints,
    response.report.agreementDraft!, ...response.report.importantUnknowns.map(i => i.howToObtain),
    ...response.report.citations.map(c => c.sourceText!)]) assert.ok(text.includes(value));
  assert.ok(text.includes('【待填：'));
  assert.ok(text.includes('末尾无标点'));
});
test('风险或停止状态不输出普通方案和协议，即使错误响应夹带内容', () => {
  for (const id of ['risk-priority', 'limited-stopped_by_rule']) {
    const response = fixture(id);
    response.report.options = [{ title: '不应出现的方案', content: '不应出现的普通方案内容', conditions: '', citationIds: [] }];
    response.report.agreementDraft = '不应出现的协议内容';
    response.report.agreementOption = '不应出现的方案';
    assert.equal(allowsSettlement(response), false);
    assert.equal(formatReport(response).includes('不应出现的'), false);
  }
});
test('空报告清楚说明缺项，不补造内容', () => {
  const text = formatReport(fixture('completed-empty'));
  assert.ok(text.includes('本次未提供协议草案'));
  assert.ok(text.includes('本次未提供参考依据'));
});
test('来源URL仅允许http和https，恶意字符串不能变成链接', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,x', 'file:///secret', 'not a url']) assert.equal(safeSourceUrl(url), undefined);
  assert.equal(safeSourceUrl('https://example.org/law'), 'https://example.org/law');
});
test('引用保留原案号、时间与适用元数据，来源与摘要不混用', () => {
  const response = fixture('completed-full');
  const c = response.report.citations[0]!;
  assert.ok(citationMetadataEntries(c).length > 0);
  const text = formatReport(response);
  assert.ok(text.includes('引用片段：') && text.includes('完整原文：'));
  assert.ok(text.includes(c.excerpt));
  assert.ok(text.includes(c.sourceText!));
});
