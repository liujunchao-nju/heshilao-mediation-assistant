/**
 * 临时任务存储（内存）。
 *
 * 硬约束（来自协作约定与任务卡）：
 * - 任务只存内存，不落盘；过期或进程重启后一律 410
 * - 轮次、预算、releaseId、请求锁全部由服务端保存，不信任客户端上送的值
 * - 一个任务同一时刻只处理一个请求；正在处理时 409
 * - 同一轮同内容重复提交返回缓存的同一响应，不重复消耗预算；同轮不同内容 409
 */

import { AppError } from './errors.js';
import { emptyRuleState, type RuleState } from './rules.js';
import type { Material } from './ports.js';
import type { CitationAudit } from './citations.js';

export type Status = 'needs_clarification' | 'completed' | 'risk_priority' | 'limited';

export interface Question {
  id: string;
  text: string;
  reason: string;
}

export interface StoredAnswer {
  round: number;
  questionId: string;
  answer: string | null;
  /** R2：持久保存该问题原文，使「是/否/不知道」等补答在后续模型调用中有事实含义 */
  questionText: string;
}

export interface Task {
  id: string;
  createdAt: number;
  expiresAt: number;
  /** B4：单任务技术截止时间。到点按技术失败处理，不算业务受限 */
  deadlineAt: number;
  mode: 'development' | 'production';
  releaseId: string;
  narrative: string;
  caseSummary: string;
  status: Status | 'pending';
  /** 已完成的补问轮数 */
  round: number;
  answers: StoredAnswer[];
  pending?: { clarificationId: string; questions: Question[] };
  budget: { modelCalls: number; toolCalls: number };
  /** RR8：本任务累计「活跃处理」耗时（毫秒，跨创建/补答/失败重试累计，不含用户等待） */
  processedMs: number;
  locked: boolean;
  /** clarificationId -> 上一轮成功响应 + 当轮问题集，用于同内容重放时归一回填 */
  replays: Map<string, { hash: string; response: unknown; questionIds: string[] }>;
  /** 本任务实际取得的材料 id，B3 的引用校验依赖它 */
  materialIds: Set<string>;
  /** B3：本任务实际取得的材料本体，跨补问轮次保留 */
  materials: Material[];
  /** B3：跨请求累积的已命中规则与效果；后续模型漏报也不得丢失 */
  ruleState: RuleState;
  /** B7：最近一轮 advance 的引用校验审计（只含 ID/原因码），供脱敏可观测落点读取 */
  lastAudit?: CitationAudit;
}

export interface StoreOptions {
  ttlMs: number;
  /** B4：单任务技术截止时间；不传则与 TTL 同长 */
  deadlineMs?: number;
  now?: () => number;
  newId?: () => string;
}

export class TaskStore {
  private readonly tasks = new Map<string, Task>();
  private readonly ttlMs: number;
  private readonly deadlineMs: number;
  private readonly now: () => number;
  private readonly newId: () => string;

  constructor(opts: StoreOptions) {
    this.ttlMs = opts.ttlMs;
    this.deadlineMs = opts.deadlineMs ?? opts.ttlMs;
    this.now = opts.now ?? (() => Date.now());
    this.newId = opts.newId ?? (() => randomId());
  }

  get clock(): () => number {
    return this.now;
  }

  create(input: { narrative: string; releaseId: string; mode: 'development' | 'production' }): Task {
    const t = this.now();
    const task: Task = {
      id: this.newId(),
      createdAt: t,
      expiresAt: t + this.ttlMs,
      deadlineAt: t + this.deadlineMs,
      mode: input.mode,
      releaseId: input.releaseId,
      narrative: input.narrative,
      caseSummary: '',
      status: 'pending',
      round: 0,
      answers: [],
      budget: { modelCalls: 0, toolCalls: 0 },
      processedMs: 0,
      locked: false,
      replays: new Map(),
      materialIds: new Set(),
      materials: [],
      ruleState: emptyRuleState(),
    };
    this.tasks.set(task.id, task);
    return task;
  }

  /** 取任务；不存在或已过期都按 410 处理（重启后同样不存在） */
  get(taskId: string): Task {
    const task = this.tasks.get(taskId);
    if (!task || task.expiresAt <= this.now()) {
      this.tasks.delete(taskId);
      throw new AppError('TASK_EXPIRED', '任务不存在或已过期，请重新开始。', false);
    }
    return task;
  }

  /** 加锁：已锁表示并发请求，返回 409 */
  lock(task: Task): () => void {
    if (task.locked) {
      throw new AppError('TASK_CONFLICT', '该任务正在处理上一个请求，请勿重复提交。', true);
    }
    task.locked = true;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      task.locked = false;
    };
  }

  /** 清理过期任务，返回清理条数 */
  purgeExpired(): number {
    const t = this.now();
    let n = 0;
    for (const [id, task] of this.tasks) {
      if (task.expiresAt <= t) {
        this.tasks.delete(id);
        n += 1;
      }
    }
    return n;
  }

  size(): number {
    return this.tasks.size;
  }
}

function randomId(): string {
  // 临时访问凭据：足够随机、不可预测，不入日志、不放 URL 分享
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
