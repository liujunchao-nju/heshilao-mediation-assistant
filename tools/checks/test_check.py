"""Meaningful negative cases: partial applications must not be skipped by CI."""
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('quality_check', Path(__file__).with_name('check.py'))
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)


class LayoutChecks(unittest.TestCase):
    def setUp(self):
        self.temporary = check.temporary_directory('heshilao-check-test-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)

    def write(self, path, value):
        destination = self.root / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(json.dumps(value), encoding='utf-8')

    def test_preparation_tree_is_explicitly_recognized(self):
        (self.root / 'apps/web/fixtures').mkdir(parents=True)
        self.assertEqual(check.inspect_layout(self.root), [])

    def test_nonexistent_repository_root_is_rejected_by_entrypoint(self):
        with self.assertRaisesRegex(ValueError, '目录不存在'):
            check.main(['--repo-root', str(self.root / 'missing'), '--scope', 'application'])

    def test_wrong_empty_repository_root_is_rejected_by_entrypoint(self):
        with self.assertRaisesRegex(ValueError, '不是完整的本项目代码目录'):
            check.main(['--repo-root', str(self.root), '--scope', 'application'])

    def test_source_without_package_is_rejected(self):
        (self.root / 'apps/web/src').mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, '缺少package.json'):
            check.inspect_layout(self.root)

    def test_root_without_lock_is_rejected(self):
        self.write('package.json', {'workspaces': ['apps/*']})
        with self.assertRaisesRegex(ValueError, '必须同时存在'):
            check.inspect_layout(self.root)

    def test_application_without_required_check_is_rejected(self):
        self.write('apps/web/package.json', {'scripts': {'build': 'vite build'}})
        with self.assertRaisesRegex(ValueError, 'typecheck, test'):
            check.inspect_layout(self.root)

    def test_application_outside_workspace_is_rejected(self):
        self.write('package.json', {'workspaces': ['other/*']})
        self.write('package-lock.json', {})
        self.write('apps/web/package.json', {'scripts': {name: 'x' for name in ('typecheck', 'build', 'test')}})
        with self.assertRaisesRegex(ValueError, '未列入根workspaces'):
            check.inspect_layout(self.root)

    def test_complete_frontend_workspace_is_checked(self):
        self.write('package.json', {'workspaces': ['apps/*']})
        self.write('package-lock.json', {})
        self.write('apps/web/package.json', {'scripts': {name: 'x' for name in ('typecheck', 'build', 'test')}})
        self.assertEqual(check.inspect_layout(self.root), ['web'])

    def test_backend_without_generation_chain_is_rejected(self):
        self.write('package.json', {'workspaces': ['apps/*']})
        self.write('package-lock.json', {})
        self.write('apps/server/package.json', {'scripts': {name: 'x' for name in ('typecheck', 'build', 'test')}})
        with self.assertRaisesRegex(ValueError, '缺少生成链文件'):
            check.inspect_layout(self.root)

    def test_model_credentials_and_production_config_are_not_inherited(self):
        with patch.dict(check.os.environ, {'HESHILAO_LLM_KEY': 'fake-test-secret',
                                          'HESHILAO_MODE': 'production', 'HESHILAO_MAX_ROUNDS': '10'}):
            env = check.clean_environment()
        self.assertEqual(env['HESHILAO_LLM_KEY'], '')
        self.assertEqual(env['HESHILAO_MODE'], 'development')
        self.assertNotIn('HESHILAO_MAX_ROUNDS', env)


if __name__ == '__main__':
    unittest.main()
