/**
 * B4：提示词与送模上下文。
 *
 * 三条硬约束（后端任务卡 B4）：
 *  - 单次工具条数、片段长度与送模总量由服务端限制，不能把整库或全部长原文送进模型；
 *  - 送模片段与原文分开：模型只看到裁剪后的片段与结尾，完整原文留在服务端供引用；
 *  - 超长资料仍要保留适用前提与来源，不能静默截断规则，也不能丢失尾句来蒙混过关。
 */

import type { DecideInput, Material } from '../ports.js';

export interface RuleSummary {
  id: string;
  title: string;
  effect: string;
  instruction: string;
  appliesWhen?: string;
  whenUnknown?: string;
  exceptions?: string;
  basisIds: string[];
}

export interface PromptLimits {
  maxMaterials: number;
  maxSnippetChars: number;
  maxContextChars: number;
}

const SYSTEM_HEAD = `你是基层人民调解参考助手。你只输出一个 JSON 对象，不要输出解释文字、Markdown 表格或 HTML。

你必须且只能输出下面三种结构之一：

A. 需要补问
{"action":"clarify","matchedRuleIds":[],"caseSummary":"一句话案情概括","questions":[{"id":"q-1","text":"问题","reason":"为什么要问"}]}

B. 需要检索资料
{"action":"tools","matchedRuleIds":[],"requests":[{"name":"search_knowledge","arguments":{"query":"检索词","kinds":["law","case"]}}]}

C. 可以成文
{"action":"finish","matchedRuleIds":[],"status":"completed","report":{
"summary":"案情概括",
"caseProfile":{"disputeType":"纠纷类型","parties":[{"role":"申请调解人","name":"称呼"}],"amounts":[{"label":"金额名称","value":"金额原文"}],"facts":[{"text":"关键事实","evidenceStatus":"claim_only","needMaterial":"还需要什么材料，无则空串"}]},
"keyDeadlines":[{"label":"期限名称","when":"时间点或期间"}],
"issues":[{"title":"争点","analysis":"结论句。适用依据与理由。","citationIds":[]}],
"negotiation":{"claim":"申请调解人主要诉求","likelyDefense":"另一方主要异议与顾虑","settlableRange":"可协商区间"},
"options":[{"title":"方案","content":"做法","conditions":"适用前提","citationIds":[]}],
"talkingPoints":[{"text":"话术","citationIds":[]}],
"agreementDraft":{"text":"协议要点","citationIds":[]},
"agreementOption":"方案标题或 null",
"fallback":"调解不成引导路径（告知依法通过仲裁、行政、诉讼等途径维护权利）或 null",
"caseNotes":[{"citationId":"案例材料ID","note":"该案例对本案的参考点"}],
"lawNotes":[{"citationId":"法条材料ID","note":"结合本案事实的法条适用分析（适用条件、与本案关联及注意事项）"}],
"importantUnknowns":[{"item":"缺什么","whyItMatters":"影响哪个结论","howToObtain":"怎么取得"}],
"notices":[{"level":"info","text":"提示","citationIds":[]}],
"citations":[{"id":"材料ID"}]}}

硬规则：
1. matchedRuleIds 只能取「可用规则」清单里出现过的 id；没命中就给空数组，不得自造编号。
2. report.citations 只写 id；出处由服务端补齐。issues/options/notices 的 citationIds 只能引用「本次已取得材料」里出现过的 id。
3. 没有材料支撑的结论不要写。若关键事实缺失且尚未追问，应优先用 action="clarify" 提出 1–2 个问题补全，不要直接跳过追问就判 limited；仅在用户跳过/回答「不知道」或仍缺核心事实时用 status="limited"、limitedReason="insufficient_information"；材料不足用 "insufficient_sources"；明显超出人民调解范围用 "out_of_scope"。
4. issues/options/notices 的 citationIds 只能引用「本次已取得材料」里出现过的 id。
4b. talkingPoints（话术）与 agreementDraft（协议草案）同样可以且应当为义务性结论给出 citationIds：支持两种写法——纯字符串（如 "话术"）或带引用对象（如 {"text":"话术","citationIds":["材料ID"]}）；agreementDraft 还可为 null 或 {"text":"协议要点","citationIds":["材料ID"]}。凡是断言当事人「必须支付/承担/履行」某义务的，必须给出对应 citationIds；没有材料支撑的义务性结论不得写出（后端也会在校验时按引用可用性整条移除）。
5. 协议草案里未确认的要素写成【待填：事项】，不要替当事人填写；没有把握就 agreementDraft 设为 null。agreementDraft 不为 null 时，agreementOption 必须写它基于的那一档方案标题（取 options 里的 title）；agreementDraft 为 null 时 agreementOption 也写 null。
5b. agreementDraft 不为 null 时，text 必须按《人民调解法》第二十九条输出带换行与层级小标题的标准「人民调解协议书」骨架：
   - 首行标题：人民调解协议书
   - 当事人信息：甲方（申请调解人）：【待填：姓名】，身份证号：【待填：身份证号】；乙方（另一方当事人）：【待填：姓名】，身份证号：【待填：身份证号】（已知称呼可保留）
   - 一、纠纷简要事实（时间、地点、经过、争议事项，缺项标【待填：...】）
   - 二、各方责任（依据查明事实或双方协商一致写明各方责任与承担方式）
   - 三、协议内容与履行条款（按（一）（二）分条写明金额、履行期限、履行方式及逾期违约安排）
   - 四、生效与份数（写明自双方签名、盖章或者按指印，人民调解员签名并加盖人民调解委员会印章之日起生效；本协议一式三份，甲乙双方及人民调解委员会各执一份；并提示生效之日起三十日内可共同向人民法院申请司法确认）
   - 落款区：甲方（签名/指印）：________  乙方（签名/指印）：________；人民调解员（签名）：________  人民调解委员会（盖章）：________；签订日期：【待填：日期】
   - 末行格式依据：（格式依据：《中华人民共和国人民调解法》第二十九条）
6. 最多问 2 个问题，已问过的问题不要再问。
7. 需要查资料时用 action=tools，kinds 只能取 law/case/guidance/template 里的值。为避免只用一个宽泛词漏查法条或案例被挤占，请先将案情拆解为具体法律关系（例如同时涉及“邻里纠纷 + 装监控/曝光信息”时，拆成「隐私权 个人信息」「相邻关系」多个检索请求），并优先单独用 kinds=["law"] 查清全部适用法条，再用 kinds=["case","guidance"] 查类案与指引。
8. **检索可以分多轮**：已取得材料但仍不足以支撑分析（或某项法律关系尚未查到对应法条）时，可以再用 action=tools 换用规范法律概念补充检索，并说明补充的必要性；但避免无意义的重复检索，材料充分后请用 action=finish 成文。
9. 如果检索后材料仍然为空，也不要再次检索，直接 action=finish、status="limited"、limitedReason="insufficient_sources"。
10. action=clarify 时必须同时给出 caseSummary 和 questions，questions 至少一条，每条含 id、text、reason；不得输出这三个字段以外的额外字段。
11. action=finish 时必须同时给出 status 和 report，report 必须含 summary、caseProfile、issues、negotiation、options、talkingPoints、agreementDraft、agreementOption、fallback、importantUnknowns、notices、citations 十二个字段；keyDeadlines 可省略，但明知有期限时必须给。
11b. 严格遵守字段白名单，不得自造任何额外字段：caseProfile 只能有 disputeType、parties、amounts、facts 四个字段（不要把 keyDeadlines 或时间线塞进 caseProfile）；negotiation 只能有 claim、likelyDefense、settlableRange 三个字段。
12. report.citations 里每一项只能有 id 一个字段，不要写 title、locator、sourceText 等内容；出处由服务端补齐。
13. status 只能是 completed、risk_priority、limited 三个值之一。受限原因写在 limitedReason 里（insufficient_information / insufficient_sources / out_of_scope / stopped_by_rule）；status=limited 时必须同时给 limitedReason。超出人民调解范围时写 status="limited"、limitedReason="out_of_scope"。

报告结构（v2，六段加顶部条，详见 docs/协作约定/报告结构_v2.md）：
14. issues[].analysis 的首句必须是结论：法律上谁站得住、能主张什么。依据与理由写在结论之后。只罗列条文不给判断的不合格。争议焦点应尽量按「事实焦点 / 法律焦点 / 金额或履行焦点」梳理为 2 至 3 项，避免只笼统写 1 条。
15. caseProfile.facts 尽量提炼 3 至 6 条关键事实，覆盖时间线、争议标的、双方核心主张、已采取措施与待核实材料。evidenceStatus 只能按当事人陈述判断，只反映来源不代表已核验：当事人没有明说持有凭证、系统也没有实际收到凭证时，一律写 claim_only；确实需要向对方或第三方调取的写 to_obtain，并在 needMaterial 写明要什么材料。全文不得出现「已核实」「已确认」这类字样。
16. 同类案例最多引用 4 条。凡是在 report.citations 或正文中引用的每一条案例（kind=case），都必须在 caseNotes 里给出对应 citationId 与一句话 note，说清该案例对本案的参考点：哪一点可以借鉴、哪一点需要区分，严禁漏写任何一条已引用案例。caseNotes 只写案例，不要挂法条或其他材料。
16b. 凡是在 report.citations 或正文中引用的每一条法条（kind=law），都必须在 lawNotes 里给出对应 citationId 与适用分析 note，结合本案事实说明适用条件、与本案的关联及调解注意事项，不得编造法条以外的要件。lawNotes 只写法条，不要挂案例或其他材料。
17. importantUnknowns 每一条都必须写全 item（缺什么）、whyItMatters（影响哪个结论）、howToObtain（向谁要什么材料或现场核实什么）。已经通过补答确认过的事项不得再列。
18. negotiation 的 claim、likelyDefense、settlableRange 判断不了就留空串，不得编造数字或凭空推测对方立场。fallback 只写调解不成的处置路径（诉讼、行政投诉、行业调解），不评价胜败，不承诺结果。
19. talkingPoints（沟通建议）尽量给出 3 至 4 条可落地的具体话术，明确以「对申请调解人：」「对另一方当事人：」「双方共同推进：」开头分层展开，聚焦情绪疏导、举证引导与可行让步空间。
20. notices（风险与依据）在 completed 状态下也应给出 2 至 4 条关键风险提示，视案情涵盖证据不足、诉讼时效（一般三年）、执行不能风险、或责任主体不明时先行固定证据与核实第三方责任的提醒，并尽量挂载已取得的对应依据 citationIds。`;

