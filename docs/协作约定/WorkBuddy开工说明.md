# WorkBuddy开工说明

## Liu首次接入

1. 打开Git协作仓库作为工作目录。先妥善保存已有改动，再fetch；若本PR已合并，更新main；未合并则明确切到codex/backend-collaboration-v1审查/试用。不要在旧参赛包目录执行任务。
2. 新建WorkBuddy会话。根CODEBUDDY.md会引导读取AGENTS.md与任务卡；旧会话不能假定已自动加载新文件。
3. 先发送下面的开工核验，再执行B0。核验不修改代码。

> 先实际读取根CODEBUDDY.md、AGENTS.md和docs/协作约定/README.md、当前进展.md、后端任务卡.md。报告工作目录、分支、完整SHA、本次B0范围、拟改文件与验收命令；说明接口变更由谁协调、是否允许把参赛包复制回仓库。确认后只执行B0，按任务交接模板报告。不要连续执行其他卡，不自动提交、推送、合并或部署。

之后每次给一个任务编号，例如“执行已分配的B2”。程序进展、检查命令和下一张卡写回统一记录，负责人审查后再继续。

## 如使用WorkBuddy的“项目”功能

在该项目的指令中设置以下短文本一次，让新任务继承；仍须指定工作目录为仓库。

> 本项目的共同开发约定在工作目录根AGENTS.md，项目入口为CODEBUDDY.md。每次先实际读取上述文件及docs/协作约定/README.md、当前进展.md和本次任务卡，核对Git分支与SHA后再实施。一次只完成分配的一张卡，结束按任务交接模板报告。共享接口与正式业务规则变更先由负责人协调，禁止旧参赛包覆盖仓库。未分配下一卡就不要自行继续。

## 官方机制及限制

官方文档说明CodeBuddy会优先载入根CODEBUDDY.md，无此文件时兼容AGENTS.md；记忆/规则更新后需新会话或重启。WorkBuddy项目功能还支持任务继承项目指令。Liu实际使用的客户端、版本和设置仍需通过开工核验确认，上传文件本身不等于客户端已更新，也不能保证模型每次严格遵守；用实际diff、任务验收和PR检查复核。

参考：[规则与记忆入口](https://www.workbuddy.ai/docs/zh/ide/User-guide/Rules)、[WorkBuddy项目指令](https://cloud.tencent.com/document/product/1831/138797)。
