/* 回归夹具：在 Node 里加载 demo/index.html 的真实脚本与数据，
   用桩件顶掉 DOM，直接调用页面里的 classify / searchCases / detectRisk。
   用法：node regression_harness.js <inputs.json>
   输入：[{"n":"名称","t":"案情文本"}]
   输出：{"ok":true,"version":"...","results":[...]} */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.dirname(path.dirname(path.resolve(__filename)));
const DEMO = path.join(ROOT, 'demo');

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
function qs(sel) {
  if (!elCache.has(sel)) elCache.set(sel, makeEl());
  return elCache.get(sel);
}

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

// 1) 数据文件
['laws.js', 'cases.js', 'typical.js', 'mediation.js', 'guide.js', 'template.js'].forEach(f => {
  const p = path.join(DEMO, 'data', f);
  vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, { filename: f });
});

// 2) 页面内联脚本（取最后一个 <script> 块）
const html = fs.readFileSync(path.join(DEMO, 'index.html'), 'utf8');
const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
if (!blocks.length) { console.log(JSON.stringify({ ok: false, error: '未找到内联脚本' })); process.exit(1); }
vm.runInContext(blocks[blocks.length - 1], ctx, { filename: 'index-inline.js' });

const api = vm.runInContext('({RULES, FALLBACK, classify, searchCases, detectRisk, SAMPLES, APP_VERSION})', ctx);

const wantHtml = process.argv.includes('--html');
const inputs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const results = [];
for (const it of inputs) {
  const cls = api.classify(it.t);
  const cat = cls.key ? api.RULES[cls.key] : api.FALLBACK;
  const cf = api.searchCases(cat, it.t);
  const risk = api.detectRisk(it.t);
  const row = {
    n: it.n,
    key: cls.key,
    conf: Math.round(cls.conf * 100) / 100,
    nCase: cf.length,
    risk: risk.length,
    cases: cf.map(c => ({
      t: c.t,
      cause: c.c || '',
      no: c.no || '',
      ty: !!c._ty,
      med: !!c._med,
      src: c._src || ''
    }))
  };
  if (wantHtml) {
    /* render() 不返回字符串，它把结果写进 #out，这里读回桩件缓存 */
    vm.runInContext('render(' + JSON.stringify(it.t) + ')', ctx);
    row.html = qs('#out').innerHTML || '';
  }
  results.push(row);
}

console.log(JSON.stringify({
  ok: true,
  version: api.APP_VERSION,
  ruleCount: Object.keys(api.RULES).length,
  samples: api.SAMPLES.length,
  corpus: {
    cases: sandbox.CASES.length, typical: sandbox.TYPICAL.length, mediation: sandbox.MEDIATION.length,
    laws: Object.keys(sandbox.LAWS).length
  },
  results
}));
