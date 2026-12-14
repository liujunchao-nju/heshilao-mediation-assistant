import { useEffect, useRef, useState } from 'react';
import { ArrowRight, BookmarkPlus, Check, Copy, ExternalLink, Plus, Printer, X } from 'lucide-react';
import type { Citation } from '../types/api';
import { archiveCaseDraft } from '../lib/api';
import {
  allowsSettlement,
  citationKindLabels,
  citationMetadataEntries,
  cleanReferenceNote,
  evidenceStatusLabels,
  formatCitationExcerpt,
  formatCitationLocator,
  formatReport,
  getLawAnalysisText,
  getReportStatusLabel,
  safeSourceUrl,
  sanitizeNoticeText,
  type ReportResponse,
} from '../lib/report-format';
import './ReportWorkspace.css';

const sections = [
  { id: 'overview', num: '01', label: '案情概括' },
  { id: 'issues', num: '02', label: '争议焦点' },
  { id: 'options', num: '03', label: '调解方案' },
  { id: 'talking', num: '04', label: '沟通建议' },
  { id: 'agreement', num: '05', label: '协议草案' },
  { id: 'references', num: '06', label: '风险与依据' },
] as const;

type Section = typeof sections[number]['id'];

export function ReportWorkspace({ response, onRestart }: { response: ReportResponse; onRestart: () => void }) {
  const [active, setActive] = useState<Section>('overview');
  const [citation, setCitation] = useState<Citation | null>(null);
  const [copied, setCopied] = useState(false);
  const [agreementCopied, setAgreementCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveFeedback, setArchiveFeedback] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const paper = useRef<HTMLElement>(null);
  const report = response.report;
  const canSettle = allowsSettlement(response);
  const available = sections.filter((s) => canSettle || (s.id !== 'options' && s.id !== 'agreement'));
  const current = available.find((s) => s.id === active) ?? available[0]!;
  const fullText = formatReport(response);

  useEffect(() => {
    if (citation && dialog.current) {
      if (!dialog.current.open) dialog.current.showModal();
      dialog.current.scrollTop = 0;
      requestAnimationFrame(() => {
        if (dialog.current) dialog.current.scrollTop = 0;
      });
    }
  }, [citation]);

  // 切换目录时把视图拉回该段开头；首次渲染不滚动，避免打开页面就跳位
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    paper.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
  }, [current.id]);

  const closeCitation = () => {
    dialog.current?.close();
    setCitation(null);
    opener.current?.focus();
  };

  const viewCitation = (item: Citation, trigger?: HTMLElement) => {
    opener.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setCitation(item);
  };

  const references = (ids: string[]) => (
    <span className="dj-inline-citations">
      {ids.map((id) => {
        const index = report.citations.findIndex((c) => c.id === id);
        const item = report.citations[index];
        return item ? (
          <button
            key={id}
            className="dj-citation-btn"
            onClick={(event) => viewCitation(item, event.currentTarget)}
            aria-label={`查看依据${index + 1}：${item.title}`}
          >
            [{index + 1}]
          </button>
        ) : null;
      })}
    </span>
  );

  const writeClipboard = async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // HTTP 非安全上下文下 Clipboard API 可能被拒绝，回退到 execCommand
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) return true;
    } catch {
      // ignore and fall through
    }
    return false;
  };

  const copy = async () => {
    if (await writeClipboard(fullText)) {
      setCopied(true);
      setCopyError('');
      return;
    }
    setCopied(false);
    setCopyError('当前浏览器未允许复制，请使用打印保存完整报告。');
  };

  const copyAgreement = async () => {
    const draft = report.agreementDraft?.trim();
    if (!draft) return;
    if (await writeClipboard(draft)) {
      setAgreementCopied(true);
      setCopyError('');
      window.setTimeout(() => setAgreementCopied(false), 2500);
      return;
    }
    setAgreementCopied(false);
    setCopyError('当前浏览器未允许复制，请直接选中协议正文复制或使用打印导出。');
  };

  const printTitle = `${(report.caseProfile.disputeType || '民事纠纷参考').replace(/[\\/:*?"<>|]/g, ' ').trim()} - 调解参考报告`;
  useEffect(() => {
    const onBeforePrint = () => {
      document.title = printTitle;
    };
    const onAfterPrint = () => {
      document.title = '和事佬 · 调解参考工作台';
    };
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
      document.title = '和事佬 · 调解参考工作台';
    };
  }, [printTitle]);

  const printReport = () => {
    document.title = printTitle;
    window.print();
  };

  const partiesSummary =
    report.caseProfile.parties.length > 0
      ? report.caseProfile.parties.map((p) => p.name || p.role).join(' / ')
      : '未提供具体称呼';

  function citationUsages(citationId: string): string[] {
    const usages: string[] = [];
    report.issues.forEach((issue, idx) => {
      if (issue.citationIds.includes(citationId)) {
        usages.push(`「争议焦点」第 ${idx + 1} 条：${issue.title}`);
      }
    });
    report.options.forEach((option, idx) => {
      if (option.citationIds.includes(citationId)) {
        const hasPrefix = /^方案[一二三四五六七八九十\d]+/.test(option.title.trim());
        usages.push(hasPrefix ? `「调解方案」${option.title}` : `「调解方案」第 ${idx + 1} 项：${option.title}`);
      }
    });
    report.notices.forEach((notice, idx) => {
      if (notice.citationIds.includes(citationId)) {
        usages.push(`「风险与依据」第 ${idx + 1} 条：${sanitizeNoticeText(notice.text)}`);
      }
    });
    return usages;
  }

  return (
    <div className="dj-report-wrap">
      <div className="dj-report-screen">
        {/* Brief Header */}
        <div className="dj-box dj-brief-head">
          <span className="dj-crosshair dj-crosshair--tl" aria-hidden="true" />
          <span className="dj-crosshair dj-crosshair--tr" aria-hidden="true" />
          <span className="dj-crosshair dj-crosshair--bl" aria-hidden="true" />
          <span className="dj-crosshair dj-crosshair--br" aria-hidden="true" />

          <div className="dj-brief-title-col">
            <h1 className="dj-report-title" tabIndex={-1}>
              {report.caseProfile.disputeType || '调解参考报告'}
            </h1>
            {(response.taskId.startsWith('preview-') || response.mode === 'development') && (
              <span className="dj-sample-pill">
                {response.taskId.startsWith('preview-demo-')
                  ? '静态互动演示（内置 v15-20261120 真实发布包输出，无需后端）'
                  : response.taskId.startsWith('preview-')
                    ? '虚构展示样例（本地模拟）'
                    : '开发测试服务（模拟资料/模型，仅供参考）'}
              </span>
            )}
          </div>

          <div className="dj-report-actions">
            <button className="dj-action-btn" onClick={() => void copy()}>
              {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              {copied ? '已复制全文' : '复制报告'}
            </button>
            <button className="dj-action-btn" onClick={printReport}>
              <Printer size={15} aria-hidden="true" />
              打印 / 导出
            </button>
            <button
              className="dj-action-btn"
              disabled={archiveBusy}
              onClick={() => {
                setArchiveBusy(true);
                setArchiveFeedback('');
                void archiveCaseDraft(
                  {
                    disputeType: report.caseProfile.disputeType || '民间纠纷',
                    summary: report.summary || '',
                    issues: report.issues.map((i) => i.title),
                    options: report.options.map((o) => o.title),
                    citationIds: report.citations.map((c) => c.id),
                  },
                  response.taskId.startsWith('preview-'),
                )
                  .then((res) => setArchiveFeedback(`${res.message}（编号：${res.id}）`))
                  .catch((err: Error) => setArchiveFeedback(err.message))
                  .finally(() => setArchiveBusy(false));
              }}
            >
              <BookmarkPlus size={15} aria-hidden="true" />
              {archiveBusy ? '留存中…' : '脱敏留存案例'}
            </button>
            <button className="dj-action-btn dj-action-btn--dark" onClick={onRestart}>
              <Plus size={15} aria-hidden="true" />
              新调解
            </button>
          </div>
        </div>

        {(copyError || copied || archiveFeedback) && (
          <p className="dj-copy-feedback" role="status">
            {archiveFeedback || copyError || '已复制完整报告，包含全部模块内容与参考依据。'}
          </p>
        )}

        {response.status !== 'completed' && (
          <div className={`dj-status-banner dj-status-banner--${response.status}`} role="alert">
            <strong>{getReportStatusLabel(response)}</strong>
            {report.notices.map((n, i) => (
              <p key={i}>
                {sanitizeNoticeText(n.text)}
                {references(n.citationIds)}
              </p>
            ))}
          </div>
        )}

        {/* 4-Cell Case HUD */}
        <div className="dj-box dj-box--stacked dj-hud-strip">
          <span className="dj-crosshair dj-crosshair--bl" aria-hidden="true" />
          <span className="dj-crosshair dj-crosshair--br" aria-hidden="true" />
          <div className="dj-hud-cell">
            <span className="dj-hud-label">纠纷类型</span>
            <span className="dj-hud-value">{report.caseProfile.disputeType || '民事纠纷参考'}</span>
          </div>
          <div className="dj-hud-cell">
            <span className="dj-hud-label">当事双方</span>
            <span className="dj-hud-value">{partiesSummary}</span>
          </div>
          <div className="dj-hud-cell">
            <span className="dj-hud-label">报告状态</span>
            <span className="dj-hud-value">{getReportStatusLabel(response)}</span>
          </div>
          <div className="dj-hud-cell">
            <span className="dj-hud-label">参考依据</span>
            <span className="dj-hud-value">{report.citations.length} 条可核对原文</span>
          </div>
        </div>

        {/* 3-Column Report Body */}
        <div className="dj-box dj-box--stacked dj-report-body">
          <span className="dj-crosshair dj-crosshair--bl" aria-hidden="true" />
          <span className="dj-crosshair dj-crosshair--br" aria-hidden="true" />

          <aside className="dj-rail">
            <nav className="dj-rail-nav" aria-label="报告目录">
              {available.map((s) => (
                <button
                  key={s.id}
                  className="dj-rail-item"
                  aria-current={current.id === s.id ? 'page' : undefined}
                  onClick={() => setActive(s.id)}
                >
                  <span className="dj-rail-dash" aria-hidden="true" />
                  <span className="dj-rail-num">{s.num}</span>
                  <span>{s.label}</span>
                </button>
              ))}
            </nav>
          </aside>

          <label className="dj-mobile-select">
            <span className="sr-only">选择报告内容</span>
            <select value={current.id} onChange={(e) => setActive(e.target.value as Section)}>
              {available.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.num} · {s.label}
                </option>
              ))}
            </select>
          </label>

          <article className="dj-paper" aria-label={current.label} ref={paper}>
            <div className="dj-paper-head">
              <h2 className="dj-paper-title">{current.label}</h2>
            </div>

            {current.id === 'overview' && (
              <>
                <p className="dj-summary">{report.summary}</p>

                {(report.caseProfile.parties.length > 0 || report.caseProfile.amounts.length > 0) && (
                  <dl className="dj-facts-grid">
                    {report.caseProfile.parties.map((p, i) => (
                      <div key={'p' + i}>
                        <dt>{p.role}</dt>
                        <dd>{p.name || '未提供称呼'}</dd>
                      </div>
                    ))}
                    {report.caseProfile.amounts.map((a, i) => (
                      <div key={'a' + i}>
                        <dt>{a.label}</dt>
                        <dd>{a.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}

                {report.caseProfile.facts.length > 0 && (
                  <section className="dj-subsection">
                    <h3>事实与材料</h3>
                    <ul className="dj-fact-list">
                      {report.caseProfile.facts.map((f, i) => (
                        <li key={i} className="dj-fact-row">
                          <span className="dj-fact-id">F-{String(i + 1).padStart(2, '0')}</span>
                          <div className="dj-fact-body">
                            <p>{f.text}</p>
                            <div className="dj-fact-meta">
                              <span className="dj-fact-badge">{evidenceStatusLabels[f.evidenceStatus]}</span>
                              {f.needMaterial && <span className="dj-secondary">需核对：{f.needMaterial}</span>}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {report.importantUnknowns.length > 0 && (
                  <section className="dj-subsection">
                    <h3>调解前须确认</h3>
                    {report.importantUnknowns.map((u, i) => (
                      <div className="dj-unknown" key={i}>
                        <h4>{u.item}</h4>
                        <p>{u.whyItMatters}</p>
                        <p className="dj-secondary">核实途径：{u.howToObtain}</p>
                      </div>
                    ))}
                  </section>
                )}

                {(report.keyDeadlines?.length ?? 0) > 0 && (
                  <section className="dj-subsection">
                    <h3>关键时限</h3>
                    {report.keyDeadlines!.map((d, i) => (
                      <p key={i} className="dj-secondary">
                        {d.label}：{d.when}
                      </p>
                    ))}
                  </section>
                )}

                {!canSettle && report.fallback && (
                  <section className="dj-subsection">
                    <h3>调解不成引导路径</h3>
                    <p className="dj-secondary">{report.fallback}</p>
                  </section>
                )}
              </>
            )}

            {current.id === 'issues' &&
              (report.issues.length ? (
                report.issues.map((issue, i) => (
                  <section className="dj-item" key={i}>
                    <h3>{issue.title}</h3>
                    <p>
                      {issue.analysis}
                      {references(issue.citationIds)}
                    </p>
                  </section>
                ))
              ) : (
                <p className="dj-empty">本次未提供争议焦点分析。</p>
              ))}

            {current.id === 'options' && canSettle && (
              <>
                {(report.negotiation.claim ||
                  report.negotiation.likelyDefense ||
                  report.negotiation.settlableRange) && (
                  <dl className="dj-facts-grid">
                    {report.negotiation.claim && (
                      <div>
                        <dt>申请调解人诉求</dt>
                        <dd>{report.negotiation.claim}</dd>
                      </div>
                    )}
                    {report.negotiation.likelyDefense && (
                      <div>
                        <dt>另一方主要异议与顾虑</dt>
                        <dd>{report.negotiation.likelyDefense}</dd>
                      </div>
                    )}
                    {report.negotiation.settlableRange && (
                      <div>
                        <dt>可协商区间</dt>
                        <dd>{report.negotiation.settlableRange}</dd>
                      </div>
                    )}
                  </dl>
                )}

                {report.options.length ? (
                  report.options.map((option, i) => (
                    <section className="dj-item" key={i}>
                      <h3>{option.title}</h3>
                      <p>
                        {option.content}
                        {references(option.citationIds)}
                      </p>
                      {option.conditions && <p className="dj-secondary">适用前提：{option.conditions}</p>}
                    </section>
                  ))
                ) : (
                  <p className="dj-empty">本次未提供调解方案。</p>
                )}

                {report.fallback && (
                  <section className="dj-subsection">
                    <h3>调解不成引导路径</h3>
                    <p className="dj-secondary">{report.fallback}</p>
                  </section>
                )}
              </>
            )}

            {current.id === 'talking' &&
              (report.talkingPoints.length ? (
                <ol className="dj-talking">
                  {report.talkingPoints.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ol>
              ) : (
                <p className="dj-empty">本次未提供沟通建议。</p>
              ))}

            {current.id === 'agreement' && canSettle && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
                  {report.agreementOption ? (
                    <p className="dj-secondary" style={{ margin: 0 }}>基于方案：{report.agreementOption}</p>
                  ) : <span />}
                  {report.agreementDraft?.trim() && (
                    <button type="button" className="dj-action-btn" onClick={() => void copyAgreement()}>
                      {agreementCopied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                      {agreementCopied ? '已复制协议草案' : '仅复制协议草案'}
                    </button>
                  )}
                </div>
                {report.agreementDraft?.trim() ? (
                  <div className="dj-agreement">{report.agreementDraft}</div>
                ) : (
                  <p className="dj-empty">本次未提供协议草案。</p>
                )}
              </>
            )}

            {current.id === 'references' && (
              <>
                {report.notices.length ? (
                  <div className="dj-notices">
                    {report.notices.map((n, i) => (
                      <div key={i} className={`dj-notice dj-notice-${n.level}`}>
                        <p>
                          <strong>风险提示 {i + 1}：</strong>
                          {sanitizeNoticeText(n.text)}
                          {references(n.citationIds)}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="dj-empty">本次未列出其他风险提示。</p>
                )}
              </>
            )}
          </article>

          {/* Right Live Citations Sidebar */}
          <aside className="dj-sources-sidebar" aria-label="参考依据">
            <h3 className="dj-sources-title">参考依据</h3>
            {report.citations.length ? (
              report.citations.map((c, i) => (
                <button
                  key={c.id}
                  className="dj-source-card"
                  onClick={(event) => viewCitation(c, event.currentTarget)}
                >
                  <div className="dj-source-card-top">
                    <span className="dj-citation-btn">[{i + 1}]</span>
                    <span>
                      {citationKindLabels[c.kind]} · {formatCitationLocator(c)}
                    </span>
                  </div>
                  <strong>{c.title}</strong>
                  <p className="dj-source-excerpt">{formatCitationExcerpt(c)}</p>
                  <span className="dj-source-open">
                    查看原文 <ArrowRight size={13} aria-hidden="true" />
                  </span>
                </button>
              ))
            ) : (
              <p className="dj-empty">本次未提供参考依据。</p>
            )}
          </aside>
        </div>

        {/* Citation Verification Modal */}
        <dialog
          ref={dialog}
          className="dj-citation-dialog"
          aria-labelledby="citation-title"
          onCancel={(e) => {
            e.preventDefault();
            closeCitation();
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeCitation();
          }}
        >
          {citation && (
            <>
              <button className="dj-dialog-close" aria-label="关闭依据原文" onClick={closeCitation}>
                <X size={18} aria-hidden="true" />
              </button>
              <h2 id="citation-title">{citation.title}</h2>
              <p className="dj-secondary">
                {citationKindLabels[citation.kind]} · {formatCitationLocator(citation)}
              </p>
              {safeSourceUrl(citation.url) && (
                <a
                  className="dj-source-link"
                  href={safeSourceUrl(citation.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  打开来源
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
              )}
              <dl className="dj-source-metadata">
                {citationMetadataEntries(citation).map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              {(citation.kind === 'law' ? getLawAnalysisText(citation, report) : cleanReferenceNote(citation.referenceNote)) && (
                <section>
                  <h3>{citation.kind === 'law' ? 'AI 适用分析' : '本案参考点'}</h3>
                  <p>{citation.kind === 'law' ? getLawAnalysisText(citation, report) : cleanReferenceNote(citation.referenceNote)}</p>
                </section>
              )}
              {(() => {
                const excerptText = formatCitationExcerpt(citation);
                const fullTextNorm = (citation.sourceText || '').replace(/\s+/g, ' ').trim();
                const isSameAsFull = Boolean(fullTextNorm) && excerptText.replace(/\s+/g, ' ').trim() === fullTextNorm;
                const usages = citationUsages(citation.id);
                return (
                  <>
                    {citation.kind === 'law' && isSameAsFull ? (
                      <>
                        {usages.length > 0 && (
                          <section>
                            <h3>在本报告中的适用位置</h3>
                            <ul className="dj-usage-list">
                              {usages.map((u) => (
                                <li key={u}>{u}</li>
                              ))}
                            </ul>
                          </section>
                        )}
                        <section>
                          <h3>法条原文</h3>
                          <div className="dj-source-text">{citation.sourceText}</div>
                        </section>
                      </>
                    ) : (
                      <>
                        <section>
                          <h3>引用片段</h3>
                          <p>{excerptText}</p>
                        </section>
                        <section>
                          <h3>完整原文</h3>
                          <div className="dj-source-text">{citation.sourceText || '本条依据未提供完整原文。'}</div>
                        </section>
                      </>
                    )}
                  </>
                );
              })()}
            </>
          )}
        </dialog>
      </div>

      <div className="rw-print">
        <style media="print">{`
          @page {
            size: A4;
            margin: 16mm 14mm 16mm;
            @top-left { content: ""; }
            @top-center { content: ""; }
            @top-right {
              content: "${printTitle.replace(/["\\]/g, '')}";
              font-family: "PingFang SC", "Microsoft YaHei", sans-serif;
              font-size: 8.5pt;
              color: #666666;
              vertical-align: bottom;
              padding-bottom: 5px;
            }
            @bottom-left {
              content: "和事佬 · 在线调解参考工作台";
              font-family: "PingFang SC", "Microsoft YaHei", sans-serif;
              font-size: 8pt;
              color: #888888;
              vertical-align: top;
              padding-top: 5px;
            }
            @bottom-center { content: ""; }
            @bottom-right {
              content: "第 " counter(page) " 页 / 共 " counter(pages) " 页";
              font-family: "PingFang SC", "Microsoft YaHei", sans-serif;
              font-size: 8pt;
              color: #666666;
              vertical-align: top;
              padding-top: 5px;
            }
          }
        `}</style>
        <div className="dj-print-topbar">
          <div className="dj-print-brand-tag">
            <span className="dj-print-brand-seal">和</span>
            <span>和事佬 HESHILAO · 在线调解参考</span>
          </div>
          <div className="dj-print-docno">
            <div>文书编号：HSL-{new Date().toISOString().slice(0, 10).replace(/-/g, '')}</div>
            <div>生成时间：{new Date().toLocaleString('zh-CN', { hour12: false })}</div>
          </div>
        </div>

        <header className="dj-print-head">
          <p className="dj-print-kicker">人民调解参考工作台</p>
          <h1>{report.caseProfile.disputeType || '调解参考报告'}</h1>
          <p className="dj-print-meta">
            <span>报告状态：{getReportStatusLabel(response)}</span>
            <span>当事双方：{partiesSummary}</span>
            <span>参考依据：{report.citations.length} 条</span>
          </p>
          {response.mode === 'development' && (
            <p className="dj-print-dev">开发模式报告，仅供演示与验证。</p>
          )}
        </header>

        <section className="dj-print-section">
          <h2><span className="dj-print-num">01</span>一、案情概括</h2>
          <p>{report.summary?.trim() || '本次未提供案情概括。'}</p>
          <h3>当事双方与涉及金额</h3>
          <div className="dj-print-kv-grid">
            <div>
              <strong>当事人：</strong>
              {report.caseProfile.parties.length
                ? report.caseProfile.parties.map((p) => `${p.role}：${p.name || '未提供称呼'}`).join('；')
                : '未提供当事人信息。'}
            </div>
            <div>
              <strong>涉及金额：</strong>
              {report.caseProfile.amounts.length
                ? report.caseProfile.amounts.map((a) => `${a.label}：${a.value}`).join('；')
                : '未提供金额。'}
            </div>
          </div>
          <h3>关键事实与材料</h3>
          {report.caseProfile.facts.length ? (
            <ul className="dj-print-list">
              {report.caseProfile.facts.map((f, i) => (
                <li key={i}>
                  <div>{f.text}</div>
                  <div className="dj-print-sub">
                    {evidenceStatusLabels[f.evidenceStatus]}；所需材料：{f.needMaterial?.trim() || '未提供'}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p>未提供结构化事实。</p>
          )}
          {(report.keyDeadlines?.length ?? 0) > 0 && (
            <>
              <h3>关键时限</h3>
              <ul className="dj-print-list">
                {report.keyDeadlines!.map((d, i) => (
                  <li key={i}>
                    <strong>{d.label}：</strong>
                    {d.when}
                  </li>
                ))}
              </ul>
            </>
          )}
          <h3>调解前须确认</h3>
          {report.importantUnknowns.length ? (
            <ul className="dj-print-list">
              {report.importantUnknowns.map((u, i) => (
                <li key={i}>
                  <div>
                    <strong>{u.item}</strong>
                  </div>
                  <div className="dj-print-sub">影响：{u.whyItMatters}</div>
                  <div className="dj-print-sub">取得方式：{u.howToObtain}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p>本次未列出待核实事项。</p>
          )}
        </section>

        <section className="dj-print-section">
          <h2><span className="dj-print-num">02</span>二、争议焦点</h2>
          {report.issues.length ? (
            report.issues.map((issue, i) => (
              <div key={i} className="dj-print-block">
                <h3>{issue.title}</h3>
                <p>
                  {issue.analysis}{' '}
                  {issue.citationIds
                    .map((id) => {
                      const idx = report.citations.findIndex((c) => c.id === id);
                      return idx >= 0 ? `[${idx + 1}]` : '';
                    })
                    .filter(Boolean)
                    .join(' ')}
                </p>
              </div>
            ))
          ) : (
            <p>本次未列出争议焦点。</p>
          )}
        </section>

        <section className="dj-print-section">
          <h2><span className="dj-print-num">03</span>三、调解方案</h2>
          {canSettle ? (
            <>
              <div className="dj-print-kv-grid">
                <div>
                  <strong>申请调解人诉求：</strong>
                  {report.negotiation.claim?.trim() || '未提供'}
                </div>
                <div>
                  <strong>另一方主要异议与顾虑：</strong>
                  {report.negotiation.likelyDefense?.trim() || '未提供'}
                </div>
                <div className="dj-print-kv-full">
                  <strong>可协商区间：</strong>
                  {report.negotiation.settlableRange?.trim() || '未提供'}
                </div>
              </div>
              {report.options.length ? (
                report.options.map((opt, i) => (
                  <div key={i} className="dj-print-option">
                    <h3>
                      {opt.title}
                      {i === 0 && <span className="dj-print-badge">参考方案</span>}
                    </h3>
                    <p>{opt.content}</p>
                    <p className="dj-print-sub">
                      适用前提：{opt.conditions?.trim() || '未提供'}{' '}
                      {opt.citationIds
                        .map((id) => {
                          const idx = report.citations.findIndex((c) => c.id === id);
                          return idx >= 0 ? `[${idx + 1}]` : '';
                        })
                        .filter(Boolean)
                        .join(' ')}
                    </p>
                  </div>
                ))
              ) : (
                <p>本次未提供调解方案。</p>
              )}
            </>
          ) : (
            <p>本次按风险或停止状态处理，不提供普通调解方案。</p>
          )}
          <p>
            <strong>调解不成引导路径：</strong>
            {report.fallback?.trim() || '本次未提供调解不成引导路径。'}
          </p>
        </section>

        <section className="dj-print-section">
          <h2><span className="dj-print-num">04</span>四、沟通建议</h2>
          {report.talkingPoints.length ? (
            <ol className="dj-print-list">
              {report.talkingPoints.map((pt, i) => (
                <li key={i}>{pt}</li>
              ))}
            </ol>
          ) : (
            <p>本次未提供沟通建议。</p>
          )}
        </section>

        <section className="dj-print-section">
          <h2><span className="dj-print-num">05</span>五、协议草案</h2>
          {canSettle ? (
            <>
              <p className="dj-print-sub">基于方案：{report.agreementOption?.trim() || '本次未指定方案。'}</p>
              <div className="dj-print-agreement">{report.agreementDraft?.trim() || '本次未提供协议草案。'}</div>
              {report.agreementDraft?.trim() && (
                <div className="dj-print-sign-row">
                  <div>甲方签字：________________</div>
                  <div>乙方签字：________________</div>
                  <div>调解员 / 日期：____________</div>
                </div>
              )}
            </>
          ) : (
            <p>本次按风险或停止状态处理，不提供协议草案。</p>
          )}
        </section>

        <section className="dj-print-section">
          <h2><span className="dj-print-num">06</span>六、风险与依据</h2>
          {report.notices.length ? (
            <div className="dj-print-risk-list">
              {report.notices.map((n, i) => {
                const lv = { info: '提示', important: '注意', urgent: '紧急' }[n.level];
                const refs = n.citationIds
                  .map((id) => {
                    const idx = report.citations.findIndex((c) => c.id === id);
                    return idx >= 0 ? `[${idx + 1}]` : '';
                  })
                  .filter(Boolean)
                  .join(' ');
                return (
                  <div key={i} className={`dj-print-risk dj-print-risk-${n.level}`}>
                    <strong>风险提示 {i + 1}【{lv}】</strong>
                    {sanitizeNoticeText(n.text)} {refs}
                  </div>
                );
              })}
            </div>
          ) : (
            <p>本次未列出其他风险提示。</p>
          )}

          <h3>参考依据明细</h3>
          {report.citations.length ? (
            report.citations.map((c, idx) => {
              const note = c.kind === 'law'
                ? getLawAnalysisText(c, report)
                : cleanReferenceNote(c.referenceNote);
              const excerptText = formatCitationExcerpt(c);
              const fullNorm = (c.sourceText || '').replace(/\s+/g, ' ').trim();
              const isSameAsFull = Boolean(fullNorm) && excerptText.replace(/\s+/g, ' ').trim() === fullNorm;
              return (
                <div key={c.id} className="dj-print-card">
                  <h4>
                    [{idx + 1}] {c.title}
                  </h4>
                  <p className="dj-print-sub">
                    {citationKindLabels[c.kind]} · {formatCitationLocator(c)} · 编号：{c.id}
                  </p>
                  {note && (
                    <p>
                      <strong>{c.kind === 'law' ? 'AI 适用分析' : '本案参考点'}：</strong>
                      {note}
                    </p>
                  )}
                  {c.kind === 'law' && isSameAsFull ? (
                    <p>
                      <strong>法条原文：</strong>
                      {c.sourceText}
                    </p>
                  ) : (
                    <>
                      <p>
                        <strong>引用片段：</strong>
                        {excerptText || '本条依据未提供引用片段。'}
                      </p>
                      {!isSameAsFull && c.sourceText && (
                        <p>
                          <strong>完整原文：</strong>
                          {c.sourceText}
                        </p>
                      )}
                    </>
                  )}
                </div>
              );
            })
          ) : (
            <p>本次未提供参考依据。</p>
          )}
        </section>

        <footer className="dj-print-footer">
          <span>和事佬 · 在线调解参考工作台（heshilao）</span>
          <span>本报告仅供基层调解员核对参考，不能代替专业判断，请勿留存真实个人敏感信息。</span>
        </footer>
      </div>
    </div>
  );
}

export default ReportWorkspace;
