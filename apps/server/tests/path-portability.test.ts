import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePrivateText } from '../src/content/releaseTools.js';

test('@file rejects POSIX, Windows absolute and drive-relative paths on every host', () => {
  for (const value of [
    '/etc/passwd', 'C:/Windows/win.ini', 'c:\\Windows\\win.ini',
    '//server/share/private.txt', '\\\\server\\share\\private.txt',
    'C:private.txt', 'z:folder/private.txt',
  ]) {
    const result = resolvePrivateText(process.cwd(), '@file:' + value);
    assert.equal(result.ok, false, value);
    if (!result.ok) assert.match(result.reason, /不允许绝对路径|盘符路径/, value);
  }
});
