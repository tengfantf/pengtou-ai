"""Build an offline projection locally. No inference, scripts or plugin calls."""

from contextlib import closing
import json
import re
import sqlite3
import unicodedata

import account_library
import chat_memory
import distill
import skill_sources
import twin_tasks

# For unreviewed material, emit only a fixed vocabulary, never arbitrary
# substrings, names, file paths, plugin arguments, instructions or endpoints.
TOPIC = re.compile(
    "查验收项|写结论|确认需求|收集反馈|检查日志|备份数据|回滚版本|核对数据|分析原因|明确目标|整理资料|整理会议纪要|数据库备份|会议纪要|自动化测试|用户研究|原型设计|产品规划|分批发布|故障定位|"
    "数据分析|风险评估|日程安排|日程|邮件|表格|项目管理|优先级|检查清单|"
    "结论|依据|摘要|要点|分点|简洁|详细|对比|建议|行动项|截止时间|"
    "确认范围|小范围验证|分批验证|交叉验证|核对来源|标注来源|核对|恢复|"
    "演练|校验|评估|分类|提炼|调研|复核|培训|通知|总结|报告|统计|"
    + distill.TOPICS.pattern
    + "|"
    + chat_memory.EXTRA.pattern
)
PLUGIN = {
    "message": "消息",
    "calendar": "日程",
    "events": "日程",
    "mail": "邮件",
    "email": "邮件",
    "messages": "消息",
    "tables": "表格",
    "sheets": "表格",
    "files": "文件",
    "documents": "文档",
    "docs": "文档",
    "tasks": "任务",
    "issues": "问题",
    "search": "搜索",
    "list": "列出",
    "get": "查询",
    "read": "读取",
    "query": "查询",
    "create": "创建",
    "send": "发送",
    "update": "更新",
    "schedule": "安排",
    "weather": "天气",
    "database": "数据库",
}


def blocked(text):
    compact = re.sub(r"\s+", "", unicodedata.normalize("NFKC", text))
    return distill.risk(compact) or chat_memory.DENY.search(compact)


def outline(text, prefix):
    if not text or blocked(text):
        return ""
    topics = list(dict.fromkeys(TOPIC.findall(text)))[:7]
    topics = [
        {"查验收项": "核对验收项目", "写结论": "归纳结论"}.get(t, t) for t in topics
    ]
    if not topics:
        return ""
    # Never turn negative examples or unrelated topic mentions into steps.
    if (
        len(topics) > 1
        and not re.search("不要|避免|不应|禁止|无需|不能|未|否|不做", text)
        and re.search(r"先.{1,50}(?:再|然后|最后|其次)", text)
    ):
        return (
            ("技能方法：" if prefix == "技能主题：" else "记忆方法：")
            + "先"
            + "，再".join(topics)
        )
    return prefix + "、".join(topics)


def scoped_cards(db, ids, topics_only=False):
    if not ids:
        return
    for q, a in db.execute(
        """SELECT q,a FROM cards WHERE hidden=0
            AND sid IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT 2000""",
        (json.dumps(sorted(ids)),),
    ):
        if len(q or "") + len(a or "") <= 8000 and not blocked(q or ""):
            if topics_only:
                yield (q or "") + "\n" + (a or "")
                continue
            yield outline(a or "", "工作主题：") or (
                outline(q, "工作主题：") if not blocked(a or "") else ""
            )


