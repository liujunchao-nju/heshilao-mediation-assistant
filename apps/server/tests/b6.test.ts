/**
 * B6 演练验收：新增 / 修改 / 审核 / 发布 / 回退，以及全部负例拦截。
 *
 * 全部在操作系统临时目录用**虚构样例**进行；不读真实语料、不写仓库、
 * 不发布任何「正式」包到本项目。回退与退役候选均不删除文件。
 */

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync, readdirSync, rmSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import {
  CONFIRM_PHRASE, FILE_OF_KIND, KINDS, REPLACE_PHRASE,
  approveRelease, checkWorkdir, fingerprintOf, importLegacy, initWorkdir,
  isIsoDate, listReleases, parseCsv, publishRelease, readApproval,
  resolvePrivateText, retireCandidates, rollbackRelease, stringifyCsv,
  labelsFor, loadTemplateFields, type CheckOptions, type Kind, type SignedGapList,
} from '../src/content/releaseTools.js';
import { loadApprovedRelease, ReleaseIntegrityError } from '../src/content/approvedRelease.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { ModelPort, DecideInput } from '../src/ports.js';
import type { ModelDecision } from '../src/types/api.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const FIELDS = loadTemplateFields(REPO_ROOT);
const REVIEWER = '【开发模拟】审核人';
const REVIEWED_ON = '2026-11-12';
const RELEASE_ID = 'b6-dev-1';

interface Env {
  base: string;
  workdir: string;
  privateRoot: string;
  releasesDir: string;
  cleanup: () => void;
}

function setup(): Env {
  const base = mkdtempSync(path.join(os.tmpdir(), 'heshilao-b6-'));
  const workdir = path.join(base, 'work');
  const releasesDir = path.join(base, 'releases');
  mkdirSync(workdir, { recursive: true });
  initWorkdir(REPO_ROOT, workdir);
  return {
    base, workdir, privateRoot: workdir, releasesDir,
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  };
}

function writeSheet(env: Env, kind: Kind, rows: Record<string, string>[]): void {
  writeFileSync(
    path.join(env.workdir, FILE_OF_KIND[kind]),
    stringifyCsv(labelsFor(FIELDS, kind), rows),
    'utf8',
  );
}

function baseRows(): Record<Kind, Record<string, string>[]> {
  const review = { 审核状态: '已审核', 审核人: REVIEWER, 审核日期: REVIEWED_ON };
  return {
    law: [{
      内部编号: 'LAW-DEV-1', ...review,
      法规名称: '【开发模拟】示例法', 条号: '第一条', 条文原文: '【开发模拟】示例条文全文',
      发布来源: '开发模拟', 原文位置: 'dev://law/1', 效力状态: '现行',
      施行日期: '2021-01-01', 失效日期: '', 适用地区: '全国',
    }],
    case: [{
      内部编号: 'CASE-DEV-1', ...review,
      案例标题: '【开发模拟】示例调解案', 原案号: '', 原发布编号: 'DEV-CASE-001',
      案例类型: '调解', 案例完整原文: '【开发模拟】完整原文，末尾无标点',
      基本案情: '【开发模拟】案情', 争议焦点: '【开发模拟】焦点', 处理结果与理由: '【开发模拟】结果',
      发布来源: '开发模拟', 原文位置: 'dev://case/1', 发布日期: '', 适用地区: '', 参考限制: '',
    }],
    guidance: [{
      内部编号: 'GUIDE-DEV-1', ...review,
      指引标题: '【开发模拟】核实清单', 适用情况: '漏水成因不明',
      指引正文: '【开发模拟】先核实成因', 内容性质: '团队整理',
      依据编号: 'LAW-DEV-1;CASE-DEV-1', 发布来源: '', 原文位置: '',
    }],
    template: [{
      内部编号: 'TPL-DEV-1', ...review,
      模板标题: '【开发模拟】协议草案', 适用情况: '双方自愿',
      模板正文: '【待填：事项】', 内容性质: '团队整理',
      依据编号: 'LAW-DEV-1', 发布来源: '', 原文位置: '', 填写说明: '',
    }],
    rule: [{
      规则编号: 'RULE-DEV-1', 规则组: '报告', 规则标题: '【开发模拟】示例规则',
      触发条件: '示例条件', 处理要求: '示例处理', 处理动作: '指导', 例外: '无',
      无法确认时: '不适用', 依据编号: 'LAW-DEV-1', 验证例子: '虚构触发例与反例',
      审核状态: '已审核', 审核人: REVIEWER, 审核日期: REVIEWED_ON,
    }],
  };
}

