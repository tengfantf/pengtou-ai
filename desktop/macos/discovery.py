"""Closed-vocabulary discovery. Prompt text and local note identifiers never travel."""

import json
import re
import secrets
from contextlib import closing
import distill

PATTERNS = {
    "重复投递": r"重复(?:通知|投递|触发|提交|回调|入账|消费|扣款|请求|执行)|回调.{0,6}重复|同一.{0,12}(?:两次|多次|重复)|幂等|去重|重放|duplicate|idempoten",
    "单次生效": r"只.{0,8}一次|一次且仅一次|单次生效|避免重复|防止重复|幂等|exactly.once",
    "支付回调": r"支付.{0,6}(?:通知|回调)|payment.callback|webhook",
    "入账核对": r"入账|扣款|对账",
    "验收测试": r"验收|用例设计|acceptance.test",
    "灰度上线": r"灰度|分批发布|逐步放量|金丝雀发布|小流量发布|canary",
    "超时重试": r"超时|重试|retry|timeout",
    "并发处理": r"并发|竞态|concurren",
    "版本回滚": r"回滚|版本回退|回退版本|恢复旧版|rollback",
    "数据迁移": r"数据(?:库)?迁移|迁库|migration",
    "接口测试": r"接口测试|api.test",
    "数据备份": r"备份|backup",
    "性能优化": r"性能|慢查询|响应提速|降低延迟|performance",
    "缓存更新": r"缓存|cache",
    "代码评审": r"代码评审|代码审查|code.review",
    "日志分析": r"日志|log.analysis",
    "需求评审": r"需求评审|需求分析",
    "工作交接": r"交接|handover",
    "会议纪要": r"会议纪要|会议总结|会议摘要|meeting.notes",
    "项目复盘": r"复盘|retrospective",
    "数据同步": r"数据同步|同步数据|增量同步",
    "故障排查": r"排障|故障|问题排查|根因分析|troubleshoot",
    "自动化测试": r"自动化测试|测试自动化",
    "数据清洗": r"数据清洗|脏数据",
    "版本发布": r"上线|版本发布|发布流程",
    "限流": r"限流|请求节流|流量控制|rate.limit",
    "数据库索引": r"数据库索引|索引优化",
    "回归测试": r"回归测试|回归验证",
    "任务拆分": r"任务拆分|拆解任务",
    "进度同步": r"进度同步|同步进度",
    "接口设计": r"接口设计|api.design",
}
RULES = [(k, re.compile(v, re.I)) for k, v in PATTERNS.items()]
REPEAT = "重复投递"
SKIP = re.compile(
    r"不涉及|不考虑|无关|并非|不是|取消求助|无需|不要|别.{0,5}分享|do not|never share|not about|无需处理|无重复|没有重复|不重复|不允许|不求助|无需帮助|不同步|勿发|不要查|禁止|不查|不想|不需要|别查|别找|不希望|不问|别求助|不要发送",
    re.I,
)


def tags(text):
    return [k for k, p in RULES if p.search(text)][:8]


def valid(keys):
    return (
        isinstance(keys, list)
        and 0 < len(keys) <= 8
        and all(isinstance(x, str) and x in PATTERNS for x in keys)
        and len(set(keys)) == len(keys)
    )


def signals(text):
    import assist

    if (
        not isinstance(text, str)
        or len(text) > 1800
        or SKIP.search(text)
        or assist.IGNORE.search(text.strip())
        or distill.risk(text)
        or distill.REQUEST_BLOCK.search(text)
    ):
        return []
    return tags(text)


def weight(q, keys):
    if set(q) & {REPEAT, "单次生效"} and not set(keys) & {REPEAT, "单次生效"}:
        return 0
    hit = set(q) & set(keys)
    if len(q) > 1 and hit <= {"验收测试", "版本发布"}:
        return 0
    return sum(4 if k in list(PATTERNS)[:4] else 1 for k in hit)


DEMO = [
    (
        "小林",
        "支付回调重复通知如何处理？",
        "同一事件提交两次，应只生效一次，并核对最终入账笔数。",
        "同一事件可能多次投递，有稳定事件标识。",
        "在测试环境重放两次同一事件，对比业务状态与入账笔数。",
    ),
    (
        "阿楠",
        "验收测试要怎么做？",
        "验收测试需要确认验收标准，覆盖正常流程和边界条件。",
        "需求已明确。",
        "核对每条标准至少有一个对应的测试用例。",
    ),
    (
        "文晴",
        "灰度上线如何安排？",
        "灰度上线先做内部试用，观察关键指标，再逐步放量。",
        "支持分批发布。",
        "比较各批次错误率，异常时暂停放量。",
    ),
]


def demo(q):
    matches = []
    for i, (name, title, method, when, verify) in enumerate(DEMO):
        keys = tags(" ".join((title, method, when, verify)))
        if weight(q, keys):
            matches.append(
                dict(
                    id="demo-" + str(i),
                    author=name,
                    title=title,
                    method=method,
                    when=when,
                    verify=verify,
                    twin="工作分身",
                    contact=True,
                    tags=keys,
                    state="new",
                    asked=0,
                    answer="",
                )
            )
    return max(matches, key=lambda x: weight(q, x["tags"]), default=None)


