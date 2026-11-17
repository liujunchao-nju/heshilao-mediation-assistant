/**
 * B1：把 ContentRecord 投影成 contracts/v1/tool.schema.json 的 Result，并用 Ajv 校验。
 *
 * 关键纪律：Result 是「可引用结果」，只接收通过必填项检查的记录；迁移态 draft 记录
 * 缺 effectiveFrom / jurisdiction / 原案号等字段时，宁可不返回，也不编造补值。
 * 被过滤的条数写进 message，缺项明细见 资料缺项_B1.md。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { ValidateFunction } from 'ajv';
import { findContractsDir } from '../validation.js';
import { Catalog, isPublishable, type SearchOptions, type SearchOutcome } from '../content/catalog.js';
import type { ContentRecord, ContentMetadata } from '../content/types.js';
import type { Material, ToolPort, ToolRequest } from '../ports.js';

const require = createRequire(import.meta.url);
const AjvCtor = require('ajv') as typeof import('ajv').default;
const addFormatsFn = require('ajv-formats') as typeof import('ajv-formats').default;

export interface ToolResultItem {
  id: string;
  kind: string;
  title: string;
  locator: string;
  excerpt: string;
  sourceText?: string;
  metadata?: Record<string, unknown>;
}

export interface ToolResult {
  items: ToolResultItem[];
  coverage: 'sufficient' | 'partial' | 'none';
  message: string;
}

/** 白名单与 contracts/v1/tool.schema.json 的 metadata.properties 完全一致 */
const META_KEYS: (keyof ContentMetadata)[] = [
  'effectStatus', 'effectiveFrom', 'effectiveUntil', 'jurisdiction',
  'publishedOn', 'origin', 'originalCaseNo', 'originalRecordId', 'retrievedAt',
  // 1b4571e / C1 新增
  'caseKind', 'applicabilityNote', 'appliesTo', 'basisIds', 'fillNotes',
];

function toItem(r: ContentRecord): ToolResultItem {
  const item: ToolResultItem = {
    id: r.id, kind: r.kind, title: r.title, locator: r.locator, excerpt: r.excerpt,
  };
  if (r.kind === 'law' || r.kind === 'case') item.sourceText = r.sourceText;
  const meta: Record<string, unknown> = {};
  for (const k of META_KEYS) {
    const v = r.metadata[k];
    if (v !== undefined && v !== null && v !== '') meta[k] = v;
  }
  if (Object.keys(meta).length) item.metadata = meta;
  return item;
}

let validateFn: ValidateFunction | null = null;

/** 编译 tool.schema.json 的 Result；返回错误描述函数供测试断言 */
export function getToolResultValidator(): { validate: ValidateFunction; describe: (v: ValidateFunction) => string } {
  if (!validateFn) {
    const dir = findContractsDir();
    const schema = JSON.parse(readFileSync(path.join(dir, 'tool.schema.json'), 'utf8')) as Record<string, unknown>;
    const ajv = new AjvCtor({ allErrors: true, strict: false, allowUnionTypes: true });
    addFormatsFn(ajv);
    const wrapper = {
      $schema: 'http://json-schema.org/draft-07/schema#',
      definitions: schema.definitions,
      $ref: '#/definitions/Result',
    };
    validateFn = ajv.compile(wrapper);
  }
  const validate = validateFn;
  return {
    validate,
    describe: (v: ValidateFunction) => (v.errors ?? []).map((e) => `${e.instancePath} ${e.message}`).join('；'),
  };
}

export function buildToolResult(outcome: SearchOutcome): ToolResult {
  const items = outcome.hits
    .filter((h) => isPublishable(h.record))
    .map((h) => toItem(h.record));
  const score = outcome.hits[0]?.score ?? 0;
  const coverage: ToolResult['coverage'] = items.length === 0
    ? 'none'
    : (items.length >= 3 && score >= 8 ? 'sufficient' : 'partial');

  const notes: string[] = [];
  if (items.length === 0) {
    notes.push('本次检索没有命中可引用资料；不据此推断结论，也不视为模型或检索故障。');
  } else {
    notes.push(`命中 ${items.length} 条${outcome.categories.length ? `，涉及分类 ${outcome.categories.join('、')}` : ''}。`);
  }
  if (outcome.dropped > 0) {
    notes.push(`另有 ${outcome.dropped} 条迁移资料因缺必填字段未进入结果，明细见《资料缺项_B1.md》，不得视为已审核资料。`);
  }
  notes.push('本结果为本地资料检索，未经业务审核，不构成法律意见。');
  return { items, coverage, message: notes.join('') };
}

/** 对外工具端口：既给 B1 的契约化 Result，也给 B2 的 Material[] 形状 */
export function createKnowledgeTools(records: ContentRecord[]) {
  const catalog = new Catalog(records);

  function search(query: string, opts: SearchOptions = {}): ToolResult {
    return buildToolResult(catalog.search(query, opts));
  }

  /** 适配 B2 的 ToolPort；B3 接线后可直接注入，不需要改业务代码 */
  const asToolPort = (): ToolPort => ({
    async run(req: ToolRequest): Promise<Material[]> {
      if (req.name !== 'search_knowledge') return [];
      const query = String(req.arguments.query ?? '');
      const kinds = Array.isArray(req.arguments.kinds)
        ? (req.arguments.kinds as ContentKindLike[]) : undefined;
      const result = search(query, { kinds: kinds as never, limit: 4 });
      return result.items.map((i) => ({
        id: i.id,
        kind: (i.kind as Material['kind']),
        title: i.title,
        locator: i.locator,
        excerpt: i.excerpt,
        sourceText: i.sourceText ?? i.excerpt,
        metadata: i.metadata,
      }));
    },
  });

  return { catalog, search, asToolPort };
}

type ContentKindLike = 'law' | 'case' | 'guidance' | 'template' | 'web';
