# PR #2 复审说明：后端 R1–R10 审查问题修复

你好，这是 PR #2 的复审说明。你之前在 PR #2 上提了 10 项问题（5 个 P1、5 个 P2），我已按审查报告的顺序逐项修复、独立提交，未做任何合并或部署。下面逐项说明修复点与验证结果，供你复审。

## 修复清单（按你提出的顺序）

| 编号 | 优先级 | 问题 | 修复提交 | 修复要点 |
|---|---|---|---|---|
| R1 | P1 | 补答遇可重试模型失败后同一轮无法重试；预算被回滚 | `8994bed` | 提交补答前先暂存 prevAnswersLen/prevRound/prevPending；advance 成功后才写入，失败则回滚本轮、保留同一 clarificationId 供重试，预算不回滚 |
| R2 | P1 | 后续模型上下文丢失问题与答案的对应关系 | `02fb8f1` | 补答携带 questionText 原文；提示词渲染“第N轮 问题「原文」当事人回答：…”与“已问问题”原文，yes/no 在后续调用中有事实含义 |
| R3 | P1 | 不允许有理由的后续检索；登记规则依据时阻断首次检索 | `c8fd32e` | 删除 tools 分支“材料非空必须成文”硬阻断，改为软提示；防循环由 task.budget.toolCalls 与 MAX_TOOL_HOPS 负责；提示词允许分多轮检索 |
| R4 | P2 | 用户补答窗口被模型处理时限耗尽 | `0a9bcdb` | advance 入口重置处理时限 deadlineAt = now + taskDeadlineMs，与用户补答 TTL（expiresAt）解耦 |
| R5 | P2 | 服务端未强制追问轮数上限 | `7736cf3` | clarify 分支达 maxClarificationRounds 时返回 clarificationCapReport 终态（status=limited, limitedReason=insufficient_information）；本轮问题 ID 强制唯一且与已问去重；无有效新问题时同样收尾为 limited |
| R6 | P1 | 无效依据触发修正后，原结论仅删 id 留原文 | `c063d66` | finishReport 实际移除引用不被支持的依赖结论（issue/option/notice），而非仅清 citationIds；记入审计 rejected |
| R7 | P1 | 清单自报 kind 错误可跳过真实规则 | `4a14f06` | checkWorkdir 先校验字段完整性，再查 seen 实际记录类型；任何真实 rule 一律拒绝跳过并报错；缺口声明 kind 必须与实际记录类型一致 |
| R8 | P2 | 后台解析的 limit 规则说明未进入报告 | `e2bf277` | 命中规则（limit/urgent/stop）时，把 outcome.notices 的 instruction 文案按文案去重强制注入 report.notices，模型漏带也补 |
| R9 | P2 | 终态 caseSummary 使用早前 clarify 阶段概括 | `1b6c270` | finishReport 与 ruleDrivenReport 终态 caseSummary 改用 report.summary（含补答带来的新事实） |
| R10 | P2 | 上下文总量未受限，可能溢出模型上下文 | `c1e0f92` | maxContextChars 改为“系统头+用户陈述+材料”真实总预算；先固定 system+user 字符数，剩余才分配材料；核心陈述/规则本身超限显式抛错，绝不悄悄溢出 |

基线提交：`0b327d5`（审查基点）。

## 验证结果

- 审查复现基准 `apps/server/review/pr2/review-repros.test.ts`：修复前 0/10，现 **10/10 全绿**（R1–R10 全部转绿）。该基准为未跟踪文件，不随应用代码提交。
- 后端全量测试 `npm test`：**106/106 通过**，无回归。
- 类型检查 `npm run typecheck`（`tsc -p tsconfig.check.json`，开启 noUncheckedIndexedAccess）：**0 错误**。
- 既有单测曾编码旧错误行为（R3/R6/R7 相关用例），已改写为断言新正确行为，**未删断言、未改契约、未把测试规则改成正式规则**。

## 纪律与待办

- 未合并 main、未部署、未代你对外发言。
- `apps/server/review/`（R1–R10 复现基准）保持未跟踪、不随代码提交，符合约定。
- 请你复审以上 10 项；复审通过后，由我（经你授权）执行“合并 PR #2 到 main”。

如某项修复的实现选择（如 R6 返回 completed 而非 503、R10 显式抛错）与你的预期不同，欢迎在 PR 中讨论，我会据反馈调整。
