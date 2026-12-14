import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, LoaderCircle, RotateCcw } from 'lucide-react';
import { Button } from './components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './components/ui/dialog';
import { createHttpAdapter, ApiClientError } from './lib/api';
import { createPreviewAdapter, previewScenarios, type AnalysisAdapter, type PreviewScenario } from './lib/preview';
import { createStaticDemoAdapter, getStaticDemoDirectReport } from './lib/staticDemo';
import { exampleGroups } from './lib/examples';
import type { AnswerRequest, Response } from './types/api';
import { ReportWorkspace } from './components/ReportWorkspace';

type Phase = 'welcome' | 'describe' | 'questions' | 'waiting' | 'report';
type Questions = Extract<Response, { status: 'needs_clarification' }>;
type Result = Exclude<Response, { status: 'needs_clarification' }>;
type Modal = 'help' | 'preview' | 'restart' | 'replace' | 'review' | null;
type AdapterMode = 'live' | 'demo' | PreviewScenario;

const BARCODE_WIDTHS = [
  4, 2, 5, 3, 2, 6, 2, 4, 5, 2, 4, 3, 6, 2, 4, 3, 5, 2, 4, 6, 2, 4, 3, 5, 2, 4, 6, 2, 4, 3, 5, 2, 4, 6, 2, 4, 3,
];
const LAV_TOP = new Set([8, 19, 30]);
const LAV_BOT = new Set([12, 27]);
const PREVIEW_DISABLED = import.meta.env.VITE_DISABLE_PREVIEW === 'true';
const STATIC_DEMO = import.meta.env.VITE_STATIC_DEMO === 'true';

function makeAdapter(mode: AdapterMode): AnalysisAdapter {
  if (mode === 'demo') return PREVIEW_DISABLED ? createHttpAdapter() : createStaticDemoAdapter();
  if (mode === 'live' || PREVIEW_DISABLED) return createHttpAdapter();
  return createPreviewAdapter(mode);
}

function PixelGlyph({ variant, color = '#9482F6' }: { variant: 'a' | 'b' | 'c' | 'd'; color?: string }) {
  const maps = {
    a: ['10101', '01010', '10101', '01010', '10101'],
    b: ['11011', '10001', '00100', '10001', '11011'],
    c: ['01110', '11011', '10001', '11011', '01110'],
    d: ['10001', '01010', '00100', '01010', '10001'],
  } as const;
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true">
      {maps[variant].map((row, r) =>
        [...row].map((cell, c) =>
          cell === '1' ? <rect key={`${r}-${c}`} x={c * 4} y={r * 4} width="3" height="3" fill={color} /> : null,
        ),
      )}
    </svg>
  );
}

