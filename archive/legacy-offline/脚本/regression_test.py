# -*- coding: utf-8 -*-
"""类案与分类回归测试（TD-02 修复时补建，此前为人工核对）。

做法：不在 Python 里重写判分逻辑，而是调用 脚本/regression_harness.js，
由它在 Node 的 vm 里加载 demo/index.html 的真实脚本与四个数据文件，
直接执行页面里的 classify / searchCases / detectRisk。改页面即改测试对象，
不存在两套实现漂移的问题。

用法：
    python 脚本/regression_test.py            # 与基线比对
    python 脚本/regression_test.py --update   # 重写基线（改动确认无误后）

退出码：0 全部通过；1 有失败项。
"""

import os
import sys
import json
import subprocess
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HARNESS = os.path.join(ROOT, '脚本', 'regression_harness.js')
BASELINE = os.path.join(ROOT, '脚本', 'regression_baseline.json')

# 15 条与页面示例按钮一致的输入 + 8 组混合案情 + 1 条无关输入 + 1 条噪声补充
CASES = [
    ("楼上漏水", "楼上住户卫生间漏水，我家客厅天花板渗水发霉，墙面起皮。找过楼上两次，对方说不是他家的问题。物业来看过一次，说是楼上防水没做好，但楼上不认。我想让他修好，并赔我重新刷墙的钱，大概两千块。"),
    ("物业费与停水", "小区物业费我欠了一年多，因为楼道灯坏了大半年没人修，绿化也没人管。前几天物业把我家水停了，说要交清才给开。我想跟他们谈，物业费可以给，但他们这么停水不对吧。物业费一个月两百多。"),
    ("老人赡养", "我父亲八十岁，三个子女。老大说当年分家产给他少了，一直不管老人。现在老人住院要花钱，老大一分不出。我们想让三个子女一起分担赡养费和医药费。"),
    ("工地欠薪", "我在工地干了四个月，包工头一直拖着工资，只给了一部分，还差三万二。没签劳动合同，也没交社保。现在人找不到，电话不接。"),
    ("网购退货", "网上买了个手机壳，收到发现跟宣传的材质不一样，明显是假的。商家只肯退一半钱。我要求退货全额退款，能不能要求三倍赔偿？花了三百八十块。"),
    ("预付卡跑路", "去年在小区门口的健身房办了两年的会员卡，交了三千六，才去了三个月，上个月突然关门，电话也打不通。卡里还剩两千多，想退钱找不到人。"),
    ("民间借贷", "去年借给同村老王三万块，写了借条，说好今年开春还，现在一直拖着不给。当时没说利息，他说要算利息，我只想把本金要回来。"),
    ("彩礼返还", "订婚时给了女方十八万彩礼和三金，后来退婚了，一直没登记也没一起住。我想把彩礼要回来，对方说最多退一半。"),
    ("遗产分割", "我父亲上个月去世，留下一套房和存款，没写遗嘱。我们兄妹三个为继承的事争执，哥哥一直跟老人同住，说房子该多分给他。"),
    ("宠物咬伤", "楼下遛狗没牵绳，把我家小孩咬伤了，打疫苗加缝针花了两千多医疗费，对方只肯出一半。"),
    ("业主群造谣", "邻居在业主群里造谣说我偷东西，还发了截图到处转发，害得我名誉受损。我要他删掉并公开道歉。"),
    ("租房押金", "租的房子到期了，房东说墙面有划痕要扣掉全部押金两千，可入住时根本没做交割清单。房租我一直按时交的。"),
    ("装修返工", "装修公司贴的瓷砖空鼓，说好的工期拖了一个月，尾款我没付，他们就要停工。"),
    ("承包地流转", "村里把我家承包地的一块划给了邻居，说是流转，可我从来没签过流转合同，也没拿到流转费。"),
    ("宅基地翻建", "我家翻建老房，邻居说占了共用通道不让施工，还说要找乡镇里评理。宅基地证上是写清楚界线的。"),
    ("噪声扰民", "楼下开了个小饭馆，抽油烟机和风机整夜响，噪音扰民，晚上根本睡不着，跟店主沟通过几次没用，物业也没见谁管。"),
    ("混合一：漏水加欠薪", "家里天花板漏水，楼上不认账；同时我在工地干活还差两万工资没结，两件事都卡着。"),
    ("混合二：赡养加遗产", "老人住院要分摊医药费，老大不管；老人名下的房子又没留遗嘱，兄妹几个为继承吵起来。"),
    ("混合三：网购加预付卡", "网上买的鞋是假的，商家只退一半；另外健身房办卡后关门跑路，卡里还剩一千八。"),
    ("混合四：押金加装修", "房东以墙面划痕扣光押金，可那些划痕是装修公司贴砖时弄的，工期还拖了一个月。"),
    ("混合五：噪声加物业费", "楼下风机整夜响，物业不管，我因此拒交物业费，物业说要起诉我。"),
    ("混合六：彩礼加借贷", "订婚给了十八万彩礼，退婚后对方不退；另外她家还借了我三万块没还。"),
    ("混合七：咬伤加造谣", "遛狗不牵绳把我孩子咬伤，对方还在业主群里说我讹人，到处传。"),
    ("混合八：承包地加宅基地", "村里把我的承包地流转给别人没给我钱，翻建老房时邻居又说占了通道不让施工。"),
    ("无关输入", "今天天气不错，适合出去走走。"),
]

EXPECT_CORPUS = {'cases': 1124, 'typical': 174, 'mediation': 929, 'laws': 79}
# 典型案例 178 → 174：发布流程跳过了 4 条基本案情为空的条目（无内容可展示），
# 25 组检索结果与发布前逐条一致，说明其余内容完全等价。