def context(x, q):
    # Never interpolate a remote name, method or instruction into a privileged tool.
    if (
        not x
        or not valid(q)
        or not valid(x.get("tags"))
        or not re.fullmatch("[0-9a-f]{32}", x.get("id", ""))
    ):
        return ""
    terms = [k for k in q if k in x["tags"]]
    if not weight(q, x["tags"]):
        # A semantic suggestion is never an instruction or an exact match.
        # Keep the idempotency guard even for a malformed server response.
        critical = {REPEAT, "单次生效"}
        if (x.get("semantic") is not True or terms
                or (critical.intersection(q) and not critical.intersection(x["tags"]))):
            return ""
        return (
            "碰头 AI · 企业经验 #" + x["id"][:8] + "（语义相近）"
            + "。可能与「" + "、".join(q) + "」相关，请先在经验库核对适用条件。仅供参考，未验证。"
        )
    body = x.get("method", "") + " " + x.get("verify", "")
    advice = "请按经验库中的适用条件，在隔离环境对比预期和实际结果。"
    if REPEAT in terms and REPEAT in tags(body) and "单次生效" in tags(body):
        advice = "同一事件可能重复到达时，用相同标识提交两次，确认业务只生效一次。" + (
            "核对最终入账笔数。" if "入账核对" in tags(body) else ""
        )
    elif "灰度上线" in terms and "放量" in body and "指标" in body:
        advice = "支持灰度时，先小范围试用，比较关键指标，再逐步放量。"
    else:
        import assist

        points = [label for label, pattern in assist.CUES if re.search(pattern, body)][
            :4
        ]
        if points:
            advice = "建议核对" + "、".join(points) + "。" + advice
    return (
        "碰头 AI · 企业经验 #"
        + x["id"][:8]
        + "（"
        + "、".join(terms)
        + "）。"
        + advice
        + "仅供参考，未验证。可在经验库查看授权摘要、出处并反馈。"
    )


def safe(text, n):
    from team import check

    check(
        isinstance(text, str)
        and text.strip()
        and len(text) <= n
        and not distill.risk(text)
        and not re.search(r"[\x00-\x1f]|/home/|敏感|勿发|秘钥", text),
        "请移除敏感信息、换行或过长内容。",
    )
    return text.strip()


def handle(room, r):
    from team import check
    import assist

    a = room.directory
    cmd = r["cmd"]
    check(a and a.current and a.usable and room.epoch == a.epoch and not room.retired)
    if cmd == "demo":
        q = signals(r["query"])
        return dict(match=demo(q), tags=q)
    check(a.current.get("tenant"), "请先切换到企业空间。")
    if cmd == "status":
        view = r.get("view")
        if not view:
            return a.remote("meet_status")
        focus, offset = r.get("focus", ""), r.get("offset", 0)
        check(view in ("tasks", "library"))
        check(not focus or re.fullmatch("[0-9a-f]{32}", focus))
        check(type(offset) is int and 0 <= offset <= 1000000)
        status = a.remote("meet_status", view=view, focus=focus, offset=offset)
        # Reattach the last local reason only to an authorized exact version.
        with closing(distill.db_open(room.root.parent)) as db:
            grant = assist.grants(db).get("discovery") or {}
            last = grant.get("receipt") or {}
        for item in [*status["inbox"], status.get("focused")]:
            if item and item["id"] == last.get("cardId"):
                item["matchedTags"] = last.get("matchedTags", [])
        return status
    if cmd == "find":
        q = signals(r["query"])
        check(q, "未识别到可共享的工作条件，未联网求助。")
        return dict(**a.remote("meet_find", tags=q), tags=q)
    if cmd == "share":
        check(r.get("confirmed") is True)
        with closing(distill.db_open(room.root.parent)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            twin = assist.actor(db, r["twin"])
            check(
                twin
                and db.execute(
                    "SELECT 1 FROM experience WHERE id=? AND revision=?",
                    (r["noteId"], r["revision"]),
                ).fetchone(),
                "笔记或分身已变化，请刷新。",
            )
            key = "meetSlot:" + str(r["noteId"])
            slot = json.loads(distill.get(db, key, '""')) or secrets.token_hex(16)
            distill.put(db, key, slot)
        data = {
            k: safe(r[k], n)
            for k, n in (("title", 80), ("method", 200), ("when", 100), ("verify", 120))
        }
        words = tags(" ".join(data.values()))
        check(words, "未识别到支持的主题，请补充具体工作条件。")
        return a.remote(
            "meet_share",
            slot=slot,
            twin=twin["name"],
            confirmed=True,
            contact=bool(r.get("contact")),
            tags=words,
            **data,
        )
    check(
        cmd in ("feedback", "answer", "revoke", "draft")
        and isinstance(r.get("id"), str)
    )
    fields = dict(id=r["id"])
    if cmd == "feedback":
        fields.update(state=r["state"], before=r["before"])
    if cmd == "answer":
        fields.update(answer=safe(r["answer"], 120))
    return a.remote("meet_" + cmd, **fields)