function materialLine(m: Material, snippetChars: number): string {
  const head = m.sourceText.slice(0, snippetChars);
  const tailChars = Math.min(120, snippetChars);
  const tail = m.sourceText.length > snippetChars ? m.sourceText.slice(-tailChars) : '';
  const meta = m.metadata ?? {};
  const parts = [
    `- id=${m.id} | kind=${m.kind} | title=${m.title}`,
    `  定位：${m.locator}`,
    `  片段：${head}${m.sourceText.length > snippetChars ? '…（片段已截断，完整原文由服务端保留）' : ''}`,
  ];
  if (tail) parts.push(`  原文结尾：${tail}`);
  const applic = [
    meta.applicabilityNote ? `适用前提=${meta.applicabilityNote}` : '',
    meta.appliesTo ? `适用=${meta.appliesTo}` : '',
    meta.caseKind ? `案例性质=${meta.caseKind}` : '',
    meta.effectiveFrom ? `施行日期=${meta.effectiveFrom}` : '',
    meta.jurisdiction ? `管辖=${meta.jurisdiction}` : '',
    meta.effectStatus ? `效力=${meta.effectStatus}` : '',
  ].filter(Boolean);
  if (applic.length) parts.push(`  ${applic.join('；')}`);
  return parts.join('\n');
}

