/**
 * B3：发布包的加载与运行时校验。
 *
 * 两条纪律（AGENTS.md / 后端任务卡 B3）：
 *  1. Schema 通过不等于业务可用。空 knowledge、空 rules、草稿或停用条目、
 *     缺审核凭据，都不能充作生产有效发布。
 *  2. 开发测试不能把模拟规则「改成已审核」。开发包带 developmentOnly 标记，
 *     恒不进生产；production 没有正式发布包一律 503。
 *
 * B3 不产生真实审核凭据：法学院队友的审核记录指纹属 B6 范围。因此本卡
 * 构造出的任何发布包 reviewed 恒为 false，生产模式继续 503，如实交接。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { ValidateFunction } from 'ajv';
import { findContractsDir } from '../validation.js';
import { AppError } from '../errors.js';
import type { RunMode } from '../config.js';
import type { Release } from './devRelease.js';
import { DEV_RULES } from './devRules.js';
import { isPublishable } from './catalog.js';
import type { ContentRecord } from './types.js';

const require = createRequire(import.meta.url);
const AjvCtor = require('ajv') as typeof import('ajv').default;
const addFormatsFn = require('ajv-formats') as typeof import('ajv-formats').default;

export type RuleEffect = 'guide' | 'ask' | 'limit' | 'urgent' | 'stop';
export type RuleGroup = 'scope_risk' | 'clarification' | 'retrieval' | 'report';
export type KnowledgeKind = 'law' | 'case' | 'guidance' | 'template' | 'web';

export interface ReleaseRule {
  id: string;
  group: RuleGroup;
  title: string;
  instruction: string;
  effect: RuleEffect;
  basisIds: string[];
  example: string;
  status: 'draft' | 'reviewed' | 'retired';
  reviewedBy?: string;
  reviewedOn?: string;
  appliesWhen?: string;
  whenUnknown?: string;
  exceptions?: string;
}

/** 可引用资料的唯一权威副本：引用一律从这里补齐，不采信模型或工具自造的出处 */
export interface ReleasedKnowledge {
  id: string;
  kind: KnowledgeKind;
  title: string;
  locator: string;
  excerpt: string;
  sourceText: string;
  url?: string;
  metadata?: Record<string, unknown>;
  releaseId: string;
  /** 检索用关键词；发布包可选带上，用于提高召回 */
  keywords?: string[];
  /** 结构化分段内容，仅参与索引，不进引用，也不冒充原文 */
  structured?: { facts?: string; issues?: string; outcome?: string };
  /** 旧资料层标识，保留便于追溯与缺项统计 */
  layer?: 'law' | 'reference' | 'typical' | 'mediation' | 'guide' | 'template';
}

export interface ReleaseBundle {
  releaseId: string;
  /** 是否可作为生产有效发布。B3 恒为 false，正式审核凭据由 B6 接入 */
  reviewed: boolean;
  /** 开发模拟标记：为 true 时永远不能进生产 */
  developmentOnly: boolean;
  knowledge: ReleasedKnowledge[];
  rules: ReleaseRule[];
  /** 人工业务待审核清单，写进交接文档，不冒充已通过 */
  readiness: string[];
}

export const EMPTY_DEV_BUNDLE: ReleaseBundle = {
  releaseId: 'dev-empty-b3',
  reviewed: false,
  developmentOnly: true,
  knowledge: [],
  rules: [],
  readiness: ['无资料、无规则的空发布包，仅用于开发态占位'],
};

function isBundle(x: unknown): x is ReleaseBundle {
  return Boolean(
    x && typeof x === 'object' &&
    Array.isArray((x as { knowledge?: unknown }).knowledge) &&
    Array.isArray((x as { rules?: unknown }).rules),
  );
}

/** 把 B2 的开发资料包与 B3 的发布包统一成同一种内部表示 */
export function normalizeRelease(input: Release | ReleaseBundle | null | undefined): ReleaseBundle | null {
  if (input === null || input === undefined) return null;
  const bundle = isBundle(input) ? input : fromB2Release(input as Release);
  assertBundleInvariants(bundle);
  return bundle;
}

