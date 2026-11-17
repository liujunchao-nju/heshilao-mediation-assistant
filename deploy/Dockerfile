# 和事佬 · 单容器部署镜像
#
# 前端构建产物与后端跑在同一个进程里，适配 Koyeb 免费版「只给一个 Web 服务」的限制。
# 语料不打进镜像（17MB，且含案例原文），容器启动时用 GitHub 令牌拉取 Release 附件。

FROM node:22-alpine AS build
WORKDIR /app
RUN apk add --no-cache curl unzip

# 先只拷依赖清单，利用镜像层缓存
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build:web && npm --workspace @heshilao/server run build

FROM node:22-alpine
WORKDIR /app
RUN apk add --no-cache curl unzip

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/server ./apps/server
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/contracts ./contracts
COPY --from=build /app/content-templates ./content-templates

COPY deploy/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh && mkdir -p /app/content/releases

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8788 \
    HESHILAO_MODE=production \
    HESHILAO_USE_APPROVED_RELEASE=1 \
    HESHILAO_WEB_DIR=apps/web/dist

EXPOSE 8788
ENTRYPOINT ["/entrypoint.sh"]
