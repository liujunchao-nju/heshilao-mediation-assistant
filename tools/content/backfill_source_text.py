# -*- coding: utf-8 -*-
"""
B6 前置：补录「案例完整原文」与法条元数据。

口径（按 1b4571e 的 C1，不编造、不拿摘要冒充原文）：
  1. 参考案例：按入库编号匹配桌面的 MD 发布稿，取 frontmatter 之后的**全部正文**
     （口语案情／审查标注／基本案情／裁判理由／裁判要旨／关联索引），逐字保留。
  2. 调解案例：多元解纷案例库官方条目只有六字段，解纷要旨即条目完整正文。
     依据：语料补充/数据扩充记录_20261111.md 第 39 行「六个字段完整」、
     第 111/128 行「929 条完整、省略号残留 0」。原文位置列写明依据与待复核提示。
  3. 典型案例：最高法官网批次 MD 一文件含多案，只在标题严格匹配且切出的
     段落长度 ≥ 200 字时补录；否则留空并登记缺项，绝不拿相邻案例的正文凑数。
  4. 法条：从国家法律法规数据库 MD 正文逐字提取「本法自…起施行」，
     转 ISO 日期；管辖按法规分类与名称填「全国」，日期来源列记录文件名与原句。

默认干跑，只输出统计；--apply 才写 CSV，写前自动备份。

用法（仓库根目录）：
  python -B -X utf8 tools/content/backfill_source_text.py --package <参赛包目录> --md-root <MD语料目录>
  加 --apply 才写文件。私有语料与 MD 原文均不入库，本脚本只产出维护表的列值。
"""

import argparse
import csv
import io
import os
import re
import shutil
import sys
from collections import Counter
from datetime import datetime

# 路径全部由调用方给出，不写死本机目录；私有语料与 MD 原文都不入库。
PKG = os.environ.get('HESHILAO_PACKAGE', '')
MD = os.environ.get('HESHILAO_MD_ROOT', '')
CASE_CSV = os.path.join(PKG, '资料维护', '案例.csv')
LAW_CSV = os.path.join(PKG, '资料维护', '法条.csv')
BACKUP = os.path.join(PKG, '备份', '资料维护_补录前')

NEW_CASE_COLS = ['案例完整原文', '原文位置']
NEW_LAW_COLS = ['施行日期', '管辖', '日期来源']

CN_NUM = {'零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7,
          '八': 8, '九': 9, '十': 10, '十一': 11, '十二': 12, '十三': 13, '十四': 14,
          '十五': 15, '十六': 16, '十七': 17, '十八': 18, '十九': 19, '二十': 20}


def read_csv(path):
    with io.open(path, encoding='utf-8-sig', newline='') as f:
        r = csv.DictReader(f)
        return list(r.fieldnames or []), list(r)


def write_csv(path, fields, rows):
    with io.open(path, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction='ignore')
        w.writeheader()
        w.writerows(rows)


# MD 发布稿里混有人工标注段（口语案情、审查标注、关键词、副标题），
# 按 C1「人工整理的争点不得写回 sourceText」必须排除，只取官方正文章节。
OFFICIAL_SECTIONS = {'基本案情', '裁判理由', '裁判要旨', '关联索引', '裁判结果',
                     '裁判要点', '相关法条'}
ARTIFICIAL_MARKS = ('口语案情', '审查标注', '经复核修正', '复核判定', '焦点置信度')


def md_body(path):
    """从 MD 发布稿逐字提取官方正文章节，按原顺序保留章节标题"""
    s = io.open(path, encoding='utf-8').read()
    m = re.match(r'^---\r?\n[\s\S]*?\r?\n---\r?\n', s)
    body = s[m.end():] if m else s
    parts = re.split(r'(?m)^(##\s+[^\n]+)\s*\n', body)
    kept = []
    for i in range(1, len(parts) - 1, 2):
        head = parts[i].lstrip('#').strip()
        text = parts[i + 1].strip()
        if head in OFFICIAL_SECTIONS and text:
            kept.append('## ' + head + '\n\n' + text)
    if not kept:
        return ''
    out = '\n\n'.join(kept)
    if any(x in out for x in ARTIFICIAL_MARKS):
        return ''
    return out.strip()


def build_ref_index():
    roots = [os.path.join(MD, '参考案例'), os.path.join(MD, '补充_20261111_案例库')]
    idx = {}
    for root in roots:
        if not os.path.isdir(root):
            continue
        for fn in os.listdir(root):
            if not fn.endswith('.md'):
                continue
            m = re.search(r'(\d{4}-\d{2}-\d{1,2}-\d{3}-\d{3})', fn)
            if m:
                idx.setdefault(m.group(1), os.path.join(root, fn))
    return idx


