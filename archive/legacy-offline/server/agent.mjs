/* Agent 编排：理解 → 判断缺口 → 追问 → 检索 → 成文 → 引用校验 → 降级。
   两段式模型调用，不用 function calling：模型只负责语义判断，
   检索与规则映射都由程序做，保证引用一定来自库内。 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, chatJson, modelReady } from './llm.mjs';
import { loadRules, rulesForPrompt, rulesApproved } from './rules/loader.mjs';
import { makeVerifier } from './verify.mjs';
import { webSearch, toModelContext } from './tools/websearch.mjs';
import { library, context, search, analyze } from './engine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS = path.join(HERE, 'prompts');

function prompt(name) {
  const p = path.join(PROMPTS, name);
  if (!fs.existsSync(p)) throw new Error('缺少提示词文件：' + name);
  return fs.readFileSync(p, 'utf8');
}

const SECTION_ORDER = [
  ['ident', '案件识别'], ['focus', '争议焦点识别'], ['law', '法律底线'],
  ['cases', '同类纠纷处理倾向'], ['plan', '调解方案与话术'],
  ['agree', '调解协议草案'], ['risk', '风险提示与转介']
];

/* 第一阶段：理解案情，列出缺口 */
export async function understand(text, answers, askedTexts) {
  const cfg = loadConfig();
  const rules = loadRules();
  const sys = [
    prompt('understand.md'),
    '\n\n' + rulesForPrompt(rules, 'followup')
  ].join('\n');
  const user = [
    '当事人陈述：' + text,
    answers && answers.length ? '当事人补充回答：' + answers.join('；') : '',
    /* 明确告诉模型哪些问题已经问过、当事人已经答过，否则它会把同一个缺口
       再报一次，造成下一轮重复追问同一件事。 */
    (askedTexts && askedTexts.length)
      ? '已经追问过且当事人已作答的问题（不得重复追问，按已获得的信息处理）：\n- ' + askedTexts.join('\n- ')
      : ''
  ].filter(Boolean).join('\n');

  const r = await chatJson([{ role: 'system', content: sys }, { role: 'user', content: user }],
    { maxTokens: 1200, timeoutMs: cfg.modelTimeoutMs, config: cfg });
  const j = r.json || {};
  return {
    summary: j.summary || '',
    slots: j.slots || {},
    missing: Array.isArray(j.missing) ? j.missing : [],
    outOfScope: !!j.outOfScope,
    outOfScopeReason: j.outOfScopeReason || '',
    usage: r.usage || null
  };
}

/* 把缺口编号映射成规则里的问题，按优先级取前 N 问 */
export function buildQuestions(missing, rules, maxQ) {
  const fu = rules.followup && rules.followup.data;
  if (!fu) return [];
  const byId = {};
  (fu.rules || []).forEach(r => { byId[r.id] = r; });
  const priority = (fu.selection && fu.selection.priority) || Object.keys(byId);
  const limit = Math.min(maxQ || 2, (fu.selection && fu.selection.maxQuestionsPerRound) || 2);
  const picked = [];
  priority.forEach(id => {
    if (picked.length >= limit) return;
    if (missing.includes(id) && byId[id] && byId[id].问法) {
      picked.push({ id, question: byId[id].问法, impact: byId[id].影响 || '', action: byId[id].动作 });
    }
  });
  /* 优先级里没有的，按 missing 原序补 */
  missing.forEach(id => {
    if (picked.length >= limit) return;
    if (byId[id] && byId[id].问法 && !picked.some(p => p.id === id)) {
      picked.push({ id, question: byId[id].问法, impact: byId[id].影响 || '', action: byId[id].动作 });
    }
  });
  return picked;
}

