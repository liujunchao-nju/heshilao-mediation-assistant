# -*- coding: utf-8 -*-
"""参赛包 ↔ GitHub 工作副本 同步检查。

用途：参赛包是本机唯一真相源，仓库是协作面。任何一边改了另一边没跟上，
队友拉到的就是旧代码或旧文档。这个脚本把「漏同步」变成一条命令。

用法：
    python 脚本/sync_check.py                     # 用默认路径
    python 脚本/sync_check.py --package <参赛包目录>
    python 脚本/sync_check.py --repo <仓库工作副本>

退出码 0 表示已同步；1 表示存在需要处理的差异。

设计说明：
- 行尾差异（CRLF/LF）不算差异，git 的 autocrlf 会来回转换。
- demo/data/{cases,typical,mediation}.js 在仓库里是占位示例，与参赛包必然不同，
  这一点按设计放行；但若仓库里塞进了真实语料（条目数远超占位），直接判为错误。
- 单文件版 HTML、docx/pdf、runtime、资料维护、备份等按 .gitignore 不入库，
  不参与比对。
"""

import argparse
import os
import subprocess
import sys

DEFAULT_PKG = r'C:\Users\ljcljc\Desktop\苏法杯_和事佬_参赛包'
DEFAULT_REPO = r'C:\Users\ljcljc\Desktop\_github_repo_heshilao'

# 仓库中按设计为占位示例的数据文件，允许与参赛包不同
PLACEHOLDER_DATA = {
    'demo/data/cases.js',
    'demo/data/typical.js',
    'demo/data/mediation.js',
}

# 参赛包中按 .gitignore 不入库的路径前缀与后缀
SKIP_DIRS = {'备份', '资料维护', '资料版本', 'runtime', '语料补充', '.git',
             '__pycache__', 'tmp_docx', '.workbuddy', 'nodes'}
SKIP_EXT = {'.docx', '.pdf', '.png', '.jpg', '.jpeg', '.zip', '.log',
            '.pyc', '.pptx', '.bak'}
SKIP_REL = {'server/config.json', 'demo/和事佬_单文件版.html',
            # 参赛包运行标记与诊断输出：属于本机环境产物，不进仓库
            '_HESHILAO_PACKAGE.mark', 'diagnosis.txt', '桌面诊断.txt'}

# 只在仓库存在、参赛包不需要的元文件（协作用）
REPO_ONLY = {'.gitignore', 'LICENSE', 'README.md', 'demo/data/语料说明.md'}


def read_bytes(path):
    with open(path, 'rb') as f:
        return f.read()


def normalized(path):
    return read_bytes(path).replace(b'\r\n', b'\n')


def tracked_files(repo):
    out = subprocess.run(['git', '-C', repo, 'ls-files', '-z'],
                         capture_output=True, check=True)
    return [x for x in out.stdout.decode('utf-8').split('\0') if x]


def count_entries(path):
    """粗数一个 data/*.js 里有多少条记录，用来判断是占位还是真实语料。"""
    try:
        text = read_bytes(path).decode('utf-8', 'ignore')
    except OSError:
        return -1
    return text.count('"id"') + text.count("id:") + text.count('"t":') + text.count("t:")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--package', default=DEFAULT_PKG)
    ap.add_argument('--repo', default=DEFAULT_REPO)
    args = ap.parse_args()

    pkg, repo = args.package, args.repo
    if not os.path.isdir(pkg):
        print('[错误] 参赛包目录不存在：%s' % pkg)
        return 1
    if not os.path.isdir(os.path.join(repo, '.git')):
        print('[错误] 不是 git 工作副本：%s' % repo)
        return 1

    tracked = tracked_files(repo)
    missing, differ, placeholder_ok, placeholder_bad = [], [], [], []

    for rel in tracked:
        a = os.path.join(repo, rel)
        b = os.path.join(pkg, rel)
        if not os.path.exists(b):
            missing.append(rel)
            continue
        if normalized(a) == normalized(b):
            continue
        if rel in PLACEHOLDER_DATA:
            na, nb = count_entries(a), count_entries(b)
            # 仓库侧应是占位（条目数明显少于参赛包）；塞进真实语料就是事故
            if na < 10 and nb > na:
                placeholder_ok.append(rel)
            else:
                placeholder_bad.append((rel, na, nb))
            continue
        differ.append(rel)

    untracked = []
    for root, dirs, files in os.walk(pkg):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for fn in files:
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, pkg).replace(os.sep, '/')
            if os.path.splitext(fn)[1].lower() in SKIP_EXT or rel in SKIP_REL:
                continue
            if any(part in SKIP_DIRS for part in rel.split('/')):
                continue
            if rel not in tracked:
                untracked.append(rel)

    print('仓库纳管 %d 个文件，参赛包 %s' % (len(tracked), pkg))
    print('')

    bad = 0

    print('[1] 仓库有、参赛包缺失：%d' % len(missing))
    for x in missing:
        print('    ', x)
    # 仓库独有的元文件不算问题
    really_missing = [x for x in missing if x not in REPO_ONLY]
    bad += len(really_missing)

    print('')
    print('[2] 两边内容不同：%d' % len(differ))
    for x in differ:
        print('    ', x)
    bad += len(differ)

    print('')
    print('[3] 占位数据文件（按设计不同）：%d' % len(placeholder_ok))
    for x in placeholder_ok:
        print('    ', x)

    if placeholder_bad:
        print('')
        print('[!] 仓库数据文件疑似塞入真实语料：')
        for rel, na, nb in placeholder_bad:
            print('     %s  仓库条目≈%d，参赛包条目≈%d' % (rel, na, nb))
        bad += len(placeholder_bad)

    print('')
    print('[4] 参赛包有、仓库未纳管：%d' % len(untracked))
    for x in sorted(untracked):
        print('    ', x)
    bad += len(untracked)

    print('')
    if bad:
        print('=> 存在 %d 处需要处理的差异。同步方向：以参赛包为准复制到仓库，然后提交推送。' % bad)
        return 1
    print('=> 已同步：仓库与参赛包内容一致，占位数据符合约定。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
