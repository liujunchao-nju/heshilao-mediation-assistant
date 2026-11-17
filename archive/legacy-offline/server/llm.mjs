/* 模型客户端：OpenAI 兼容接口（百炼 DashScope compatible-mode）。
   密钥只从环境变量 HESHILAO_LLM_KEY 读取，不落文件；
   base URL 与模型标识来自 server/config.json（本地文件，不入库）或同名环境变量。 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function loadConfig() {
  let file = {};
  const cfgPath = path.join(HERE, 'config.json');
  if (fs.existsSync(cfgPath)) {
    try { file = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch { file = {}; }
  }
  const llm = file.llm || {};
  const server = file.server || {};
  const testAccount = file.testAccount || {};
  return {
    testAccount: {
      enabled: !!testAccount.enabled,
      username: testAccount.username || '',
      password: testAccount.password || ''
    },
    baseUrl: (process.env.HESHILAO_LLM_BASE_URL || llm.baseUrl || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, ''),
    model: process.env.HESHILAO_LLM_MODEL || llm.model || '',
    apiKey: process.env.HESHILAO_LLM_KEY || '',
    port: Number(server.port || 8787),
    host: server.host || '127.0.0.1',
    maxFollowUpQuestions: Number(server.maxFollowUpQuestions ?? 2),
    maxFollowUpRounds: Number(server.maxFollowUpRounds ?? 2),
    modelTimeoutMs: Number(server.modelTimeoutMs ?? 20000),
    composeTimeoutMs: Number(server.composeTimeoutMs ?? 90000),
    maxModelCallsPerTask: Number(server.maxModelCallsPerTask ?? 8),
    webSearchEnabled: !!(file.webSearch && file.webSearch.enabled),
    webSearchMaxCalls: Number((file.webSearch && file.webSearch.maxCallsPerTask) ?? 2)
  };
}

export function modelReady(cfg = loadConfig()) {
  return !!(cfg.apiKey && cfg.model);
}

/* 一次模型调用。失败时抛出带 code 的错误，便于上层降级。 */
export async function chat(messages, opts = {}) {
  const cfg = opts.config || loadConfig();
  if (!modelReady(cfg)) {
    const e = new Error('未配置模型密钥或模型标识');
    e.code = 'NO_MODEL';
    throw e;
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs || cfg.modelTimeoutMs);
  try {
    const res = await fetch(cfg.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + cfg.apiKey
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature: opts.temperature ?? 0.2,
        max_tokens: opts.maxTokens ?? 1200,
        /* 关闭思维链：思维链会占用输出预算并显著拖慢响应 */
        enable_thinking: opts.enableThinking === true,
        ...(opts.tools ? { tools: opts.tools, tool_choice: opts.toolChoice || 'auto' } : {}),
        ...(opts.responseFormat ? { response_format: opts.responseFormat } : {})
      }),
      signal: ac.signal
    });
    const raw = await res.text();
    if (!res.ok) {
      const e = new Error('模型接口返回 ' + res.status + '：' + raw.slice(0, 200));
      e.code = 'MODEL_HTTP_' + res.status;
      throw e;
    }
    const data = JSON.parse(raw);
    const choice = data.choices && data.choices[0];
    if (choice && choice.finish_reason === 'length') {
      const e = new Error('模型输出被长度上限截断');
      e.code = 'TRUNCATED';
      e.partial = (choice.message && choice.message.content) || '';
      throw e;
    }
    const msg = choice && choice.message;
    return {
      content: (msg && msg.content) || '',
      toolCalls: (msg && msg.tool_calls) || [],
      usage: data.usage || null,
      model: data.model || cfg.model,
      raw: data
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      const e = new Error('模型调用超时');
      e.code = 'MODEL_TIMEOUT';
      throw e;
    }
    if (!err.code) err.code = 'MODEL_ERROR';
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/* 强制 JSON 输出：优先用 response_format，不支持时退回到解析代码块 */
export async function chatJson(messages, opts = {}) {
  const r = await chat(messages, { ...opts, responseFormat: { type: 'json_object' } });
  let text = (r.content || '').trim();
  if (!text.startsWith('{')) {
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (m) text = m[1].trim();
  }
  try {
    return { ...r, json: JSON.parse(text) };
  } catch {
    const e = new Error('模型输出不是合法 JSON');
    e.code = 'BAD_JSON';
    e.rawText = text;
    throw e;
  }
}
