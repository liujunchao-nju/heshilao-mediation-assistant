"""Run versioned synthetic PR2 regressions against an explicit backend checkout.

No npm install, real model, private corpus, source rewrite, or baseline update.
Tests keep their original relative imports in a disposable review directory.
"""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

TESTS = ('review-repros.test.ts', 'rereview-boundaries.test.ts', 'round3-boundaries.test.ts')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backend-root', type=Path, required=True, help='repository root containing apps/server')
    args = parser.parse_args()
    root = args.backend_root.resolve()
    server = root / 'apps/server'
    cli = root / 'node_modules/tsx/dist/cli.mjs'
    required = [server / 'src/app.ts', root / 'contracts/v1/api.schema.json', cli]
    if not all(p.is_file() for p in required):
        print('未运行：目标必须有新版后端、契约及按lockfile安装的tsx依赖。', file=sys.stderr)
        return 2
    node = shutil.which('node')
    if not node:
        print('未运行：Node不在PATH，请按工程说明安装。', file=sys.stderr)
        return 2
    review = server / 'review'
    if not review.resolve().is_relative_to(root):
        print('未运行：目标review目录经符号链接或junction解析后越出指定仓库。', file=sys.stderr)
        return 2
    created_parent = not review.exists()
    review.mkdir(exist_ok=True)
    scratch = Path(tempfile.mkdtemp(prefix='takeover-regressions-', dir=review)).resolve()
    try:
        for name in TESTS:
            shutil.copyfile(Path(__file__).resolve().parent / name, scratch / name)
        # Make all defaults independent of somebody else's machine configuration.
        env = {k: v for k, v in os.environ.items() if not k.startswith('HESHILAO_')}
        for key in ('OPENAI_API_KEY', 'DEEPSEEK_API_KEY'):
            env.pop(key, None)
        env['HESHILAO_MODE'] = 'development'
        command = [node, str(cli), '--test', '--test-reporter=spec', '--test-concurrency=1']
        command += [str(scratch / name) for name in TESTS]
        print('运行22个版本化审查反例：仅虚构资料、规则、假模型；失败会返回非零。', flush=True)
        return subprocess.run(command, cwd=root, env=env, check=False).returncode
    finally:
        # Recursive removal is limited to the exact mkdtemp result under review.
        if scratch.parent != review.resolve() or not scratch.name.startswith('takeover-regressions-'):
            raise RuntimeError('拒绝清理越界临时目录')
        shutil.rmtree(scratch)
        if created_parent and not any(review.iterdir()):
            review.rmdir()


if __name__ == '__main__':
    raise SystemExit(main())
