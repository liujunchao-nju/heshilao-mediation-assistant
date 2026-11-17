# Web 交互演示

基于 React、Vite、TypeScript、Tailwind CSS 和 Radix/shadcn 风格基础组件的单页前端。产品行为以[产品范围](../../docs/协作约定/前端产品范围_v1.md)及 contracts/v1 为准，实际交付与验证记录只在[当前进展](../../docs/协作约定/当前进展.md)维护。

当前入口使用固定虚构响应，页面持续显示“交互演示”。输入不会触发真实分析；场景由演示菜单显式选择，适配器不根据输入分类或生成法律建议。案情、问答和临时编号仅保存在内存，刷新清除。没有真实 HTTP 后端适配器、模型调用、账号或历史记录。

## 运行

在仓库根目录，使用 Node 24、npm 12.2.2：

```powershell
npm ci
npm run dev:web
```

开发地址为 http://127.0.0.1:5173 。正式构建与本地预览：

```powershell
npm run build:web
npm --workspace @heshilao/web run preview
```

构建写入忽略的 apps/web/dist。仅向浏览器提供前端资源，不能把该静态演示部署后当作真实分析服务。

## 类型与检查

`src/types/api.ts`是后端现有 Schema 生成器产物的同步副本，仅作类型引用。根 `npm run gen:types` 先生成后端类型，再同步前端；前端 typecheck 同时检查两个产物一致。业务字段、状态和 HTTP 映射仍由 contracts/v1 唯一定义，前端不打包后端运行模块。

```powershell
python -B -X utf8 tools/checks/check.py
npm run typecheck:web
npm run test:web
node apps/web/scripts/browser-smoke.mjs
```

Python 校验依赖准备方式见[统一工程检查](../../docs/协作约定/工程检查与发布.md)。浏览器脚本使用本机 Chrome 或 Edge、独立临时配置及本机临时 HTTP 服务，自动结束自己的浏览器与服务；截图、打印 PDF 和结果写入忽略的 outputs/browser，不访问真实模型。剪贴板内容校验使用受控替身，不证明操作系统剪贴板权限已获准。

模拟响应的来源、覆盖及限制见[夹具说明](fixtures/README.md)。报告按既有六组内容暂作映射，完整显示当前 v2 返回字段及依据原文，不代表最终报告导航数量已经确定。复制和打印都使用同一份完整文本，包含未打开的模块；风险和规则停止时不提供普通方案与协议。

真实网络错误、超时、响应校验、任务过期及真实模型接入按 F1–F3 另行联调；固定模拟响应不得成为生产请求失败时的兜底结果。
