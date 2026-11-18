# -*- coding: utf-8 -*-
"""提交前检查：防止把真实案例语料误带入版本库。

用法：python 脚本/check_before_commit.py
退出码 0 = 通过，1 = 检测到风险，请处理后重新运行。

背景：本仓库刻意不含第三方案例语料，demo/data/ 下三个案例文件是占位示例。
若本地用真实语料覆盖过同名文件，git 会把它当作修改提交，需要在这里拦住。
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'demo', 'data')

PLACEHOLDER_MARK = '占位示例'
MAX_ROWS = 3  # 占位版本每个文件只有 1 条；留一点余量

TARGETS = [
    ('cases.js', 'CASES'),
    ('typical.js', 'TYPICAL'),
    ('mediation.js', 'MEDIATION'),
]

SUSPICIOUS = [
    ('demo/和事佬_单文件版.html', '含全量语料的构建产物'),
    ('苏法杯_和事佬_参赛包.zip', '打包文件'),
]


def parse_js(path):
    with open(path, encoding='utf-8') as f:
        t = f.read()
    i = t.find('=')
    if i < 0:
        return None
    return json.loads(t[i + 1:].strip().rstrip(';'))


def main():
    problems = []

    for fn, var in TARGETS:
        p = os.path.join(DATA, fn)
        if not os.path.exists(p):
            problems.append('缺少 %s' % fn)
            continue
        try:
            rows = parse_js(p)
        except Exception as e:
            problems.append('%s 无法解析：%s' % (fn, e))
            continue
        if len(rows) > MAX_ROWS:
            problems.append('%s 有 %d 条记录（占位应为 1 条），疑似真实语料，请勿提交'
                           % (fn, len(rows)))
            continue
        marked = sum(1 for r in rows if PLACEHOLDER_MARK in json.dumps(r, ensure_ascii=False))
        if marked != len(rows):
            problems.append('%s 中有记录未标注「占位示例」，请确认来源' % fn)

    for rel, desc in SUSPICIOUS:
        if os.path.exists(os.path.join(ROOT, rel)):
            problems.append('%s（%s）不应入库' % (rel, desc))

    raw = os.path.join(ROOT, '语料补充', 'raw')
    if os.path.isdir(raw) and os.listdir(raw):
        problems.append('语料补充/raw/ 非空，含原始采集数据，请勿提交')

    for name in os.listdir(os.path.join(ROOT, '语料补充')):
        if name.endswith('.json'):
            problems.append('语料补充/%s 为语料归档，请勿提交' % name)

    if problems:
        print('检查未通过：')
        for x in problems:
            print('  -', x)
        print('\n请把真实语料移出仓库，恢复 demo/data/ 下的占位版本后再提交。')
        return 1

    print('检查通过：三个案例文件均为占位版本，未发现语料归档或构建产物。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
