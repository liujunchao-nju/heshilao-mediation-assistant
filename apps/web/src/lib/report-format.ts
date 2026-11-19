import type { Citation, Response } from '../types/api.js';

export type ReportResponse = Exclude<Response, { status: 'needs_clarification' }>;
export type Report = ReportResponse['report'];

const limitedLabels: Record<Extract<ReportResponse, { status: 'limited' }>['limitedReason'], string> = {
  insufficient_information: '部分事实待核实（已按现有信息生成参考）',
  insufficient_sources: '部分依据待补充（已按现有信息生成参考）',
  out_of_scope: '本次事项超出服务范围',
  stopped_by_rule: '本次分析已按规则停止',
};

export const evidenceStatusLabels: Record<Report['caseProfile']['facts'][number]['evidenceStatus'], string> = {
  claim_only: '当事人陈述',
  proof_available: '当事人称有凭证，尚未核验',
  to_obtain: '待调取材料',
};

export const citationKindLabels: Record<Citation['kind'], string> = {
  law: '法条', case: '案例', guidance: '调解指引', template: '文书模板', web: '网页',
};

export function allowsSettlement(response: ReportResponse): boolean {
  return response.status !== 'risk_priority'
    && !(response.status === 'limited' && response.limitedReason === 'stopped_by_rule');
}

export function getReportStatusLabel(response: ReportResponse): string {
  if (response.status === 'risk_priority') return '请优先处理风险';
  if (response.status === 'limited') return limitedLabels[response.limitedReason];
  return '分析已完成';
}

/** 只决定外链能否点击；不改变后端提供的来源文字。 */
export function safeSourceUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const caseKindLabels: Record<'judgment' | 'typical' | 'guiding' | 'mediation', string> = {
  judgment: '裁判文书',
  typical: '典型案例',
  guiding: '指导性案例',
  mediation: '调解案例',
};

/** 清理案例定位中的内部研发备注，统一对外展示定位。 */
export function formatCitationLocator(citation: Citation): string {
  const raw = (citation.locator ?? '').trim();
  const cleaned = raw.replace(/\s*[｜|]\s*依据：[\s\S]*$/, '').trim();
  const isInternalPlaceholder =
    !cleaned
    || cleaned === '人民法院多元解纷案例库条目正文（解纷要旨）'
    || /数据扩充记录|\.md\b/.test(raw);
  if (citation.kind === 'case' && isInternalPlaceholder) {
    const kindLabel = citation.metadata?.caseKind ? caseKindLabels[citation.metadata.caseKind] : '调解案例';
    return [kindLabel, citation.metadata?.publishedOn].filter(Boolean).join(' · ');
  }
  return cleaned || raw;
}

/** 去除模型在参考点正文前自带的重复标签前缀。 */
export function cleanReferenceNote(note?: string): string {
  return (note ?? '').trim().replace(/^(?:本案)?参考点[：:]\s*/, '');
}

/** 为法条生成适用分析：优先取模型输出的 lawNotes，缺失时回退到报告正文中引用该法条的分析或适用前提。 */
export function getLawAnalysisText(citation: Citation, report: Report): string {
  const direct = cleanReferenceNote(citation.referenceNote);
  if (direct) return direct;
  if (citation.kind !== 'law') return '';
  const related: string[] = [];
  for (const issue of report.issues) {
    if (issue.citationIds.includes(citation.id)) related.push(issue.analysis);
  }
  for (const opt of report.options) {
    if (opt.citationIds.includes(citation.id)) related.push(opt.content);
  }
  if (related.length) return related[0]!;
  if (citation.metadata?.applicabilityNote) return citation.metadata.applicabilityNote;
  if (citation.metadata?.appliesTo) return `适用范围：${citation.metadata.appliesTo}。`;
  return `结合本案${report.caseProfile.disputeType || '纠纷'}事实，该法条用于界定双方权利义务边界与法定责任原则；调解中应先固定相关事实与凭证，再依法向双方释明适用条件与后果。`;
}

