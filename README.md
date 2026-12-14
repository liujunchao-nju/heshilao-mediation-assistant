# 和事佬 · 基层矛盾纠纷在线 AI 调解参考助手

> 第一届「苏法杯」驻苏高校大学生法学素养系列竞赛 · 法律 AI 智能体开发竞赛参赛作品（基层社会治理方向）。
>
> **在线互动演示（无需后端，GitHub Pages 静态托管）**：[点击体验「和事佬」调解参考工作台](https://liujunchao-nju.github.io/heshilao-mediation-assistant/)（内置 `v15-20261120` 真实发布包典型案例响应，支持五阶段补问交互、六段调解报告展示、依据原文弹窗核验及家暴高危阻断演示）。
>
> 完整版为**前后端分离的在线 AI 系统**（React 前端 + Fastify 后端 + 服务端受控模型调用 + 契约校验）。协作与维护入口见 [docs/协作约定/README.md](docs/协作约定/README.md)，当前基线状态见 [docs/协作约定/当前进展.md](docs/协作约定/当前进展.md)。

---

## 界面实景与核心功能展示

| 1. 工作台首页与四阶段生成路径 | 2. 最多一轮（0–2 题）克制补问 |
|---|---|
| ![和事佬首页概览](docs/screenshots/01-home.png) | ![补充核实阶段](docs/screenshots/02-clarify.png) |

| 3. 六段式调解参考报告与右侧依据栏 | 4. 原文依据核验抽屉（含效力与适用位置） |
|---|---|
| ![六段式调解报告](docs/screenshots/03-report.png) | ![依据原文核验弹窗](docs/screenshots/04-citation-drawer.png) |

| 5. 高危情形硬阻断（家暴/涉刑等安全兜底） |
|---|
| ![高危风险优先处置](docs/screenshots/05-high-risk-guardrail.png) |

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
  web/                React 前端（DeepJudge 风格工作台与真实 HTTP 客户端）
  server/             Fastify 后端（状态机、规则引擎、引用审计、模型与发布包工具）
contracts/v1/         接口、工具、规则、知识库与 HTTP 映射 Schema（唯一字段来源）
docs/协作约定/        团队协作手册、产品/接口/架构文档、资料与规则维护规范
tools/
  checks/             统一工程检查入口（check.py）
  contracts/          契约、样例与文档链接校验工具
  content/            资料补录与发布包维护说明
  review/pr2/         版本化后端审查回归反例
content-templates/    资料与业务规则维护空白模板
content/              本地私有工作目录（private/ 与 releases/ 已忽略，不入库）
demo/data/            仓库占位测试夹具（供开发测试使用，不含真实案例整库）
```

> **数据与合规说明**：仓库仅包含公开法条、脱敏/虚构示例及字段契约，**不包含未经授权的第三方案例整库、真实个人案情、API 密钥或私有发布包**。详见 [tools/content/README.md](tools/content/README.md)。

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

### 4. 构建纯前端静态演示版（GitHub Pages）

如无独立后端服务器，可在构建阶段注入静态演示模式环境变量（无需运行 Fastify 或配置 LLM 密钥）：

```powershell
$env:VITE_STATIC_DEMO = "true"
$env:VITE_BASE_PATH   = "/heshilao-mediation-assistant/"
npm run build:web
```

---

## 工程检查与部署

提交前统一执行全量检查（包含契约、前端夹具、类型派生一致性、前后端 typecheck/build/test 与审查回归）：

```powershell
python -B -X utf8 tools/checks/check.py
```

- **GitHub Pages 静态互动演示**：推送到 `main` 后，[.github/workflows/pages.yml](.github/workflows/pages.yml) 会自动完成前端校验与静态包构建并发布至 GitHub Pages。
- **自托管全栈部署（手动触发）**：[.github/workflows/deploy.yml](.github/workflows/deploy.yml) 保留为 `workflow_dispatch` 手动工作流，用于自行部署完整前后端服务至云主机。