function Stepper({ active }: { active: 1 | 2 | 3 }) {
  const steps = [
    { num: '01', label: '案情陈述' },
    { num: '02', label: '补充核实' },
    { num: '03', label: '调解参考' },
  ] as const;

  return (
    <div className="dj-stepper" aria-label="梳理步骤">
      {steps.map((s, idx) => {
        const n = idx + 1;
        const isDone = n < active;
        const isActive = n === active;
        return (
          <div key={s.num} style={{ display: 'contents' }}>
            <div
              className={`dj-step-item ${isActive ? 'dj-step-item--active' : ''} ${isDone ? 'dj-step-item--done' : ''}`}
            >
              <span className="dj-step-badge">{isDone ? '✓' : s.num}</span>
              <span className="dj-step-label">{s.label}</span>
            </div>
            {idx < steps.length - 1 && (
              <div className={`dj-step-line ${isDone ? 'dj-step-line--active' : ''}`} aria-hidden="true" />
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function App() {
  const [phase, setPhase] = useState<Phase>('welcome');
  const [narrative, setNarrative] = useState('');
  const [adapterMode, setAdapterMode] = useState<AdapterMode>(STATIC_DEMO && !PREVIEW_DISABLED ? 'demo' : 'live');
  const [modal, setModal] = useState<Modal>(null);
  const [waitingSec, setWaitingSec] = useState(0);
  const [questions, setQuestions] = useState<Questions | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string | null>>({});
  const [answerDraft, setAnswerDraft] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<{ message: string; code?: string; retryable: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [exampleGroup, setExampleGroup] = useState(0);
  const [replacement, setReplacement] = useState('');
  const [restartTarget, setRestartTarget] = useState<'welcome' | 'describe' | 'sample'>('describe');
  const adapter = useRef<AnalysisAdapter>(makeAdapter(STATIC_DEMO && !PREVIEW_DISABLED ? 'demo' : 'live'));
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const lock = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const request = useRef<{ taskId: string; payload: AnswerRequest } | null>(null);
  const previousPhase = useRef(phase);

  useEffect(() => {
    if (previousPhase.current !== phase) {
      previousPhase.current = phase;
      requestAnimationFrame(() => document.querySelector<HTMLElement>('main h1')?.focus());
    }
  }, [phase]);

  useEffect(() => () => { controller.current?.abort(); }, []);

  useEffect(() => {
    if (phase !== 'waiting') {
      setWaitingSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setWaitingSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  const openModal = (value: Modal) => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setModal(value);
  };

  const clearTaskState = (keepNarrative = false) => {
    generation.current++;
    controller.current?.abort();
    lock.current = false;
    setBusy(false);
    request.current = null;
    setResult(null);
    setQuestions(null);
    setAnswers({});
    setAnswerDraft('');
    setQuestionIndex(0);
    if (!keepNarrative) setNarrative('');
  };

  const reset = (targetPhase: Phase = 'describe') => {
    clearTaskState(false);
    setError(null);
    setPhase(targetPhase);
    setModal(null);
    adapter.current = makeAdapter(adapterMode);
  };

  const openRestart = (target: 'welcome' | 'describe' | 'sample' = 'describe') => {
    setRestartTarget(target);
    openModal('restart');
  };

  const goHome = () => {
    if (phase === 'questions' || phase === 'waiting') {
      openRestart('welcome');
    } else {
      setError(null);
      setPhase('welcome');
    }
  };

  const goDescribe = () => {
    if (phase === 'questions' || phase === 'waiting') {
      openRestart('describe');
    } else {
      setError(null);
      setPhase('describe');
    }
  };

  const goReport = () => {
    if (!result) return;
    setError(null);
    setPhase('report');
  };

  const accept = (response: Response, answering: boolean) => {
    if (response.status === 'needs_clarification') {
      if (answering || response.questions.length > 2 || response.questions.length === 0) {
        throw new ApiClientError(
          {
            code: 'SERVICE_UNAVAILABLE',
            message: '服务端返回了不符合首版单轮规则的问题，请重新开始。',
            retryable: false,
          },
          502,
        );
      }
      setQuestions(response);
      setQuestionIndex(0);
      setAnswers({});
      setAnswerDraft('');
      request.current = null;
      setPhase('questions');
    } else {
      request.current = null;
      setResult(response);
      setPhase('report');
    }
  };

  const run = async (answering = false, directSample = false) => {
    if (lock.current) return;
    if (!answering && !directSample && !narrative.trim()) {
      setError({ message: '请先填写案件描述。', code: 'INVALID_REQUEST', retryable: false });
      return;
    }
    lock.current = true;
    setBusy(true);
    const id = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setError(null);
    setPhase('waiting');
    try {
      const response = answering && request.current
        ? await adapter.current.answer(request.current.taskId, request.current.payload, abort.signal)
        : directSample
          ? STATIC_DEMO && !PREVIEW_DISABLED
            ? await getStaticDemoDirectReport(250, abort.signal)
            : await createPreviewAdapter('direct', 250).create(
                { narrative: exampleGroups[0]![0]!.text },
                abort.signal,
              )
          : await adapter.current.create({ narrative }, abort.signal);
      if (id !== generation.current) return;
      accept(response, answering);
    } catch (e) {
      if (id !== generation.current || (e instanceof DOMException && e.name === 'AbortError')) return;
      const fault = e as Error & { code?: string; retryable?: boolean };
      if (fault.code === 'TASK_EXPIRED') {
        // 410：清除失效任务，保留用户已填写的原始描述方便重新发起
        clearTaskState(true);
        setError({
          message: fault.message || '当前分析任务已过期或服务已重启，已清除旧任务，请重新提交。',
          code: 'TASK_EXPIRED',
          retryable: false,
        });
        setPhase('describe');
        return;
      }
      setError({
        message: fault.message || '暂时无法完成，请稍后再试。',
        code: fault.code,
        retryable: fault.retryable === true,
      });
      setPhase(answering ? 'questions' : 'describe');
    } finally {
      if (id === generation.current) {
        lock.current = false;
        setBusy(false);
      }
    }
  };

  const submitAnswers = (next: Record<string, string | null>, skip = false) => {
    if (!questions || lock.current) return;
    request.current = {
      taskId: questions.taskId,
      payload: {
        clarificationId: questions.clarificationId,
        answers: skip
          ? []
          : (questions.questions.map((q) => ({ questionId: q.id, answer: next[q.id] ?? null })) as AnswerRequest['answers']),
      },
    };
    void run(true);
  };

  const previousQuestion = () => {
    if (!questions || lock.current || questionIndex <= 0) return;
    const cur = questions.questions[questionIndex]!;
    const prev = questions.questions[questionIndex - 1]!;
    const next = { ...answers, [cur.id]: answerDraft.trim() || null };
    setAnswers(next);
    setQuestionIndex((i) => i - 1);
    setAnswerDraft(next[prev.id] ?? '');
    setError(null);
    requestAnimationFrame(() => document.getElementById('answer')?.focus());
  };

  const advanceQuestion = (unknown = false) => {
    if (!questions || lock.current) return;
    const q = questions.questions[questionIndex]!;
    const next = { ...answers, [q.id]: unknown ? null : answerDraft.trim() || null };
    setAnswers(next);
    if (questionIndex + 1 < questions.questions.length) {
      const nextQ = questions.questions[questionIndex + 1]!;
      setQuestionIndex((i) => i + 1);
      setAnswerDraft(next[nextQ.id] ?? '');
      setError(null);
      requestAnimationFrame(() => document.getElementById('answer')?.focus());
    } else {
      submitAnswers(next);
    }
  };

  const useExample = (text: string) => {
    if (narrative.trim() && narrative !== text) {
      setReplacement(text);
      openModal('replace');
    } else {
      setNarrative(text);
      setError(null);
      document.getElementById('narrative')?.focus();
    }
  };

  const currentQuestion = questions?.questions[questionIndex];

  return (
    <div className="dj-shell">
      <a className="skip-link" href="#main">跳到主要内容</a>

      {/* Full-Width Lavender Top Header */}
      <header className="dj-header">
        <div className="dj-header-inner">
          <button
            className="dj-brand"
            onClick={goHome}
            aria-label="和事佬首页"
          >
            <PixelGlyph variant="c" color="#1C1C1A" />
            <span>和事佬</span>
          </button>

          <nav className="dj-nav" aria-label="主导航">
            <button
              className="dj-nav-item"
              aria-current={phase === 'welcome' ? 'page' : undefined}
              onClick={goHome}
            >
              <span className="dj-nav-num">01</span>
              <span>首页概览</span>
            </button>

            <button
              className="dj-nav-item"
              aria-current={phase === 'describe' || phase === 'questions' || phase === 'waiting' ? 'page' : undefined}
              onClick={goDescribe}
            >
              <span className="dj-nav-num">02</span>
              <span>案情梳理</span>
            </button>

            <button
              className="dj-nav-item"
              aria-current={phase === 'report' ? 'page' : undefined}
              disabled={!result || busy}
              title={result ? '查看本次调解参考报告' : '请先完成案情梳理生成报告'}
              onClick={goReport}
            >
              <span className="dj-nav-num">03</span>
              <span>查看报告</span>
            </button>
          </nav>

          <div className="dj-header-right">
            <button className="dj-help-link" onClick={() => openModal('help')}>
              使用说明
            </button>
            <button
              className="dj-header-cta"
              onClick={() => {
                if (phase === 'report' || phase === 'questions' || phase === 'waiting') {
                  openRestart('describe');
                } else {
                  setError(null);
                  setPhase('describe');
                }
              }}
            >
              {phase === 'report' || phase === 'questions' || phase === 'waiting' ? '新调解' : '开始梳理'}
            </button>
          </div>
        </div>
      </header>

      <main id="main" className="dj-main">
        {/* ================= 01 首页 (Welcome) ================= */}
        {phase === 'welcome' && (
          <div className="dj-grid-wrap">
            <section className="dj-box dj-hero">
              <span className="dj-crosshair dj-crosshair--tl" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--tr" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--bl" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--br" aria-hidden="true" />

              <div>
                <h1 className="dj-hero-title" tabIndex={-1}>
                  让复杂的纠纷
                  <br />
                  变得清晰。
                </h1>
                <p className="dj-hero-subtitle">
                  从当事人的陈述出发，梳理争议焦点并核对依据原文，生成可供讨论的调解参考报告。
                </p>
                <div className="dj-hero-actions">
                  <button className="dj-btn-primary" onClick={() => setPhase('describe')}>
                    开始梳理
                    <ArrowRight size={16} aria-hidden="true" />
                  </button>
                  <button className="dj-btn-secondary" disabled={busy} onClick={() => void run(false, true)}>
                    查看示例报告
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </button>
                </div>
                <p className="dj-hero-note">
                  <span className="dj-lav-sq" aria-hidden="true" />
                  供调解员核对参考，不能代替专业判断。
                </p>
              </div>

              <div className="dj-schematic" aria-hidden="true">
                <span className="dj-crosshair dj-crosshair--tl" />
                <span className="dj-crosshair dj-crosshair--tr" />
                <span className="dj-crosshair dj-crosshair--bl" />
                <span className="dj-crosshair dj-crosshair--br" />

                <div className="dj-sch-cell dj-sch-corner"><PixelGlyph variant="a" /></div>
                <div className="dj-sch-cell dj-sch-label">调解参考生成路径</div>
                <div className="dj-sch-cell dj-sch-corner"><PixelGlyph variant="b" /></div>

                <div className="dj-sch-cell dj-sch-spacer" />
                <div className="dj-sch-cell dj-sch-stage">
                  <div className="dj-sch-flow">
                    <div className="dj-sch-step">
                      <span className="dj-sch-step-num">01</span>
                      <strong>案情陈述</strong>
                      <span>口语描述与要素抽取</span>
                    </div>
                    <ArrowRight size={14} className="dj-sch-arrow" aria-hidden="true" />
                    <div className="dj-sch-step">
                      <span className="dj-sch-step-num">02</span>
                      <strong>规则筛查与核实</strong>
                      <span>高危分流或补问 0–2 题</span>
                    </div>
                    <ArrowRight size={14} className="dj-sch-arrow" aria-hidden="true" />
                    <div className="dj-sch-step">
                      <span className="dj-sch-step-num">03</span>
                      <strong>法条与类案检索</strong>
                      <span>库内原文与依据匹配</span>
                    </div>
                    <ArrowRight size={14} className="dj-sch-arrow" aria-hidden="true" />
                    <div className="dj-sch-step dj-sch-step--final">
                      <span className="dj-sch-step-num">04</span>
                      <strong>调解参考报告</strong>
                      <span>六段方案与协议草案</span>
                    </div>
                  </div>
                </div>
                <div className="dj-sch-cell dj-sch-spacer" />

                <div className="dj-sch-cell dj-sch-corner"><PixelGlyph variant="d" /></div>
                <div className="dj-sch-cell dj-sch-foot">01 陈述 → 02 筛查核实 → 03 检索依据 → 04 调解参考（依次递进）</div>
                <div className="dj-sch-cell dj-sch-corner"><PixelGlyph variant="c" /></div>
              </div>
            </section>

            <section className="dj-box dj-box--stacked dj-motif-box" aria-hidden="true">
              <span className="dj-crosshair dj-crosshair--bl" />
              <span className="dj-crosshair dj-crosshair--br" />
              <svg className="dj-motif-svg" viewBox="0 0 1200 170" preserveAspectRatio="none">
                {BARCODE_WIDTHS.map((w, i) => (
                  <g key={i}>
                    <rect
                      x={i * 32 + 10}
                      y={0}
                      width={w}
                      height={78}
                      fill={LAV_TOP.has(i) ? '#9482F6' : '#1C1C1A'}
                      opacity={LAV_TOP.has(i) ? 0.92 : i % 3 === 0 ? 0.88 : 0.42}
                    />
                    <rect
                      x={i * 32 + (i % 2 === 0 ? 18 : 6)}
                      y={88}
                      width={w}
                      height={82}
                      fill={LAV_BOT.has(i) ? '#9482F6' : '#1C1C1A'}
                      opacity={LAV_BOT.has(i) ? 0.9 : i % 2 === 0 ? 0.85 : 0.38}
                    />
                  </g>
                ))}
                <line x1="165" y1="0" x2="195" y2="78" stroke="#1C1C1A" strokeWidth="2" opacity="0.75" />
                <line x1="968" y1="88" x2="1000" y2="170" stroke="#1C1C1A" strokeWidth="3.5" opacity="0.85" />
              </svg>
            </section>

            <section className="dj-box dj-box--stacked dj-principles">
              <span className="dj-crosshair dj-crosshair--bl" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--br" aria-hidden="true" />
              <div className="dj-principle-cell">
                <h2 className="dj-principle-head">核心约束</h2>
                <p className="dj-principle-desc">克制提问、结构化输出，每条依据都能回到原文。</p>
              </div>
              <div className="dj-principle-cell">
                <div className="dj-principle-num-row">
                  <span className="dj-principle-num">01</span>
                  <span className="dj-principle-unit">轮</span>
                </div>
                <p className="dj-principle-desc">整个任务最多补问一轮</p>
              </div>
              <div className="dj-principle-cell">
                <div className="dj-principle-num-row">
                  <span className="dj-principle-num">0–2</span>
                  <span className="dj-principle-unit">题</span>
                </div>
                <p className="dj-principle-desc">可回答、可跳过，也可选“不知道”</p>
              </div>
              <div className="dj-principle-cell">
                <div className="dj-principle-num-row">
                  <span className="dj-principle-num">06</span>
                  <span className="dj-principle-unit">项</span>
                </div>
                <p className="dj-principle-desc">从案情概括到风险与依据</p>
              </div>
            </section>

            <section className="dj-box dj-box--stacked dj-how-box">
              <span className="dj-crosshair dj-crosshair--bl" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--br" aria-hidden="true" />
              <h2 className="dj-how-title">从零散陈述，到可核对的调解参考。</h2>
              <div className="dj-how-cols">
                <article className="dj-how-col">
                  <PixelGlyph variant="a" />
                  <h3>理清事实与争议焦点</h3>
                  <p>提炼双方陈述、关键金额、待核实材料与核心分歧，一屏掌握案情脉络。</p>
                </article>
                <article className="dj-how-col">
                  <PixelGlyph variant="b" />
                  <h3>最多两题的轻量补问</h3>
                  <p>仅在关键信息缺失时补问一轮；不确定可选“不知道”，也可直接跳过。</p>
                </article>
                <article className="dj-how-col">
                  <PixelGlyph variant="c" />
                  <h3>每条依据都能回看原文</h3>
                  <p>方案、话术与风险提示附带依据编号，点开即可核对引用片段与完整原文。</p>
                </article>
              </div>
            </section>
          </div>
        )}

        {/* ================= 02 案情输入 (Case Input) ================= */}
        {phase === 'describe' && (
          <div className="dj-grid-wrap">
            <section className="dj-box dj-stage-box">
              <span className="dj-crosshair dj-crosshair--tl" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--tr" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--bl" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--br" aria-hidden="true" />

              <div className="dj-stage-inner">
                <button
                  className="dj-back-link"
                  onClick={() => {
                    setPhase('welcome');
                    setError(null);
                  }}
                >
                  <ArrowLeft size={15} aria-hidden="true" />
                  返回首页
                </button>

                <Stepper active={1} />

                <div className="dj-stage-header">
                  <h1 id="narrative-label" className="dj-stage-title" tabIndex={-1}>
                    描述这起纠纷
                  </h1>
                  <p className="dj-stage-subtitle">说说事情经过、双方分歧，以及希望怎样解决。</p>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run();
                  }}
                >
                  <div className={`dj-composer-card ${error ? 'has-error' : ''}`}>
                    <span className="dj-crosshair dj-crosshair--outer-tl" aria-hidden="true" />
                    <span className="dj-crosshair dj-crosshair--outer-tr" aria-hidden="true" />
                    <span className="dj-crosshair dj-crosshair--outer-bl" aria-hidden="true" />
                    <span className="dj-crosshair dj-crosshair--outer-br" aria-hidden="true" />

                    <textarea
                      id="narrative"
                      className="dj-composer-textarea"
                      aria-labelledby="narrative-label"
                      aria-describedby="privacy-note"
                      value={narrative}
                      onChange={(e) => {
                        setNarrative(e.target.value);
                        setError(null);
                      }}
                      maxLength={12000}
                      placeholder="说说发生了什么、双方有哪些分歧，以及希望怎样解决……&#10;&#10;例如：楼上近期装修后，我家客厅墙面出现水迹。双方对漏水来源说法不一，也没有一起查看过现场。我希望先查明原因，再商量维修安排。"
                    />
                    <div className="dj-composer-bar">
                      <span id="privacy-note" className="dj-hint-dot">
                        <span className="dj-dot-lav" aria-hidden="true" />
                        {adapterMode === 'live'
                          ? '请使用虚构或脱敏案情'
                          : adapterMode === 'demo'
                            ? '静态互动演示（点选下方示例或输入关键词，内置真实发布包响应）'
                            : '当前为本地模拟演示'}
                      </span>
                      <div className="dj-composer-actions">
                        {narrative && (
                          <button
                            type="button"
                            className="dj-btn-secondary dj-btn-sm"
                            disabled={busy}
                            onClick={() => {
                              setNarrative('');
                              setError(null);
                            }}
                          >
                            清空
                          </button>
                        )}
                        <button type="submit" className="dj-btn-primary dj-btn-sm" disabled={busy}>
                          开始分析
                          <ArrowRight size={15} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                  {error && (
                    <div className="dj-form-error" role="alert">
                      <span>{error.message}</span>
                    </div>
                  )}
                </form>

                <div className="dj-examples-row">
                  <div className="dj-examples-chips">
                    {exampleGroups[exampleGroup]!.map((item) => (
                      <button key={item.title} className="dj-chip-pill" onClick={() => useExample(item.text)}>
                        <span>{item.title}</span>
                        <ArrowRight size={13} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                  <button
                    className="dj-ghost-btn"
                    onClick={() => setExampleGroup((i) => (i + 1) % exampleGroups.length)}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    换一组示例
                  </button>
                </div>

                <p className="dj-session-note">描述仅保留在本次页面中，刷新或关闭后需要重新填写。</p>
              </div>
            </section>
          </div>
        )}

        {/* ================= 03 补问确认 (Questions) ================= */}
        {phase === 'questions' && currentQuestion && questions && (
          <div className="dj-grid-wrap">
            <section className="dj-box dj-stage-box">
              <span className="dj-crosshair dj-crosshair--tl" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--tr" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--bl" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--br" aria-hidden="true" />

              <div className="dj-stage-inner">
                <button className="dj-back-link" onClick={() => openModal('review')}>
                  查看已填内容
                  <ArrowUpRight size={14} aria-hidden="true" />
                </button>

                <Stepper active={2} />

                <div className="dj-question-card">
                  <span className="dj-crosshair dj-crosshair--outer-tl" aria-hidden="true" />
                  <span className="dj-crosshair dj-crosshair--outer-tr" aria-hidden="true" />
                  <span className="dj-crosshair dj-crosshair--outer-bl" aria-hidden="true" />
                  <span className="dj-crosshair dj-crosshair--outer-br" aria-hidden="true" />

                  <div className="dj-q-top">
                    <span className="dj-q-pill">
                      {questionIndex + 1} / {questions.questions.length}
                    </span>
                  </div>

                  {questions.caseSummary && (
                    <div className="dj-case-summary">
                      <strong>案情梳理</strong>
                      <span>{questions.caseSummary}</span>
                    </div>
                  )}

                  <h1 id="question-label" className="dj-q-title" tabIndex={-1}>
                    {currentQuestion.text
                      .replace(/[（(]?(?:RULE|LAW|CASE|GUIDE|TPL)-[A-Za-z0-9_-]+(?:[、，,/\s和及与]*(?:RULE|LAW|CASE|GUIDE|TPL)-[A-Za-z0-9_-]+)*[）)]?/g, '')
                      .trim()}
                  </h1>
                  <p id="question-reason" className="dj-q-reason">
                    {currentQuestion.reason
                      .replace(/[（(]?(?:RULE|LAW|CASE|GUIDE|TPL)-[A-Za-z0-9_-]+(?:[、，,/\s和及与]*(?:RULE|LAW|CASE|GUIDE|TPL)-[A-Za-z0-9_-]+)*[）)]?/g, '')
                      .trim()}
                  </p>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      advanceQuestion();
                    }}
                  >
                    <textarea
                      id="answer"
                      className="dj-q-input"
                      aria-labelledby="question-label"
                      aria-describedby="question-reason"
                      value={answerDraft}
                      maxLength={3000}
                      disabled={busy}
                      onChange={(e) => setAnswerDraft(e.target.value)}
                      placeholder="填写你了解的情况"
                    />
                    {error && (
                      <div className="dj-form-error" role="alert">
                        <span>{error.message}</span>
                        <div className="dj-composer-actions">
                          {error.retryable && request.current && (
                            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run(true)}>
                              重试本次提交
                            </Button>
                          )}
                          {!error.retryable && (
                            <Button type="button" variant="outline" size="sm" onClick={() => reset('describe')}>
                              重新开始
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                    <div className="dj-q-actions">
                      <div className="dj-composer-actions">
                        {questionIndex > 0 && (
                          <button
                            type="button"
                            className="dj-btn-secondary dj-btn-sm"
                            disabled={busy}
                            onClick={previousQuestion}
                          >
                            <ArrowLeft size={14} aria-hidden="true" />
                            修改上一题
                          </button>
                        )}
                        <button
                          type="button"
                          className="dj-ghost-btn"
                          disabled={busy}
                          onClick={() => submitAnswers(answers, true)}
                        >
                          跳过补充
                        </button>
                      </div>

                      <div className="dj-q-actions-right">
                        <button
                          type="button"
                          className="dj-btn-secondary dj-btn-sm"
                          disabled={busy}
                          onClick={() => advanceQuestion(true)}
                        >
                          不知道
                        </button>
                        <button type="submit" className="dj-btn-primary dj-btn-sm" disabled={busy}>
                          {questionIndex + 1 < questions.questions.length ? '确认并继续' : '提交补充'}
                          <ArrowRight size={15} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </form>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ================= 04 整理等待 (Waiting - Honest F1 State) ================= */}
        {phase === 'waiting' && (
          <div className="dj-grid-wrap">
            <section className="dj-box dj-waiting-box" aria-live="polite" aria-busy="true">
              <span className="dj-crosshair dj-crosshair--tl" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--tr" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--bl" aria-hidden="true" />
              <span className="dj-crosshair dj-crosshair--br" aria-hidden="true" />

              <div className="dj-waiting-card">
                <span className="dj-crosshair dj-crosshair--outer-tl" aria-hidden="true" />
                <span className="dj-crosshair dj-crosshair--outer-tr" aria-hidden="true" />
                <span className="dj-crosshair dj-crosshair--outer-bl" aria-hidden="true" />
                <span className="dj-crosshair dj-crosshair--outer-br" aria-hidden="true" />

                <div className="dj-waiting-badge">
                  <LoaderCircle size={22} aria-hidden="true" />
                </div>
                <h1 className="dj-stage-title" style={{ fontSize: '2rem' }} tabIndex={-1}>
                  正在整理调解参考
                </h1>
                <p className="dj-stage-subtitle" style={{ marginTop: 0 }}>
                  {waitingSec < 4
                    ? '正在识别纠纷类型并筛查高危规则'
                    : waitingSec < 10
                      ? '正在检索现行法条原文与同类调解案例'
                      : '正在核验引用编号并生成六段式调解参考'}
                  {`（已用时 ${waitingSec} 秒，通常需 10–20 秒）`}
                </p>

                <div className="dj-waiting-steps" aria-label="生成进度">
                  <div className={`dj-waiting-step ${waitingSec >= 0 ? 'is-active' : ''} ${waitingSec >= 4 ? 'is-done' : ''}`}>
                    <span className="dj-waiting-dot">{waitingSec >= 4 ? '✓' : '1'}</span>
                    <span>案情识别与规则筛查</span>
                  </div>
                  <div className={`dj-waiting-step ${waitingSec >= 4 ? 'is-active' : ''} ${waitingSec >= 10 ? 'is-done' : ''}`}>
                    <span className="dj-waiting-dot">{waitingSec >= 10 ? '✓' : '2'}</span>
                    <span>法条与类案原文检索</span>
                  </div>
                  <div className={`dj-waiting-step ${waitingSec >= 10 ? 'is-active' : ''}`}>
                    <span className="dj-waiting-dot">3</span>
                    <span>引用核验与报告成文</span>
                  </div>
                </div>

                <div className="dj-composer-actions">
                  <button className="dj-btn-secondary dj-btn-sm" onClick={() => openModal('review')}>
                    回看已填内容
                  </button>
                  <button className="dj-btn-secondary dj-btn-sm" onClick={() => openRestart('describe')}>
                    重新开始
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ================= 05 报告页 (Report Workspace) ================= */}
        {phase === 'report' && result && (
          <ReportWorkspace response={result} onRestart={() => openRestart('describe')} />
        )}
      </main>

      {/* Clean Light Architectural Footer */}
      <footer className="dj-footer">
        <div className="dj-footer-box">
          <span className="dj-crosshair dj-crosshair--tl" aria-hidden="true" />
          <span className="dj-crosshair dj-crosshair--tr" aria-hidden="true" />
          <span className="dj-crosshair dj-crosshair--bl" aria-hidden="true" />
          <span className="dj-crosshair dj-crosshair--br" aria-hidden="true" />

          <div className="dj-footer-top">
            <div>
              <div className="dj-footer-brand">
                <PixelGlyph variant="c" />
                <span>和事佬</span>
              </div>
              <p className="dj-footer-desc">
                面向基层调解场景的智能辅助工作台，供调解员核对参考。
              </p>
            </div>

            <div className="dj-footer-cols">
              <div className="dj-footer-col">
                <h3>页面</h3>
                <ul>
                  <li>
                    <button onClick={goHome}>
                      首页概览
                    </button>
                  </li>
                  <li>
                    <button onClick={goDescribe}>
                      案情梳理
                    </button>
                  </li>
                  <li>
                    <button disabled={!result || busy} title={result ? '查看本次调解参考报告' : '请先完成案情梳理生成报告'} onClick={goReport}>查看报告</button>
                  </li>
                </ul>
              </div>

              <div className="dj-footer-col">
                <h3>边界</h3>
                <ul>
                  <li>
                    <button onClick={() => openModal('help')}>使用说明</button>
                  </li>
                  {!PREVIEW_DISABLED && (
                    <li>
                      <button onClick={() => openModal('preview')}>
                        {adapterMode === 'live'
                          ? '服务状态：在线分析'
                          : adapterMode === 'demo'
                            ? '服务状态：静态互动演示'
                            : '服务状态：本地演示'}
                      </button>
                    </li>
                  )}
                </ul>
              </div>
            </div>
          </div>

          <div className="dj-footer-bottom">
            <span>和事佬 · 请仅使用虚构或脱敏案情</span>
            <span>不保留历史案件 · 不能代替专业判断</span>
          </div>
        </div>
      </footer>

      <Dialog open={modal !== null} onOpenChange={(open) => { if (!open) setModal(null); }}>
        <DialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (returnFocus.current?.isConnected) returnFocus.current.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {
                ({
                  help: '使用说明',
                  preview: '切换服务连接模式',
                  restart: '开始新的调解？',
                  replace: '替换当前描述？',
                  review: '本次已填内容',
                } as const)[modal ?? 'help']
              }
            </DialogTitle>
            <DialogDescription>
              {modal === 'preview'
                ? STATIC_DEMO
                  ? '当前为 GitHub Pages 纯前端静态演示模式（内置真实发布包典型案情响应）；也可切换边界测试场景。'
                  : '默认连接真实服务端（/api/analysis）；仅在测试界面边界时可切换固定模拟场景。'
                : modal === 'restart'
                  ? '当前案情、回答和报告将从页面中清除。'
                  : modal === 'replace'
                    ? '示例将替换你已填写的描述。'
                    : modal === 'review'
                      ? '本次内容只在当前页面保留（只读回看）。'
                      : '面向基层调解员的调解参考工具。'}
            </DialogDescription>
          </DialogHeader>

          {modal === 'help' && (
            <div className="dj-help-copy">
              <p>填写案情后，按需要补充最多两项情况，再查看报告及其依据。仍需核实的事项会保留在结果中。</p>
              <p>请勿填写真实姓名、身份证号、联系方式等可识别信息。本页面不保留历史案件，刷新即清空。</p>
            </div>
          )}

          {modal === 'preview' && !PREVIEW_DISABLED && (
            <div className="dj-dialog-list">
              {!STATIC_DEMO && (
                <button
                  className="dj-dialog-option"
                  aria-pressed={adapterMode === 'live'}
                  onClick={() => {
                    setAdapterMode('live');
                    adapter.current = makeAdapter('live');
                    clearTaskState(true);
                    setError(null);
                    setPhase('describe');
                    setModal(null);
                  }}
                >
                  <span>实时后端服务（/api/analysis）</span>
                  {adapterMode === 'live' && <Check size={17} aria-hidden="true" />}
                </button>
              )}
              <button
                className="dj-dialog-option"
                aria-pressed={adapterMode === 'demo'}
                onClick={() => {
                  setAdapterMode('demo');
                  adapter.current = makeAdapter('demo');
                  clearTaskState(true);
                  setError(null);
                  setPhase('describe');
                  setModal(null);
                }}
              >
                <span>静态互动演示 · 精选真实案例回放（无需后端）</span>
                {adapterMode === 'demo' && <Check size={17} aria-hidden="true" />}
              </button>
              {previewScenarios.map((item) => (
                <button
                  key={item.id}
                  className="dj-dialog-option"
                  aria-pressed={adapterMode === item.id}
                  onClick={() => {
                    setAdapterMode(item.id);
                    adapter.current = makeAdapter(item.id);
                    clearTaskState(true);
                    setError(null);
                    setPhase('describe');
                    setModal(null);
                  }}
                >
                  <span>本地模拟 · {item.label}</span>
                  {adapterMode === item.id && <Check size={17} aria-hidden="true" />}
                </button>
              ))}
            </div>
          )}

          {modal === 'review' && (
            <div className="dj-review-copy">
              <h3>案件描述</h3>
              <p>{narrative || '未填写，当前查看固定示例。'}</p>
              {questions?.caseSummary && (
                <>
                  <h3>案情梳理</h3>
                  <p>{questions.caseSummary}</p>
                </>
              )}
              {questions?.questions.map((q, i) => (
                <div key={q.id}>
                  <h3>{q.text}</h3>
                  <p>{i === questionIndex && answerDraft ? answerDraft : (answers[q.id] ?? '未补充')}</p>
                </div>
              ))}
            </div>
          )}

          {(modal === 'restart' || modal === 'replace') && (
            <div className="dj-dialog-actions">
              <Button variant="outline" onClick={() => setModal(null)}>
                保留当前内容
              </Button>
              <Button
                onClick={() => {
                  if (modal === 'restart') {
                    if (restartTarget === 'sample') {
                      reset('describe');
                      void run(false, true);
                    } else {
                      reset(restartTarget);
                    }
                  } else {
                    setNarrative(replacement);
                    setError(null);
                    setModal(null);
                  }
                }}
              >
                {modal === 'restart' ? '开始新调解' : '使用这个示例'}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