/** 若服务端片段在非句末位置被硬截断且完整原文可用，则按句界延伸至 120–200 字。 */
export function formatCitationExcerpt(citation: Citation): string {
  const excerpt = (citation.excerpt ?? '').trim();
  const source = (citation.sourceText ?? '').replace(/\s+/g, ' ').trim();
  if (!excerpt) return source;
  if (!source || source.length <= excerpt.length) return excerpt;
  if (/[。；！？.;…]$/.test(excerpt) || !source.startsWith(excerpt)) return excerpt;
  const maxLen = 200;
  if (source.length <= maxLen) return source;
  const head = source.slice(0, maxLen);
  const cut = Math.max(
    head.lastIndexOf('。'),
    head.lastIndexOf('；'),
    head.lastIndexOf('！'),
    head.lastIndexOf('？'),
    head.lastIndexOf('.'),
    head.lastIndexOf(';'),
  );
  return cut >= 119 ? head.slice(0, cut + 1) : `${head}…`;
}

/** 将规则通知中的内部指令话术转换为面向调解员的直接提示。 */
export function sanitizeNoticeText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.includes('在报告中置顶紧急提示') || trimmed.startsWith('立即停止常规调解流程')) {
    return '本案涉及紧急人身安全风险，已暂停常规调解方案与协议生成。请立即核实当事人当前人身安全，并告知可拨打 110 报警、拨打 12338 妇联维权热线，或向人民法院申请人身安全保护令。';
  }
  return trimmed;
}

export function citationMetadataEntries(citation: Citation): [string, string][] {
  const metadata = citation.metadata;
  if (!metadata) return [];
  const entries: [string, string][] = [];
  const add = (label: string, value: string | undefined) => {
    if (value) entries.push([label, value]);
  };
  const effectLabels = {
    current: '现行有效', not_yet_effective: '尚未生效', repealed: '已废止', unknown: '效力未核实',
  };
  const originLabels = { official: '官方发布', team_compiled: '团队整理' };
  const caseLabels = { judgment: '裁判文书', typical: '典型案例', guiding: '指导性案例', mediation: '调解案例' };
  add('效力', metadata.effectStatus ? effectLabels[metadata.effectStatus] : undefined);
  add('施行日期', metadata.effectiveFrom);
  add('失效日期', metadata.effectiveUntil);
  add('适用地域', metadata.jurisdiction);
  add('发布日期', metadata.publishedOn);
  add('来源性质', metadata.origin ? originLabels[metadata.origin] : undefined);
  add('原案号', metadata.originalCaseNo);
  add('原发布编号', metadata.originalRecordId);
  add('取得时间', metadata.retrievedAt);
  add('案例性质', metadata.caseKind ? caseLabels[metadata.caseKind] : undefined);
  add('适用前提', metadata.applicabilityNote);
  add('适用范围', metadata.appliesTo);
  add('关联依据', metadata.basisIds?.join('、'));
  add('填写提示', metadata.fillNotes);
  return entries;
}

const filled = (value: string | null | undefined, fallback = '未提供') => value?.trim() ? value : fallback;

function referenceLabels(report: Report, ids: string[]): string {
  return ids.map(id => {
    const index = report.citations.findIndex(citation => citation.id === id);
    return index >= 0 ? `[${index + 1}]` : '[本次未提供该依据]';
  }).join(' ');
}

