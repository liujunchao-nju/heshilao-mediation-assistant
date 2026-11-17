/**
 * 启动入口。
 *
 * B7 可准备部分说明（必须如实告知）：
 *  - 进程内限额（全局并发 + 单客户端滑动窗口）与脱敏可观测落点已接线；
 *  - 这是**单进程**实现，多实例部署必须换成共享存储，否则各实例各算一份；
 *  - 公网部署、HTTPS、可信代理 IP 解析、前端联调、正式资料审核均未做（B7 剩余部分）；
 *  - 日志只输出计数与状态，不记录案情、回答、模型原文、密钥、taskId 或客户端身份键。
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, realModelReady } from './config.js';
import { buildApp } from './app.js';
import { DEV_RELEASE } from './content/devRelease.js';
import type { Release } from './content/devRelease.js';
import { loadApprovedRelease } from './content/approvedRelease.js';
import { registerStatic } from './static.js';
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

const { app, store, rateLimiter, observability, purgeExpired } = buildApp({ config, release });

// 生产部署：同进程托管前端静态文件（平台只给一个服务时用）。本地开发不设该变量。
const webDir = process.env.HESHILAO_WEB_DIR?.trim();
if (webDir) {
  registerStatic(app, path.resolve(REPO_ROOT, webDir));
  console.log(`[启动] 静态托管已启用：${path.resolve(REPO_ROOT, webDir)}`);
}

/** 定时清理：过期任务与限额空桶，都是计数，不打印任何身份或案情 */
const purge = setInterval(() => {
  const tasks = purgeExpired();
  const buckets = rateLimiter.prune();
  if (tasks > 0 || buckets > 0) console.log(`[清理] 过期任务 ${tasks} 个，限额空桶 ${buckets} 个`);
}, 60_000);
purge.unref();

await app.listen({ host: config.host, port: config.port });

console.log('和事佬 v1 后端已启动');
console.log(`  地址：http://${config.host}:${config.port}/`);
console.log(`  模式：${config.mode}${config.mode === 'development' && !config.useApprovedRelease ? '（开发模拟资料与规则，不代表法律结论）' : ''}`);
console.log(`  模型：${realModelReady(config) ? `真实模型 ${config.llmModel}` : '假模型（未配置 HESHILAO_LLM_KEY / HESHILAO_LLM_MODEL）'}`);
console.log(`  资料版本：${releaseNote}`);
console.log(`  限额：全局并发 ${config.maxGlobalInFlight}，单客户端 ${config.maxPerClientWindow}/${config.rateLimitWindowMs}ms（单进程；多实例需共享存储）`);
console.log(`  观测：脱敏事件缓冲 ${config.observabilityCapacity}，已丢弃可疑事件 ${observability.droppedCount()} 条`);
console.log('  接口：POST /api/analysis ｜ POST /api/analysis/{taskId}/answers ｜ GET /api/health');

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
