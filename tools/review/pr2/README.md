# PR #2版本化行为反例

这些文件从第三轮审查工作树逐字节保存，全部资料、规则、案情与模型为虚构技术夹具，不构成法律规则。来源指纹在provenance.json；历史观测见round3-results.json和[三审报告](../../../docs/审查/三审_PR2_2026-11-12.md)。当前执行状态只记[当前进展](../../../docs/协作约定/当前进展.md)。

## 运行

先按目标后端的lockfile准备依赖，再从本仓库执行：

```powershell
python -B -X utf8 tools/review/pr2/run.py --backend-root <包含apps/server的仓库根目录>
```

同一仓库接入后端后使用`--backend-root .`。统一工程检查会自动执行本组反例，失败阻止应用门槛通过。脚本不安装依赖、不调用真实模型或读取私有整库、不更新基线。

由于原反例使用`../../src`和固定层级定位契约，runner将3个测试文件复制到目标apps/server/review下新建的临时子目录，使用目标已安装的tsx运行，finally仅清理该临时目录。不会改apps/server/src、正式tests、Schema、lockfile或生成类型。环境变量中的模型密钥和旧HESHILAO配置不会传给测试。

| 文件 | 用例数 | 原审查覆盖 |
|---|---|---|
| review-repros.test.ts | 10 | 第一轮R1–R10 |
| rereview-boundaries.test.ts | 8 | 第二轮RR1–RR8 |
| round3-boundaries.test.ts | 4 | 第三轮新增T2–T5；T1沿用RR2 |

在历史head`1f4f1ab`上，原报告结果为17通过、5失败；这不是工具自身应忽略的预期退出。接管修复应使正确行为全部通过，不能以兼容旧错误行为为由改断言。接口结构有经用户确定的变化时，迁移测试表达并保留同一行为保障。

原README-round3中生成检查及编译HTTP工具只作为原本机证据，未复制成第二套生成链。现在的生成一致性检查统一由[工程检查](../../../docs/协作约定/工程检查与发布.md)提供。
