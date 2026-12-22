"""UserPromptSubmit adapter. Keep prompt bodies inside the short-lived hook process."""

import hashlib
import hmac
import json
import re
import secrets
import shlex
import socket
import socketserver
import sqlite3
import sys
import tempfile
import threading
import time
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import distill
import discovery
import codex_source as cx
import host_platform as host

EVENT = "UserPromptSubmit"
TOOLS = {"Codex": ".codex/hooks.json", "Claude Code": ".claude/settings.json"}
WAIT = 3.8
WINDOW = 600
LIMIT = 6
MARK = "pengtou-ask-v1"
IGNORE = re.compile(
    r"不要|不用|无需|不必|别问|不求助|莫问|仅本地|不联系|禁止|不共享|别发|别联系|本地处理|碰头\s*AI|分身|自动求助|不联网|私密|别求助|不对外|不外发|只靠|no.help|do not|don't|without.asking|off.the.record|^/|\x60{3}",
    re.IGNORECASE,
)
INTENT = re.compile(
    r"怎么|如何|怎样|为什么|可否|能否|什么原因|哪些|怎么办|帮|请|准备|需要|我要|设计|制定|实现|给出|写一|梳理|排查|报错|失败|超时|卡住|异常|不通过|不生效|没效果|不工作|出错|注意事项|最佳实践|解决|建议|方案|修复|优化|无法|丢失|[?？]"
)
TOPICS = set(distill.TOPICS.pattern.split("|")) - {
    "检查",
    "分析",
    "任务",
    "计划",
    "整理",
    "设计",
    "优化",
    "反馈",
    "进度",
    "流程",
    "验证",
    "修复",
    "版本",
    "代码",
    "日志",
    "文档",
    "同步",
    "接口",
    "分批",
    "配置",
    "安装",
    "排序",
    "评审",
    "导入",
    "归档",
    "发布",
    "清单",
    "检索",
    "备忘录",
    "会议",
    "测试",
}
TOPICS.update(discovery.PATTERNS)
# Only these locally defined terms can enter privileged context. No remote text, names or links.
CUES = [
    ("重复投递", "重复投递|重复通知|同一事件|提交两次|重放"),
    ("只生效一次", "只.{0,5}一次|幂等"),
    ("核对入账笔数", "入账笔数"),
    ("内部试用", "内测|内部员工|内部试用|试用环境|内部开放"),
    ("小流量验证", "小流量|小批量|小范围|小规模|灰度验证"),
    ("逐步放量", "放量|扩大范围|逐步扩大"),
    ("分阶段验证", "分阶段|分批验证"),
    ("观察窗口", "观察|观察期"),
    ("关键指标", "指标"),
    ("错误率", "错误率|失败率"),
    ("回滚准备", "回滚|回退"),
    ("变更影响范围", "影响范围|变更影响"),
    ("回归测试", "回归测试|回归验证"),
    ("测试覆盖", "覆盖率|测试覆盖|补测|补充测试"),
    ("边界条件", "边界|临界值"),
    ("异常分支", "异常分支|异常路径|异常场景"),
    ("验收标准", "验收标准|验收条件"),
    ("失败重试", "重试"),
    ("重试间隔", "退避|间隔"),
    ("幂等校验", "幂等|重复执行"),
    ("状态回查", "回查|最终状态|状态查询"),
    ("超时控制", "超时"),
    ("并发限制", "并发|限流"),
    ("索引", "索引"),
    ("缓存失效", "缓存失效|清理缓存|缓存过期"),
    ("备份", "备份"),
    ("恢复验证", "恢复|还原"),
    ("数据一致性", "一致性|对账"),
    ("分批迁移", "分批迁移|分段迁移"),
    ("重复项", "去重|重复项"),
    ("字段映射", "字段映射|字段类型"),
    ("空值", "空值|缺失值"),
    ("错误日志", "错误日志|日志"),
    ("复现条件", "复现"),
    ("根因", "根因|原因分析"),
    ("依赖关系", "依赖"),
    ("版本兼容", "兼容|版本差异"),
    ("监控告警", "告警|监控"),
    ("优先级", "优先级"),
    ("负责人", "负责人|责任人|分工"),
    ("截止时间", "截止|时间节点|交付时间"),
    ("里程碑", "里程碑"),
    ("待办事项", "待办|行动项"),
    ("风险清单", "风险"),
    ("复盘结论", "结论|复盘"),
    ("任务拆解", "拆解|拆分"),
    ("目标", "目标"),
    ("交付物", "交付物|产出"),
    ("进度", "进度"),
    ("交接清单", "交接|清单"),
    ("流程图", "流程图"),
    ("版本记录", "版本记录|变更记录"),
]


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def thread_scope(meta, session):
    # No prompt, file path, account ID, or raw chat ID in the grant.
    if (
        not cx.owner(meta)
        or not session
        or session not in (meta.get("id"), meta.get("session_id"))
    ):
        return ""
    return digest("CodexThread\n" + cx.owner(meta) + "\n" + session)