/* 第二阶段：检索 + 成文 + 校验 */
export async function compose(text, answers, opts = {}) {
  const cfg = loadConfig();
  const rules = loadRules();
  const lib = library();
  const verifier = makeVerifier(lib.laws, lib.caseIds);

  const ctx = context(text);
  const found = search(text, 4);

  const caseBrief = found.cases.map(c => ({
    caseId: c.caseId || (c.title || '').slice(0, 0) || '',
    title: c.title,
    cause: c.cause,
    no: c.no,
    digest: c.digest,
    basic: c.basic
  }));

  /* 联网检索：仅在开启且本地依据不足时使用，检索词由模型改写后匿名化 */
  let web = null;
  let webQuery = '';
  if (opts.useWeb) {
    try {
      const q = await chatJson([
        { role: 'system', content: '把案情改写成一个抽象的法律检索问题，不得包含当事人姓名、具体金额、地址、门牌号、身份证号、具体日期。只输出 JSON：{"query":"..."}' },
        { role: 'user', content: text }
      ], { maxTokens: 200, config: cfg });
      webQuery = (q.json && q.json.query) || '';
      if (webQuery) {
        web = await webSearch(webQuery, {
          apiKey: cfg.apiKey,
          maxCalls: (cfg.webSearchMaxCalls || 2),
          callsUsed: opts.webCallsUsed || 0
        });
      }
    } catch { web = null; }
  }

  const material = {
    分类: ctx.name,
    案由: ctx.cause,
    可引用法条: ctx.laws,
    法律适用说明: ctx.lawUse,
    核实事项: ctx.issues,
    参考方案: ctx.plans,
    参考话术: ctx.talk,
    同类案例: caseBrief,
    联网线索: web && web.available ? web.results : '（本次未使用联网检索）'
  };

  const sys = [
    prompt('compose.md'),
    '\n\n' + rulesForPrompt(rules, 'compose'),
    '\n\n规则审核状态：' + (rulesApproved(rules) ? '已审核' : '未审（draft），按未审规则谨慎处理')
  ].join('\n');

  const user = [
    '当事人陈述：' + text,
    answers && answers.length ? '当事人补充回答：' + answers.join('；') : '',
    '\n可用资料：\n' + JSON.stringify(material, null, 1)
  ].filter(Boolean).join('\n');

  const r = await chatJson([{ role: 'system', content: sys }, { role: 'user', content: user }],
    { maxTokens: 2600, timeoutMs: cfg.composeTimeoutMs, config: cfg });

  const sections = (r.json && r.json.sections) || [];
  const checked = verifier.checkReport(sections);

  /* 按固定七段顺序补齐缺失段落 */
  const byKey = {};
  checked.sections.forEach(s => { if (s && s.key) byKey[s.key] = s; });
  const ordered = SECTION_ORDER.map(([k, title]) => {
    const s = byKey[k] || {};
    return { key: k, title: s.title || title, body: s.body || '', citations: s.citations || [] };
  });

  return {
    sections: ordered,
    issues: checked.issues,
    citationsOk: checked.issues.length === 0,
    context: { key: ctx.key, name: ctx.name, conf: ctx.conf, cause: ctx.cause },
    web: web && web.available ? { used: true, query: web.query, count: web.results.length, fetchedAt: web.fetchedAt } : { used: false },
    usage: r.usage || null
  };
}

/* 对外入口：一次任务。返回 need_info 或 done。模型不可用时降级到本地引擎。 */
export async function step(body) {
  const cfg = loadConfig();
  const text = String((body && body.text) || '').trim();
  const answers = (body && body.answers) || [];
  const useWeb = !!(body && body.useWeb);
  /* 已追问过几轮：前端每提交一次补答就 +1；外部调用没给 round 时按答案条数推断。
     缺这个上限会出现死循环——模型每轮都能再找一个缺口，报告永远出不来。 */
  const rounds = Math.max(
    Number.isFinite(body && body.round) ? Number(body.round) : 0,
    Array.isArray(answers) ? answers.length : 0
  );
  const maxRounds = cfg.maxFollowUpRounds > 0 ? cfg.maxFollowUpRounds : 2;
  const roundsLeft = rounds < maxRounds;

  if (!modelReady(cfg)) {
    const fb = analyze(text);
    return { status: 'fallback', reason: '未配置模型，已使用本地引擎', html: fb.html, text: fb.text };
  }

  try {
    const rules = loadRules();
    /* 前端累计已问过的问法与编号，服务端据此去重，避免两轮问同一件事 */
    const askedIds = Array.isArray(body.asked) ? body.asked.map(String) : [];
    const askedTexts = Array.isArray(body.askedTexts) ? body.askedTexts.map(String) : [];
    const u = await understand(text, answers, askedTexts);
    const questions = buildQuestions(u.missing, rules, cfg.maxFollowUpQuestions)
      .filter(q => !askedIds.includes(String(q.id)))
      .filter(q => !askedTexts.some(t => String(q.question).trim() === String(t).trim()));

    if (questions.length && !body.skipQuestions && roundsLeft) {
      return {
        status: 'need_info',
        summary: u.summary,
        slots: u.slots,
        questions,
        round: rounds,
        maxRounds,
        reason: '这是第 ' + (rounds + 1) + ' 轮追问，共 ' + maxRounds + ' 轮',
        outOfScope: u.outOfScope,
        outOfScopeReason: u.outOfScopeReason,
        rulesApproved: rulesApproved(rules)
      };
    }

    const composed = await compose(text, answers, { useWeb, webCallsUsed: body.webCallsUsed || 0 });
    return {
      status: 'done',
      summary: u.summary,
      slots: u.slots,
      /* 追问轮次用尽仍有缺口时，如实告诉调解员报告是按现有信息写的 */
      pendingInfo: (questions.length && roundsLeft === false) ? questions.map(q => q.question) : [],
      outOfScope: u.outOfScope,
      outOfScopeReason: u.outOfScopeReason,
      rulesApproved: rulesApproved(rules),
      sections: composed.sections,
      citationsOk: composed.citationsOk,
      issues: composed.issues,
      context: composed.context,
      web: composed.web,
      disclaimer: '本报告由 AI 生成，须由调解员核实后使用。'
    };
  } catch (err) {
    try {
      const fb = analyze(text);
      return {
        status: 'fallback',
        reason: '模型调用失败（' + (err.code || 'ERROR') + '），已降级到本地引擎',
        raw: err.partial || err.rawText || '',
        html: fb.html, text: fb.text
      };
    } catch (e2) {
      return { status: 'error', reason: String((e2 && e2.message) || e2) };
    }
  }
}