function fill(env: Env): void {
  const rows = baseRows();
  for (const kind of KINDS) writeSheet(env, kind, rows[kind]);
}

function opts(env: Env, releaseId = RELEASE_ID, gapList?: SignedGapList): CheckOptions {
  return {
    workdir: env.workdir, privateRoot: env.privateRoot, repoRoot: REPO_ROOT, releaseId, gapList,
  };
}

function approve(env: Env, releaseId = RELEASE_ID, gapList?: SignedGapList) {
  return approveRelease({
    ...opts(env, releaseId, gapList),
    reviewer: REVIEWER,
    reviewedOn: REVIEWED_ON,
    confirm: CONFIRM_PHRASE,
  });
}

function publish(env: Env, releaseId = RELEASE_ID, gapList?: SignedGapList) {
  return publishRelease({ ...opts(env, releaseId, gapList), releasesDir: env.releasesDir });
}

function gapList(env: Env, releaseId: string, entries: SignedGapList['entries']): SignedGapList {
  return {
    schemaVersion: '1.0', releaseId, entries,
    decidedBy: REVIEWER, decidedOn: REVIEWED_ON, note: '【开发模拟】人工签署的虚构缺项清单',
  };
}

/* ------------------------------------------------------------------ *
 * 1. 初始化与迁移
 * ------------------------------------------------------------------ */

test('init：只创建空维护表与私有子目录，不覆盖已有文件', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  const files = KINDS.map((k) => path.join(env.workdir, FILE_OF_KIND[k]));
  for (const f of files) {
    assert.ok(existsSync(f));
    assert.equal(parseCsv(readFileSync(f, 'utf8')).rows.length, 0, 'CSV 只有表头');
  }
  for (const sub of ['资料原文', 'approvals', 'gaps', 'imported']) {
    assert.ok(existsSync(path.join(env.workdir, sub)));
  }
  writeFileSync(files[0]!, 'sentinel', 'utf8');
  initWorkdir(REPO_ROOT, env.workdir);
  assert.equal(readFileSync(files[0]!, 'utf8'), 'sentinel', '不得覆盖已有维护表');
});

test('import：默认干跑不写文件；落盘后全部为草稿并保留稳定 ID', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  const legacyDir = path.join(env.base, 'legacy');
  mkdirSync(legacyDir, { recursive: true });
  // 用仓库占位语料做最小迁移演练，只写临时目录
  const dry = importLegacy({
    repoRoot: REPO_ROOT,
    legacyDir: path.join(REPO_ROOT, 'demo/data'),
    workdir: env.workdir,
  });
  assert.ok(dry.rowsByKind.law > 0);
  assert.equal(dry.written.length, 0, '干跑不写文件');
  assert.equal(existsSync(path.join(env.workdir, 'imported', FILE_OF_KIND.law)), false, '干跑不写迁移表');

  const applied = importLegacy({
    repoRoot: REPO_ROOT,
    legacyDir: path.join(REPO_ROOT, 'demo/data'),
    workdir: env.workdir,
    apply: true,
  });
  assert.ok(applied.written.length >= 6);
  const lawCsv = readFileSync(path.join(env.workdir, 'imported', FILE_OF_KIND.law), 'utf8');
  const rows = parseCsv(lawCsv).rows;
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.cells['审核状态'] === '草稿'), '旧资料一律草稿，不得自动已审核');
  assert.ok(rows.every((r) => r.cells['内部编号']), '稳定 ID 必须保留');
  const map = JSON.parse(readFileSync(path.join(env.workdir, 'imported/id-map.json'), 'utf8')) as { count: number };
  assert.equal(map.count, Object.keys(applied.idMap).length);
});

