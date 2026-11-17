/**
 * B1 迁移体检：从任意旧数据目录加载资料，输出稳定 ID 与缺项统计。
 *
 * 用法（仓库根目录）：
 *   npm exec tsx apps/server/scripts/b1_gaps.ts -- --data-dir demo/data
 *   npm exec tsx apps/server/scripts/b1_gaps.ts -- --data-dir "C:/.../参赛包/demo/data" --label "完整私有语料"
 *
 * 只输出统计与字段名，绝不把案例正文写进仓库文档。
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { loadLegacyRecords, GAP_FULL_TEXT } from '../src/content/legacySource.js';
import { Catalog } from '../src/content/catalog.js';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  return v && !v.startsWith('--') ? v : fallback;
}

const root = process.cwd();
const dataDir = path.resolve(arg('data-dir', 'demo/data'));
const label = arg('label', '仓库占位语料');
const out = path.resolve(arg('out', 'docs/协作约定/资料缺项_B1.md'));

const result = loadLegacyRecords(dataDir);
const { records, gaps, layerCounts, missingFiles } = result;

/** 会直接导致 tool Result 不合法的字段；其余属于「距可审核还差什么」，不阻塞检索 */
const BLOCKING = new Set([
  'title', 'locator', 'excerpt', 'sourceText', GAP_FULL_TEXT,
  'metadata.effectStatus', 'metadata.effectiveFrom', 'metadata.jurisdiction',
]);
const blockingRecords = records.filter((r) => r.gaps.some((g) => BLOCKING.has(g))).length;
const catalog = new Catalog(records);
const publishable = records.filter((r) => {
  if (!r.id || !r.title || !r.locator || !r.excerpt) return false;
  if ((r.kind === 'law' || r.kind === 'case') && !r.sourceText) return false;
  if (r.kind === 'law' && (!r.metadata.effectStatus || !r.metadata.effectiveFrom || !r.metadata.jurisdiction)) return false;
  return true;
}).length;

