/**
 * B4：OpenAI 兼容接口的模型客户端。
 *
 * 复用旧原型 `server/llm.mjs` 的调用经验（百炼 DashScope compatible-mode、
 * `enable_thinking: false`、超时 AbortController、强制 JSON 输出并兼容代码块回退），
 * 但补上 B4 的要求：错误信息必须脱敏，不返回上游原始响应、堆栈或密钥。
 */

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  timeoutMs: number;
  maxTokens: number;
  temperature: number;
  /** 优先用 response_format 强制 JSON；模型不支持时回退到解析代码块 */
  jsonMode: boolean;
}

export interface ChatResult {
  content: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  elapsedMs: number;
}

export type ModelErrorCode =
  | 'NO_MODEL'
  | 'MODEL_TIMEOUT'
  | 'MODEL_HTTP'
  | 'MODEL_NETWORK'
  | 'BAD_JSON'
  | 'EMPTY_CONTENT'
  | 'BAD_DECISION';

export class ModelCallError extends Error {
  readonly code: ModelErrorCode;
  readonly retryable: boolean;
  readonly status?: number;

  constructor(code: ModelErrorCode, message: string, retryable: boolean, status?: number) {
    super(message);
    this.name = 'ModelCallError';
    this.code = code;
    this.retryable = retryable;
    this.status = status;
  }
}

export interface ClientOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export function createChatClient(opts: ClientOptions) {
  return async function chat(req: ChatRequest): Promise<ChatResult> {
    if (!opts.apiKey || !opts.model) {
      throw new ModelCallError('NO_MODEL', '未配置模型密钥或模型标识。', false);
    }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), req.timeoutMs);
    const started = Date.now();
    try {
      const res = await fetch(opts.baseUrl + '/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + opts.apiKey,
        },
        body: JSON.stringify({
          model: opts.model,
          messages: req.messages,
          temperature: req.temperature,
          max_tokens: req.maxTokens,
          // 仅对百炼 DashScope 传入关闭思维链参数，避免 DeepSeek 官方接口拒收未知字段
          ...(opts.baseUrl.includes('dashscope') ? { enable_thinking: false } : {}),
          ...(req.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: ac.signal,
      });

      const raw = await res.text();
      if (!res.ok) {
        // 只回传状态码与脱敏说明，不回传上游响应体
        throw new ModelCallError(
          'MODEL_HTTP',
          `模型接口返回 ${res.status}，本次调用未成功。`,
          res.status === 429 || res.status >= 500,
          res.status,
        );
      }
      let data: {
        choices?: { message?: { content?: string }; finish_reason?: string }[];
        model?: string;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      try {
        data = JSON.parse(raw);
      } catch {
        throw new ModelCallError('BAD_JSON', '模型返回的内容不是合法 JSON。', true);
      }
      const choice = data.choices?.[0];
      if (choice?.finish_reason === 'length') {
        throw new ModelCallError('BAD_JSON', '模型输出被长度上限截断，未按契约完成。', true);
      }
      const content = (choice?.message?.content ?? '').trim();
      if (!content) {
        throw new ModelCallError('EMPTY_CONTENT', '模型没有返回内容。', true);
      }
      return {
        content,
        model: data.model || opts.model,
        promptTokens: data.usage?.prompt_tokens ?? null,
        completionTokens: data.usage?.completion_tokens ?? null,
        elapsedMs: Date.now() - started,
      };
    } catch (err) {
      if (err instanceof ModelCallError) throw err;
      if ((err as { name?: string }).name === 'AbortError') {
        throw new ModelCallError('MODEL_TIMEOUT', '模型调用超时。', true);
      }
      throw new ModelCallError('MODEL_NETWORK', '模型接口连接失败。', true);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** 从模型文本里取出 JSON 对象：先整体解析，再退回代码块 */
export function extractJson(text: string): unknown {
  let body = text.trim();
  if (!body.startsWith('{')) {
    const m = body.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (m && m[1]) body = m[1].trim();
  }
  return JSON.parse(body);
}
