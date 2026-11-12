/**
 * 报告结构 v2 验证（docs/协作约定/报告结构_v2.md）。
 *
 * 只验证成文环节的结构装配与兜底，不重复 RR1–RR8 的引用规则：
 *  1. 模型给全 v2 字段时，report 必须如实落盘，类案参考点只挂到有效案例上；
 *  2. 模型省略新字段时，后端必须给出确定的空结构，前端不需要判空分支；
 *  3. 协议草案因引用被拒整份剔除时，「基于哪一档方案」必须一起清空，不能只说方案不给条款。
 *
 * 沿用 pr2-rr.test.ts 的注入桩 harness，避开假模型与跨文件环境干扰。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TaskStore } from '../src/store.js';
import { getValidators } from '../src/validation.js';
import type { Material } from '../src/ports.js';

const RID = 'v2-test-release';

const MAT_LAW = {
  id: 'V2-LAW-1',
  kind: 'law',
  title: '消费者权益保护法 第五十三条',
  locator: '第五十三条',
  excerpt: '经营者未按约定提供商品或者服务的，应当按照消费者的要求履行约定或者退回预付款。',
  sourceText: '经营者以预收款方式提供商品或者服务的，应当按照约定提供。未按照约定提供的，应当按照消费者的要求履行约定或者退回预付款；并应当承担预付款的利息、消费者必须支付的合理费用。',
  releaseId: RID,
  metadata: { effectStatus: 'current', effectiveFrom: '2014-03-15', jurisdiction: '全国' },
} as const;

const MAT_CASE = {
  id: 'V2-CASE-1',
  kind: 'case',
  title: '李某等六人与某健身服务公司服务合同纠纷调解案',
  locator: '烟台市芝罘区人民法院 2026-01-09',
  excerpt: '预付式消费中经营者关门跑路，多采用释法疏导加会员权益转移方案。',
  sourceText: '预付式消费中经营者关门跑路，消费者请求退款的，多采用释法疏导加会员权益转移方案，促成双赢。',
  releaseId: RID,
  metadata: { caseKind: 'mediation', jurisdiction: '山东' },
} as const;

interface Harness {
  app: ReturnType<typeof buildApp>['app'];
}

function harness(decide: (input: any) => any, tools?: any): Harness {
  const time = 1_700_000_000_000;
  const config = loadConfig({
    mode: 'development',
    llmApiKey: '',
    llmModel: '',
    taskTtlMs: 1_800_000,
    taskDeadlineMs: 120_000,
    maxPerClientWindow: 1000,
  });
  const store = new TaskStore({ ttlMs: config.taskTtlMs, deadlineMs: config.taskDeadlineMs, now: () => time });
  const release = {
    releaseId: RID,
    reviewed: false,
    developmentOnly: true,
    knowledge: [MAT_LAW, MAT_CASE],
    rules: [],
    readiness: ['v2'],
  };
  const built = buildApp({
    config,
    store,
    release,
    model: {
      async decide(input: any) {
        const out = await decide(input);
        const v = getValidators();
        assert.ok(v.modelDecision(out), '桩必须符合 ModelDecision 契约：' + v.describe(v.modelDecision));
        return out;
      },
    } as any,
    ...(tools ? { tools } : {}),
  });
  return { app: built.app };
}

async function create(h: Harness, narrative = '预付卡退款纠纷') {
  const res = await h.app.inject({ method: 'POST', url: '/api/analysis', payload: { narrative } });
  assert.equal(res.statusCode, 200, 'create 应返回 200：' + JSON.stringify(res.json()).slice(0, 300));
  return res.json();
}

const toolsStub = {
  async run() {
    return [MAT_LAW, MAT_CASE] as unknown as Material[];
  },
};

test('V2-1: 模型给全 v2 字段时如实落盘，类案参考点只挂到有效案例', async (t) => {
  let calls = 0;
  const h = harness(
    async () => {
      calls++;
      if (calls === 1) {
        return {
          action: 'tools',
          matchedRuleIds: [],
          requests: [{ name: 'search_knowledge', arguments: { query: '预付卡 退款', kinds: ['law', 'case'] } }],
        };
      }
      return {
        action: 'finish',
        matchedRuleIds: [],
        status: 'completed',
        report: {
          summary: '健身卡预付消费，经营者关门，消费者要求退还余额。',
          caseProfile: {
            disputeType: '预付式消费服务合同',
            parties: [
              { role: '消费者', name: '当事人' },
              { role: '经营者', name: '健身房' },
            ],
            amounts: [
              { label: '已付总额', value: '3600 元' },
              { label: '卡内余额', value: '2000 多元' },
            ],
            facts: [
              { text: '办卡并支付 3600 元', evidenceStatus: 'claim_only', needMaterial: '办卡凭证与转账记录' },
              { text: '经营者上月关门停业', evidenceStatus: 'to_obtain', needMaterial: '门店停业照片或市场监管登记状态' },
            ],
          },
          keyDeadlines: [{ label: '司法确认申请', when: '协议生效后三十日内' }],
          issues: [
            { title: '预付款能否退回', analysis: '可以要求退回预付款余额。经营者未按约定提供服务，消费者有权解除合同。', citationIds: ['V2-LAW-1'] },
          ],
          negotiation: {
            claim: '退还卡内余额',
            likelyDefense: '主张已提供服务或扣除手续费',
            settlableRange: '',
          },
          options: [
            { title: '快速退款', content: '十日内退还余额', conditions: '余额经凭证核算', citationIds: ['V2-LAW-1'] },
          ],
          talkingPoints: ['先把余额凭证算清楚，再谈退款时间。'],
          agreementDraft: '一、经营者于【待填：日期】前退还【待填：金额】元。',
          agreementOption: '快速退款',
          fallback: '调解不成的，可向人民法院起诉，或向市场监管部门投诉。',
          caseNotes: [
            { citationId: 'V2-CASE-1', note: '同类案采用释法疏导加权益转移，可先试权益转移再谈退款。' },
            { citationId: 'V2-LAW-1', note: '法条不该有参考点，这条应被丢弃。' },
            { citationId: 'V2-NOT-FETCHED', note: '未取得的材料，这条应被丢弃。' },
          ],
          importantUnknowns: [
            { item: '卡内余额实际数额', whyItMatters: '直接决定退款金额', howToObtain: '要求提供充值记录与消费明细' },
          ],
          notices: [{ level: 'important', text: '余额为当事人单方陈述，须凭证核算。', citationIds: [] }],
          citations: [{ id: 'V2-LAW-1' }, { id: 'V2-CASE-1' }],
        },
      };
    },
    toolsStub,
  );

  const body = await create(h);
  const r = body.report;

  assert.equal(r.caseProfile.disputeType, '预付式消费服务合同', '纠纷类型应落盘');
  assert.equal(r.caseProfile.facts.length, 2, '两条关键事实都应保留');
  assert.equal(r.caseProfile.facts[0].evidenceStatus, 'claim_only', '单方陈述应为 claim_only');
  assert.equal(r.caseProfile.facts[1].evidenceStatus, 'to_obtain', '待调取事实应为 to_obtain');
  assert.deepEqual(r.keyDeadlines, [{ label: '司法确认申请', when: '协议生效后三十日内' }], '关键时限应落盘');
  assert.equal(r.negotiation.claim, '退还卡内余额', '诉求应落盘');
  assert.equal(r.negotiation.settlableRange, '', '判断不了的可谈区间应保留为空串，不得编造');
  assert.equal(r.agreementOption, '快速退款', '协议应标明基于哪一档方案');
  assert.equal(r.fallback, '调解不成的，可向人民法院起诉，或向市场监管部门投诉。', '处置告知应落盘');
  assert.equal(r.importantUnknowns.length, 1, '待核实应保留一条');
  assert.equal(r.importantUnknowns[0].howToObtain.length > 0, true, '待核实必须带取得方式');

  const caseCitation = r.citations.find((c: any) => c.id === 'V2-CASE-1');
  const lawCitation = r.citations.find((c: any) => c.id === 'V2-LAW-1');
  assert.ok(caseCitation, '案例引用应在列');
  assert.equal(
    caseCitation.referenceNote,
    '同类案采用释法疏导加权益转移，可先试权益转移再谈退款。',
    '案例参考点应注入到 citation.referenceNote',
  );
  assert.equal(lawCitation.referenceNote, undefined, '法条不得挂参考点');
  assert.equal(
    r.citations.some((c: any) => c.id === 'V2-NOT-FETCHED'),
    false,
    '未取得的材料不得因 caseNotes 进入引用',
  );

  t.diagnostic(JSON.stringify({
    facts: r.caseProfile.facts.length,
    deadlines: r.keyDeadlines.length,
    unknowns: r.importantUnknowns.length,
    citations: r.citations.map((c: any) => ({ id: c.id, note: Boolean(c.referenceNote) })),
  }));
});

test('V2-2: 模型省略 v2 新字段时，后端给出确定的空结构', async (t) => {
  const h = harness(async () => ({
    action: 'finish',
    matchedRuleIds: [],
    status: 'completed',
    report: {
      summary: '省略新字段的报告',
      issues: [{ title: '争点', analysis: '结论句。', citationIds: [] }],
      options: [],
      talkingPoints: [],
      agreementDraft: null,
      importantUnknowns: [],
      notices: [],
      citations: [],
    },
  }));

  const body = await create(h);
  const r = body.report;

  assert.deepEqual(r.caseProfile, { disputeType: '', parties: [], amounts: [], facts: [] }, '案情结构必须存在且为空');
  assert.deepEqual(r.keyDeadlines, [], '关键时限缺省为空数组');
  assert.deepEqual(r.negotiation, { claim: '', likelyDefense: '', settlableRange: '' }, '方案锚点缺省为三个空串');
  assert.equal(r.agreementOption, null, '未成文时方案说明为 null');
  assert.equal(r.fallback, null, '未给处置告知时为 null');
  assert.deepEqual(r.importantUnknowns, [], '待核实缺省为空数组');

  t.diagnostic(JSON.stringify({ caseProfile: r.caseProfile, negotiation: r.negotiation }));
});

test('V2-3: 协议草案因引用被拒整份剔除时，方案说明必须一起清空', async (t) => {
  let calls = 0;
  const h = harness(
    async () => {
      calls++;
      if (calls === 1) {
        return {
          action: 'tools',
          matchedRuleIds: [],
          requests: [{ name: 'search_knowledge', arguments: { query: '预付卡', kinds: ['law'] } }],
        };
      }
      return {
        action: 'finish',
        matchedRuleIds: [],
        status: 'completed',
        report: {
          summary: '协议依赖被拒引用',
          issues: [{ title: '争点', analysis: '结论句。', citationIds: ['V2-LAW-1'] }],
          options: [{ title: '快速退款', content: '十日退款', conditions: '', citationIds: ['V2-LAW-1'] }],
          talkingPoints: [],
          agreementDraft: { text: '甲方必须支付 12345 元', citationIds: ['V2-NOT-FETCHED'] },
          agreementOption: '快速退款',
          fallback: null,
          importantUnknowns: [],
          notices: [],
          citations: [{ id: 'V2-LAW-1' }],
        },
      };
    },
    toolsStub,
  );

  const body = await create(h);
  assert.equal(body.report.agreementDraft, null, '依赖被拒引用的协议草案必须整份置 null');
  assert.equal(body.report.agreementOption, null, '草案被剔除后不得残留「基于某方案」的说明');
  assert.equal(body.report.options.length, 1, '方案本身引用了有效依据，应保留');

  t.diagnostic(JSON.stringify({ agreementDraft: body.report.agreementDraft, agreementOption: body.report.agreementOption }));
});
