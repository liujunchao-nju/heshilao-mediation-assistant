/* 联网检索工具：走百炼 MCP 的 WebSearch 服务，用同一个模型密钥鉴权。
   三条硬约束（见 server/rules/global.md 第 11—13 条）：
     1. 检索词必须匿名化，不含当事人身份信息
     2. 单次任务检索次数有上限
     3. 结果只作线索，不作为法条依据，引用须标注来源与获取日期 */

const MCP_URL = 'https://dashscope.aliyuncs.com/api/v1/mcps/WebSearch/mcp';
const TOOL_NAME = 'bailian_web_search';

/* 本地粗脱敏兜底：去掉数字金额、身份证样式的串、常见地址词。
   正式检索词应由模型按规则改写成抽象法律问题，脱敏只是第二道保险。 */
export function scrub(text) {
  return String(text || '')
    .replace(/[0-9]+(?:\.[0-9]+)?\s*(?:万元|亿元|元|块|万|亿)/g, '某数额')
    .replace(/[0-9]{6,}/g, '某编号')
    .replace(/[\u4e00-\u9fa5]{2,4}?某[\u4e00-\u9fa5]{0,3}?(?:小区|村|组|社区|路|街|巷)/g, '某地点')
    .replace(/(?:我叫|本人是|原告|被告|申请人|被申请人|上诉人|被上诉人)\s*[\u4e00-\u9fa5]{2,4}/g, '某当事人')
    .replace(/[0-9]{4}\s*年\s*[0-9]{1,2}\s*月\s*[0-9]{1,2}\s*日/g, '某日期')
    .trim();
}

export async function webSearch(query, opts = {}) {
  const {
    apiKey,
    maxCalls = 2,
    callsUsed = 0,
    timeoutMs = 15000,
    topK = 5
  } = opts;

  if (!apiKey) return { available: false, reason: '未配置密钥，联网检索未启用' };
  if (callsUsed >= maxCalls) {
    return { available: false, reason: '已达本次任务检索次数上限（' + maxCalls + ' 次）' };
  }

  const clean = scrub(query);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(MCP_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        Authorization: 'Bearer ' + apiKey
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: TOOL_NAME, arguments: { query: clean } }
      }),
      signal: ac.signal
    });
    const text = await res.text();
    if (!res.ok) return { available: false, reason: '搜索服务返回 ' + res.status };

    let data = null;
    try { data = JSON.parse(text); } catch {
      const m = text.match(/data:\s*(\{[\s\S]*?\})\s*\n/);
      if (m) { try { data = JSON.parse(m[1]); } catch { /* 留给下面的兜底 */ } }
    }
    const blocks = (data && data.result && data.result.content) || [];
    let payload = null;
    for (const b of blocks) {
      try { payload = JSON.parse(b.text); break; } catch { /* 继续找下一段 */ }
    }
    const pages = (payload && payload.pages) || [];
    const results = pages.slice(0, topK).map(p => ({
      title: p.title || p.hostname || '',
      url: p.url || p.host || '',
      source: p.hostname || p.host || '',
      snippet: (p.snippet || '').slice(0, 300),
      publishedAt: p.publish_time || p.date || ''
    }));

    return {
      available: true,
      query: clean,
      fetchedAt: new Date().toISOString(),
      results,
      note: '联网结果仅作线索，引用前需核对原文、来源与日期，不得作为法条依据'
    };
  } catch (err) {
    const reason = err.name === 'AbortError' ? '搜索超时' : ('搜索失败：' + (err.message || err));
    return { available: false, reason };
  } finally {
    clearTimeout(timer);
  }
}

/* 把搜索结果转成模型可读的引用片段 */
export function toModelContext(result) {
  if (!result || !result.available || !result.results.length) return '（本次联网检索没有可用结果）';
  return result.results.map((r, i) =>
    `[${i + 1}] ${r.title}\n    来源：${r.source}${r.publishedAt ? '（' + r.publishedAt + '）' : ''}\n    ${r.snippet}`
  ).join('\n');
}
