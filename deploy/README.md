# 部署到 Koyeb（单服务）

前端构建产物与后端跑在同一个容器里，一个 Koyeb 服务就够了。语料不打进镜像，容器启动时从 GitHub Release 拉。

## 一、准备一个令牌

Koyeb 构建和启动时要读私有仓库的 Release 附件，需要一个 GitHub 令牌。

1. 打开 [GitHub Settings → Developer settings → Personal access tokens → Fine-grained tokens](https://github.com/settings/tokens?type=beta)
2. 新建令牌，Repository access 选 `liujunchao-nju/heshilao-mediation-assistant`
3. Permissions 只需两项：`Contents: Read-only`、`Metadata: Read-only`
4. 过期时间按需要，比赛期间建议 90 天
5. 生成后复制，只显示一次

## 二、在 Koyeb 创建服务

1. 注册并登录 [Koyeb](https://app.koyeb.com/)，选 **Create Service**
2. 部署方式选 **GitHub**，授权后选择 `heshilao-mediation-assistant` 仓库，分支 `main`
3. 构建方式选 **Dockerfile**，路径填 `deploy/Dockerfile`
4. Instance 选 **Free**（512MB / 0.1 vCPU），区域选 **Washington, D.C.** 或 **Frankfurt**（免费实例只支持这两处）
5. 端口：HTTP，`8788`
6. Health check：路径 `/api/health`，端口 `8788`
7. 展开 **Environment variables**，按下表填写：

| 变量 | 值 | 说明 |
|---|---|---|
| `HESHILAO_LLM_KEY` | 你的模型 Key | 必填，否则用假模型 |
| `HESHILAO_LLM_MODEL` | 例如 `deepseek-v4.1-flash-1017` | 必填，与 Key 配套 |
| `HESHILAO_LLM_BASE_URL` | 例如 `https://api.deepseek.com/v1` | 按服务商填，末尾不要带斜杠 |
| `GITHUB_TOKEN` | 上一步的令牌 | 必填，用于拉语料 |
| `CORPUS_REPO` | `liujunchao-nju/heshilao-mediation-assistant` | 必填 |
| `CORPUS_TAG` | `corpus-v9-20261117` | 语料版本，换版本时改这里 |

8. 点 **Deploy**，首次构建约 3 到 5 分钟

`HOST`、`PORT`、`HESHILAO_MODE`、`HESHILAO_USE_APPROVED_RELEASE`、`HESHILAO_WEB_DIR` 已写在 Dockerfile 里，不用重复填。

## 三、部署后验证

服务给出形如 `https://xxx.koyeb.app` 的地址，依次检查：

| 检查 | 期望 |
|---|---|
| 打开根路径 | 出现「让复杂的纠纷 变得清晰。」首页 |
| `/api/health` | `"ok":true`、`"mode":"production"`、`"releaseId":"v9-20261117"`、`"releaseReviewed":true` |
| 跑一次真实案情 | 返回六段报告，右侧依据能点开原文 |

`releaseId` 是 `dev-release-*` 说明语料没拉下来，看部署日志里 `[entry]` 开头的行。

## 四、免费档的实际情况

| 项 | 说明 |
|---|---|
| 内存 | 512MB。实测服务加载完整语料后占用 **175MB**，余量充足 |
| CPU | 0.1 vCPU。报告生成主要耗时在模型 API，不是本地计算，影响不大 |
| 休眠 | 免费 Web 服务空闲会缩容，冷启动约数十秒。比赛演示前先访问一次预热 |
| 服务数 | 1 个。所以前端必须由后端托管，不能单独起 nginx |
| 计费 | 免费额度内不扣费，但部分账号注册时需要绑卡做预授权，不实际扣款 |

## 五、排障

| 现象 | 排查 |
|---|---|
| 构建失败在 `npm ci` | lockfile 与 package.json 不一致，本地跑一次 `npm install` 后提交 |
| 日志 `[entry] 附件过小` | 令牌无效或没有该 Release 的读取权限 |
| 日志 `[entry] 该 Release 没有 zip 附件` | `CORPUS_TAG` 写错，或附件被删 |
| 页面能开但提交失败 | `HESHILAO_LLM_KEY` / `HESHILAO_LLM_MODEL` 没配或配错 |
| 打开是空白页 | 静态托管没生效，确认 `HESHILAO_WEB_DIR=apps/web/dist` 且镜像里有该目录 |

## 六、本地先跑一遍

不想等云端构建，可以先在本地验证镜像逻辑：

```bash
docker build -f deploy/Dockerfile -t heshilao-web .
docker run --rm -p 8788:8788 \
  -e HESHILAO_LLM_KEY=... \
  -e HESHILAO_LLM_MODEL=... \
  -e HESHILAO_LLM_BASE_URL=... \
  -e GITHUB_TOKEN=... \
  -e CORPUS_REPO=liujunchao-nju/heshilao-mediation-assistant \
  -e CORPUS_TAG=corpus-v9-20261117 \
  heshilao-web
```

然后打开 <http://127.0.0.1:8788/>。
