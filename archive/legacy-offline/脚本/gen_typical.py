# -*- coding: utf-8 -*-
import os, re, json

SRC = r"C:\Users\ljcljc\Desktop\类案审查数据库\MD语料\最高人民法院官网典型案例"
OUT = r"D:\workbuddy\2026-11-05-13-55-10\苏法杯_和事佬\demo\data\typical.js"

WANT = ['相邻','漏水','渗水','噪音','噪声','物业','赡养','抚养','邻里','楼上','采光','通行',
        '调解','人民调解','物业费','公共收益','装修','欠薪','劳动报酬','退换货','消费者']

H = re.compile(r'^##\s*案例([一二三四五六七八九十百]+)\s*(.*)$', re.M)

rows = []
for fn in sorted(os.listdir(SRC)):
    if not fn.endswith('.md'):
        continue
    t = open(os.path.join(SRC, fn), encoding='utf-8').read()
    title_top = ''
    m = re.search(r'^#\s+(.+)$', t, re.M)
    if m:
        title_top = m.group(1).strip()
    # locate 目录 end: split from first "## 案例一\n" body occurrence (skip 目录 block)
    idxs = [mm for mm in H.finditer(t)]
    if not idxs:
        continue
    # 跳过目录区：真正的案例正文从 "## 案例一" 且下一行非空且随后紧跟内容处开始。
    # 取最后一个 "## 案例一" 作为正文起点附近更稳妥，但为通用性：过滤掉紧邻"## 目录"之后的条目
    dir_pos = t.find('## 目录')
    bodies = []
    for i, mm in enumerate(idxs):
        start = mm.start()
        end = idxs[i+1].start() if i+1 < len(idxs) else len(t)
        seg = t[start:end]
        # 目录条目通常很短（<120 字）
        if len(seg) < 120:
            continue
        bodies.append(seg)
    for seg in bodies:
        head = seg.split('\n', 1)[0]
        name = re.sub(r'^##\s*案例[一二三四五六七八九十百]+\s*', '', head).strip()
        if not any(w in seg for w in WANT):
            continue
        if not any(w in (name + seg[:200]) for w in WANT):
            continue
        basic = ''
        mb = re.search(r'【基本案情】\s*(.{0,400})', seg, re.S)
        if mb:
            basic = re.sub(r'\s+', '', mb.group(1))[:300]
        res = ''
        mr = re.search(r'【裁判结果】\s*(.{0,300})', seg, re.S)
        if mr:
            res = re.sub(r'\s+', '', mr.group(1))[:200]
        no = ''
        mn = re.search(r'【案号】\s*\n?\s*(.{0,120})', seg)
        if mn:
            no = re.sub(r'\s+', ' ', mn.group(1)).strip()[:100]
        rows.append({
            'src': title_top,
            't': name[:80],
            'b': basic,
            'r': res,
            'no': no,
            'f': basic[:160],
            'k': [],
            'c': '典型案例',
        })

with open(OUT, 'w', encoding='utf-8') as f:
    f.write('window.TYPICAL = ')
    json.dump(rows, f, ensure_ascii=False, separators=(',',':'))
    f.write(';\n')
print('typical cases:', len(rows), 'sizeKB:', round(os.path.getsize(OUT)/1024))
for r in rows[:8]:
    print('-', r['t'][:50], '|', r['src'][:30])
