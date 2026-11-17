import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// 复用后端既有Schema生成物，不维护第二套类型定义或生成规则。
const output = new URL('../src/types/api.ts', import.meta.url);
const backend = new URL('../../server/src/types/api.ts', import.meta.url);
const canonical = await readFile(backend, 'utf8');
if (process.argv.includes('--check')) {
  const actual = await readFile(output, 'utf8');
  if (actual.replace(/\r\n/g, '\n') !== canonical.replace(/\r\n/g, '\n')) {
    throw new Error('前端派生类型未同步，请运行npm run gen:types。');
  }
  console.log('前后端Schema派生类型一致。');
} else {
  await mkdir(new URL('.', output), { recursive: true });
  await writeFile(output, canonical, 'utf8');
  console.log('已同步Schema派生类型：' + fileURLToPath(output));
}
