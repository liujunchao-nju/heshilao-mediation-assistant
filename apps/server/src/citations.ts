/**
 * B3：引用校验与规则依据的受控读取。
 *
 * 硬约束：
 *  - 引用只从「本任务实际取得并登记」的材料补齐，整库存在但本任务没取到的一律拦截；
 *  - Citation 的每个字段都来自发布包的权威副本，模型给的只有 ID；
 *  - 工具／模型自造的原文、定位、URL 不进入响应，一律由权威副本覆盖并留审计记录；
 *  - 跨 release、重复 ID、不存在的引用、缺 URL/取得时间的网页依据，全部拦截；
 *  - 规则 basisIds 只有在受控读取登记为本任务材料后，才允许出现在 citationIds 里。
 */

import type { Citation, ModelReport } from './types/api.js';
import type { Material } from './ports.js';
import type { Task } from './store.js';
import { knowledgeById, type ReleaseBundle, type ReleasedKnowledge, type ReleaseRule } from './content/release.js';

/** 与 api.schema.json 的 Citation.metadata.properties 逐字对齐，防止 additionalProperties=false 报错 */
const META_KEYS = [
  'effectStatus', 'effectiveFrom', 'effectiveUntil', 'jurisdiction', 'publishedOn',
  'origin', 'originalCaseNo', 'originalRecordId', 'retrievedAt', 'caseKind',
  'applicabilityNote', 'appliesTo', 'basisIds', 'fillNotes',
] as const;

export interface CitationAudit {
  /** 被拦截的引用 ID 与原因 */
  rejected: { id: string; reason: string }[];
  /** 被发布包权威副本覆盖的自造出处 */
  corrected: { id: string; reason: string }[];
  /** 通过受控读取登记进本任务的规则依据 ID */
  registeredBasis: string[];
}

export function makeAudit(): CitationAudit {
  return { rejected: [], corrected: [], registeredBasis: [] };
}

function asMaterial(k: ReleasedKnowledge): Material {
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
}

/**
 * 规则相关依据的受控读取：不从模型、不从整库搜索，只按 basisId 从同一 release
 * 精确读取，并登记进 task.materialIds 与本轮 materials，之后才可引用。
 */
export function registerRuleBasis(
  bundle: ReleaseBundle,
  rules: ReleaseRule[],
  task: Task,
  materials: Material[],
  audit: CitationAudit,
): Material[] {
  if (task.releaseId !== bundle.releaseId) {
    throw new Error('任务与发布包版本不一致，拒绝受控读取');
  }
  const ids = [...new Set(rules.flatMap((r) => r.basisIds))];
  const added: Material[] = [];
  for (const id of ids) {
    const canonical = knowledgeById(bundle, id);
    if (!canonical) {
      audit.rejected.push({ id, reason: '规则 basisId 在发布包中不存在，不予登记' });
      continue;
    }
    if (!task.materialIds.has(id)) {
      task.materialIds.add(id);
      const m = asMaterial(canonical);
      materials.push(m);
      added.push(m);
    }
    audit.registeredBasis.push(id);
  }
  return added;
}

/** 模型报告里出现过的全部引用 ID。citations 项只取 id，其余字段一律忽略 */
export function collectCitationIds(report: ModelReport): string[] {
  const ids = new Set<string>();
  for (const i of report.issues) i.citationIds.forEach((id) => ids.add(id));
  for (const o of report.options) o.citationIds.forEach((id) => ids.add(id));
  for (const n of report.notices) n.citationIds.forEach((id) => ids.add(id));
  // 内部对象可以独立申报依据，不要求在争点或顶层 citations 重复同一 ID。
  // 这里只收集；能否引用仍由 buildCitations 校验本任务取得情况与发布包权威副本。
  for (const point of report.talkingPoints) {
    if (typeof point !== 'string') point.citationIds?.forEach((id) => ids.add(id));
  }
  if (report.agreementDraft && typeof report.agreementDraft !== 'string') {
    report.agreementDraft.citationIds?.forEach((id) => ids.add(id));
  }
  for (const note of report.caseNotes ?? []) ids.add(note.citationId);
  for (const note of report.lawNotes ?? []) ids.add(note.citationId);
  for (const c of report.citations) if (c && typeof c.id === 'string') ids.add(c.id);
  return [...ids];
}

function toCitation(k: ReleasedKnowledge): Citation {
  const c: Citation = {
    id: k.id,
    kind: k.kind,
    title: k.title,
    locator: k.locator,
    excerpt: k.excerpt,
  };
  // law / case 契约要求 sourceText；其余类型也保留完整正文供「查看原文」
  if (k.sourceText) c.sourceText = k.sourceText;
  if (k.url) c.url = k.url;
  if (k.metadata) {
    const picked: Record<string, unknown> = {};
    for (const key of META_KEYS) {
      const v = k.metadata[key];
      if (v !== undefined && v !== null && v !== '') picked[key] = v;
    }
    if (Object.keys(picked).length) c.metadata = picked as Citation['metadata'];
  }
  return c;
}

/**
 * 校验并生成 citations。返回可引用的 ID 集合，报告正文的 citationIds 必须按它过滤。
 */
export function buildCitations(
  ids: string[],
  materials: Material[],
  bundle: ReleaseBundle,
  task: Task,
  audit: CitationAudit,
): { citations: Citation[]; validIds: Set<string> } {
  const byId = new Map(materials.map((m) => [m.id, m]));
  const seen = new Set<string>();
  const citations: Citation[] = [];
  const validIds = new Set<string>();

  for (const id of ids) {
    if (seen.has(id)) {
      audit.rejected.push({ id, reason: '重复 ID' });
      continue;
    }
    seen.add(id);

    if (!task.materialIds.has(id)) {
      audit.rejected.push({ id, reason: '整库存在但本任务未实际取得' });
      continue;
    }
    const material = byId.get(id);
    if (!material) {
      audit.rejected.push({ id, reason: '引用不存在于本任务材料' });
      continue;
    }
    if (material.releaseId && material.releaseId !== task.releaseId) {
      audit.rejected.push({ id, reason: '跨 release 材料' });
      continue;
    }
    const canonical = knowledgeById(bundle, id);
    if (!canonical) {
      audit.rejected.push({ id, reason: '发布包中无此依据' });
      continue;
    }
    if (canonical.kind === 'web' && (!canonical.url || !canonical.metadata?.retrievedAt)) {
      audit.rejected.push({ id, reason: '网页依据缺 URL 或取得时间' });
      continue;
    }

    // 工具／模型自造的出处：内容拦截，改用发布包权威副本，并留审计记录
    const forged: string[] = [];
    if (material.sourceText !== canonical.sourceText) forged.push('原文');
    if (material.title !== canonical.title) forged.push('标题');
    if (material.locator !== canonical.locator) forged.push('定位串');
    if (material.excerpt !== canonical.excerpt) forged.push('片段');
    if ((material.url ?? '') !== (canonical.url ?? '')) forged.push('URL');
    if (forged.length) {
      audit.rejected.push({ id, reason: `错误${forged.join('/')}内容被拦截，未进入响应` });
      audit.corrected.push({ id, reason: `已用发布包权威副本覆盖自造的${forged.join('/')}` });
    }

    citations.push(toCitation(canonical));
    validIds.add(id);
  }
  return { citations, validIds };
}

/** 去重 + 只保留可引用 ID；不让无效 ID 留在正文里指向不存在的依据 */
export function filterCitationIds(ids: string[], validIds: Set<string>): string[] {
  return [...new Set(ids.filter((id) => validIds.has(id)))];
}
