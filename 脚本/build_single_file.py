# -*- coding: utf-8 -*-
"""把 demo/index.html 与四个数据文件合并为单文件版。

用途：对外分发只需要一个 html，双击即用，无需 data 目录。
用法：python 脚本/build_single_file.py
作者：和事佬项目组　｜　最后更新：2026-11-10

设计说明：
- 之所以不在页面里用 fetch 读数据，是因为 file:// 协议下 fetch 会被跨域策略拦截，
  必须用 <script src> 或内联脚本才能保证双击可运行。
- 合并后外部依赖数为 0，可用来自证"零网络请求"。
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_HTML = os.path.join(ROOT, 'demo', 'index.html')
OUT_HTML = os.path.join(ROOT, 'demo', '和事佬_单文件版.html')
DATA_FILES = ['data/laws.js', 'data/cases.js', 'data/typical.js', 'data/mediation.js',
              'data/guide.js', 'data/template.js']


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def main():
    if not os.path.exists(SRC_HTML):
        sys.exit('找不到源文件：%s' % SRC_HTML)

    html = read(SRC_HTML)

    version = 'unknown'
    m = re.search(r"APP_VERSION\s*=\s*'([^']+)'", html)
    if m:
        version = m.group(1)
    build = ''
    m2 = re.search(r"BUILD_DATE\s*=\s*'([^']+)'", html)
    if m2:
        build = m2.group(1)

    total_bytes = 0
    for rel in DATA_FILES:
        path = os.path.join(ROOT, 'demo', rel)
        if not os.path.exists(path):
            sys.exit('缺少数据文件：%s' % path)
        tag = '<script src="%s"></script>' % rel
        if tag not in html:
            sys.exit('index.html 中找不到该引用标签：%s' % tag)
        js = read(path)
        if '</script' in js.lower():
            sys.exit('%s 含 </script 字样，需先转义' % rel)
        html = html.replace(tag, '<script>\n' + js + '\n</script>')
        total_bytes += len(js.encode('utf-8'))
        print('  内联 %-22s %8.1f KB' % (rel, len(js.encode('utf-8')) / 1024))

    left = len(re.findall(r'<script\s+src=', html))
    if left:
        sys.exit('合并后仍残留 %d 个外链 script，请检查' % left)

    with open(OUT_HTML, 'w', encoding='utf-8') as f:
        f.write(html)

    size_mb = os.path.getsize(OUT_HTML) / 1024 / 1024
    print('')
    print('版本      : %s (build %s)' % (version, build or '-'))
    print('源文件    : %.1f KB' % (os.path.getsize(SRC_HTML) / 1024))
    print('数据总量  : %.1f KB' % (total_bytes / 1024))
    print('输出      : %s' % OUT_HTML)
    print('体积      : %.2f MB' % size_mb)
    print('外链残留  : %d' % left)
    if size_mb > 8:
        print('警告：体积超过 8 MB 的 NFR 上限（v1.1.2 起由 2 MB 调整）')
    print('完成')


if __name__ == '__main__':
    main()
