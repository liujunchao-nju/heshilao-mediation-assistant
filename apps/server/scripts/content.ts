/**
 * B6 命令行：四类资料与规则的新版维护发布流程。
 *
 *   npm exec tsx apps/server/scripts/content.ts -- <命令> [参数]
 *
 * 命令：
 *   init      创建私有维护目录与空白 CSV（只写调用方指定目录，不动仓库模板）
 *   import    从旧 JS 资料迁移为 v1 草稿行，分配稳定 ID，不自动标已审核
 *   check     校验结构、编号、日期、@file、依据关系与审核指纹
 *   preview   在已审核候选里检索预览，不调用模型
 *   approve   生成受控审核记录（需人工确认短语 + 内容指纹）
 *   publish   先验证到临时目录，再原子切换正式版本
 *   rollback  只切 current 指针，不删除任何版本
 *   list      列出已有发布版本
 *   retire    列退役候选，明确不删除文件
 *
 * 工作目录与发布目录都在仓库外或 content/ 忽略目录内；本脚本不提交任何资料。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONFIRM_PHRASE, REPLACE_PHRASE, FILE_OF_KIND, KINDS,
  approveRelease, checkWorkdir, importLegacy, initWorkdir, listReleases,
  publishRelease, readApproval, retireCandidates, rollbackRelease,
  type CheckOptions, type SignedGapList,
} from '../src/content/releaseTools.js';
import { loadReleaseDocument } from '../src/content/release.js';
import { searchRelease } from '../src/content/releaseSearch.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');

/**
 * npm exec tsx -- <脚本> -- <参数> 会把一个 "--" 传进 process.argv；
 * 直接 tsx <脚本> <参数> 则不会。两种写法都支持。
 */
const ARGS = process.argv[2] === '--' ? process.argv.slice(3) : process.argv.slice(2);

function arg(name: string): string | undefined {
  const i = ARGS.indexOf(`--${name}`);
  return i >= 0 ? ARGS[i + 1] : undefined;
}

function flag(name: string): boolean {
  return ARGS.includes(`--${name}`);
}

function need(name: string, fallback?: string): string {
  const value = arg(name) ?? fallback;
  if (!value) {
    throw new Error(`缺少参数 --${name}${fallback ? `（默认 ${fallback}）` : ''}`);
  }
  return value;
}

function gapListOf(opts: { releaseId?: string }): SignedGapList | undefined {
  const file = arg('gap-list');
  if (!file) return undefined;
  const raw = JSON.parse(readFileSync(path.resolve(file), 'utf8')) as SignedGapList;
  if (opts.releaseId && raw.releaseId !== opts.releaseId) {
    throw new Error('缺项清单的 releaseId 与本次命令不一致');
  }
  return raw;
}

function baseOptions(): CheckOptions & { privateRoot: string; workdir: string; repoRoot: string; releaseId: string } {
  const workdir = path.resolve(need('dir'));
  return {
    workdir,
    privateRoot: path.resolve(arg('private') ?? workdir),
    repoRoot: REPO_ROOT,
    releaseId: need('release-id'),
  };
}

function printIssues(opts: CheckOptions, report: ReturnType<typeof checkWorkdir>): void {
  for (const it of report.issues) {
    const where = it.file ? `${it.file}:${it.row}${it.column ? ` ${it.column}` : ''}` : '全局';
    console.log(`[${it.level === 'error' ? '错误' : '警告'}] ${where} ${it.reason}`);
  }
  console.log(`合计 ${report.counts.total} 条：已审核 ${report.counts.reviewed}、草稿 ${report.counts.draft}、停用 ${report.counts.retired}、缺项跳过 ${report.counts.skipped}`);
  console.log(`内容指纹 ${report.fingerprint}`);
  console.log(report.ok ? '检查通过' : `检查未通过：${report.issues.filter((i) => i.level === 'error').length} 项错误`);
}

