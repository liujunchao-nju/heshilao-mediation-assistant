/**
 * B4：真实 DeepSeek 适配层（实现 ModelPort）。
 *
 * 关键设计：
 *  - 提示词与送模上下文由 prompts.ts 生成，材料条数、片段长度、总量都在服务端限制；
 *  - 模型输出必须通过 api.schema.json 的 ModelDecision 校验，不合规一律当模型失败，
 *    不做「尽力修补」后当成正常决策；
 *  - 密钥只从环境变量读，不进日志、不进错误信息、不进返回值。
 */

import type { Config } from '../config.js';
import type { ModelPort, DecideInput } from '../ports.js';
import type { ModelDecision } from '../types/api.js';
import { getValidators } from '../validation.js';
import {
  createChatClient, extractJson, ModelCallError, type ChatResult,
} from './openaiClient.js';
import { buildDecisionPrompt, type RuleSummary } from './prompts.js';

function pickKeys(obj: unknown, allowed: readonly string[]): void {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
  const rec = obj as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (!allowed.includes(key)) delete rec[key];
  }
}

function pickArrayItems(arr: unknown, allowed: readonly string[]): void {
  if (!Array.isArray(arr)) return;
  for (const item of arr) pickKeys(item, allowed);
}

/** 确定性裁剪模型偶发多吐的未定义字段，避免因 additionalProperties=false 整份拒收。 */
function stripExtraModelProperties(decision: Record<string, unknown>): void {
  if (decision.action === 'clarify') {
    pickKeys(decision, ['action', 'matchedRuleIds', 'caseSummary', 'questions']);
    pickArrayItems(decision.questions, ['id', 'text', 'reason']);
    return;
  }
  if (decision.action !== 'finish' || !decision.report || typeof decision.report !== 'object') return;
  pickKeys(decision, ['action', 'matchedRuleIds', 'status', 'limitedReason', 'report']);
  const r = decision.report as Record<string, unknown>;
  if (r.caseProfile && typeof r.caseProfile === 'object' && !Array.isArray(r.caseProfile)) {
    const cp = r.caseProfile as Record<string, unknown>;
    if (!r.keyDeadlines && Array.isArray(cp.keyDeadlines)) r.keyDeadlines = cp.keyDeadlines;
    pickKeys(cp, ['disputeType', 'parties', 'amounts', 'facts']);
    pickArrayItems(cp.parties, ['role', 'name']);
    pickArrayItems(cp.amounts, ['label', 'value']);
    pickArrayItems(cp.facts, ['text', 'evidenceStatus', 'needMaterial']);
    if (Array.isArray(cp.facts)) {
      for (const f of cp.facts) {
        if (!f || typeof f !== 'object') continue;
        const fact = f as Record<string, unknown>;
        const st = String(fact.evidenceStatus ?? '').trim().toLowerCase();
        fact.evidenceStatus = ['claim_only', 'proof_available', 'to_obtain'].includes(st)
          ? st
          : st.includes('obtain') || st.includes('调取')
            ? 'to_obtain'
            : st.includes('proof') || st.includes('凭证')
              ? 'proof_available'
              : 'claim_only';
      }
    }
  }
  pickKeys(r.negotiation, ['claim', 'likelyDefense', 'settlableRange']);
  pickArrayItems(r.keyDeadlines, ['label', 'when']);
  pickArrayItems(r.issues, ['title', 'analysis', 'citationIds']);
  pickArrayItems(r.options, ['title', 'content', 'conditions', 'citationIds']);
  pickArrayItems(r.importantUnknowns, ['item', 'whyItMatters', 'howToObtain']);
  pickArrayItems(r.notices, ['level', 'text', 'citationIds']);
  if (Array.isArray(r.notices)) {
    for (const n of r.notices) {
      if (!n || typeof n !== 'object') continue;
      const notice = n as Record<string, unknown>;
      const lv = String(notice.level ?? '').trim().toLowerCase();
      notice.level = ['info', 'important', 'urgent'].includes(lv)
        ? lv
        : /urgent|critical|high|紧急/.test(lv)
          ? 'urgent'
          : /warn|important|注意|重要/.test(lv)
            ? 'important'
            : 'info';
    }
  }
  pickArrayItems(r.caseNotes, ['citationId', 'note']);
  pickArrayItems(r.lawNotes, ['citationId', 'note']);
  pickKeys(r, [
    'summary', 'caseProfile', 'keyDeadlines', 'issues', 'negotiation', 'options',
    'talkingPoints', 'agreementDraft', 'agreementOption', 'fallback',
    'caseNotes', 'lawNotes', 'importantUnknowns', 'notices', 'citations',
  ]);
}

