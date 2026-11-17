#!/bin/sh
# 容器入口：语料缺失时从 GitHub Release 拉取，然后启动服务。
#
# 需要三个变量：
#   GITHUB_TOKEN  read-only 令牌，能读私有仓库的 Release
#   CORPUS_REPO   形如 liujunchao-nju/heshilao-mediation-assistant
#   CORPUS_TAG    形如 corpus-v9-20261117
#
# 都不设也能启动，只是后端会退回开发模拟包（页面能开，内容不是我们的语料）。
set -e

APP_DIR=/app
CURRENT="$APP_DIR/content/releases/current.json"

fetch_corpus() {
  echo "[entry] 拉取语料：$CORPUS_REPO @ $CORPUS_TAG"

  asset_url=$(curl -sSL \
    -H "Authorization: Bearer $GITHUB_TOKEN" \
    -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/$CORPUS_REPO/releases/tags/$CORPUS_TAG" \
    | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);const a=(j.assets||[]).find(x=>x.name.endsWith('.zip'));if(!a){console.error('[entry] 该 Release 没有 zip 附件');process.exit(1);}console.log(a.url);}catch(e){console.error('[entry] 解析 Release 失败：'+e.message);process.exit(1);}})")

  curl -sSL \
    -H "Authorization: Bearer $GITHUB_TOKEN" \
    -H "Accept: application/octet-stream" \
    "$asset_url" -o /tmp/corpus.zip

  size=$(wc -c < /tmp/corpus.zip)
  echo "[entry] 附件大小 $size 字节"
  if [ "$size" -lt 1000000 ]; then
    echo "[entry] 附件过小，判定失败（令牌无效或附件缺失）"
    exit 1
  fi

  rm -rf /tmp/corpus && mkdir -p /tmp/corpus
  unzip -q -o /tmp/corpus.zip -d /tmp/corpus

  rm -rf "$APP_DIR/content/releases"
  mkdir -p "$APP_DIR/content/releases"
  cp -r /tmp/corpus/* "$APP_DIR/content/releases/"

  rel_id=$(ls "$APP_DIR/content/releases" | grep -v '^current.json$' | head -1)
  if [ -z "$rel_id" ]; then
    echo "[entry] 解压后没有找到发布目录"
    exit 1
  fi

  # 发布工具生成的 current.json 不在附件里，需要在这里补一份
  printf '{"schemaVersion":"1.0","releaseId":"%s","updatedAt":"%s"}\n' \
    "$rel_id" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$CURRENT"
  echo "[entry] 语料就绪：$rel_id"
}

if [ -f "$CURRENT" ]; then
  echo "[entry] 已存在发布包，跳过下载"
elif [ -n "$GITHUB_TOKEN" ] && [ -n "$CORPUS_REPO" ] && [ -n "$CORPUS_TAG" ]; then
  fetch_corpus
else
  echo "[entry] 未提供 GITHUB_TOKEN / CORPUS_REPO / CORPUS_TAG，将以开发模拟包启动"
fi

exec node apps/server/dist/index.js
