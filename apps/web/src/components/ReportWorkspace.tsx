import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Printer, Plus, X, ExternalLink, ArrowUpRight } from 'lucide-react';
import type { Citation } from '../types/api';
import { Button } from './ui/button';
import { allowsSettlement, citationKindLabels, citationMetadataEntries, evidenceStatusLabels,
  formatReport, getReportStatusLabel, safeSourceUrl, type ReportResponse } from '../lib/report-format';
import './ReportWorkspace.css';

const sections = [
  { id: 'overview', label: '案情概括' }, { id: 'issues', label: '争议焦点' },
  { id: 'options', label: '调解方案' }, { id: 'talking', label: '沟通建议' },
  { id: 'agreement', label: '协议草案' }, { id: 'references', label: '风险与依据' },
] as const;
type Section = typeof sections[number]['id'];

export function ReportWorkspace({ response, onRestart }: { response: ReportResponse; onRestart: () => void }) {
  const [active, setActive] = useState<Section>('overview');
  const [citation, setCitation] = useState<Citation | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const report = response.report;
  const canSettle = allowsSettlement(response);
  const available = sections.filter(s => canSettle || (s.id !== 'options' && s.id !== 'agreement'));
  const current = available.find(s => s.id === active) ?? available[0]!;
  const fullText = formatReport(response);

  useEffect(() => {
    if (citation && !dialog.current?.open) dialog.current?.showModal();
  }, [citation]);
  const closeCitation = () => { dialog.current?.close(); setCitation(null); opener.current?.focus(); };
  const viewCitation = (item: Citation, trigger?: HTMLElement) => {
    opener.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setCitation(item);
  };
  const references = (ids: string[]) => <span className="rw-inline-citations">{ids.map(id => {
    const index = report.citations.findIndex(c => c.id === id);
    const item = report.citations[index];
    return item ? <button key={id} className="rw-citation-button" onClick={event => viewCitation(item, event.currentTarget)}
      aria-label={`查看依据${index + 1}：${item.title}`}>[{index + 1}]</button> : null;
  })}</span>;
  const copy = async () => {
    try { await navigator.clipboard.writeText(fullText); setCopied(true); setCopyError(''); }
    catch { setCopied(false); setCopyError('当前浏览器未允许复制，请使用打印保存完整报告。'); }
  };

  return <div className="report-workspace">
    <div className="rw-screen">
      <div className="rw-heading"><h1 tabIndex={-1}>调解参考报告</h1><div className="rw-actions">
        <Button variant="outline" size="sm" onClick={() => void copy()}>{copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}{copied ? '已复制' : '复制报告'}</Button>
        <Button variant="outline" size="sm" onClick={() => window.print()}><Printer size={16} aria-hidden="true" />打印</Button>
        <Button variant="ghost" size="sm" onClick={onRestart}><Plus size={16} aria-hidden="true" />新调解</Button>
      </div></div>
      <p className="rw-copy-feedback" role="status">{copyError || (copied ? '已复制完整报告，包含全部内容和参考依据。' : '')}</p>
      {response.status !== 'completed' && <div className={`rw-status rw-status-${response.status}`} role="alert">
        <strong>{getReportStatusLabel(response)}</strong>
        {report.notices.map((n, i) => <p key={i}>{n.text}{references(n.citationIds)}</p>)}
      </div>}
      <div className="rw-layout">
        <aside className="rw-sidebar"><nav aria-label="报告目录">{available.map(s => <button key={s.id}
          aria-current={current.id === s.id ? 'page' : undefined} onClick={() => setActive(s.id)}>
          {s.label}
        </button>)}</nav></aside>
        <label className="rw-mobile-nav"><span className="sr-only">选择报告内容</span><select value={current.id} onChange={e => setActive(e.target.value as Section)}>{available.map(s => <option value={s.id} key={s.id}>{s.label}</option>)}</select></label>
        <article className="rw-paper" aria-label={current.label}>
          <h2>{current.label}</h2>
          {current.id === 'overview' && <>
            <p className="rw-summary">{report.summary}</p>
            {report.caseProfile.disputeType && <p className="rw-dispute-type">{report.caseProfile.disputeType}</p>}
            {(report.caseProfile.parties.length > 0 || report.caseProfile.amounts.length > 0) && <dl className="rw-facts-grid">
              {report.caseProfile.parties.map((p, i) => <div key={'p' + i}><dt>{p.role}</dt><dd>{p.name || '未提供称呼'}</dd></div>)}
              {report.caseProfile.amounts.map((a, i) => <div key={'a' + i}><dt>{a.label}</dt><dd>{a.value}</dd></div>)}
            </dl>}
            {report.caseProfile.facts.length > 0 && <section className="rw-subsection"><h3>事实与材料</h3><ul className="rw-fact-list">{report.caseProfile.facts.map((f, i) => <li key={i}><p>{f.text}</p><span>{evidenceStatusLabels[f.evidenceStatus]}</span>{f.needMaterial && <p className="rw-secondary">{f.needMaterial}</p>}</li>)}</ul></section>}
            {report.importantUnknowns.length > 0 && <section className="rw-subsection"><h3>调解前须确认</h3>{report.importantUnknowns.map((u, i) => <div className="rw-unknown" key={i}><h4>{u.item}</h4><p>{u.whyItMatters}</p><p className="rw-secondary">{u.howToObtain}</p></div>)}</section>}
            {(report.keyDeadlines?.length ?? 0) > 0 && <section className="rw-subsection"><h3>关键时限</h3>{report.keyDeadlines!.map((d, i) => <p key={i}>{d.label}：{d.when}</p>)}</section>}
            {!canSettle && report.fallback && <section className="rw-subsection"><h3>后续处置</h3><p>{report.fallback}</p></section>}
          </>}
          {current.id === 'issues' && (report.issues.length ? report.issues.map((issue, i) => <section className="rw-item" key={i}><h3>{issue.title}</h3><p>{issue.analysis}{references(issue.citationIds)}</p></section>) : <p className="rw-empty">本次未提供争议焦点分析。</p>)}
          {current.id === 'options' && canSettle && <>
            {(report.negotiation.claim || report.negotiation.likelyDefense || report.negotiation.settlableRange) && <dl className="rw-negotiation">
              {report.negotiation.claim && <><dt>申请人诉求</dt><dd>{report.negotiation.claim}</dd></>}
              {report.negotiation.likelyDefense && <><dt>对方可能抗辩</dt><dd>{report.negotiation.likelyDefense}</dd></>}
              {report.negotiation.settlableRange && <><dt>可谈区间</dt><dd>{report.negotiation.settlableRange}</dd></>}
            </dl>}
            {report.options.length ? report.options.map((option, i) => <section className="rw-item" key={i}><h3>{option.title}</h3><p>{option.content}{references(option.citationIds)}</p>{option.conditions && <p className="rw-secondary">适用前提：{option.conditions}</p>}</section>) : <p className="rw-empty">本次未提供调解方案。</p>}
            {report.fallback && <section className="rw-subsection"><h3>后续处置</h3><p>{report.fallback}</p></section>}
          </>}
          {current.id === 'talking' && (report.talkingPoints.length ? <ol className="rw-talking">{report.talkingPoints.map((p, i) => <li key={i}>{p}</li>)}</ol> : <p className="rw-empty">本次未提供沟通建议。</p>)}
          {current.id === 'agreement' && canSettle && <>{report.agreementOption && <p className="rw-secondary">基于方案：{report.agreementOption}</p>}{report.agreementDraft?.trim() ? <div className="rw-agreement">{report.agreementDraft}</div> : <p className="rw-empty">本次未提供协议草案。</p>}</>}
          {current.id === 'references' && <>
            {report.notices.length ? <div className="rw-notices">{report.notices.map((n, i) => <div key={i} className={`rw-notice rw-notice-${n.level}`}><p>{n.text}{references(n.citationIds)}</p></div>)}</div> : <p className="rw-empty">本次未列出其他风险提示。</p>}
            <section className="rw-subsection"><h3>参考依据</h3>{report.citations.length ? <ol className="rw-source-list">{report.citations.map((c, i) => <li key={c.id}><button onClick={event => viewCitation(c, event.currentTarget)}><span className="rw-source-number">[{i + 1}]</span><span><strong>{c.title}</strong><span className="rw-secondary">{citationKindLabels[c.kind]} · {c.locator}</span>{c.referenceNote && <span className="rw-reference-note">{c.referenceNote}</span>}</span><ArrowUpRight size={17} aria-hidden="true" /></button></li>)}</ol> : <p className="rw-empty">本次未提供参考依据。</p>}</section>
          </>}
        </article>
      </div>
      <dialog ref={dialog} className="rw-citation-dialog" aria-labelledby="citation-title" onCancel={e => { e.preventDefault(); closeCitation(); }} onClick={e => { if (e.target === e.currentTarget) closeCitation(); }}>
        {citation && <><button className="dialog-x" aria-label="关闭依据原文" onClick={closeCitation}><X size={20} aria-hidden="true" /></button><h2 id="citation-title">{citation.title}</h2><p className="rw-secondary">{citationKindLabels[citation.kind]} · {citation.locator}</p>
          {safeSourceUrl(citation.url) && <a className="rw-source-link" href={safeSourceUrl(citation.url)} target="_blank" rel="noopener noreferrer">打开来源<ExternalLink size={14} aria-hidden="true" /></a>}
          <dl className="rw-source-metadata">{citationMetadataEntries(citation).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          {citation.referenceNote && <section><h3>本案参考点</h3><p>{citation.referenceNote}</p></section>}
          <section><h3>引用片段</h3><p>{citation.excerpt}</p></section><section><h3>完整原文</h3><div className="rw-source-text">{citation.sourceText || '本条依据未提供完整原文。'}</div></section>
        </>}
      </dialog>
    </div>
    <div className="rw-print"><pre>{fullText}</pre></div>
  </div>;
}
export default ReportWorkspace;
