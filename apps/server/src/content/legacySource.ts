/**
 * B1：旧 JS 资料适配器（按 1b4571e 的 C1 修订重做）。
 *
 * 只读 demo/data/*.js 六个文件，在 node:vm 沙箱里执行（它们只是 window.X = {...}），
 * 完全不加载 demo/index.html、不依赖 DOM、不引入浏览器全局。dir 可由调用方指定，
 * 因此可以把数据文件复制到没有任何 HTML 的临时目录后照常加载。
 *
 * C1 硬约束：**不把 facts / issues / outcome 拼成 sourceText**。
 * 实测旧维护表没有「案例完整原文」列，旧 JS 的 b / f / r 只是基本案情、争议焦点、
 * 裁判要旨或解纷要旨，属于分段内容，篇幅长也不证明是原文。因此三层案例的
 * sourceText 一律留空并登记缺项，结构化内容放进 structured 只参与索引；
 * 待 B6 补录「案例完整原文」列并经审核后，才可能成为可引用结果。
 *
 * 法条 t 是完整条文、指引/模板的 content 是团队整理的完整内容，这两类可直接作原文。
 */

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createContext, runInContext } from 'node:vm';
import { CATEGORIES } from './categories.js';
import type {
  ContentRecord, ContentKind, Layer, LegacyLoadResult, GapSummary, EffectStatus,
} from './types.js';

const FILES = ['laws', 'cases', 'typical', 'mediation', 'guide', 'template'] as const;
type FileKey = (typeof FILES)[number];

const GLOBAL_OF: Record<FileKey, string> = {
  laws: 'LAWS', cases: 'CASES', typical: 'TYPICAL',
  mediation: 'MEDIATION', guide: 'GUIDE', template: 'TEMPLATE',
};

const PREFIX: Record<Layer, string> = {
  law: 'law', reference: 'ref', typical: 'typ',
  mediation: 'med', guide: 'guide', template: 'tpl',
};

/** 缺完整原文的标记，写进 gaps 与缺项清单，不与「正文为空」混淆 */
export const GAP_FULL_TEXT = 'sourceText（缺独立完整原文）';

export interface LegacyData {
  LAWS?: Record<string, Record<string, unknown>>;
  CASES?: Record<string, unknown>[];
  TYPICAL?: Record<string, unknown>[];
  MEDIATION?: Record<string, unknown>[];
  GUIDE?: Record<string, Record<string, unknown>>;
  TEMPLATE?: Record<string, unknown>;
}

/** 在隔离沙箱里执行旧 JS，取回 window 上挂的全局变量 */
export function readLegacyDir(dir: string): { data: LegacyData; missingFiles: string[] } {
  const sandbox: Record<string, unknown> = { console, JSON, Math, Object, Array, String, Number, Date };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  createContext(sandbox);

  const missingFiles: string[] = [];
  for (const key of FILES) {
    const file = path.join(dir, `${key}.js`);
    if (!existsSync(file)) { missingFiles.push(`${key}.js`); continue; }
    const code = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    runInContext(code, sandbox, { filename: file, timeout: 2_000 });
  }

  const data: LegacyData = {};
  for (const key of FILES) data[GLOBAL_OF[key] as keyof LegacyData] = sandbox[GLOBAL_OF[key]] as never;
  return { data, missingFiles };
}

const str = (v: unknown): string => (v == null ? '' : String(v)).trim();
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);

function hash(...parts: string[]): string {
  return createHash('sha1').update(parts.join('\u0001')).digest('hex').slice(0, 16);
}

function makeExcerpt(text: string, max = 160): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean || '（暂无可展示片段）';
  const head = clean.slice(0, max);
  const cut = Math.max(head.lastIndexOf('。'), head.lastIndexOf('；'), head.lastIndexOf('！'), head.lastIndexOf('？'));
  return (cut > max * 0.5 ? head.slice(0, cut + 1) : head) + '…';
}

function effectStatus(v: unknown): EffectStatus {
  const s = str(v);
  if (s.includes('现行') || s === '有效') return 'current';
  if (s.includes('尚未') || s.includes('未生效')) return 'not_yet_effective';
  if (s.includes('废止') || s.includes('失效')) return 'repealed';
  return 'unknown';
}

