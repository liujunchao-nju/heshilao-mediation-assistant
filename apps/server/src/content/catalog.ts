/**
 * B1：资料目录与确定性全文检索。
 *
 * 与旧引擎的区别：不做「先判 16 类、再按类取数」的短路。任何查询都进入统一检索，
 * 16 类词表只用于查询扩展，命中哪类不影响是否执行检索；不在 16 类的查询照常返回
 * 字面相关结果或 coverage=none，绝不提前拒答、绝不抛模型错误。
 *
 * 索引只用于找候选；sourceText 始终返回完整正文，excerpt 才是可裁剪片段。
 */

import { CATEGORIES, COLLOQUIAL_ALIASES, STOP_CHARS } from '../content/categories.js';
import type { ContentRecord, ContentKind } from '../content/types.js';

export interface SearchHit {
  record: ContentRecord;
  score: number;
  matched: string[];
}

export interface SearchOptions {
  kinds?: ContentKind[];
  limit?: number;
  /** strict=true 时过滤掉缺必填字段、无法组成合法 tool Result 的记录 */
  strict?: boolean;
}

export interface SearchOutcome {
  hits: SearchHit[];
  /** 因缺必填字段被 strict 过滤的记录数，如实计入 message */
  dropped: number;
  categories: string[];
  expandedTerms: string[];
}

const norm = (s: string): string => s.replace(STOP_CHARS, '').toLowerCase();

function bigrams(s: string): string[] {
  const t = norm(s);
  if (!t) return [];
  if (t.length === 1) return [t];
  const out: string[] = [];
  for (let i = 0; i < t.length - 1; i += 1) out.push(t.slice(i, i + 2));
  return out;
}

/** 查询改写：口语别名 + 16 类同义词扩展。不产生结论，只给检索多几个入口词。 */
export function rewriteQuery(query: string): {
  base: string[];
  expansions: string[];
  categories: string[];
} {
  const raw = String(query || '');
  const base = bigrams(raw);
  const expansions: string[] = [];
  const categories: string[] = [];

  for (const [alias, words] of Object.entries(COLLOQUIAL_ALIASES)) {
    if (raw.includes(alias)) expansions.push(...words);
  }
  for (const [slug, lex] of Object.entries(CATEGORIES)) {
    const hit = lex.strong.find((w) => raw.includes(w));
    if (!hit) continue;
    categories.push(slug);
    expansions.push(lex.name, ...lex.strong.filter((w) => w !== hit).slice(0, 3));
  }
  // 去重，保持确定性
  return { base, expansions: [...new Set(expansions)], categories: [...new Set(categories)] };
}

interface IndexEntry {
  record: ContentRecord;
  title: Set<string>;
  keywords: Set<string>;
  excerpt: Set<string>;
  body: Set<string>;
  /** 结构化分段内容（facts/issues/outcome）只参与索引，不冒充原文 */
  structured: Set<string>;
  titleNorm: string;
  keywordsNorm: string;
  bodyNorm: string;
  structuredNorm: string;
  length: number;
}

/** 正文只取前 1500 字建索引（sourceText 仍完整返回），避免 6 MB 语料把内存撑爆。 */
const INDEX_BODY_LIMIT = 1500;

/**
 * 最低命中分。中文 bigram 检索对完全无关的查询也会产生 1~2 个偶然共现，
 * 实测完整语料上：无关查询最高 4.48，真实相关 13.5~32.6。取 8 可稳定切开，
 * 低于该分一律视为「未命中」，返回 coverage=none 而不是拿噪声凑数。
 * 这是检索阈值，不是法律判断；召回质量仍须 B6 后由法学院队友用代表样例核定。
 */
export const MIN_HIT_SCORE = 8;

export class Catalog {
  private readonly entries: IndexEntry[];

  constructor(records: ContentRecord[]) {
    this.entries = records.map((record) => {
      const body = record.sourceText.slice(0, INDEX_BODY_LIMIT);
      // C1 允许结构化内容用于检索，但检索命中不等于取得了可引用的完整原文
      const structured = [record.structured.facts, record.structured.issues, record.structured.outcome]
        .filter(Boolean).join('\n').slice(0, INDEX_BODY_LIMIT);
      return {
        record,
        title: new Set(bigrams(record.title)),
        keywords: new Set(bigrams([record.keywords.join(''), record.locator].join(''))),
        excerpt: new Set(bigrams(record.excerpt)),
        body: new Set(bigrams(body)),
        structured: new Set(bigrams(structured)),
        titleNorm: norm(record.title),
        keywordsNorm: norm(record.keywords.join('')),
        bodyNorm: norm(body),
        structuredNorm: norm(structured),
        length: body.length + structured.length,
      };
    });
  }

  get size(): number { return this.entries.length; }

  search(query: string, opts: SearchOptions = {}): SearchOutcome {
    const { base, expansions, categories } = rewriteQuery(query);
    const kinds = opts.kinds?.length ? new Set(opts.kinds) : null;
    const limit = opts.limit ?? 4;
    const strict = opts.strict !== false;
    const qNorm = norm(query);
    const expBigrams = expansions.flatMap((w) => bigrams(w));

    let dropped = 0;
    const scored: SearchHit[] = [];
    for (const e of this.entries) {
      if (kinds && !kinds.has(e.record.kind)) continue;
      // strict：缺 tool Result 必填字段的迁移记录不进入结果，但计数如实上报
      if (strict && !isPublishable(e.record)) { dropped += 1; continue; }

      let score = 0;
      const matched = new Set<string>();
      for (const term of base) {
        let w = 0;
        if (e.title.has(term)) w += 6;
        if (e.keywords.has(term)) w += 4;
        if (e.excerpt.has(term)) w += 2;
        if (e.body.has(term)) w += 1;
        if (e.structured.has(term)) w += 1;
        if (w > 0) { score += w; matched.add(term); }
      }
      for (const term of expBigrams) {
        let w = 0;
        if (e.title.has(term)) w += 1.2;
        if (e.keywords.has(term)) w += 0.8;
        if (e.body.has(term)) w += 0.2;
        if (e.structured.has(term)) w += 0.2;
        if (w > 0) { score += w; matched.add(term); }
      }
      if (qNorm.length >= 2) {
        if (e.titleNorm.includes(qNorm)) score += 24;
        else if (e.keywordsNorm.includes(qNorm)) score += 10;
        else if (e.bodyNorm.includes(qNorm) || e.structuredNorm.includes(qNorm)) score += 5;
      }
      // 长正文抑制，避免长文霸榜；不影响是否命中
      score = score / Math.sqrt(1 + e.length / 800);
      if (score >= MIN_HIT_SCORE && matched.size > 0) {
        scored.push({ record: e.record, score, matched: [...matched].slice(0, 8) });
      }
    }

    scored.sort((a, b) => (b.score - a.score) || a.record.id.localeCompare(b.record.id));
    return { hits: scored.slice(0, limit), dropped, categories, expandedTerms: expansions };
  }
}

/** tool Result 对 law/case 的硬要求；缺一即不能作为可引用结果返回 */
export function isPublishable(r: ContentRecord): boolean {
  if (!r.id || !r.title || !r.locator || !r.excerpt) return false;
  if ((r.kind === 'law' || r.kind === 'case') && !r.sourceText) return false;
  if (r.kind === 'law') {
    const m = r.metadata;
    if (!m.effectStatus || !m.effectiveFrom || !m.jurisdiction) return false;
  }
  return true;
}
