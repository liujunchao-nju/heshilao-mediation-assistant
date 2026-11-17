# -*- coding: utf-8 -*-
"""从 contracts/v1/api.schema.json 生成《字段对照表》。

为什么用脚本生成：字段的唯一定义在 Schema 里，手写文档必然漂移。
改字段后重跑本脚本即可，不要手改生成的 md。

用法（仓库根目录）：
    python -B -X utf8 tools/contracts/gen_field_doc.py
"""

import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SCHEMA = os.path.join(ROOT, 'contracts', 'v1', 'api.schema.json')
OUT = os.path.join(ROOT, 'docs', '协作约定', '字段对照_v1.md')


def load():
    with open(SCHEMA, encoding='utf-8') as f:
        return json.load(f)


def type_of(node):
    if not isinstance(node, dict):
        return ''
    if '$ref' in node:
        return node['$ref'].split('/')[-1]
    t = node.get('type')
    if t == 'array':
        inner = node.get('items', {})
        return 'array<%s>' % (type_of(inner) or 'object')
    if isinstance(t, list):
        return ' \\| '.join(t)
    if node.get('enum'):
        return 'enum(' + ' / '.join(str(x) for x in node['enum']) + ')'
    if node.get('const') is not None:
        return '固定 "%s"' % node['const']
    if node.get('oneOf'):
        return 'oneOf'
    if node.get('allOf'):
        return 'allOf'
    return t or ''


def rows_for(props, required, prefix=''):
    out = []
    for name, node in props.items():
        desc = (node.get('description') or '').replace('\n', ' ').replace('|', '\\|')
        out.append((
            '`%s%s`' % (prefix, name),
            type_of(node),
            '是' if name in required else '',
            desc or '**缺说明**',
        ))
    return out


def table(rows, head=('字段', '类型', '必需', '含义')):
    lines = ['| ' + ' | '.join(head) + ' |', '|' + '|'.join(['---'] * len(head)) + '|']
    for r in rows:
        lines.append('| ' + ' | '.join(r) + ' |')
    return '\n'.join(lines)


def branch_rows(branch):
    props = branch.get('properties', {})
    req = branch.get('required', [])
    return rows_for(props, req)