interface Draft {
  id: string;
  layer: Layer;
  signature: string;
  record: Omit<ContentRecord, 'gaps'>;
}

/** 相对 tool Result 的必填项检查；缺什么记什么，不填假值 */
function findGaps(r: Omit<ContentRecord, 'gaps'>): string[] {
  const gaps: string[] = [];
  for (const [k, v] of [['title', r.title], ['locator', r.locator], ['excerpt', r.excerpt]] as const) {
    if (!v) gaps.push(k);
  }
  if (r.kind === 'law' || r.kind === 'case') {
    if (!r.sourceText) gaps.push(r.kind === 'case' ? GAP_FULL_TEXT : 'sourceText');
  }
  if (r.kind === 'law') {
    if (!r.metadata.effectStatus) gaps.push('metadata.effectStatus');
    if (!r.metadata.effectiveFrom) gaps.push('metadata.effectiveFrom');
    if (!r.metadata.jurisdiction) gaps.push('metadata.jurisdiction');
  }
  if (r.kind === 'case' && !r.metadata.originalCaseNo && !r.metadata.originalRecordId) {
    gaps.push('originalCaseNo/originalRecordId');
  }
  // 迁移资料一律 draft：距可审核还差审核人、审核日期
  gaps.push('reviewedBy', 'reviewedOn');
  return gaps;
}

function draftOf(
  kind: ContentKind, layer: Layer, idKey: string, signature: string,
  fields: Omit<ContentRecord, 'id' | 'kind' | 'layer' | 'status' | 'gaps'>,
): Draft {
  return {
    id: `${PREFIX[layer]}:${idKey}`,
    layer,
    signature,
    record: { id: '', kind, layer, status: 'draft', ...fields },
  };
}

/** 案例层的结构化文本只进索引，绝不写回 sourceText */
function caseStructured(facts: string, issues: string, outcome: string) {
  return { facts: facts || undefined, issues: issues || undefined, outcome: outcome || undefined };
}

