/**
 * 契约校验：运行时用 Ajv 加载**同一份** contracts/v1/api.schema.json。
 * 类型从 Schema 生成（见 scripts/gen-types.mjs），校验也从 Schema 来，
 * 不再维护第二套同义模型。
 */

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import type { ValidateFunction } from 'ajv';

// ajv 与 ajv-formats 是 CJS 包，在 ESM 下默认导入拿到的是模块命名空间，不能直接 new/调用。
// 用 createRequire 取真正的 CJS 导出，避免 interop 差异在不同 Node 版本上翻车。
const require = createRequire(import.meta.url);
const AjvCtor = require('ajv') as typeof import('ajv').default;
const addFormatsFn = require('ajv-formats') as typeof import('ajv-formats').default;

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** 从当前文件向上找 contracts/v1，兼容 src（tsx）与 dist（tsc 出包）两种位置。 */
export function findContractsDir(start: string = HERE): string {
  let dir = start;
  for (let i = 0; i < 8; i += 1) {
    const candidate = path.join(dir, 'contracts', 'v1');
    if (existsSync(path.join(candidate, 'api.schema.json'))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('找不到 contracts/v1/api.schema.json，请从仓库根目录运行，或检查目录结构');
}

export interface Validators {
  createRequest: ValidateFunction;
  answerRequest: ValidateFunction;
  response: ValidateFunction;
  errorSchema: ValidateFunction;
  /** B4：模型每一步决策的形状校验，防止模型自造字段或越界动作 */
  modelDecision: ValidateFunction;
  /** B4：按 action 分支单独校验，报错能指到具体分支而不是 oneOf 的噪声 */
  modelDecisionClarify: ValidateFunction;
  modelDecisionTools: ValidateFunction;
  modelDecisionFinish: ValidateFunction;
  /** B4：工具参数校验；未知工具名与越界参数在这里被拒 */
  knowledgeQuery: ValidateFunction;
  webQuery: ValidateFunction;
  /** 把 Ajv 的错误对象压成可读字符串，用于 400 的 message */
  describe(err: ValidateFunction | undefined): string;
}

let cached: Validators | null = null;

export function getValidators(contractsDir: string = findContractsDir()): Validators {
  if (cached) return cached;

  const read = (f: string) => JSON.parse(readFileSync(path.join(contractsDir, f), 'utf8'));
  const api = read('api.schema.json');
  const tool = read('tool.schema.json');

  const ajv = new AjvCtor({
    allErrors: true,
    strict: false,
    allowUnionTypes: true,
  });
  addFormatsFn(ajv);

  // api.schema.json 里用相对路径引用 tool.schema.json，按同名 id 注册即可解析
  ajv.addSchema(tool, 'tool.schema.json');
  ajv.addSchema(api, 'api.schema.json');

  const compile = (ref: string) => {
    const fn = ajv.getSchema(ref);
    if (!fn) throw new Error('Schema 编译失败：' + ref);
    return fn;
  };

  cached = {
    createRequest: compile('api.schema.json#/definitions/CreateRequest'),
    answerRequest: compile('api.schema.json#/definitions/AnswerRequest'),
    response: compile('api.schema.json#/definitions/Response'),
    errorSchema: compile('api.schema.json#/definitions/Error'),
    modelDecision: compile('api.schema.json#/definitions/ModelDecision'),
    modelDecisionClarify: compile('api.schema.json#/definitions/ModelDecision/oneOf/0'),
    modelDecisionTools: compile('api.schema.json#/definitions/ModelDecision/oneOf/1'),
    modelDecisionFinish: compile('api.schema.json#/definitions/ModelDecision/oneOf/2'),
    knowledgeQuery: compile('tool.schema.json#/definitions/KnowledgeQuery'),
    webQuery: compile('tool.schema.json#/definitions/WebQuery'),
    describe(fn) {
      const errors = (fn && fn.errors) || [];
      return errors
        .slice(0, 3)
        .map((e) => `${e.instancePath || '/'}${e.message ? ' ' + e.message : ''}`)
        .join('；');
    },
  };
  return cached;
}
