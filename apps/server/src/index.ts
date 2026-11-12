/**
 * 启动入口。
 *
 * B3 阶段说明（必须如实告知）：
 *  - 模型是假的，工具是假的，资料与规则都是开发模拟包，响应里 mode 恒为 development
 *  - 发布包、规则动作与引用校验已接线，但正式审核凭据属 B6，生产模式继续 503
 *  - 未接真实 DeepSeek，未做并发压测与公网部署
 */

import { loadConfig } from './config.js';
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
console.log(`  模式：${config.mode}${config.mode === 'development' ? '（假模型 + 假工具 + 开发模拟资料，不代表任何法律结论）' : ''}`);
console.log(`  资料版本：${release ? release.releaseId + (release.reviewed ? '' : '（未审核）') : '无（生产模式将返回 503）'}`);
console.log('  接口：POST /api/analysis ｜ POST /api/analysis/{taskId}/answers ｜ GET /api/health');

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
