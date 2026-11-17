# -*- coding: utf-8 -*-
"""本地服务接口自检：核对 /api/health、/api/analyze、/api/search。

前提：node server/index.mjs 已在运行（默认 127.0.0.1:8787）。
用法：python 脚本/api_test.py [--base http://127.0.0.1:8787]

退出码 0 = 全部通过。
"""

import json
import sys
import urllib.request
import urllib.error

BASE = "http://127.0.0.1:8787"
if "--base" in sys.argv:
    BASE = sys.argv[sys.argv.index("--base") + 1]

SAMPLE = "楼上住户卫生间漏水，我家客厅天花板渗水发霉，墙面起皮。找过楼上两次，对方说不是他家的问题。"


def get(path):
    with urllib.request.urlopen(BASE + path, timeout=10) as r:
        return json.loads(r.read().decode("utf-8"))


def post(path, payload):
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode("utf-8"))


def main():
    fails = []
    try:
        h = get("/api/health")
    except Exception as e:
        print("服务未启动或无法访问：%s" % e)
        print("请先运行：node server/index.mjs")
        return 1

    print("health: 版本 %s ｜ 类别 %d ｜ 语料 %s" % (
        h.get("version"), h.get("categories", 0), h.get("corpus")))
    if not h.get("ok"):
        fails.append("health 未返回 ok")

    a = post("/api/analyze", {"text": SAMPLE})
    html = a.get("html") or ""
    print("analyze: 分类 %s ｜ 置信度 %s ｜ 类案 %d ｜ HTML %d 字符" % (
        a.get("key"), a.get("conf"), len(a.get("cases") or []), len(html)))
    if not html:
        fails.append("analyze 未返回渲染结果")
    for need in ("案件识别", "争议焦点识别", "法律底线", "同类纠纷处理倾向", "调解方案与话术", "调解协议草案", "风险提示与转介"):
        if need not in html:
            fails.append("analyze 结果缺少段落：%s" % need)
    if a.get("key") != "water":
        fails.append("漏水案情应分类为 water，实际 %s" % a.get("key"))

    s = post("/api/search", {"text": SAMPLE, "topK": 4})
    print("search: 分类 %s ｜ 命中 %d 条" % (s.get("key"), s.get("count", 0)))
    if not s.get("cases"):
        fails.append("search 未返回类案")
    if not any(c.get("title") for c in s.get("cases") or []):
        fails.append("search 类案缺标题")

    # Agent 闭环：先应追问，再补充后出报告
    agent = {}
    try:
        a1 = post("/api/agent/step", {"text": SAMPLE})
        agent['round1'] = a1
        print("agent 第一轮：状态 %s ｜ 追问 %d 个" % (a1.get('status'), len(a1.get('questions') or [])))
        if a1.get('status') != 'need_info':
            fails.append("agent 第一轮应当追问，实际 %s" % a1.get('status'))
        else:
            answers = ["维修加刷墙大约三千元", "2024年5月发现", "有物业维修单和照片"]
            a2 = post("/api/agent/step", {"text": SAMPLE, "answers": answers})
            agent['round2'] = a2
            print("agent 第二轮：状态 %s ｜ 段数 %d ｜ 引用校验 %s ｜ 拦截 %d 处" % (
                a2.get('status'), len(a2.get('sections') or []),
                a2.get('citationsOk'), len(a2.get('issues') or [])))
            if a2.get('status') != 'done':
                fails.append("agent 第二轮应当出报告，实际 %s（%s）" % (a2.get('status'), a2.get('reason', '')))
            else:
                titles = [x.get('title') for x in a2.get('sections') or []]
                for need in ("案件识别", "争议焦点识别", "法律底线", "同类纠纷处理倾向", "调解方案与话术", "调解协议草案", "风险提示与转介"):
                    if need not in titles:
                        fails.append("agent 报告缺少段落：%s" % need)
                if not a2.get('disclaimer'):
                    fails.append("agent 报告缺少免责说明")
    except urllib.error.HTTPError as e:
        print("agent 接口异常：", e.code)
        fails.append("agent 接口返回 %d" % e.code)

    try:
        post("/api/analyze", {"text": "短"})
        fails.append("过短案情应当被拒绝")
    except urllib.error.HTTPError as e:
        if e.code != 400:
            fails.append("过短案情应返回 400，实际 %d" % e.code)
        else:
            print("边界：过短案情正确返回 400")

    if fails:
        print("\n检查未通过：")
        for f in fails:
            print("  -", f)
        return 1
    print("\n全部接口检查通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
