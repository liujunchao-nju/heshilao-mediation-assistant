# -*- coding: utf-8 -*-
"""重新解析「最高人民法院官网典型案例」批次文件，生成 demo/data/typical.js。

背景一：初版解析只取了 `## 案例N` 标题行剩余部分，而多数批次文件的案例名在标题行
之后、`【基本案情】` 之前（常以「——」引出），导致 186 条里 136 条标题为空。
本脚本按「标题行到【基本案情】之间」提取，并对空标题做兜底。

背景二（2026-11-11 增补）：原输出 `c` 恒为「典型案例」、`no` 恒为空，导致
案例层在类案检索中既拿不到案由加权也拿不到案号展示。本次增补：
  1) `cause`：按 demo/index.html 里 16 类 causeAliases 词表从标题抽取案由；
  2) `no` / `nt`：依次尝试【案号】标记、标题内嵌「入库编号：」、正文完整案号。

用法：
    python 脚本/gen_typical_v2.py            # 写 demo/data/typical.js
    python 脚本/gen_typical_v2.py --out x.js # 只出到指定路径，便于对比
"""

import os
import re
import json
import sys

# 来源目录：(路径, 案由覆盖)。官方发布稿为主，2026-11-11 补充采集的基层法院典型案例另置一目录。
SRC_DIRS = [
    (r"C:\Users\ljcljc\Desktop\类案审查数据库\MD语料\最高人民法院官网典型案例", ""),
    (r"C:\Users\ljcljc\Desktop\类案审查数据库\MD语料\补充_20261111_农村建房", "宅基地使用权纠纷"),
]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'demo', 'data', 'typical.js')
HTML = os.path.join(ROOT, 'demo', 'index.html')

WANT = ['相邻', '漏水', '渗水', '噪音', '噪声', '物业', '赡养', '抚养', '邻里', '楼上',
        '采光', '通行', '调解', '人民调解', '物业费', '公共收益', '装修', '欠薪',
        '劳动报酬', '退换货', '消费者', '预付']

# 标题级筛选：只保留案例名本身与基层调解七类相关的条目，
# 避免把证券、私募、保险等金融典型案例混入（它们在调解场景中无用）
TITLE_KW = ['相邻', '漏水', '渗水', '噪音', '噪声', '物业', '赡养', '抚养', '邻里',
            '采光', '通行', '调解', '欠薪', '劳动', '工资', '消费', '退货', '预付',
            '装修', '买卖', '租赁', '借贷', '供热', '供暖', '水管']

H = re.compile(r'^##\s*案例([一二三四五六七八九十百]+)\s*(.*)$', re.M)


def load_vocab():
    """从 index.html 的 causeAliases 读取案由词表，保持与引擎单源。"""
    vocab = set()
    try:
        t = open(HTML, encoding='utf-8').read()
    except OSError:
        return []
    key = 'causeAliases:['
    p = t.find(key)
    while p != -1:
        q = t.find(']', p)
        inner = t[p + len(key):q]
        for x in inner.split(','):
            x = x.strip().strip("'\"")
            if x:
                vocab.add(x)
        p = t.find(key, q)
    return sorted(vocab, key=len, reverse=True)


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


# 小节名 → 归一到三类。两种体例都要认：
#   体例一：【基本案情】…【裁判结果】…（带方括号标记）
#   体例二：单独一行的「简要案情」「诉讼过程」「典型意义」（无标记）
SEC_ALIAS = {
    '基本案情': {'基本案情', '简要案情', '案情简介', '案件事实', '案情',
               '案例摘要', '案情摘要', '基本事实', '具体内容'},
    '裁判结果': {'裁判结果', '诉讼过程', '审理结果', '处理结果', '判决结果'},
    '典型意义': {'典型意义', '裁判要旨', '指导意义', '案例意义'},
}
LABEL2KEY = {}
for _k, _set in SEC_ALIAS.items():
    for _a in _set:
        LABEL2KEY[_a] = _k

BRACKET = re.compile(r'^【([^】]{2,10})】\s*(.*)$')


def split_sections(seg):
    """把一段案例正文拆成 {基本案情/裁判结果/典型意义: 文本}。
    同时支持【X】行内标记与独占一行的裸小节名。"""
    out = {'基本案情': '', '裁判结果': '', '典型意义': ''}
    cur = None
    buf = []
    for raw in seg.split('\n'):
        line = raw.strip()
        if not line:
            continue
        if line.startswith('#'):
            continue
        key = None
        rest = ''
        m = BRACKET.match(line)
        if m and m.group(1) in LABEL2KEY:
            key, rest = LABEL2KEY[m.group(1)], m.group(2).strip()
        elif line in LABEL2KEY:
            key, rest = LABEL2KEY[line], ''
        if key:
            if cur and not out[cur]:
                out[cur] = '\n'.join(buf).strip()
            cur, buf = key, ([rest] if rest else [])
            continue
        if cur:
            buf.append(line)
    if cur and not out[cur]:
        out[cur] = '\n'.join(buf).strip()
    return out


def head_block(after):
    """从案例标题行之后取标题块：连续非空行，遇到小节名、方括号标记或 # 行即停。"""
    out = []
    for line in after.split('\n')[:24]:
        s = line.strip()
        if not s:
            if out:
                break
            continue
        if s.startswith('#') or s.startswith('【') or s in LABEL2KEY:
            break
        out.append(s)
        if sum(len(x) for x in out) >= 160:
            break
    return ''.join(out)