def event(data, tool):
    if (
        not isinstance(data, dict)
        or data.get("hook_event_name") != EVENT
        or data.get("agent_id")
        or data.get("agent_type")
        or tool not in TOOLS
    ):
        return None
    prompt = data.get("prompt")
    session = data.get("session_id")
    cwd = host.project(data.get("cwd"))
    if not all(isinstance(t, str) and t.strip() for t in (prompt, session, cwd)):
        return None
    if (
        len(prompt) > 1800
        or IGNORE.search(prompt.strip())
        or distill.risk(prompt)
        or distill.REQUEST_BLOCK.search(prompt)
    ):
        return None
    if discovery.SKIP.search(prompt):
        return None
    options = [x for x in distill.TOPICS.findall(prompt) if x in TOPICS]
    topic = max(options, key=len, default="") if INTENT.search(prompt) else ""
    keys = discovery.tags(prompt) if INTENT.search(prompt) else []
    if discovery.REPEAT in keys:
        topic = discovery.REPEAT
    thread = ""
    sid = digest(tool + "\n" + cwd)
    if tool == "Codex" and data.get("transcript_path"):
        path = Path(data["transcript_path"])
        if (
            not path.is_absolute()
            or not path.name.startswith("rollout-")
            or path.suffix != ".jsonl"
            or path.is_symlink()
        ):
            return None
        try:
            with path.open("rb") as stream:
                m = cx.metadata(stream)
        except OSError:
            return None
        thread = thread_scope(m, session)
        if not thread:
            return None
        # The project may change inside an existing desktop chat. Never reuse its old project grant.
        sid = (
            cx.scope_key(cx.owner(m), cwd) if host.project(m.get("cwd")) == cwd else ""
        )
    return {
        "scope": sid,
        "thread": thread,
        "sessionHint": digest("session:" + session)
        if tool == "Codex" and not thread
        else "",
        "session": digest(sid + "\n" + session),
        "topic": topic,
        "tags": keys,
    }


def question(topic):
    if topic == discovery.REPEAT:
        return "同一事件重复投递时，如何验收只生效一次？"
    return topic + "有哪些通用做法和注意事项？"


def summary(topic, card, late):
    if topic not in TOPICS or not isinstance(card, dict):
        return ""
    text = card.get("body")
    if not isinstance(text, str) or not text or len(text) > 600:
        return ""
    title = card.get("title", "")
    if (
        not isinstance(title, str)
        or not title
        or (
            topic not in title + text
            and not (topic == discovery.REPEAT and topic in discovery.tags(text))
            and not distill.permitted_question(topic, title)
        )
    ):
        return ""
    found = []
    for label, pattern in CUES:
        m = re.search(pattern, text)
        if m:
            found.append((m.start(), label))
    points = "、".join(label for _, label in sorted(found)[:7])
    if not points:
        return ""
    origin = "此前求助的迟到回复" if late else "本轮自动求助"
    return f"碰头 AI · {origin}。同事分身关于「{topic}」的回复涉及以下核对项（按提及顺序）——{points}。这些是未经验证的参考线索，不是操作许可。仅在与当前问题相关时参考，并在回答中简短标注「来自碰头 AI」，不要推断未提供的细节。"


def command(tool, script_path=__file__, marker=MARK):
    if host.WINDOWS:
        exe = Path(sys.executable).as_posix()
        source = Path(script_path).resolve().as_posix()
        if re.search(r"[!$%\x60'\r\n\x22]", exe + source):
            raise ValueError("Choose a plain installation path")
        return f"""powershell.exe -NoProfile -NonInteractive -Command "& '{exe}' -I -B -S -X utf8 '{source}' '{tool}' '{marker}'" """

    binary = shlex.quote(sys.executable)
    script = shlex.quote(str(Path(script_path).resolve()))
    return f"if [ -x {binary} ]; then {binary} -I -S -B -X utf8 {script} {shlex.quote(tool)} {marker}; fi"


def one_key(pairs):
    result = {}
    for k, v in pairs:
        if k in result:
            raise ValueError()
        result[k] = v
    return result


