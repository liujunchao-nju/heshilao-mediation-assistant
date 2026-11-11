# -*- coding: utf-8 -*-
import os, re, json

SRC = r"C:\Users\ljcljc\Desktop\类案审查数据库\MD语料\参考案例"
OUT = r"D:\workbuddy\2026-11-05-13-55-10\苏法杯_和事佬\demo\data\cases.js"

KEY = ['相邻','物业','赡养','抚养','扶养','离婚','继承','劳动','借贷','买卖','租赁','消费','侵权',
       '人身损害','服务合同','承揽','装修','医疗','教育','供水','供用','宅基地','土地承包','所有权',
       '共有','居间','保管','修理','退换','产品','质量','安全']

def parse_fm(text):
    if not text.startswith('---'):
        return None
    end = text.find('\n---', 3)
    if end < 0:
        return None
    d = {}
    for line in text[3:end].split('\n'):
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
    return d

rows = []
for fn in os.listdir(SRC):
    if not fn.endswith('.md'):
        continue
    try:
        t = open(os.path.join(SRC, fn), encoding='utf-8').read()
    except Exception:
        continue
    fm = parse_fm(t)
    if not fm:
        continue
    cause = fm.get('cause', '') or ''
    if not any(k in cause for k in KEY):
        continue
    focus = fm.get('focus') or []
    if isinstance(focus, str):
        focus = [focus]
    kws = fm.get('keywords') or []
    if isinstance(kws, str):
        kws = [kws]
    sts = fm.get('statutes') or []
    if isinstance(sts, str):
        sts = [sts]
    rows.append({
        'id': fm.get('id',''),
        't': fm.get('title',''),
        'c': cause,
        'ct': fm.get('court',''),
        'no': fm.get('case_no',''),
        'd': fm.get('judgment_date',''),
        'k': kws[:8],
        's': sts[:6],
        'f': (focus[0][:200] if focus else ''),
        'fc': fm.get('focus_confidence',''),
        'fs': fm.get('focus_source',''),
        'r': (fm.get('judgment_result','') or '')[:140],
    })

rows.sort(key=lambda x: (x['c'], x['id']))
with open(OUT, 'w', encoding='utf-8') as f:
    f.write('window.CASES = ')
    json.dump(rows, f, ensure_ascii=False, separators=(',',':'))
    f.write(';\n')

print('cases:', len(rows))
print('size(KB):', round(os.path.getsize(OUT)/1024))
from collections import Counter
cc = Counter(x['c'] for x in rows)
print('distinct causes:', len(cc))
print('相邻关系:', cc.get('相邻关系',0), '| 物业服务合同:', cc.get('物业服务合同',0),
      '| 赡养:', cc.get('赡养',0), '| 抚养费:', cc.get('抚养费',0),
      '| 劳动争议:', cc.get('劳动争议',0), '| 劳动合同:', cc.get('劳动合同',0),
      '| 民间借贷:', cc.get('民间借贷',0), '| 租赁合同:', cc.get('租赁合同',0))