function makeSentenceExcerpt(text: string, minLen = 120, maxLen = 200): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const head = clean.slice(0, maxLen);
  const cut = Math.max(
    head.lastIndexOf('。'),
    head.lastIndexOf('；'),
    head.lastIndexOf('！'),
    head.lastIndexOf('？'),
    head.lastIndexOf('.'),
    head.lastIndexOf(';'),
  );
  return cut >= minLen - 1 ? head.slice(0, cut + 1) : `${head}…`;
}

function fromB2Release(r: Release): ReleaseBundle {
  const releaseId = r.releaseId;
  const knowledge: ReleasedKnowledge[] = [
    ...r.laws.map((l) => ({
      id: l.id,
      kind: 'law' as const,
      title: `${l.name} ${l.article}`,
      locator: l.article,
      excerpt: makeSentenceExcerpt(l.sourceText),
      sourceText: l.sourceText,
      metadata: { effectStatus: l.effectStatus, origin: 'team_compiled' },
      releaseId,
    })),
    ...r.cases.map((c) => ({
      id: c.id,
      kind: 'case' as const,
      title: c.title,
      locator: c.locator,
      excerpt: c.excerpt,
      sourceText: c.sourceText,
      metadata: { origin: 'team_compiled' },
      releaseId,
    })),
  ];
  return {
    releaseId,
    reviewed: false,
    developmentOnly: true,
    knowledge,
    rules: DEV_RULES,
    readiness: [
      'B2 开发模拟资料未经业务审核',
      'B3 开发模拟规则未经业务审核，不能当正式触发条件',
      '无审核记录指纹，不能作为生产发布包',
    ],
  };
}

/** 运行时不变量。抛 AppError，由统一错误映射成 503 */
export function assertBundleInvariants(b: ReleaseBundle): void {
  const problems: string[] = [];
  if (!b.releaseId) problems.push('releaseId 为空');
  if (b.developmentOnly && b.reviewed) problems.push('开发模拟包不得标为已审核');

  const seen = new Set<string>();
  for (const k of b.knowledge) {
    if (seen.has(k.id)) problems.push(`资料 ID 重复：${k.id}`);
    seen.add(k.id);
    if (!k.title || !k.locator || !k.excerpt) problems.push(`资料缺定位或片段：${k.id}`);
    if ((k.kind === 'law' || k.kind === 'case') && !k.sourceText) problems.push(`资料缺完整原文：${k.id}`);
    if (k.kind === 'web' && !k.url) problems.push(`网页依据缺 URL：${k.id}`);
    if (k.releaseId !== b.releaseId) problems.push(`资料跨 release：${k.id}`);
  }
  const ruleIds = new Set<string>();
  for (const r of b.rules) {
    if (ruleIds.has(r.id)) problems.push(`规则 ID 重复：${r.id}`);
    ruleIds.add(r.id);
    if (!r.title || !r.instruction) problems.push(`规则缺说明：${r.id}`);
    if (r.status === 'reviewed' && (!r.reviewedBy || !r.reviewedOn)) {
      problems.push(`已审核规则缺审核人或日期：${r.id}`);
    }
  }
  if (b.reviewed && (b.knowledge.length === 0 || b.rules.length === 0)) {
    problems.push('空资料或空规则不得充作生产有效发布');
  }
  if (problems.length) {
    throw new AppError('SERVICE_UNAVAILABLE', `发布包运行时校验未通过：${problems.join('；')}`, false);
  }
}

/** 只有审核凭据、资料、规则三者齐备才算生产可用 */
export function isProductionReady(b: ReleaseBundle | null): boolean {
  if (!b || !b.reviewed || b.developmentOnly) return false;
  if (b.knowledge.length === 0 || b.rules.length === 0) return false;
  if (b.rules.some((r) => r.status !== 'reviewed')) return false;
  return true;
}