/* ------------------------------------------------------------------ *
 * 2. 检查与负例
 * ------------------------------------------------------------------ */

test('check：虚构的四类资料与规则全部合规，产出可复现指纹', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  const report = checkWorkdir(opts(env));
  assert.equal(report.ok, true, report.issues.map((i) => i.reason).join('；'));
  assert.equal(report.counts.reviewed, 5);
  assert.equal(report.counts.draft, 0);
  assert.equal(report.fingerprint.length, 64);
  assert.equal(report.fingerprint, checkWorkdir(opts(env)).fingerprint, '同一内容指纹稳定');
  assert.equal(report.releaseDoc?.knowledge.length, 4);
  assert.equal(report.releaseDoc?.rules.length, 1);
});

test('check：草稿与停用不进发布包，且不能引用未发布依据', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  const rows = baseRows();
  rows.law[0]!.审核状态 = '草稿';
  rows.case[0]!.审核状态 = '停用';
  for (const kind of KINDS) writeSheet(env, kind, rows[kind]);
  const blocked = checkWorkdir(opts(env));
  assert.equal(blocked.ok, false, '草稿法条不能被已审核规则引用');
  assert.ok(blocked.issues.some((i) => /依据 LAW-DEV-1 不存在或不在本次已审核发布范围内/.test(i.reason)));

  // 补一条已审核法条并把依据改指过去
  rows.law.push({
    ...rows.law[0]!, 内部编号: 'LAW-DEV-2', 审核状态: '已审核',
    审核人: REVIEWER, 审核日期: REVIEWED_ON,
  });
  rows.case.push({
    ...rows.case[0]!, 内部编号: 'CASE-DEV-2', 审核状态: '已审核',
    审核人: REVIEWER, 审核日期: REVIEWED_ON,
  });
  rows.rule[0]!.依据编号 = 'LAW-DEV-2';
  rows.guidance[0]!.依据编号 = 'LAW-DEV-2;CASE-DEV-2';
  rows.template[0]!.依据编号 = 'LAW-DEV-2';
  for (const kind of KINDS) writeSheet(env, kind, rows[kind]);
  const report = checkWorkdir(opts(env));
  assert.equal(report.ok, true, report.issues.map((i) => i.reason).join('；'));
  assert.equal(report.counts.draft, 1);
  assert.equal(report.counts.retired, 1);
  const ids = (report.releaseDoc?.knowledge ?? []).map((k) => String(k.id));
  assert.equal(ids.includes('LAW-DEV-1'), false, '草稿不得进发布包');
  assert.equal(ids.includes('CASE-DEV-1'), false, '停用不得进发布包');
  assert.equal(ids.includes('LAW-DEV-2'), true);
  assert.equal(ids.includes('CASE-DEV-2'), true);
});

test('check 负例：重复编号、无效日期、缺文件、越界路径、原号占位', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  const cases: Array<[string, (rows: ReturnType<typeof baseRows>) => void, RegExp]> = [
    ['重复编号', (r) => { r.law.push({ ...r.law[0]! }); }, /编号 .* 重复/],
    ['无效日期', (r) => { r.law[0]!['审核日期'] = '2026-13-01'; }, /日期不是有效/],
    ['缺文件', (r) => { r.law[0]!['条文原文'] = '@file:资料原文/不存在.md'; }, /文件不存在/],
    ['绝对路径', (r) => { r.law[0]!['条文原文'] = '@file:C:/Windows/win.ini'; }, /不允许绝对路径|越出私有目录/],
    ['上跳路径', (r) => { r.law[0]!['条文原文'] = '@file:../secret.md'; }, /\.\./],
    ['原号占位', (r) => { r.case[0]!['原案号'] = '无'; }, /占位值/],
    ['原号等于内部编号', (r) => { r.case[0]!['原案号'] = 'CASE-DEV-1'; }, /原号与内部编号相同/],
    ['依据不存在', (r) => { r.rule[0]!['依据编号'] = 'LAW-MISSING'; }, /不在本次已审核发布范围/],
    ['审核后缺验证例子', (r) => { r.rule[0]!['验证例子'] = ''; }, /缺少必填项/],
  ];
  for (const [label, mutate, expected] of cases) {
    const rows = baseRows();
    mutate(rows);
    for (const kind of KINDS) writeSheet(env, kind, rows[kind]);
    const report = checkWorkdir(opts(env));
    assert.equal(report.ok, false, `${label} 应被拦截`);
    assert.ok(
      report.issues.some((i) => i.level === 'error' && expected.test(i.reason)),
      `${label} 的报错应包含 ${expected}，实际：${report.issues.map((i) => i.reason).join('；')}`,
    );
    assert.ok(
      report.issues.some((i) => i.file && i.row > 0),
      `${label} 必须能定位到 CSV 行号`,
    );
  }
});

