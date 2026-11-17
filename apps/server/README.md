# v1 后端（apps/server）

本页说明运行方式与接口行为；实际代码基点、验收结果与剩余工作统一记录在[当前进展](../../docs/协作约定/当前进展.md)。仓库不带正式资料或审核结论，开发模拟包不能用于正式服务。
本目录不产生任何真实法律意见。本地开发态 `mode` 恒为 `development`，页面上必须持续显示开发提示。
B1 的 `createKnowledgeTools().asToolPort()` 已备好；**B4 已把发布包接到 B1 的检索目录上**（`src/content/releaseSearch.ts`），检索只在同一 release 内进行。

## 现在能做什么

两个业务接口按 `contracts/v1/api.schema.json` 跑通完整状态机：

| 方法 | 路径 | 作用 |
|---|---|---|
| POST | `/api/analysis` | 创建临时任务，返回补问或报告 |
| POST | `/api/analysis/{taskId}/answers` | 按问题 ID 提交本轮回答 |
| GET | `/api/health` | 运行模式、资料版本、模型类型、任务数 + B7 脱敏聚合信号（自加排查接口，契约里没有） |

响应按 `status` 分四种：`needs_clarification` / `completed` / `risk_priority` / `limited`。
`risk_priority` 由 urgent 规则驱动；`limited` / `stopped_by_rule` 由 stop 规则驱动。

## 启动

统一验收工具链：Node 24、npm 12.2.2。依赖版本以根lockfile为准。

```powershell
# 仓库根目录
npm ci                      # 按lockfile安装
npm --workspace @heshilao/server run dev       # 开发模式，tsx 直跑，默认 8788
```

编译后运行（`apps/server/dist/`为忽略的构建产物）：

```powershell
npm run build
node apps/server/dist/index.js
```

编译后可用`node apps/server/scripts/http_smoke.mjs`验证真实本机HTTP链路。脚本清除模型配置，只用虚构输入和内置假模型，检查补问、跳过、成文、成功重放及非法输入，结束时关闭监听，不记录案情、回答或任务凭据。

环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | 8788 | 避开旧服务的 8787 |
| `HOST` | 127.0.0.1 | 只绑定本机 |
| `HESHILAO_MODE` | development | 设为 production 时必须存在已审核发布包**且**已接入真实模型，否则一律 503 |
| `HESHILAO_TASK_TTL_MS` | 1800000 | 任务存活 30 分钟，到期 410 |
| `HESHILAO_TASK_DEADLINE_MS` | 120000 | 单任务技术截止时间；超时按技术失败处理，不是业务受限 |
| `HESHILAO_MAX_BODY_BYTES` | 65536 | 超出返回 413 |
| `HESHILAO_MAX_MODEL_CALLS` | 8 | 单任务模型调用预算（重试也计入） |
| `HESHILAO_MAX_TOOL_CALLS` | 8 | 单任务工具调用预算 |
| `HESHILAO_MAX_QUESTIONS` | 2 | 首版最多两题；只能收紧，0表示不补问 |
| `HESHILAO_MAX_ROUNDS` | 1 | 首版最多一轮；历史配置及内部覆盖均不能放宽，0表示不补问 |
| `HESHILAO_LLM_BASE_URL` | 百炼 compatible-mode | OpenAI 兼容接口地址 |
| `HESHILAO_LLM_MODEL` | 空 | 模型标识；为空视为未配置模型，用假模型 |
| `HESHILAO_LLM_KEY` | 空 | 密钥；只从环境变量读，不落盘、不入库、不进日志 |
| `HESHILAO_LLM_TIMEOUT_MS` | 20000 | 单次模型调用超时（补问阶段） |
| `HESHILAO_LLM_COMPOSE_TIMEOUT_MS` | 90000 | 成文阶段超时 |
| `HESHILAO_LLM_MAX_TOKENS` | 2000 | 单次输出上限 |
| `HESHILAO_LLM_TEMPERATURE` | 0.2 | 采样温度 |
| `HESHILAO_MAX_MATERIALS` | 8 | 单次送模材料条数上限 |
| `HESHILAO_MAX_SNIPPET_CHARS` | 600 | 送模片段字符上限；完整原文留在服务端 |
| `HESHILAO_MAX_CONTEXT_CHARS` | 12000 | 单次送模总字符上限 |
| `HESHILAO_MAX_TOOL_REQUESTS` | 3 | 单次决策允许的工具请求条数上限 |
| `HESHILAO_RELEASES_DIR` | `content/releases` | B6 正式发布包目录（相对仓库根解析，已 gitignore） |
| `HESHILAO_USE_APPROVED_RELEASE` | 空 | 设为 `1` 时开发态也载入正式发布包用于演练；生产模式总是要求正式包 |
| `HESHILAO_MAX_GLOBAL_INFLIGHT` | 8 | B7：全局同时处理的请求上限（单进程） |
| `HESHILAO_MAX_PER_CLIENT` | 30 | B7：单客户端窗口内请求上限 |
| `HESHILAO_RATE_WINDOW_MS` | 60000 | B7：单客户端滑动窗口长度 |
| `HESHILAO_OBSERVABILITY_CAPACITY` | 200 | B7：脱敏事件环形缓冲容量 |

