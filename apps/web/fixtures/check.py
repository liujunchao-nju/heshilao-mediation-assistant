"""Read-only checks for frontend preview fixtures; no network or file writes."""
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))
# Reuse the canonical validator dependencies and citation semantics.
from tools.contracts.check import (  # noqa: E402
    BASE, Draft7Validator, FormatChecker, Registry, Resource, semantic,
)


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def main():
    data = read(Path(__file__).with_name('responses.json'))
    source = ROOT / 'contracts/v1/examples.json'
    if data.get('simulationOnly') is not True:
        raise ValueError('素材必须明确标记为模拟')
    if data.get('source') != 'contracts/v1/examples.json':
        raise ValueError('素材来源路径不正确')
    # Git may check out CRLF on Windows; fingerprint the same canonical LF text.
    if data.get('sourceSha256') != hashlib.sha256(source.read_text(encoding='utf-8').encode('utf-8')).hexdigest():
        raise ValueError('原契约样例已变化，请先核对并同步素材')

    schemas = {p.name: read(p) for p in (ROOT / 'contracts/v1').glob('*.schema.json')}
    registry = Registry().with_resources(
        (BASE + name, Resource.from_contents(schema)) for name, schema in schemas.items()
    )
    formats = FormatChecker()
    if formats.conforms('不是日期', 'date-time'):
        raise ValueError('date-time格式检查未启用')
    errors = read(ROOT / 'contracts/v1/http.json')['httpErrors']
    seen, statuses, reasons, question_counts, error_codes = set(), set(), set(), set(), set()
    for item in data['scenarios']:
        name, payload = item['id'], item['payload']
        if name in seen:
            raise ValueError('素材ID重复：' + name)
        seen.add(name)
        success = item['httpStatus'] == 200
        definition = 'Response' if success else 'Error'
        validator = Draft7Validator(
            {'$ref': BASE + 'api.schema.json#/definitions/' + definition},
            registry=registry, format_checker=formats,
        )
        validator.validate(payload)
        if success:
            semantic(payload, 'response')
            if payload['mode'] != 'development':
                raise ValueError('模拟响应不能标成正式模式：' + name)
            statuses.add(payload['status'])
            if payload['status'] == 'needs_clarification':
                question_counts.add(len(payload['questions']))
            if payload['status'] == 'limited':
                reasons.add(payload['limitedReason'])
        else:
            code = payload['code']
            error_codes.add(code)
            if errors[code] != item['httpStatus']:
                raise ValueError('错误HTTP状态与契约不一致：' + name)

    expected_statuses = {'needs_clarification', 'completed', 'risk_priority', 'limited'}
    expected_reasons = {'insufficient_information', 'insufficient_sources', 'out_of_scope', 'stopped_by_rule'}
    if statuses != expected_statuses or reasons != expected_reasons or question_counts != {1, 2}:
        raise ValueError('缺少首版需要预览的状态、受限原因或题数素材')
    if error_codes != set(errors):
        raise ValueError('规范错误素材覆盖不完整')
    print(f'通过：{len(seen)}组前端模拟响应；Schema、引用关系、HTTP映射及状态覆盖一致。')
    print('范围：仅技术夹具，不证明后端、真实模型或法律正确性。')


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(f'失败：{exc}', file=sys.stderr)
        sys.exit(1)