/** 屏幕阅读之外，复制与打印始终使用这一个完整文本来源。 */
export function formatReport(response: ReportResponse): string {
  const report = response.report;
  const lines: string[] = ['调解参考报告'];
  if (response.mode === 'development') lines.push('开发模式报告，仅供演示与验证。');
  lines.push(getReportStatusLabel(response), '', '一、案情概括', filled(report.summary, '本次未提供案情概括。'));

  const profile = report.caseProfile;
  lines.push('', '案情与事实', `纠纷类型：${filled(profile.disputeType)}`);
  lines.push('当事人：', ...(profile.parties.length
    ? profile.parties.map(party => `${filled(party.role)}：${filled(party.name, '未提供称呼')}`)
    : ['未提供当事人信息。']));
  lines.push('涉及金额：', ...(profile.amounts.length
    ? profile.amounts.map(amount => `${filled(amount.label)}：${filled(amount.value)}`)
    : ['未提供金额。']));
  lines.push('关键事实与材料：', ...(profile.facts.length
    ? profile.facts.map(fact => `${fact.text}\n${evidenceStatusLabels[fact.evidenceStatus]}；所需材料：${filled(fact.needMaterial)}`)
    : ['未提供结构化事实。']));

  lines.push('', '关键时限', ...((report.keyDeadlines?.length ?? 0)
    ? report.keyDeadlines!.map(deadline => `${deadline.label}：${deadline.when}`)
    : ['本次未提供关键时限。']));
  lines.push('', '调解前须确认', ...(report.importantUnknowns.length
    ? report.importantUnknowns.map(item => `${item.item}\n影响：${item.whyItMatters}\n取得方式：${item.howToObtain}`)
    : ['本次未列出待核实事项。']));

  lines.push('', '二、争议焦点', ...(report.issues.length
    ? report.issues.flatMap(issue => [issue.title, issue.analysis, referenceLabels(report, issue.citationIds)].filter(Boolean))
    : ['本次未提供争议焦点分析。']));

  lines.push('', '三、调解方案');
  if (allowsSettlement(response)) {
    lines.push(`申请人诉求：${filled(report.negotiation.claim)}`,
      `对方可能抗辩：${filled(report.negotiation.likelyDefense)}`,
      `可谈区间：${filled(report.negotiation.settlableRange)}`);
    lines.push(...(report.options.length ? report.options.flatMap(option => [
      option.title, option.content, `适用前提：${filled(option.conditions)}`,
      referenceLabels(report, option.citationIds),
    ].filter(Boolean)) : ['本次未提供调解方案。']));
  } else {
    lines.push('本次按风险或停止状态处理，不提供普通调解方案。');
  }
  lines.push(`后续处置：${filled(report.fallback, '本次未提供后续处置路径。')}`);

  lines.push('', '四、沟通建议', ...(report.talkingPoints.length
    ? report.talkingPoints.map((point, index) => `${index + 1}. ${point}`)
    : ['本次未提供沟通建议。']));

  lines.push('', '五、协议草案');
  if (allowsSettlement(response)) {
    lines.push(`基于方案：${filled(report.agreementOption, '本次未指定方案。')}`,
      filled(report.agreementDraft, '本次未提供协议草案。'));
  } else {
    lines.push('本次按风险或停止状态处理，不提供协议草案。');
  }

  lines.push('', '六、风险与依据', ...(report.notices.length
    ? report.notices.map((notice, index) => {
        const level = { info: '提示', important: '注意', urgent: '紧急' }[notice.level];
        return `风险提示 ${index + 1}【${level}】：${sanitizeNoticeText(notice.text)} ${referenceLabels(report, notice.citationIds)}`.trim();
      })
    : ['本次未列出其他风险提示。']));

  if (!report.citations.length) lines.push('', '本次未提供参考依据。');
  report.citations.forEach((citation, index) => {
    const note = citation.kind === 'law'
      ? getLawAnalysisText(citation, report)
      : cleanReferenceNote(citation.referenceNote);
    lines.push('', `[${index + 1}] ${citation.title}`, `类型：${citationKindLabels[citation.kind]}`,
      `依据编号：${citation.id}`, `定位：${filled(formatCitationLocator(citation))}`);
    if (citation.url) lines.push(`来源：${citation.url}`);
    lines.push(...citationMetadataEntries(citation).map(([label, value]) => `${label}：${value}`));
    if (note) lines.push(`${citation.kind === 'law' ? 'AI 适用分析' : '本案参考点'}：${note}`);
    lines.push('引用片段：', filled(formatCitationExcerpt(citation), '本条依据未提供引用片段。'),
      '完整原文：', filled(citation.sourceText, '本条依据未提供完整原文。'));
  });
  return lines.join('\n');
}
