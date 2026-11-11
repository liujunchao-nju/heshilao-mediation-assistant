# -*- coding: utf-8 -*-
import os, re, json, sys
from collections import Counter

SRC = r"C:\Users\ljcljc\Desktop\类案审查数据库\MD语料\参考案例"
OUT = r"D:\workbuddy\2026-11-05-13-55-10\苏法杯_和事佬\demo\data"

def parse_fm(text):
    if not text.startswith('---'):
        return None, text
    end = text.find('\n---', 3)
    if end < 0:
        return None, text
    fm = text[3:end]
    body = text[end+4:]
    d = {}
    for line in fm.split('\n'):
        line = line.rstrip('\r')
        m = re.match(r'^([a-z_]+):\s*(.*)$', line)
        if not m:
            continue
        k, v = m.group(1), m.group(2).strip()
        if v.startswith('[') and v.endswith(']'):
            try:
                d[k] = json.loads(v)
            except Exception:
                d[k] = [x.strip().strip('"') for x in v[1:-1].split(',') if x.strip()]
        elif v.startswith('"') and v.endswith('"'):
            d[k] = v[1:-1]
        else:
            d[k] = v
    return d, body

rows = []
causes = Counter()
for fn in os.listdir(SRC):
    if not fn.endswith('.md'):
        continue
    p = os.path.join(SRC, fn)
    try:
        with open(p, 'r', encoding='utf-8') as f:
            t = f.read()
    except Exception:
        continue
    fm, body = parse_fm(t)
    if not fm:
        continue
    cause = fm.get('cause', '')
    causes[cause] += 1
    rows.append({
        'id': fm.get('id', ''),
        'title': fm.get('title', ''),
        'cause': cause,
        'court': fm.get('court', ''),
        'case_no': fm.get('case_no', ''),
        'date': fm.get('judgment_date', ''),
        'keywords': fm.get('keywords', []),
        'statutes': fm.get('statutes', []),
        'focus': fm.get('focus', []),
        'fc': fm.get('focus_confidence', ''),
        'fs': fm.get('focus_source', ''),
        'result': (fm.get('judgment_result', '') or '')[:160],
    })

print('total parsed:', len(rows))
print('--- top 40 cause ---')
for c, n in causes.most_common(40):
    print(n, c)
with open(os.path.join(OUT, '_causes.txt'), 'w', encoding='utf-8') as f:
    for c, n in causes.most_common():
        f.write('%d\t%s\n' % (n, c))