test('@file：受控读取相对路径，拒绝越界与符号链接之外的情况', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  writeFileSync(path.join(env.workdir, '资料原文', 'ok.md'), '【开发模拟】长原文正文', 'utf8');
  const ok = resolvePrivateText(env.privateRoot, '@file:资料原文/ok.md');
  assert.deepEqual(ok, { ok: true, text: '【开发模拟】长原文正文' });
  assert.equal(resolvePrivateText(env.privateRoot, '直接填写的正文').ok, true);
  for (const ref of ['@file:../x.md', '@file:/etc/passwd', '@file:资料原文/../x.md', '@file:资料原文/不存在.md']) {
    assert.equal(resolvePrivateText(env.privateRoot, ref).ok, false, `${ref} 应被拒绝`);
  }
});

test('check：isIsoDate 拒绝不存在的日期', () => {
  assert.equal(isIsoDate('2026-11-12'), true);
  for (const v of ['2026-02-30', '2026-13-01', '2026-1-1', '2026/11/12', '']) {
    assert.equal(isIsoDate(v), false, `${v} 不是有效日期`);
  }
});

/* ------------------------------------------------------------------ *
 * 3. 缺项清单
 * ------------------------------------------------------------------ */

test('缺项清单：只跳过资料，不跳过规则；无清单时缺原文是硬错误', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  const rows = baseRows();
  rows.case[0]!.案例完整原文 = '';
  for (const kind of KINDS) writeSheet(env, kind, rows[kind]);
  const blocked = checkWorkdir(opts(env));
  assert.equal(blocked.ok, false);
  assert.ok(blocked.issues.some((i) => /案例完整原文/.test(i.reason)));

  rows.guidance[0]!.依据编号 = 'LAW-DEV-1'; // 被跳过的案例不能继续当依据
  for (const kind of KINDS) writeSheet(env, kind, rows[kind]);
  const gl = gapList(env, RELEASE_ID, [{
    id: 'CASE-DEV-1', kind: 'case', reason: '【开发模拟】本地无可核对原文',
    source: { file: FILE_OF_KIND.case, row: 2 },
    decidedBy: REVIEWER, decidedOn: REVIEWED_ON,
  }]);
  const withGaps = checkWorkdir(opts(env, RELEASE_ID, gl));
  assert.equal(withGaps.ok, true, withGaps.issues.map((i) => i.reason).join('；'));
  assert.equal(withGaps.counts.skipped, 1);
  assert.equal(withGaps.releaseDoc?.knowledge.some((k) => k.id === 'CASE-DEV-1'), false, '缺项条目不得进发布包');
  assert.ok(withGaps.issues.some((i) => i.level === 'warning' && /案例完整原文/.test(i.reason)));
});

test('缺项清单：任何跳过规则的条目都被拒绝', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  const gl = gapList(env, RELEASE_ID, [{
    id: 'RULE-DEV-1', kind: 'rule', reason: '【开发模拟】试图跳过规则',
    source: { file: FILE_OF_KIND.rule, row: 2 },
    decidedBy: REVIEWER, decidedOn: REVIEWED_ON,
  }]);
  const report = checkWorkdir(opts(env, RELEASE_ID, gl));
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((i) => /不允许用缺项清单跳过规则/.test(i.reason)));
});

