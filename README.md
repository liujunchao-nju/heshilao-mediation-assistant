# 和事佬 · 基层矛盾纠纷在线 AI 调解参考助手

> 第一届「苏法杯」驻苏高校大学生法学素养系列竞赛 · 法律 AI 智能体开发竞赛参赛作品（基层社会治理方向）。
>
> 当前版本已演进为**前后端分离的在线 AI 系统**（React 前端 + Fastify 后端 + 服务端受控模型调用 + 本地契约校验）。协作入口见 [docs/协作约定/README.md](docs/协作约定/README.md)，当前进度与验收基线以 [docs/协作约定/当前进展.md](docs/协作约定/当前进展.md) 为准。

---

## 项目简介

社区与基层人民调解员每天处理漏水、物业费、赡养、欠薪、彩礼、邻里侵权等口语化纠纷，往往面临三大痛点：经验能劝和但说不清法律依据、调解协议要素不规范、遇到家暴或涉刑等高危情形容易越界调解。

本项目的核心设计是**「AI 理解推理 + 服务端受控检索 + 原文硬核验」**：

| 核心能力 | 实现方式 |
|---|---|
| **单 Agent 受控检索** | 服务端单 Agent 通过白名单只读工具检索法条、典型/参考/调解案例与业务规则，不让模型自由编造条号 |
| **五阶段交互闭环** | 案情输入 → 最多一轮 0–2 题补充澄清（支持“不知道”与跳过）→ 生成结构化调解报告 → 依据原文抽屉核验 → 完整复制与打印 |
| **引用可核验** | 模型只输出引用 ID，服务端从**本任务实际检索取得的同一发布包**中补齐原文与出处；未声明或非法引用自动拦截处置 |
| **高危与边界硬控** | `urgent`（人身暴力、虐待、未成年人受侵害等）与 `stop` 规则由服务端硬性短路执行，不依赖模型自觉措辞 |
| **契约唯一来源** | 接口、状态机、错误码映射与资料结构统一由 `contracts/v1/` 定义，前后端类型从 Schema 自动派生 |
| **免登录临时任务** | 公开演示免登录、不留存历史案件，API 密钥仅驻留服务端环境变量，日志严格脱敏 |

---

## 技术架构

```text
浏览器 (apps/web)
  │  React 19 + Vite 7 + TypeScript + Tailwind CSS + Radix UI
  │  开发/预览代理 /api 与 /health -> 127.0.0.1:8788
  ▼
服务端 (apps/server)
  │  Node 24 + Fastify 5 + Ajv Schema 校验
  ├─ /api/analysis               创建临时任务，执行澄清或成文
  ├─ /api/analysis/:id/answers   提交补问回答并生成报告
  ├─ /api/health                 脱敏运行状态、限额与聚合观测
  ├─ 受控只读工具                ReleaseBundle 检索（法条 / 案例 / 规则）
  └─ OpenAI 兼容模型客户端       服务端调用 DeepSeek（支持离线假模型开发）
```

---

## 仓库目录

```text
apps/
  web/                新版 React 前端（V4 DeepJudge 风格界面与真实 HTTP 客户端）
  server/             新版 Fastify 后端（状态机、规则引擎、引用审计、模型与发布包工具）
contracts/v1/         接口、工具、规则、知识库与 HTTP 映射 Schema（唯一字段来源）
docs/协作约定/        团队协作规范、产品范围、接口文档、工程检查与当前进展
tools/
  checks/             统一工程检查入口（check.py）
  contracts/          契约与文档链接校验工具
  content/            资料与发布包维护说明
  review/pr2/         版本化审查回归反例
content-templates/    法学院队友使用的便携空表模板
demo/                早期离线单文件 HTML 原型（仅作历史参照）
archive/legacy-offline/  早期离线原型服务、文档与历史脚本归档
```

> **数据与合规说明**：仓库仅包含公开法条、脱敏/虚构示例及字段契约，**不包含未经授权的第三方案例整库、真实个人案情、API 密钥或私有发布包**。完整语料与合规边界见 [语料来源与合规说明](archive/legacy-offline/语料补充/语料来源与合规说明.md)。

---

## 快速开始

### 环境要求
- **Node.js**：24.x（见 `.nvmrc`）
- **npm**：12.2.2
- **Python**：3.11+（用于运行统一契约与工程检查）

### 1. 安装依赖

```powershell
npm ci
```

### 2. 启动后端（默认 `http://127.0.0.1:8788`）

未配置模型密钥时，后端默认使用内置开发假模型（`development` 模式），可直接跑通完整状态机：

```powershell
npm run dev
```

如需接入真实模型（如阿里云百炼 DeepSeek 兼容端点），请在服务端环境变量中设置：

```powershell
$env:HESHILAO_LLM_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
$env:HESHILAO_LLM_MODEL    = "deepseek-v4.1-flash-1017"
$env:HESHILAO_LLM_KEY      = "<你的服务端密钥>"
npm run dev
```

更多后端环境变量、发布包与生产门禁说明见 [apps/server/README.md](apps/server/README.md)。

### 3. 启动前端（默认 `http://127.0.0.1:5173`）

另开一个终端窗口：

```powershell
npm run dev:web
```

Vite 会自动将 `/api` 和 `/health` 请求代理到 `VITE_API_TARGET`（默认为 `http://127.0.0.1:8788`）。更多前端说明见 [apps/web/README.md](apps/web/README.md)。

### 4. 构建与生产启动

```powershell
npm run build       # 构建后端 -> apps/server/dist
npm run build:web   # 构建前端 -> apps/web/dist
```

---

## 工程检查

统一检查入口会依次校验契约、样例、文档链接、前后端类型一致性、构建与测试（会自动隔离真实模型密钥）：

```powershell
python -B -X utf8 tools/checks/check.py
```

在干净目录或 CI 环境中可加 `--install` 按 `package-lock.json` 重新安装并验证：

```powershell
python -B -X utf8 tools/checks/check.py --install
```

详细检查项、CI 门槛与上线前证据要求见 [docs/协作约定/工程检查与发布.md](docs/协作约定/工程检查与发布.md)。

---

## 历史原型与许可

- 早期离线单文件原型（`demo/index.html`）与旧服务端/交接文档（已归档至 `archive/legacy-offline/`，如 [00_交接说明_请先读我.md](archive/legacy-offline/00_交接说明_请先读我.md)）保留在仓库中作为历史参照，不再作为新版业务开发入口。
- 代码与文档采用 MIT 许可，见 [LICENSE](LICENSE)；许可不覆盖任何未入库的第三方案例语料。
