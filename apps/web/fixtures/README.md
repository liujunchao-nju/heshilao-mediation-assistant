# 前端模拟响应素材

[responses.json](responses.json)是从[现有契约样例](../../../contracts/v1/examples.json)衍生并迁移到当前v2 Report的16组技术夹具，供F0页面预览与[内存模拟适配器](../src/lib/preview.ts)使用。既有状态覆盖、引用编号、原文与片段分别保留。

文件顶层的simulationOnly、source、sourceSha256和scenarios是素材元信息，**不是后端返回字段**。每个scenario的payload才是实际API响应形状；httpStatus按[HTTP映射](../../../contracts/v1/http.json)填写。不要把素材外层传给真实接口或当作业务类型。

| 分组 | 数量 | 演练内容 |
|---|---|---|
| clarification-one / clarification-two | 2 | 本轮1题或2题；逐题填写后集中提交 |
| completed-full / completed-empty | 2 | 完整v2报告与四类虚构引用、空列表与null草案 |
| risk-priority | 1 | 风险提示，无普通方案和协议 |
| limited-* | 4 | 现有四种limitedReason |
| error-* | 7 | 七种规范错误及HTTP状态 |

新增的案情、方案、话术、草案和提示均明确标为开发模拟，仅用于排版；适配器不会根据用户输入分类或生成法律分析。引用沿用原有虚构字段映射资料，原文与excerpt保持分开，不加入真实法条、正式业务规则或真实个人案情。素材里的固定ID和2099年到期时间来自原有样例，不是任务凭据或TTL测试；适配器为每次创建分配独立的预览编号。

适配器的standard场景固定返回两题，single场景返回一题，收齐回答或跳过整轮后返回同一份完整模拟报告；direct场景直接报告，risk、limited、stopped和error由显式场景选择。每个适配器只在内存保存任务与重放结果，支持取消等待，不调用真实服务、不写控制台或持久存储，也不会作为真实接口失败后的替代结果。

## 校验

从仓库根目录运行：

```powershell
python -B -X utf8 apps/web/fixtures/check.py
```

检查只读本地文件，复用现有tools/contracts/_vendor中的校验依赖，不安装依赖、不联网、不启动服务、不写文件。缺少依赖会明确退出，不自动安装。API字段仍只由现有Schema定义，检查器不维护另一份业务模型。

校验包括Response/Error形状、引用ID关系、HTTP映射、开发标记和状态覆盖。sourceSha256以统一LF换行计算SHA-256，用于发现原样例变化；若原样例发生变化，应先核对差异再同步素材，不仅改摘要让检查通过。

这些素材不证明后端真实返回或法律正确性。模拟适配器的0/1/2题、跳过、取消、并发与重放由[preview.test.ts](../src/lib/preview.test.ts)验证；真实网络中断、非JSON响应与前后端行为仍需后续联调，不伪造成成功API响应。
