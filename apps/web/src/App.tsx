import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, FileText, HelpCircle, LoaderCircle, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { Button } from './components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './components/ui/dialog';
import { createPreviewAdapter, previewScenarios, type PreviewScenario } from './lib/preview';
import { exampleGroups } from './lib/examples';
import type { Response, AnswerRequest } from './types/api';
import { ReportWorkspace } from './components/ReportWorkspace';

type Phase = 'welcome' | 'describe' | 'questions' | 'waiting' | 'report';
type Questions = Extract<Response, { status: 'needs_clarification' }>;
type Result = Exclude<Response, { status: 'needs_clarification' }>;
type Modal = 'help' | 'preview' | 'restart' | 'replace' | 'review' | null;

export default function App() {
  const [phase, setPhase] = useState<Phase>('welcome');
  const [narrative, setNarrative] = useState('');
  const [scenario, setScenario] = useState<PreviewScenario>('standard');
  const [modal, setModal] = useState<Modal>(null);
  const [questions, setQuestions] = useState<Questions | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string | null>>({});
  const [answerDraft, setAnswerDraft] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<{ message: string; retryable: boolean } | null>(null);
  const [exampleGroup, setExampleGroup] = useState(0);
  const [replacement, setReplacement] = useState('');
  const adapter = useRef(createPreviewAdapter());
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

  const openModal = (value: Modal) => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setModal(value);
  };
  const reset = () => {
    generation.current++;
    controller.current?.abort();
    lock.current = false;
    request.current = null;
    setResult(null); setQuestions(null); setAnswers({}); setAnswerDraft(''); setError(null);
    setNarrative(''); setQuestionIndex(0); setPhase('describe'); setModal(null);
    adapter.current = createPreviewAdapter(scenario);
  };
  const accept = (response: Response, answering: boolean) => {
    if (response.status === 'needs_clarification') {
      if (answering || response.questions.length > 2 || response.questions.length === 0) {
        throw new Error('返回的问题不符合本轮流程，请重新开始。');
      }
      setQuestions(response); setQuestionIndex(0); setAnswers({}); setAnswerDraft(''); setPhase('questions');
    } else {
      setResult(response); setPhase('report');
    }
  };
  const run = async (answering = false, direct = false) => {
    if (lock.current) return;
    if (!answering && !direct && !narrative.trim()) { setError({ message: '请先填写案件描述。', retryable: false }); return; }
    lock.current = true;
    const id = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController(); controller.current = abort;
    setError(null); setPhase('waiting');
    try {
      const response = answering && request.current
        ? await adapter.current.answer(request.current.taskId, request.current.payload, abort.signal)
        : await (direct ? createPreviewAdapter('direct') : adapter.current).create({ narrative: direct ? exampleGroups[0]![0]!.text : narrative }, abort.signal);
      if (id !== generation.current) return;
      accept(response, answering);
    } catch (e) {
      if (id !== generation.current || (e instanceof DOMException && e.name === 'AbortError')) return;
      const fault = e as Error & { retryable?: boolean };
      setError({ message: fault.message || '暂时无法完成，请稍后再试。', retryable: fault.retryable === true });
      setPhase(answering ? 'questions' : 'describe');
    } finally {
      if (id === generation.current) lock.current = false;
    }
  };
  const submitAnswers = (next: Record<string, string | null>, skip = false) => {
    if (!questions) return;
    request.current = { taskId: questions.taskId, payload: { clarificationId: questions.clarificationId,
      answers: skip ? [] : questions.questions.map(q => ({ questionId: q.id, answer: next[q.id] ?? null })) as AnswerRequest['answers'] } };
    void run(true);
  };
  const advanceQuestion = (unknown = false) => {
    if (!questions) return;
    const q = questions.questions[questionIndex]!;
    const next = { ...answers, [q.id]: unknown ? null : answerDraft.trim() || null };
    setAnswers(next);
    if (questionIndex + 1 < questions.questions.length) {
      setQuestionIndex(i => i + 1); setAnswerDraft('');
      requestAnimationFrame(() => document.getElementById('answer')?.focus());
    } else submitAnswers(next);
  };
  const useExample = (text: string) => {
    if (narrative.trim() && narrative !== text) { setReplacement(text); openModal('replace'); }
    else { setNarrative(text); setError(null); document.getElementById('narrative')?.focus(); }
  };
  const currentQuestion = questions?.questions[questionIndex];

  return <div className={`app app-${phase}`}>
    <a className="skip-link" href="#main">跳到主要内容</a>
    <header className="app-header wrap">
      <button className="brand" onClick={() => {
        if (phase === 'describe' || phase === 'welcome') { setPhase('welcome'); setError(null); }
        else openModal('restart');
      }} aria-label="调解助手首页"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>调解助手</span></button>
      <div className="header-actions">
        <button className="preview-toggle" aria-haspopup="dialog" aria-expanded={modal === 'preview'} onClick={() => openModal('preview')}><span className="status-dot" />交互演示<SlidersHorizontal size={14} aria-hidden="true" /></button>
        <button className="help-button" aria-label="使用说明" onClick={() => openModal('help')}><HelpCircle size={20} aria-hidden="true" /></button>
      </div>
    </header>

    <main id="main">
      {phase === 'welcome' && <section className="welcome wrap" data-enter>
        <div className="welcome-copy">
          <h1 tabIndex={-1}>调解之前，<br />先理清案情。</h1>
          <p className="welcome-intro">从当事人的陈述出发，梳理争议、核对依据，形成可供讨论的调解参考。</p>
          <Button className="start-button" onClick={() => setPhase('describe')}>开始梳理<ArrowRight size={18} aria-hidden="true" /></Button>
          <p className="welcome-note">供调解员核对参考，不能代替专业判断。</p>
        </div>
        <button className="sample-paper" onClick={() => void run(false, true)} aria-label="查看示例报告">
          <div className="paper-top"><span>调解参考报告</span><FileText size={18} aria-hidden="true" /></div>
          <strong className="paper-title">一起房屋渗水纠纷</strong>
          <p>双方对渗水来源和维修安排存在分歧，愿意先共同查看，再逐项协商。</p>
          <div className="paper-rule" />
          <div className="paper-row"><span>01</span><div><strong>先理清争议</strong><p>渗水来源 · 维修范围 · 后续安排</p></div></div>
          <div className="paper-row"><span>02</span><div><strong>再核对材料</strong><p>现场记录 · 双方陈述 · 相关凭证</p></div></div>
          <div className="paper-bottom"><span>查看示例报告</span><ArrowRight size={18} aria-hidden="true" /></div>
        </button>
      </section>}

      {phase === 'describe' && <section className="input-page stage-page" data-enter>
        <button className="back-link" onClick={() => { setPhase('welcome'); setError(null); }}><ArrowLeft size={16} aria-hidden="true" />返回</button>
        <h1 id="narrative-label" tabIndex={-1}>描述这起纠纷</h1>
        <form onSubmit={e => { e.preventDefault(); void run(); }}>
          <div className={`narrative-box ${error ? 'has-error' : ''}`}>
            <textarea id="narrative" aria-labelledby="narrative-label" aria-describedby="privacy-note" value={narrative}
              onChange={e => { setNarrative(e.target.value); setError(null); }} maxLength={12000}
              placeholder="说说发生了什么、双方有哪些分歧，以及希望怎样解决。" />
            <div className="input-bottom"><span id="privacy-note">请使用虚构或脱敏案情。</span><Button type="submit">继续<ArrowRight size={17} aria-hidden="true" /></Button></div>
          </div>
          {error && <p className="form-error" role="alert">{error.message}</p>}
        </form>
        <div className="examples"><div className="example-options">{exampleGroups[exampleGroup]!.map(item =>
          <button key={item.title} onClick={() => useExample(item.text)}>{item.title}<ArrowRight size={14} aria-hidden="true" /></button>)}</div>
          <button className="change-examples" onClick={() => setExampleGroup(i => (i + 1) % exampleGroups.length)}><RotateCcw size={14} aria-hidden="true" />换一组</button>
        </div>
        <p className="session-note">描述仅保留在本次页面中，刷新或关闭后需要重新填写。</p>
      </section>}

      {phase === 'questions' && currentQuestion && <section className="question-page stage-page" data-enter>
        <div className="question-top"><span>{questionIndex + 1} / {questions!.questions.length}</span><button onClick={() => openModal('review')}>查看已填内容</button></div>
        <h1 id="question-label" tabIndex={-1}>{currentQuestion.text}</h1>
        <p id="question-reason" className="question-reason">{currentQuestion.reason}</p>
        <form onSubmit={e => { e.preventDefault(); advanceQuestion(); }}>
          <textarea className="answer-input" id="answer" aria-labelledby="question-label" aria-describedby="question-reason" value={answerDraft} maxLength={3000} onChange={e => setAnswerDraft(e.target.value)} placeholder="填写你了解的情况" />
          {error && <div className="form-error" role="alert"><p>{error.message}</p>{error.retryable && <Button variant="outline" onClick={() => void run(true)}>重试本次提交</Button>}</div>}
          <div className="question-actions"><Button variant="outline" onClick={() => advanceQuestion(true)}>不知道</Button>
            <Button type="submit">{questionIndex + 1 < questions!.questions.length ? '确认并继续' : '提交补充'}<ArrowRight size={17} aria-hidden="true" /></Button></div>
        </form>
        <button className="text-button skip-questions" onClick={() => submitAnswers(answers, true)}>跳过补充</button>
      </section>}

      {phase === 'waiting' && <section className="waiting-page" aria-live="polite" aria-busy="true">
        <div className="waiting-symbol"><LoaderCircle size={26} aria-hidden="true" /></div>
        <h1 tabIndex={-1}>正在整理调解参考</h1>
        <button className="text-button" onClick={() => openModal('review')}>回看已填内容</button>
        <button className="back-link waiting-restart" onClick={() => openModal('restart')}>重新开始</button>
      </section>}

      {phase === 'report' && result && <ReportWorkspace response={result} onRestart={() => openModal('restart')} />}
    </main>

    <Dialog open={modal !== null} onOpenChange={open => { if (!open) setModal(null); }}>
      <DialogContent onCloseAutoFocus={e => { e.preventDefault(); if (returnFocus.current?.isConnected) returnFocus.current.focus(); }}>
        <DialogHeader><DialogTitle>{({ help: '使用说明', preview: '交互演示', restart: '开始新的调解？', replace: '替换当前描述？', review: '本次已填内容' } as const)[modal ?? 'help']}</DialogTitle>
          <DialogDescription>{modal === 'preview' ? '当前使用固定模拟响应，未调用真实模型。可以切换场景查看界面状态。'
            : modal === 'restart' ? '当前案情、回答和报告将从页面中清除。'
            : modal === 'replace' ? '示例将替换你已填写的描述。'
            : modal === 'review' ? '本次内容只在当前页面保留。' : '面向基层调解员的调解参考工具。'}</DialogDescription></DialogHeader>
        {modal === 'help' && <div className="help-copy"><p>填写案情后，按需要补充最多两项情况，再查看报告及其依据。仍需核实的事项会保留在结果中。</p><p>请勿填写真实姓名、联系方式等可识别信息。正式接入模型后，提交内容将经服务端发送至模型服务方。</p><p>当前为交互演示，显示固定虚构样例，不能用于处理实际案件。</p></div>}
        {modal === 'preview' && <div className="scenario-list">{previewScenarios.map(item => <button key={item.id} aria-pressed={scenario === item.id} onClick={() => {
          setScenario(item.id); adapter.current = createPreviewAdapter(item.id); generation.current++; controller.current?.abort(); lock.current = false;
          setQuestions(null); setResult(null); setError(null); setAnswers({}); setAnswerDraft(''); request.current = null; setPhase('describe'); setModal(null);
        }}><span>{item.label}</span>{scenario === item.id && <Check size={17} aria-hidden="true" />}</button>)}</div>}
        {modal === 'review' && <div className="review-copy"><h3>案件描述</h3><p>{narrative || '未填写，当前查看固定示例。'}</p>{questions?.caseSummary && <><h3>案情概括</h3><p>{questions.caseSummary}</p></>}{questions?.questions.map((q, i) => <div key={q.id}><h3>{q.text}</h3><p>{i === questionIndex && answerDraft ? answerDraft : (answers[q.id] ?? '未补充')}</p></div>)}</div>}
        {(modal === 'restart' || modal === 'replace') && <div className="dialog-actions"><Button variant="outline" onClick={() => setModal(null)}>保留当前内容</Button><Button onClick={() => {
          if (modal === 'restart') reset(); else { setNarrative(replacement); setError(null); setModal(null); }
        }}>{modal === 'restart' ? '开始新调解' : '使用这个示例'}</Button></div>}
      </DialogContent>
    </Dialog>
  </div>;
}