export function assertProductionReady(bundle: ReleaseBundle | null, mode: RunMode): ReleaseBundle {
  if (mode === 'production' && !isProductionReady(bundle)) {
    throw new AppError('SERVICE_UNAVAILABLE', '正式资料与规则尚未就绪，请稍后再试。', false);
  }
  return bundle ?? EMPTY_DEV_BUNDLE;
}

export function knowledgeById(b: ReleaseBundle, id: string): ReleasedKnowledge | undefined {
  return b.knowledge.find((k) => k.id === id);
}

export function activeRules(b: ReleaseBundle): ReleaseRule[] {
  return b.rules.filter((r) => r.status === 'reviewed');
}

/* ------------------------------------------------------------------ *
 * 从 release.schema.json 载入发布文档（B6 会复用这条入口做正式发布）
 * ------------------------------------------------------------------ */

let releaseValidator: ValidateFunction | null = null;

function getReleaseValidator(): ValidateFunction {
  if (releaseValidator) return releaseValidator;
  const dir = findContractsDir();
  const read = (f: string) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as Record<string, unknown>;
  const ajv = new AjvCtor({ allErrors: true, strict: false, allowUnionTypes: true });
  addFormatsFn(ajv);
  ajv.addSchema(read('knowledge.schema.json'), 'knowledge.schema.json');
  ajv.addSchema(read('rule.schema.json'), 'rule.schema.json');
  const schema = read('release.schema.json');
  ajv.addSchema(schema, 'release.schema.json');
  const fn = ajv.getSchema('release.schema.json');
  if (!fn) throw new Error('release.schema.json 编译失败');
  releaseValidator = fn;
  return fn;
}

type RawKnowledge = Record<string, unknown> & { id: string; kind: KnowledgeKind; status: string };
type RawRule = Record<string, unknown> & { id: string; status: string };

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.length > 0 ? v : fallback;
}

function toKnowledge(raw: RawKnowledge, releaseId: string): ReleasedKnowledge {
  const kind = raw.kind;
  const sourceText = str(raw.sourceText) || str(raw.text) || str(raw.content);
  const title = str(raw.title) ||
    (kind === 'law' ? `${str(raw.lawName)} ${str(raw.articleNo)}`.trim() : raw.id);
  const locator = str(raw.sourceLocator) || str(raw.articleNo) || raw.id;
  const metadata: Record<string, unknown> = {};
  for (const key of [
    'effectStatus', 'effectiveFrom', 'effectiveUntil', 'jurisdiction', 'publishedOn',
    'origin', 'originalCaseNo', 'originalRecordId', 'retrievedAt', 'caseKind',
    'applicabilityNote', 'appliesTo', 'basisIds', 'fillNotes', 'keywords',
  ]) {
    const v = raw[key];
    if (v !== undefined && v !== null && v !== '') metadata[key] = v;
  }
  const item: ReleasedKnowledge = {
    id: raw.id,
    kind,
    title,
    locator,
    excerpt: makeSentenceExcerpt(sourceText),
    sourceText,
    releaseId,
  };
  if (typeof raw.url === 'string' && raw.url) item.url = raw.url;
  if (Object.keys(metadata).length) item.metadata = metadata;
  return item;
}

function toRule(raw: RawRule): ReleaseRule {
  return {
    id: raw.id,
    group: str(raw.group, 'report') as RuleGroup,
    title: str(raw.title),
    instruction: str(raw.instruction),
    effect: str(raw.effect, 'guide') as RuleEffect,
    basisIds: Array.isArray(raw.basisIds) ? raw.basisIds.filter((x): x is string => typeof x === 'string') : [],
    example: str(raw.example),
    status: raw.status as ReleaseRule['status'],
    ...(typeof raw.reviewedBy === 'string' ? { reviewedBy: raw.reviewedBy } : {}),
    ...(typeof raw.reviewedOn === 'string' ? { reviewedOn: raw.reviewedOn } : {}),
    ...(typeof raw.appliesWhen === 'string' ? { appliesWhen: raw.appliesWhen } : {}),
    ...(typeof raw.whenUnknown === 'string' ? { whenUnknown: raw.whenUnknown } : {}),
    ...(typeof raw.exceptions === 'string' ? { exceptions: raw.exceptions } : {}),
  };
}

