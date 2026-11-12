/**
 * B1 行为验收：独立加载、稳定 ID、结果契约、口语/混合/范围外检索。
 *
 * 只用仓库占位语料 + 虚构开发样例，不依赖完整私有语料，也不拿占位结果声称召回达标。
 * 完整私有语料的体检由 scripts/b1_gaps.ts 单独执行，结论写入《资料缺项_B1.md》。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLegacyRecords, readLegacyDir, GAP_FULL_TEXT } from '../src/content/legacySource.js';
import { FIXTURE_RECORDS, FIXTURE_TAIL } from '../src/content/fixtures.js';
import { Catalog, isPublishable, rewriteQuery } from '../src/content/catalog.js';
import { createKnowledgeTools, getToolResultValidator, buildToolResult } from '../src/tools/toolResult.js';
import type { ContentRecord } from '../src/content/types.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const LEGACY = path.join(ROOT, 'demo', 'data');
const v = getToolResultValidator();

function tempDataDir(mutate?: (files: Record<string, string>) => void): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'b1-data-'));
  const files: Record<string, string> = {};
  for (const f of ['laws', 'cases', 'typical', 'mediation', 'guide', 'template']) {
    const src = path.join(LEGACY, `${f}.js`);
    if (!existsSync(src)) continue;
    copyFileSync(src, path.join(dir, `${f}.js`));
    files[f] = readFileSync(src, 'utf8');
  }
  if (mutate) {
    mutate(files);
    for (const [f, text] of Object.entries(files)) writeFileSync(path.join(dir, `${f}.js`), text, 'utf8');
  }
  return dir;
}

function assertValidResult(result: unknown, label: string): void {
  const ok = v.validate(result);
  assert.ok(ok, `${label} 不符合 tool.schema.json Result：${v.describe(v.validate)}`);
}

const cleanup = (dir: string) => rmSync(dir, { recursive: true, force: true });

test('独立目录加载：没有 demo/index.html 也能读出六类资料', () => {
  const dir = tempDataDir();
  try {
    assert.equal(existsSync(path.join(dir, 'index.html')), false);
    const r = loadLegacyRecords(dir);
    assert.deepEqual(r.missingFiles, []);
    assert.ok(r.records.length > 0, '应至少读出占位记录');
    assert.ok(r.layerCounts.law >= 1);
    assert.ok(r.layerCounts.reference >= 1);
    assert.ok(r.layerCounts.guide >= 1);
    // 沙箱里确实拿到了全局对象，而不是靠正则猜文本
    const raw = readLegacyDir(dir).data;
    assert.ok(raw.LAWS && Object.keys(raw.LAWS).length >= 1);
    assert.ok(Array.isArray(raw.CASES));
  } finally { cleanup(dir); }
});

test('稳定 ID：重复加载一致，且与数组顺序无关', () => {
  const a = tempDataDir();
  const b = tempDataDir((files) => {
    // 把参考案例数组倒序，证明 ID 不依赖数组下标
    const s = files.cases ?? '';
    const m = s.match(/window\.CASES\s*=\s*(\[[\s\S]*\]);?/);
    if (!m || !m[1]) return;
    const list = JSON.parse(m[1]) as unknown[];
    files.cases = `window.CASES = ${JSON.stringify([...list].reverse())};`;
  });
  try {
    const r1 = loadLegacyRecords(a), r2 = loadLegacyRecords(a), r3 = loadLegacyRecords(b);
    const ids1 = r1.records.map((x) => x.id).sort();
    assert.deepEqual(r2.records.map((x) => x.id).sort(), ids1);
    assert.deepEqual(r3.records.map((x) => x.id).sort(), ids1, '倒序后 ID 必须完全一致');
    assert.equal(new Set(ids1).size, ids1.length, 'ID 不得重复');
    assert.equal(r1.gaps.idCollisions, 0);
  } finally { cleanup(a); cleanup(b); }
});

test('不同层相似标题不撞号，且同层同名标题也不撞', () => {
  const dir = tempDataDir((files) => {
    const same = '王某与李某相邻关系纠纷调解案';
    files.cases = `window.CASES = [{"id":"X-1","t":"${same}","c":"相邻","ct":"某法院","no":"（2020）京01民终1号","b":"参考案情","r":"参考要旨","k":[]}];`;
    files.typical = `window.TYPICAL = [{"t":"${same}","src":"某批次","b":"典型案情","r":"典型意义","k":[]}];`;
    files.mediation = `window.MEDIATION = [{"t":"${same}","c":"相邻","ct":"甲调委会","d":"2023-01-01","f":"要旨甲","k":[]},{"t":"${same}","c":"相邻","ct":"乙调委会","d":"2023-02-02","f":"要旨乙","k":[]}];`;
  });
  try {
    const r = loadLegacyRecords(dir);
    const cases = r.records.filter((x) => x.kind === 'case');
    assert.equal(cases.length, 4, '同名标题的四条记录都要保留');
    const ids = cases.map((x) => x.id);
    assert.equal(new Set(ids).size, 4, '四条记录 ID 必须互不相同');
    assert.equal(new Set(cases.map((x) => x.layer)).size, 3, '参考/典型/调解三层都要出现');
    assert.equal(r.gaps.idCollisions, 0);
  } finally { cleanup(dir); }
});

test('迁移资料一律 draft，缺项如实登记、不编造生效日期与管辖', () => {
  const dir = tempDataDir();
  try {
    const r = loadLegacyRecords(dir);
    assert.ok(r.records.every((x) => x.status === 'draft'), '不得把迁移资料升为已审核');
    const laws = r.records.filter((x) => x.kind === 'law');
    assert.ok(laws.length >= 1);
    for (const law of laws) {
      assert.equal(law.metadata.effectiveFrom, undefined, '旧表没有生效日期，不能编造');
      assert.equal(law.metadata.jurisdiction, undefined, '旧表没有管辖范围，不能编造');
      assert.ok(law.gaps.includes('metadata.effectiveFrom'));
      assert.ok(law.gaps.includes('metadata.jurisdiction'));
      assert.equal(isPublishable(law), false, '缺必填字段的法条不能作为可引用结果');
    }
    assert.ok((r.gaps.byField['metadata.effectiveFrom'] ?? 0) >= 1);
    // C1：案例层没有独立完整原文，sourceText 必须留空，不能拿 b/f/r 拼造
    const cases = r.records.filter((x) => x.kind === 'case');
    assert.ok(cases.length >= 1);
    for (const c of cases) {
      assert.equal(c.sourceText, '', '旧数据无完整原文，sourceText 必须留空');
      assert.ok(c.gaps.includes(GAP_FULL_TEXT), '必须登记「缺独立完整原文」');
      assert.equal(isPublishable(c), false, '缺原文的案例不能作为可引用结果');
    }
    assert.ok(Object.values(cases[0]?.structured ?? {}).some(Boolean),
      '结构化内容仍应保留，供检索与阅读使用');
  } finally { cleanup(dir); }
});

test('补录后的独立原文与法条元数据能被适配器正确读出', () => {
  const dir = tempDataDir((files) => {
    const full = '## 基本案情\n\n原告陈述渗漏经过。\n\n## 裁判理由\n\n法院认为成因已查明。\n\n## 裁判要旨\n\n先定成因再定责任，末句无标点';
    files.cases = 'window.CASES = [{"id":"X-1","t":"补录样例","c":"相邻","ct":"某法院","no":"（2020）京01民终1号","b":"人工整理的基本案情","f":"争点","r":"要旨","k":["漏水"],"full":' + JSON.stringify(full) + ',"srcLoc":"本地 MD 发布稿"}];';
    files.typical = 'window.TYPICAL = [{"t":"典型案例","b":"案情","r":"结果","k":[],"full":' + JSON.stringify(full) + '}];';
    files.mediation = 'window.MEDIATION = [{"t":"调解案例","c":"相邻","ct":"甲调委会","d":"2023-01-01","f":"要旨","k":[],"full":' + JSON.stringify(full) + '}];';
    files.laws = 'window.LAWS = {"M288":{"n":"民法典","a":"第二百八十八条","t":"不动产相邻权利人应当正确处理相邻关系。","eff":"现行有效","cat":"相邻关系","effFrom":"2021-01-01","jur":"全国","dateSrc":"民法典_20200528.md｜本法自2021年1月1日起施行"}};';
  });
  try {
    const r = loadLegacyRecords(dir);
    const cases = r.records.filter((x) => x.kind === 'case');
    assert.ok(cases.length >= 3);
    for (const c of cases) {
      assert.ok(c.sourceText.includes('先定成因再定责任，末句无标点'), '必须逐字读出独立完整原文');
      assert.ok(c.sourceText.includes('## 裁判理由'), '官方章节标题应保留');
      assert.ok(!c.sourceText.includes('人工整理的基本案情'), '结构化摘要不得混入原文');
      assert.ok(!c.gaps.includes(GAP_FULL_TEXT), '已补录就不应再记缺原文');
      assert.equal(isPublishable(c), true, '补录后应成为可引用结果');
    }
    const law = r.records.find((x) => x.kind === 'law')!;
    assert.equal(law.metadata.effectiveFrom, '2021-01-01');
    assert.equal(law.metadata.jurisdiction, '全国');
    assert.ok(law.sourceProvenance?.includes('本法自'));
    assert.equal(isPublishable(law), true);
    assert.ok(!law.gaps.includes('metadata.effectiveFrom'));
    // 走完整检索链路，结果必须符合新契约
    const result = createKnowledgeTools(r.records).search('相邻 漏水 成因');
    assertValidResult(result, '补录后检索');
    assert.ok(result.items.some((i) => i.kind === 'law' && i.metadata?.effectiveFrom));
  } finally { cleanup(dir); }
});

test('C1 三类往返：原文与摘要分离、尾句无标点不丢、适用信息不混进正文', () => {
  const tools = createKnowledgeTools(FIXTURE_RECORDS);
  const result = tools.search('楼上卫生间漏水渗水发霉');
  assertValidResult(result, 'C1 样例检索');
  assert.ok(result.items.length >= 1);

  const ref = result.items.find((i) => i.id === 'ref:DEV-REF-001');
  assert.ok(ref, '带完整原文的参考案例必须能被召回');
  // ① 原文与摘要明显不同，且原文不含结构化摘要的拼装痕迹
  assert.notEqual(ref.sourceText, ref.excerpt);
  assert.ok(!ref.sourceText?.includes('摘要：'));
  assert.ok(!ref.sourceText?.includes('争议焦点：'));
  // ② 尾句无标点仍逐字保留
  assert.ok(ref.sourceText?.endsWith(FIXTURE_TAIL), '原文末尾无标点的尾句必须完整保留');
  assert.ok(!ref.sourceText?.endsWith('…'));
  // ③ 适用限制单独放 metadata，不拼进来源正文
  assert.ok(ref.metadata?.applicabilityNote);
  assert.ok(!ref.sourceText?.includes(String(ref.metadata.applicabilityNote)));
  assert.equal(ref.metadata?.caseKind, 'judgment');

  for (const item of result.items) {
    assert.ok(item.sourceText === undefined || !item.sourceText.endsWith('…'), 'sourceText 不得被截断');
    if (item.sourceText !== undefined) {
      assert.ok(item.excerpt.length <= item.sourceText.length, 'excerpt 不应长于全文');
    }
  }
  // guidance/template 的 appliesTo、fillNotes 单独保留，不被摘录裁掉
  const tpl = result.items.find((i) => i.id === 'tpl:agree');
  if (tpl) {
    assert.ok(tpl.metadata?.fillNotes);
    assert.ok(tpl.metadata?.appliesTo);
    assert.ok(!tpl.sourceText?.includes(String(tpl.metadata.fillNotes)));
  }
});

test('新 metadata 五项能通过 tool Result 校验', () => {
  const tools = createKnowledgeTools(FIXTURE_RECORDS);
  const r = tools.search('调解协议 模板 适用', { limit: 10 });
  assertValidResult(r, '含新 metadata 的结果');
  const all = [...tools.search('漏水 渗水 相邻关系 物业费 噪声 模板 指引 协议', { limit: 10 }).items];
  assert.ok(all.some((i) => i.metadata?.caseKind), 'caseKind 应随结果返回');
  assert.ok(all.some((i) => i.metadata?.applicabilityNote), 'applicabilityNote 应随结果返回');
  assert.ok(all.some((i) => i.metadata?.appliesTo || i.metadata?.fillNotes || i.metadata?.basisIds),
    'appliesTo/fillNotes/basisIds 至少一项应随结果返回');
});

test('全部结果符合 tool Result（多组查询 + kinds 过滤）', () => {
  const tools = createKnowledgeTools(FIXTURE_RECORDS);
  const queries = ['漏水', '物业停水催缴', '噪声扰民', '相邻关系', '量子纠缠实验校准', '', '装修又吵又漏水'];
  for (const q of queries) {
    assertValidResult(tools.search(q), `query=${q}`);
    assertValidResult(tools.search(q, { kinds: ['law'] }), `law-only query=${q}`);
    assertValidResult(tools.search(q, { kinds: ['case', 'guidance'] }), `case/guidance query=${q}`);
  }
  const onlyLaw = tools.search('民法典', { kinds: ['law'], limit: 10 });
  assert.ok(onlyLaw.items.every((i) => i.kind === 'law'), 'kinds 过滤必须生效');
  assert.ok(onlyLaw.items.length >= 1);
});

test('无命中返回 coverage=none，不抛模型错误、不提前拒答', () => {
  const tools = createKnowledgeTools(FIXTURE_RECORDS);
  const result = tools.search('量子纠缠实验的低温校准参数');
  assertValidResult(result, '无命中');
  assert.equal(result.coverage, 'none');
  assert.equal(result.items.length, 0);
  assert.match(result.message, /没有命中/);
  // 空查询也不允许抛错
  assert.doesNotThrow(() => tools.search(''));
});

test('口语改写：口语描述能进入检索并命中规范词资料', () => {
  const rw = rewriteQuery('楼上把我家泡了，天花板都发霉了');
  assert.ok(rw.base.length > 0);
  assert.ok(rw.expansions.includes('漏水') || rw.expansions.includes('渗水'), '泡了应扩展出漏水/渗水');
  const result = createKnowledgeTools(FIXTURE_RECORDS).search('楼上把我家泡了，天花板都发霉了');
  assertValidResult(result, '口语查询');
  assert.ok(result.items.length >= 1, '口语描述不得检索为空');
  assert.ok(result.items.some((i) => i.id.includes('water') || i.title.includes('渗') || i.title.includes('民法典')));
});

test('混合案情：两个类别的信号词都能进入检索，不因混合而短路', () => {
  const rw = rewriteQuery('装修噪声很大，物业还把水停了催我交物业费');
  assert.ok(rw.categories.length >= 2, `应识别多个类别信号，实际 ${rw.categories.join(',')}`);
  const result = createKnowledgeTools(FIXTURE_RECORDS).search('装修噪声很大，物业还把水停了催我交物业费');
  assertValidResult(result, '混合案情');
  assert.ok(result.items.length >= 2, '混合案情应召回多条');
});

test('不在 16 类中的查询仍执行检索，可命中范围外资料', () => {
  const extra: ContentRecord = {
    id: 'ref:DEV-OUT-001', kind: 'case', layer: 'reference',
    title: '【开发模拟·虚构】股东知情权查阅公司章程纠纷',
    locator: '（2022）沪01民终999号',
    sourceLabel: '开发模拟资料包',
    sourceText: '基本案情：股东要求查阅公司章程与会计账簿，公司拒绝提供。裁判要旨：知情权行使目的需正当。本句为开发样例尾部。',
    excerpt: '摘要：股东要求查阅公司章程与会计账簿…',
    structured: { facts: '股东要求查阅公司章程与会计账簿', outcome: '知情权行使目的需正当' },
    keywords: ['股东知情权', '公司章程', '会计账簿'],
    metadata: { caseKind: 'judgment', originalCaseNo: '（2022）沪01民终999号', origin: 'team_compiled' },
    status: 'draft', gaps: [],
  };
  const tools = createKnowledgeTools([...FIXTURE_RECORDS, extra]);
  const q = '股东知情权查阅公司章程被拒绝';
  const rw = rewriteQuery(q);
  assert.equal(rw.categories.length, 0, '该查询本就不在 16 类里');
  const result = tools.search(q);
  assertValidResult(result, '范围外查询');
  assert.ok(result.items.some((i) => i.id === 'ref:DEV-OUT-001'), '范围外查询仍应能召回字面相关资料');
  assert.notEqual(result.coverage, 'none');
});

test('strict 过滤：缺字段记录不进结果，dropped 如实写进 message', () => {
  const dir = tempDataDir();
  try {
    const { records } = loadLegacyRecords(dir);
    const tools = createKnowledgeTools(records);
    const result = tools.search('民法典 相邻关系');
    assertValidResult(result, '严格模式');
    assert.ok(result.message.includes('因缺必填字段未进入结果'), '被过滤条数必须透明');
    const raw = tools.catalog.search('民法典 相邻关系', { strict: false });
    assert.ok(raw.hits.length >= 0);
    // loose 体检结果仍不能被拼成非法 Result
    const loose = buildToolResult(raw);
    assertValidResult(loose, 'loose 体检');
    assert.ok(loose.items.every((i) => i.kind !== 'law' || (i.metadata?.effectiveFrom && i.metadata?.jurisdiction)),
      '法条结果必须有生效日期与管辖，否则不合法');
  } finally { cleanup(dir); }
});

test('适配 B2 ToolPort：返回 Material[] 且带完整 sourceText', () => {
  const port = createKnowledgeTools(FIXTURE_RECORDS).asToolPort();
  const p = port.run({ name: 'search_knowledge', arguments: { query: '楼上漏水', kinds: ['law', 'case'] } });
  return p.then((materials) => {
    assert.ok(materials.length >= 1);
    for (const m of materials) {
      assert.ok(m.id && m.title && m.locator && m.excerpt && m.sourceText);
      assert.ok(!m.sourceText.endsWith('…'));
    }
    return port.run({ name: 'search_official_sources', arguments: { query: '任意' } }).then((empty) => {
      assert.deepEqual(empty, [], 'B1 不提供联网工具，B5 才启用');
    });
  });
});

test('稳定 ID 前缀隔离：六层各有独立命名空间', () => {
  const prefixes = new Set(FIXTURE_RECORDS.map((x) => x.id.split(':')[0]));
  assert.ok(prefixes.has('law') && prefixes.has('ref') && prefixes.has('typ') && prefixes.has('med'));
  assert.ok(prefixes.has('guide') && prefixes.has('tpl'));
  assert.equal(new Set(FIXTURE_RECORDS.map((x) => x.id)).size, FIXTURE_RECORDS.length);
});
