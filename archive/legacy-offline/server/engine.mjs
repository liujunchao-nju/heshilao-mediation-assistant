/* 服务端引擎：在 Node 里加载 demo 页面的真实脚本与资料库，复用同一套
   classify / extract / searchCases / detectRisk / render，避免前后端两份逻辑。
   思路与 脚本/regression_harness.js 同源：用桩件顶掉 DOM，直接调页面函数。 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DEMO = path.join(ROOT, 'demo');
const DATA_FILES = ['laws.js', 'cases.js', 'typical.js', 'mediation.js', 'guide.js', 'template.js'];

function makeEl() {
  const fns = {
    appendChild() {}, removeChild() {}, addEventListener() {}, removeEventListener() {},
    scrollIntoView() {}, focus() {}, blur() {},
    closest() { return makeEl(); },
    setAttribute() {}, getAttribute() { return ''; },
    querySelector() { return makeEl(); }, querySelectorAll() { return []; },
    insertAdjacentHTML() {}, remove() {}, click() {}
  };
  const base = {
    style: {}, dataset: {}, children: [],
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    value: '', textContent: '', innerHTML: '', title: '', disabled: false,
    onclick: null, onchange: null, scrollTop: 0, scrollHeight: 0, offsetHeight: 0
  };
  return new Proxy(base, {
    get(t, k) {
      if (k in t) return t[k];
      if (k in fns) return fns[k];
      if (k === 'nodeType') return 1;
      return undefined;
    },
    set(t, k, v) { t[k] = v; return true; }
  });
}

const elCache = new Map();
const qs = sel => {
  if (!elCache.has(sel)) elCache.set(sel, makeEl());
  return elCache.get(sel);
};

const sandbox = {
  console,
  setTimeout, clearTimeout, setInterval, clearInterval,
  JSON, Math, Date, Object, Array, String, Number, Boolean, RegExp, Error, Promise, parseInt, parseFloat, isNaN,
  prompt: () => '',
  location: { protocol: 'file:', href: 'file:///index.html' },
  navigator: { clipboard: { writeText: () => Promise.resolve() }, userAgent: 'node' },
  localStorage: { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.document = {
  querySelector: qs,
  querySelectorAll: () => [],
  getElementById: qs,
  createElement: () => makeEl(),
  addEventListener: () => {},
  body: makeEl(),
  documentElement: makeEl()
};
sandbox.window.print = () => {};

const ctx = vm.createContext(sandbox);

for (const f of DATA_FILES) {
  vm.runInContext(fs.readFileSync(path.join(DEMO, 'data', f), 'utf8'), ctx, { filename: f });
}

const html = fs.readFileSync(path.join(DEMO, 'index.html'), 'utf8');
const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
if (!blocks.length) throw new Error('未找到页面内联脚本');
vm.runInContext(blocks[blocks.length - 1], ctx, { filename: 'index-inline.js' });

const api = vm.runInContext('({RULES, FALLBACK, classify, searchCases, detectRisk, buildText, APP_VERSION, SAMPLES})', ctx);

export function health() {
  return {
    ok: true,
    version: api.APP_VERSION,
    categories: Object.keys(api.RULES).length,
    samples: api.SAMPLES.length,
    corpus: {
      cases: sandbox.CASES.length,
      typical: sandbox.TYPICAL.length,
      mediation: sandbox.MEDIATION.length,
      laws: Object.keys(sandbox.LAWS).length
    }
  };
}

/* 完整分析：走页面自己的 render()，读回它写进 #out 的 HTML 与纯文本副本 */
export function analyze(text) {
  const t = String(text || '').trim();
  if (t.length < 8) {
    const e = new Error('案情描述过短');
    e.code = 'TOO_SHORT';
    throw e;
  }
  qs('#out').innerHTML = '';
  vm.runInContext('render(' + JSON.stringify(t) + ')', ctx, { timeout: 8000 });

  const cls = api.classify(t);
  const cat = cls.key ? api.RULES[cls.key] : api.FALLBACK;
  const cases = api.searchCases(cat, t);
  const risks = api.detectRisk(t);

  return {
    html: qs('#out').innerHTML || '',
    text: vm.runInContext('lastDoc', ctx) || '',
    stamp: qs('#stamp').textContent || '',
    mode: 'engine',
    key: cls.key || null,
    conf: Math.round((cls.conf || 0) * 100) / 100,
    riskCount: risks.length,
    cases: cases.map(c => ({
      caseId: c.id || '',
      title: c.t || '',
      cause: c.c || '',
      no: c.no || '',
      typical: !!c._ty,
      mediation: !!c._med,
      source: c._src || ''
    }))
  };
}

/* 供引用校验使用的资料索引 */
export function library() {
  const caseIds = [];
  (sandbox.CASES || []).forEach(c => caseIds.push(c.id));
  (sandbox.TYPICAL || []).forEach(c => caseIds.push(c.id));
  (sandbox.MEDIATION || []).forEach(c => caseIds.push(c.id));
  return { laws: sandbox.LAWS || {}, caseIds };
}

/* 分类结果与该类可直接引用的素材（法条清单、法律适用说明、争点与方案要点） */
export function context(text) {
  const t = String(text || '').trim();
  const cls = api.classify(t);
  const cat = cls.key ? api.RULES[cls.key] : api.FALLBACK;
  const lawIds = (cat.laws || []).filter(id => (sandbox.LAWS || {})[id]);
  return {
    key: cls.key || null,
    name: cat.name || '',
    conf: Math.round((cls.conf || 0) * 100) / 100,
    cause: cat.cause || '',
    lawIds,
    laws: lawIds.map(id => ({
      id,
      n: sandbox.LAWS[id].n,
      a: sandbox.LAWS[id].a,
      t: sandbox.LAWS[id].t,
      eff: sandbox.LAWS[id].eff,
      cat: sandbox.LAWS[id].cat
    })),
    lawUse: cat.lawUse || {},
    issues: (cat.issues || []).slice(0, 5),
    plans: (cat.plans || []).map(p => ({ lv: p.lv, name: p.name, body: p.body, cond: p.cond || '' })),
    talk: (cat.talk || []).slice(0, 4)
  };
}

/* 纯检索：不给方案，只返回类案，供后续 Agent 循环单独调用 */
export function search(text, topK = 4) {
  const t = String(text || '').trim();
  const cls = api.classify(t);
  const cat = cls.key ? api.RULES[cls.key] : api.FALLBACK;
  const cases = api.searchCases(cat, t).slice(0, Math.max(1, Math.min(8, topK)));
  return {
    key: cls.key || null,
    conf: Math.round((cls.conf || 0) * 100) / 100,
    count: cases.length,
    cases: cases.map(c => ({
      title: c.t || '',
      cause: c.c || '',
      no: c.no || '',
      typical: !!c._ty,
      mediation: !!c._med,
      basic: (c.b || '').slice(0, 400),
      digest: (c.r || c.f || '').slice(0, 300)
    }))
  };
}