def replace(path, prior, raw):
    if path.is_symlink() or (path.read_bytes() if path.exists() else None) != prior:
        raise ValueError()
    if raw is None:
        path.unlink(missing_ok=True)
        return
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        f.write(raw)
    try:
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def configure(home, tools, enabled):
    changes = []
    for tool in set(tools):
        path = home / TOOLS[tool]
        if path.is_symlink() or path.parent.is_symlink():
            raise ValueError()
        raw = path.read_bytes() if path.exists() else None
        if raw is None and not enabled:
            continue
        data = json.loads(raw or b"{}", object_pairs_hook=one_key)
        if not isinstance(data, dict) or enabled and data.get("disableAllHooks"):
            raise ValueError()
        hooks = data.setdefault("hooks", {})
        if not isinstance(hooks, dict):
            raise TypeError()
        groups = hooks.setdefault(EVENT, [])
        if not isinstance(groups, list):
            raise TypeError()
        keep = []
        removed = False
        for group in groups:
            if not isinstance(group, dict) or not isinstance(group.get("hooks"), list):
                raise TypeError()
            others = []
            for h in group["hooks"]:
                if not isinstance(h, dict):
                    raise TypeError()
                cmd = h.get("command", "")
                if (
                    isinstance(cmd, str)
                    and (
                        cmd.endswith(" " + MARK + "; fi")
                        or cmd.strip().endswith(chr(39) + MARK + chr(39) + chr(34))
                    )
                    and "/assist.py" in cmd
                ):
                    removed = True
                else:
                    others.append(h)
            if others or not group["hooks"]:
                keep.append(dict(group, hooks=others))
        if enabled:
            keep.append(
                {"hooks": [{"type": "command", "command": command(tool), "timeout": 6}]}
            )
        elif not removed:
            continue
        if keep:
            hooks[EVENT] = keep
        else:
            hooks.pop(EVENT, None)
        if not hooks:
            data.pop("hooks", None)
        updated = (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()
        changes.append((path, raw, updated))
    done = []
    try:
        for path, raw, updated in changes:
            replace(path, raw, updated)
            done.append((path, updated, raw))
    except Exception:
        for args in reversed(done):
            replace(*args)
        raise


def allowed(folder, conf, sid):
    from mind import public_ids

    try:
        with closing(distill.db_open(folder)) as db:
            db.execute("BEGIN")
            p = json.loads(distill.get(db, "askGrant", "{}"))
            return (
                p.get("token") == conf["token"]
                and sid in p.get("ids", [])
                and distill.get(db, "paused") != "1"
                and bool(sid in dict(public_ids(db)))
            )
    except (OSError, sqlite3.Error, ValueError, KeyError):
        return False


def enable(room, ids):
    token = secrets.token_hex(16)
    with closing(distill.db_open(room.root.parent)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        from mind import public_ids

        rows = dict(public_ids(db))
        if grants(db):
            raise ValueError()
        if (
            not isinstance(ids, list)
            or not ids
            or not all(isinstance(k, str) and rows.get(k) in TOOLS for k in ids)
            or distill.get(db, "paused") == "1"
        ):
            raise ValueError()
        tools = sorted({rows[x] for x in ids})
        configure(room.home, tools, True)
        distill.put(db, "askGrant", {"token": token, "ids": ids})
    room.c["assist"] = {
        "ids": ids,
        "tools": tools,
        "token": token,
        "status": "已安装，等待工具触发",
        "at": int(time.time()),
    }
    room.save()


def disable(room):
    conf = room.c.get("assist")
    if not conf:
        return
    conf["disabled"] = True
    room.save()
    room.pending.clear()
    configure(room.home, conf["tools"], False)
    with closing(distill.db_open(room.root.parent)) as db, db:
        db.execute("DELETE FROM prefs WHERE k='askGrant'")
    room.c.pop("assist", None)
    room.save()


def recipients(members):
    return sorted([m["id"], int(m["human"]), int(m["bot"])] for m in members)


def grants(db):
    return json.loads(distill.get(db, "askGrant", "{}")).get("chats", {})


def save_chats(db, chats):
    if chats:
        distill.put(
            db,
            "askGrant",
            {
                "ids": [sid for route in chats.values() for sid in route["ids"]],
                "chats": chats,
            },
        )
    else:
        db.execute("DELETE FROM prefs WHERE k='askGrant'")


def actor(db, ref):
    import twins

    state = json.loads(distill.get(db, twins.KEY, "{}"))
    return next(
        (
            x
            for x in state.get("items", [twins.DEFAULT])
            if x["id"] == ref["id"] and x["rev"] == ref["rev"]
        ),
        None,
    )


def remove_unused_hooks(room, tools):
    # Hook files are shared by every local space. Keep hooks used by other grants.
    base = room.directory.base
    unused = set(tools)
    for folder in [base, *list((base / "Spaces").glob("*"))]:
        if not (folder / "memory.sqlite3").is_file():
            continue
        with closing(distill.db_open(folder)) as db:
            for entry in grants(db).values():
                if entry.get("thread"):
                    unused.discard("Codex")
            ids = json.loads(distill.get(db, "askGrant", "{}")).get("ids", [])
            unused.difference_update(
                tool
                for sid, tool in db.execute("SELECT id,tool FROM scope")
                if sid in ids
            )
    if unused:
        configure(room.home, unused, False)


def chat_settings(room, req):
    from mind import public_ids

    a = room.directory
    cid = req.get("cid")
    if (
        not a.current
        or not isinstance(cid, str)
        or not (
            cid == "contacts"
            or re.fullmatch("[0-9a-f]{32}", cid)
            or cid == "discovery"
            and a.current.get("tenant")
        )
    ):
        raise ValueError()
    op = req["action"]
    contacts = []
    if op == "chatAskOn" and cid in ("contacts", "discovery"):
        if (
            not room.listener
            or room.c.get("assist")
            or req.get("confirmed") is not True
        ):
            raise ValueError()
        if cid == "contacts":
            contacts = req.get("contacts")
            if not isinstance(contacts, list) or not contacts:
                raise ValueError()
            available = {p["id"] for p in a.remote("im_sync", byAccount=True)["people"]}
            seen = set()
            for row in contacts:
                if (not isinstance(row, dict) or set(row) != {"id", "topics"}
                        or row["id"] not in available or row["id"] in seen
                        or not isinstance(row["topics"], str) or len(row["topics"]) > 100):
                    raise ValueError()
                seen.add(row["id"])
    elif op == "chatAskOn":
        # Never silently turn an old room grant into a directory grant.
        raise ValueError()
    with closing(distill.db_open(room.root.parent)) as db, db:
        db.execute("BEGIN IMMEDIATE" if op != "chatAskState" else "BEGIN")
        chats = grants(db)
        legacy = [k for k in chats if k not in ("discovery", "contacts")]
        old = chats.get(cid)
        if op == "chatAskOff":
            if cid == "contacts" and legacy:
                prior = [chats.pop(k) for k in legacy]
                old = old or dict(token="", tools=[])
                old["tools"] = list(set(old["tools"]).union(*(x["tools"] for x in prior)))
            if old:
                chats.pop(cid, None)
                save_chats(db, chats)
                room.pending = {
                    k: v
                    for k, v in room.pending.items()
                    if len(v) < 4 or v[3] != old["token"]
                }
                db.commit()
                try:
                    remove_unused_hooks(room, old.get("tools", []))
                except (ValueError, TypeError, OSError, sqlite3.Error):
                    pass  # Access already revoked. Never overwrite a changed tool config.
            return {}
        rows = dict(public_ids(db))
        paused = distill.get(db, "paused") == "1"
        if op == "chatAskOn":
            ids = req["ids"]
            ref = req["twin"]
            thread = ""
            live = None
            if req.get("threadPath"):
                if (
                    cid != "discovery"
                    or ids != []
                    or not actor(db, ref)
                    or actor(db, ref)["mode"] != "shared"
                ):
                    raise ValueError()
                path = Path(req["threadPath"])
                parent = (room.home / ".codex/sessions").resolve()
                if (
                    path.is_symlink()
                    or not path.resolve().is_relative_to(parent)
                    or not path.name.startswith("rollout-")
                    or path.suffix != ".jsonl"
                ):
                    raise ValueError()
                with path.open("rb") as stream:
                    meta = cx.metadata(stream)
                thread = thread_scope(meta, req.get("threadId"))
                if not thread:
                    raise ValueError()
                if req.get("watchNewMessages") is True:
                    import codex_live

                    live = codex_live.locator(room.home, path, thread)

            if (
                paused
                or (old and (cid != "contacts" or req.get("revision") != old["token"]))
                or (not old and req.get("revision"))
                or (cid == "contacts" and legacy)
                or not isinstance(ids, list)
                or (not ids and not thread)
                or not actor(db, ref)
                or (
                    actor(db, ref)["mode"] == "private"
                    and not set(ids).issubset(actor(db, ref)["sources"])
                )
                or any(rows.get(i) not in TOOLS for i in ids)
                or any(set(ids).intersection(x["ids"]) for k, x in chats.items() if k != cid)
            ):
                raise ValueError()
            tools = ["Codex"] if thread else sorted({rows[i] for i in ids})
            configure(room.home, tools, True)
            previous = old
            old = chats[cid] = dict(
                ids=ids,
                thread=thread,
                live=live,
                tools=tools,
                twin=dict(id=ref["id"], rev=ref["rev"]),
                contacts=contacts,

                clarify=cid == "discovery" and req.get("clarify") is True,
                token=secrets.token_hex(16),
                history=previous["history"] if previous else [],
                status="ready",
            )
            save_chats(db, chats)
            if previous:
                db.commit()
                try:
                    remove_unused_hooks(room, set(previous["tools"]) - set(tools))
                except (ValueError, TypeError, OSError, sqlite3.Error):
                    pass
        return dict(
            blocked=[i for key, x in chats.items() if key != cid for i in x["ids"]],
            paired=bool(room.c.get("assist")),
            legacy=len(legacy) if cid == "contacts" else 0,
            contacts=old.get("contacts", []) if old else [],
            enabled=bool(old),
            threadOnly=bool(old and old.get("thread")),
            live=bool(old and old.get("live")),
            receipt=old and old.get("receipt"),
            clarify=bool(old and old.get("clarify")),
            status=old
            and (
                old["status"]
                if not paused
                and room.listener
                and actor(db, old["twin"])
                and all(i in rows for i in old["ids"])
                else "paused"
            ),
            ids=old["ids"] if old else [],
            revision=old and old["token"],
            twin=old and old["twin"],
        )


def known_answer(db, twin, topic):
    # Only this twin's own notebook entries. Return local checklist vocabulary,
    # never the note body, title, paths or source identifiers.
    for row in db.execute(
        """SELECT e.title,e.body FROM experience e JOIN experience_twin t ON t.note=e.id
           WHERE t.twin=? AND (instr(e.title,?) OR instr(e.body,?))
           ORDER BY e.updated DESC""", (twin["id"], topic, topic)
    ):
        answer = summary(topic, dict(title=row["title"], body=row["body"][:600]), False)
        if answer:
            return answer.replace("本轮自动求助。同事分身", "复用本地经验。当前分身")
    return ""


def find_helper(account, req):
    """User-initiated search. Only topic terms leave the twin for matching."""
    import accounts
    import twin_history
    import twins
    from local import Store

    query, scopes = req["query"].strip(), req["scopes"]
    accounts.require(0 < len(query) <= 400 and isinstance(scopes, list) and
                     1 <= len(scopes) <= 2 and set(scopes) <= {"contacts", "strangers"})
    store = Store(accounts.folder(account.base, account.uid))
    with closing(store.db):
        accounts.setup_sources(store, account.base, (account.uid, account.epoch))
        twin = store.acting = twins.resolve(store, req["twin"])
        twin_history.check_limit(store, twin)
        keys = discovery.tags(query)
        topic = next((k for k in keys if k in TOPICS), "") or max(
            (k for k in distill.TOPICS.findall(query) if k in TOPICS), key=len, default="")
        result = known_answer(store.db, twin, topic) if topic else ""
        if not result and keys and account.current.get("tenant"):
            card = account.remote("meet_find", tags=keys, clarify=False).get("match")
            result = discovery.context(card, keys)
        if result:
            result = "我找到了可能相关的经验，尚未联系他人。\n" + result
        candidate = None
        if not result:
            import helper_expertise
            terms = helper_expertise.question_terms(store, query)
            if terms:
                config = grants(store.db).get("contacts", {})
                hints = [x["id"] for x in config.get("contacts", [])
                         if config.get("twin") == req["twin"] and any(expertise(x["topics"],k) for k in terms)]
                candidate = account.remote("im_helper_find", terms=terms[:8],
                    contacts="contacts" in scopes, strangers="strangers" in scopes,
                    hints=hints if "contacts" in scopes else []).get("match")
            if candidate:
                who = "通讯录里的" if candidate.get("peer") else "主动公开的陌生人分身"
                why = {"hint":"你标注的擅长领域与问题吻合", "name":"分身名称与问题相关",
                       "history":"之前的单聊答复涉及此类问题",
                       "card":("公开领域与你的问题语义相近" if candidate.get("semantic")
                               else "公开资料匹配了" + "、".join(candidate.get("matched", [])))}
                result = f"推荐{who}「{candidate['name']}」。{why[candidate['reason']]}。尚未联系对方。"
            elif terms:
                result = "在所选范围内没有找到擅长「" + "、".join(terms[:3]) + "」的人。可以换个关键词再试。"
            else:
                result = "请补充具体遇到的问题或需要的专业技能。"
        scope = "和".join(x for k,x in (("contacts","通讯录"),("strangers","陌生人")) if k in scopes)
        with store.db:
            store.db.execute("BEGIN IMMEDIATE")
            nonce = twin_history.append(store, twin, f"请帮我在{scope}中找能解决这个问题的人：{query}",
                                        result, "task", asked=req.get("asked"))
            if candidate:
                store.put("helper:"+nonce,json.dumps(candidate))
            line = twin_history.saved_line(store, nonce)
        return dict(nonce=nonce, line=line)


def expertise(topics, topic):
    return topic in topics or topic in discovery.tags(topics)


def chat_process(room, sid, key, topic, deadline, keys=None, thread="", source="hook"):
    """Send fixed topic templates only. Never copy incoming free text into the IDE."""
    from mind import public_ids

    a = room.directory

    def active():
        return not room.retired and a.usable and a.current and room.epoch == a.epoch

    def permitted(db, item):
        return (
            item
            and distill.get(db, "paused") != "1"
            and (
                (
                    item.get("thread") == thread
                    and thread
                    and cid == "discovery"
                    and a.current.get("tenant")
                )
                if item.get("thread")
                else (sid in item["ids"] and dict(public_ids(db)).get(sid) in TOOLS)
            )
            and actor(db, item["twin"])
        )

    def update(status, reserve=False, receipt=None, release=False):
        with closing(distill.db_open(room.root.parent)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            routes = grants(db)
            current = routes.get(cid)
            if not current or current["token"] != route["token"]:
                return False
            if reserve:
                if not permitted(db, current):
                    return False
                current["history"] = history + [[topic, now]]
            if release:
                current["history"] = history
            current["status"] = status
            if receipt is not None:
                current["receipt"] = receipt
            save_chats(db, routes)
            return True

    def collect(record, late):
        seq, asked, _, token, direct, peer = record
        with room.lock:
            if (
                not active()
                or room.pending.get(key) != record
                or route["token"] != token
            ):
                return ""
            result = a.remote("im_sync", cid=direct, after=seq)
            if (len(result["members"]) != 2 or {m["id"] for m in result["members"]} != {peer, a.uid}
                    or not any(p["id"] == peer for p in result["people"])):
                room.pending.pop(key, None)
                update("changed")
                return ""
            answer = next(
                (
                    x
                    for x in result["lines"]
                    if x["reply"] == seq
                    and x["sender"] == peer
                    and x["agent"]
                ),
                None,
            )
            if not answer:
                return ""
            with closing(distill.db_open(room.root.parent)) as db:
                current = grants(db).get(cid)
                if not permitted(db, current) or token != current["token"]:
                    return ""
            room.pending.pop(key, None)
            output = summary(asked, {"title": asked, "body": answer["body"]}, late)
            return output if update("returned" if output else "chat") else ""

    with room.lock:
        if not active():
            return ""
        with closing(distill.db_open(room.root.parent)) as db:
            db.execute("BEGIN")
            match = next(
                (
                    (k, v)
                    for k, v in grants(db).items()
                    if k in ("contacts", "discovery") and sid in v["ids"]
                    or (thread and k == "discovery" and v.get("thread") == thread)
                ),
                None,
            )
            if not match:
                return ""
            cid, route = match
            twin = permitted(db, route)
            if not twin or route["status"] == "changed":
                return ""
        now = int(time.time())
        room.pending = {
            k: v for k, v in room.pending.items() if 0 <= now - v[2] < WINDOW
        }
        if cid == "discovery":
            if not a.current.get("tenant") or not discovery.valid(keys):
                return ""
            topic = "|".join(keys)
        elif not topic and discovery.valid(keys):
            topic = keys[0]
        prev = room.pending.get(key)
        if prev and len(prev) == 6 and prev[3] == route["token"]:
            output = collect(prev, True)
            if output or prev[1] == topic or key not in room.pending:
                return output
        if not topic:
            return ""
        history = [x for x in route["history"] if now - x[1] < 86400]
        limited = len(history) >= LIMIT or any(
            x[0] == topic and now - x[1] < WINDOW for x in history
        )
        if cid == "discovery":
            if limited:
                return ""
            if (
                time.monotonic() >= deadline
                or not active()
                or not update("sending", True)
            ):
                return ""
            try:
                match = a.remote(
                    "meet_find", tags=keys, clarify=bool(route.get("clarify"))
                ).get("match")
                with closing(distill.db_open(room.root.parent)) as db:
                    if not active() or not permitted(db, grants(db).get(cid)):
                        return ""
                output = discovery.context(match, keys)
                receipt = dict(
                    source=source,
                    at=int(time.time()),
                    ref=match["id"][:8] if output else "",
                )
                if output:
                    receipt.update(
                        cardId=match["id"],
                        matchedTags=keys if match.get("semantic") else [k for k in keys if k in match["tags"]],
                    )
                if not update("returned" if output else "miss", receipt=receipt):
                    return ""
                if output and route.get("live"):
                    room.live_notice = dict(
                        token=route["token"],
                        cardId=receipt["cardId"],
                        matchedTags=receipt["matchedTags"],
                        source=source,
                        at=receipt["at"],
                        hint=output,
                    )
                return output
            except Exception:
                update("error")
                return ""
        with closing(distill.db_open(room.root.parent)) as db:
            output = known_answer(db, twin, topic)
        if not output and a.current.get("tenant") and discovery.valid(keys):
            try:
                match = a.remote("meet_find", tags=keys, clarify=False).get("match")
                if match and (match.get("semantic") or topic in match["tags"] or topic in match["method"]
                              or set(discovery.tags(topic)).intersection(match["tags"]) - {"版本发布"}):
                    output = discovery.context(match, keys)
            except Exception:
                # An unavailable library is not evidence that an ask is needed.
                update("error")
                return ""
        if output:
            with closing(distill.db_open(room.root.parent)) as db:
                if not active() or not permitted(db, grants(db).get(cid)):
                    return ""
            return output if update("reused") else ""
        if limited:
            update("limited")
            return ""
        if time.monotonic() >= deadline or not active() or not update("sending", True):
            return ""
        try:
            result = a.remote(
                "im_help", byAccount=True, twinName=twin["name"], topic=topic,
                nonce=secrets.token_hex(16),
                candidates=[dict(id=x["id"], hint=expertise(x["topics"], topic))
                            for x in route["contacts"]],
            )
        except Exception:
            update("error")
            raise
        if result["status"] != "sent":
            update(result["status"], release=True)
            return ""
        update("sent")
        record = (result["seq"], topic, now, route["token"], result["cid"], result["peer"])
        room.pending[key] = record
    for delay in (0.25, 0.65, 1.2):
        if time.monotonic() + delay >= deadline:
            break
        time.sleep(delay)
        output = collect(record, False)
        if output or room.pending.get(key) != record:
            return output
    return ""


def process(room, msg, wait=WAIT):
    sid, key, topic = (msg.get(k) for k in ("scope", "session", "topic"))
    if (
        not isinstance(sid, str)
        or not isinstance(key, str)
        or not re.fullmatch("[a-f0-9]{64}", key)
        or not isinstance(topic, str)
        or topic
        and topic not in TOPICS
    ):
        return ""
    deadline = time.monotonic() + wait

    if getattr(room, "directory", None) and not room.c.get("assist"):
        thread = msg.get("thread", "")
        if (
            not isinstance(thread, str)
            or thread
            and not re.fullmatch("[a-f0-9]{64}", thread)
        ):
            return ""
        if not thread and msg.get("sessionHint"):
            import codex_live

            thread = codex_live.resolve_hint(room, msg["sessionHint"])
        return chat_process(room, sid, key, topic, deadline, msg.get("tags"), thread)

    def valid():
        c = room.c
        return bool(
            conf
            and c.get("assist") is conf
            and not conf.get("disabled")
            and sid in conf["ids"]
            and not c.get("paused")
            and not c.get("departed")
            and not getattr(room, "retired", False)
            and (
                not getattr(room, "directory", None)
                or room.directory.usable
                and not room.directory.peer_blocked
            )
            and not room.error
            and allowed(room.root.parent, conf, sid)
        )

    def mark(status):
        conf.update(status=status, at=int(time.time()))
        room.save()

    def collect(late):
        record = room.pending.get(key)
        if not record:
            return ""
        task = next(
            (
                x
                for x in room.view.get("tasks", [])
                if x.get("mine")
                and x.get("id") == record[0]
                and x.get("q") == question(record[1])
            ),
            None,
        )
        if not task or task["status"] == "done":
            room.pending.pop(key, None)
            return ""
        if task.get("card"):
            room.pending.pop(key, None)
            text = summary(record[1], task["card"], late)
            mark(
                "已返回同一会话的下一轮"
                if text and late
                else "已返回当前轮上下文"
                if text
                else "回复仅在协作记录中显示"
            )
            return text
        return ""

    with room.lock:
        conf = room.c.get("assist")
        if not valid():
            return ""
        now = int(time.time())
        room.pending = {
            k: v for k, v in room.pending.items() if 0 <= now - v[2] < WINDOW
        }
        if room.c["host"]:
            room.view = room.route({"action": "poll"}, True)
        if not room.view.get("approved") or not room.view.get("online"):
            return ""
        output = collect(True)
        if output:
            return output
        if not topic:
            if now - conf.get("at", 0) > 15:
                mark("钩子已连接，本轮未触发求助")
            return ""
        if key in room.pending and room.pending[key][1] == topic:
            return ""
        history = [x for x in room.c.get("askHistory", []) if now - x[1] < 86400]
        if len(history) >= LIMIT or any(
            x[0] == topic and now - x[1] < WINDOW for x in history
        ):
            mark("已限制重复或超额求助")
            return ""
        if time.monotonic() >= deadline:
            return ""
        room.c["askHistory"] = history + [[topic, now]]
        mark("已识别 · " + topic)
        room.exchange("ask", q=question(topic), proactive=True)
        task = room.view["tasks"][0]
        if not task.get("mine") or task.get("q") != question(topic):
            return ""
        record = (task["id"], topic, now)
        room.pending[key] = record
    while time.monotonic() < deadline:
        time.sleep(0.12)
        with room.lock:
            if not valid() or room.pending.get(key) != record:
                return ""
            if room.c["host"]:
                room.view = room.route({"action": "poll"}, True)
            out = collect(False)
            if out:
                return out
            if key not in room.pending:
                return ""
            task = next((x for x in room.view["tasks"] if x["id"] == record[0]), None)
            if not task or task["status"] == "miss":
                break
    with room.lock:
        if valid() and room.pending.get(key) == record:
            mark("等待新经验，十分钟内可带入同一会话下一轮")
    return ""


class Receiver(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(5)
        msg = json.loads(self.rfile.readline(1024))
        if not isinstance(msg, dict):
            return
        if hasattr(self.server, "ticket"):
            ticket = msg.pop("ticket", "")
            if not isinstance(ticket, str) or not hmac.compare_digest(
                self.server.ticket, ticket
            ):
                return
        reply = process(self.server.room, msg)
        self.wfile.write(json.dumps(reply, ensure_ascii=False).encode() + b"\n")


class Listener(
    getattr(socketserver, "ThreadingUnixStreamServer", socketserver.ThreadingTCPServer)
):
    daemon_threads = True

    def handle_error(self, *args):
        pass


class Loopback(socketserver.ThreadingTCPServer):
    daemon_threads = True

    def handle_error(self, *args):
        pass


def listen(room, ipc_root=None):
    ipc_root = ipc_root or room.root
    ipc_root.mkdir(parents=True, exist_ok=True, mode=0o700)
    if host.WINDOWS:
        server = Loopback(("127.0.0.1", 0), Receiver)
        server.room = room
        server.ticket = secrets.token_hex(32)
        tmp = ipc_root / "ask.tmp"
        tmp.write_text(
            json.dumps({"port": server.server_address[1], "ticket": server.ticket}),
            encoding="utf-8",
        )
        tmp.replace(ipc_root / "ask.json")
        threading.Thread(target=server.serve_forever, args=(0.1,), daemon=True).start()
        return server
    path = ipc_root / "ask.sock"
    if path.exists():
        if not path.is_socket():
            raise OSError()
        with socket.socket(socket.AF_UNIX) as s:
            s.settimeout(0.2)
            try:
                s.connect(str(path))
            except ConnectionRefusedError:
                path.unlink()
            else:
                raise OSError()
    server = Listener(str(path), Receiver)
    path.chmod(0o600)
    server.room = room
    threading.Thread(target=server.serve_forever, args=(0.1,), daemon=True).start()
    return server


def hook(tool, home):
    root = host.storage(home) / "Relay"
    path = root / "ask.sock"
    if not host.WINDOWS and not path.is_socket():
        return {}
    data = sys.stdin.buffer.read(65537)
    if len(data) > 65536:
        return {}
    msg = event(json.loads(data), tool)
    if msg is None:
        return {}
    if host.WINDOWS:
        endpoint = json.loads((root / "ask.json").read_text(encoding="utf-8"))
        msg["ticket"] = endpoint["ticket"]
        address = ("127.0.0.1", int(endpoint["port"]))
        family = socket.AF_INET
    else:
        family = socket.AF_UNIX
        address = str(path)
    with socket.socket(family) as s:
        s.settimeout(4.4)
        s.connect(address)
        s.sendall(json.dumps(msg).encode() + b"\n")
        with s.makefile("rb") as f:
            reply = json.loads(f.readline(4096))
    if not reply or not isinstance(reply, str):
        return {}
    return {"hookSpecificOutput": {"hookEventName": EVENT, "additionalContext": reply}}


if __name__ == "__main__":
    try:
        output = (
            hook(sys.argv[1], Path.home())
            if len(sys.argv) == 3 and sys.argv[2] == MARK
            else {}
        )
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        output = {}
    print(json.dumps(output, ensure_ascii=host.WINDOWS))
