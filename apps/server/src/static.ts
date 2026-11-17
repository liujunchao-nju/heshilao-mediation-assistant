/**
 * 生产环境静态托管：把构建好的前端 dist 挂在同一进程上。
 *
 * 部署平台（如 Koyeb 免费版）只给一个 Web 服务，不能再单独起 nginx，
 * 所以由 Fastify 直接发静态文件，/api 之外的路径回落到 index.html（单页应用）。
 *
 * 只在设置了 HESHILAO_WEB_DIR 时启用；本地开发走 vite 代理，不受影响。
 */
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * 把请求路径解析成 dist 内的真实文件。返回 null 表示不命中，交给 index.html。
 * 任何越出根目录的尝试都直接拒绝，避免路径穿越。
 */
function resolveFile(root: string, urlPath: string): string | null {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath.split('?')[0] ?? '/');
  } catch {
    return null;
  }
  if (rel.includes('\0')) return null;
  const candidate = path.resolve(root, '.' + (rel.startsWith('/') ? rel : '/' + rel));
  if (candidate !== root && !candidate.startsWith(root + path.sep)) return null;
  try {
    const st = statSync(candidate);
    if (st.isFile()) return candidate;
    const indexInDir = path.join(candidate, 'index.html');
    if (st.isDirectory() && statSync(indexInDir).isFile()) return indexInDir;
  } catch {
    // 不存在就走 SPA 回落
  }
  return null;
}

export function registerStatic(app: FastifyInstance, webDir: string): void {
  const root = path.resolve(webDir);
  const indexHtml = path.join(root, 'index.html');

  app.get('/*', async (req, reply) => {
    const urlPath = req.raw.url ?? '/';

    // /api 下未注册的路径保持 404，不要被单页回落吞掉
    if (urlPath === '/api' || urlPath.startsWith('/api/')) {
      return reply.code(404).send({ error: 'Not Found', statusCode: 404 });
    }

    const hit = resolveFile(root, urlPath);
    if (hit) {
      const ext = path.extname(hit).toLowerCase();
      // vite 产出的资源带内容哈希，可以长缓存；index.html 必须每次校验
      const immutable = urlPath.startsWith('/assets/');
      reply
        .type(MIME[ext] ?? 'application/octet-stream')
        .header('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      return reply.send(createReadStream(hit));
    }

    // 单页应用回落
    try {
      statSync(indexHtml);
    } catch {
      return reply.code(404).send({ error: 'Not Found', statusCode: 404 });
    }
    reply.type(MIME['.html'] ?? 'text/html; charset=utf-8').header('Cache-Control', 'no-cache');
    return reply.send(createReadStream(indexHtml));
  });
}