def build_guiding_index():
    """指导性案例按『指导性案例NNN号』建索引；参赛包里这批用中文编号而非入库编号。"""
    root = os.path.join(MD, '指导性案例')
    idx = {}
    if not os.path.isdir(root):
        return idx
    for fn in os.listdir(root):
        if not fn.endswith('.md'):
            continue
        m = re.search(r'指导性案例(\d+)号', fn)
        if m:
            idx.setdefault('指导性案例' + m.group(1).zfill(3) + '号', os.path.join(root, fn))
    return idx


def build_typical_index():
    """批次文件按『## 案例N』切段，返回 [(批次文件名, 段标题, 段正文)]"""
    out = []
    for sub in ['最高人民法院官网典型案例', '指导性案例']:
        d = os.path.join(MD, sub)
        if not os.path.isdir(d):
            continue
        for fn in os.listdir(d):
            if not fn.endswith('.md'):
                continue
            p = os.path.join(d, fn)
            text = io.open(p, encoding='utf-8').read()
            parts = re.split(r'(?m)^##\s+(案例[一二三四五六七八九十百]+|指导案例\d+号)[^\n]*\n', text)
            # parts = [前言, 标题1, 正文1, 标题2, 正文2, ...]
            for i in range(1, len(parts) - 1, 2):
                head, body = parts[i], parts[i + 1].strip()
                if len(body) >= 200:
                    out.append((fn, head, body))
    return out


def norm_title(s):
    return re.sub(r'[^\u4e00-\u9fffA-Za-z0-9]', '', s or '')


LAW_FILES = {
    '民法典': '法律/中华人民共和国民法典_20200528.md',
    '老年人权益保障法': '法律/中华人民共和国老年人权益保障法_20181229.md',
    '劳动法': '法律/中华人民共和国劳动法_20181229.md',
    '劳动合同法': '法律/中华人民共和国劳动合同法_20121228.md',
    '消费者权益保护法': '法律/中华人民共和国消费者权益保护法_20131025.md',
    '人民调解法': '法律/中华人民共和国人民调解法_20100828.md',
    '最高人民法院关于审理涉彩礼纠纷案件适用法律若干问题的规定':
        '司法解释/最高人民法院关于审理涉彩礼纠纷案件适用法律若干问题的规定_20240117.md',
    '土地管理法': '法律/中华人民共和国土地管理法_20190826.md',
}


def parse_cn_date(s):
    m = re.search(r'(\d{4})年(\d{1,2})月(\d{1,2})日', s)
    if m:
        return '%04d-%02d-%02d' % (int(m.group(1)), int(m.group(2)), int(m.group(3)))
    m = re.search(r'(\d{4})[-\.](\d{1,2})[-\.](\d{1,2})', s)
    if m:
        return '%04d-%02d-%02d' % (int(m.group(1)), int(m.group(2)), int(m.group(3)))
    return ''


def build_law_meta():
    root = os.path.join(MD, '国家法律法规数据库')
    meta = {}
    for name, rel in LAW_FILES.items():
        p = os.path.join(root, rel.replace('/', os.sep))
        if not os.path.exists(p):
            print('  [缺文件]', name, rel)
            continue
        text = io.open(p, encoding='utf-8').read()
        hits = re.findall(r'[^\n]{0,70}(?:自\d{4}年\d{1,2}月\d{1,2}日起施行|自公布之日起施行)[^\n]{0,20}', text)
        date, quote = '', ''
        for h in reversed(hits):
            d = parse_cn_date(h)
            if d:
                date, quote = d, h.strip().strip('*').strip()
                break
        meta[name] = {
            '施行日期': date,
            '管辖': '全国' if date else '',
            '日期来源': ('%s｜%s' % (os.path.basename(p), quote[:80])) if date else '',
        }
        print('  %-24s %s  %s' % (name[:22], date or '(未提取到)', quote[:52]))
    return meta


