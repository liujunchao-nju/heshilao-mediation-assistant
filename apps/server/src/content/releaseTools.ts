/**
 * B6：四类资料与规则的维护、校验与发布核心。
 *
 * 硬约束（后端任务卡 B6 / AGENTS.md）：
 *  - 维护表只是「意图」，不能仅凭 CSV 的审核状态列发布；发布必须匹配一份
 *    由人工确认、按规范内容指纹生成的受控审核记录；
 *  - 相同 releaseId 不得换内容，审核后改文无重新审核一律拒绝；
 *  - --allow-gaps 必须配人工签署的缺项清单，且只跳过资料条目，绝不跳过规则；
 *  - 发布先写到临时目录完整验证，再原子切换；失败保持旧版；回退只切指针不删文件；
 *  - @file 相对私有根目录读取，拒绝绝对路径、.. 和符号链接越界；
 *  - 原号与内部 ID 分开，缺项可定位到 CSV 文件、行号与列名。
 *
 * 本模块不含真实资料、密钥或审核结论；演练一律在调用方传入的私有临时目录进行。
 */

import {
  readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync,
  lstatSync, realpathSync, renameSync, rmSync, openSync, closeSync,
} from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { loadLegacyRecords } from './legacySource.js';
import { loadReleaseDocument } from './release.js';
import type { ContentRecord } from './types.js';

export const SCHEMA_VERSION = '1.0';
export const CONFIRM_PHRASE = '我已逐条核对内容';
export const REPLACE_PHRASE = '确认撤销原审核并重新审核';

export type Kind = 'law' | 'case' | 'guidance' | 'template' | 'rule';
export const KINDS: Kind[] = ['law', 'case', 'guidance', 'template', 'rule'];
export const FILE_OF_KIND: Record<Kind, string> = {
  law: '法律依据.csv',
  case: '案例.csv',
  guidance: '调解指引.csv',
  template: '文书模板.csv',
  rule: '业务规则.csv',
};

export interface Issue {
  file: string;
  /** 0 表示全局问题 */
  row: number;
  /** 空字符串表示整行问题 */
  column: string;
  reason: string;
  level: 'error' | 'warning';
}

export interface MappedItem {
  kind: Kind;
  id: string;
  status: 'draft' | 'reviewed' | 'retired';
  /** 与 contracts/v1 同名同形的条目，用于组成 release 文档 */
  entry: Record<string, unknown>;
  source: { file: string; row: number };
  originalIds: string[];
}

export interface GapEntry {
  id: string;
  kind: Kind;
  reason: string;
  source: { file: string; row: number };
  decidedBy: string;
  decidedOn: string;
}

export interface SignedGapList {
  schemaVersion: '1.0';
  releaseId: string;
  entries: GapEntry[];
  decidedBy: string;
  decidedOn: string;
  note: string;
}

export interface FieldDef { key: string; label: string; hint?: string }
export interface TemplateFields {
  schemaVersion: string;
  knowledge: Record<string, { sheet: string; columns: FieldDef[] }>;
  rules: { sheet: string; columns: FieldDef[] };
  enumMappings: Record<string, Record<string, string>>;
}

export function loadTemplateFields(repoRoot: string): TemplateFields {
  return JSON.parse(readFileSync(path.join(repoRoot, 'contracts/v1/template-fields.json'), 'utf8')) as TemplateFields;
}

export function defsFor(fields: TemplateFields, kind: Kind): FieldDef[] {
  return kind === 'rule' ? fields.rules.columns : (fields.knowledge[kind]?.columns ?? []);
}

export function labelsFor(fields: TemplateFields, kind: Kind): string[] {
  return defsFor(fields, kind).map((d) => d.label);
}

/* ------------------------------------------------------------------ *
 * CSV：零依赖，支持 BOM、引号内逗号/换行与转义双引号
 * ------------------------------------------------------------------ */

export interface ParsedCsv {
  header: string[];
  rows: { line: number; cells: Record<string, string> }[];
}

export function parseCsv(text: string): ParsedCsv {
  const src = text.replace(/^\uFEFF/, '');
  const rawRows: { line: number; raw: string[] }[] = [];
  let row: string[] = [];
  let field = '';
  let inQuote = false;
  let line = 1;
  let rowStart = 1;

  for (let i = 0; i < src.length; i += 1) {
    const c = src[i]!;
    if (inQuote) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; }
        else inQuote = false;
      } else {
        field += c;
        if (c === '\n') line += 1;
      }
    } else if (c === '"') {
      inQuote = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n') {
      row.push(field);
      rawRows.push({ line: rowStart, raw: row });
      row = []; field = ''; line += 1; rowStart = line;
    } else if (c !== '\r') {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rawRows.push({ line: rowStart, raw: row });
  }

  const header = (rawRows.shift()?.raw ?? []).map((h) => h.trim());
  const rows = rawRows
    .filter((r) => r.raw.some((v) => v.trim() !== ''))
    .map((r) => {
      const cells: Record<string, string> = {};
      header.forEach((h, i) => { cells[h] = r.raw[i] ?? ''; });
      return { line: r.line, cells };
    });
  return { header, rows };
}

