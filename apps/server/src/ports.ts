/**
 * 模型与工具的可替换接口。
 *
 * B2 只提供假实现（不联网、不花钱）；B4 会把真实 DeepSeek 适配层接到同样的接口上，
 * 届时业务代码不动。工具同理：B1/B3 提供真实检索与发布包读取。
 */

import type { ModelDecision } from './types/api.js';

export interface DecideInput {
  narrative: string;
  /** 本轮之前的全部补答，按提交顺序（含问题原文，供模型理解 yes/no 含义） */
  answers: { round: number; questionId: string; answer: string | null; questionText: string }[];
  round: number;
  maxQuestions: number;
  maxRounds: number;
  /** 本次任务已经取得的材料摘要，供模型判断还缺不缺依据 */
  materials: Material[];
  /**
   * B4：上一次输出不符合契约时的修正提示。
   * 由服务端在一次有界重试里带上，让模型知道错在哪；重试照样计入任务预算。
   */
  repairHint?: string;
}

export type MaterialKind = 'law' | 'case' | 'guidance' | 'template' | 'web';

export interface Material {
  id: string;
  kind: MaterialKind;
  title: string;
  locator: string;
  excerpt: string;
  sourceText: string;
  /** B3：材料来自哪个发布包。跨 release 的材料不得进入本任务引用 */
  releaseId?: string;
  /** 仅 web 依据；必须是实际取得并核对过的页面 */
  url?: string;
  metadata?: Record<string, unknown>;
}

export interface ToolRequest {
  name: 'search_knowledge' | 'search_official_sources';
  arguments: Record<string, unknown>;
}

export interface ModelPort {
  decide(input: DecideInput): Promise<ModelDecision>;
}

export interface ToolPort {
  run(req: ToolRequest): Promise<Material[]>;
}
