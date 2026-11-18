// 资料库分层：把 index.html 里的 RULES 拆成「引擎配置」与「调解指引」
// 产出 demo/data/guide.js（六类可维护文本）与 demo/data/template.js（文书模板）
// 并把 RULES 精简为只剩分类与法律映射，运行时与 GUIDE 合并。
//
// 用法：node 脚本/split_library.mjs [--dry]

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const HTML = path.join(ROOT, 'demo', 'index.html');
const DRY = process.argv.includes('--dry');

let src = fs.readFileSync(HTML, 'utf8');

const START = 'const RULES = ';
const at = src.indexOf(START);
if (at < 0) throw new Error('找不到 RULES 定义');

// 从 = 后的 { 开始做括号配对，避免正则误伤
let i = src.indexOf('{', at);
let depth = 0, end = -1, inStr = null, esc = false;
for (let p = i; p < src.length; p++) {
  const ch = src[p];
  if (inStr) {
    if (esc) { esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === inStr) inStr = null;
    continue;
  }
  if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
  if (ch === '{') depth++;
  else if (ch === '}') { depth--; if (depth === 0) { end = p; break; } }
}
if (end < 0) throw new Error('RULES 括号未闭合');

const literal = src.slice(i, end + 1);
const RULES = vm.runInNewContext('(' + literal + ')', {}, { timeout: 5000 });
const keys = Object.keys(RULES);
console.log('类别数：' + keys.length + ' → ' + keys.join(', '));

const GUIDE_FIELDS = ['issues', 'logic', 'plans', 'talk', 'risk', 'agreeHeads'];
const ENGINE_FIELDS = ['name', 'strong', 'weak', 'laws', 'lawUse', 'cause', 'causeAliases'];

const guide = {};
const engine = {};
for (const k of keys) {
  guide[k] = {};
  for (const f of GUIDE_FIELDS) guide[k][f] = RULES[k][f];
  engine[k] = {};
  for (const f of ENGINE_FIELDS) engine[k][f] = RULES[k][f];
}

const guideText =
  '/* 调解指引：争点清单、判断逻辑、三档方案、话术、风险与协议要点\n' +
  '   本文件为可直接维护的资料层，改动后重新构建单文件版即可生效。 */\n' +
  'window.GUIDE = ' + JSON.stringify(guide, null, 2) + ';\n';

const templateText = `/* 文书模板：七段报告标题与人民调解协议书骨架
   条款留白由调解员据实填写，不得预先替当事人作出意思表示。 */
window.TEMPLATE = {
  report: {
    ident:  ['案件识别', '结构化抽取结果'],
    focus:  ['争议焦点识别', '待核实项以标记标出'],
    law:    ['法律底线', '逐条标注效力状态与来源'],
    cases:  ['同类纠纷处理倾向', ''],
    plan:   ['调解方案与话术', '三档方案，按对抗程度递进'],
    agree:  ['调解协议草案', '可打印，条款待填'],
    risk:   ['风险提示与转介', '合规优先于效率']
  },
  agree: {
    title: '人民调解协议书',
    parties: '当事人：甲方（　　　　　　，身份证号：　　　　　　）；乙方（　　　　　　，身份证号：　　　　　　）。',
    brief: '纠纷简要情况：（由调解员据实填写，写明时间、地点、经过与争议事项）',
    disputePrefix: '争议事项与各方责任：经调解，双方确认本案争议事项为：',
    duty: '各方责任：（由调解员根据查明的事实填写，写清各方过错与责任承担）',
    lead: '经调解，双方自愿达成如下协议：',
    effect: '本协议自各方当事人签名、盖章或者按指印，人民调解员签名并加盖人民调解委员会印章之日起生效。协议一式三份，当事人各执一份，人民调解委员会留存一份。',
    sign: '甲方（签名/指印）：＿＿＿＿＿＿　　乙方（签名/指印）：＿＿＿＿＿＿<br>人民调解员（签名）：＿＿＿＿＿＿　　人民调解委员会（盖章）：＿＿＿＿＿＿<br>签订日期：　　　年　　月　　日',
    formatNote: '格式依据：《人民调解法》第二十九条。协议条款为框架草案，须由调解员根据双方实际合意填写，不得预先替当事人作出意思表示。'
  },
  jc: {
    title: '司法确认提示',
    items: [
      ['时限', '自调解协议生效之日起三十日内提出，逾期不再受理，只能另行起诉。'],
      ['方式', '由双方当事人共同向人民法院提出，单方申请不予受理。'],
      ['效力', '人民法院确认协议有效后，一方拒绝履行或者未全部履行的，对方可以直接申请强制执行。'],
      ['不予确认', '协议被确认无效的，当事人可以通过调解变更原协议、重新达成协议，也可以向人民法院起诉。'],
      ['建议', '涉及金钱给付且金额较大、或对方履行能力存疑的，建议在三十日内申请确认；即时履行完毕的小额纠纷可不申请。']
    ],
    basis: '依据：《人民调解法》第三十三条'
  }
};
`;

const slimRules =
  'const RULES = ' + JSON.stringify(engine, null, 2) + ';\n' +
  '/* 资料库分层：调解指引与文书模板分别在 data/guide.js、data/template.js 中维护，\n' +
  '   加载后合并回 RULES，引擎侧读取方式不变。 */\n' +
  'if(window.GUIDE) Object.keys(RULES).forEach(function(k){ if(window.GUIDE[k]) Object.assign(RULES[k], window.GUIDE[k]); });\n';

let out = src.slice(0, at) + slimRules + src.slice(end + 2); // end+2 跳过原来的 '};' 之后…见下方修正
// 上面 slice(end+2) 会吃掉 ';'，改为精确定位
out = src.slice(0, at) + slimRules + src.slice(src.indexOf(';', end) + 1);

console.log('guide.js ' + (Buffer.byteLength(guideText) / 1024).toFixed(0) + ' KB');
console.log('template.js ' + (Buffer.byteLength(templateText) / 1024).toFixed(0) + ' KB');
console.log('RULES ' + (Buffer.byteLength(literal) / 1024).toFixed(0) + ' KB → ' + (Buffer.byteLength(slimRules) / 1024).toFixed(0) + ' KB');

if (DRY) { console.log('干跑，未写入'); process.exit(0); }

fs.writeFileSync(path.join(ROOT, 'demo', 'data', 'guide.js'), guideText, 'utf8');
fs.writeFileSync(path.join(ROOT, 'demo', 'data', 'template.js'), templateText, 'utf8');
fs.writeFileSync(HTML, out, 'utf8');
console.log('已写入 guide.js / template.js，并精简 index.html 的 RULES');