## 测试

```powershell
npm --workspace @heshilao/server run test        # 确定性行为测试，实际数量与结果看当前进展
npm --workspace @heshilao/server run typecheck   # 含测试与脚本的类型检查
python -B -X utf8 tools/contracts/check.py      # 仓库根执行，契约/样例/链接检查
```

确定性验收使用桩替身，统一工程检查会清除`HESHILAO_*`模型配置。直接运行上述npm测试前也须清除真实模型环境变量，避免默认依赖把本机密钥带入测试；真实模型检查单独显式启动。

## 引用兼容与拒绝后的处置

公开Report继续输出纯文本话术与协议，内部ModelReport兼容纯字符串及带`citationIds`对象。引用收集覆盖话术、协议和类案参考点；出处仍只从本任务取得的同一发布包材料补齐，不要求模型在其他字段重复ID。

主报告出现不可用引用时，明确声明且全部有效的内容保留；无法证明独立于被拒依据的无引用内容一并移除，包括旧字符串、漏引用对象和v2自由文本。摘要退为标明“当事人陈述”的原输入摘要，并显示移除提示。无被拒主报告依赖时保持旧字符串兼容；候选类案注记自身无效时只丢弃该注记。此策略防止已发现的被拒义务换字段继续输出，不证明所有模型文字的法律适用正确。

同文规则提示合并后台实际依据和最高提示级别；协议的方案名称只能指向最终保留的方案。任务时间或模型调用预算耗尽时，当次错误即不可重试；仍有剩余预算的临时故障保留原补问供重试。

真实验收单独启动，必须显式 `--real`，否则退出码 2 并打印「未运行」：

```powershell
HESHILAO_LLM_MODEL=deepseek-v4.1-flash-1017 npm exec tsx apps/server/scripts/b4_real.ts -- --real --data-dir "<本机语料目录>"
# 完整语料只在本机参赛包 demo/data；--out 指定记录文件，默认 docs/协作约定/真实验收记录_B4.md
```

B1 的资料迁移体检与检索探针（仓库根目录执行，完整私有语料只在本机、不入库）：

```powershell
npm exec tsx apps/server/scripts/b1_gaps.ts -- --data-dir demo/data --label "仓库占位语料" --out docs/协作约定/资料缺项_B1.md
npm exec tsx apps/server/scripts/b1_probe.ts -- --data-dir demo/data
```

## 资料层（B1）

| 文件 | 作用 |
|---|---|
| `src/content/legacySource.ts` | 在 `node:vm` 沙箱读旧 JS，归一成统一记录，生成稳定 ID 与缺项 |
| `src/content/catalog.ts` | bigram 索引、口语改写、最低分阈值、`coverage` 判定 |
| `src/tools/toolResult.ts` | 投影成 `tool.schema.json` 的 Result 并用 Ajv 校验；提供 `asToolPort()` |
| `src/content/fixtures.ts` | 字段齐全的虚构开发样例，全部带「开发模拟·虚构」标记 |
| `tests/b1.test.ts` | 独立目录加载、ID 稳定与不撞号、结果契约、口语/混合/范围外检索 |

说明文档：[资料映射_v1](../../docs/协作约定/资料映射_v1.md)（字段口径唯一来源）、[资料缺项_B1](../../docs/协作约定/资料缺项_B1.md)、[交接_B1](../../docs/协作约定/交接_B1.md)（含旧字段实测附录）。
迁移资料一律 `draft`；**按 1b4571e 的 C1，案例不把 `facts/issues/outcome` 拼成 `sourceText`**，原文与元数据已按 C1 补录（见 `tools/content/README.md`）；仍有 68 条案例缺独立原文、法条改用法规级施行日期。缺项者 strict 检索时不进入结果。

完整私有语料体检结论：**合法 tool Result = 2257 / 2325**（补录前 19）。剩余 68 条缺独立原文，需回原始发布页核对；补录内容仍是 `draft`，不等于已审核。