/* ------------------------------------------------------------------ *
 * 4. 审核记录
 * ------------------------------------------------------------------ */

test('approve：缺确认短语／审核人／有效日期都拒绝，检查不过也拒绝', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  assert.throws(
    () => approveRelease({ ...opts(env), reviewer: REVIEWER, reviewedOn: REVIEWED_ON, confirm: '随便写' }),
    /确认短语/,
  );
  assert.throws(
    () => approveRelease({ ...opts(env), reviewer: '', reviewedOn: REVIEWED_ON, confirm: CONFIRM_PHRASE }),
    /审核人/,
  );
  assert.throws(
    () => approveRelease({ ...opts(env), reviewer: REVIEWER, reviewedOn: '2026-13-01', confirm: CONFIRM_PHRASE }),
    /审核日期/,
  );
  const rows = baseRows();
  rows.rule[0]!.验证例子 = '';
  for (const kind of KINDS) writeSheet(env, kind, rows[kind]);
  assert.throws(
    () => approveRelease({ ...opts(env), reviewer: REVIEWER, reviewedOn: REVIEWED_ON, confirm: CONFIRM_PHRASE }),
    /拒绝审核/,
  );
});

test('approve 与 replace：重复审核不能静默覆盖，撤销需单独确认', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  const first = approve(env);
  assert.ok(existsSync(first.file));
  assert.equal(first.record.fingerprint, checkWorkdir(opts(env)).fingerprint);
  assert.throws(() => approve(env), /审核记录已存在/);
  assert.throws(
    () => approveRelease({ ...opts(env), reviewer: REVIEWER, reviewedOn: REVIEWED_ON, confirm: CONFIRM_PHRASE, replace: true }),
    new RegExp(REPLACE_PHRASE),
  );
  const replaced = approveRelease({
    ...opts(env), reviewer: REVIEWER, reviewedOn: REVIEWED_ON,
    confirm: CONFIRM_PHRASE, replace: true, replaceConfirm: REPLACE_PHRASE,
  });
  assert.equal(replaced.record.fingerprint, first.record.fingerprint);
});

/* ------------------------------------------------------------------ *
 * 5. 发布、回退、换版与失败保持旧版
 * ------------------------------------------------------------------ */

test('publish：无审核记录拒绝；有记录则原子发布并生成 current', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  assert.throws(() => publish(env), /缺少受控审核记录/);

  const approval = approve(env);
  const result = publish(env);
  assert.equal(result.reused, false);
  assert.equal(result.previous, null);
  assert.equal(result.fingerprint, approval.record.fingerprint);
  assert.ok(existsSync(path.join(env.releasesDir, RELEASE_ID, 'release.json')));
  assert.ok(existsSync(path.join(env.releasesDir, RELEASE_ID, 'manifest.json')));
  assert.ok(existsSync(path.join(env.releasesDir, RELEASE_ID, 'approval.json')));
  const current = JSON.parse(readFileSync(path.join(env.releasesDir, 'current.json'), 'utf8')) as { releaseId: string };
  assert.equal(current.releaseId, RELEASE_ID);
  assert.equal(readdirSync(env.releasesDir).some((n) => n.startsWith('.tmp-')), false, '临时目录必须清理');

  const same = publish(env);
  assert.equal(same.reused, true, '相同 releaseId 与内容应幂等');
});

test('publish：审核后改文必须重新审核，不能凭旧审核记录发布', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  approve(env);
  const rows = baseRows();
  rows.law[0]!.条文原文 = '【开发模拟】审核后被偷偷改动的条文';
  for (const kind of KINDS) writeSheet(env, kind, rows[kind]);
  const changed = checkWorkdir(opts(env));
  assert.notEqual(changed.fingerprint, readApproval(env.workdir, RELEASE_ID).fingerprint);
  assert.throws(() => publish(env), /审核后内容已变更.*重新审核/);
});