export function stringifyCsv(header: string[], rows: Record<string, string>[]): string {
  const cell = (v: string): string => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [header.map(cell).join(',')];
  for (const r of rows) lines.push(header.map((h) => cell(r[h] ?? '')).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/* ------------------------------------------------------------------ *
 * @file 受控读取
 * ------------------------------------------------------------------ */

export type FileText = { ok: true; text: string } | { ok: false; reason: string };

export function resolvePrivateText(root: string, ref: string): FileText {
  const raw = String(ref ?? '').trim();
  if (!raw.startsWith('@file:')) return { ok: true, text: raw };
  const rel = raw.slice('@file:'.length).trim();
  if (!rel) return { ok: false, reason: '@file 缺少相对路径' };
  // Maintenance sheets move between Windows and Linux. Reject either platform's
  // absolute syntax, plus Windows drive-relative references, before filesystem IO.
  if (path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) {
    return { ok: false, reason: '@file 不允许绝对路径或盘符路径' };
  }
  if (rel.includes('\\')) return { ok: false, reason: '@file 路径必须使用正斜杠' };
  const segments = rel.split('/');
  if (segments.some((s) => s === '..' || s === '.' || s === '')) {
    return { ok: false, reason: '@file 路径含 .. 或空段' };
  }
  const base = existsSync(root) ? realpathSync(root) : path.resolve(root);
  const resolved = path.resolve(base, ...segments);
  const relCheck = path.relative(base, resolved);
  if (!relCheck || relCheck === '..' || relCheck.startsWith('..' + path.sep) || path.isAbsolute(relCheck)) {
    return { ok: false, reason: '@file 越出私有目录' };
  }
  let cur = base;
  for (const seg of segments) {
    cur = path.join(cur, seg);
    if (!existsSync(cur)) return { ok: false, reason: `@file 指向的文件不存在：${rel}` };
    if (lstatSync(cur).isSymbolicLink()) return { ok: false, reason: '@file 不允许符号链接' };
  }
  if (!lstatSync(resolved).isFile()) return { ok: false, reason: '@file 不是普通文件' };
  return { ok: true, text: readFileSync(resolved, 'utf8').replace(/^\uFEFF/, '') };
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/* ------------------------------------------------------------------ *
 * 行 → v1 条目
 * ------------------------------------------------------------------ */

const ENTRY_KEYS: Record<Kind, string[]> = {
  law: ['id', 'kind', 'status', 'reviewedBy', 'reviewedOn', 'lawName', 'articleNo', 'text',
    'sourceLabel', 'sourceLocator', 'effectStatus', 'effectiveFrom', 'effectiveUntil', 'jurisdiction'],
  case: ['id', 'kind', 'status', 'reviewedBy', 'reviewedOn', 'title', 'originalCaseNo', 'originalRecordId',
    'caseKind', 'sourceText', 'facts', 'issues', 'outcome', 'sourceLabel', 'sourceLocator',
    'publishedOn', 'jurisdiction', 'applicabilityNote', 'keywords'],
  guidance: ['id', 'kind', 'status', 'reviewedBy', 'reviewedOn', 'title', 'appliesTo', 'content',
    'origin', 'basisIds', 'sourceLabel', 'sourceLocator'],
  template: ['id', 'kind', 'status', 'reviewedBy', 'reviewedOn', 'title', 'appliesTo', 'content',
    'origin', 'basisIds', 'sourceLabel', 'sourceLocator', 'fillNotes'],
  rule: ['id', 'group', 'title', 'appliesWhen', 'instruction', 'effect', 'exceptions', 'whenUnknown',
    'basisIds', 'example', 'status', 'reviewedBy', 'reviewedOn'],
};

/** 与 knowledge.schema.json / rule.schema.json 的 reviewed 必填项对应；Ajv 仍做最终校验 */
const REQUIRED_REVIEWED: Record<Kind, string[]> = {
  law: ['lawName', 'articleNo', 'text', 'effectStatus', 'effectiveFrom', 'sourceLabel', 'sourceLocator', 'jurisdiction', 'reviewedBy', 'reviewedOn'],
  case: ['title', 'caseKind', 'facts', 'issues', 'outcome', 'sourceText', 'sourceLabel', 'sourceLocator', 'reviewedBy', 'reviewedOn'],
  guidance: ['title', 'appliesTo', 'content', 'origin', 'reviewedBy', 'reviewedOn'],
  template: ['title', 'appliesTo', 'content', 'origin', 'reviewedBy', 'reviewedOn'],
  rule: ['group', 'appliesWhen', 'instruction', 'effect', 'example', 'reviewedBy', 'reviewedOn'],
};

const TEXT_KEYS: Record<Kind, string[]> = {
  law: ['text'], case: ['sourceText'], guidance: ['content'], template: ['content'], rule: [],
};
const DATE_KEYS: Record<Kind, string[]> = {
  law: ['effectiveFrom', 'effectiveUntil', 'reviewedOn'],
  case: ['publishedOn', 'reviewedOn'],
  guidance: ['reviewedOn'], template: ['reviewedOn'], rule: ['reviewedOn'],
};
const ORIGINAL_ID_KEYS: Record<Kind, string[]> = {
  law: [], case: ['originalCaseNo', 'originalRecordId'],
  guidance: [], template: [], rule: [],
};
const PLACEHOLDERS = new Set(['无', '空', '-', '—', 'n/a', 'na', 'null', '/', '待核实']);

function labelOf(defs: FieldDef[], key: string): string {
  return defs.find((d) => d.key === key)?.label ?? key;
}

function reverseEnum(map: Record<string, Record<string, string>>, key: string, value: string): string {
  const table = map[key];
  if (!table) return value;
  const found = Object.keys(table).find((label) => table[label] === value);
  return found ?? value;
}

export interface MappedSheet {
  items: MappedItem[];
  issues: Issue[];
}

export function mapSheet(opts: {
  fields: TemplateFields;
  kind: Kind;
  file: string;
  privateRoot: string;
  parsed: ParsedCsv;
}): MappedSheet {
  const { fields, kind, file, privateRoot, parsed } = opts;
  const defs = defsFor(fields, kind);
  const issues: Issue[] = [];
  const items: MappedItem[] = [];
  const byKey = new Map<string, string>();
  for (const d of defs) byKey.set(d.label, d.key);

  const expected = labelsFor(fields, kind);
  if (parsed.header.join('|') !== expected.join('|')) {
    issues.push({
      file, row: 1, column: '', level: 'error',
      reason: `表头与 template-fields.json 不一致（期望 ${expected.join(',')}，实际 ${parsed.header.join(',')}）`,
    });
  }

  for (const row of parsed.rows) {
    const cells: Record<string, string> = {};
    for (const [label, key] of byKey) cells[key] = (row.cells[label] ?? '').trim();

    const rawStatus = cells.status ?? '';
    let status: MappedItem['status'];
    if (!rawStatus) {
      issues.push({ file, row: row.line, column: labelOf(defs, 'status'), reason: '审核状态为空', level: 'error' });
      status = 'draft';
    } else {
      const mapped = fields.enumMappings.status?.[rawStatus];
      if (!mapped || !['draft', 'reviewed', 'retired'].includes(mapped)) {
        issues.push({ file, row: row.line, column: labelOf(defs, 'status'), reason: `无法识别的审核状态：${rawStatus}`, level: 'error' });
        status = 'draft';
      } else status = mapped as MappedItem['status'];
    }

    const id = (cells.id ?? '').trim();
    if (!id) {
      issues.push({ file, row: row.line, column: labelOf(defs, 'id'), reason: '内部编号为空，需先由导入工具分配并保留', level: 'error' });
    }

    const entry: Record<string, unknown> = {};
    for (const key of ENTRY_KEYS[kind]) {
      if (key === 'status' || key === 'id') continue;
      const raw = cells[key] ?? '';
      if (!raw) continue;
      if (key === 'kind') continue;

      // 关键词是多值字段：维护表用中文分号或英文分号分隔，入库转数组，供检索层建索引
      if (key === 'keywords') {
        entry[key] = raw.split(/[；;]/).map((s) => s.trim()).filter((s) => s.length > 0);
        continue;
      }

      if (TEXT_KEYS[kind].includes(key) && raw.startsWith('@file:')) {
        const resolved = resolvePrivateText(privateRoot, raw);
        if (!resolved.ok) {
          issues.push({ file, row: row.line, column: labelOf(defs, key), reason: resolved.reason, level: 'error' });
        } else {
          entry[key] = resolved.text;
        }
        continue;
      }
      if (fields.enumMappings[key]) {
        const mapped = fields.enumMappings[key]![raw];
        if (!mapped) {
          issues.push({ file, row: row.line, column: labelOf(defs, key), reason: `无法识别的枚举值：${raw}`, level: 'error' });
        } else {
          entry[key] = mapped;
        }
        continue;
      }
      if (key === 'basisIds') {
        const ids = raw.split(';').map((v) => v.trim()).filter(Boolean);
        if (ids.length) entry[key] = [...new Set(ids)];
        continue;
      }
      entry[key] = raw;
    }
    if (kind !== 'rule') entry.kind = kind;
    entry.id = id;
    entry.status = status;

    for (const key of DATE_KEYS[kind]) {
      const v = entry[key];
      if (typeof v === 'string' && !isIsoDate(v)) {
        issues.push({ file, row: row.line, column: labelOf(defs, key), reason: `日期不是有效 YYYY-MM-DD：${v}`, level: 'error' });
      }
    }
    if (typeof entry.effectiveFrom === 'string' && typeof entry.effectiveUntil === 'string'
      && entry.effectiveUntil < entry.effectiveFrom) {
      issues.push({ file, row: row.line, column: labelOf(defs, 'effectiveUntil'), reason: '失效日期早于施行日期', level: 'error' });
    }

    const originalIds: string[] = [];
    for (const key of ORIGINAL_ID_KEYS[kind]) {
      const v = typeof entry[key] === 'string' ? (entry[key] as string).trim() : '';
      if (!v) continue;
      originalIds.push(v);
      if (PLACEHOLDERS.has(v.toLowerCase())) {
        issues.push({ file, row: row.line, column: labelOf(defs, key), reason: `原号写了占位值「${v}」，应留空`, level: 'error' });
      }
      if (id && v === id) {
        issues.push({ file, row: row.line, column: labelOf(defs, key), reason: '原号与内部编号相同，未分开保存', level: 'error' });
      }
    }

    if (status === 'reviewed') {
      for (const key of REQUIRED_REVIEWED[kind]) {
        const v = entry[key];
        if (v === undefined || v === null || v === '') {
          issues.push({ file, row: row.line, column: labelOf(defs, key), reason: `已审核条目缺少必填项：${labelOf(defs, key)}`, level: 'error' });
        }
      }
      if ((kind === 'guidance' || kind === 'template') && entry.origin === 'official') {
        for (const key of ['sourceLabel', 'sourceLocator']) {
          if (!entry[key]) {
            issues.push({ file, row: row.line, column: labelOf(defs, key), reason: `官方内容缺少必填项：${labelOf(defs, key)}`, level: 'error' });
          }
        }
      }
      if (kind === 'rule' && entry.group === 'clarification' && !entry.whenUnknown) {
        issues.push({ file, row: row.line, column: labelOf(defs, 'whenUnknown'), reason: '追问组已审核规则必须填写「无法确认时」', level: 'error' });
      }
    }

    items.push({ kind, id, status, entry, source: { file, row: row.line }, originalIds });
  }
  return { items, issues };
}

/* ------------------------------------------------------------------ *
 * 稳定指纹
 * ------------------------------------------------------------------ */

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  const obj = value as Record<string, unknown>;
  return '{' + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ':' + stable(obj[k])).join(',') + '}';
}

export function fingerprintOf(doc: { knowledge: unknown[]; rules: unknown[] }): string {
  const byId = (a: unknown, b: unknown) =>
    String((a as { id: string }).id).localeCompare(String((b as { id: string }).id));
  const canonical = {
    knowledge: [...doc.knowledge].sort(byId),
    rules: [...doc.rules].sort(byId),
  };
  return createHash('sha256').update(stable(canonical)).digest('hex');
}

export function hashOf(value: unknown): string {
  return createHash('sha256').update(stable(value)).digest('hex');
}

/* ------------------------------------------------------------------ *
 * 工作目录
 * ------------------------------------------------------------------ */

export function initWorkdir(repoRoot: string, workdir: string): string[] {
  const fields = loadTemplateFields(repoRoot);
  const created: string[] = [];
  for (const sub of ['资料原文', 'approvals', 'gaps', 'imported']) {
    const p = path.join(workdir, sub);
    if (!existsSync(p)) { mkdirSync(p, { recursive: true }); created.push(p); }
  }
  for (const kind of KINDS) {
    const p = path.join(workdir, FILE_OF_KIND[kind]);
    if (!existsSync(p)) {
      writeFileSync(p, stringifyCsv(labelsFor(fields, kind), []), 'utf8');
      created.push(p);
    }
  }
  return created;
}

/* ------------------------------------------------------------------ *
 * 旧表迁移：一律写草稿，不自动标已审核
 * ------------------------------------------------------------------ */

export interface ImportResult {
  rowsByKind: Record<Kind, number>;
  gaps: number;
  idMap: Record<string, string>;
  written: string[];
  note: string;
}

export function importLegacy(opts: {
  repoRoot: string;
  legacyDir: string;
  workdir: string;
  apply?: boolean;
}): ImportResult {
  const fields = loadTemplateFields(opts.repoRoot);
  const loaded = loadLegacyRecords(opts.legacyDir);
  const rowsByKind: Record<Kind, number> = { law: 0, case: 0, guidance: 0, template: 0, rule: 0 };
  const rows: Record<Kind, Record<string, string>[]> = {
    law: [], case: [], guidance: [], template: [], rule: [],
  };
  const idMap: Record<string, string> = {};
  let gaps = 0;

  for (const r of loaded.records) {
    const meta = r.metadata ?? {};
    const common: Record<string, string> = {
      内部编号: r.id,
      审核状态: '草稿',
      审核人: '',
      审核日期: '',
      发布来源: r.sourceLabel || '',
      原文位置: r.sourceProvenance || r.locator || '',
    };
    let kind: Kind;
    let row: Record<string, string>;
    if (r.kind === 'law') {
      kind = 'law';
      row = {
        ...common,
        法规名称: r.title,
        条号: r.locator,
        条文原文: r.sourceText,
        效力状态: reverseEnum(fields.enumMappings, 'effectStatus', String(meta.effectStatus ?? 'unknown')),
        施行日期: String(meta.effectiveFrom ?? ''),
        失效日期: String(meta.effectiveUntil ?? ''),
        适用地区: String(meta.jurisdiction ?? ''),
      };
      if (!r.sourceText) gaps += 1;
    } else if (r.kind === 'case') {
      kind = 'case';
      row = {
        ...common,
        案例标题: r.title,
        原案号: String(meta.originalCaseNo ?? ''),
        原发布编号: String(meta.originalRecordId ?? ''),
        案例类型: reverseEnum(fields.enumMappings, 'caseKind', String(meta.caseKind ?? 'judgment')),
        案例完整原文: r.sourceText,
        基本案情: r.structured.facts ?? '',
        争议焦点: r.structured.issues ?? '',
        处理结果与理由: r.structured.outcome ?? '',
        发布日期: String(meta.publishedOn ?? ''),
        适用地区: String(meta.jurisdiction ?? ''),
        参考限制: String(meta.applicabilityNote ?? ''),
        关键词: (r.keywords ?? []).join('；'),
      };
      if (!r.sourceText) gaps += 1;
    } else if (r.kind === 'guidance' || r.kind === 'template') {
      kind = r.kind;
      row = kind === 'guidance'
        ? {
            ...common, 指引标题: r.title, 适用情况: String(meta.appliesTo ?? ''),
            指引正文: r.sourceText,
            内容性质: reverseEnum(fields.enumMappings, 'origin', String(meta.origin ?? 'team_compiled')),
            依据编号: (meta.basisIds ?? []).join(';'),
          }
        : {
            ...common, 模板标题: r.title, 适用情况: String(meta.appliesTo ?? ''),
            模板正文: r.sourceText,
            内容性质: reverseEnum(fields.enumMappings, 'origin', String(meta.origin ?? 'team_compiled')),
            依据编号: (meta.basisIds ?? []).join(';'),
            填写说明: String(meta.fillNotes ?? ''),
          };
    } else continue;
    rows[kind].push(row);
    rowsByKind[kind] += 1;
    idMap[r.id] = r.id;
  }

  const written: string[] = [];
  if (opts.apply) {
    const outDir = path.join(opts.workdir, 'imported');
    if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
    for (const kind of KINDS) {
      const file = path.join(outDir, FILE_OF_KIND[kind]);
      writeFileSync(file, stringifyCsv(labelsFor(fields, kind), rows[kind]), 'utf8');
      written.push(file);
    }
    const mapFile = path.join(outDir, 'id-map.json');
    writeFileSync(mapFile, JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      note: '旧资料稳定 ID 映射；迁移后一律草稿，不自动标已审核',
      count: Object.keys(idMap).length,
      ids: idMap,
    }, null, 2) + '\n', 'utf8');
    written.push(mapFile);
  }

  return {
    rowsByKind, gaps, idMap, written,
    note: '旧原型规则 global.md / followup.json 是散文式草稿，不自动转成结构化规则行；规则表由队友按模板填写。',
  };
}

