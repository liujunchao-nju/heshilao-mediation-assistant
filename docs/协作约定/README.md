# 协作与维护入口

本项目已进入**线上可用、持续扩充资料库与打磨法律专业性**的阶段。本页是协作者与新 Agent 的唯一总入口。

---

## 1. 必读文档地图

| 主题 | 文档 | 用途 |
|---|---|---|
| 全局规范与红线 | [根 AGENTS.md](../../AGENTS.md) | 架构边界、隐私合规、检查与部署流程 |
| 当前状态与基线 | [当前进展](当前进展.md) | 当前生效基线、已验证范围、待优化焦点 |
| 架构与数据格式 | [架构与数据格式](架构与数据格式_v1.md) | 前后端职责、单 Agent 工具检索与状态流 |
| 前后端接口 | [前后端接口](前后端接口_v1.md) | `/api/analysis` 等接口与错误映射 |
| 报告结构 | [报告结构 v2](报告结构_v2.md) | 六段加顶部条的正式报告输出口径 |
| 产品范围 | [首版产品范围](前端产品范围_v1.md) | 五阶段交互、单轮 0–2 题、复制打印口径 |
| 资料维护口径 | [资料映射](资料映射_v1.md)、[资料模板说明](资料模板说明.md)、[便携空表](../../content-templates/README.md) | 四类资料字段、原文与摘要分离、缺项口径 |
| 规则维护口径 | [规则模板说明](规则模板说明.md)、[业务规则待审核清单](业务规则待审核清单_B3.md) | `urgent` / `stop` / `limit` / `ask` / `guide` 规则口径 |
| 发布包命令工具 | [tools/content/README.md](../../tools/content/README.md) | `content.ts` 命令行（导入、检查、审核、发布、回退） |
| 工程检查与部署 | [工程检查与发布](工程检查与发布.md) | 统一检查命令、CI 门禁与线上部署说明 |

---

## 2. 核心工作流 A：扩充与维护资料库

资料与程序严格分离，所有正式资料通过 **ReleaseBundle 发布包** 提供给后端检索：

1. **填表与补录**
   - 空白模板见 [content-templates/](../../content-templates/README.md)，字段口径见 [资料映射_v1](资料映射_v1.md) 与 [规则模板说明](规则模板说明.md)。
   - 私有维护表与原始 MD 语料放在 `content/private/`（已 gitignore，禁止提交整库或真实案情）。
2. **导入、体检与预览**（仓库根目录执行）：
   ```powershell
   # 校验结构、编号、日期、引用关系与缺项
   npm exec tsx -- apps/server/scripts/content.ts -- check --dir content/private --release-id <版本ID> --private --gap-list
   # 在已审核候选中检索预览（不调用模型）
   npm exec tsx -- apps/server/scripts/content.ts -- preview --dir content/private --release-id <版本ID> --query "<检索词>"
   ```
3. **审核与发布**：
   - 只有通过受控审核记录（`approve` + 内容指纹）的发布包，才能在 `production` 模式下被后端加载；未通过或缺失时生产模式返回 `503`。
   - 发布包输出到 `content/releases/`，可使用 `rollback` 原子切换版本指针。详细参数见 [tools/content/README.md](../../tools/content/README.md)。
4. **更新线上资料**：
   - `.github/workflows/deploy.yml` 仅自动同步代码构建产物与 `contracts/`，**不同步** `content/releases/` 私有发布包。资料更新后需同步更新云服务器上对应的发布包目录并确认 `/api/health` 正常。

---

## 3. 核心工作流 B：法律专业性测试与修复

排查并修复法律专业性问题时，先定位问题属于哪一层：

| 问题现象 | 排查位置 | 修复原则 |
|---|---|---|
| 检索不到相关法条/案例，或案例原文缺失 | `content/private/` 资料内容、`apps/server/src/content/catalog.ts`、`releaseSearch.ts` | 优先补齐/修正资料库与检索词表，不把摘要冒充原文 |
| 高危情形未拦截、错拦或提示措辞不当 | 业务规则表、[业务规则待审核清单_B3](业务规则待审核清单_B3.md)、`apps/server/src/rules.ts` | `urgent`/`stop` 由后台规则硬控，不交给模型自由发挥 |
| 补问质量不佳、报告分析偏颇或法条适用不准 | `apps/server/src/model/prompts.ts`、`apps/server/src/agent.ts` | 调整提示词与检索/成文流程；模型仍只能输出引用 ID，不得自造法条 |
| 引用被后台拦截或出处展示不准确 | `apps/server/src/citations.ts` | 保持“仅从本任务实际取得的同一发布包补齐出处”的硬约束 |

**改后验证顺序**：
1. 确定性工程全量检查（不消耗模型额度）：
   ```powershell
   python -B -X utf8 tools/checks/check.py
   ```
2. 真实模型端到端测试（显式配置服务端环境变量后执行，按需测试）：
   ```powershell
   $env:HESHILAO_LLM_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
   $env:HESHILAO_LLM_MODEL    = "deepseek-v4.1-flash-1017"
   $env:HESHILAO_LLM_KEY      = "<你的密钥>"
   npm exec tsx apps/server/scripts/b4_real.ts -- --real --data-dir "<本地语料目录>"
   ```
   或直接本地启动前后端（`npm run dev` + `npm run dev:web`）使用脱敏案情实测。
