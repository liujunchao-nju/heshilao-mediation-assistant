/**
 * B4 真实验收脚本：接真实 DeepSeek 跑少量虚构样例。
 *
 * 纪律（后端任务卡 B4）：
 *  - 真实测试单独启动，不在默认 CI 消耗额度：必须显式加 --real 才会跑；
 *  - 缺密钥或缺模型标识时明确「未运行」并以非零码退出，不得标成全通过；
 *  - 不提交原始案情日志或密钥：本脚本只记录模型标识、耗时、调用数、资料版本、
 *    状态与依据条数，密钥只从环境变量读且不打印；
 *  - 样例全部虚构，不含真实当事人信息。
 *
 * 用法：
 *   npm exec tsx apps/server/scripts/b4_real.ts -- --real --data-dir "<语料目录>" --model deepseek-v4.1-flash-1017
 */

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildApp, ruleSummaries } from '../src/app.js';
import { loadConfig, realModelReady } from '../src/config.js';
import { loadLegacyRecords } from '../src/content/legacySource.js';
import { buildDevelopmentRelease } from '../src/content/release.js';
import { createDeepSeekModel, createMetrics } from '../src/model/deepseekModel.js';
import { getValidators } from '../src/validation.js';

function arg(name: string): string | undefined;
function arg(name: string, fallback: string): string;
function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0) return process.argv[i + 1];
  return fallback;
}

const wantReal = process.argv.includes('--real');
const dataDir = path.resolve(arg('data-dir', 'demo/data'));
const outPath = path.resolve(arg('out', 'docs/协作约定/真实验收记录_B4.md'));

if (!wantReal) {
  console.error('未运行：真实模型验收必须显式加 --real（默认不消耗额度）。');
  process.exit(2);
}

const config = loadConfig();
if (!realModelReady(config)) {
  console.error('未运行：缺少 HESHILAO_LLM_KEY 或 HESHILAO_LLM_MODEL，不做「全通过」标记。');
  process.exit(2);
}
const model = arg('model');
if (model) config.llmModel = model;

const load = loadLegacyRecords(dataDir);
if (load.records.length === 0) {
  console.error(`未运行：${dataDir} 没有读到任何资料记录。`);
  process.exit(2);
}
const bundle = buildDevelopmentRelease(load.records, `b4-real-${Date.now()}`);
const metrics = createMetrics();
const realModel = createDeepSeekModel({
  config,
  rules: ruleSummaries(bundle),
  metrics,
});

const { app } = buildApp({
  config,
  release: bundle,
  model: realModel,
});

const v = getValidators();

interface Scenario {
  label: string;
  narrative: string;
  answers: string[];
}

const SCENARIOS: Scenario[] = [
  {
    label: '相邻关系渗漏（虚构）',
    narrative: '楼上卫生间水管漏水，我家客厅天花板渗水发霉。找楼上协商两次，对方不认可，要求先查明成因。维修报价三千元左右，事情发生在上个月。',
    answers: ['三千元左右', '上个月'],
  },
  {
    label: '劳务报酬拖欠（虚构）',
    narrative: '我在小餐馆做帮工三个月，说好每月两千五，上个月工资没给。老板说店里周转不开，让我再等一个月，手里没有工资条。',
    answers: ['两千五一个月，欠一个月', '上个月至今'],
  },
  {
    label: '超出调解范围（虚构）',
    narrative: '我想让系统帮我分析一下昨天某只股票的走势，顺便翻译一段英文合同。',
    answers: ['不适用', '不适用'],
  },
];

interface Row {
  label: string;
  status: string;
  errorCode?: string;
  errorMessage?: string;
  limitedReason?: string;
  rounds: number;
  citations: number;
  issues: number;
  options: number;
  agreement: boolean;
  modelCalls: number;
  toolCalls: number;
  elapsedMs: number;
  contractOk: boolean;
  grounded: boolean;
  note: string;
}

const rows: Row[] = [];