const lines: string[] = [
  '# 资料缺项清单（B1 迁移体检）',
  '',
  `> 由 \`apps/server/scripts/b1_gaps.ts\` 生成，不要手改。数据口径：**${label}**。`,
  `> 生成时间：${new Date().toISOString()}。数据目录不在文档内留绝对路径，避免把本机结构写进仓库。`,
  '> 迁移资料一律 `status=draft`，本清单不构成人工审核结论；不得据此把资料升为已审核。',
  '',
  '## 一、加载结果',
  '',
  '| 来源层 | 原始条数 | 归一化记录数 | 阻塞缺项记录数 | 带任意缺项记录数 |',
  '|---|---:|---:|---:|---:|',
];
for (const [layer, n] of Object.entries(layerCounts)) {
  const r = records.filter((x) => x.layer === layer);
  lines.push(`| ${layer} | ${n} | ${r.length} | ${r.filter((x) => x.gaps.some((g) => BLOCKING.has(g))).length} | ${r.filter((x) => x.gaps.length).length} |`);
}
lines.push(`| **合计** | **${Object.values(layerCounts).reduce((a, b) => a + b, 0)}** | **${records.length}** | **${blockingRecords}** | **${gaps.total}** |`);
lines.push('');
lines.push(`- 缺失文件：${missingFiles.length ? missingFiles.join('、') : '无'}`);
lines.push(`- 稳定 ID 撞号：**${gaps.idCollisions}**（必须为 0）${gaps.idCollisionSamples.length ? '，样例 ' + gaps.idCollisionSamples.join('、') : ''}`);
lines.push(`- 可组成合法 tool Result 的记录：**${publishable} / ${records.length}**；索引条数 ${catalog.size}（draft 仍可进索引，strict 检索时过滤）`);
lines.push('');
lines.push('## 二、缺项字段分布');
lines.push('');
lines.push(`> 「带任意缺项 ${gaps.total}/${records.length}」看似刺眼，其实 \`reviewedBy\` / \`reviewedOn\` 是**全体统一的草稿标记**，`);
lines.push('> 不是逐条数据缺陷。真正阻塞 tool Result 的只有 `metadata.*` 与 `sourceText` 等少数记录。');
lines.push('');
lines.push('| 缺项字段 | 记录数 | 性质 | 说明 |');
lines.push('|---|---:|---|---|');
const NOTE: Record<string, string> = {
  'metadata.effectiveFrom': '旧法条表没有生效日期；**不能编造**，需法学院队友按官方文本补录，或经用户协调调整契约',
  'metadata.jurisdiction': '旧法条表没有管辖范围；同上，待补录',
  'metadata.effectStatus': '旧表只有「现行有效」中文值，映射为 current 后仍按缺项留痕',
  [GAP_FULL_TEXT]: '旧表没有「案例完整原文」列，b/f/r 只是分段内容，按 C1 不得拼成原文；需 B6 补录并经审核',
  'sourceText': '基本案情与裁判要旨双空，无法核验',
  'originalCaseNo/originalRecordId': '发布稿未附案号或入库编号，以发布批次与标题标识，界面不冒充案号',
  'reviewedBy': '旧表只有「审核状态」文本，没有审核人；迁移态不视为人工审核',
  'reviewedOn': '旧表没有审核日期；迁移态不视为人工审核',
  'title': '标题为空',
  'locator': '缺少可定位串',
  'excerpt': '缺少可展示片段',
};
for (const [field, n] of Object.entries(gaps.byField).sort((a, b) => b[1] - a[1])) {
  const kind = BLOCKING.has(field) ? '**阻塞 tool Result**' : '距可审核／标识';
  lines.push(`| \`${field}\` | ${n} | ${kind} | ${NOTE[field] ?? '待核'} |`);
}
lines.push('');
lines.push('## 三、按层阻塞缺项');
lines.push('');
lines.push('| 来源层 | 阻塞缺项记录数 |');
lines.push('|---|---:|');
for (const layer of Object.keys(layerCounts)) {
  const n = records.filter((x) => x.layer === layer && x.gaps.some((g) => BLOCKING.has(g))).length;
  lines.push(`| ${layer} | ${n} |`);
}
lines.push('');
lines.push('## 四、结论与后续');
lines.push('');
const missingFull = gaps.byField[GAP_FULL_TEXT] ?? 0;
const missingEff = gaps.byField['metadata.effectiveFrom'] ?? 0;
lines.push('1. **案例完整原文（C1）**：旧维护表原本没有「案例完整原文」列，旧 JS 的 `b`/`f`/`r` 只是基本案情、争议焦点、裁判要旨或解纷要旨，篇幅长不证明是原文。按 1b4571e 的 C1 不得拼接冒充。补录后仍有 **' + missingFull + ' 条**缺独立原文（本地语料中找不到可核对原文），这些 `sourceText` 留空并登记缺项，strict 检索时不进入结果；需回原始发布页核对后补齐，不得拿相邻案例正文凑数。');
lines.push(missingEff === 0
  ? '2. **法条元数据已补录**：79 条法条的 `effectiveFrom` 与 `jurisdiction` 缺项归零。日期取自国家法律法规数据库法规正文逐字出现的「本法自…起施行」，`管辖` 依法规分类与名称填「全国」，`日期来源` 列记录文件名与原句。**局限**：这是法规级施行日期，不是逐条版本的生效日；修订版条文的生效日仍需法学院队友按修改决定复核。'
  : '2. **法条元数据仍缺**：`tool.schema.json` 的 law 分支要求 `effectiveFrom` 与 `jurisdiction`，当前 ' + missingEff + ' 条未提供。B1 按「不编造、strict 过滤、记入缺项」处理。');
lines.push('3. **补录效果**：本口径下 `合法 tool Result = ' + publishable + ' / ' + records.length + '`，其中 ' + blockingRecords + ' 条仍被阻塞。补录前仅 19 条（16 指引 + 3 模板）可用。数据来源与核对依据写在维护表的「原文位置」「日期来源」列，未标注「已审核」之前仍是 draft。');
lines.push('4. **真实语料召回待测**：占位语料的检索结果不得用于声称召回达标；完整私有语料的检索质量需在 B6 之后由法学院队友用代表样例核对。');
lines.push('5. **稳定 ID 已按层前缀隔离**：参考案例用入库编号，典型案例优先用原编号、否则用内容哈希，调解案例因 929 条全无原案号且存在同名标题，哈希纳入化解单位、日期与解纷要旨；guidance/template 用原键。不同层相似标题不会撞号。');
lines.push('6. **审核状态**：迁移数据与补录内容一律 draft。B3 的正式发布包才决定 reviewed；没有正式发布包时生产返回 503，不得用开发模拟资料兜底。');
lines.push('');

mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, lines.join('\n'), 'utf8');
console.log(`已生成 ${path.relative(root, out)}`);
console.log(`  口径=${label} 记录=${records.length} 阻塞缺项=${blockingRecords} 带任意缺项=${gaps.total} ID撞号=${gaps.idCollisions} 合法Result=${publishable}`);
console.log(`  缺项字段: ${Object.entries(gaps.byField).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + '×' + v).join('、')}`);