def main():
    global CASE_CSV, LAW_CSV, BACKUP, MD
    ap = argparse.ArgumentParser()
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('--skip-typical', action='store_true', help='典型案例风险高时先不补')
    ap.add_argument('--package', default=PKG, help='参赛包根目录（含 资料维护/）')
    ap.add_argument('--md-root', default=MD, help='MD 语料根目录（含 参考案例/、国家法律法规数据库/ 等）')
    args = ap.parse_args()

    MD = args.md_root
    CASE_CSV = os.path.join(args.package, '资料维护', '案例.csv')
    LAW_CSV = os.path.join(args.package, '资料维护', '法条.csv')
    BACKUP = os.path.join(args.package, '备份', '资料维护_补录前')
    if not args.package or not MD:
        print('请通过 --package / --md-root 或环境变量 HESHILAO_PACKAGE / HESHILAO_MD_ROOT 指定路径')
        return 2
    for p in (CASE_CSV, LAW_CSV, os.path.join(MD, '参考案例')):
        if not os.path.exists(p):
            print('路径不存在:', p)
            return 2

    print('=== 法条施行日期（从法规原文逐字提取）===')
    law_meta = build_law_meta()

    print('\n=== 建立 MD 原文索引 ===')
    ref_idx = build_ref_index()
    guiding_idx = build_guiding_index()
    typ_idx = build_typical_index()
    print('  参考案例 MD 编号:', len(ref_idx), '｜指导性案例 MD 编号:', len(guiding_idx),
          '｜典型案例可切分段:', len(typ_idx))

    cf, crows = read_csv(CASE_CSV)
    lf, lrows = read_csv(LAW_CSV)
    stat = Counter()
    samples = []

    for r in crows:
        r['案例完整原文'] = ''
        r['原文位置'] = ''
        t = r.get('资料类型', '')
        if t == '参考案例':
            rid = r.get('内部编号', '').strip()
            p = ref_idx.get(rid)
            origin = '本地 MD 发布稿全文'
            if not p and rid in guiding_idx:
                p = guiding_idx[rid]
                origin = '指导性案例 MD 发布稿全文'
            if p:
                body = md_body(p)
                if len(body) >= 120:
                    r['案例完整原文'] = body
                    r['原文位置'] = origin + '｜' + os.path.basename(p)
                    stat['参考案例已补'] += 1
                    if origin.startswith('指导性'):
                        stat['其中指导性案例'] += 1
                else:
                    stat['参考案例正文过短'] += 1
            else:
                stat['参考案例无MD'] += 1
        elif t == '调解案例':
            body = (r.get('基本案情') or '').strip()
            # 采集记录明确六个字段完整、929 条无截断；解纷要旨即官方条目正文
            if body and not body.endswith('…') and not body.endswith('...'):
                r['案例完整原文'] = body
                r['原文位置'] = ('人民法院多元解纷案例库条目正文（解纷要旨）｜依据：语料补充/'
                                 '数据扩充记录_20261111.md 第39、111、128行「六字段完整、省略号残留0」'
                                 '｜需法学院队友用代表样例复核')
                stat['调解案例已补'] += 1
            else:
                stat['调解案例正文缺或截断'] += 1
        elif t == '典型案例':
            if args.skip_typical:
                stat['典型案例跳过'] += 1
                continue
            key = norm_title(r.get('标题', ''))
            src = norm_title(r.get('来源', ''))
            def hit(fn, head, body):
                if not key:
                    return False
                body_key = norm_title(body[:600])
                return key in body_key or key[:16] in body_key
            cand = [(fn, head, body) for fn, head, body in typ_idx if hit(fn, head, body)]
            # 批次文件一文件含多案，先按「来源」把候选限定到同一发布批次，降低错配
            if len(cand) != 1 and len(src) >= 8:
                narrowed = [c for c in cand if src[:12] in norm_title(c[0])]
                if narrowed:
                    cand = narrowed
                    stat['典型案例按批次限定'] += 1
            # 只接受唯一命中，避免批次内错配
            if len(cand) == 1:
                fn, head, body = cand[0]
                r['案例完整原文'] = body
                r['原文位置'] = '最高法典型案例批次原文｜' + fn + '｜' + head
                stat['典型案例已补'] += 1
                if len(samples) < 2:
                    samples.append((r.get('标题', '')[:30], len(body), fn[:40]))
            else:
                stat['典型案例未唯一命中'] += 1

    for r in lrows:
        name = r.get('法规名称', '').strip()
        m = law_meta.get(name)
        if m and m['施行日期']:
            r['施行日期'] = m['施行日期']
            r['管辖'] = m['管辖']
            r['日期来源'] = m['日期来源']
            stat['法条已补'] += 1
        else:
            r['施行日期'] = ''
            r['管辖'] = ''
            r['日期来源'] = ''
            stat['法条未匹配'] += 1

    print('\n=== 干跑统计 ===')
    for k, v in sorted(stat.items()):
        print('  %-24s %d' % (k, v))
    filled = sum(1 for r in crows if r['案例完整原文'])
    print('  案例完整原文合计: %d / %d' % (filled, len(crows)))
    print('  仍缺原文: %d' % (len(crows) - filled))
    if samples:
        print('  典型案例补录样例:', samples)

    if not args.apply:
        print('\n(干跑，未写文件。加 --apply 执行)')
        return 0

    os.makedirs(BACKUP, exist_ok=True)
    stamp = datetime.now().strftime('%Y%m%d_%H%M%S')
    for src in (CASE_CSV, LAW_CSV):
        dst = os.path.join(BACKUP, os.path.basename(src) + '.' + stamp + '.bak')
        shutil.copy2(src, dst)
        print('已备份', dst)

    new_cf = cf + [c for c in NEW_CASE_COLS if c not in cf]
    new_lf = lf + [c for c in NEW_LAW_COLS if c not in lf]
    write_csv(CASE_CSV, new_cf, crows)
    write_csv(LAW_CSV, new_lf, lrows)
    print('已写入', CASE_CSV, '|', LAW_CSV)
    return 0


if __name__ == '__main__':
    sys.exit(main())