test('publish：相同 releaseId 不得换内容', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  approve(env);
  publish(env);
  // 篡改已发布版本的 manifest 指纹，模拟「同 ID 不同内容」的冲突
  const manifestFile = path.join(env.releasesDir, RELEASE_ID, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as { fingerprint: string };
  manifest.fingerprint = '0'.repeat(64);
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2), 'utf8');
  assert.throws(() => publish(env), /相同 releaseId .*禁止换内容发布/);
  const current = JSON.parse(readFileSync(path.join(env.releasesDir, 'current.json'), 'utf8')) as { releaseId: string };
  assert.equal(current.releaseId, RELEASE_ID, '失败后 current 保持原样');
});

test('rollback：只切换 current 指针，不删除任何版本', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  approve(env, 'b6-v1');
  publish(env, 'b6-v1');
  approve(env, 'b6-v2');
  publish(env, 'b6-v2');
  const before = listReleases(env.releasesDir);
  assert.equal(before.current, 'b6-v2');
  const rolled = rollbackRelease(env.releasesDir, 'b6-v1');
  assert.equal(rolled.from, 'b6-v2');
  assert.equal(rolled.to, 'b6-v1');
  const after = listReleases(env.releasesDir);
  assert.equal(after.current, 'b6-v1');
  assert.equal(after.releases.length, 2, '两个版本都在，没有删除');
  assert.ok(existsSync(path.join(env.releasesDir, 'b6-v2', 'manifest.json')));
});

test('retire：只列候选，明确不删除任何文件', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  approve(env, 'b6-v1');
  publish(env, 'b6-v1');
  approve(env, 'b6-v2');
  publish(env, 'b6-v2');
  const result = retireCandidates(env.releasesDir, 0);
  assert.equal(result.current, 'b6-v2');
  assert.deepEqual(result.candidates.map((c) => c.releaseId), ['b6-v1']);
  assert.match(result.candidates[0]!.reason, /不删除/);
  assert.ok(existsSync(path.join(env.releasesDir, 'b6-v1', 'manifest.json')));
});

/* ------------------------------------------------------------------ *
 * 6. 正式发布包载入与生产门槛
 * ------------------------------------------------------------------ */

test('loadApprovedRelease：核对指纹与审核记录后 reviewed=true', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  approve(env);
  const published = publish(env);
  const loaded = loadApprovedRelease(env.releasesDir);
  assert.equal(loaded.bundle.reviewed, true);
  assert.equal(loaded.bundle.developmentOnly, false);
  assert.equal(loaded.bundle.knowledge.length, 4);
  assert.equal(loaded.bundle.rules.length, 1);
  assert.equal(loaded.info.fingerprint, published.fingerprint);
  assert.equal(loaded.info.reviewer, REVIEWER);
  assert.match(loaded.bundle.readiness.join(' '), /受控审核记录/);
});

test('loadApprovedRelease：篡改发布文档或审核记录都被拦截', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  approve(env);
  publish(env);
  const releaseFile = path.join(env.releasesDir, RELEASE_ID, 'release.json');
  const doc = JSON.parse(readFileSync(releaseFile, 'utf8')) as { knowledge: { text?: string }[] };
  doc.knowledge[0]!.text = '【开发模拟】被篡改的条文';
  writeFileSync(releaseFile, JSON.stringify(doc, null, 2), 'utf8');
  assert.throws(() => loadApprovedRelease(env.releasesDir), ReleaseIntegrityError);
  assert.throws(
    () => loadApprovedRelease(path.join(env.base, 'no-releases')),
    /缺少 current.json/,
  );
});

