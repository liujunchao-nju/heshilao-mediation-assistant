/**
 * B1：统一资料记录（内部表示）。
 *
 * 与 contracts/v1/tool.schema.json 的 Result.items 区分开：
 *   ContentRecord 是「维护态」记录，允许 status=draft、允许缺字段，缺项进 gaps；
 *   ToolResult.items 是「可引用」结果，必须通过 tool Result 校验，缺字段的 draft
 *   记录不得进入检索结果。B1 只产出前者 + 检索，把前者投影成后者；
 *   正式发布包与 reviewed 状态由 B3 决定，本卡不把迁移资料升为已审核。
 */

export type ContentKind = 'law' | 'case' | 'guidance' | 'template';

/** 旧资料的六个来源层，用于稳定 ID 前缀，保证不同层不撞号 */
export type Layer = 'law' | 'reference' | 'typical' | 'mediation' | 'guide' | 'template';

export type EffectStatus = 'current' | 'not_yet_effective' | 'repealed' | 'unknown';

export interface ContentMetadata {
  effectStatus?: EffectStatus;
  effectiveFrom?: string;
  effectiveUntil?: string;
  jurisdiction?: string;
  publishedOn?: string;
  origin?: 'official' | 'team_compiled';
  originalCaseNo?: string;
  originalRecordId?: string;
  /** 仅 web 依据使用；B1 不产出 web */
  retrievedAt?: string;
  /** 1b4571e / C1 新增：案例性质、适用前提与关联信息 */
  caseKind?: 'judgment' | 'typical' | 'guiding' | 'mediation';
  applicabilityNote?: string;
  appliesTo?: string;
  basisIds?: string[];
  fillNotes?: string;
}

/**
 * 结构化字段，**只用于检索与阅读**，绝不写回 sourceText。
 * 依 C1：facts / issues / outcome 是人工整理或提炼的分段内容，
 * 把它们拼接起来冒充「完整原文」是禁止的。缺独立原文时 sourceText 留空并登记缺项。
 */
export interface StructuredContent {
  facts?: string;
  issues?: string;
  outcome?: string;
}

export interface ContentRecord {
  /** 稳定内部 ID：层前缀 + 稳定来源键/内容哈希，跨发布不变 */
  id: string;
  kind: ContentKind;
  layer: Layer;
  title: string;
  /** 定位串：条号 / 入库编号 / 类别键 / 模板键，始终非空 */
  locator: string;
  sourceLabel: string;
  /** 完整可展示正文，绝不截断；只有确认为原文的来源才能填入，否则留空并登记缺项 */
  sourceText: string;
  /** 检索用短片段，允许裁剪；允许取自结构化摘要，但不得被当作原文 */
  excerpt: string;
  /** 结构化分段内容，仅参与索引与阅读，不进 tool Result */
  structured: StructuredContent;
  /** 完整原文的来源与核对依据（维护态，不进 tool Result），供缺项清单与审核追溯 */
  sourceProvenance?: string;
  keywords: string[];
  metadata: ContentMetadata;
  /** 迁移态恒为 draft；只有 B3 的正式发布包才能置 reviewed */
  status: 'draft' | 'reviewed';
  /** 相对 tool Result / knowledge.schema 的缺失必填字段，不编造补值 */
  gaps: string[];
}

export interface GapSummary {
  total: number;
  byLayer: Record<string, number>;
  byField: Record<string, number>;
  /** 稳定 ID 撞号数，必须为 0 */
  idCollisions: number;
  /** 参与 ID 哈希后仍然同键的记录，需人工补稳定键 */
  idCollisionSamples: string[];
}

export interface LegacyLoadResult {
  records: ContentRecord[];
  gaps: GapSummary;
  /** 各来源层原始条数，用于「不拿占位数据声称召回达标」的口径 */
  layerCounts: Record<Layer, number>;
  missingFiles: string[];
}
