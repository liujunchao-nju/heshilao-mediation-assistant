"""Validate handoff contracts/fixtures; no backend/model calls or file writes."""
import csv
import json
import re
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[2]
VENDOR = Path(__file__).resolve().parent / '_vendor'
if VENDOR.is_dir():
    sys.path.insert(0, str(VENDOR))
try:
    from jsonschema import Draft7Validator, FormatChecker
    from referencing import Registry, Resource
except ImportError:
    sys.exit('缺少检查依赖，请按 tools/contracts/README.md 安装；未执行检查。')

BASE = 'https://heshilao.invalid/contracts/v1/'
CONTRACTS = ROOT / 'contracts/v1'


def load(path):
    return json.loads(path.read_text(encoding='utf-8'))


def unique_ids(items, label):
    values = [item['id'] for item in items]
    if len(values) != len(set(values)):
        raise ValueError(label + '编号重复')
    return set(values)


def semantic(value, kind):
    if kind == 'response' and 'report' in value:
        report = value['report']
        ids = unique_ids(report['citations'], '引用')
        for group in ['issues', 'options', 'notices']:
            for item in report[group]:
                if set(item['citationIds']) - ids:
                    raise ValueError('引用了未提供的ID')
    elif kind == 'release':
        ids = unique_ids(value['knowledge'], '资料')
        rule_ids = unique_ids(value['rules'], '规则')
        if ids & rule_ids:
            raise ValueError('资料和规则ID冲突')
        for item in value['knowledge'] + value['rules']:
            if set(item.get('basisIds', [])) - ids:
                raise ValueError('依据ID未发布')
            if item.get('effectiveUntil', '9999') < item.get('effectiveFrom', ''):
                raise ValueError('失效日期早于施行日期')
    elif kind == 'tool':
        unique_ids(value['items'], '工具结果')
        if (value['coverage'] == 'none') != (not value['items']):
            raise ValueError('coverage与命中条目不一致')


