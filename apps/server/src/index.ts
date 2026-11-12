/**
 * 启动入口。
 *
 * B4 阶段说明（必须如实告知）：
 *  - 配置了 HESHILAO_LLM_KEY 与 HESHILAO_LLM_MODEL 时接真实 DeepSeek，否则用假模型；
 *  - 资料与规则仍是开发模拟包，正式发布包属 B6，响应里 mode 恒为 development
 *  - 未做并发压测与公网部署
 */

import { loadConfig, realModelReady } from './config.js';
import { buildApp } from './app.js';
import { DEV_RELEASE } from './content/devRelease.js';

const config = loadConfig();
const release = config.mode === 'production' ? null : DEV_RELEASE;
const { app, store } = buildApp({ config, release });

const purge = setInterval(() => {
  const n = store.purgeExpired();
  if (n > 0) console.log(`[清理] 过期任务 ${n} 个`);
}, 60_000);
purge.unref();

await app.listen({ host: config.host, port: config.port });

console.log('和事佬 v1 后端已启动');
console.log(`  地址：http://${config.host}:${config.port}/`);
console.log(`  模式：${config.mode}${config.mode === 'development' ? '（模拟资料与规则，不代表任何法律结论）' : ''}`);
console.log(`  模型：${realModelReady(config) ? `真实模型 ${config.llmModel}` : '假模型（未配置 HESHILAO_LLM_KEY / HESHILAO_LLM_MODEL）'}`);
console.log(`  资料版本：${release ? release.releaseId + '（未审核，开发模拟）' : '无（生产模式将返回 503）'}`);
console.log('  接口：POST /api/analysis ｜ POST /api/analysis/{taskId}/answers ｜ GET /api/health');

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
