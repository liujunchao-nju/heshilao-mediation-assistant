# 协作契约检查

这是已实现的本地检查工具，读取contracts、空CSV与文档，不调用后端、模型或网络，也不写基线。使用标准JSON Schema draft-07校验器检查Schema和样例，另检查引用ID、发布关系、表格字段与链接。

首次在仓库根目录准备隔离依赖（Python 3.11或以上）：
```powershell
python -m pip install --target tools/contracts/_vendor -r tools/contracts/requirements.txt
```

然后执行：
```powershell
python -B -X utf8 tools/contracts/check.py
```

0表示通过，1表示失败；缺依赖直接退出，不伪装通过。依赖目录被忽略，不提交。requirements固定直接依赖；本轮实际解析版本记录在requirements-resolved.txt，适用于本轮Python 3.14/Windows检查；跨平台可用requirements.txt重新解析兼容依赖。

validation-cases.json为模拟正反例；其中TEST审核人和reviewed均是技术夹具，不是已审核业务。此检查不验证真实HTTP行为、任务并发、真实模型、法律适用或完整资料召回，运行时仍按B2—B7实施并验收。

修改字段时联动Schema、examples、正反例、模板映射和说明；不能只修改反例期望以掩盖问题。

content-mapping.examples.json检查四类资料的预期正文、适用信息与后台引用映射，并含摘要替换原文、尾句截断、限制/前提/依据关联丢失的反例。这只是预期输入输出检查，不是生产适配器；B1须对实际转换输出执行相同断言。