def main():
    failures = []
    count = 0

    def check(name, action):
        nonlocal count
        count += 1
        try:
            action()
        except Exception as exc:
            failures.append(f'{name}: {exc}')

    schemas = {p.name: load(p) for p in sorted(CONTRACTS.glob('*.schema.json'))}
    registry = Registry().with_resources(
        (BASE + name, Resource.from_contents(schema)) for name, schema in schemas.items()
    )
    formats = FormatChecker()
    # date-time needs the optional RFC3339 validator; never silently skip it.
    if formats.conforms('不是日期', 'date-time'):
        raise RuntimeError('date-time格式检查器未启用')

    def refs(node, uri):
        if isinstance(node, dict):
            if '$ref' in node:
                registry.resolver(uri).lookup(node['$ref'])
            for child in node.values():
                refs(child, uri)
        elif isinstance(node, list):
            for child in node:
                refs(child, uri)

    for name, schema in schemas.items():
        check('Schema ' + name, lambda schema=schema: Draft7Validator.check_schema(schema))
        check('引用解析 ' + name, lambda schema=schema, name=name: refs(schema, BASE + name))

    def validate(ref, value, extra=None):
        validator = Draft7Validator({'$ref': BASE + ref}, registry=registry, format_checker=formats)
        validator.validate(value)
        semantic(value, extra)

    fixtures = load(CONTRACTS / 'validation-cases.json')
    if fixtures.get('simulationOnly') is not True:
        raise ValueError('校验夹具缺少模拟声明')
    for case in fixtures['cases']:
        def run_case(case=case):
            try:
                validate(case['schema'], case['value'], case.get('semantic'))
            except Exception:
                if case['valid']:
                    raise
            else:
                if not case['valid']:
                    raise ValueError('应被拒绝的反例被放行')
        check('夹具 ' + case['name'], run_case)

    # Check the actual example file independently; fixtures must not mask drift.
    examples = load(CONTRACTS / 'examples.json')
    for response in examples['responses']:
        check('示例响应 ' + response['status'],
              lambda response=response: validate('api.schema.json#/definitions/Response', response, 'response'))
    for name, definition in [('createRequest', 'CreateRequest'), ('skipAnswers', 'AnswerRequest'),
                             ('skipAllAnswers', 'AnswerRequest')]:
        check('请求示例 ' + name,
              lambda name=name, definition=definition: validate('api.schema.json#/definitions/' + definition, examples[name]))
    for value in examples['modelDecisions']:
        check('模型示例 ' + value['action'],
              lambda value=value: validate('api.schema.json#/definitions/ModelDecision', value))
    for value in examples['errors']:
        check('错误示例 ' + value['code'], lambda value=value: validate('api.schema.json#/definitions/Error', value))
    check('无命中示例', lambda: validate('tool.schema.json#/definitions/Result', examples['toolNoMatch'], 'tool'))

    # These are expected mappings, not a production content adapter.
    mappings = load(CONTRACTS / 'content-mapping.examples.json')
    require(mappings.get('simulationOnly') is True, '映射样例缺少模拟声明')
    for case in mappings['cases']:
        def run_mapping(case=case):
            try:
                validate('knowledge.schema.json', case['knowledge'])
                validate('tool.schema.json#/definitions/Result', case['tool'], 'tool')
                validate('api.schema.json#/definitions/Citation', case['citation'])
                check_content_mapping(case, mappings['releaseId'])
            except Exception:
                if case['valid']:
                    raise
            else:
                require(case['valid'], '有损映射反例被放行')
        check('资料映射 ' + case['name'], run_mapping)

    tool_metadata = schemas['tool.schema.json']['definitions']['Result']['properties']['items']['items']['properties']['metadata']
    citation_metadata = schemas['api.schema.json']['definitions']['Citation']['properties']['metadata']
    check('工具与引用metadata定义一致', lambda: require(tool_metadata == citation_metadata, 'metadata定义漂移'))

    http = load(CONTRACTS / 'http.json')
    error_codes = schemas['api.schema.json']['definitions']['Error']['properties']['code']['enum']
    check('HTTP错误码一致', lambda: require(set(http['httpErrors']) == set(error_codes), '错误码映射不完整'))
    for endpoint in http['endpoints']:
        for field in ['request', 'response']:
            check('HTTP定义 ' + endpoint['path'] + field,
                  lambda endpoint=endpoint, field=field: registry.resolver(BASE).lookup(endpoint[field]))

    fields = load(CONTRACTS / 'template-fields.json')
    for kind, spec in fields['knowledge'].items():
        branch = next(s for s in schemas['knowledge.schema.json']['oneOf'] if s['properties']['kind']['const'] == kind)
        check('资料列映射 ' + kind, lambda spec=spec, branch=branch: check_columns(spec, branch['properties']))
    check('规则列映射', lambda: check_columns(fields['rules'], schemas['rule.schema.json']['properties']))

    scenarios = load(CONTRACTS / 'scenarios.json')
    for scenario in scenarios['scenarios']:
        check('场景请求 ' + scenario['name'], lambda scenario=scenario:
              validate('api.schema.json#/definitions/CreateRequest', scenario['input']))

    # Local links must resolve within the repository. External links aren't fetched.
    pages = [ROOT / 'AGENTS.md', ROOT / 'CODEBUDDY.md', ROOT / 'README.md'] + sorted((ROOT / 'docs').rglob('*.md'))
    pages += sorted((ROOT / 'content-templates').glob('*.md')) + [ROOT / 'tools/contracts/README.md']
    for page in pages:
        for target in re.findall(r'(?<!!)\[[^\]]*\]\(([^)]+)\)', page.read_text(encoding='utf-8')):
            target = target.strip('<>')
            if urlsplit(target).scheme or target.startswith('#'):
                continue
            destination = (page.parent / unquote(target.split('#')[0])).resolve()
            check('文档链接 ' + str(page.relative_to(ROOT)) + ' -> ' + target,
                  lambda destination=destination: require(destination.exists(), '链接目标不存在'))

    if failures:
        print('\n'.join(failures))
        print(f'失败 {len(failures)}/{count} 项；不是后端运行结果。')
        return 1
    print(f'通过 {count} 项契约/样例/映射/链接检查，其中正反例 {len(fixtures["cases"])} 个。')
    print('检查未调用后端、模型或外部服务，不证明法律适用、完整检索或生产可用。')
    return 0


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_content_mapping(case, release_id):
    knowledge = case['knowledge']
    require(len(case['tool']['items']) == 1, '映射演练每次只验证一条材料')
    item = case['tool']['items'][0]
    citation = case['citation']
    source_key = {'law': 'text', 'case': 'sourceText', 'guidance': 'content', 'template': 'content'}[knowledge['kind']]
    metadata_keys = ['effectStatus', 'effectiveFrom', 'effectiveUntil', 'jurisdiction',
                     'publishedOn', 'origin', 'originalCaseNo', 'originalRecordId',
                     'caseKind', 'applicabilityNote', 'appliesTo', 'basisIds', 'fillNotes']
    expected_metadata = {key: knowledge[key] for key in metadata_keys if key in knowledge}
    expected_title = (knowledge['lawName'] + ' ' + knowledge['articleNo']) if knowledge['kind'] == 'law' else knowledge['title']
    for output in [item, citation]:
        require(output['id'] == knowledge['id'] and output['kind'] == knowledge['kind'], '映射改变资料身份')
        require(output['title'] == expected_title, '标题映射丢失或改变')
        require(output.get('sourceText') == knowledge[source_key], '原文被截断、摘要替换或丢失')
        require(output.get('metadata') == expected_metadata, '适用信息或原始编号映射丢失/改变')
        require(output['locator'] == knowledge.get('sourceLocator', release_id + '/' + knowledge['id']), '来源定位映射丢失/改变')
    require(item == citation, '后台补齐引用没有保留实际工具材料')


def check_columns(spec, properties):
    keys = [c['key'] for c in spec['columns']]
    labels = [c['label'] for c in spec['columns']]
    require(len(keys) == len(set(keys)) and len(labels) == len(set(labels)), '重复列')
    require(set(keys) <= set(properties), '模板列不在Schema中')
    require(set(properties) - {'kind'} == set(keys), 'Schema与维护列未同步')
    with (ROOT / 'content-templates' / (spec['sheet'] + '.csv')).open(encoding='utf-8-sig', newline='') as stream:
        rows = list(csv.reader(stream))
    require(rows == [labels], 'CSV必须是匹配映射的空白表头，不能夹带数据')


if __name__ == '__main__':
    sys.exit(main())
