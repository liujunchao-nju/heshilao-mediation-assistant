/**
 * B3 开发模拟规则（虚构，非业务规则）。
 *
 * 这些条目只用于验证「规则动作由后台执行」这条技术链路：
 * urgent / stop / limit / ask / guide 语义、草稿与停用不生效、未知 ID 拒绝。
 * 它们的触发条件、例外与转介措辞**不是**法学院队友审定的业务规则，
 * 不得据以判断真实案情，也不得作为正式发布包上线。
 *
 * 正式触发条件、例外、whenUnknown 的待审核清单见
 * docs/协作约定/业务规则待审核清单_B3.md。
 */

import type { ReleaseRule } from './release.js';

const COMMON = {
  status: 'reviewed' as const,
  reviewedBy: '【开发模拟】技术测试，非业务审核人',
  reviewedOn: '2026-11-12',
};

export const DEV_RULES: ReleaseRule[] = [
  {
    ...COMMON,
    id: 'DEV-RULE-URGENT-1',
    group: 'scope_risk',
    title: '【开发模拟·非业务规则】紧急风险覆盖普通成文',
    appliesWhen: '仅当模型在 matchedRuleIds 中显式列出本 ID',
    instruction: '【开发模拟】命中后不提供调解方案与协议草案，先提示转介核实；本条不代表真实风险判断。',
    effect: 'urgent',
    exceptions: '仅用于开发测试',
    whenUnknown: '不适用',
    basisIds: ['DEV-LAW-1'],
    example: '仅用于验证 urgent 覆盖普通成文',
  },
  {
    ...COMMON,
    id: 'DEV-RULE-STOP-1',
    group: 'scope_risk',
    title: '【开发模拟·非业务规则】规则停止',
    appliesWhen: '仅当模型在 matchedRuleIds 中显式列出本 ID',
    instruction: '【开发模拟】命中后停止生成方案，返回受限结果；本条不代表真实停止条件。',
    effect: 'stop',
    exceptions: '仅用于开发测试',
    whenUnknown: '不适用',
    basisIds: ['DEV-LAW-1'],
    example: '仅用于验证 stopped_by_rule',
  },
  {
    ...COMMON,
    id: 'DEV-RULE-LIMIT-1',
    group: 'report',
    title: '【开发模拟·非业务规则】受限但保留有依据部分',
    appliesWhen: '仅当模型在 matchedRuleIds 中显式列出本 ID',
    instruction: '【开发模拟】命中后按受限结果返回，但不清空已有依据的争点、话术与提示。',
    effect: 'limit',
    exceptions: '仅用于开发测试',
    whenUnknown: '不适用',
    basisIds: ['DEV-CASE-001'],
    example: '仅用于验证 limit 不清空其他有依据部分',
  },
  {
    ...COMMON,
    id: 'DEV-RULE-ASK-1',
    group: 'clarification',
    title: '【开发模拟·非业务规则】登记补问意图',
    appliesWhen: '仅当模型在 matchedRuleIds 中显式列出本 ID',
    instruction: '【开发模拟】记录补问意图，不改变状态机。',
    effect: 'ask',
    exceptions: '仅用于开发测试',
    whenUnknown: '记为未知，不替当事人补事实',
    basisIds: [],
    example: '仅用于验证 ask 不改状态',
  },
  {
    ...COMMON,
    id: 'DEV-RULE-GUIDE-1',
    group: 'retrieval',
    title: '【开发模拟·非业务规则】登记检索提示',
    appliesWhen: '仅当模型在 matchedRuleIds 中显式列出本 ID',
    instruction: '【开发模拟】记录检索提示，不改变状态机。',
    effect: 'guide',
    exceptions: '仅用于开发测试',
    whenUnknown: '不适用',
    basisIds: [],
    example: '仅用于验证 guide 不改状态',
  },
  {
    id: 'DEV-RULE-DRAFT-1',
    group: 'scope_risk',
    title: '【开发模拟·草稿】草稿规则不得生效',
    instruction: '【开发模拟】本条是 draft，命中也不得执行 stop。',
    effect: 'stop',
    status: 'draft',
    basisIds: [],
    example: '仅用于验证草稿不执行',
  },
  {
    ...COMMON,
    id: 'DEV-RULE-RETIRED-1',
    group: 'scope_risk',
    title: '【开发模拟·停用】停用规则不得生效',
    instruction: '【开发模拟】本条是 retired，命中也不得执行 urgent。',
    effect: 'urgent',
    status: 'retired',
    basisIds: [],
    example: '仅用于验证停用不执行',
  },
];

/** 开发模拟规则的 ID，供交接文档与待审核清单引用 */
export const DEV_RULE_IDS = DEV_RULES.map((r) => r.id);
