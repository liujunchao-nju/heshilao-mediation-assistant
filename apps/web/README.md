# Web 前端（apps/web）

基于 React 19、Vite 7、TypeScript、Tailwind CSS 和 Radix UI 的单页前端。产品范围以 [docs/协作约定/前端产品范围_v1.md](../../docs/协作约定/前端产品范围_v1.md) 及 `contracts/v1` 为准，实际交付与验证记录只在 [docs/协作约定/当前进展.md](../../docs/协作约定/当前进展.md) 维护。

## 功能与运行模式

- **真实接口模式（默认）**：通过 `src/lib/api.ts` 调用后端 `/api/analysis` 与 `/api/analysis/{taskId}/answers`，支持案情输入、最多一轮 0–2 题补问（含“不知道”与跳过）、结果报告展示、依据原文抽屉、完整复制与打印。
- **内置演示场景**：界面提供本地示例快速填入与固定演示预览（`src/lib/preview.ts`、`src/lib/examples.ts`），用于界面预览与回归测试；**真实请求失败时不会用固定模拟数据兜底**，会如实展示错误或重试提示。
- **隐私边界**：案情、问答和临时 `taskId` 仅保存在浏览器内存中，刷新即清除；前端不持久化存储案件，不直接调用大模型，也不重新做法律分类或引用补全。

## 本地运行与构建

在仓库根目录（Node 24、npm 12.2.2）：

```powershell
npm ci
npm run dev:web
```

- 开发地址：`http://127.0.0.1:5173`
- 代理目标：Vite 在开发与 `preview` 模式下均将 `/api` 和 `/health` 代理至 `VITE_API_TARGET`（默认 `http://127.0.0.1:8788`）。

构建与本地预览：

```powershell
npm run build:web
npm --workspace @heshilao/web run preview
```

构建产物输出至 `apps/web/dist`（已 gitignore）。生产环境需配合反向代理（如 Nginx）或由后端统一托管，确保 `/api` 请求转发到 `@heshilao/server`。

## 类型同步与检查

`src/types/api.ts` 是后端 Schema 生成器产物的同步副本，**不要手改**。修改 `contracts/v1` 后应在根目录执行：

```powershell
npm run gen:types
```

常用验证命令：

```powershell
python -B -X utf8 tools/checks/check.py
npm run typecheck:web
npm run test:web
node apps/web/scripts/browser-smoke.mjs
```

- `typecheck:web` 会同时校验 `src/types/api.ts` 与后端派生类型保持一致。
- 浏览器冒烟脚本 `apps/web/scripts/browser-smoke.mjs` 使用本机 Chrome/Edge 与临时隔离配置验证交互与打印布局，结果写入忽略的 `outputs/browser/`。
- 模拟夹具来源与覆盖说明见 [fixtures/README.md](fixtures/README.md)。
