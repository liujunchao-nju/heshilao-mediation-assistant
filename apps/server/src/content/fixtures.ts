/**
 * 开发模拟资料（虚构样例，不是法律依据）。
 *
 * 全部带「开发模拟·虚构」标记，专供 B1 的检索与契约验收。案例样例刻意覆盖
 * 1b4571e / C1 要求的三类往返验证：
 *   ① 摘要与完整原文明显不同，绝不把 facts/issues/outcome 拼成 sourceText；
 *   ② 原文末尾无标点，验证逐字保留、不丢尾句；
 *   ③ 存在适用限制与填写说明，单独放 metadata，不拼进来源正文。
 *
 * 真实语料的体检由 tools/backend 的 b1_gaps.ts 单独跑；严禁拿本文件声称召回达标。
 */

import type { ContentRecord } from './types.js';

const DEV = '【开发模拟·虚构】';

/** 完整原文故意以无标点的尾句结束，用于验证不丢尾句 */
const FULL_TEXT_TAIL = '以上事实有物业维修单与现场照片在卷佐证，双方均未提出异议';

export const FIXTURE_RECORDS: ContentRecord[] = [
  {
    id: 'law:DEV-M288', kind: 'law', layer: 'law',
    title: `${DEV}民法典 第二百八十八条（相邻关系原则）`,
    locator: '第二百八十八条',
    sourceLabel: '开发模拟资料包',
    sourceText: '不动产的相邻权利人应当按照有利生产、方便生活、团结互助、公平合理的原则，正确处理相邻关系。本句为开发样例尾部，用于验证全文不丢尾句。',
    excerpt: '不动产的相邻权利人应当按照有利生产、方便生活、团结互助、公平合理的原则，正确处理相邻关系…',
    structured: {},
    keywords: ['民法典', '相邻关系', '漏水', '渗水'],
    metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国', origin: 'team_compiled' },
    status: 'draft', gaps: [],
  },
  {
    id: 'law:DEV-M944', kind: 'law', layer: 'law',
    title: `${DEV}民法典 第九百四十四条第三款（禁止停水催缴）`,
    locator: '第九百四十四条第三款',
    sourceLabel: '开发模拟资料包',
    sourceText: '物业服务人不得采取停止供电、供水、供热、供燃气等方式催交物业费。本句为开发样例尾部，用于验证全文不丢尾句。',
    excerpt: '物业服务人不得采取停止供电、供水、供热、供燃气等方式催交物业费…',
    structured: {},
    keywords: ['民法典', '物业服务', '物业费', '停水', '停电', '催缴'],
    metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国', origin: 'team_compiled' },
    status: 'draft', gaps: [],
  },
  {
    id: 'ref:DEV-REF-001', kind: 'case', layer: 'reference',
    title: `${DEV}楼上卫生间渗漏致楼下墙面受损纠纷`,
    locator: '（2023）京03民终19036号',
    sourceLabel: '开发模拟资料包',
    // 独立完整原文；末尾故意无标点
    sourceText: '原告李某诉称，其与被告王某系上下楼邻居。2023年3月起，被告卫生间防水层老化导致原告客厅天花板渗水、墙面起皮。被告辩称渗漏系公共管道所致。经现场勘验，渗漏点位于被告专有部分。法院认为，成因已查明，被告应承担修复与赔偿责任。' + FULL_TEXT_TAIL,
    // 明显不同的短摘要，仅用于展示与检索，不冒充原文
    excerpt: '摘要：楼上防水层老化致楼下渗水，成因查明后由楼上承担修复责任…',
    structured: {
      facts: '楼上防水层老化，楼下天花板渗水发霉',
      issues: '渗漏成因与修复责任归属',
      outcome: '成因查清后再定赔偿，不宜径行确定数额',
    },
    keywords: ['漏水', '渗水', '相邻关系', '防水层', '天花板'],
    metadata: {
      caseKind: 'judgment',
      applicabilityNote: '仅适用于专有部分渗漏成因已查明的情形；公共管道或建筑质量缺陷不适用。',
      originalCaseNo: '（2023）京03民终19036号',
      originalRecordId: 'DEV-REF-001',
      publishedOn: '2023-06-01',
      origin: 'team_compiled',
    },
    status: 'draft', gaps: [],
  },
  {
    id: 'typ:DEV-TYP-001', kind: 'case', layer: 'typical',
    title: `${DEV}噪声扰民相邻关系典型案例`,
    locator: '开发模拟发布批次 2026-DEV-01',
    sourceLabel: '开发模拟资料包',
    sourceText: '自2025年11月起，被告每日二十三时至次日二时持续产生装修噪声，原告多次向社区反映未果。经调解，双方确认噪声时段与证据固定方式，被告承诺在二十二时后停止施工。' + FULL_TEXT_TAIL,
    excerpt: '摘要：夜间持续装修噪声，调解先固定时段与证据…',
    structured: { facts: '楼上长期夜间制造噪声', outcome: '先固定噪声时段与证据，再谈容忍限度' },
    keywords: ['噪声', '扰民', '相邻关系', '隔音'],
    metadata: {
      caseKind: 'typical',
      applicabilityNote: '适用于有连续时段记录的噪声扰民；偶发短时噪声需另按一般相邻关系处理。',
      originalRecordId: 'DEV-TYP-001', publishedOn: '2026-01-01', origin: 'team_compiled',
    },
    status: 'draft', gaps: [],
  },
  {
    id: 'med:DEV-MED-001', kind: 'case', layer: 'mediation',
    title: `${DEV}欠缴物业费被停水调解案`,
    locator: '开发模拟案例库 / 某社区人民调解委员会 / 2026-01-01',
    sourceLabel: '开发模拟资料包',
    sourceText: '申请人因对物业费标准有异议欠费半年，被申请人遂停止供水。调解员指出停水催缴于法无据，双方约定先行恢复供水，欠费金额与缴纳期限另行协商，并各自保留缴费与维修凭证。' + FULL_TEXT_TAIL,
    excerpt: '摘要：停水催缴于法无据，先恢复供水再协商欠费…',
    structured: { outcome: '先恢复供水，再就欠费金额与期限另行协商' },
    keywords: ['物业费', '停水', '物业服务', '催缴'],
    metadata: {
      caseKind: 'mediation',
      applicabilityNote: '适用于以停水停电催缴物业费的场景；不涉及供水单位正常检修停水。',
      originalRecordId: 'DEV-MED-001', publishedOn: '2026-01-01', origin: 'team_compiled',
    },
    status: 'draft', gaps: [],
  },
  {
    id: 'guide:water', kind: 'guidance', layer: 'guide',
    title: `${DEV}调解指引 · 相邻关系 · 房屋漏水渗水`,
    locator: '团队资料/guide:water',
    sourceLabel: '团队整理资料（本地发布包，未审核）',
    sourceText: '争点清单\n1. 渗漏源头与成因是否已经查明。\n\n判断逻辑\n1. 先定成因，再定责任。本句为开发样例尾部，用于验证全文不丢尾句。',
    excerpt: '争点清单 1. 渗漏源头与成因是否已经查明…',
    structured: {},
    keywords: ['相邻关系', '房屋漏水渗水', '漏水', '渗水', '渗漏'],
    metadata: { origin: 'team_compiled', appliesTo: '相邻关系 · 房屋漏水渗水' },
    status: 'draft', gaps: [],
  },
  {
    id: 'tpl:agree', kind: 'template', layer: 'template',
    title: `${DEV}文书模板 · 人民调解协议书骨架`,
    locator: '团队资料/tpl:agree',
    sourceLabel: '团队整理资料（本地发布包，未审核）',
    sourceText: 'title：人民调解协议书\nlead：经调解，双方自愿达成如下协议：\neffect：本协议自各方当事人签名、盖章或者按指印之日起生效。本句为开发样例尾部，用于验证全文不丢尾句。',
    excerpt: 'title：人民调解协议书 lead：经调解，双方自愿达成如下协议…',
    structured: {},
    keywords: ['模板', '调解协议', '司法确认'],
    metadata: {
      origin: 'team_compiled',
      appliesTo: '人民调解文书通用',
      fillNotes: '条款与当事人信息由调解员据实填写，不得预先替当事人作出意思表示。',
      basisIds: ['law:DEV-M288'],
    },
    status: 'draft', gaps: [],
  },
];

/** 供测试断言：原文尾句无标点，用于验证逐字保留 */
export const FIXTURE_TAIL = FULL_TEXT_TAIL;
