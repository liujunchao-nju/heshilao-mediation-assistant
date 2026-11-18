# 协作开发指导

## 开始工作
先读 [docs/协作约定/README.md](docs/协作约定/README.md)、[docs/协作约定/当前进展.md](docs/协作约定/当前进展.md)，并检查 Git 状态、分支与最新提交。

当前项目已进入**线上可用、持续迭代与法律专业性打磨阶段**。核心分工：
- **产品方向与发布决策**：由项目负责人决定；
- **资料库扩充、维护与法律专业性测试修复**：由 Liu 及其新协作 Agent 持续推进（必要时由法学院队友审核正式法律口径）；
- **前后端与工程维护**：在独立分支改动，通过全量检查后再合入 `main`。

## 系统架构与边界
- **前端（`apps/web`）**：React 19 + Vite + TypeScript + Tailwind + Radix UI。只负责展示后端返回的任务、补问、报告和引用依据，**不在前端重做分类、检索或拼接法律建议**，不渲染模型 HTML。
- **后端（`apps/server`）**：Node 24 + Fastify 5 + Ajv。单 Agent 通过白名单只读工具检索发布包（`ReleaseBundle`）；模型只输出引用 ID，服务端从本任务实际取得的同一发布包补齐原文与出处，并硬性执行 `urgent` / `stop` 等高危规则。
- **唯一契约来源（`contracts/v1/`）**：接口、状态机、错误码映射、报告结构与资料 Schema 以 `contracts/v1/*.schema.json` 及 `http.json` 为准，前后端类型通过 `npm run gen:types` 从 Schema 派生，不维护第二套同义模型。
- **资料与程序分离**：正式规则、法条、案例通过发布包流程管理，不硬编码进业务代码；`draft` / `retired` 内容不进入正式检索与生产流程。

## 资料与合规红线
- **严禁提交**：API 密钥、真实个人案情、未经授权的第三方完整案例库。
- **私有目录**：私有维护表、原始 MD 语料和正式发布包统一放在已忽略的 `content/private/` 与 `content/releases/`，提交前自行核对 `git status` 与 `git diff`。
- **占位数据**：`demo/data/*.js` 仅作为仓库占位测试夹具（供 `b1.test.ts` / `b6.test.ts` 等使用），不得用真实整库覆盖。
- **日志脱敏**：后端日志不记录案情原文、用户回答、模型原文、密钥或 `taskId`。

## 工程检查与提交流程
1. **改动契约或资料结构**：同步运行 `npm run gen:types` 与 `python -B -X utf8 tools/contracts/gen_field_doc.py`（检查规则见 [docs/协作约定/工程检查与发布.md](docs/协作约定/工程检查与发布.md)）。
2. **提交前必跑统一检查**：
   ```powershell
   python -B -X utf8 tools/checks/check.py
   ```
   不得为掩盖失败而放宽 Schema、删除 `tools/review/pr2/` 反例或绕过检查门槛。
3. **开发与部署**：
   - 在独立功能分支开发，验收通过后提交并合入 `main`。
   - 推送到 `main` 会触发 [.github/workflows/deploy.yml](.github/workflows/deploy.yml)：CI 通过 `tools/checks/check.py --install` 后自动构建 `apps/web` 与 `apps/server`，同步产物及 `contracts/` 到云服务器 `/opt/heshilao` 并重启 `heshilao` 服务。
   - **注意**：`deploy.yml` 不自动同步 `content/releases/` 私有发布包；若仅更新服务器上的正式资料包，需按服务器运维方式更新对应发布目录并校验服务健康状态。