export interface ModelMetrics {
  calls: number;
  totalMs: number;
  lastModel: string | null;
  promptTokens: number;
  completionTokens: number;
}

export function createMetrics(): ModelMetrics {
  return { calls: 0, totalMs: 0, lastModel: null, promptTokens: 0, completionTokens: 0 };
}

export interface DeepSeekModelOptions {
  config: Config;
  rules: RuleSummary[];
  metrics?: ModelMetrics;
}

export function createDeepSeekModel(opts: DeepSeekModelOptions): ModelPort {
  const { config, rules } = opts;
  const metrics = opts.metrics ?? createMetrics();
  const chat = createChatClient({
    baseUrl: config.llmBaseUrl,
    apiKey: config.llmApiKey,
    model: config.llmModel,
  });
  const v = getValidators();

  return {
    async decide(input: DecideInput): Promise<ModelDecision> {
      const prompt = buildDecisionPrompt(input, rules, {
        maxMaterials: config.maxMaterialsPerCall,
        maxSnippetChars: config.maxMaterialSnippetChars,
        maxContextChars: config.maxContextChars,
      });
      // 有材料在手时通常是成文阶段，用更长的超时；纯补问用短超时
      const timeoutMs = input.materials.length > 0 ? config.llmComposeTimeoutMs : config.llmTimeoutMs;

      let result: ChatResult;
      try {
        result = await chat({
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
          ],
          timeoutMs,
          maxTokens: config.llmMaxTokens,
          temperature: config.llmTemperature,
          jsonMode: true,
        });
      } catch (err) {
        if (err instanceof ModelCallError) throw err;
        throw new ModelCallError('MODEL_NETWORK', '模型接口调用失败。', true);
      }

      metrics.calls += 1;
      metrics.totalMs += result.elapsedMs;
      metrics.lastModel = result.model;
      metrics.promptTokens += result.promptTokens ?? 0;
      metrics.completionTokens += result.completionTokens ?? 0;

      let parsed: unknown;
      try {
        parsed = extractJson(result.content);
      } catch {
        throw new ModelCallError('BAD_JSON', '模型输出不是合法 JSON，未按契约完成。', true);
      }

      const decision = parsed as {
        action?: unknown;
        status?: unknown;
        limitedReason?: unknown;
        report?: { citations?: unknown };
      };
      // 契约规定 citations 每项只放 id，出处由服务端补齐；模型多写的字段一律丢弃，
      // 不改写其他内容，也不替它编造依据。
      if (decision.action === 'finish' && decision.report && Array.isArray(decision.report.citations)) {
        decision.report.citations = decision.report.citations
          .map((c) => (c && typeof (c as { id?: unknown }).id === 'string' ? { id: (c as { id: string }).id } : c))
          .filter((c) => c && typeof (c as { id?: unknown }).id === 'string');
      }
      // status 只有一个取值集合：模型把受限原因写进 status 时，归一到 status=limited
      // 并保留 limitedReason；这是确定性归一，不改写报告内容。
      const FINISH_STATUS = ['completed', 'risk_priority', 'limited'];
      const LIMITED_REASONS = ['insufficient_information', 'insufficient_sources', 'out_of_scope', 'stopped_by_rule'];
      if (decision.action === 'finish' && typeof decision.status === 'string' && !FINISH_STATUS.includes(decision.status)) {
        if (typeof decision.limitedReason === 'string' && LIMITED_REASONS.includes(decision.limitedReason)) {
          decision.status = 'limited';
        }
      }

      stripExtraModelProperties(decision);

      const branch = decision.action === 'clarify'
        ? v.modelDecisionClarify
        : decision.action === 'tools'
          ? v.modelDecisionTools
          : decision.action === 'finish'
            ? v.modelDecisionFinish
            : null;
      if (!branch) {
        throw new ModelCallError('BAD_DECISION', '模型决策的 action 只能是 clarify、tools 或 finish。', true);
      }
      if (!branch(parsed)) {
        throw new ModelCallError(
          'BAD_DECISION',
          `模型决策不符合契约：${v.describe(branch)}`,
          true,
        );
      }
      return parsed as ModelDecision;
    },
  };
}
