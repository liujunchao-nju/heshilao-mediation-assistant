/**
 * B4：把发布包接到 B1 的检索目录上（新版检索工具接线）。
 *
 * 纪律：检索只在**同一 release** 内进行。整库里的资料不会因为存在于磁盘上
 * 就自动成为可引用依据；模型检索到什么，后台才登记什么，引用校验再按
 * 本任务实际取得的材料放行。
 */

import { Catalog } from './catalog.js';
import { buildToolResult, type ToolResult } from '../tools/toolResult.js';
import type { ContentKind, ContentRecord } from './types.js';
import type { ReleaseBundle, ReleasedKnowledge } from './release.js';
import type { Material, ToolPort, ToolRequest } from '../ports.js';

const LAYER_OF_KIND: Record<string, ContentRecord['layer']> = {
  law: 'law',
  case: 'reference',
  guidance: 'guide',
  template: 'template',
};

export function toContentRecords(bundle: ReleaseBundle): ContentRecord[] {
  return bundle.knowledge.map((k) => toContentRecord(k, bundle.releaseId));
}

function toContentRecord(k: ReleasedKnowledge, releaseId: string): ContentRecord {
  return {
    id: k.id,
    kind: k.kind as ContentKind,
    layer: k.layer ?? LAYER_OF_KIND[k.kind] ?? 'reference',
    title: k.title,
    locator: k.locator,
    sourceLabel: k.metadata?.origin === 'official' ? '官方发布' : '团队资料',
    sourceText: k.sourceText,
    excerpt: k.excerpt,
    structured: k.structured ?? {},
    keywords: k.keywords ?? (k.metadata?.keywords as string[] | undefined) ?? [],
    metadata: (k.metadata ?? {}) as ContentRecord['metadata'],
    status: 'reviewed',
    gaps: [],
  };
}

export interface ReleaseSearchOptions {
  limit?: number;
}

/** 在发布包内检索，返回契约化的 tool Result */
export function searchRelease(
  bundle: ReleaseBundle,
  query: string,
  kinds?: ContentKind[],
  opts: ReleaseSearchOptions = {},
): ToolResult {
  const catalog = new Catalog(toContentRecords(bundle));
  return buildToolResult(catalog.search(query, { kinds, limit: opts.limit ?? 8 }));
}

/**
 * 工具端口：模型请求 search_knowledge 时在发布包内检索。
 * 未取得任何命中时返回空数组（coverage=none），不抛模型错误。
 */
export function createReleaseSearchTools(bundle: ReleaseBundle, opts: ReleaseSearchOptions = {}): ToolPort {
  const catalog = new Catalog(toContentRecords(bundle));
  return {
    async run(req: ToolRequest): Promise<Material[]> {
      if (req.name !== 'search_knowledge') return [];
      const query = String(req.arguments.query ?? '');
      if (!query.trim()) return [];
      const kinds = Array.isArray(req.arguments.kinds)
        ? (req.arguments.kinds as ContentKind[])
        : undefined;
      const maxLimit = opts.limit ?? 8;
      let mergedItems;
      if (!kinds || (kinds.includes('law') && kinds.length > 1)) {
        const otherKinds = kinds ? kinds.filter((k) => k !== 'law') : (['case', 'guidance', 'template'] as ContentKind[]);
        const lawHits = catalog.search(query, { kinds: ['law'], limit: Math.ceil(maxLimit / 2) });
        const otherHits = otherKinds.length ? catalog.search(query, { kinds: otherKinds, limit: Math.floor(maxLimit / 2) }) : { hits: [], dropped: 0, categories: [], expandedTerms: [] };
        const seen = new Set<string>();
        const combined = [...lawHits.hits, ...otherHits.hits].filter((h) => {
          if (seen.has(h.record.id)) return false;
          seen.add(h.record.id);
          return true;
        });
        mergedItems = buildToolResult({
          hits: combined.slice(0, maxLimit),
          dropped: lawHits.dropped + otherHits.dropped,
          categories: [...new Set([...lawHits.categories, ...otherHits.categories])],
          expandedTerms: [...new Set([...lawHits.expandedTerms, ...otherHits.expandedTerms])],
        }).items;
      } else {
        const outcome = catalog.search(query, { kinds, limit: maxLimit });
        mergedItems = buildToolResult(outcome).items;
      }
      return mergedItems.map((i) => {
        const canonical = bundle.knowledge.find((k) => k.id === i.id);
        return {
          id: i.id,
          kind: i.kind as Material['kind'],
          title: i.title,
          locator: i.locator,
          excerpt: i.excerpt,
          sourceText: canonical?.sourceText ?? i.sourceText ?? i.excerpt,
          releaseId: bundle.releaseId,
          ...(canonical?.url ? { url: canonical.url } : {}),
          ...(canonical?.metadata ? { metadata: canonical.metadata } : {}),
        };
      });
    },
  };
}
