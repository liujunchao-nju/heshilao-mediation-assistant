/* 引用校验：模型给的法条引用必须条号存在且原文逐字一致，案例引用必须编号真实存在。
   校验不过就替换成库内原文，或整段降级，绝不放行。 */

export function normalize(text) {
  return String(text || '')
    .replace(/\s+/g, '')
    .replace(/[（(]\s*现行有效\s*[)）]/g, '')
    .replace(/[。；;，,、]/g, '')
    .trim();
}

/* 正文中出现的案号与入库编号，必须在库内；否则标为待核，避免假编号留在报告里 */
const CASE_NO_RE = /[（(]\d{4}[)）][一-龥\d]{0,8}\d+号/g;
const CASE_ID_RE = /\d{4}-\d{2}-\d-\d{3}-\d{3}/g;
/* 法名不做宽松匹配，改为按库内法规名动态构造，避免把前缀词吞进法名 */

export function makeVerifier(laws, caseIds) {
  const lawMap = laws || {};
  const ids = new Set(caseIds || []);

  /* 库内合法条号：按法规名分组，动态构造精确匹配用的正则 */
  const lawMap2 = new Map();          // 法规名 -> Set(条号)
  Object.keys(lawMap).forEach(k => {
    const l = lawMap[k];
    if (!l || !l.n || !l.a) return;
    if (!lawMap2.has(l.n)) lawMap2.set(l.n, new Set());
    lawMap2.get(l.n).add(l.a);
  });
  const lawNames = [...lawMap2.keys()].sort((a, b) => b.length - a.length);
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, (c) => '\\' + c);
  const lawRe = lawNames.length
    ? new RegExp('《?(' + lawNames.map(escapeRe).join('|') + ')》?第([一二三四五六七八九十百千零]+)条', 'g')
    : null;

  return {
    /* 校验一条法条引用 */
    checkLaw(cit) {
      const id = String((cit && cit.lawId) || '').trim();
      const quote = String((cit && cit.quote) || '').trim();
      if (!id || !lawMap[id]) {
        return { ok: false, reason: '条号不存在：' + (id || '(空)'), fixed: null };
      }
      const law = lawMap[id];
      if (!quote) {
        return { ok: false, reason: '缺少引文', fixed: law.t };
      }
      if (normalize(quote) !== normalize(law.t)) {
        return { ok: false, reason: '引文与库内原文不一致', fixed: law.t };
      }
      return { ok: true, law: { id, n: law.n, a: law.a, t: law.t, eff: law.eff, cat: law.cat } };
    },

    /* 校验一条案例引用 */
    checkCase(cit) {
      const id = String((cit && cit.caseId) || '').trim();
      if (!id || !ids.has(id)) {
        return { ok: false, reason: '案例编号不存在：' + (id || '(空)') };
      }
      return { ok: true, caseId: id };
    },

    /* 清理正文中的可疑编号与库外条号 */
    sanitizeBody(text) {
      let body = String(text || '');
      const found = [];
      body = body.replace(CASE_NO_RE, m => {
        if (ids.has(m)) return m;
        found.push(m);
        return '（案号待核）';
      });
      body = body.replace(CASE_ID_RE, m => {
        if (ids.has(m)) return m;
        found.push(m);
        return '（编号待核）';
      });
      if (lawRe) {
        body = body.replace(lawRe, (m, name, art) => {
          const set = lawMap2.get(name);
          if (set && set.has('第' + art + '条')) return m;
          found.push(m);
          return '（条号待核）';
        });
      }
      return { body, found };
    },

    /* 校验整份报告，返回修正后的 sections 与问题清单 */
    checkReport(sections) {
      const issues = [];
      const out = (sections || []).map(sec => {
        const copy = Object.assign({}, sec);
        if (sec.body) {
          const cleaned = this.sanitizeBody(sec.body);
          if (cleaned.found.length) {
            issues.push({ section: sec.key, type: 'body', reason: '正文含库外编号或条号：' + cleaned.found.slice(0, 3).join('、') });
            copy.body = cleaned.body;
          }
        }
        if (Array.isArray(sec.citations) && sec.citations.length) {
          const lawCits = [], caseCits = [];
          sec.citations.forEach(c => {
            if (c && c.caseId !== undefined) {
              const r = this.checkCase(c);
              if (r.ok) caseCits.push(r.caseId);
              else issues.push({ section: sec.key, type: 'case', reason: r.reason });
            } else {
              const r = this.checkLaw(c);
              if (r.ok) lawCits.push(r.law);
              else {
                issues.push({ section: sec.key, type: 'law', reason: r.reason, fixed: r.fixed });
                if (r.fixed) lawCits.push({ id: c.lawId, n: lawMap[c.lawId].n, a: lawMap[c.lawId].a, t: r.fixed, eff: lawMap[c.lawId].eff, cat: lawMap[c.lawId].cat });
              }
            }
          });
          copy.citations = lawCits.concat(caseCits.map(id => ({ caseId: id })));
        }
        return copy;
      });
      return { sections: out, issues, ok: issues.length === 0 };
    }
  };
}
