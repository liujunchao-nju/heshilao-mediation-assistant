"""Project quality checks. No real model calls or updates to tracked generated files."""
from __future__ import annotations

import argparse
import fnmatch
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import uuid

TOOLS_ROOT = Path(__file__).resolve().parents[2]


def temporary_directory(prefix: str):
    # Keep subprocess outputs inside the intended ignored workspace, including on
    # Windows hosts whose per-process TEMP ACLs differ between Python and Node.
    scratch = (TOOLS_ROOT / 'outputs/checks').resolve()
    scratch.mkdir(parents=True, exist_ok=True)
    temporary = tempfile.TemporaryDirectory(prefix=prefix, dir=scratch)
    if not Path(temporary.name).resolve().is_relative_to(scratch):
        raise ValueError('临时清理目标不在工程检查工作目录内')
    return temporary


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding='utf-8-sig'))


def validate_repository_root(root: Path) -> None:
    """A wrong or missing directory must never become a successful preparation check."""
    if not root.is_dir():
        raise ValueError('待检查代码目录不存在或不是目录：' + str(root))
    for relative in ('AGENTS.md', 'contracts/v1/api.schema.json', 'contracts/v1/http.json',
                     'tools/contracts/check.py'):
        if not (root / relative).is_file():
            raise ValueError('不是完整的本项目代码目录，缺少必要来源：' + relative)


def inspect_layout(root: Path) -> list[str]:
    """Only a documented preparation tree may omit the npm workspace."""
    active = []
    for app in ('server', 'web'):
        directory = root / 'apps' / app
        package = directory / 'package.json'
        has_source = any((directory / marker).exists() for marker in ('src', 'index.html', 'tsconfig.json'))
        if has_source and not package.is_file():
            raise ValueError(f'apps/{app}已有应用源码但缺少package.json，不能按准备阶段跳过')
        if package.is_file():
            active.append(app)
            spec = read_json(package)
            scripts = spec.get('scripts', {})
            missing = [name for name in ('typecheck', 'build', 'test') if not scripts.get(name)]
            if missing:
                raise ValueError(f'apps/{app}缺少必要检查脚本：{", ".join(missing)}')
    package = root / 'package.json'
    lock = root / 'package-lock.json'
    if package.exists() != lock.exists():
        raise ValueError('根package.json与package-lock.json必须同时存在；不接受半初始化工程')
    if active and not package.is_file():
        raise ValueError('已有应用但缺少根npm workspace和lockfile')
    if package.is_file():
        patterns = read_json(package).get('workspaces', [])
        if not isinstance(patterns, list) or not patterns:
            raise ValueError('根package.json必须声明npm workspaces')
        for app in active:
            if not any(fnmatch.fnmatchcase('apps/' + app, pattern) for pattern in patterns):
                raise ValueError(f'apps/{app}未列入根workspaces')
        if not active:
            raise ValueError('根workspace已建立但没有完整应用，不能作为准备阶段通过')
    if 'server' in active:
        for relative in ('apps/server/scripts/gen-types.mjs', 'apps/server/src/types/api.ts',
                         'tools/contracts/gen_field_doc.py', 'docs/协作约定/字段对照_v1.md'):
            if not (root / relative).is_file():
                raise ValueError('后端工程缺少生成链文件：' + relative)
    return active


def clean_environment() -> dict[str, str]:
    env = {key: value for key, value in os.environ.items() if not key.startswith('HESHILAO_')}
    env.update(HESHILAO_MODE='development', HESHILAO_LLM_KEY='', HESHILAO_LLM_MODEL='',
               PYTHONDONTWRITEBYTECODE='1', PYTHONIOENCODING='utf-8')
    return env


def run(command: list[str], root: Path, env: dict[str, str], npm_cli: str | None = None) -> bool:
    print('+ ' + subprocess.list2cmdline(command), flush=True)
    if not npm_cli:
        return subprocess.run(command, cwd=root, env=env, check=False).returncode == 0
    # A downloaded npm package's npm.cmd assumes a global-install layout. Use an
    # isolated wrapper so child scripts invoking npm resolve the same explicit CLI.
    cli = str(Path(npm_cli).resolve())
    node = shutil.which('node')
    if not node:
        raise ValueError('node不在PATH')
    with temporary_directory('npm-cli-') as temporary:
        directory = Path(temporary)
        if os.name == 'nt':
            if any(character in node + cli for character in '%!"\r\n'):
                raise ValueError('临时npm包装器路径含不支持的命令字符；请使用标准工具链')
            (directory / 'npm.cmd').write_text(f'@echo off\n"{node}" "{cli}" %*\n', encoding='utf-8')
        else:
            wrapper = directory / 'npm'
            wrapper.write_text('#!/bin/sh\nexec ' + shlex.quote(node) + ' ' + shlex.quote(cli) + ' "$@"\n', encoding='utf-8')
            wrapper.chmod(0o700)
        child_env = dict(env, PATH=str(directory) + os.pathsep + env.get('PATH', ''))
        return subprocess.run(command, cwd=root, env=child_env, check=False).returncode == 0


def normalize(path: Path) -> str:
    return path.read_text(encoding='utf-8-sig').replace('\r\n', '\n')


