/**
 * PR #2 复审 RR1–RR8 回归测试（朋友 HarryQu2007 @ 184b2f9 再审查）。
 * 每项独立验证，随后端修复逐项纳入默认回归（npm test 覆盖 tests/*.test.ts）。
 *
 * 设计：使用注入的 decide 桩，不依赖 createFakeModel / DEV_RELEASE，
 * 避免与假模型集成在单进程多文件下相互干扰，保证 RR 验证信号干净。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TaskStore } from '../src/store.js';
import { getValidators } from '../src/validation.js';
import type { Material } from '../src/ports.js';

const RID = 'rr-test-release';
const MAT_A = {
  id: 'MAT-A',
  kind: 'law',
  title: '材料A',
  locator: '测试定位',
  excerpt: '测试片段',
  sourceText: '测试完整原文',
  releaseId: RID,
  metadata: { effectStatus: 'current', effectiveFrom: '2021-01-01', jurisdiction: '全国' },
} as const;

interface Harness {
  app: ReturnType<typeof buildApp>['app'];
  store: TaskStore;
  advanceTime(ms: number): void;
}

function harness(
  decide: (input: any) => any,
  options: { config?: Record<string, unknown>; tools?: any; release?: any } = {},
): Harness {
  let time = 1_700_000_000_000;
  const config = loadConfig({
    mode: 'development',
    llmApiKey: '',
    llmModel: '',
    taskTtlMs: 1_800_000,
    taskDeadlineMs: 120_000,
    maxPerClientWindow: 1000,
    ...(options.config ?? {}),
  });
  const store = new TaskStore({ ttlMs: config.taskTtlMs, deadlineMs: config.taskDeadlineMs, now: () => time });
  const release =
    options.release ??
    { releaseId: RID, reviewed: false, developmentOnly: true, knowledge: [MAT_A], rules: [], readiness: ['rr'] };
  const built = buildApp({
    config,
    store,
    release,
    model: {
      async decide(input: any) {
        const out = await decide(input);
        const v = getValidators();
        assert.ok(v.modelDecision(out), 'RR 桩必须符合 ModelDecision 契约：' + v.describe(v.modelDecision));
        return out;
      },
    } as any,
    ...(options.tools ? { tools: options.tools } : {}),
  });
  return { app: built.app, store, advanceTime(ms: number) { time += ms; } };
}

async function create(h: Harness, narrative = 'RR 测试案情') {
  const res = await h.app.inject({ method: 'POST', url: '/api/analysis', payload: { narrative } });
  assert.equal(res.statusCode, 200, 'create 应返回 200：' + JSON.stringify(res.json()).slice(0, 300));
  return res.json();
}

async function answer(h: Harness, previous: any, answers?: any[]) {
  const ans = answers ?? previous.questions.map((q: any) => ({ questionId: q.id, answer: '是' }));
  return h.app.inject({
    method: 'POST',
    url: `/api/analysis/${previous.taskId}/answers`,
    payload: { clarificationId: previous.clarificationId, answers: ans },
  });
}

test('RR1: 混合引用的结论必须整条移除，不能用有效引用替无效引用背书', async (t) => {
  let calls = 0;
  const h = harness(
    async () => {
      calls++;
      if (calls === 1) {
        return { action: 'tools', matchedRuleIds: [], requests: [{ name: 'search_knowledge', arguments: { query: 'q', kinds: ['law'] } }] };
      }
      return {
        action: 'finish',
        matchedRuleIds: [],
        status: 'completed',
        report: {
          summary: 'RR1 摘要',
          issues: [
            { title: '全部有效', analysis: 'a', citationIds: ['MAT-A'] },
            { title: '全部无效', analysis: 'b', citationIds: ['MAT-UNKNOWN'] },
            { title: '混合', analysis: 'c', citationIds: ['MAT-A', 'MAT-UNKNOWN'] },
          ],
          options: [
            { title: '全部有效方案', content: 'c1', conditions: '', citationIds: ['MAT-A'] },
            { title: '混合方案', content: 'c2', conditions: '', citationIds: ['MAT-A', 'MAT-UNKNOWN'] },
          ],
          talkingPoints: ['tp1'],
          agreementDraft: null,
          importantUnknowns: [],
          notices: [],
          citations: [{ id: 'MAT-A' }],
        },
      };
    },
    { tools: { async run() { return [MAT_A as unknown as Material]; } } },
  );

  const body = await create(h);
  const issueTitles = body.report.issues.map((i: any) => i.title);
  const optTitles = body.report.options.map((o: any) => o.title);
  assert.ok(issueTitles.includes('全部有效'), '全部有效结论应保留');
  assert.ok(!issueTitles.includes('全部无效'), '全部无效结论应移除');
  assert.ok(!issueTitles.includes('混合'), '混合引用结论应整条移除，不能靠 MAT-A 背书');
  assert.ok(optTitles.includes('全部有效方案'), '全部有效方案应保留');
  assert.ok(!optTitles.includes('混合方案'), '混合方案应移除');
  assert.deepEqual(
    body.report.citations.map((c: any) => c.id).sort(),
    ['MAT-A'],
    '报告引用只含已取得且有效的 MAT-A',
  );
  t.diagnostic(JSON.stringify({ issueTitles, optTitles, citations: body.report.citations.map((c: any) => c.id) }));
});
