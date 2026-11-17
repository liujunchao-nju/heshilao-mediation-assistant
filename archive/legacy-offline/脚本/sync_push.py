# -*- coding: utf-8 -*-
"""参赛包 → 仓库：一键同步。

把「复制文件、跑检查、提交、推送、复核」这五步合成一条命令，避免手工漏文件。
默认只打印将要做什么（干跑）；加 --apply 才真正执行。

用法：
    python 脚本/sync_push.py                  # 干跑，看会同步哪些文件
    python 脚本/sync_push.py --apply           # 执行同步并提交推送
    python 脚本/sync_push.py --apply -m "说明"  # 自定义提交说明

同步方向永远是「参赛包 → 仓库」：参赛包是本机唯一真相源，仓库是协作面。
反向（仓库有新提交）不在这里处理，应由 git pull 完成，否则会覆盖别人的改动。
"""

import argparse
import os
import shutil
import subprocess
import sys

DEFAULT_PKG = r'C:\Users\ljcljc\Desktop\苏法杯_和事佬_参赛包'
DEFAULT_REPO = r'C:\Users\ljcljc\Desktop\_github_repo_heshilao'

PLACEHOLDER_DATA = {
    'demo/data/cases.js',
    'demo/data/typical.js',
    'demo/data/mediation.js',
}
SKIP_DIRS = {'备份', '资料维护', '资料版本', 'runtime', '语料补充', '.git',
             '__pycache__', 'tmp_docx', '.workbuddy', 'nodes'}
SKIP_EXT = {'.docx', '.pdf', '.png', '.jpg', '.jpeg', '.zip', '.log',
            '.pyc', '.pptx', '.bak'}
SKIP_REL = {'server/config.json', 'demo/和事佬_单文件版.html',
            '_HESHILAO_PACKAGE.mark', 'diagnosis.txt', '桌面诊断.txt'}


def run(cmd, cwd=None):
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)


def norm(path):
    with open(path, 'rb') as f:
        return f.read().replace(b'\r\n', b'\n')


def tracked(repo):
    out = run(['git', '-C', repo, 'ls-files', '-z'])
    return [x for x in out.stdout.split('\0') if x]


def plan(pkg, repo):
    """返回 (需复制的文件列表, 需新增的文件列表)"""
    tr = set(tracked(repo))
    to_copy, to_add = [], []

    for rel in tr:
        if rel in PLACEHOLDER_DATA:
            continue
        a, b = os.path.join(repo, rel), os.path.join(pkg, rel)
        if not os.path.exists(b):
            continue
        if norm(a) != norm(b):
            to_copy.append(rel)

    for root, dirs, files in os.walk(pkg):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for fn in files:
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, pkg).replace(os.sep, '/')
            if os.path.splitext(fn)[1].lower() in SKIP_EXT or rel in SKIP_REL:
                continue
            if any(p in SKIP_DIRS for p in rel.split('/')):
                continue
            if rel not in tr:
                to_add.append(rel)
    return to_copy, to_add


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--package', default=DEFAULT_PKG)
    ap.add_argument('--repo', default=DEFAULT_REPO)
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('-m', '--message', default='')
    args = ap.parse_args()

    pkg, repo = args.package, args.repo
    if not os.path.isdir(pkg) or not os.path.isdir(os.path.join(repo, '.git')):
        print('[错误] 目录不存在或不是 git 工作副本'); return 1

    to_copy, to_add = plan(pkg, repo)
    files = to_copy + to_add

    print('参赛包 → 仓库，待同步 %d 个文件' % len(files))
    for f in to_copy:
        print('    改写', f)
    for f in to_add:
        print('    新增', f)

    if not files:
        print('')
        print('=> 已同步，无需操作。')
        return 0

    if not args.apply:
        print('')
        print('（干跑。加 --apply 执行复制、检查、提交与推送）')
        return 0

    for rel in files:
        src = os.path.join(pkg, rel)
        dst = os.path.join(repo, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copyfile(src, dst)
    print('')
    print('已复制 %d 个文件' % len(files))

    chk = run([sys.executable, os.path.join(repo, '脚本', 'check_before_commit.py')], cwd=repo)
    print(chk.stdout.strip() or chk.stderr.strip())
    if chk.returncode != 0:
        print('=> check_before_commit 未通过，已停止，未提交。')
        return 1

    run(['git', '-C', repo, 'add', '-A'])
    staged = run(['git', '-C', repo, 'diff', '--cached', '--name-only']).stdout.strip()
    if not staged:
        print('=> 暂存区为空，无需提交。')
        return 0

    msg = args.message or ('sync: 从参赛包同步 %d 个文件\n\n%s' % (len(files), '\n'.join(files)))
    r = run(['git', '-C', repo, 'commit', '-m', msg])
    if r.returncode != 0:
        print(r.stdout.strip(), r.stderr.strip())
        return 1
    print(run(['git', '-C', repo, 'log', '--oneline', '-1']).stdout.strip())

    p = run(['git', '-C', repo, 'push', 'origin', 'main'])
    if p.returncode != 0:
        print('推送失败：', p.stderr.strip())
        return 1
    print('已推送')

    v = run([sys.executable, os.path.join(pkg, '脚本', 'sync_check.py')])
    print(v.stdout.strip().splitlines()[-1] if v.stdout.strip() else '')
    return v.returncode


if __name__ == '__main__':
    sys.exit(main())
