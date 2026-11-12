/**
 * B4/B6 运维：真实模型密钥的本机验证（不打印密钥、不入库）。
 *
 * 用途：拿到轮换后的新 key 时，只从环境变量读取，向百炼兼容接口发一次
 * 最小请求，确认 key 可用、模型标识正确、baseUrl 可达。全程**不打印密钥**，
 * 不把 key 写进任何文件、日志或 git。
 *
 * 用法（PowerShell，当前会话临时设置，不写盘）：
 *   $env:HESHILAO_LLM_KEY = "<新key>"
 *   $env:HESHILAO_LLM_MODEL = "deepseek-v4.1-flash-1017"
 *   npm exec tsx -- apps/server/scripts/verify_llm_key.ts
 *
 * 退出码：0 可用；1 不可用；2 未配置或缺参数（明确「未运行」）。
 */

import { loadConfig, realModelReady } from '../src/config.js';
import { createChatClient, ModelCallError } from '../src/model/openaiClient.js';

const config = loadConfig();

if (!realModelReady(config)) {
  console.error('未运行：缺少 HESHILAO_LLM_KEY 或 HESHILAO_LLM_MODEL，未发起任何请求。');
  process.exit(2);
}

const key = process.env.HESHILAO_LLM_KEY ?? '';
const fingerprint = `${key.slice(0, 3)}…${key.slice(-4)}（len=${key.length}）`;
console.log(`将验证密钥 ${fingerprint}，模型 ${config.llmModel}，接口 ${config.llmBaseUrl}`);
console.log('提示：本脚本只打印密钥前后各少量字符用于确认是哪一把，不打印完整值。');

const chat = createChatClient({
  baseUrl: config.llmBaseUrl,
  apiKey: config.llmApiKey,
  model: config.llmModel,
});

try {
  const result = await chat({
    messages: [{ role: 'user', content: '请只回复：ok' }],
    timeoutMs: config.llmTimeoutMs,
    maxTokens: 8,
    temperature: 0,
    jsonMode: false,
  });
  console.log(`验证通过：模型返回 ${result.content.slice(0, 20)}，耗时 ${result.elapsedMs}ms，token ${result.promptTokens}/${result.completionTokens}`);
  console.log('密钥值未写入任何文件；请确认旧 key 已在百炼控制台作废。');
  process.exit(0);
} catch (err) {
  if (err instanceof ModelCallError) {
    // 只回传错误分类与可重试性，不回传上游响应体
    console.error(`验证失败：${err.code}（retryable=${err.retryable}）。未打印上游原始响应。`);
  } else {
    console.error('验证失败：未知错误，未打印上游原始响应。');
  }
  process.exit(1);
}
