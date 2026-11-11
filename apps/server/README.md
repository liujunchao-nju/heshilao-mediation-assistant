# v1 后端（apps/server）

状态：**B2 已完成接口骨架，模型与工具都是假的，资料是开发模拟包。**
本目录不产生任何真实法律意见，`mode` 恒为 `development`，页面上必须持续显示开发提示。

## 现在能做什么

两个业务接口按 `contracts/v1/api.schema.json` 跑通完整状态机：

| 方法 | 路径 | 作用 |
|---|---|---|
| POST | `/api/analysis` | 创建临时任务，返回补问或报告 |
| POST | `/api/analysis/{taskId}/answers` | 按问题 ID 提交本轮回答 |
| GET | `/api/health` | 运行模式、资料版本、任务数（本卡自加，便于排查） |

响应按 `status` 分四种：`needs_clarification` / `completed` / `risk_priority` / `limited`。
**`risk_priority` 本卡不产出**：它要由 B3 的规则动作驱动，当前假模型只做 `completed` 与 `limited`。

## 启动

前置：Node ≥ 22（架构文档目标为 Node 24，本机只有 22.22.2，已在交接里记录偏差）。

```powershell
# 仓库根目录
npm install                 # 首次
npm --workspace @heshilao/server run dev       # 开发模式，tsx 直跑，默认 8788
```

编译后运行：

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
npm --workspace @heshilao/server run test        # 15 项行为验收
npm --workspace @heshilao/server run typecheck   # 含测试的类型检查
```

测试用 `fastify.inject` 走完整路由，不占端口；每个成功响应与错误体都按 Schema 逐条校验。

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
| 真实检索 | B1。当前 `src/dev/fakeTools.ts` 只从开发资料包取数 |
| 规则动作（urgent / stop / limit） | B3。风险优先状态因此本卡不产出 |
| 受控联网 | B5，且需正式来源白名单 |
| 正式发布包与维护工具 | B6。现在只有 `src/content/devRelease.ts`，标题里带「开发模拟」 |
| 并发压测、公网、前端 | B7 |

**生产模式现在一律 503**：`requireRelease()` 在 `mode=production` 且发布包未审核时直接拒绝，防止开发模拟资料被当成正式服务。
