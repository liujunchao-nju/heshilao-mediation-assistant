/**
 * B1 检索探针：对指定语料目录跑三个确定性查询，证明检索链路可执行。
 *
 * 只打印内部 ID 与覆盖率，不打印案例正文/标题，避免把私有语料带进日志或文档。
 * 用法：npm exec tsx apps/server/scripts/b1_probe.ts -- --data-dir <dir>
 */

import path from 'node:path';
import { loadLegacyRecords } from '../src/content/legacySource.js';
import { createKnowledgeTools } from '../src/tools/toolResult.js';
import { rewriteQuery } from '../src/content/catalog.js';
import { getToolResultValidator } from '../src/tools/toolResult.js';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  return v && !v.startsWith('--') ? v : fallback;
}

const dir = path.resolve(arg('data-dir', 'demo/data'));
const { records } = loadLegacyRecords(dir);
const tools = createKnowledgeTools(records);
const v = getToolResultValidator();

const probes = [
  ['口语改写', '楼上把我家泡了，天花板发霉，找过两次都说不是他家的问题'],
  ['混合案情', '楼上装修很吵，物业还把水停了催我交物业费'],
  ['不在16类', '股东要求查阅公司章程和会计账簿被公司拒绝'],
  ['无命中', '量子纠缠实验的低温校准参数'],
] as const;

console.log(`语料记录数=${records.length}（strict 检索时缺必填字段的记录会被过滤）`);
let bad = 0;
for (const [name, q] of probes) {
  const rw = rewriteQuery(q);
  const r = tools.search(q, { limit: 4 });
  const ok = v.validate(r);
  if (!ok) { bad += 1; console.log(`  !! ${name} 结果不合法：${v.describe(v.validate)}`); }
  const dropped = Number(r.message.match(/另有 (\d+) 条/)?.[1] ?? '0');
  console.log(`[${name}] coverage=${r.coverage} 命中=${r.items.length} 分类信号=${rw.categories.length} 扩展词=${rw.expansions.length} 严格过滤=${dropped}`);
  console.log('   ' + (r.items.length ? r.items.map((i) => i.id).join(' | ') : '（无）'));
  if (r.coverage === 'none' && dropped > 0) {
    console.log('   注意：这是「无可引用结果」，不等于语料中检索不到相关资料；被过滤的是缺完整原文/元数据的 draft 记录。');
  }
}
console.log(bad === 0 ? 'tool Result 校验：4/4 通过' : `tool Result 校验：${4 - bad}/4 通过`);
console.log('注意：本探针只证明检索链路可执行与结果合法，不构成召回质量结论；完整语料的召回需 B6 后由法学院队友用代表样例核对。');
process.exitCode = bad === 0 ? 0 : 1;
