# -*- coding: utf-8 -*-
"""扩容参考案例索引：把 5307 份源语料中与 16 类相关但此前未入选的案件补进来。

背景：原索引 745 条只覆盖了部分案由，源库里还有一百多件同类案件未被选入
（相邻 32、承揽 38、名誉 27、侵权 8、劳动 5、物业 3、借贷 2 等）。
本脚本按 16 类的案由别名筛出这些案件，取全文入库，字段与现有索引一致。

用法：python 脚本/expand_cases.py [--dry]
"""

import io
import os
import re
import sys
import json

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# 来源目录与入库模式：
#   ref     按 16 类案由/关键词相关性筛选
#   supp    定向采集，全部入库
#   guiding 指导性案例，整层入库（用户 2026-11-11 决定，不再计较体积上限）
SRC_DIRS = [
    (r"C:\Users\ljcljc\Desktop\类案审查数据库\MD语料\参考案例", 'ref'),
    (r"C:\Users\ljcljc\Desktop\类案审查数据库\MD语料\指导性案例", 'guiding'),
    (r"C:\Users\ljcljc\Desktop\类案审查数据库\MD语料\补充_20261111_案例库", 'supp'),
]
OUT = os.path.join(ROOT, 'demo', 'data', 'cases.js')
HTML = os.path.join(ROOT, 'demo', 'index.html')


# 关键词层面的补漏词表：宅基地/农村建房、民间借贷两个薄弱主题
KW_TOPICS = ['宅基地', '农村房屋', '农村建房', '翻建', '一户一宅',
             '民间借贷', '借条']

SEC = re.compile(r"^##\s*(基本案情|裁判要旨|裁判理由|关键词|审查标注|关联索引|口语案情)\s*$", re.M)


def parse_fm(text):
    if not text.startswith('---'):
        return None, text
    end = text.find('\n---', 3)
    if end < 0:
        return None, text
    fm = text[3:end]
    body = text[end + 4:]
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


def sections(text):
    out = {}
    ms = list(SEC.finditer(text))
    for i, m in enumerate(ms):
        end = ms[i + 1].start() if i + 1 < len(ms) else len(text)
        out[m.group(1)] = re.sub(r'\n{3,}', '\n\n', text[m.end():end].strip())
    return out


def load_aliases():
    html = io.open(HTML, encoding='utf-8').read()
    aliases = []
    key = 'causeAliases:['
    p = html.find(key)
    while p != -1:
        q = html.find(']', p)
        for x in html[p + len(key):q].split(','):
            x = x.strip().strip("'\"")
            if x and x not in aliases:
                aliases.append(x)
        p = html.find(key, q)
    return aliases


def main():
    raw = io.open(OUT, encoding='utf-8').read()
    rows = json.loads(raw[raw.index('['):raw.rindex(']') + 1])
    have = {r.get('id') for r in rows}
    print('现有索引：%d 条' % len(rows))

    aliases = load_aliases()
    print('案由别名池：%d 个' % len(aliases))

    added = []
    for d, mode in SRC_DIRS:
        if not os.path.isdir(d):
            print('跳过不存在的目录：%s' % d)
            continue
        for fn in sorted(os.listdir(d)):
            if not fn.endswith('.md'):
                continue
            t = io.open(os.path.join(d, fn), encoding='utf-8').read()
            fm, body = parse_fm(t)
            if not fm:
                continue
            cid = fm.get('id', '')
            if not cid or cid in have:
                continue
            gd = (mode == 'guiding') or str(fm.get('gd', '')).strip() == '1'
            kws = fm.get('keywords', []) or []
            # 指导性案例的 front matter 没有 cause，用关键词第二位兜底
            cause = fm.get('cause', '') or (kws[1] if len(kws) > 1 else (kws[0] if kws else ''))
            # 刑事、行政、执行类不入库：调解场景用不到，且案由别名会误撞罪名
            if mode != 'guiding' and ('罪' in cause or cause.startswith('行政') or cause.startswith('执行')):
                continue
            # 案由命中，或关键词命中（案例库不少案件的关键词比案由更贴近场景，
            # 例如案由写「定金合同纠纷」但关键词是「农村宅基地」）
            kw = ''.join(kws)
            hit_cause = any(a in cause for a in aliases)
            hit_kw = any(t in kw for t in KW_TOPICS)
            # supp 为定向采集、guiding 为整层入库，均不做相关性过滤
            if mode == 'ref' and not (hit_cause or hit_kw):
                continue
            secs = sections(body)
            focus = fm.get('focus') or []
            rec = {
                'id': cid,
                't': fm.get('title', ''),
                'c': cause,
                'ct': fm.get('court', ''),
                'no': fm.get('case_no', ''),
                'd': fm.get('judgment_date', ''),
                'k': fm.get('keywords', []) or [],
                'f': (focus[0] if focus else ''),
                'fc': fm.get('focus_confidence', ''),
                'b': secs.get('基本案情') or secs.get('口语案情') or '',
                'r': secs.get('裁判要旨') or '',
            }
            if gd:
                rec['gd'] = 1
                rec['_src'] = '最高人民法院指导性案例'
            if not rec['t']:
                continue
            added.append(rec)
            have.add(cid)

    print('新增：%d 条' % len(added))
    from collections import Counter
    print('新增案由分布：', Counter(r['c'] for r in added).most_common(12))
    print('其中有基本案情：%d 条，有裁判要旨：%d 条' % (
        sum(1 for r in added if r['b']), sum(1 for r in added if r['r'])))

    merged = rows + added
    payload = 'window.CASES = ' + json.dumps(merged, ensure_ascii=False, separators=(',', ':')) + ';\n'
    print('合并后 %d 条，体积 %.0f KB（原 %.0f KB）' % (
        len(merged), len(payload.encode('utf-8')) / 1024, os.path.getsize(OUT) / 1024))

    if '--dry' in sys.argv:
        print('干跑，未写入')
        return
    io.open(OUT, 'w', encoding='utf-8').write(payload)
    print('已写入 %s' % OUT)


if __name__ == '__main__':
    main()