/* ------------------------------------------------------------------ *
 * 完整检查
 * ------------------------------------------------------------------ */

export interface CheckOptions {
  workdir: string;
  privateRoot: string;
  repoRoot: string;
  releaseId: string;
  gapList?: SignedGapList;
}

export interface CheckReport {
  ok: boolean;
  issues: Issue[];
  items: MappedItem[];
  reviewedItems: MappedItem[];
  skipped: GapEntry[];
  releaseDoc: { schemaVersion: string; releaseId: string; knowledge: Record<string, unknown>[]; rules: Record<string, unknown>[] } | null;
  fingerprint: string;
  counts: { total: number; reviewed: number; draft: number; retired: number; skipped: number };
}

export function checkWorkdir(opts: CheckOptions): CheckReport {
  const fields = loadTemplateFields(opts.repoRoot);
  const items: MappedItem[] = [];
  let issues: Issue[] = [];

  for (const kind of KINDS) {
    const file = path.join(opts.workdir, FILE_OF_KIND[kind]);
    if (!existsSync(file)) {
      issues.push({ file: FILE_OF_KIND[kind], row: 0, column: '', reason: '缺少维护表，请先运行 init', level: 'error' });
      continue;
    }
    const parsed = parseCsv(readFileSync(file, 'utf8'));
    const mapped = mapSheet({ fields, kind, file: FILE_OF_KIND[kind], privateRoot: opts.privateRoot, parsed });
    items.push(...mapped.items);
    issues.push(...mapped.issues);
  }

  // 重复编号：跨四类资料与规则统一查重
  const seen = new Map<string, MappedItem[]>();
  for (const item of items) {
    if (!item.id) continue;
    const list = seen.get(item.id) ?? [];
    list.push(item);
    seen.set(item.id, list);
  }
  for (const [id, list] of seen) {
    if (list.length > 1) {
      for (const item of list) {
        issues.push({
          file: item.source.file, row: item.source.row, column: '内部编号', level: 'error',
          reason: `编号 ${id} 重复出现 ${list.length} 次（资料与规则也不能撞号）`,
        });
      }
    }
  }

  // 缺项清单：只跳过资料，不跳过规则；被跳过条目的硬问题降为警告
  const skipped: GapEntry[] = [];
  const skippedIds = new Set<string>();
  if (opts.gapList) {
    const gl = opts.gapList;
    if (gl.schemaVersion !== SCHEMA_VERSION) {
      issues.push({ file: 'gaps', row: 0, column: '', reason: '缺项清单版本不匹配', level: 'error' });
    }
    if (gl.releaseId !== opts.releaseId) {
      issues.push({ file: 'gaps', row: 0, column: '', reason: '缺项清单的 releaseId 与本次发布不一致', level: 'error' });
    }
    if (!gl.decidedBy?.trim() || !isIsoDate(gl.decidedOn ?? '')) {
      issues.push({ file: 'gaps', row: 0, column: '', reason: '缺项清单缺少签署人或有效签署日期', level: 'error' });
    }
    for (const g of gl.entries ?? []) {
      if (!g.id || !g.reason?.trim() || !g.decidedBy?.trim() || !isIsoDate(g.decidedOn ?? '')) {
        issues.push({ file: 'gaps', row: 0, column: '', reason: `缺项条目 ${g.id || '(空)'} 缺少原因或签署信息`, level: 'error' });
        continue;
      }
      const records = seen.get(g.id);
      if (!records || records.length === 0) {
        issues.push({ file: 'gaps', row: 0, column: '', reason: `缺项条目 ${g.id} 不在维护表中`, level: 'error' });
        continue;
      }
      // R7：核对 seen 中实际记录的类型，任何真实 rule 都禁止靠缺项清单跳过；
      // 不能把规则条目写成 kind=law 来绕过（旧逻辑只信 g.kind 导致可跳过停止规则）
      const actual = records[0];
      if (!actual) continue;
      if (records.some((r) => r.kind === 'rule')) {
        issues.push({ file: 'gaps', row: 0, column: '', reason: `不允许用缺项清单跳过规则 ${g.id}`, level: 'error' });
        continue;
      }
      // R7：缺口声明的 kind 必须与实际记录类型一致，否则明确报错
      if (g.kind !== actual.kind) {
        issues.push({
          file: 'gaps', row: 0, column: '',
          reason: `缺项条目 ${g.id} 声明的 kind=${g.kind} 与实际记录类型 ${actual.kind} 不符，拒绝跳过`,
          level: 'error',
        });
        continue;
      }
      skipped.push(g);
      skippedIds.add(g.id);
    }
  }
  if (skippedIds.size) {
    issues = issues.map((it) => {
      const item = items.find((x) => x.source.file === it.file && x.source.row === it.row);
      return item && skippedIds.has(item.id) ? { ...it, level: 'warning' as const } : it;
    });
  }

  const reviewedItems = items.filter((it) => it.status === 'reviewed' && !skippedIds.has(it.id));
  const knowledge = reviewedItems.filter((it) => it.kind !== 'rule');
  const rules = reviewedItems.filter((it) => it.kind === 'rule');

  if (knowledge.length === 0) {
    issues.push({ file: '', row: 0, column: '', reason: '正式发布包至少需要一条已审核资料', level: 'error' });
  }
  if (rules.length === 0) {
    issues.push({ file: '', row: 0, column: '', reason: '正式发布包至少需要一条已审核规则', level: 'error' });
  }

  const knowledgeIds = new Set(knowledge.map((it) => it.id));
  for (const it of reviewedItems) {
    const basis = Array.isArray(it.entry.basisIds) ? it.entry.basisIds as string[] : [];
    for (const b of basis) {
      if (!knowledgeIds.has(b)) {
        issues.push({
          file: it.source.file, row: it.source.row, column: '依据编号', level: 'error',
          reason: `依据 ${b} 不存在或不在本次已审核发布范围内`,
        });
      }
    }
  }

  const releaseDoc = {
    schemaVersion: SCHEMA_VERSION,
    releaseId: opts.releaseId,
    knowledge: knowledge.map((it) => it.entry),
    rules: rules.map((it) => it.entry),
  };
  try {
    loadReleaseDocument(releaseDoc);
  } catch (err) {
    issues.push({ file: '', row: 0, column: '', level: 'error', reason: `发布包结构校验未通过：${(err as Error).message}` });
  }

  const ok = issues.every((it) => it.level !== 'error');
  return {
    ok,
    issues,
    items,
    reviewedItems,
    skipped,
    releaseDoc: ok ? releaseDoc : null,
    fingerprint: fingerprintOf(releaseDoc),
    counts: {
      total: items.length,
      reviewed: reviewedItems.length,
      draft: items.filter((it) => it.status === 'draft').length,
      retired: items.filter((it) => it.status === 'retired').length,
      skipped: skipped.length,
    },
  };
}

