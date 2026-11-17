/** 本机无头浏览器验收；只加载本项目构建和虚构素材，使用独立profile并关闭自身Chrome。 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const root = path.resolve(import.meta.dirname, '../../..');
const built = path.join(root, 'apps/web/dist');
const output = path.join(root, 'outputs/browser');
const profile = path.join(root, '.taste-skill/browser-smoke');
fs.mkdirSync(output, { recursive: true }); fs.mkdirSync(profile, { recursive: true });
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find(p => p && fs.existsSync(p));
assert.ok(chrome, '请配置CHROME_PATH指向Chrome/Edge。');
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml' };
const server = http.createServer((req, res) => {
  const filename = path.resolve(built, '.' + new URL(req.url, 'http://localhost').pathname);
  if (filename !== built && !filename.startsWith(built + path.sep)) { res.writeHead(403); return res.end(); }
  const file = fs.existsSync(filename) && fs.statSync(filename).isFile() ? filename : path.join(built, 'index.html');
  res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const portFile = path.join(profile, 'DevToolsActivePort');
if (fs.existsSync(portFile)) fs.unlinkSync(portFile);
const child = spawn(chrome, ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0',
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-gpu', '--hide-scrollbars',
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let ws;
const checks = [], errors = [], requests = [];
const kill = () => { if (child.exitCode != null) return; try {
  if (os.platform() === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio:'ignore' });
  else child.kill();
} catch {} };
const guard = setTimeout(() => { kill(); server.close(); process.exit(2); }, 110_000);
try {
  let port;
  for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]); } catch {} }
  assert.ok(port, 'Chrome未启动。');
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once:true }); ws.addEventListener('error', reject, { once:true }); });
  let seq = 0; const pending = new Map();
  ws.addEventListener('message', event => {
    const m = JSON.parse(event.data);
    if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);
    if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
  });
  const send = (method, params = {}, sessionId) => new Promise(resolve => {
    const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const target = await send('Target.createTarget', { url: 'about:blank' });
  const attached = await send('Target.attachToTarget', { targetId: target.result.targetId, flatten:true });
  const sid = attached.result.sessionId;
  const command = async (method, params) => { const r = await send(method, params, sid); if (r.error) throw new Error(r.error.message); return r.result; };
  const evaluate = async expression => {
    const r = await command('Runtime.evaluate', { expression, awaitPromise:true, returnByValue:true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const waitFor = async expression => { for (let i = 0; i < 80; i++) { if (await evaluate(`Boolean(${expression})`)) return; await sleep(60); } throw new Error('页面未达到预期状态：' + expression); };
  const click = text => evaluate(`(() => { const e = [...document.querySelectorAll('button')].find(e => e.offsetWidth && e.textContent.trim() === ${JSON.stringify(text)}); if(!e) throw new Error('button missing: '+${JSON.stringify(text)}); e.click(); })()`);
  const clickIncludes = text => evaluate(`(() => { const e = [...document.querySelectorAll('button')].find(e => e.offsetWidth && e.textContent.includes(${JSON.stringify(text)})); if(!e) throw new Error('button missing: '+${JSON.stringify(text)}); e.click(); })()`);
  const input = (id, value) => evaluate(`(() => {const e=document.getElementById(${JSON.stringify(id)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const screenshot = async name => { await sleep(330); const shot = await command('Page.captureScreenshot', { format:'png', captureBeyondViewport:false }); fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(shot.data, 'base64')); };
  const overflow = async label => { assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false, label + '横向溢出'); checks.push(label); };
  const metrics = async width => command('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor:1, mobile:width < 600 });

  await command('Page.enable'); await command('Runtime.enable'); await command('Network.enable');
  await metrics(1440); await command('Page.navigate', { url:origin });
  await waitFor("document.querySelector('.dj-hero')");
  await screenshot('welcome-1440'); await overflow('welcome1440');
  await command('Input.dispatchKeyEvent', { type:'keyDown', key:'Tab', code:'Tab', windowsVirtualKeyCode:9 });
  await command('Input.dispatchKeyEvent', { type:'keyUp', key:'Tab', code:'Tab', windowsVirtualKeyCode:9 });
  assert.equal(await evaluate("document.activeElement.className"), 'skip-link'); checks.push('keyboard skip link');

  // Switch to deterministic local preview adapter for standalone smoke test
  await clickIncludes('运行模式：'); await waitFor("document.querySelector('[role=dialog]')");
  await clickIncludes('两题后查看报告'); await waitFor("document.getElementById('narrative')");

  await click('开始分析'); await waitFor("document.querySelector('[role=alert]')"); checks.push('blank validation');
  await input('narrative', '【虚构】需要保留的案情'); await click('楼上漏水');
  await waitFor("document.querySelector('[role=dialog]')"); await click('保留当前内容');
  assert.equal(await evaluate("document.getElementById('narrative').value"), '【虚构】需要保留的案情');
  await click('楼上漏水'); await waitFor("document.querySelector('[role=dialog]')"); await click('使用这个示例');
  await waitFor("!document.querySelector('[role=dialog]')"); await screenshot('input-1440');
  await click('开始分析'); await waitFor("document.getElementById('answer')"); await screenshot('question-1440');
  await input('answer', '【虚构】双方尚未共同查看'); await click('确认并继续');
  assert.ok(await evaluate("document.getElementById('answer') && document.querySelector('.dj-q-pill').textContent.includes('2 / 2')")); checks.push('first answer stays local');
  await click('不知道'); await waitFor("document.querySelector('.dj-report-wrap')");
  await screenshot('report-1440'); await overflow('report1440');
  await evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async t=>{window.__copiedReport=t}}})");
  await click('复制报告'); await waitFor("window.__copiedReport");
  assert.ok(await evaluate("window.__copiedReport.includes('协议草案') && window.__copiedReport.includes('完整原文') && window.__copiedReport.includes('【待填：')")); checks.push('copy all modules through controlled clipboard');
  await evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('permission denied')}}})");
  await click('已复制全文'); await waitFor("document.querySelector('.dj-copy-feedback').textContent.includes('未允许复制')");
  assert.ok(await evaluate("document.querySelector('.dj-report-actions button').textContent.includes('复制报告')")); checks.push('clipboard failure visible');
  await evaluate("document.querySelectorAll('.dj-rail-nav button')[1].click()");
  await waitFor("document.querySelector('.dj-citation-btn')"); await screenshot('issues-1440');
  await evaluate("document.querySelector('.dj-citation-btn').click()");
  await waitFor("document.querySelector('dialog[open]')"); await screenshot('citation-1440');
  assert.ok(await evaluate("document.querySelector('dialog[open]').textContent.includes('完整原文')"));
  assert.ok(await evaluate("(() => { const r=document.querySelector('dialog[open]').getBoundingClientRect(); return Math.abs(r.left+r.width/2-innerWidth/2)<2 && Math.abs(r.top+r.height/2-innerHeight/2)<2; })()")); checks.push('citation dialog centered');
  await command('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', windowsVirtualKeyCode:27 });
  await command('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', windowsVirtualKeyCode:27 });
  await waitFor("!document.querySelector('dialog[open]')");
  assert.ok(await evaluate("document.activeElement.classList.contains('dj-citation-btn')")); checks.push('citation Escape and focus return');
  for (const width of [1024, 820, 768, 390, 320]) { await metrics(width); await overflow('report' + width); if (width === 390) await screenshot('report-390'); }
  await metrics(1440); await command('Emulation.setEmulatedMedia', { media:'print' });
  assert.ok(await evaluate("getComputedStyle(document.querySelector('.rw-print')).display !== 'none' && getComputedStyle(document.querySelector('.dj-report-screen')).display === 'none'"));
  const pdf = await command('Page.printToPDF', { printBackground:true, preferCSSPageSize:true });
  fs.writeFileSync(path.join(output, 'report-print.pdf'), Buffer.from(pdf.data, 'base64')); checks.push('print all modules');
  await command('Emulation.setEmulatedMedia', { media:'screen' });
  await clickIncludes('新调解'); await waitFor("document.querySelector('[role=dialog]')"); await click('保留当前内容');
  assert.ok(await evaluate("!!document.querySelector('.dj-report-wrap')")); checks.push('restart confirmation');
  for (const [label, expected] of [['一题后查看报告','single'],['直接查看报告','direct'],['风险优先','risk'],['信息不足','limited'],['规则停止','stopped'],['请求失败','error']]) {
    await clickIncludes('运行模式：'); await waitFor("document.querySelector('[role=dialog]')"); await clickIncludes(label);
    await waitFor("document.getElementById('narrative')"); await input('narrative', '【虚构】场景演练'); await click('开始分析');
    if (expected === 'single') { await waitFor("document.getElementById('answer')"); assert.ok(await evaluate("document.querySelector('.dj-q-pill').textContent.includes('1 / 1')")); await click('跳过补充'); }
    if (expected === 'error') { await waitFor("document.querySelector('[role=alert]')"); checks.push('visible model error'); continue; }
    await waitFor("document.querySelector('.dj-report-wrap')");
    if (expected === 'limited') {
      const fixtures = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/fixtures/responses.json'), 'utf8'));
      const notice = fixtures.scenarios.find(s => s.id === 'limited-insufficient_information').payload.report.notices[0].text;
      assert.ok(await evaluate(`document.querySelector('.dj-status-banner').textContent.includes(${JSON.stringify(notice)})`)); checks.push('limited reason visible before navigation');
    }
    if (expected === 'risk' || expected === 'stopped') {
      assert.ok(await evaluate("!!document.querySelector('.dj-status-banner')"));
      assert.equal(await evaluate("[...document.querySelectorAll('.dj-rail-nav button')].some(b=>['调解方案','协议草案'].some(x=>b.textContent.includes(x)))"), false);
      checks.push(expected + ' visible and excludes settlement');
    }
  }
  await command('Page.navigate', { url:origin }); await waitFor("document.querySelector('.dj-hero')"); await metrics(390); await screenshot('welcome-390');
  await click('开始梳理'); await waitFor("document.getElementById('narrative')"); await screenshot('input-390');
  for (const width of [390, 320]) { await metrics(width); await overflow('input' + width); }
  assert.equal(await evaluate('localStorage.length + sessionStorage.length'), 0); checks.push('no persistence');
  assert.deepEqual(errors, []);
  assert.ok(requests.filter(u => /^https?:/.test(u)).every(u => u.startsWith(origin))); checks.push('no third-party requests');
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ checks, runtimeErrors:errors, widths:[1440,1024,820,768,390,320], clipboard:'controlled browser stub', realBackend:false, realModel:false },null,2));
  console.log(JSON.stringify({ checks:checks.length, runtimeErrors:errors.length, shots:output, passed:true }));
  await send('Browser.close'); ws.close();
} finally {
  clearTimeout(guard); if (ws?.readyState === WebSocket.OPEN) ws.close(); kill();
  await new Promise(resolve => server.close(resolve));
}