## 发布包、规则与引用（B3）

| 文件 | 作用 |
|---|---|
| `src/content/release.ts` | `ReleaseBundle` 统一表示；`loadReleaseDocument()` 先过 `release.schema.json` 再做业务可用性检查；`isProductionReady()` / `assertProductionReady()` |
| `src/content/devRules.ts` | 带「开发模拟」标记的规则样例，覆盖 urgent／stop／limit／ask／guide／draft／retired |
| `src/rules.ts` | 未知规则 ID 拒绝、草稿停用不生效、效果累积到 `RuleState`、`effectOutcome()` |
| `src/citations.ts` | 规则 basisIds 受控读取、引用负例拦截、发布包权威副本覆盖自造出处、`CitationAudit` |
| `src/agent.ts` | 每个模型动作前解析规则；urgent／stop 立即短路；材料与规则状态挂在 Task 上跨请求保留 |
| `tests/b3.test.ts` | 21 项行为验收，响应逐条过 `api.schema.json` |

硬约束：

- 模型只给规则 ID 与引用 ID；`effect` 由后台按当前发布包解析，出处由后台从**本任务实际取得并登记**的材料补齐。
- 整库存在但本任务未取得、重复 ID、引用不存在、错误原文／URL、跨 release，全部拦截；工具的伪造内容不进响应。
- 同一任务锁定 `releaseId`，中途换版返回 503，不静默切版本。
- **正式发布包仍不存在**：受控审核记录指纹属 B6，`loadReleaseDocument()` 载入的发布包 `reviewed` 恒为 `false`，生产模式一律 503。开发测试不得把模拟规则改成已审核。

交接与待办：[交接_B7](../../docs/协作约定/交接_B7.md)、[交接_B6](../../docs/协作约定/交接_B6.md)、[交接_B4](../../docs/协作约定/交接_B4.md)、[真实验收记录_B4](../../docs/协作约定/真实验收记录_B4.md)、[交接_B3](../../docs/协作约定/交接_B3.md)、[业务规则待审核清单_B3](../../docs/协作约定/业务规则待审核清单_B3.md)。

## 资料与规则维护发布（B6）

命令行入口见 `tools/content/README.md`。生产模式只载入通过受控审核记录与内容指纹校验的正式发布包；缺包或校验失败返回 503。

| 文件 | 作用 |
|---|---|
| `src/content/releaseTools.ts` | CSV 读写、中文枚举映射、`@file` 受控读取、行级缺项、内容指纹、审核记录、原子发布与回退 |
| `src/content/approvedRelease.ts` | 唯一把 `reviewed` 置为 true 的入口；校验 `current.json`／manifest／审核记录／缺项清单指纹 |
| `scripts/content.ts` | `init`／`import`／`check`／`preview`／`approve`／`publish`／`rollback`／`list`／`retire` |
| `tests/b6.test.ts` | 21 项演练与负例验收，全部在临时目录用虚构样例，不读真实语料 |

硬约束：

- 维护表写「已审核」**不能**触发发布；必须检查通过 + 人工确认的审核记录 + 内容指纹一致。
- 相同 `releaseId` 不得换内容；审核后改文必须重新审核。
- `--allow-gaps` 必须配人工签署的缺项清单，**只跳过资料，不跳过规则**。
- 发布先验证到临时目录再原子切换，失败保留旧版；回退只切 `current` 指针，不删文件。
- 退役清理只列候选，不自动删除；按用户纪律由人工确认无存活任务引用后处理。

## B7 可准备部分：脱敏可观测与限额

**只完成依赖已满足的后端准备部分**；公网部署、前端联调、正式资料审核、B5 联网均未做，生产模式继续 503。详见 [交接_B7](../../docs/协作约定/交接_B7.md)。

| 文件 | 作用 |
|---|---|
| `src/observability.ts` | 脱敏事件白名单 + 断言；案情/回答/密钥/taskId/未知字段一律拒写并计数；引用审计转固定原因码 |
| `src/rateLimit.ts` | 全局并发 + 单客户端滑动窗口；独立幂等 release 句柄；不记录身份键 |
| `tests/b7.test.ts` | 17 项验收：脱敏断言、限额、任务隔离、健康检查脱敏、清理 |

硬约束：