def memory(s, twin, *, topics_only=False):
    if s.get("paused") == "1":
        return
    db = s.db
    tid = twin["id"]
    shared = twin["mode"] == "shared"
    public = {row[0] for row in db.execute("SELECT id FROM public_scope")}
    if not shared:
        public.intersection_update(twin["sources"])
    own = {
        row[0] for row in db.execute("SELECT sid FROM mind_owner WHERE twin=?", (tid,))
    }
    # Already reviewed summaries are more useful than topic labels.
    if shared:
        for (body,) in db.execute(
            "SELECT summary FROM mind_live WHERE state='merged' ORDER BY stamp DESC LIMIT 160"
        ):
            if body and not blocked(body) and not distill.DANGER.search(body):
                yield "记忆摘要：" + body
    learning = json.loads(s.get("learning", "{}"))
    if learning and distill.valid(db, learning):
        for card in distill.current(db, learning):
            row = db.execute(
                "SELECT sid FROM cards WHERE id=?", (card["source"],)
            ).fetchone()
            if row and row[0] in public and not blocked(card["body"]):
                yield "经验摘要：" + card["body"]
    for (body,) in db.execute(
        """SELECT body FROM mind_fact WHERE twin=?
            AND origin IN ('manual','ask','chat') ORDER BY id DESC LIMIT 300""",
        (tid,),
    ):
        yield body if topics_only else outline(body, "工作主题：")
    if twin.get("notes"):
        yield twin["notes"] if topics_only else outline(twin["notes"], "工作主题：")
    yield from scoped_cards(db, own, topics_only)
    # Only projects explicitly linked to this twin, never the account-wide library.
    if twin.get("sharedMemory") and getattr(s, "identity", None):
        path = (
            account_library.path(s.folder.parent.parent, s.identity) / "memory.sqlite3"
        )
        if path.is_file():
            with closing(
                sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
            ) as other:
                other.execute("BEGIN")
                tools = {x["tool"] for x in twin.get("imports", []) if x["shared"]}
                ids = {
                    sid
                    for sid, tool in other.execute("SELECT id,tool FROM public_scope")
                    if tool in tools
                }
                if distill.get(other, "paused") != "1":
                    yield from scoped_cards(
                        other, ids.intersection(twin["sharedMemory"]), topics_only
                    )
    yield from scoped_cards(db, public, topics_only)


def capabilities(s, twin):
    ids = {x["id"] for x in twin.get("sharedSkills", [])}
    if ids:
        for item in skill_sources.shared_items(s, requested=ids, excerpts=True):
            for line in item["a"].splitlines():
                if not re.search(r"[{}<>/\\`]|https?:", line):
                    yield outline(line, "技能主题：")
    # The same catalog as interactive tasks enforces grants, disabled actions,
    # source selection and expiry. Do not serialize the actual catalog entries.
    for info, action in twin_tasks.catalog(s, twin):
        if action["kind"] == "plugin":
            words = re.findall(
                "[a-z]+|[一-鿿]+",
                re.sub("([a-z])([A-Z])", r"\1_\2", info["operation"]).lower(),
            )
            label = "".join(PLUGIN.get(w, "".join(TOPIC.findall(w))) for w in words)
            if label:
                yield "插件能力：" + label[:48]


def safe(line):
    return (
        isinstance(line, str)
        and re.fullmatch("[一-鿿，。、；：]{4,120}", line)
        and not blocked(line)
        and not chat_memory.UNSAFE.search(line)
    )


def snapshot(s, twin):
    result = {}
    for rows, limit in ((capabilities(s, twin), 60), (memory(s, twin), 160)):
        for line in rows:
            if safe(line):
                result[line] = None
            if len(result) >= limit:
                break
    return list(result)


# Extract only explicit statements, retaining negation and units. Do not infer a
# decision from a question or convert a suggestion into a completed task.
FACTS = (
    (
        "偏好",
        re.compile(r"偏好|喜欢|习惯|优先使用|默认使用|希望以后|倾向于|prefer\b", re.I),
    ),
    (
        "决策",
        re.compile(
            r"决定|确定采用|最终确定|定为|敲定|拍板|已确认|选定|decided\b", re.I
        ),
    ),
    (
        "进展",
        re.compile(
            r"已完成|已上线|已发布|已交付|正在|进度.{0,6}\d|进展[：:]|延期|阻塞|已通过|完成了|in progress|completed",
            re.I,
        ),
    ),
    (
        "结论",
        re.compile(
            r"结论(?:是|为|[：:])|结果是|证明了|最终|定价.{0,8}\d|因此|conclusion", re.I
        ),
    ),
)