export function loadLegacyRecords(dir: string): LegacyLoadResult {
  const { data, missingFiles } = readLegacyDir(dir);
  const drafts: Draft[] = [];

  // ---- 1. 法条：key 即内部编号（M288…）；t 是完整条文原文 ----
  const laws = data.LAWS ?? {};
  for (const [key, raw] of Object.entries(laws)) {
    const lawName = str(raw.n), articleNo = str(raw.a), text = str(raw.t);
    const title = `${lawName} ${articleNo}`.trim() || key;
    drafts.push(draftOf('law', 'law', key, [key, lawName, articleNo, text].join('|'), {
      title,
      locator: articleNo || key,
      sourceLabel: '国家法律法规数据库（旧表来源字段，待核）',
      sourceText: text,
      excerpt: makeExcerpt(text),
      structured: {},
      keywords: [lawName, articleNo, str(raw.cat)].filter(Boolean),
      metadata: {
        effectStatus: effectStatus(raw.eff),
        // 补录前这两项为空，findGaps 会如实登记；不编造
        effectiveFrom: str(raw.effFrom) || undefined,
        jurisdiction: str(raw.jur) || undefined,
        origin: 'official',
      },
      sourceProvenance: str(raw.dateSrc) || undefined,
    }));
  }

  // ---- 2. 参考案例：id 是入库编号；b/f/r 只作结构化内容 ----
  for (const raw of data.CASES ?? []) {
    const recordId = str(raw.id), title = str(raw.t), locator = str(raw.no) || recordId;
    const facts = str(raw.b), issues = str(raw.f), outcome = str(raw.r);
    const signature = [recordId, title, str(raw.no), str(raw.c), str(raw.ct), str(raw.d), facts, issues, outcome].join('|');
    drafts.push(draftOf('case', 'reference', recordId || hash(signature), signature, {
      title: title || '（无标题）',
      locator: locator || '（未标注案号）',
      sourceLabel: str(raw.src) || '人民法院案例库 参考案例',
      // C1：只认独立的完整原文列 full，绝不拿 b/f/r 拼造
      sourceText: str(raw.full),
      excerpt: makeExcerpt(str(raw.full) || facts || issues || outcome),
      structured: caseStructured(facts, issues, outcome),
      sourceProvenance: str(raw.srcLoc) || undefined,
      keywords: arr(raw.k),
      metadata: {
        caseKind: 'judgment',
        originalRecordId: recordId || undefined,
        originalCaseNo: str(raw.no) || undefined,
        publishedOn: /^\d{4}-\d{2}-\d{2}$/.test(str(raw.d)) ? str(raw.d) : undefined,
        origin: 'official',
      },
    }));
  }

  // ---- 3. 典型案例：仅 25 条有编号；b/r 只作结构化内容 ----
  for (const raw of data.TYPICAL ?? []) {
    const no = str(raw.no), nt = str(raw.nt);
    const title = str(raw.t);
    const facts = str(raw.b), outcome = str(raw.r);
    const signature = [title, no, nt, str(raw.src), str(raw.cause), str(raw.d), facts, outcome].join('|');
    const key = no ? `no:${no}` : `h:${hash(signature)}`;
    drafts.push(draftOf('case', 'typical', key, signature, {
      title: title || '（无标题）',
      locator: no ? `${nt || '编号'}：${no}` : '（发布稿未附案号，以发布批次与标题标识）',
      sourceLabel: str(raw.src) || '最高人民法院典型案例',
      sourceText: str(raw.full),
      excerpt: makeExcerpt(str(raw.full) || facts || outcome),
      structured: caseStructured(facts, '', outcome),
      sourceProvenance: str(raw.srcLoc) || undefined,
      keywords: arr(raw.k),
      metadata: {
        caseKind: 'typical',
        originalCaseNo: nt === '案号' ? no || undefined : undefined,
        originalRecordId: nt === '入库编号' ? no || undefined : undefined,
        publishedOn: /^\d{4}-\d{2}-\d{2}$/.test(str(raw.d)) ? str(raw.d) : undefined,
        origin: 'official',
      },
    }));
  }

  // ---- 4. 调解案例：929 条全无原案号且有同名标题；f 只是解纷要旨 ----
  for (const raw of data.MEDIATION ?? []) {
    const title = str(raw.t), court = str(raw.ct), day = str(raw.d), gist = str(raw.f);
    const signature = [title, str(raw.c), court, day, gist].join('|');
    drafts.push(draftOf('case', 'mediation', `h:${hash(signature)}`, signature, {
      title: title || '（无标题）',
      locator: ['人民法院多元解纷案例库', court, day].filter(Boolean).join(' / ') || '（未标注来源定位）',
      sourceLabel: '人民法院多元解纷案例库',
      sourceText: str(raw.full),
      excerpt: makeExcerpt(str(raw.full) || gist),
      structured: caseStructured('', '', gist),
      sourceProvenance: str(raw.srcLoc) || undefined,
      keywords: arr(raw.k),
      metadata: {
        caseKind: 'mediation',
        publishedOn: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined,
        origin: 'official',
      },
    }));
  }

  // ---- 5. 调解指引：团队整理的完整内容可作原文；不伪造发布机关 ----
  const guide = data.GUIDE ?? {};
  for (const [slug, raw] of Object.entries(guide)) {
    const label = CATEGORIES[slug]?.name ?? slug;
    const sect = (k: string): string => {
      const v = raw[k];
      if (!Array.isArray(v)) return '';
      return v.map((x) => {
        if (typeof x === 'string') return x;
        const o = x as Record<string, unknown>;
        return [o.lv, o.name, o.who, o.body, o.t].map(str).filter(Boolean).join(' ');
      }).filter(Boolean).map((x, i) => `${i + 1}. ${x}`).join('\n');
    };
    const body = [
      ['争点清单', sect('issues')], ['判断逻辑', sect('logic')],
      ['三档方案', sect('plans')], ['调解话术', sect('talk')],
      ['风险提示', sect('risk')], ['协议要点', sect('agreeHeads')],
    ].filter(([, v]) => v).map(([k, v]) => `${k}\n${v}`).join('\n\n');
    drafts.push(draftOf('guidance', 'guide', slug, [slug, body].join('|'), {
      title: `调解指引 · ${label}`,
      // C1：团队整理资料用内部 ID 定位，B3 正式发布包时改为 releaseId + 内部 ID
      locator: `团队资料/guide:${slug}`,
      sourceLabel: '团队整理资料（本地发布包，未审核）',
      sourceText: body,
      excerpt: makeExcerpt(body),
      structured: {},
      keywords: [label, ...(CATEGORIES[slug]?.strong ?? [])],
      metadata: { origin: 'team_compiled', appliesTo: label },
    }));
  }

  // ---- 6. 文书模板：content 原样进 sourceText，fillNotes 单独保留 ----
  const tpl = data.TEMPLATE ?? {};
  const tplSections: [string, string, unknown][] = [
    ['report', '七段报告结构', tpl.report],
    ['agree', '人民调解协议书骨架', tpl.agree],
    ['jc', '司法确认提示', tpl.jc],
  ];
  for (const [key, label, value] of tplSections) {
    if (!value) continue;
    const body = flattenTemplate(value);
    drafts.push(draftOf('template', 'template', key, [key, body].join('|'), {
      title: `文书模板 · ${label}`,
      locator: `团队资料/tpl:${key}`,
      sourceLabel: '团队整理资料（本地发布包，未审核）',
      sourceText: body,
      excerpt: makeExcerpt(body),
      structured: {},
      keywords: [label, '模板', '调解协议', '司法确认'],
      metadata: {
        origin: 'team_compiled',
        appliesTo: '人民调解文书通用',
        fillNotes: '条款与当事人信息由调解员据实填写，不得预先替当事人作出意思表示。',
      },
    }));
  }

  // ---- 7. ID 去重与撞号处理 ----
  const byId = new Map<string, Draft[]>();
  for (const d of drafts) {
    const list = byId.get(d.id) ?? [];
    list.push(d);
    byId.set(d.id, list);
  }
  const records: ContentRecord[] = [];
  let idCollisions = 0;
  const idCollisionSamples: string[] = [];
  for (const [id, group] of byId) {
    const uniqueSignatures = new Set(group.map((d) => d.signature));
    const first = group[0];
    if (!first) continue;
    if (group.length === 1 || uniqueSignatures.size === 1) {
      records.push({ ...first.record, id, gaps: findGaps(first.record) });
      continue;
    }
    const seen = new Set<string>();
    for (const d of group) {
      const finalId = `${id}#${hash(d.signature)}`;
      if (seen.has(finalId)) { idCollisions++; if (idCollisionSamples.length < 5) idCollisionSamples.push(finalId); continue; }
      seen.add(finalId);
      records.push({ ...d.record, id: finalId, gaps: findGaps(d.record) });
    }
  }
  records.sort((a, b) => a.id.localeCompare(b.id));

  // ---- 8. 缺项汇总 ----
  const byLayer: Record<string, number> = {};
  const byField: Record<string, number> = {};
  for (const r of records) {
    if (r.gaps.length) byLayer[r.layer] = (byLayer[r.layer] ?? 0) + 1;
    for (const g of r.gaps) byField[g] = (byField[g] ?? 0) + 1;
  }
  const gaps: GapSummary = {
    total: records.filter((r) => r.gaps.length > 0).length,
    byLayer, byField, idCollisions, idCollisionSamples,
  };
  const layerCounts: Record<Layer, number> = {
    law: Object.keys(laws).length,
    reference: (data.CASES ?? []).length,
    typical: (data.TYPICAL ?? []).length,
    mediation: (data.MEDIATION ?? []).length,
    guide: Object.keys(guide).length,
    template: tplSections.filter(([, , v]) => !!v).length,
  };
  return { records, gaps, layerCounts, missingFiles };
}

function flattenTemplate(value: unknown, depth = 0): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((v) => flattenTemplate(v, depth + 1)).filter(Boolean).join(depth === 0 ? '\n' : ' ');
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${k}：${flattenTemplate(v, depth + 1)}`)
      .filter((s) => !s.endsWith('：'))
      .join('\n');
  }
  return '';
}
