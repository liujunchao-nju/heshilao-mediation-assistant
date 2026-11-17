/* 本地服务：零第三方依赖，node server/index.mjs 一条命令跑起来。
   - 静态托管 demo/（页面与资料库）
   - /api/health    服务与语料状态
   - /api/analyze   完整分析（复用页面同一套引擎）
   - /api/search    纯检索，供后续 Agent 循环调用
   默认只监听本机 127.0.0.1，不对外暴露。 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { health, analyze, search } from './engine.mjs';
import { step as agentStep } from './agent.mjs';
import { loadRules, rulesApproved } from './rules/loader.mjs';
import { loadConfig, modelReady } from './llm.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DEMO = path.join(ROOT, 'demo');
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';

/* 公共测试账号：仅在需要对外提供服务时启用，本地演示保持关闭。
   这是演示级鉴权，目的是满足「提供测试账号」的要求，不是安全方案。 */
const CFG = loadConfig();
const TEST_ACCOUNT = {
  enabled: !!(CFG.testAccount && CFG.testAccount.enabled),
  username: (CFG.testAccount && CFG.testAccount.username) || '',
  password: (CFG.testAccount && CFG.testAccount.password) || ''
};

function authorized(req) {
  if (!TEST_ACCOUNT.enabled) return true;
  const u = req.headers['x-account'];
  const p = req.headers['x-passwd'];
  return u === TEST_ACCOUNT.username && p === TEST_ACCOUNT.password;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.md': 'text/markdown; charset=utf-8'
};

function send(res, code, obj, type = 'application/json; charset=utf-8') {
  const body = type.startsWith('application/json') ? JSON.stringify(obj) : obj;
  res.writeHead(code, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const target = path.resolve(DEMO, rel);
  if (!target.startsWith(path.resolve(DEMO))) { send(res, 403, { error: 'forbidden' }); return; }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    send(res, 404, { error: 'not found', path: rel });
    return;
  }
  const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  fs.createReadStream(target).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const p = url.pathname;

  try {
    if (p === '/api/health') {
      const h = health();
      h.modelReady = modelReady(loadConfig());
      h.rulesApproved = rulesApproved(loadRules());
      h.needAuth = TEST_ACCOUNT.enabled;
      send(res, 200, h);
      return;
    }
    if (p.startsWith('/api/') && !authorized(req)) {
      send(res, 401, { needAuth: true, error: '需要测试账号' });
      return;
    }
    if (p === '/api/analyze' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const out = analyze(body.text);
      send(res, 200, out);
      return;
    }
    if (p === '/api/agent/step' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const t0 = Date.now();
      const out = await agentStep(body);
      /* 每次调用的状态与耗时可查，避免再出现「页面卡住但日志无痕」的情况 */
      logLine('agent/step status=' + (out && out.status) +
        ' round=' + (body && body.round !== undefined ? body.round : '-') +
        ' answers=' + ((body && body.answers && body.answers.length) || 0) +
        ' 用时=' + (Date.now() - t0) + 'ms');
      send(res, 200, out);
      return;
    }
    if (p === '/api/agent/rules' && req.method === 'GET') {
      const rules = loadRules();
      send(res, 200, {
        approved: rulesApproved(rules),
        globalStatus: rules.global ? rules.global.status : 'missing',
        followupStatus: rules.followup ? rules.followup.status : 'missing',
        issues: rules.issues,
        maxFollowUpQuestions: (rules.followup && rules.followup.data && rules.followup.data.selection)
          ? rules.followup.data.selection.maxQuestionsPerRound : 2
      });
      return;
    }
    if (p === '/api/search' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      send(res, 200, search(body.text, body.topK || 4));
      return;
    }
    if (p.startsWith('/api/')) {
      send(res, 404, { error: 'unknown endpoint' });
      return;
    }
    serveStatic(res, p);
  } catch (err) {
    const code = err && err.code === 'TOO_SHORT' ? 400 : 500;
    /* 请求级错误必须落盘：此前只记启动日志，线上出过一次 500 却查不到原因，
       页面只能报「服务未响应」，把服务端故障误报成连不上。 */
    if (code === 500) {
      logLine('请求失败 ' + req.method + ' ' + p + ' :: ' + ((err && err.stack) || err));
    }
    send(res, code, { error: String((err && err.message) || err) });
  }
});

/* 启动日志落盘：出问题时看这个文件，不用猜 */
const LOG = path.join(ROOT, 'server', 'server.log');
function logLine(msg) {
  try {
    fs.appendFileSync(LOG, '[' + new Date().toISOString() + '] ' + msg + '\n', 'utf8');
  } catch (e) { /* 日志失败不影响服务 */ }
}
logLine('启动尝试 pid=' + process.pid + ' cwd=' + process.cwd() + ' node=' + process.version);
process.on('uncaughtException', (e) => { logLine('未捕获异常: ' + (e && e.stack || e)); });
process.on('unhandledRejection', (e) => { logLine('未处理的 Promise 拒绝: ' + e); });

server.on('error', (err) => {
  logLine('服务错误: ' + (err && err.code) + ' ' + (err && err.message));
  console.error('服务无法监听 ' + HOST + ':' + PORT + ' —— ' + (err && err.message));
  console.error('若提示 EADDRINUSE，说明已有一个服务在跑，直接打开 http://' + HOST + ':' + PORT + '/ 即可。');
  logLine('若为 EADDRINUSE，说明已有服务在运行，可直接访问页面。');
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const h = health();
  console.log('和事佬本地服务已启动');
  console.log('  地址：http://' + HOST + ':' + PORT + '/');
  console.log('  版本：' + h.version + ' ｜ 类别 ' + h.categories + ' 类');
  console.log('  语料：参考案例 ' + h.corpus.cases + ' ｜ 典型案例 ' + h.corpus.typical +
    ' ｜ 调解案例 ' + h.corpus.mediation + ' ｜ 法条 ' + h.corpus.laws);
  console.log('  停止：Ctrl+C');
  logLine('服务已就绪 http://' + HOST + ':' + PORT + ' pid=' + process.pid);
});
