/**
 * 开发用工具（B2 起，B3 扩展）：只从当前发布包取数，不联网、不读文件系统。
 *
 * B3 新增：
 *  - 返回的每条材料带 releaseId，跨 release 的结果由 agent 拒绝登记；
 *  - 支持 arguments.ids 精确受控读取，供规则 basisIds 登记本任务材料；
 *  - 受控联网（search_official_sources）仍留给 B5，本卡一律返回空。
 */

import type { ToolPort, Material, ToolRequest } from '../ports.js';
import type { ReleaseBundle } from '../content/release.js';

export function createFakeTools(bundle: ReleaseBundle): ToolPort {
  const asMaterial = (id: string): Material | undefined => {
    const k = bundle.knowledge.find((x) => x.id === id);
    if (!k) return undefined;
    return {
      id: k.id,
      kind: k.kind,
      title: k.title,
      locator: k.locator,
      excerpt: k.excerpt,
      sourceText: k.sourceText,
      releaseId: k.releaseId,
      ...(k.url ? { url: k.url } : {}),
      ...(k.metadata ? { metadata: k.metadata } : {}),
    };
  };
  const all = (): Material[] => bundle.knowledge.map((k) => asMaterial(k.id)!).filter(Boolean);

  return {
    async run(req: ToolRequest): Promise<Material[]> {
      if (req.name !== 'search_knowledge') return [];
      const ids = req.arguments.ids;
      if (Array.isArray(ids)) {
        return ids
          .filter((x): x is string => typeof x === 'string')
          .map(asMaterial)
          .filter((m): m is Material => Boolean(m));
      }
      return all();
    },
  };
}