/**
 * 由迁移资料构造**开发用**发布包。
 *
 * 只用于开发态与真实验收脚本：条目一律 draft 语义的开发资料，
 * developmentOnly=true、reviewed=false，生产模式不会认它。
 * 正式发布包必须经 B6 的受控审核流程生成，不得用本函数冒充。
 */
export function buildDevelopmentRelease(
  records: ContentRecord[],
  releaseId = 'dev-release-b4-001',
): ReleaseBundle {
  // 缺完整原文或缺必填元数据的记录不能成为可引用依据（B1 的 isPublishable 口径），
  // 这里直接剔除并登记条数，不让整包作废，也不把它们塞进可引用集合。
  const publishable = records.filter((r) => isPublishable(r));
  const dropped = records.length - publishable.length;
  const knowledge: ReleasedKnowledge[] = publishable.map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    locator: r.locator,
    excerpt: r.excerpt,
    sourceText: r.sourceText,
    releaseId,
    ...(r.keywords.length ? { keywords: r.keywords } : {}),
    ...(r.structured.facts || r.structured.issues || r.structured.outcome
      ? { structured: { ...r.structured } }
      : {}),
    ...(r.layer ? { layer: r.layer } : {}),
    metadata: { ...r.metadata },
  }));
  return {
    releaseId,
    reviewed: false,
    developmentOnly: true,
    knowledge,
    rules: DEV_RULES,
    readiness: [
      '开发用发布包：资料来自本机迁移语料，未经法学院队友业务审核',
      `另有 ${dropped} 条记录因缺独立完整原文或必填元数据被剔除，不可作为引用依据`,
      'developmentOnly=true，生产模式一律 503',
      '正式发布包须经 B6 的受控审核流程生成',
    ],
  };
}

/**
 * 载入一份符合 release.schema.json 的发布文档。
 * Schema 校验通过后还要做业务可用性检查；B3 阶段一律返回 reviewed=false，
 * 因为真实审核凭据（内容指纹 + 受控审核记录）是 B6 的交付范围。
 */
export function loadReleaseDocument(raw: unknown): ReleaseBundle {
  const validate = getReleaseValidator();
  if (!validate(raw)) {
    const detail = (validate.errors ?? [])
      .slice(0, 3)
      .map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`)
      .join('；');
    throw new AppError('SERVICE_UNAVAILABLE', `发布文档不符合契约：${detail}`, false);
  }
  const doc = raw as {
    schemaVersion: string;
    releaseId: string;
    knowledge: RawKnowledge[];
    rules: RawRule[];
  };
  const knowledge = doc.knowledge.map((k) => toKnowledge(k, doc.releaseId));
  const rules = doc.rules.map(toRule);

  const problems: string[] = [];
  if (knowledge.length === 0) problems.push('knowledge 为空');
  if (rules.length === 0) problems.push('rules 为空');
  const knowledgeIds = new Set(knowledge.map((k) => k.id));
  for (const r of rules) {
    for (const basis of r.basisIds) {
      if (!knowledgeIds.has(basis)) problems.push(`规则 ${r.id} 的 basisId 不在本发布包：${basis}`);
    }
  }
  if (problems.length) {
    throw new AppError('SERVICE_UNAVAILABLE', `发布包业务可用性检查未通过：${problems.join('；')}`, false);
  }

  const bundle: ReleaseBundle = {
    releaseId: doc.releaseId,
    reviewed: false,
    developmentOnly: false,
    knowledge,
    rules,
    readiness: [
      '全部条目的 status=reviewed 仅表示 Schema 层面的状态字段，不等于法学院队友已完成业务审核',
      '正式触发条件、例外、whenUnknown 需法学院队友确认',
      '缺少受控审核记录指纹，B6 接入前生产模式必须保持 503',
    ],
  };
  assertBundleInvariants(bundle);
  return bundle;
}