- 日志/事件只含固定枚举、计数、耗时、releaseId、原因码；**不记案情/回答/模型原文/密钥/taskId**。
- 被限额的请求不计预算、不建任务、不调用模型；限额释放独立幂等，迟到结果不误伤别的请求。
- `/api/health` 只回脱敏聚合计数，不含事件明细、身份键或 taskId（契约里没有 health，属自加排查接口）。
- **单进程实现**：多实例部署必须换共享存储（如 Redis）并按可信反代解析真实 IP，否则全局上限失效、身份键可伪造。
- 观测是内存环形缓冲，掉电即失，未落盘、未接外部收集；真实落点依赖平台确定后实现。

GET `/api/health` 新增字段（其余保持兼容）：

```json
{
  "limits": { "globalInFlight": 0, "maxGlobalInFlight": 8, "maxPerClient": 30, "windowMs": 60000 },
  "telemetry": {
    "requestOutcomes": { "completed": 3 },
    "rateLimited": 0,
    "citationAudits": 3,
    "sensitiveDropped": 0,
    "buffer": 6
  }
}
```

## 真实模型（B4）

| 文件 | 作用 |
|---|---|
| `src/model/openaiClient.ts` | OpenAI 兼容客户端：超时、禁用思维链、强制 JSON；错误脱敏，不回传上游响应体 |
| `src/model/prompts.ts` | 系统提示词与送模上下文：规则完整给出，材料按条数／片段长度／总量三重限制，片段与原文分开 |
| `src/model/deepseekModel.ts` | `ModelPort` 真实实现：按 action 分支精确校验决策；`citations` 只留 id；非法 `status` 在 `limitedReason` 合法时归一为 `limited` |
| `src/content/releaseSearch.ts` | 把发布包投影成 B1 的 `ContentRecord`，用 `Catalog` 在同一 release 内检索 |
| `scripts/b4_real.ts` | 真实验收：必须显式 `--real`，缺密钥时写「未运行」并退出码 2，只记录模型标识／耗时／调用数／资料版本 |
| `tests/b4.test.ts` | 17 项确定性验收，桩替身拦截网络，不消耗额度 |

硬约束：

- 模型只给规则 ID 与引用 ID；`effect` 由后台按当前发布包解析，出处由后台从本任务实际取得的材料补齐。
- 白名单外的工具名、越界的检索参数、单次超限的工具条数，一律拒绝，不「尽力执行」。
- 决策不合契约时允许**一次**带修正提示的重试，重试计入任务预算；再犯即模型失败。
- 已有材料还反复要求检索，提示一次直接成文，再犯即报错。
- 预算耗尽与超时一律 `retryable=false`；技术失败不伪装成业务受限（`limitedReason`）。
- 送模片段有上限，但**原文结尾、适用前提与来源定位必须保留**，不靠截断蒙混过关。
- **正式发布包仍不存在**：受控审核记录指纹属 B6，`ReleaseBundle.reviewed` 恒为 `false`；生产模式同时要求「已审核发布包」与「已接入真实模型」，否则一律 503。

## 字段从哪来

- 字段定义：`contracts/v1/api.schema.json`（唯一来源）
- TS 类型：`src/types/api.ts`，由 `npm run gen:types` 生成，**不要手改**
- 字段含义：`docs/协作约定/字段对照_v1.md`，同样由脚本从 Schema 生成
- 错误码到 HTTP 状态的映射：运行时读 `contracts/v1/http.json`，代码里不另抄

改了 Schema 之后要跑：`npm run gen:types`，以及在仓库根跑 `python -B -X utf8 tools/contracts/gen_field_doc.py`。

## 本卡刻意没做的事

| 没做 | 原因 |
|---|---|
| 正式发布包与受控审核结论 | B6 已交付**机制**，但真实资料需队友审核后在私有目录生成；仓库只有开发模拟包 |
| 受控联网 | B5，且需正式来源白名单 |
| 语义检索 | 仍是 B1 的中文 bigram 检索，召回质量待 B6 后由队友用代表样例核定 |
| 公网部署、HTTPS、可信代理 IP、日志落盘、多实例共享限额、并发压测 | B7 公网交付部分（平台未定 + 依赖未满足） |
| 前端联调、打印 | 前端 F 卡（协作者负责，未开始） |
| `npm run build` | `.gitignore` 缺 `dist` 规则，属共享区未擅改；类型检查已覆盖编译 |
| 真实召回质量与法律适用评估 | 需法学院队友用代表样例人工评阅，属业务审核范围 |

**生产模式现在一律 503**：`assertProductionReady()` 在 `mode=production` 且发布包未审核／空资料／空规则时拒绝；真实模型未配置同样拒绝，防止用假模型或开发模拟资料冒充正式服务。