def facts(text):
    for line in re.split(r"[。！!\n]|(?<=[?？])", text):
        line = line.strip()
        if not 2 <= len(line) <= 150 or re.search(
            r"^(?:请问|是否|如果|假设|建议)|[?？]|[吗呢么]$|能否|要不要|待确认|尚未确认|不确定|可能|示例",
            line,
        ):
            continue
        for name, pattern in FACTS:
            if pattern.search(line):
                yield name + "：" + line
                break


def history_sources(s, twin):
    if s.get("paused") == "1":
        return
    tid = twin["id"]
    db = s.db
    public = {x[0] for x in db.execute("SELECT id FROM public_scope")}
    if twin["mode"] != "shared":
        public.intersection_update(twin.get("sources", []))
    own = {
        x[0]
        for x in db.execute(
            "SELECT sid FROM mind_owner JOIN scope ON scope.id=mind_owner.sid WHERE twin=?",
            (tid,),
        )
    }

    def cards(conn, ids):
        if ids:
            yield from conn.execute(
                """SELECT q,a,stamp FROM cards WHERE hidden=0
                AND sid IN (SELECT value FROM json_each(?)) ORDER BY id DESC""",
                (json.dumps(sorted(ids)),),
            )

    yield from cards(db, public | own)
    yield from db.execute(
        """SELECT query,reply,sent FROM twin_chat
        WHERE twin=? AND kind='chat' ORDER BY sent DESC,nonce DESC""",
        (tid,),
    )
    # Do not import conversations from other contacts via captured IM facts.
    yield from db.execute(
        """SELECT '',body,stamp FROM mind_fact
        WHERE twin=? AND origin='manual' ORDER BY id DESC""",
        (tid,),
    )
    if twin.get("sharedMemory") and getattr(s, "identity", None):
        path = (
            account_library.path(s.folder.parent.parent, s.identity) / "memory.sqlite3"
        )
        if path.is_file():
            with closing(
                sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
            ) as other:
                other.execute("BEGIN")
                if distill.get(other, "paused") != "1":
                    tools = {x["tool"] for x in twin.get("imports", []) if x["shared"]}
                    ids = {
                        sid
                        for sid, tool in other.execute(
                            "SELECT id,tool FROM public_scope"
                        )
                        if tool in tools
                    }
                    yield from cards(other, ids.intersection(twin["sharedMemory"]))


def history_pages(s, twin):
    """Paginate all eligible turns, independent of the display/digest limits."""
    page, size = [], 2
    for question, answer, stamp in history_sources(s, twin):
        q, a = question or "", answer or ""
        combined = unicodedata.normalize("NFKC", q + "\n" + a)
        if (
            chat_memory.DENY.search(combined)
            or chat_memory.DENY.search(re.sub(r"\s+", "", combined))
            or re.search(
                r"token|cookie|authorization|-----BEGIN|邮箱|电话|住址|手机号|\d{7,}|@|/Users/|https?://",
                combined,
                re.I,
            )
        ):
            continue
        # Keep a short question with the answer. Long inputs are split rather
        # than truncated, so a decision near the end remains searchable.
        for i in range(0, max(len(q), len(a)), 3500):
            left = q if len(q) <= 160 else q[i : i + 3500]
            right = a[i : i + 3500]
            # Keep statements in the user's input distinct from model output.
            extracted = ["用户表述·" + fact for fact in facts(left)]
            extracted.extend("回复记录·" + fact for fact in facts(right))
            summary = "\n".join(dict.fromkeys(extracted))
            record = [left, right, str(stamp or "")[:40], summary[:7500]]
            length = len(json.dumps(record, ensure_ascii=False).encode()) + 2
            if size + length > 800000:
                yield page
                page, size = [], 2
            page.append(record)
            size += length
    if page:
        yield page
