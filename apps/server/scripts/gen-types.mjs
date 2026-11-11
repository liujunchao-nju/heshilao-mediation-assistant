// 从 contracts/v1/api.schema.json 生成 TypeScript 类型。
// 为什么要生成：字段唯一定义在 Schema，手写一套类型就是第二份真相，必漂移。
// api.schema.json 里引用了 tool.schema.json，compile 的 cwd 指向 contracts/v1 以便解析相对 $ref。

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { compile } from 'json-schema-to-typescript';

const here = import.meta.dirname;
const repoRoot = path.resolve(here, '..', '..', '..');
const contractsDir = path.join(repoRoot, 'contracts', 'v1');
const schemaPath = path.join(contractsDir, 'api.schema.json');
const outPath = path.join(here, '..', 'src', 'types', 'api.ts');

const schema = JSON.parse(await readFile(schemaPath, 'utf8'));

// api.schema.json 的根节点只有 $schema + definitions，没有可导出的根类型。
// 这里合成一个根：每个 definition 变成根上的一个属性，生成后各定义都会成为具名 interface。
const wrapped = {
  $schema: schema.$schema,
  type: 'object',
  definitions: schema.definitions,
  properties: Object.fromEntries(
    Object.keys(schema.definitions).map((name) => [name, { $ref: `#/definitions/${name}` }]),
  ),
};

const ts = await compile(wrapped, 'ApiV1', {
  cwd: contractsDir,
  bannerComment: [
    '/**',
    ' * 本文件由 apps/server/scripts/gen-types.mjs 从 contracts/v1/api.schema.json 生成。',
    ' * 不要手改：改字段请改 Schema，然后运行 npm run gen:types。',
    ' */',
  ].join('\n'),
  style: { singleQuote: true, semi: true },
  additionalProperties: false,
  enableConstEnums: false,
  declareExternallyReferenced: true,
  strictIndexSignatures: true,
});

await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, ts, 'utf8');
console.log('已生成', path.relative(repoRoot, outPath));
console.log('字节数', ts.length);