/* ------------------------------------------------------------------ *
 * 受控审核记录
 * ------------------------------------------------------------------ */

export interface ApprovalRecord {
  schemaVersion: '1.0';
  releaseId: string;
  fingerprint: string;
  reviewer: string;
  reviewedOn: string;
  counts: CheckReport['counts'];
  gapListHash: string | null;
  confirmedPhrase: string;
  approvedAt: string;
}

export function approvalPath(workdir: string, releaseId: string): string {
  return path.join(workdir, 'approvals', `${releaseId}.approval.json`);
}

export function gapListHash(gl: SignedGapList | undefined): string | null {
  return gl ? hashOf(gl) : null;
}

export function approveRelease(opts: CheckOptions & {
  reviewer: string;
  reviewedOn: string;
  confirm: string;
  replace?: boolean;
  replaceConfirm?: string;
}): { file: string; record: ApprovalRecord } {
  if (opts.confirm !== CONFIRM_PHRASE) {
    throw new Error(`审核确认短语必须为「${CONFIRM_PHRASE}」，未生成审核记录`);
  }
  if (!opts.reviewer?.trim()) throw new Error('审核人不能为空');
  if (!isIsoDate(opts.reviewedOn ?? '')) throw new Error('审核日期必须是有效 YYYY-MM-DD，不能填导入日期');

  const report = checkWorkdir(opts);
  if (!report.ok) {
    const first = report.issues.filter((i) => i.level === 'error').slice(0, 5)
      .map((i) => `${i.file}:${i.row} ${i.column} ${i.reason}`).join('；');
    throw new Error(`检查未通过，拒绝审核：${first}`);
  }
  const file = approvalPath(opts.workdir, opts.releaseId);
  if (existsSync(file) && !opts.replace) {
    throw new Error('审核记录已存在；内容变更请用新的 releaseId，撤销原审核须显式 --replace');
  }
  if (opts.replace && opts.replaceConfirm !== REPLACE_PHRASE) {
    throw new Error(`撤销原审核必须提供确认短语「${REPLACE_PHRASE}」`);
  }
  const record: ApprovalRecord = {
    schemaVersion: SCHEMA_VERSION,
    releaseId: opts.releaseId,
    fingerprint: report.fingerprint,
    reviewer: opts.reviewer.trim(),
    reviewedOn: opts.reviewedOn,
    counts: report.counts,
    gapListHash: gapListHash(opts.gapList),
    confirmedPhrase: opts.confirm,
    approvedAt: new Date().toISOString(),
  };
  const dir = path.dirname(file);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(record, null, 2) + '\n', 'utf8');
  return { file, record };
}