def tidy_title(title):
    """去掉标题里的「（入库编号：…）」前缀与前导标点，编号已在 no 字段单独保存。"""
    s = re.sub(r'^（入库编号[：:][^）]*）', '', title)
    s = re.sub(r'^[：:、，,。.；;\s　—\-－]+', '', s)
    return s.strip()


def body_fallback(seg, title):
    """无小节标记的批次（多为执行类案例，整段散文）：取标题之后的正文段落。"""
    paras = [p.strip() for p in re.split(r'\n\s*\n', seg) if p.strip()]
    keep = []
    for p in paras:
        if p.startswith('#'):
            continue
        flat = re.sub(r'\s+', '', p)
        if flat and flat in re.sub(r'\s+', '', title):
            continue
        if len(flat) < 60 and ('案例' in flat or '目录' in flat):
            continue
        keep.append(p)
    txt = '\n\n'.join(keep).strip()
    return txt[:1500]


def cause_of(title, vocab):
    """案由：优先命中 16 类词表里的最长别名，其次取标题末尾「xx纠纷」。"""
    hits = [a for a in vocab if a in title]
    if hits:
        return max(hits, key=len)
    idx = title.rfind('纠纷')
    if idx >= 2:
        return title[max(0, idx - 6):idx + 2]
    return ''


def case_no(seg, title):
    """返回 (编号, 编号类型)。类型用于前端决定显示「案号」还是「入库编号」。"""
    m = re.search(r'【案号】\s*\n?\s*(.{0,160})', seg)
    if m:
        v = re.sub(r'\s+', ' ', m.group(1)).strip().split('　')[0]
        if v:
            return v[:100], '案号'
    m = re.search(r'入库编号[：:]\s*([A-Za-z0-9\-]{6,})', title)
    if m:
        return m.group(1), '入库编号'
    m = re.search(r'（\d{4}）[\u4e00-\u9fa5A-Za-z0-9]{1,24}号', seg)
    if m:
        return m.group(0)[:-1], '案号'
    return '', ''


def main():
    vocab = load_vocab()
    print('案由词表：%d 条（取最长命中）' % len(vocab))

    rows = []
    files = []
    for d, hint in SRC_DIRS:
        if not os.path.isdir(d):
            print('跳过不存在的目录：%s' % d)
            continue
        for fn in sorted(os.listdir(d)):
            if fn.endswith('.md'):
                files.append((os.path.join(d, fn), hint))
    for path, cause_hint in files:
        with open(path, encoding='utf-8') as f:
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
            # 注意：mm.end() 是相对整篇文本的绝对偏移，切 seg 时必须减去 start
            after = seg[mm.end() - start:]
            head_part = ((mm.group(2) or '').strip() + head_block(after))[:400]

            secs = split_sections(seg)
            basic_full = secs['基本案情']
            basic_flat = re.sub(r'\s+', '', basic_full)

            title = clean_title(head_part, basic_flat[:300])
            if not title:
                continue

            if not basic_full and not secs['典型意义']:
                basic_full = body_fallback(seg, title)
            no, nt = case_no(seg, title)
            title = tidy_title(title)
            if not title:
                continue

            rows.append({
                'src': src_title,
                't': title,
                'b': basic_full,
                'r': secs['裁判结果'],
                'd': secs['典型意义'],
                'no': no,
                'nt': nt,
                'c': '典型案例',
                'cause': cause_hint or cause_of(title, vocab),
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

    out = OUT
    if '--out' in sys.argv:
        out = sys.argv[sys.argv.index('--out') + 1]

    with open(out, 'w', encoding='utf-8') as f:
        f.write('window.TYPICAL = ')
        json.dump(uniq, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\n')

    empty = sum(1 for r in uniq if not r['t'])
    print('解析得到：%d 条（去重后），空标题 %d 条' % (len(uniq), empty))
    print('案由非空：%d 条 ｜ 编号非空：%d 条（案号 %d / 入库编号 %d）' % (
        sum(1 for r in uniq if r['cause']),
        sum(1 for r in uniq if r['no']),
        sum(1 for r in uniq if r['nt'] == '案号'),
        sum(1 for r in uniq if r['nt'] == '入库编号')))
    print('体积：%.1f KB' % (os.path.getsize(out) / 1024))

    # 与现有产物对比标题集，防止筛选口径漂移
    old = os.path.join(ROOT, 'demo', 'data', 'typical.js')
    if os.path.abspath(out) != os.path.abspath(old) and os.path.exists(old):
        raw = open(old, encoding='utf-8').read()
        prev = json.loads(raw[raw.index('['):raw.rindex(']') + 1])
        a = {r['t'] for r in prev}
        b = {r['t'] for r in uniq}
        print('与现有产物对比：旧 %d 条 / 新 %d 条 ｜ 标题完全一致：%s ｜ 旧有新无 %d ｜ 新有旧无 %d'
              % (len(a), len(b), a == b, len(a - b), len(b - a)))
        for x in list(a - b)[:3]:
            print('   旧有新无：', x[:50])
        for x in list(b - a)[:3]:
            print('   新有旧无：', x[:50])

    for r in uniq[:6]:
        print('  -', r['t'][:44], '｜', r['cause'] or '（无案由）', '｜', r['no'] or '（无编号）')


if __name__ == '__main__':
    main()
