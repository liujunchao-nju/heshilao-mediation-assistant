/**
 * 运行时配置。全部来自环境变量，默认值面向本地开发。
 * 注意：本卡（B2）不接真实模型，mode 固定为 development，除非显式声明 production 才会走 503 分支。
 */

export type RunMode = 'development' | 'production';

export interface Config {
  host: string;
  port: number;
  mode: RunMode;
  /** 任务存活时间；到期返回 410 */
  taskTtlMs: number;
  /** 请求体上限；超出返回 413 */
  maxBodyBytes: number;
  /** 单任务模型调用预算（B2 用假模型，计数照算，B4 换真模型后沿用） */
  maxModelCallsPerTask: number;
  /** 单任务工具调用预算 */
  maxToolCallsPerTask: number;
  /** 每轮最多几问（业务上限待队友确认，见需求基线第四节） */
  maxQuestionsPerRound: number;
  /** 最多追问几轮，用尽后按现有信息成文 */
  maxClarificationRounds: number;
}

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const mode = (process.env.HESHILAO_MODE || 'development').toLowerCase() === 'production'
    ? 'production'
    : 'development';

  const base: Config = {
    host: process.env.HOST || '127.0.0.1',
    port: intFromEnv('PORT', 8788),
    mode,
    taskTtlMs: intFromEnv('HESHILAO_TASK_TTL_MS', 30 * 60 * 1000),
    maxBodyBytes: intFromEnv('HESHILAO_MAX_BODY_BYTES', 64 * 1024),
    maxModelCallsPerTask: intFromEnv('HESHILAO_MAX_MODEL_CALLS', 8),
    maxToolCallsPerTask: intFromEnv('HESHILAO_MAX_TOOL_CALLS', 8),
    maxQuestionsPerRound: intFromEnv('HESHILAO_MAX_QUESTIONS', 2),
    maxClarificationRounds: intFromEnv('HESHILAO_MAX_ROUNDS', 2),
  };
  return { ...base, ...overrides };
}