export function readApproval(workdir: string, releaseId: string): ApprovalRecord {
  const file = approvalPath(workdir, releaseId);
  if (!existsSync(file)) throw new Error(`缺少受控审核记录：${file}`);
  return JSON.parse(readFileSync(file, 'utf8')) as ApprovalRecord;
}

/* ------------------------------------------------------------------ *
 * 原子发布 / 回退 / 退役候选
 * ------------------------------------------------------------------ */

export interface Manifest {
  schemaVersion: '1.0';
  releaseId: string;
  fingerprint: string;
  counts: CheckReport['counts'];
  createdAt: string;
  gapListHash: string | null;
  approvalRef: string;
  reviewer: string;
  reviewedOn: string;
}

export interface PublishResult {
  releaseId: string;
  fingerprint: string;
  dir: string;
  previous: string | null;
  reused: boolean;
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

function readCurrent(releasesDir: string): string | null {
  const file = path.join(releasesDir, 'current.json');
  if (!existsSync(file)) return null;
  const cur = readJson<{ releaseId?: string }>(file);
  return cur.releaseId ?? null;
}

function writeCurrent(releasesDir: string, releaseId: string, previous: string | null): void {
  const tmp = path.join(releasesDir, `.current.tmp-${randomUUID()}`);
  writeFileSync(tmp, JSON.stringify({
    schemaVersion: SCHEMA_VERSION,
    releaseId,
    previous,
    updatedAt: new Date().toISOString(),
  }, null, 2) + '\n', 'utf8');
  renameSync(tmp, path.join(releasesDir, 'current.json'));
}

export function publishRelease(opts: CheckOptions & {
  releasesDir: string;
  gapListPath?: string;
}): PublishResult {
  const gapList: SignedGapList | undefined = opts.gapListPath
    ? readJson<SignedGapList>(opts.gapListPath)
    : opts.gapList;
  const checkOpts: CheckOptions = { ...opts, gapList };
  const report = checkWorkdir(checkOpts);
  if (!report.ok || !report.releaseDoc) {
    const first = report.issues.filter((i) => i.level === 'error').slice(0, 5)
      .map((i) => `${i.file}:${i.row} ${i.column} ${i.reason}`).join('；');
    throw new Error(`发布前检查未通过：${first}`);
  }

  const approval = readApproval(opts.workdir, opts.releaseId);
  if (approval.releaseId !== opts.releaseId) throw new Error('审核记录的 releaseId 不一致');
  if (approval.fingerprint !== report.fingerprint) {
    throw new Error('审核后内容已变更（内容指纹不匹配），必须重新审核，不得直接发布');
  }
  if (approval.confirmedPhrase !== CONFIRM_PHRASE) throw new Error('审核记录缺少人工确认短语');
  if (!approval.reviewer?.trim() || !isIsoDate(approval.reviewedOn)) throw new Error('审核记录缺审核人或有效日期');
  if (approval.gapListHash !== gapListHash(gapList)) {
    throw new Error('审核记录与本次缺项清单不一致；清单变更必须重新审核');
  }

  if (!existsSync(opts.releasesDir)) mkdirSync(opts.releasesDir, { recursive: true });
  const target = path.join(opts.releasesDir, opts.releaseId);
  if (existsSync(target)) {
    const existing = readJson<Manifest>(path.join(target, 'manifest.json'));
    if (existing.fingerprint !== report.fingerprint) {
      throw new Error(`相同 releaseId ${opts.releaseId} 已有不同内容，禁止换内容发布`);
    }
    const previous = readCurrent(opts.releasesDir);
    writeCurrent(opts.releasesDir, opts.releaseId, previous);
    return { releaseId: opts.releaseId, fingerprint: report.fingerprint, dir: target, previous, reused: true };
  }

  const lock = path.join(opts.releasesDir, '.publish.lock');
  let fd: number;
  try {
    fd = openSync(lock, 'wx');
  } catch {
    throw new Error('另一个发布正在进行（.publish.lock 存在）；确认无进程后手动清理该锁文件');
  }
  const tmp = path.join(opts.releasesDir, `.tmp-${randomUUID()}`);
  const previous = readCurrent(opts.releasesDir);
  try {
    mkdirSync(tmp, { recursive: true });
    writeFileSync(path.join(tmp, 'release.json'), JSON.stringify(report.releaseDoc, null, 2) + '\n', 'utf8');
    if (gapList) writeFileSync(path.join(tmp, 'gaps.json'), JSON.stringify(gapList, null, 2) + '\n', 'utf8');
    writeFileSync(path.join(tmp, 'approval.json'), JSON.stringify(approval, null, 2) + '\n', 'utf8');

    // 读回校验：临时目录里的发布文档必须能独立通过 B3 的结构检查
    const readBack = readJson<{ schemaVersion: string; releaseId: string; knowledge: unknown[]; rules: unknown[] }>(
      path.join(tmp, 'release.json'),
    );
    loadReleaseDocument(readBack);
    const readBackFingerprint = fingerprintOf(readBack);
    if (readBackFingerprint !== report.fingerprint) {
      throw new Error('临时目录内容指纹与检查时不一致，发布中止');
    }

    const manifest: Manifest = {
      schemaVersion: SCHEMA_VERSION,
      releaseId: opts.releaseId,
      fingerprint: report.fingerprint,
      counts: report.counts,
      createdAt: new Date().toISOString(),
      gapListHash: gapListHash(gapList),
      approvalRef: 'approval.json',
      reviewer: approval.reviewer,
      reviewedOn: approval.reviewedOn,
    };
    writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    // 同一文件系统内原子切换；失败时旧版本与 current.json 均保持原样
    renameSync(tmp, target);
    writeCurrent(opts.releasesDir, opts.releaseId, previous);
    return { releaseId: opts.releaseId, fingerprint: report.fingerprint, dir: target, previous, reused: false };
  } catch (err) {
    if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
    throw err;
  } finally {
    closeSync(fd);
    if (existsSync(lock)) rmSync(lock, { force: true });
  }
}

export interface RollbackResult { from: string | null; to: string; dir: string }

export function rollbackRelease(releasesDir: string, to: string): RollbackResult {
  const dir = path.join(releasesDir, to);
  if (!existsSync(path.join(dir, 'manifest.json'))) throw new Error(`发布版本 ${to} 不存在，无法回退`);
  const from = readCurrent(releasesDir);
  writeCurrent(releasesDir, to, from);
  return { from, to, dir };
}

export interface ReleaseSummary { releaseId: string; fingerprint: string; createdAt: string }

export function listReleases(releasesDir: string): { current: string | null; releases: ReleaseSummary[] } {
  const current = readCurrent(releasesDir);
  const releases: ReleaseSummary[] = [];
  if (!existsSync(releasesDir)) return { current, releases };
  for (const name of readdirSync(releasesDir)) {
    const manifestFile = path.join(releasesDir, name, 'manifest.json');
    if (!existsSync(manifestFile)) continue;
    const m = readJson<Manifest>(manifestFile);
    releases.push({ releaseId: m.releaseId, fingerprint: m.fingerprint, createdAt: m.createdAt });
  }
  return { current, releases };
}

/** 只列候选，不删除任何文件：退役涉及删除，按用户纪律必须人工确认后另行处理 */
export function retireCandidates(releasesDir: string, olderThanHours: number, now = Date.now()): {
  current: string | null;
  candidates: { releaseId: string; ageHours: number; reason: string }[];
} {
  const { current, releases } = listReleases(releasesDir);
  const candidates = releases
    .filter((r) => r.releaseId !== current)
    .map((r) => ({
      releaseId: r.releaseId,
      ageHours: Math.floor((now - Date.parse(r.createdAt)) / 3_600_000),
      reason: '',
    }))
    .filter((r) => r.ageHours >= olderThanHours)
    .map((r) => ({ ...r, reason: `非 current 且已超过 ${olderThanHours} 小时；本工具不删除，请确认无存活任务引用后人工清理` }));
  return { current, candidates };
}