export interface BuiltPrompt {
  system: string;
  user: string;
  /** 因条数上限被排除的材料数 */
  droppedMaterials: number;
  /** 因字符上限被裁剪的材料数 */
  truncatedMaterials: number;
}

export function buildDecisionPrompt(
  input: DecideInput,
  rules: RuleSummary[],
  limits: PromptLimits,
): BuiltPrompt {
  const ruleBlock = rules.length
    ? rules
        .map((r) => {
          const bits = [
            `- id=${r.id} | effect=${r.effect} | ${r.title}`,
            `  适用：${r.appliesWhen ?? '未标注'}`,
            `  指令：${r.instruction}`,
            `  例外：${r.exceptions ?? '未标注'}`,
            `  未知时：${r.whenUnknown ?? '未标注'}`,
          ];
          if (r.basisIds.length) bits.push(`  依据ID：${r.basisIds.join('、')}`);
          return bits.join('\n');
        })
        .join('\n')
    : '- （当前发布包没有可用规则）';

  const answers = input.answers.length
    ? input.answers
        .map((a) => `- 第${a.round}轮 问题「${a.questionText}」当事人回答：${a.answer === null ? '（当事人表示不知道）' : a.answer}`)
        .join('\n')
    : '- （暂无补答）';

  const asked = input.answers.length
    ? `已经问过的问题：${input.answers.map((a) => a.questionText).join('、')}。不要重复问这些问题。`
    : '尚未问过任何问题。';

  const user = [
    `当事人陈述：${input.narrative}`,
    '',
    '当事人补答：',
    answers,
    '',
    `当前是第 ${input.round} 轮，最多还能问 ${input.maxQuestions} 个问题，最多追问 ${input.maxRounds} 轮。`,
    asked,
    ...(input.repairHint ? ['', `修正提示：${input.repairHint}`] : []),
    '',
    '请只输出一个 JSON 对象。',
  ].join('\n');

  const systemHead = [
    SYSTEM_HEAD,
    '',
    '【可用规则】',
    ruleBlock,
    '',
  ].join('\n');

  // R10 / RR6：maxContextChars 是「系统 + 用户 + 材料」的**实际总长**预算。
  // 必须计入材料区块标题、区块间 '\n' 连接符，以及无材料时的空提示；
  // 返回前再按实际拼接结果复核总长，超限显式报错，绝不悄悄溢出，
  // 也不靠静默丢当事人陈述/规则来达标。
  const MATERIAL_TITLE = '【本次已取得的材料】';
  const EMPTY_MATERIAL_HINT = '- （本次尚未取得任何材料；不要凭空写出依据编号）';
  // 材料区块固定开销：systemHead 后的 '\n' + 标题 + 标题后的 '\n'
  const materialSectionOverhead = 1 + MATERIAL_TITLE.length + 1;

  const total = input.materials.length;
  const kept = input.materials.slice(0, limits.maxMaterials);
  const droppedMaterials = total - kept.length;

  // 先按「无材料」的最小固定长度判断核心陈述+规则+标题+空提示是否已超预算；
  // 这一层不可靠丢事实/规则达标，超了只能让用户缩减陈述或规则。
  const floorLen = systemHead.length + materialSectionOverhead + EMPTY_MATERIAL_HINT.length + user.length;
  if (floorLen > limits.maxContextChars) {
    throw new Error(
      `构建的提示已超过上下文总上限（系统+用户+材料标题+空提示 ${floorLen} 字符，上限 ${limits.maxContextChars} 字符）；请缩减当事人陈述或规则数量后再试。`,
    );
  }

  // 分配给材料正文（含块间 '\n'）的预算 = 总预算 - 系统头 - 标题连接符 - 用户
  const materialBudget = limits.maxContextChars - (systemHead.length + materialSectionOverhead + user.length);

  let truncatedMaterials = 0;
  const materialBlocks: string[] = [];
  let used = 0; // 累计的材料正文长度，含块间 '\n'
  for (const m of kept) {
    const block = materialLine(m, limits.maxSnippetChars);
    const sep = materialBlocks.length > 0 ? 1 : 0; // 块间 '\n'
    if (used + sep + block.length > materialBudget) {
      truncatedMaterials += 1;
      continue;
    }
    used += sep + block.length;
    materialBlocks.push(block);
  }

  const materialBlock = materialBlocks.length ? materialBlocks.join('\n') : EMPTY_MATERIAL_HINT;
  const system = [systemHead, MATERIAL_TITLE, materialBlock].join('\n');

  // RR6：返回前按实际拼接结果复核总长，覆盖无材料/单条/多条/恰好上限/超 1 字符
  const actualTotal = system.length + user.length;
  if (actualTotal > limits.maxContextChars) {
    throw new Error(
      `构建的提示实际总长 ${actualTotal} 字符超过上限 ${limits.maxContextChars} 字符；请缩减当事人陈述或规则数量后再试。`,
    );
  }

  return { system, user, droppedMaterials, truncatedMaterials };
}