function command(): void {
  const cmd = ARGS[0];
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log('用法：npm exec tsx apps/server/scripts/content.ts -- <init|import|check|preview|approve|publish|rollback|list|retire> [参数]');
    return;
  }

  if (cmd === 'init') {
    const workdir = path.resolve(need('dir'));
    const created = initWorkdir(REPO_ROOT, workdir);
    console.log(`已初始化私有维护目录：${workdir}`);
    console.log(created.length ? created.map((p) => `  + ${p}`).join('\n') : '  全部文件已存在，未覆盖');
    console.log('提醒：该目录含维护表与将来填写的原文，必须放在 content/private/ 或仓库外，不要提交。');
    return;
  }

  if (cmd === 'import') {
    const workdir = path.resolve(need('dir'));
    const legacyDir = path.resolve(need('legacy'));
    const apply = flag('apply');
    const result = importLegacy({ repoRoot: REPO_ROOT, legacyDir, workdir, apply });
    console.log(`旧资料迁移：${KINDS.map((k) => `${k} ${result.rowsByKind[k]}`).join('，')}`);
    console.log(`缺独立完整原文：${result.gaps} 条；稳定 ID ${Object.keys(result.idMap).length} 个`);
    console.log(result.note);
    if (!apply) {
      console.log('干跑：未写文件。确认统计后加 --apply。');
    } else {
      console.log('已写入（全部草稿，不自动标已审核）：');
      console.log(result.written.map((p) => `  + ${p}`).join('\n'));
    }
    return;
  }

  if (cmd === 'check') {
    const opts = baseOptions();
    const report = checkWorkdir({ ...opts, gapList: gapListOf(opts) });
    printIssues(opts, report);
    if (!report.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'preview') {
    const opts = baseOptions();
    const query = need('query');
    const report = checkWorkdir({ ...opts, gapList: gapListOf(opts) });
    if (!report.ok || !report.releaseDoc) {
      printIssues(opts, report);
      process.exitCode = 1;
      return;
    }
    const bundle = loadReleaseDocument(report.releaseDoc);
    const result = searchRelease(bundle, query);
    console.log(`检索「${query}」：coverage=${result.coverage}，命中 ${result.items.length} 条`);
    console.log(result.message);
    for (const item of result.items) {
      console.log(`  - ${item.id} | ${item.kind} | ${item.title} | ${item.locator}`);
    }
    return;
  }

  if (cmd === 'approve') {
    const opts = baseOptions();
    const confirm = need('confirm');
    const { file, record } = approveRelease({
      ...opts,
      gapList: gapListOf(opts),
      reviewer: need('by'),
      reviewedOn: need('on'),
      confirm,
      replace: flag('replace'),
      replaceConfirm: arg('replace-confirm'),
    });
    console.log(`受控审核记录已生成：${file}`);
    console.log(`  releaseId=${record.releaseId} 指纹=${record.fingerprint}`);
    console.log(`  审核人=${record.reviewer} 日期=${record.reviewedOn} 跳过缺项=${record.gapListHash ? '有清单' : '无'}`);
    return;
  }

  if (cmd === 'publish') {
    const opts = baseOptions();
    const result = publishRelease({
      ...opts,
      releasesDir: path.resolve(arg('releases') ?? path.join(REPO_ROOT, 'content/releases')),
      gapListPath: arg('gap-list') ? path.resolve(need('gap-list')) : undefined,
    });
    console.log(`发布${result.reused ? '（同版本幂等，未改内容）' : '完成'}：${result.releaseId}`);
    console.log(`  指纹=${result.fingerprint}`);
    console.log(`  目录=${result.dir}`);
    console.log(`  current：${result.previous ?? '(无)'} → ${result.releaseId}`);
    return;
  }

  if (cmd === 'rollback') {
    const releasesDir = path.resolve(need('releases'));
    const to = need('to');
    const result = rollbackRelease(releasesDir, to);
    console.log(`回退完成：${result.from ?? '(无)'} → ${result.to}`);
    console.log('已保留全部历史版本；回退只切换 current 指针，不删除文件。');
    return;
  }

  if (cmd === 'list') {
    const { current, releases } = listReleases(path.resolve(need('releases')));
    console.log(`current：${current ?? '(无)'}`);
    for (const r of releases) {
      console.log(`  ${r.releaseId}${r.releaseId === current ? ' *' : ''} | ${r.fingerprint} | ${r.createdAt}`);
    }
    return;
  }

  if (cmd === 'retire') {
    const releasesDir = path.resolve(need('releases'));
    const hours = Number(need('older-than-hours'));
    if (!Number.isFinite(hours) || hours < 0) throw new Error('--older-than-hours 必须是非负数');
    const { current, candidates } = retireCandidates(releasesDir, hours);
    console.log(`current：${current ?? '(无)'}`);
    if (!candidates.length) {
      console.log('没有退役候选。');
    } else {
      console.log('退役候选（仅列清单，本命令不删除任何文件）：');
      for (const c of candidates) console.log(`  - ${c.releaseId} | ${c.ageHours} 小时 | ${c.reason}`);
    }
    return;
  }

  if (cmd === 'show-approval') {
    const opts = baseOptions();
    const record = readApproval(opts.workdir, opts.releaseId);
    console.log(JSON.stringify(record, null, 2));
    return;
  }

  throw new Error(`未知命令：${cmd}`);
}

try {
  command();
} catch (err) {
  console.error(`[失败] ${(err as Error).message}`);
  process.exitCode = 1;
}
