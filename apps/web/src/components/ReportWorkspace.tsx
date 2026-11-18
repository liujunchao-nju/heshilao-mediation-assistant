import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Copy, ExternalLink, Plus, Printer, X } from 'lucide-react';
import type { Citation } from '../types/api';
import {
  allowsSettlement,
  citationKindLabels,
  citationMetadataEntries,
  cleanReferenceNote,
  evidenceStatusLabels,
  formatCitationExcerpt,
  formatCitationLocator,
  formatReport,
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
  const [copyError, setCopyError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const paper = useRef<HTMLElement>(null);
  const report = response.report;
  const canSettle = allowsSettlement(response);
  const available = sections.filter((s) => canSettle || (s.id !== 'options' && s.id !== 'agreement'));
  const current = available.find((s) => s.id === active) ?? available[0]!;
  const fullText = formatReport(response);

  useEffect(() => {
    if (citation && !dialog.current?.open) dialog.current?.showModal();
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

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      setCopyError('');
    } catch {
      setCopied(false);
      setCopyError('当前浏览器未允许复制，请使用打印保存完整报告。');
    }
  };

  const partiesSummary =
    report.caseProfile.parties.length > 0
      ? report.caseProfile.parties.map((p) => p.name || p.role).join(' / ')
      : '未提供具体称呼';

  function citationUsages(citationId: string): string[] {
    const usages: string[] = [];
    report.issues.forEach((issue, idx) => {
      if (issue.citationIds.includes(citationId)) {
        usages.push(`争议焦点 ${idx + 1}：${issue.title}`);
      }
    });
    report.options.forEach((option, idx) => {
      if (option.citationIds.includes(citationId)) {
        usages.push(`调解方案 ${idx + 1}：${option.title}`);
      }
    });
    report.notices.forEach((notice, idx) => {
      if (notice.citationIds.includes(citationId)) {
        usages.push(`风险提示 ${idx + 1}：${sanitizeNoticeText(notice.text).slice(0, 32)}${notice.text.length > 32 ? '…' : ''}`);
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
                {response.taskId.startsWith('preview-')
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
            <button className="dj-action-btn" onClick={() => window.print()}>
              <Printer size={15} aria-hidden="true" />
              打印 / 导出
            </button>
            <button className="dj-action-btn dj-action-btn--dark" onClick={onRestart}>
              <Plus size={15} aria-hidden="true" />
              新调解
            </button>
          </div>
        </div>

        {(copyError || copied) && (
          <p className="dj-copy-feedback" role="status">
            {copyError || '已复制完整报告，包含全部模块内容与参考依据。'}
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
                    <h3>后续处置</h3>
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
                        <dt>申请人诉求</dt>
                        <dd>{report.negotiation.claim}</dd>
                      </div>
                    )}
                    {report.negotiation.likelyDefense && (
                      <div>
                        <dt>对方可能抗辩</dt>
                        <dd>{report.negotiation.likelyDefense}</dd>
                      </div>
                    )}
                    {report.negotiation.settlableRange && (
                      <div>
                        <dt>可谈区间</dt>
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
                    <h3>后续处置</h3>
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
                {report.agreementOption && <p className="dj-secondary">基于方案：{report.agreementOption}</p>}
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
              {cleanReferenceNote(citation.referenceNote) && (
                <section>
                  <h3>本案参考点</h3>
                  <p>{cleanReferenceNote(citation.referenceNote)}</p>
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
        <pre>{fullText}</pre>
        <footer className="dj-print-footer">
          生成时间：{new Date().toLocaleString('zh-CN', { hour12: false })} · 本报告仅供基层调解员核对参考，不能代替专业判断，请勿留存真实个人敏感信息。
        </footer>
      </div>
    </div>
  );
}

export default ReportWorkspace;
