/**
 * 假工具（B2 专用）：只从开发资料包取数，不联网、不读文件系统。
 * 真实检索在 B1，正式来源核对在 B5；这里只保证工具调用的形状与引用来源可追溯。
 */

import type { ToolPort, Material, ToolRequest } from '../ports.js';
import type { Release } from '../content/devRelease.js';

export function createFakeTools(release: Release): ToolPort {
  return {
    async run(req: ToolRequest): Promise<Material[]> {
      if (req.name === 'search_official_sources') {
        // 受控联网在 B5 且需正式来源白名单，本卡一律不提供
        return [];
      }
      if (req.name !== 'search_knowledge') return [];

      const laws: Material[] = release.laws.map((l) => ({
        id: l.id,
        kind: 'law' as const,
        title: `${l.name} ${l.article}`,
        locator: l.article,
        excerpt: l.sourceText.slice(0, 60),
        sourceText: l.sourceText,
        metadata: { effectStatus: l.effectStatus, origin: 'team_compiled' },
      }));

      const cases: Material[] = release.cases.map((c) => ({
        id: c.id,
        kind: 'case' as const,
        title: c.title,
        locator: c.locator,
        excerpt: c.excerpt,
        sourceText: c.sourceText,
        metadata: { origin: 'team_compiled' },
      }));

      return [...laws, ...cases];
    },
  };
}
