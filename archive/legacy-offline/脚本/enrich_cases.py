# -*- coding: utf-8 -*-
"""为参考案例索引补齐正文：基本案情（b）与裁判要旨（r）。

背景：cases.js 原本只带争议焦点（f），类案卡片上除案号外没有实质内容，
读起来像空卡。源语料（MD语料/参考案例）里每案都有完整「基本案情」「裁判要旨」
「裁判理由」，此前未入库。

做法：按 id 精确匹配源文件，取小节原文写入 b / r；不截断，长度由前端摘要+展开处理。

用法：python 脚本/enrich_cases.py [--dry]
"""

import io
import os
import re
import sys
import json

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = r"C:\Users\ljcljc\Desktop\类案审查数据库\MD语料\参考案例"
OUT = os.path.join(ROOT, 'demo', 'data', 'cases.js')

SEC = re.compile(r"^##\s*(口语案情|基本案情|裁判理由|裁判要旨|关键词|审查标注|关联索引)\s*$", re.M)
IDRE = re.compile(r"\[案例库\]参考案例\s+([0-9\-]+)")


def sections(text):
    out = {}
    ms = list(SEC.finditer(text))
    for i, m in enumerate(ms):
        end = ms[i + 1].start() if i + 1 < len(ms) else len(text)
        out[m.group(1)] = re.sub(r"\n{3,}", "\n\n", text[m.end():end].strip())
    return out


def main():
    raw = io.open(OUT, encoding="utf-8").read()
    rows = json.loads(raw[raw.index("["):raw.rindex("]") + 1])
    print("索引条数：%d" % len(rows))

    index = {}
    for fn in os.listdir(SRC):
        if not fn.endswith(".md"):
            continue
        m = IDRE.match(fn)
        if m:
            index[m.group(1)] = os.path.join(SRC, fn)
    print("源文件可匹配：%d" % len(index))

    hit = no_basic = no_digest = 0
    chars_b = chars_r = 0
    for r in rows:
        p = index.get(r.get("id", ""))
        if not p:
            continue
        s = sections(io.open(p, encoding="utf-8").read())
        if not s:
            continue
        hit += 1
        b = s.get("基本案情") or s.get("口语案情") or ""
        d = s.get("裁判要旨") or ""
        if not b:
            no_basic += 1
        if not d:
            no_digest += 1
        r["b"] = b
        r["r"] = d
        chars_b += len(re.sub(r"\s+", "", b))
        chars_r += len(re.sub(r"\s+", "", d))

    print("命中：%d ｜ 缺基本案情：%d ｜ 缺裁判要旨：%d" % (hit, no_basic, no_digest))
    print("正文字数：案情 %d ／ 要旨 %d" % (chars_b, chars_r))

    payload = 'window.CASES = ' + json.dumps(rows, ensure_ascii=False, separators=(',', ':')) + ';\n'
    size_kb = len(payload.encode('utf-8')) / 1024
    print("输出体积：%.0f KB（原 %.0f KB）" % (size_kb, os.path.getsize(OUT) / 1024))

    if '--dry' in sys.argv:
        print('干跑，未写入')
        return
    with io.open(OUT, 'w', encoding='utf-8') as f:
        f.write(payload)
    print('已写入 %s' % OUT)


if __name__ == '__main__':
    main()