def check_generated(root: Path, env: dict[str, str]) -> bool:
    """Keep canonical generator settings; redirect only the destination."""
    source = root / 'apps/server/scripts/gen-types.mjs'
    tracked = root / 'apps/server/src/types/api.ts'
    field_doc = root / 'docs/协作约定/字段对照_v1.md'
    original_hashes = {path: hashlib.sha256(path.read_bytes()).digest() for path in (tracked, field_doc)}
    redirected = source.with_name('.check-generated-' + uuid.uuid4().hex + '.mjs')
    try:
        with temporary_directory('heshilao-generated-') as temporary:
            ts_out = Path(temporary) / 'api.ts'
            source_text = source.read_text(encoding='utf-8-sig')
            source_text, count = re.subn(r'^const outPath = [^\n]+;$',
                lambda _: 'const outPath = ' + json.dumps(str(ts_out)) + ';', source_text, flags=re.MULTILINE)
            if count != 1:
                raise ValueError('类型生成器输出声明已改变；检查器未执行，请适配重定向，不覆盖源码')
            redirected.write_text(source_text, encoding='utf-8', newline='\n')
            types_ok = run(['node', str(redirected)], root, env)
            types_ok = types_ok and normalize(ts_out) == normalize(tracked)
            print('生成类型一致性：' + ('通过' if types_ok else '失败'), flush=True)
            doc_out = Path(temporary) / 'fields.md'
            # runpy loads the same generator. Change OUT in main's actual globals only.
            helper = ("import runpy,sys; n=runpy.run_path(sys.argv[1]); "
                      "f=n['main']; f.__globals__['OUT']=sys.argv[2]; raise SystemExit(f())")
            doc_ok = run([sys.executable, '-B', '-X', 'utf8', '-c', helper,
                          str(root / 'tools/contracts/gen_field_doc.py'), str(doc_out)], root, env)
            doc_ok = doc_ok and normalize(doc_out) == normalize(field_doc)
            print('生成字段文档一致性：' + ('通过' if doc_ok else '失败'), flush=True)
            return types_ok and doc_ok
    finally:
        redirected.unlink(missing_ok=True)
        for path, before in original_hashes.items():
            if hashlib.sha256(path.read_bytes()).digest() != before:
                raise RuntimeError('受控生成物被意外改写：' + str(path))


def npm_command(cli: str | None) -> list[str]:
    if cli:
        path = Path(cli).resolve()
        if not path.is_file():
            raise ValueError('--npm-cli不是现存文件')
        return ['node', str(path)]
    npm = shutil.which('npm')
    if not npm:
        raise ValueError('npm不在PATH；安装标准Node/npm工具链。临时核查可显式提供--npm-cli，不会修改系统PATH')
    return [npm]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo-root', type=Path, default=TOOLS_ROOT,
                        help='待检查代码根目录，默认本检查工具所属仓库')
    parser.add_argument('--scope', choices=('all', 'contracts', 'application', 'generated'), default='all')
    parser.add_argument('--install', action='store_true', help='应用存在时先执行npm ci；会重建node_modules')
    parser.add_argument('--npm-cli', help='仅临时验证使用：由node执行指定npm-cli.js')
    args = parser.parse_args(argv)
    root = args.repo_root.resolve()
    validate_repository_root(root)
    active = inspect_layout(root)
    env = clean_environment()
    failures = []
    print('检查代码目录：' + str(root), flush=True)
    print('工程阶段：' + (', '.join(active) if active else '协作契约与前端准备；尚无新版应用'), flush=True)
    if args.scope in ('all', 'contracts'):
        if not run([sys.executable, '-B', '-X', 'utf8', str(root / 'tools/contracts/check.py')], root, env):
            failures.append('契约/样例/映射/链接')
        fixture = root / 'apps/web/fixtures/check.py'
        if fixture.is_file():
            if not run([sys.executable, '-B', '-X', 'utf8', str(fixture)], root, env):
                failures.append('前端模拟素材')
        elif (root / 'apps/web/fixtures').exists():
            raise ValueError('前端素材目录存在但缺少check.py，不能跳过')
        else:
            print('前端模拟素材：目标代码尚无素材，未运行。', flush=True)
    if args.scope in ('all', 'application', 'generated'):
        if not active:
            print('应用检查未运行：无新版应用；不能据此声称后端、前端或上线验收通过。', flush=True)
        else:
            if subprocess.check_output(['node', '-p', 'process.versions.node.split(".")[0]'], text=True).strip() != '24':
                raise ValueError('统一工程验收使用Node 24；请先切换工具链')
            npm = npm_command(args.npm_cli)
            npm_version = subprocess.check_output(npm + ['--version'], text=True).strip()
            if npm_version != '12.2.2':
                raise ValueError('统一工程验收使用npm 12.2.2；实际为' + npm_version)
            if args.install:
                if not run(npm + ['ci', '--no-audit', '--no-fund'], root, env, args.npm_cli):
                    print('干净安装失败；未执行依赖该安装的应用检查。', flush=True)
                    return 1
                print('已按lockfile完成npm ci。', flush=True)
            else:
                print('未执行npm ci：本次复用现有依赖，不属于干净安装验收。', flush=True)
            if 'server' in active and not check_generated(root, env):
                failures.append('生成物一致性')
            if args.scope != 'generated':
                for app in active:
                    for script in ('typecheck', 'build', 'test'):
                        if not run(npm + ['--workspace', 'apps/' + app, 'run', script], root, env, args.npm_cli):
                            failures.append('apps/' + app + ':' + script)
                if 'server' in active:
                    review_runner = TOOLS_ROOT / 'tools/review/pr2/run.py'
                    if not review_runner.is_file():
                        raise ValueError('缺少已接管的PR2审查回归入口tools/review/pr2/run.py')
                    if not run([sys.executable, '-B', '-X', 'utf8', str(review_runner),
                                '--backend-root', str(root)], root, env, args.npm_cli):
                        failures.append('PR2审查回归')
    if failures:
        print('检查失败：' + '；'.join(failures), flush=True)
        return 1
    print('所述范围检查通过；真实模型、法律审核、浏览器联调和公网验收不在本命令范围。', flush=True)
    return 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print('检查未通过：' + str(exc), file=sys.stderr)
        raise SystemExit(1)
