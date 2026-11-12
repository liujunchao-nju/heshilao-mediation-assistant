/**
 * B3：规则解析与动作执行。
 *
 * 硬约束（后端任务卡 B3）：
 *  - 模型只给命中规则 ID，effect 一律由后台按当前发布包解析，不信模型自报状态；
 *  - 未知规则 ID 拒绝；draft / retired 命中也不执行；
 *  - 每个模型动作（含 tools / clarify）执行前都要检查，urgent / stop 不能等 finish；
 *  - 同任务已命中的风险累积在 Task 上，后续模型漏报也不消失。
 */

import { AppError } from './errors.js';
import type { ReleaseBundle, ReleaseRule, RuleEffect } from './content/release.js';

export type LimitedReason =
  | 'insufficient_information'
  | 'insufficient_sources'
  | 'out_of_scope'
  | 'stopped_by_rule';

export interface RuleNotice {
  level: 'info' | 'important' | 'urgent';
  text: string;
  citationIds: string[];
}

/** 跨请求累积的规则状态，挂在 Task 上，不信任客户端上送 */
export interface RuleState {
  matchedIds: string[];
  inactiveIds: string[];
  effects: RuleEffect[];
  basisIds: string[];
  notices: RuleNotice[];
}

export interface RuleResolution {
  active: ReleaseRule[];
  inactive: ReleaseRule[];
}

export interface RuleOutcome {
  shortCircuit: boolean;
  status?: 'risk_priority' | 'limited';
  limitedReason?: LimitedReason;
  clearOptions: boolean;
  clearAgreement: boolean;
  notices: RuleNotice[];
}

export function emptyRuleState(): RuleState {
  return { matchedIds: [], inactiveIds: [], effects: [], basisIds: [], notices: [] };
}

const EFFECT_PRIORITY: RuleEffect[] = ['stop', 'urgent', 'limit', 'ask', 'guide'];

/** 未知 ID 一律拒绝；草稿／停用解析出来但不进入 active */
export function resolveMatchedRules(ids: string[], bundle: ReleaseBundle): RuleResolution {
  const byId = new Map(bundle.rules.map((r) => [r.id, r]));
  const unknown = ids.filter((id) => !byId.has(id));
  if (unknown.length) {
    throw new AppError(
      'MODEL_UNAVAILABLE',
      `模型引用了发布包中不存在的规则 ID：${[...new Set(unknown)].join('、')}`,
      true,
    );
  }
  const seen = new Set<string>();
  const active: ReleaseRule[] = [];
  const inactive: ReleaseRule[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue; // 重复 ID 不算错误，去重后只执行一次
    seen.add(id);
    const rule = byId.get(id);
    if (!rule) continue;
    if (rule.status === 'reviewed') active.push(rule);
    else inactive.push(rule);
  }
  return { active, inactive };
}

/** 合并到任务级状态：只增不减，保证后续轮次漏报不丢风险 */
export function mergeRuleState(state: RuleState, resolution: RuleResolution): RuleState {
  const matchedIds = [...new Set([...state.matchedIds, ...resolution.active.map((r) => r.id)])];
  const inactiveIds = [...new Set([...state.inactiveIds, ...resolution.inactive.map((r) => r.id)])];
  const effects = [...new Set([...state.effects, ...resolution.active.map((r) => r.effect)])];
  const basisIds = [...new Set([...state.basisIds, ...resolution.active.flatMap((r) => r.basisIds)])];
  const notices: RuleNotice[] = [...state.notices];
  for (const r of resolution.active) {
    if (r.effect === 'urgent' || r.effect === 'stop' || r.effect === 'limit') {
      // RR5：规则通知携带本规则已取得、经校验的依据（basisIds），不依赖模型重复引用
      notices.push({
        level: r.effect === 'urgent' ? 'urgent' : 'important',
        text: r.instruction,
        citationIds: [...r.basisIds],
      });
    }
  }
  return { matchedIds, inactiveIds, effects, basisIds, notices };
}

export function dominantEffect(state: RuleState): RuleEffect | null {
  for (const e of EFFECT_PRIORITY) if (state.effects.includes(e)) return e;
  return null;
}

/**
 * 把规则效果翻译成响应约束。
 * shortCircuit=true 时，agent 必须立即返回结果，不再执行模型的 tools/clarify/finish。
 */
export function effectOutcome(effect: RuleEffect | null, state: RuleState): RuleOutcome | null {
  if (!effect) return null;
  const notices = state.notices.filter(
    (n) => (effect === 'urgent' && n.level === 'urgent') ||
           (effect === 'stop' && n.level === 'important') ||
           (effect === 'limit' && n.level === 'important'),
  );
  switch (effect) {
    case 'stop':
      return {
        shortCircuit: true,
        status: 'limited',
        limitedReason: 'stopped_by_rule',
        clearOptions: true,
        clearAgreement: true,
        notices: notices.length ? notices : [{
          level: 'important', text: '已按发布包规则停止生成方案。', citationIds: [],
        }],
      };
    case 'urgent':
      return {
        shortCircuit: true,
        status: 'risk_priority',
        clearOptions: true,
        clearAgreement: true,
        notices: notices.length ? notices : [{
          level: 'urgent', text: '已按发布包规则进入风险优先处理。', citationIds: [],
        }],
      };
    case 'limit':
      return {
        shortCircuit: false,
        status: 'limited',
        limitedReason: 'insufficient_sources',
        clearOptions: false, // limit 不清空其他有依据部分
        clearAgreement: false,
        notices,
      };
    default:
      return null;
  }
}
