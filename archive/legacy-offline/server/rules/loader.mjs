/* 规则加载与校验：把 server/rules/ 下的规则读进来，检查格式与审核状态。
   读不到或格式不对要立刻报错，不能静默按默认执行。 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = HERE;                    // global.md 与 followup.json 就在本目录下

const REQUIRED_FIELDS = ['id', '适用', '判断条件', '动作'];
const VALID_ACTIONS = ['追问', '限制结论并转介', '不问'];

export function loadRules() {
  const problems = [];
  const result = { global: null, followup: null, issues: problems };

  /* 全局规则（markdown） */
  const gPath = path.join(DIR, 'global.md');
  if (!fs.existsSync(gPath)) {
    problems.push('缺少全局规则文件 server/rules/global.md');
  } else {
    const text = fs.readFileSync(gPath, 'utf8');
    const m = text.match(/status:\s*(\w+)/);
    const status = m ? m[1] : 'unknown';
    if (!m) problems.push('global.md 未声明 status（draft/approved）');
    result.global = { text, status, approved: status === 'approved' };
  }

  /* 追问规则（json） */
  const fPath = path.join(DIR, 'followup.json');
  if (!fs.existsSync(fPath)) {
    problems.push('缺少追问规则文件 server/rules/followup.json');
  } else {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(fPath, 'utf8'));
    } catch (e) {
      problems.push('followup.json 解析失败：' + e.message);
      data = null;
    }
    if (data) {
      const seen = new Set();
      (data.rules || []).forEach((r, i) => {
        REQUIRED_FIELDS.forEach(k => {
          if (!r[k]) problems.push('followup.json 第 %d 条规则缺字段 %s' % (i + 1, k));
        });
        if (r.id && seen.has(r.id)) problems.push('规则编号重复：' + r.id);
        if (r.id) seen.add(r.id);
        if (r.动作 && !VALID_ACTIONS.includes(r.动作)) {
          problems.push('规则 %s 的动作取值非法：%s' % (r.id, r.动作));
        }
      });
      const sel = data.selection || {};
      const maxQ = Number(sel.maxQuestionsPerRound ?? 2);
      const maxR = Number(sel.maxRounds ?? 2);
      if (maxQ > 2 || maxR > 2) problems.push('追问上限超过 2 问／2 轮，需要队友确认后才能放宽');
      result.followup = {
        data,
        status: data.status || 'unknown',
        approved: (data.status || '') === 'approved'
      };
    }
  }

  return result;
}

/* 把规则拼进提示词：只拼已审核的规则，未审核的单独提示 */
export function rulesForPrompt(rules, kind) {
  const parts = [];
  if (rules.global) {
    parts.push('# 全局规则\n' + rules.global.text);
    if (!rules.global.approved) parts.push('（注意：本组规则尚未审核，按 draft 处理）');
  }
  if (kind === 'followup' && rules.followup) {
    const d = rules.followup.data;
    parts.push('# 追问规则\n' + (d.principles || []).map(x => '- ' + x).join('\n'));
    (d.rules || []).forEach(r => {
      parts.push(`## ${r.id}（${r.动作}）\n适用：${r.适用}\n判断条件：${r.判断条件}\n` +
        (r.问法 ? `问法：${r.问法}\n` : '') + (r.影响 ? `影响：${r.影响}\n` : '') +
        (r.例外 ? `例外：${r.例外}\n` : '') + (r.反例 ? `反例：${r.反例}` : ''));
    });
    parts.push(`追问上限：每轮最多 ${(d.selection || {}).maxQuestionsPerRound ?? 2} 问，最多 ${(d.selection || {}).maxRounds ?? 2} 轮。`);
    if (!rules.followup.approved) parts.push('（注意：追问规则尚未审核）');
  }
  return parts.join('\n\n');
}

/* 是否所有规则都已审核 */
export function rulesApproved(rules) {
  return !!(rules.global && rules.global.approved && rules.followup && rules.followup.approved);
}
