# -*- coding: utf-8 -*-
"""重新解析「最高人民法院官网典型案例」批次文件，生成 demo/data/typical.js。

背景：初版解析只取了 `## 案例N` 标题行剩余部分，而多数批次文件的案例名在标题行
之后、`【基本案情】` 之前（常以「——」引出），导致 186 条里 136 条标题为空。
本脚本按「标题行到【基本案情】之间」提取，并对空标题做兜底。

用法：python 脚本/gen_typical_v2.py
"""

import os
import re
import json

SRC = r"C:\Users\ljcljc\Desktop\类案审查数据库\MD语料\最高人民法院官网典型案例"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   'demo', 'data', 'typical.js')

WANT = ['相邻', '漏水', '渗水', '噪音', '噪声', '物业', '赡养', '抚养', '邻里', '楼上',
        '采光', '通行', '调解', '人民调解', '物业费', '公共收益', '装修', '欠薪',
        '劳动报酬', '退换货', '消费者', '预付']

# 标题级筛选：只保留案例名本身与基层调解七类相关的条目，
# 避免把证券、私募、保险等金融典型案例混入（它们在调解场景中无用）
TITLE_KW = ['相邻', '漏水', '渗水', '噪音', '噪声', '物业', '赡养', '抚养', '邻里',
            '采光', '通行', '调解', '欠薪', '劳动', '工资', '消费', '退货', '预付',
            '装修', '买卖', '租赁', '借贷', '供热', '供暖', '水管']

H = re.compile(r'^##\s*案例([一二三四五六七八九十百]+)\s*(.*)$', re.M)


def clean_title(raw, basic):
    """从标题行到【基本案情】之间的文本里提炼案例名。"""
    s = re.sub(r'\s+', '', raw)
    s = s.strip('　 ')
    # 去掉前导破折号与多余标点
    s = re.sub(r'^[—\-－]+', '', s)
    if len(s) >= 8:
        return s[:90]
    # 兜底：用基本案情首句
    b = re.sub(r'\s+', '', basic or '')
    return (b[:34] + '…') if b else ''


def main():
    rows = []
    for fn in sorted(os.listdir(SRC)):
        if not fn.endswith('.md'):
            continue
        with open(os.path.join(SRC, fn), encoding='utf-8') as f:
            t = f.read()
        m = re.search(r'^#\s+(.+)$', t, re.M)
        src_title = m.group(1).strip() if m else ''

        heads = [x for x in H.finditer(t)]
        if not heads:
            continue

        for i, mm in enumerate(heads):
            start = mm.start()
            end = heads[i + 1].start() if i + 1 < len(heads) else len(t)
            seg = t[start:end]
            if len(seg) < 120:          # 目录条目，跳过
                continue
            if not any(w in seg for w in WANT):
                continue

            # 标题可能是「## 案例一　XXX案」同行，也可能在下一行（常以「——」引出）
            after = seg[mm.end():]
            cut = after.find('【基本案情】')
            head_part = (mm.group(2) or '') + (after if cut < 0 else after[:cut])
            head_part = head_part[:400]

            mb = re.search(r'【基本案情】\s*(.{0,500})', seg, re.S)
            basic = re.sub(r'\s+', '', mb.group(1))[:300] if mb else ''

            title = clean_title(head_part, basic)
            if not title:
                continue

            mr = re.search(r'【裁判结果】\s*(.{0,400})', seg, re.S)
            res = re.sub(r'\s+', '', mr.group(1))[:200] if mr else ''

            mn = re.search(r'【案号】\s*\n?\s*(.{0,120})', seg)
            no = re.sub(r'\s+', ' ', mn.group(1)).strip()[:100] if mn else ''

            rows.append({
                'src': src_title,
                't': title,
                'b': basic,
                'r': res,
                'no': no,
                'f': basic[:160],
                'k': [],
                'c': '典型案例',
            })

    # 去重：同一标题只保留一条
    seen, uniq = set(), []
    for r in rows:
        if r['t'] in seen:
            continue
        seen.add(r['t'])
        uniq.append(r)

    # 标题级筛选
    before = len(uniq)
    uniq = [r for r in uniq if any(k in r['t'] for k in TITLE_KW)]
    print('标题筛选：%d → %d 条' % (before, len(uniq)))

    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('window.TYPICAL = ')
        json.dump(uniq, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\n')

    empty = sum(1 for r in uniq if not r['t'])
    print('解析得到：%d 条（去重后），空标题 %d 条' % (len(uniq), empty))
    print('体积：%.1f KB' % (os.path.getsize(OUT) / 1024))
    for r in uniq[:6]:
        print('  -', r['t'][:52])


if __name__ == '__main__':
    main()
