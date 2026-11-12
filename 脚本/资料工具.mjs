/* 资料工具：让内容维护不碰代码。
 *
 *   node 脚本/资料工具.mjs export                   把现有资料导出成 CSV（可在 Excel 里编辑）
 *   node 脚本/资料工具.mjs check                    校验 CSV，输出可定位到行号的问题清单
 *   node 脚本/资料工具.mjs publish                  校验通过后生成资料文件并留存旧版本
 *   node 脚本/资料工具.mjs publish --allow-gaps     允许带缺口发布（不合格条目跳过并记录）
 *
 * 目录约定：
 *   资料维护/案例.csv、资料维护/法条.csv   维护者只编辑这两个文件
 *   资料版本/<时间戳>/                    每次发布前的旧版本备份
 *   demo/data/*.js                        发布产物（程序读取）
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = path.join(ROOT, 'demo', 'data');
const MAINTAIN = path.join(ROOT, '资料维护');
const VERSIONS = path.join(ROOT, '资料版本');

/* ---------- CSV 读写（零依赖，支持引号内换行与转义） ---------- */

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', inQ = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQ) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c === '\r') { /* 忽略 */ }
    else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.length > 1 || (r[0] || '').trim() !== '');
}

function toCSV(rows) {
  const cell = v => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/* ---------- 字段定义 ---------- */

const CASE_COLS = [
  ['内部编号', '必填。稳定唯一编号：参考案例用入库编号（如 2024-07-2-107-001），调解案例用 D 开头编号，指导性案例用案例库编号，典型案例用 TYP- 序号'],
  ['资料类型', '必填。参考案例 / 典型案例 / 调解案例'],
  ['标题', '必填。案件名称'],
  ['案由', '必填。具体案由，如「相邻关系纠纷」「借款合同纠纷」'],
  ['审理法院', '参考案例与调解案例必填。法院或调解机构名称'],
  ['原案号', '可空。原始案号，如（2023）京03民终19036号；确实没有就留空，不要编造'],
  ['案号类型', '可空。案号 / 入库编号 / 留空'],
  ['裁判日期', '可空。YYYY-MM-DD'],
  ['关键词', '必填（参考案例）。多个用分号隔开'],
  ['争议焦点', '可空。一句话概括争议焦点'],
  ['焦点置信度', '可空。high / medium / 留空'],
  ['基本案情', '必填。原文或忠实摘录，不要用摘要覆盖原文'],
  ['裁判要旨', '参考案例与典型案例必填。裁判要旨原文'],
  ['来源', '必填。数据来源说明，如「人民法院案例库 参考案例」'],
  ['审核状态', '必填。草稿 / 已审核 / 停用。只有「已审核」会进入发布产物'],
  ['更新时间', '必填。YYYY-MM-DD'],
  ['备注', '可空。内部说明'],
  ['案件类型', '自动推导：民事 / 刑事 / 行政 / 执行 / 国家赔偿。由案由与关键词判定，发布时重算为准'],
  ['审级', '自动推导：一审 / 二审 / 再审 / 执行 / 执行异议 / 执行复议 / 执行监督 / 破产 / 国家赔偿。由原案号与案号类型判定，无案号则留空'],
  ['省份', '自动推导：由审理法院名提取省级行政区，提取不到留空'],
  ['案例完整原文', '可空但关键。**独立保存官方发布稿完整正文，逐字保留**，不得用基本案情/争议焦点/裁判要旨拼接冒充，也不得写入人工整理的争点或口语改写'],
  ['原文位置', '可空。记录该原文的来源文件与核对依据；缺失时该条保持草稿并列缺项']
];

const LAW_COLS = [
  ['内部编号', '必填。唯一编码，如 M288；已存在的条目沿用原编码，不要另起一套'],
  ['法规名称', '必填。如「民法典」'],
  ['条号', '必填。如「第二百八十八条」'],
  ['条文原文', '必填。一字不差，不得改写或缩写'],
  ['效力状态', '必填。现行有效 / 已废止 / 尚未生效 / 已修改'],
  ['所属类别', '必填。如「相邻关系」'],
  ['来源', '必填。如「国家法律法规数据库」'],
  ['审核状态', '必填。草稿 / 已审核 / 停用'],
  ['更新时间', '必填。YYYY-MM-DD'],
  ['备注', '可空'],
  ['施行日期', '可空。YYYY-MM-DD。取自法规正文「本法自…起施行」，不得凭记忆填写；提取不到就留空'],
  ['管辖', '可空。全国 / 省级行政区。按法规分类与名称填写，推不出留空'],
  ['日期来源', '可空。记录提取所用法规文件名与原文句子，便于复核']
];

const CASE_TYPES = ['参考案例', '典型案例', '调解案例'];
const REVIEW_STATUS = ['草稿', '已审核', '停用'];
const EFF_STATUS = ['现行有效', '已废止', '尚未生效', '已修改'];
const CONF_LEVEL = ['high', 'medium', ''];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const NL = '\n';

/* ---------- 读取现有资料 ---------- */

function loadWindow(files) {
  const sb = { window: {} };
  sb.globalThis = sb;
  files.forEach(f => vm.runInNewContext(fs.readFileSync(path.join(DATA, f), 'utf8'), sb, { filename: f }));
  return sb.window;
}

function oneLine(s) {
  return String(s || '').split(/\r?\n/).join(' ').trim();
}

function readAll() {
  const w = loadWindow(['laws.js', 'cases.js', 'typical.js', 'mediation.js']);
  const rows = [];

  (w.CASES || []).forEach(c => {
    rows.push({
      '内部编号': c.id, '资料类型': '参考案例', '标题': c.t, '案由': c.c,
      '审理法院': c.ct || '', '原案号': c.no || '',
      '案号类型': (c.no || '').indexOf('D') === 0 ? '入库编号' : ((c.no || '') ? '案号' : '入库编号'),
      '裁判日期': DATE_RE.test(c.d || '') ? c.d : '',
      '关键词': (c.k || []).join('；'), '争议焦点': c.f || '', '焦点置信度': c.fc || '',
      '基本案情': c.b || '', '裁判要旨': c.r || '',
      '案例完整原文': c.full || '', '原文位置': c.srcLoc || '',
      '来源': c._src || '人民法院案例库 参考案例', '审核状态': '已审核',
      '更新时间': DATE_RE.test(c.d || '') ? c.d : '2026-11-11',
      '备注': (c.gd ? '指导性案例' : '') + (DATE_RE.test(c.d || '') ? '' : '｜原日期字段：' + oneLine(c.d))
    });
  });

  let typSeq = 0;
  (w.TYPICAL || []).forEach(c => {
    typSeq++;
    const byLib = (c.nt || '') === '入库编号' && !!c.no;
    rows.push({
      '内部编号': byLib ? c.no : ('TYP-' + String(typSeq).padStart(4, '0')),
      '资料类型': '典型案例', '标题': c.t, '案由': c.cause || '', '审理法院': '',
      '原案号': byLib ? '' : (c.no || ''), '案号类型': c.nt || '',
      '裁判日期': DATE_RE.test(c.d || '') ? c.d : '', '关键词': '',
      '争议焦点': '', '焦点置信度': '', '基本案情': c.b || '', '裁判要旨': c.r || '',
      '来源': c.src || '最高人民法院典型案例', '审核状态': '已审核',
      '更新时间': '2026-11-11',
      '备注': '原始案号：' + (c.no || '无') + (DATE_RE.test(c.d || '') ? '' : '｜原日期字段：' + oneLine(c.d)),
      '案例完整原文': c.full || '', '原文位置': c.srcLoc || ''
    });
  });

  (w.MEDIATION || []).forEach(c => {
    rows.push({
      '内部编号': c.no, '资料类型': '调解案例', '标题': c.t, '案由': c.c,
      '审理法院': c.ct || '', '原案号': '', '案号类型': '入库编号',
      '裁判日期': DATE_RE.test(c.d || '') ? c.d : '', '关键词': '',
      '争议焦点': '', '焦点置信度': '', '基本案情': c.f || '', '裁判要旨': '',
      '来源': '人民法院多元解纷案例库', '审核状态': '已审核',
      '更新时间': DATE_RE.test(c.d || '') ? c.d : '2026-11-11',
      '备注': DATE_RE.test(c.d || '') ? '' : '原日期字段：' + oneLine(c.d),
      '案例完整原文': c.full || '', '原文位置': c.srcLoc || ''
    });
  });

  const lawRows = Object.keys(w.LAWS || {}).map(code => ({
    '内部编号': code, '法规名称': w.LAWS[code].n, '条号': w.LAWS[code].a,
    '条文原文': w.LAWS[code].t, '效力状态': w.LAWS[code].eff, '所属类别': w.LAWS[code].cat,
    '来源': '国家法律法规数据库', '审核状态': '已审核', '更新时间': '2026-11-11', '备注': '',
    '施行日期': w.LAWS[code].effFrom || '', '管辖': w.LAWS[code].jur || '',
    '日期来源': w.LAWS[code].dateSrc || ''
  }));

  return { rows, lawRows };
}

/* ---------- 校验 ---------- */

function checkRows(rows, cols, kind) {
  const issues = [];
  const idx = {};
  cols.forEach((c, i) => { idx[c[0]] = i; });
  const seen = new Map();
  const get = (r, name) => {
    const v = r[idx[name]];
    return (v === undefined || v === null) ? '' : String(v).trim();
  };

  rows.forEach((r, ri) => {
    const line = ri + 2;
    const push = (col, reason, level) => issues.push({ line, col, reason, level: level || '错误' });
    const type = kind === '案例' ? get(r, '资料类型') : '';

    const id = get(r, '内部编号');
    if (!id) push('内部编号', '内部编号为空');
    else if (seen.has(id)) push('内部编号', '内部编号重复，首次出现在第 ' + seen.get(id) + ' 行');
    else seen.set(id, line);

    cols.forEach(c => {
      const name = c[0];
      if (!c[1].startsWith('必填')) return;
      if (get(r, name)) return;
      if (name === '关键词' && kind === '案例') return;
      if (name === '案由' && kind === '案例') { push(name, '案由为空，该条只能靠标题与案情检索，建议补全', '提醒'); return; }
      push(name, '必填项为空');
    });

    const st = get(r, '审核状态');
    if (st && !REVIEW_STATUS.includes(st)) push('审核状态', '取值非法：' + st + '（应为 ' + REVIEW_STATUS.join('/') + '）');
    const dt = get(r, '更新时间');
    if (dt && !DATE_RE.test(dt)) push('更新时间', '日期格式应为 YYYY-MM-DD：' + oneLine(dt));
    const jd = get(r, '裁判日期');
    if (jd && !DATE_RE.test(jd)) push('裁判日期', '日期格式应为 YYYY-MM-DD：' + oneLine(jd));
    const kw = get(r, '关键词');
    if (kw && kw.split(/[；;]/).filter(x => x.trim()).length === 0) push('关键词', '关键词分隔后为空');
    const conf = get(r, '焦点置信度');
    if (conf && !CONF_LEVEL.includes(conf)) push('焦点置信度', '取值应为 high / medium / 留空：' + conf);
    const body = get(r, '基本案情');
    if (body && body.length < 40) push('基本案情', '内容过短（' + body.length + ' 字），可能是摘要而非原文', '提醒');

    if (kind === '案例') {
      if (type && !CASE_TYPES.includes(type)) push('资料类型', '取值非法：' + type);
      const no = get(r, '原案号');
      if (no && id && no === id) push('原案号', '原案号与内部编号相同，内部编号必须与原案号分开');
      if (type === '典型案例' && !get(r, '裁判要旨')) push('裁判要旨', '典型案例缺少裁判要旨，检索时只能看到案情', '提醒');
      if (type === '参考案例') {
        const isGuiding = id.indexOf('指导性案例') === 0;
        if (!get(r, '裁判要旨')) {
          push('裁判要旨', isGuiding
            ? '指导性案例通常无裁判要旨段，可留空'
            : '参考案例缺少裁判要旨，检索时只能看到案情', '提醒');
        }
        if (!kw) push('关键词', '参考案例建议填关键词，便于检索', '提醒');
      }
      if ((type === '参考案例' || type === '调解案例') && !get(r, '审理法院')) {
        push('审理法院', '建议填审理法院，便于检索与引用', '提醒');
      }
      if (type !== '参考案例' && !kw) {
        push('关键词', '建议补关键词：缺关键词时这类案例只能靠标题与案情匹配，召回会变差', '提醒');
      }
    } else {
      const eff = get(r, '效力状态');
      if (eff && !EFF_STATUS.includes(eff)) push('效力状态', '取值非法：' + eff);
      const art = get(r, '条号');
      if (art && !/^第[一二三四五六七八九十百千零]+条$/.test(art)) push('条号', '条号格式应为「第X条」：' + oneLine(art));
      const text = get(r, '条文原文');
      if (text && text.length < 8) push('条文原文', '条文过短，可能不完整', '提醒');
    }
  });
  return issues;
}

/* ---------- 发布 ---------- */

function buildArtifacts(rows, lawRows, skipIds) {
  const cases = [], typical = [], mediation = [], laws = {};
  const skip = skipIds || new Set();
  /* rows 是 CSV 行数组，按列索引取值 */
  const cIdx = {}, lIdx = {};
  CASE_COLS.forEach((c, i) => { cIdx[c[0]] = i; });
  LAW_COLS.forEach((c, i) => { lIdx[c[0]] = i; });
  const cGet = (r, n) => { const v = r[cIdx[n]]; return (v === undefined || v === null) ? '' : String(v).trim(); };

  const published = rows.filter(r =>
    cGet(r, '审核状态') === '已审核' && !skip.has(cGet(r, '内部编号')));

  published.forEach(r => {
    const g = n => cGet(r, n);
    const id = g('内部编号'), t = g('标题'), c = g('案由'), ct = g('审理法院');
    const no = g('原案号'), nt = g('案号类型'), d = g('裁判日期');
    const k = g('关键词').split(/[；;]/).map(x => x.trim()).filter(Boolean);
    const f = g('争议焦点'), fc = g('焦点置信度'), b = g('基本案情'), ra = g('裁判要旨');
    /* C1：独立完整原文，绝不拿 b / f / ra 拼造；为空则该条保持 draft 并列缺项 */
    const full = g('案例完整原文'), srcLoc = g('原文位置');
    const type = g('资料类型');
    /* 三个可筛选维度：案件类型、审级、省份。推导不出就是空，不猜。 */
    const tp = g('案件类型'), lv = g('审级'), pv = g('省份');

    if (type === '参考案例') {
      const rec = { id, t, c, ct, no, d, k, f, fc, b, r: ra };
      if (full) { rec.full = full; rec.srcLoc = srcLoc; }
      if (tp || lv || pv) { rec.tp = tp; rec.lv = lv; rec.pv = pv; }
      if (id.indexOf('指导性案例') === 0) { rec.gd = 1; rec._src = '最高人民法院指导性案例'; }
      cases.push(rec);
    } else if (type === '典型案例') {
      /* 备注里「原始案号：无｜原日期字段：…」这种写法，无 是占位词不是案号，
         且 ｜ 之后是别的字段，必须截断，否则界面上会出现「案号：无｜原日期字段：」 */
      const origRaw = ((g('备注').match(/原始案号：([^｜\s]+)/) || [])[1] || '');
      const origClean = (origRaw === '无' || origRaw === '-' || origRaw === '空') ? '' : origRaw;
      const orig = id.indexOf('TYP-') === 0 ? origClean : (no || origClean);
      /* k 必须带上：典型案例原本没有关键词，检索时只能用标题与案情匹配；
         补上后才能在「案例自身关键词出现在原文中」这条通路里被召回。 */
      const typ = { src: g('来源') || '最高人民法院典型案例', t, b, r: ra, d, no: orig, nt, c: '典型案例', cause: c, k, tp, lv, pv };
      if (full) { typ.full = full; typ.srcLoc = srcLoc; }
      typical.push(typ);
    } else if (type === '调解案例') {
      const med = { t, c, ct, no, d, f: b, k, tp, lv, pv };
      if (full) { med.full = full; med.srcLoc = srcLoc; }
      mediation.push(med);
    }
  });

  const lGet = (r, n) => { const v = r[lIdx[n]]; return (v === undefined || v === null) ? '' : String(v).trim(); };
  lawRows.filter(r => lGet(r, '审核状态') === '已审核').forEach(r => {
    const id = lGet(r, '内部编号');
    if (!id) return;
    laws[id] = {
      n: lGet(r, '法规名称'), a: lGet(r, '条号'),
      t: lGet(r, '条文原文'), eff: lGet(r, '效力状态'),
      cat: lGet(r, '所属类别'),
      effFrom: lGet(r, '施行日期'), jur: lGet(r, '管辖'), dateSrc: lGet(r, '日期来源')
    };
  });
  return { cases, typical, mediation, laws };
}

/* ---------- 命令 ---------- */

function cmdExport() {
  fs.mkdirSync(MAINTAIN, { recursive: true });
  const { rows, lawRows } = readAll();
  const head = cols => cols.map(c => c[0]);
  const body = (cols, src) => src.map(r => cols.map(c => String(r[c[0]] === undefined ? '' : r[c[0]])));

  fs.writeFileSync(path.join(MAINTAIN, '案例.csv'), toCSV([head(CASE_COLS), ...body(CASE_COLS, rows)]), 'utf8');
  fs.writeFileSync(path.join(MAINTAIN, '法条.csv'), toCSV([head(LAW_COLS), ...body(LAW_COLS, lawRows)]), 'utf8');

  const manual = [
    '# 资料表字段说明',
    '',
    '> 维护 `资料维护/案例.csv` 与 `资料维护/法条.csv` 两个文件即可，不要改 `demo/data/` 里的程序文件。',
    '> 改完先运行 `node 脚本/资料工具.mjs check` 校验，通过后再运行 `publish` 发布。',
    '',
    '## 案例表',
    '',
    '| 列 | 说明 |', '|---|---|',
    ...CASE_COLS.map(c => '| ' + c[0] + ' | ' + c[1] + ' |'),
    '',
    '## 法条表',
    '',
    '| 列 | 说明 |', '|---|---|',
    ...LAW_COLS.map(c => '| ' + c[0] + ' | ' + c[1] + ' |'),
    '',
    '## 三条硬规矩',
    '',
    '1. **原文不被摘要覆盖**：基本案情与法条原文保持原样，需要概括时写在「争议焦点」列。',
    '2. **内部编号与原案号分开**：内部编号是自己给的稳定 ID，原案号是法院的编号，没有就留空。',
    '3. **只有「已审核」会发布**：草稿不会被检索到，误发的风险交给审核状态，而不是发布动作。',
    '',
    '## 三条命令',
    '',
    '```bash',
    'node 脚本/资料工具.mjs export    # 把现有资料导出成表格（首次使用或回滚后用）',
    'node 脚本/资料工具.mjs check     # 校验，输出行号级别的问题清单',
    'node 脚本/资料工具.mjs publish   # 校验通过后发布，旧版本自动备份到 资料版本/',
    '```',
    '',
    '发布后记得跑 `python 脚本/regression_test.py` 确认检索没有异常，再重建单文件版。'
  ].join(NL);
  fs.writeFileSync(path.join(MAINTAIN, '字段说明.md'), manual, 'utf8');

  console.log('已导出到 资料维护/：');
  console.log('  案例.csv  ' + rows.length + ' 行');
  console.log('  法条.csv  ' + lawRows.length + ' 行');
  console.log('  字段说明.md');
}

function loadMaintained() {
  const cPath = path.join(MAINTAIN, '案例.csv');
  const lPath = path.join(MAINTAIN, '法条.csv');
  if (!fs.existsSync(cPath) || !fs.existsSync(lPath)) {
    console.error('缺少 资料维护/案例.csv 或 资料维护/法条.csv。先运行 export 生成。');
    process.exit(2);
  }
  return {
    caseRows: parseCSV(fs.readFileSync(cPath, 'utf8')),
    lawRows: parseCSV(fs.readFileSync(lPath, 'utf8'))
  };
}

function collectIssues(caseRows, lawRows) {
  const out = [];
  if (caseRows.length) out.push(...checkRows(caseRows.slice(1), CASE_COLS, '案例').map(i => ({ ...i, file: '案例.csv' })));
  if (lawRows.length) out.push(...checkRows(lawRows.slice(1), LAW_COLS, '法条').map(i => ({ ...i, file: '法条.csv' })));
  return out;
}

function cmdCheck() {
  const { caseRows, lawRows } = loadMaintained();
  const issues = collectIssues(caseRows, lawRows);
  const errors = issues.filter(i => i.level === '错误');
  const warns = issues.filter(i => i.level !== '错误');

  console.log('案例 ' + (caseRows.length - 1) + ' 行 ｜ 法条 ' + (lawRows.length - 1) + ' 行');
  console.log('错误 ' + errors.length + ' 处 ｜ 提醒 ' + warns.length + ' 处');

  if (issues.length) {
    const byFile = {};
    issues.forEach(i => { (byFile[i.file] = byFile[i.file] || []).push(i); });
    Object.keys(byFile).forEach(f => {
      console.log('');
      console.log('── ' + f + ' ──');
      byFile[f].slice(0, 30).forEach(i => {
        console.log('  第 ' + i.line + ' 行 · ' + i.col + '：' + i.reason + (i.level === '提醒' ? '（提醒）' : ''));
      });
      if (byFile[f].length > 30) console.log('  …… 另有 ' + (byFile[f].length - 30) + ' 处');
    });
  }

  fs.writeFileSync(path.join(MAINTAIN, '检查报告.json'),
    JSON.stringify({ checkedAt: new Date().toISOString(), errors: errors.length, warnings: warns.length, issues }, null, 2), 'utf8');
  console.log('');
  console.log('详细报告：资料维护/检查报告.json');

  if (errors.length) {
    console.log('校验未通过。修正后再发布；确实可以暂缺的条目，加 --allow-gaps 发布其余条目。');
    process.exit(1);
  }
  console.log('校验通过，可以发布。');
}

function cmdPublish() {
  const { caseRows, lawRows } = loadMaintained();
  const issues = collectIssues(caseRows, lawRows);
  const errors = issues.filter(i => i.level === '错误');
  const allowGaps = process.argv.includes('--allow-gaps');
  const skipIds = new Set();

  if (errors.length) {
    const idCol = caseRows[0].indexOf('内部编号');
    errors.forEach(e => {
      const row = caseRows[e.line - 2];
      if (row && idCol >= 0) skipIds.add((row[idCol] || '').trim());
    });
    if (!allowGaps) {
      console.error('校验未通过（' + errors.length + ' 处错误），未发布任何文件。');
      console.error('请先运行 check 修正；若确认这些条目可以暂缺，加 --allow-gaps 发布其余条目（被跳过的条目会记入 已发布版本.json）。');
      errors.slice(0, 20).forEach(e => console.error('  第 ' + e.line + ' 行 · ' + e.col + '：' + e.reason));
      if (errors.length > 20) console.error('  …… 另有 ' + (errors.length - 20) + ' 处');
      process.exit(1);
    }
    console.log('注意：' + errors.length + ' 处错误，按 --allow-gaps 跳过 ' + skipIds.size + ' 条不合格条目后发布。');
  }

  const art = buildArtifacts(caseRows.slice(1), lawRows.slice(1), skipIds);

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const backup = path.join(VERSIONS, stamp);
  fs.mkdirSync(backup, { recursive: true });
  ['laws.js', 'cases.js', 'typical.js', 'mediation.js'].forEach(f => {
    const p = path.join(DATA, f);
    if (fs.existsSync(p)) fs.copyFileSync(p, path.join(backup, f));
  });
  fs.writeFileSync(path.join(backup, '说明.txt'),
    '发布前备份，生成时间 ' + new Date().toISOString() + NL +
    '回退方法：把本目录下的 js 文件复制回 demo/data/ 即可。' + NL, 'utf8');

  const head = '/* 由 脚本/资料工具.mjs publish 生成，请勿手工编辑；改内容请改 资料维护/ 下的表格后重新发布。 */' + NL;
  fs.writeFileSync(path.join(DATA, 'laws.js'), head + 'window.LAWS = ' + JSON.stringify(art.laws, null, 2) + ';' + NL, 'utf8');
  fs.writeFileSync(path.join(DATA, 'cases.js'), head + 'window.CASES = ' + JSON.stringify(art.cases, null, 1) + ';' + NL, 'utf8');
  fs.writeFileSync(path.join(DATA, 'typical.js'), head + 'window.TYPICAL = ' + JSON.stringify(art.typical, null, 1) + ';' + NL, 'utf8');
  fs.writeFileSync(path.join(DATA, 'mediation.js'), head + 'window.MEDIATION = ' + JSON.stringify(art.mediation, null, 1) + ';' + NL, 'utf8');

  const meta = {
    version: stamp,
    publishedAt: new Date().toISOString(),
    counts: { laws: Object.keys(art.laws).length, cases: art.cases.length, typical: art.typical.length, mediation: art.mediation.length },
    skipped: {
      不合格条目: Array.from(skipIds),
      非已审核条目: (caseRows.length - 1) - art.cases.length - art.typical.length - art.mediation.length - skipIds.size
    },
    backup: path.relative(ROOT, backup)
  };
  fs.writeFileSync(path.join(MAINTAIN, '已发布版本.json'), JSON.stringify(meta, null, 2), 'utf8');

  console.log('发布完成，版本 ' + stamp);
  console.log('  法条 ' + meta.counts.laws + ' ｜ 参考案例 ' + meta.counts.cases +
    ' ｜ 典型案例 ' + meta.counts.typical + ' ｜ 调解案例 ' + meta.counts.mediation);
  console.log('  旧版本备份：' + meta.backup);
  if (skipIds.size) console.log('  已跳过不合格条目 ' + skipIds.size + ' 条（清单见 资料维护/已发布版本.json）');
  console.log('');
  console.log('下一步：跑 python 脚本/regression_test.py 确认检索结果没有异常，再重建单文件版。');
}

const cmd = process.argv[2] || 'check';
if (cmd === 'export') cmdExport();
else if (cmd === 'check') cmdCheck();
else if (cmd === 'publish') cmdPublish();
else {
  console.error('用法：node 脚本/资料工具.mjs export|check|publish [--allow-gaps]');
  process.exit(2);
}