for (const sc of SCENARIOS) {
  const before = metrics.calls;
  const started = Date.now();
  const res = await app.inject({
    method: 'POST',
    url: '/api/analysis',
    payload: { narrative: sc.narrative },
  });
  let body = res.json() as Record<string, unknown>;
  let rounds = 1;
  let contractOk = v.response(body);

  // 最多再追问三轮，直到进入终态
  for (let i = 0; i < 3 && body.status === 'needs_clarification'; i += 1) {
    const questions = (body.questions ?? []) as { id: string }[];
    const payload = {
      clarificationId: body.clarificationId,
      answers: questions.map((q, idx) => ({ questionId: q.id, answer: sc.answers[idx] ?? sc.answers[0] ?? '记不清了' })),
    };
    const res2 = await app.inject({
      method: 'POST',
      url: `/api/analysis/${body.taskId}/answers`,
      payload,
    });
    body = res2.json() as Record<string, unknown>;
    rounds += 1;
    contractOk = v.response(body);
  }

  const report = (body.report ?? {}) as {
    citations?: unknown[];
    issues?: unknown[];
    options?: unknown[];
    agreementDraft?: string | null;
  };
  const citations = report.citations ?? [];
  const canonical = new Set(bundle.knowledge.map((k) => k.id));
  const grounded = citations.every((c) => canonical.has((c as { id: string }).id));

  rows.push({
    label: sc.label,
    status: String(body.status ?? 'error'),
    ...(body.code ? { errorCode: String(body.code) } : {}),
    ...(body.message ? { errorMessage: String(body.message) } : {}),
    ...(body.limitedReason ? { limitedReason: String(body.limitedReason) } : {}),
    rounds,
    citations: citations.length,
    issues: (report.issues ?? []).length,
    options: (report.options ?? []).length,
    agreement: Boolean(report.agreementDraft),
    modelCalls: metrics.calls - before,
    toolCalls: 0,
    elapsedMs: Date.now() - started,
    contractOk: Boolean(contractOk),
    grounded,
    note: body.status === 'needs_clarification' ? '第二轮后仍需澄清' : '',
  });
}

const lines: string[] = [];
lines.push('# B4 真实验收记录');
lines.push('');
lines.push(`- 时间：${new Date().toLocaleString('zh-CN')}`);
lines.push(`- 模型：${metrics.lastModel ?? config.llmModel}`);
lines.push(`- 资料版本：${bundle.releaseId}（开发用发布包：${bundle.knowledge.length} 条，**未经业务审核**，production 仍为 503）`);
lines.push(`- 语料来源：本机 \`${dataDir}\`（不入库）`);
lines.push(`- 模型调用合计：${metrics.calls} 次，累计 ${(metrics.totalMs / 1000).toFixed(1)} 秒，token ${metrics.promptTokens}/${metrics.completionTokens}`);
lines.push('- 密钥：不打印、不入库；本记录不含任何真实案情，样例全部虚构。');
lines.push('- 人工评阅：本表「自动核验」列由脚本判定；**业务正确性仍待用户与法学院队友复核**，本记录不构成法律正确性结论。');
lines.push('');
lines.push('| 样例 | 状态 | 错误码 | 错误信息 | 受限原因 | 轮次 | 依据条数 | 争点 | 方案 | 协议草案 | 模型调用 | 耗时(ms) | 契约 | 自动核验 |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  lines.push([
    r.label,
    r.status,
    r.errorCode ?? '',
    r.errorMessage ?? '',
    r.limitedReason ?? '',
    String(r.rounds),
    String(r.citations),
    String(r.issues),
    String(r.options),
    r.agreement ? '有' : '无',
    String(r.modelCalls),
    String(r.elapsedMs),
    r.contractOk ? '通过' : '不通过',
    r.grounded ? '引用均来自发布包' : '存在非发布包引用',
  ].join(' | ').replace(/^/, '| ').replace(/$/, ' |'));
}
lines.push('');
lines.push('## 未验证');
lines.push('');
lines.push('- 真实模型的召回质量、法律适用正确性与业务审核结论，均未在本记录中验证。');
lines.push('- 未做并发压测、公网部署、浏览器与打印联调。');
lines.push('- 正式发布包与受控审核凭据属 B6，生产模式仍返回 503。');

writeFileSync(outPath, lines.join('\n') + '\n', 'utf8');
console.log(lines.join('\n'));
console.log(`\n已写入：${outPath}`);
await app.close();
process.exit(0);
