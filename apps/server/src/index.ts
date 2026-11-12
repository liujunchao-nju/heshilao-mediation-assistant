/**
 * 启动入口。
 *
 * B6 阶段说明（必须如实告知）：
 *  - 生产模式只载入通过受控审核记录与内容指纹校验的正式发布包；无包或校验失败即 503；
 *  - 开发模式默认用开发模拟包，设置 HESHILAO_USE_APPROVED_RELEASE=1 可演练正式包；
 *  - 真实模型需配置 HESHILAO_LLM_KEY 与 HESHILAO_LLM_MODEL，否则用假模型（开发态）。
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, realModelReady } from './config.js';
import { buildApp } from './app.js';
import { DEV_RELEASE } from './content/devRelease.js';
import type { Release } from './content/devRelease.js';
import { loadApprovedRelease } from './content/approvedRelease.js';
import type { ReleaseBundle } from './content/release.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');

const config = loadConfig();
const releasesDir = path.resolve(REPO_ROOT, config.releasesDir);

let release: ReleaseBundle | Release | null = null;
let releaseNote = '无（生产模式将返回 503）';
if (config.mode === 'production' || config.useApprovedRelease) {
  try {
    const loaded = loadApprovedRelease(releasesDir);
    release = loaded.bundle;
    releaseNote = `${loaded.info.releaseId}（受控审核：${loaded.info.reviewer} / ${loaded.info.reviewedOn}）`;
  } catch (err) {
    console.error(`[启动] 正式发布包不可用：${(err as Error).message}`);
    // 生产模式保持 release=null，请求会走 SERVICE_UNAVAILABLE 503
  }
} else {
  release = DEV_RELEASE;
  releaseNote = `${DEV_RELEASE.releaseId}（未审核，开发模拟）`;
}

const { app, store } = buildApp({ config, release });

const purge = setInterval(() => {
  const n = store.purgeExpired();
  if (n > 0) console.log(`[清理] 过期任务 ${n} 个`);
}, 60_000);
purge.unref();

await app.listen({ host: config.host, port: config.port });

console.log('和事佬 v1 后端已启动');
console.log(`  地址：http://${config.host}:${config.port}/`);
console.log(`  模式：${config.mode}${config.mode === 'development' && !config.useApprovedRelease ? '（开发模拟资料与规则，不代表法律结论）' : ''}`);
console.log(`  模型：${realModelReady(config) ? `真实模型 ${config.llmModel}` : '假模型（未配置 HESHILAO_LLM_KEY / HESHILAO_LLM_MODEL）'}`);
console.log(`  资料版本：${releaseNote}`);
console.log('  接口：POST /api/analysis ｜ POST /api/analysis/{taskId}/answers ｜ GET /api/health');

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
