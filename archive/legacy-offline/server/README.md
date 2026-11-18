# 本地服务（可选，前后端分层）

零第三方依赖，只用 Node 内置模块。

## 启动

推荐双击参赛包根目录下的 `start.cmd`（桌面上的 `启动和事佬.cmd` 会转调它）。
脚本会先找包内 `runtime\node.exe`，再找 WorkBuddy 内置 Node，最后才查系统 PATH，
因此桌面双击不需要预先配置 Node 环境变量。

命令行等价写法：

```bash
cd C:\Users\ljcljc\Desktop\苏法杯_和事佬_参赛包
runtime\node.exe server\index.mjs
```

浏览器打开 <http://127.0.0.1:8787/>。页面会自动识别为「本地服务模式」，
分析请求走 `/api/analyze`；服务没起来时会自动回落内置引擎，演示不会开天窗。

改端口：`PORT=9000 runtime\node.exe server\index.mjs`（PowerShell 用 `$env:PORT=9000`）。

## 接口

| 方法 | 路径 | 入参 | 出参 |
|---|---|---|---|
| GET | `/api/health` | — | 版本、类别数、四层语料条数 |
| POST | `/api/analyze` | `{text}` | `{html, text, stamp, key, conf, cases[], riskCount}` |
| POST | `/api/search` | `{text, topK}` | `{key, conf, count, cases[]}`（含案情与要旨摘要） |

`/api/analyze` 返回的 `html` 就是页面原本的渲染结果，与离线模式逐字一致——
服务端复用页面同一套引擎（`server/engine.mjs` 用 vm 装载 `demo/index.html` 的
内联脚本与 `demo/data/` 资料库），不存在前后端两份逻辑。

## 自检

服务起来后：

```bash
python 脚本/api_test.py
```

会依次检查 health、analyze、search 三个接口，并核对服务返回的渲染结果
是否与离线引擎一致（分类、置信度、类案条数）。

## 注意

- 默认只监听 `127.0.0.1`，不对外暴露；需要局域网访问再显式设 `HOST=0.0.0.0`。
- 仓库里的 `demo/data/` 三个案例文件是占位示例，直接从仓库跑起来检索结果会很短；
  要看真实效果请用桌面上的参赛包。
- 下一阶段（Agent 追问）会在本目录加 `agent.mjs` 与 `prompts/`，模型 Key 只从环境变量读。