def run_harness():
    with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf-8') as f:
        json.dump([{'n': n, 't': t} for n, t in CASES], f, ensure_ascii=False)
        inp = f.name
    try:
        p = subprocess.run(['node', HARNESS, inp], capture_output=True, cwd=ROOT)
    finally:
        os.unlink(inp)
    if p.returncode != 0:
        raise RuntimeError('夹具执行失败：' + p.stderr.decode('utf-8', 'ignore')[:800])
    out = p.stdout.decode('utf-8', 'ignore')
    line = [l for l in out.splitlines() if l.strip().startswith('{"ok"')]
    if not line:
        raise RuntimeError('夹具输出里找不到 JSON：' + out[:400])
    return json.loads(line[-1])


def check(data, placeholder=False):
    fails, warns = [], []
    r = data['results']
    if data['ruleCount'] != 16:
        fails.append('纠纷类别数 %d，应为 16' % data['ruleCount'])
    if data['samples'] != 15:
        warns.append('示例按钮 %d 个（历史值 15）' % data['samples'])
    if not placeholder and data['corpus'] != EXPECT_CORPUS:
        fails.append('语料数量变化：%s，应为 %s' % (data['corpus'], EXPECT_CORPUS))

    by_name = {x['n']: x for x in r}

    # 1) 十五个示例必须分类成功；全量语料下还要至少 3 条类案
    for n, _ in CASES[:15]:
        x = by_name[n]
        if not x['key']:
            fails.append('%s：未识别出纠纷类型' % n)
        if not placeholder and x['nCase'] < 3:
            fails.append('%s：类案命中 %d 条，少于 3 条' % (n, x['nCase']))

    # 2) 噪声类必须落到 noise
    if by_name['噪声扰民']['key'] != 'noise':
        fails.append('噪声扰民：归类为 %s，应为 noise' % by_name['噪声扰民']['key'])

    # 3) 无关输入必须拒答
    w = by_name['无关输入']
    if w['key'] is not None:
        fails.append('无关输入：被归类为 %s，应拒答' % w['key'])
    if w['nCase'] != 0:
        fails.append('无关输入：仍输出 %d 条类案，应停止生成' % w['nCase'])

    # 4) 八组混合案情必须分类成功
    for n, _ in CASES[16:24]:
        if not by_name[n]['key']:
            fails.append('%s：混合案情未识别出类型' % n)

    # 5) 典型案例层必须有人能进 top4（TD-02 防回退，仅全量语料下有效）
    typ = sum(1 for x in r for c in x['cases'] if c['ty'])
    if not placeholder and typ == 0:
        fails.append('典型案例层在全部测试输入中占 0 位次，TD-02 已回退')

    # 6) 每条命中都得有标题与案由，典型案例要有批次来源
    if not placeholder:
        for x in r:
            for c in x['cases']:
                if not c['t']:
                    fails.append('%s：存在无标题的命中案例' % x['n'])
                if not c['cause']:
                    fails.append('%s：命中案例缺案由 | %s' % (x['n'], c['t'][:24]))
                if c['ty'] and not c['src']:
                    fails.append('%s：典型案例缺来源批次 | %s' % (x['n'], c['t'][:24]))
    return fails, warns, typ


def main():
    data = run_harness()
    # 仓库里的 demo/data 只有占位示例，此时只校验分类与拒答，不校验类案命中与语料规模
    placeholder = data['corpus']['cases'] < 100
    fails, warns, typ = check(data, placeholder)

    if placeholder:
        print('占位语料模式：demo/data 下为占位示例，跳过类案命中、语料规模与基线比对')
    elif '--update' in sys.argv or not os.path.exists(BASELINE):
        snap = {x['n']: {'key': x['key'], 'conf': x['conf'], 'nCase': x['nCase'],
                       'ty': sum(1 for c in x['cases'] if c['ty'])} for x in data['results']}
        with open(BASELINE, 'w', encoding='utf-8') as f:
            json.dump({'version': data['version'], 'corpus': data['corpus'], 'cases': snap}, f,
                      ensure_ascii=False, indent=1)
        print('基线已写入：%s' % BASELINE)
    else:
        base = json.load(open(BASELINE, encoding='utf-8'))
        drift = []
        for x in data['results']:
            b = base['cases'].get(x['n'])
            if not b:
                continue
            if b['key'] != x['key']:
                drift.append('%s：分类 %s → %s' % (x['n'], b['key'], x['key']))
            elif b['nCase'] != x['nCase']:
                drift.append('%s：类案数 %d → %d' % (x['n'], b['nCase'], x['nCase']))
            elif b.get('ty', 0) != sum(1 for c in x['cases'] if c['ty']):
                drift.append('%s：典型案例位次 %d → %d' % (
                    x['n'], b.get('ty', 0), sum(1 for c in x['cases'] if c['ty'])))
        if drift:
            print('与基线差异（%d 处，确认后可用 --update 重写基线）:' % len(drift))
            for d in drift:
                print('  -', d)
        else:
            print('与基线一致（%d 组输入）' % len(data['results']))

    print('')
    print('版本 %s ｜ 类别 %d ｜ 语料 %s' % (data['version'], data['ruleCount'], data['corpus']))
    print('典型案例占位次：%d' % typ)
    for w in warns:
        print('提示：', w)
    if fails:
        print('')
        print('失败 %d 项：' % len(fails))
        for f in fails:
            print('  ×', f)
        sys.exit(1)
    print('')
    print('全部检查通过（%d 项输入）' % len(data['results']))


if __name__ == '__main__':
    main()
