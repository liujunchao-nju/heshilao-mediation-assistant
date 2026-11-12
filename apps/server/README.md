# v1 后端（apps/server）

状态：**B0/B1/B2/B3 已完成；服务默认仍是假模型 + 从发布包取数的开发工具，资料与规则都是开发模拟包。**
本目录不产生任何真实法律意见，`mode` 恒为 `development`，页面上必须持续显示开发提示。
B1 的 `createKnowledgeTools().asToolPort()` 已备好，但按任务卡范围**仍未接进默认依赖**，新版检索工具接线属 B4。

## 现在能做什么

两个业务接口按 `contracts/v1/api.schema.json` 跑通完整状态机：

| 方法 | 路径 | 作用 |
|---|---|---|
| POST | `/api/analysis` | 创建临时任务，返回补问或报告 |
| POST | `/api/analysis/{taskId}/answers` | 按问题 ID 提交本轮回答 |
| GET | `/api/health` | 运行模式、资料版本、任务数（自加排查接口，契约里没有） |

响应按 `status` 分四种：`needs_clarification` / `completed` / `risk_priority` / `limited`。
`risk_priority` 由 B3 的 urgent 规则驱动；`limited` / `stopped_by_rule` 由 stop 规则驱动。

## 启动

前置：Node >= 22（架构文档目标为 Node 24，本机只有 22.22.2，已在交接里记录偏差）。

```powershell
# 仓库根目录
npm install                 # 首次
npm --workspace @heshilao/server run dev       # 开发模式，tsx 直跑，默认 8788
```

编译后运行（注意：`.gitignore` 目前没有 `dist` 规则，`git add -A` 会误暂存编译产物）：

```powershell
npm run build
node apps/server/dist/index.js
```

环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | 8788 | 避开旧服务的 8787 |
| `HOST` | 127.0.0.1 | 只绑定本机 |
| `HESHILAO_MODE` | development | 设为 production 时必须存在已审核发布包，否则一律 503 |
| `HESHILAO_TASK_TTL_MS` | 1800000 | 任务存活 30 分钟，到期 410 |
| `HESHILAO_MAX_BODY_BYTES` | 65536 | 超出返回 413 |
| `HESHILAO_MAX_MODEL_CALLS` | 8 | 单任务模型调用预算 |
| `HESHILAO_MAX_TOOL_CALLS` | 8 | 单任务工具调用预算 |
| `HESHILAO_MAX_QUESTIONS` | 2 | 每轮最多几问（业务上限待队友确认） |
| `HESHILAO_MAX_ROUNDS` | 2 | 最多追问几轮 |

## 测试

```powershell
npm --workspace @heshilao/server run test        # 51 项验收（B0/B1/B2 30 + B3 21）
npm --workspace @heshilao/server run typecheck   # 含测试与脚本的类型检查
python -B -X utf8 tools/contracts/check.py      # 仓库根执行，168 项契约/样例/链接检查
```

B1 的资料迁移体检与检索探针（仓库根目录执行，完整私有语料只在本机、不入库）：

```powershell
npm exec tsx apps/server/scripts/b1_gaps.ts -- --data-dir demo/data --label "仓库占位语料" --out docs/协作约定/资料缺项_B1.md
npm exec tsx apps/server/scripts/b1_probe.ts -- --data-dir demo/data
# 对完整语料：把 --data-dir 指向参赛包 demo/data；只打印内部 ID 与覆盖率，不打印案例正文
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

交接与待办：[交接_B3](../../docs/协作约定/交接_B3.md)、[业务规则待审核清单_B3](../../docs/协作约定/业务规则待审核清单_B3.md)。

## 字段从哪来

- 字段定义：`contracts/v1/api.schema.json`（唯一来源）
- TS 类型：`src/types/api.ts`，由 `npm run gen:types` 生成，**不要手改**
- 字段含义：`docs/协作约定/字段对照_v1.md`，同样由脚本从 Schema 生成
- 错误码到 HTTP 状态的映射：运行时读 `contracts/v1/http.json`，代码里不另抄

改了 Schema 之后要跑：`npm run gen:types`，以及在仓库根跑 `python -B -X utf8 tools/contracts/gen_field_doc.py`。

## 本卡刻意没做的事

| 没做 | 原因 |
|---|---|
| 接真实 DeepSeek | B4。`src/ports.ts` 的 `ModelPort` 就是为换实现留的接口 |
| 把 B1 检索接进默认依赖 | B4「新版检索工具接线」。B3 的工具是从同一发布包取数的开发用 `createFakeTools()` |
| 正式发布包、审核凭据与维护发布工具 | B6。现在只有开发模拟包，`reviewed=false` |
| 受控联网 | B5，且需正式来源白名单 |
| 并发压测、公网、前端联调、打印 | B7 / 前端 F 卡 |
| `npm run build` | `.gitignore` 缺 `dist` 规则，属共享区未擅改；类型检查已覆盖编译 |

**生产模式现在一律 503**：`assertProductionReady()` 在 `mode=production` 且发布包未审核／空资料／空规则时直接拒绝，防止开发模拟资料被当成正式服务。
