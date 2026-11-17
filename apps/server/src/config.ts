/**
 * 运行时配置。全部来自环境变量，默认值面向本地开发。
 *
 * B4 起可接真实模型：密钥只从环境变量 HESHILAO_LLM_KEY 读取，不落文件、不入库；
 * 模型标识与 baseUrl 同样来自环境变量，缺任一项即视为「未配置模型」。
 * mode=production 时，发布包未审核或真实模型未配置，一律拒绝服务。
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
  /** 单任务模型调用预算 */
  maxModelCallsPerTask: number;
  /** 单任务工具调用预算 */
  maxToolCallsPerTask: number;
  /** 首版每轮最多 0–2 题；配置可收紧，不能放宽产品上限 */
  maxQuestionsPerRound: number;
  /** 首版最多 0–1 轮补问，用尽后按现有信息成文 */
  maxClarificationRounds: number;

  /* ---------- B4：真实模型 ---------- */
  /** OpenAI 兼容接口地址，末尾不带斜杠 */
  llmBaseUrl: string;
  /** 模型标识；为空表示未配置 */
  llmModel: string;
  /** 密钥；只从环境变量读，不落盘、不入库、不进日志 */
  llmApiKey: string;
  /** 单次模型调用超时（毫秒） */
  llmTimeoutMs: number;
  /** 成文阶段超时（毫秒）；成文比理解慢 */
  llmComposeTimeoutMs: number;
  llmMaxTokens: number;
  llmTemperature: number;
  /** 单任务技术截止时间（毫秒）；超时按技术失败处理，不是业务受限 */
  taskDeadlineMs: number;
  /** 单次送模的材料条数上限 */
  maxMaterialsPerCall: number;
  /** 送模片段的字符上限；完整原文留在服务端供引用，不整段送模 */
  maxMaterialSnippetChars: number;
  /** 单次送模的总字符上限 */
  maxContextChars: number;
  /** 单次决策允许的工具请求条数上限 */
  maxToolRequestsPerCall: number;
  /** B6：正式发布包目录；相对路径从仓库根解析 */
  releasesDir: string;
  /** B6：开发态是否也载入正式发布包（默认只用开发模拟包） */
  useApprovedRelease: boolean;

  /* ---------- B7 可准备部分：限额与脱敏可观测 ---------- */
  /** 全局同时在处理的请求上限 */
  maxGlobalInFlight: number;
  /** 单身份键在窗口内的请求上限 */
  maxPerClientWindow: number;
  /** 单客户端滑动窗口长度（毫秒） */
  rateLimitWindowMs: number;
  /** 脱敏事件环形缓冲容量 */
  observabilityCapacity: number;
}

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function floatFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function nonNegativeIntFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw?.trim()) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

/** 配置入口与 Agent 运行时共用，直接构造 Config 也不能绕过首版补问策略。 */
export function clarificationLimits(
  config: Pick<Config, 'maxQuestionsPerRound' | 'maxClarificationRounds'>,
): Pick<Config, 'maxQuestionsPerRound' | 'maxClarificationRounds'> {
  const cap = (value: number, maximum: number): number =>
    Number.isFinite(value) && value >= 0 ? Math.min(Math.floor(value), maximum) : maximum;
  return {
    maxQuestionsPerRound: cap(config.maxQuestionsPerRound, 2),
    maxClarificationRounds: cap(config.maxClarificationRounds, 1),
  };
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
    maxQuestionsPerRound: nonNegativeIntFromEnv('HESHILAO_MAX_QUESTIONS', 2),
    // RR3（R5 及产品交接）：首版整个任务最多一轮追问、共 0–2 题；回答/跳过后不再返回新一轮问题。
    // 历史环境变量及内部 overrides 只能收紧上限，0 表示不补问。
    maxClarificationRounds: nonNegativeIntFromEnv('HESHILAO_MAX_ROUNDS', 1),
    llmBaseUrl: (process.env.HESHILAO_LLM_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, ''),
    llmModel: process.env.HESHILAO_LLM_MODEL || '',
    llmApiKey: process.env.HESHILAO_LLM_KEY || '',
    llmTimeoutMs: intFromEnv('HESHILAO_LLM_TIMEOUT_MS', 20_000),
    llmComposeTimeoutMs: intFromEnv('HESHILAO_LLM_COMPOSE_TIMEOUT_MS', 90_000),
    llmMaxTokens: intFromEnv('HESHILAO_LLM_MAX_TOKENS', 2000),
    llmTemperature: floatFromEnv('HESHILAO_LLM_TEMPERATURE', 0.2),
    taskDeadlineMs: intFromEnv('HESHILAO_TASK_DEADLINE_MS', 120_000),
    maxMaterialsPerCall: intFromEnv('HESHILAO_MAX_MATERIALS', 8),
    maxMaterialSnippetChars: intFromEnv('HESHILAO_MAX_SNIPPET_CHARS', 600),
    maxContextChars: intFromEnv('HESHILAO_MAX_CONTEXT_CHARS', 12_000),
    maxToolRequestsPerCall: intFromEnv('HESHILAO_MAX_TOOL_REQUESTS', 3),
    releasesDir: process.env.HESHILAO_RELEASES_DIR || 'content/releases',
    useApprovedRelease: (process.env.HESHILAO_USE_APPROVED_RELEASE || '').toLowerCase() === '1',
    maxGlobalInFlight: intFromEnv('HESHILAO_MAX_GLOBAL_INFLIGHT', 8),
    maxPerClientWindow: intFromEnv('HESHILAO_MAX_PER_CLIENT', 30),
    rateLimitWindowMs: intFromEnv('HESHILAO_RATE_WINDOW_MS', 60_000),
    observabilityCapacity: intFromEnv('HESHILAO_OBSERVABILITY_CAPACITY', 200),
  };
  const config = { ...base, ...overrides };
  return { ...config, ...clarificationLimits(config) };
}

/** 真实模型是否配置齐全；缺任一项都按「未配置」处理，不静默回落假模型 */
export function realModelReady(config: Config): boolean {
  return Boolean(config.llmApiKey && config.llmModel && config.llmBaseUrl);
}