def main():
    d = load()
    defs = d['definitions']

    L = []
    L.append('# 字段对照表 v1')
    L.append('')
    L.append('> 本文件由 `tools/contracts/gen_field_doc.py` 从 `contracts/v1/api.schema.json` 生成，**不要手改**。')
    L.append('> 字段的唯一定义在 Schema；改字段请改 Schema 后重跑：`python -B -X utf8 tools/contracts/gen_field_doc.py`。')
    L.append('> 本文件只解释字段含义与出现时机，不替代 [前后端接口_v1.md](前后端接口_v1.md) 里的处理语义。')
    L.append('')

    # 1. 四种状态
    L.append('## 一、四种 status 各返回什么')
    L.append('')
    L.append('前端按 `status` 决定展示哪种界面。四种形态互斥，同一响应只出现其中一种。')
    L.append('')
    L.append('| status | 何时出现 | 关键字段 | 前端要做什么 |')
    L.append('|---|---|---|---|')
    spec = {
        'needs_clarification': ('信息不够，需要补问', 'questions、clarificationId', '显示问题与提问理由，允许跳过；提交时带回 clarificationId'),
        'completed': ('材料齐备，正常出报告', 'report', '渲染报告全文；复制与打印用同一份 report'),
        'risk_priority': ('命中必须处理的风险', 'report（notices 至少一条 urgent）', '风险置顶，不展示普通调解方案与协议'),
        'limited': ('依据或事实不足，只能给有限结论', 'report、limitedReason', '显示受限原因，只呈现有依据的部分'),
    }
    for b in defs['Response']['oneOf']:
        st = b['properties']['status'].get('const')
        desc, keys, todo = spec.get(st, ('', '', ''))
        L.append('| `%s` | %s | %s | %s |' % (st, desc, keys, todo))
    L.append('')

    # 2. 公共字段与按状态出现的字段
    L.append('## 二、响应字段的出现时机')
    L.append('')
    L.append('先看这一节再看后面的明细。前七个字段四种状态都有；后面几个只在特定状态出现。')
    L.append('')

    branches = {}
    for b in defs['Response']['oneOf']:
        st = b['properties']['status'].get('const')
        branches[st] = b

    field_order = []
    field_states = {}
    field_node = {}
    field_req = {}
    for st, b in branches.items():
        for name, node in b['properties'].items():
            if name not in field_states:
                field_order.append(name)
                field_states[name] = []
                field_node[name] = node
            field_states[name].append(st)
            if name in b.get('required', []):
                field_req[name] = True

    always = [f for f in field_order if len(field_states[f]) == len(branches)]
    sometimes = [f for f in field_order if f not in always]

    def status_label(f):
        if len(field_states[f]) == len(branches):
            return '四种状态都有'
        return '仅 `' + '` / `'.join(field_states[f]) + '`'

    def clean_type(name):
        node = dict(field_node[name])
        # status 是各分支的常量，合并成枚举展示
        if name == 'status':
            return 'enum(' + ' / '.join(branches.keys()) + ')'
        return type_of(node)

    rows = []
    for f in always:
        desc = (field_node[f].get('description') or '').replace('\n', ' ').replace('|', '\\|')
        rows.append(('`%s`' % f, clean_type(f), '是', status_label(f), desc or '**缺说明**'))
    L.append('### 2.1 四种状态都有的字段')
    L.append('')
    L.append(table(rows, head=('字段', '类型', '必需', '出现于', '含义')))
    L.append('')

    rows = []
    for f in sometimes:
        desc = (field_node[f].get('description') or '').replace('\n', ' ').replace('|', '\\|')
        rows.append(('`%s`' % f, clean_type(f), '是' if field_req.get(f) else '', status_label(f),
                     desc or '**缺说明**'))
    L.append('### 2.2 只在特定状态出现的字段')
    L.append('')
    L.append(table(rows, head=('字段', '类型', '必需', '出现于', '含义')))
    L.append('')

    # 3. 报告
    L.append('## 三、报告 report')
    L.append('')
    rep = defs['Report']
    L.append(table(rows_for(rep['properties'], rep.get('required', []))))
    L.append('')

    for key, title in (('issues', '争议焦点 issues[]'),
                       ('options', '调解方案 options[]'),
                       ('notices', '提示与风险 notices[]')):
        item = rep['properties'][key]['items']
        L.append('### %s' % title)
        L.append('')
        L.append(table(rows_for(item['properties'], item.get('required', []))))
        L.append('')

    # 4. 依据
    L.append('## 四、依据 citation')
    L.append('')
    cit = defs['Citation']
    L.append(table(rows_for(cit['properties'], cit.get('required', []))))
    L.append('')
    L.append('### 依据附加信息 citation.metadata')
    L.append('')
    meta = cit['properties']['metadata']
    L.append(table(rows_for(meta.get('properties', {}), meta.get('required', []) or [])))
    L.append('')

    # 5. 补问
    L.append('## 五、补问 question')
    L.append('')
    q = defs['Question']
    L.append(table(rows_for(q['properties'], q.get('required', []))))
    L.append('')

    # 6. 错误
    L.append('## 六、错误 error')
    L.append('')
    e = defs['Error']
    L.append(table(rows_for(e['properties'], e.get('required', []))))
    L.append('')
    L.append('HTTP 状态与错误码的对应见 `contracts/v1/http.json`。')
    L.append('')

    # 7. 请求
    L.append('## 七、请求字段')
    L.append('')
    cr = defs['CreateRequest']
    L.append('### 创建任务 CreateRequest')
    L.append('')
    L.append(table(rows_for(cr['properties'], cr.get('required', []))))
    L.append('')
    ar = defs['AnswerRequest']
    L.append('### 提交回答 AnswerRequest')
    L.append('')
    L.append(table(rows_for(ar['properties'], ar.get('required', []))))
    L.append('')
    ans = ar['properties']['answers']['items']
    L.append('### 回答项 answers[]')
    L.append('')
    L.append(table(rows_for(ans['properties'], ans.get('required', []))))
    L.append('')

    # 8. 模型内部
    L.append('## 八、模型内部字段（前端不需要）')
    L.append('')
    L.append('以下是后端与模型之间的约定，不直接返回给前端。列在这里是为了让联调时能看懂日志与测试夹具。')
    L.append('')
    for b in defs['ModelDecision']['oneOf']:
        act = b['properties']['action'].get('const')
        L.append('### action = `%s`' % act)
        L.append('')
        L.append(table(branch_rows(b)))
        L.append('')

    L.append('## 九、字段缺失怎么判断')
    L.append('')
    L.append('`additionalProperties: false`：Schema 不允许出现未列出的字段，前端不要指望后端偷偷加字段。')
    L.append('必填为空的字段，前端应按「该信息未知」展示，不要自行补值或猜测。')
    L.append('')

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    text = '\n'.join(L)
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)

    lines = text.splitlines()
    missing = sum(1 for line in lines if '**缺说明**' in line)
    print('已生成', OUT)
    print('表格数据行数:', sum(1 for line in lines if line.startswith('| `')))
    print('缺说明的字段数:', missing)
    return 0 if missing == 0 else 1


if __name__ == '__main__':
    raise SystemExit(main())