test('生产门槛：只有受控审核记录齐全的发布包才能通过，缺包仍 503', async (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  approve(env);
  publish(env);
  const bundle = loadApprovedRelease(env.releasesDir).bundle;

  const model: ModelPort = {
    async decide(_input: DecideInput): Promise<ModelDecision> {
      return {
        action: 'finish', matchedRuleIds: [], status: 'completed',
        report: {
          summary: '【开发模拟】报告', issues: [], options: [], talkingPoints: [],
          agreementDraft: null, importantUnknowns: [],
          notices: [{ level: 'info', text: '【开发模拟】提示', citationIds: [] }], citations: [],
        },
      };
    },
  };
  const config = loadConfig({ mode: 'production', llmApiKey: 'stub-key', llmModel: 'stub-model', maxBodyBytes: 8192 });
  const withRelease = buildApp({ config, release: bundle, model });
  const ok = await withRelease.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '楼上漏水，双方协商不成。' },
  });
  assert.equal(ok.statusCode, 200, '有正式发布包且真实模型已配置时可通过');
  assert.equal(ok.json().releaseId, RELEASE_ID);

  const withoutRelease = buildApp({ config, release: null, model });
  const denied = await withoutRelease.app.inject({
    method: 'POST', url: '/api/analysis', payload: { narrative: '楼上漏水' },
  });
  assert.equal(denied.statusCode, 503);
  assert.equal(denied.json().code, 'SERVICE_UNAVAILABLE');
});

/* ------------------------------------------------------------------ *
 * 7. 缺项清单的指纹绑定与 CLI 冒烟
 * ------------------------------------------------------------------ */

test('缺项清单变更必须与审核记录同步；publish 带清单生成 gaps.json', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  const rows = baseRows();
  rows.case[0]!.案例完整原文 = '';
  for (const kind of KINDS) writeSheet(env, kind, rows[kind]);

  rows.guidance[0]!.依据编号 = 'LAW-DEV-1';
  for (const kind of KINDS) writeSheet(env, kind, rows[kind]);
  const gl = gapList(env, RELEASE_ID, [{
    id: 'CASE-DEV-1', kind: 'case', reason: '【开发模拟】本地无可核对原文',
    source: { file: FILE_OF_KIND.case, row: 2 }, decidedBy: REVIEWER, decidedOn: REVIEWED_ON,
  }]);
  approve(env, RELEASE_ID, gl);
  const changed = { ...gl, entries: [{ ...gl.entries[0]!, reason: '【开发模拟】改过的理由' }] };
  assert.throws(
    () => publish(env, RELEASE_ID, changed),
    /缺项清单不一致.*重新审核/,
  );
  const result = publish(env, RELEASE_ID, gl);
  assert.equal(result.fingerprint.length, 64);
  assert.ok(existsSync(path.join(env.releasesDir, RELEASE_ID, 'gaps.json')));
  const loaded = loadApprovedRelease(env.releasesDir);
  assert.equal(loaded.info.gaps, 1);
  assert.equal(loaded.bundle.knowledge.some((k) => k.id === 'CASE-DEV-1'), false);
});

test('CLI 冒烟：init / check / approve / publish / rollback 可照文档运行', (t: TestContext) => {
  const env = setup();
  t.after(env.cleanup);
  fill(env);
  const cli = path.join(REPO_ROOT, 'apps/server/scripts/content.ts');
  const run = (args: string): string => execSync(
    `npm exec tsx -- apps/server/scripts/content.ts -- ${args}`,
    { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  assert.ok(cli);
  assert.match(run(`check --dir "${env.workdir}" --release-id ${RELEASE_ID}`), /检查通过/);
  assert.match(
    run(`approve --dir "${env.workdir}" --release-id ${RELEASE_ID} --by "${REVIEWER}" --on ${REVIEWED_ON} --confirm "${CONFIRM_PHRASE}"`),
    /受控审核记录已生成/,
  );
  assert.match(
    run(`publish --dir "${env.workdir}" --release-id ${RELEASE_ID} --releases "${env.releasesDir}"`),
    /发布完成/,
  );
  assert.match(run(`list --releases "${env.releasesDir}"`), new RegExp(RELEASE_ID));
  assert.match(
    run(`rollback --releases "${env.releasesDir}" --to ${RELEASE_ID}`),
    /回退完成/,
  );
});
