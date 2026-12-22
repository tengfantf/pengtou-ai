"""Explicit grants for project hooks, read-only local SQL and scoped online conversations."""

import json
import os
import hashlib
import time
import http.client
import ssl
import re
import subprocess
import sqlite3
import sys
import urllib.parse
from pathlib import Path
from contextlib import closing

sys.path.insert(0, str(Path(__file__).resolve().parent))
import transcripts as tx
import host_platform as host
import vault
import engine

LOB = "有道龙虾"
SCHEMA = """
CREATE TABLE IF NOT EXISTS source_link(id TEXT PRIMARY KEY,tool TEXT, cwd TEXT, target TEXT, wrapped BLOB, checked INTEGER DEFAULT 0, status TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS source_cursor(sid TEXT,stream TEXT, marker TEXT, pending TEXT,PRIMARY KEY(sid,stream));
"""


def digest(v):
    return hashlib.sha256(v.encode()).hexdigest()


def active(s):
    if not getattr(s, "identity", None):
        return True
    return bool(
        s.db.execute(
            "SELECT 1 FROM registry.active WHERE uid=? AND epoch=? AND until_at>?",
            (*s.identity, int(time.time())),
        ).fetchone()
    )


def approve(s, tool, path):
    if tool not in (tx.TRAE, tx.ARTS, LOB) or not path.is_dir() or path.is_symlink():
        raise ValueError()
    folder = host.project(str(path.resolve()))
    if not folder:
        raise ValueError()
    if tool == LOB:
        file = path / "lobsterai.sqlite"
        if not file.is_file() or file.is_symlink():
            raise engine.DriverError("请选择包含 lobsterai.sqlite 的应用数据目录。")
        with lobster(file) as db:
            spaces = [
                r[0]
                for r in db.execute(
                    "SELECT DISTINCT cwd FROM cowork_sessions WHERE cwd<>'' LIMIT 2000"
                )
                if host.project(r[0])
            ]
        if not spaces:
            raise engine.DriverError("没有找到可识别的本地项目。")
    else:
        spaces = [folder]
    with s.db:
        for cwd in spaces:
            sid = digest(tool + "\n" + cwd)
            s.db.execute(
                "INSERT OR IGNORE INTO source_link(id,tool,cwd,target) VALUES(?,?,?,?)",
                (sid, tool, cwd, folder),
            )


def status(s):
    for tool in tx.SPECIAL:
        items = []
        for row in s.db.execute(
            "SELECT id,cwd,checked,status FROM source_link WHERE tool=?", (tool,)
        ):
            item = dict(row)
            if row["id"] in getattr(s, "manual_sources", set()):
                item["needsConsent"] = True
            items.append(item)
        yield dict(
            tool=tool,
            root="",
            state="已发现" if items else "未连接",
            projects=items,
            mode="api" if tool in tx.API else "project",
        )


def secret_id(s, sid):
    return "link-" + digest(str(s.folder) + "\n" + sid)


def request_api(tool, ident, secret, cursor):
    import certifi

    if tool not in tx.API:
        raise ValueError()
    coze = tool == tx.API[0]
    domain = "api.coze.cn" if coze else "api.dumate.cn"
    headers = {"Authorization": "Bearer " + secret, "Content-Type": "application/json"}
    if coze:
        url = "/v1/conversation/message/list?" + urllib.parse.urlencode(
            {"conversation_id": ident}
        )
        data = {"limit": 50, "order": "asc"}
        if cursor:
            data["after_id"] = cursor
        body = json.dumps(data).encode()
    else:
        opts = {"limit": 50, "order": "asc"}
        if cursor:
            opts["page"] = cursor
        url = (
            "/api/dma/v1/sessions/"
            + urllib.parse.quote(ident, safe="")
            + "/events?"
            + urllib.parse.urlencode(opts)
        )
        body = None
    ctx = ssl.create_default_context(cafile=certifi.where())
    with closing(http.client.HTTPSConnection(domain, context=ctx, timeout=9)) as c:
        c.request("POST" if coze else "GET", url, body, headers)
        res = c.getresponse()
        if res.status != 200:
            raise ValueError()
        raw = res.read(4194305)
    if len(raw) > 4194304:
        raise ValueError()
    doc = json.loads(raw)
    if (
        not isinstance(doc, dict)
        or doc.get("code", 0) not in (0, "0", None)
        or not isinstance(doc.get("data"), list)
    ):
        raise ValueError()
    return doc


def connect(s, req):
    tool = req.get("tool")
    ident = req.get("conversation", "").strip()
    secret = req.get("access", "").strip()
    if (
        tool not in tx.API
        or not re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", ident)
        or not re.fullmatch(r"[!-~]{8,4096}", secret)
    ):
        raise engine.DriverError("请填写授权会话 ID 和有效的 API 密钥。")
    sid = digest(tool + "\n" + ident)
    try:
        request_api(tool, ident, secret, "")
        with s.db:
            s.db.execute("BEGIN IMMEDIATE")
            if not active(s):
                raise ValueError()
            if s.db.execute("SELECT 1 FROM scope WHERE id=?", (sid,)).fetchone():
                raise engine.DriverError("请先取消勾选并保存，再重新授权。")
            wrapped = vault.save(secret_id(s, sid), secret)
            s.db.execute(
                "INSERT OR REPLACE INTO source_link(id,tool,cwd,target,wrapped) VALUES(?,?,?,?,?)",
                (sid, tool, tool + " · …" + ident[-8:], ident, wrapped),
            )
    except (ValueError, OSError, http.client.HTTPException) as exc:
        raise engine.DriverError("授权验证失败，请核对密钥、会话权限和网络。") from exc


def forget(s, sid):
    row = s.db.execute("SELECT tool FROM source_link WHERE id=?", (sid,)).fetchone()
    if not row:
        return
    if row[0] in tx.API:
        vault.forget(secret_id(s, sid))
    s.db.execute("DELETE FROM source_cursor WHERE sid=?", (sid,))
    s.db.execute("DELETE FROM source_link WHERE id=?", (sid,))


def push(s, sid, stream, pairs):
    path = "source:" + sid + ":" + stream
    n = 0
    for q, a, stamp in pairs:
        ref = digest(sid + "\n" + q + "\n" + a)
        if not s.db.execute("SELECT 1 FROM cards WHERE ref=?", (ref,)).fetchone():
            s.card({"sid": sid, "path": path}, q, a, stamp)
            n += 1
    if n:
        s.put("changed", int(time.time()))
        s.put("added", n)
    return n


def cursor(s, sid, stream):
    row = s.db.execute(
        "SELECT marker,pending FROM source_cursor WHERE sid=? AND stream=?",
        (sid, stream),
    ).fetchone()
    return (row[0], tx.read_json(row[1])) if row else ("", {})


def save_cursor(s, sid, stream, marker, pending):
    s.db.execute(
        "INSERT OR REPLACE INTO source_cursor VALUES(?,?,?,?)",
        (sid, stream, marker, json.dumps(pending)),
    )


def consume(events, state, clean):
    pairs = []
    for role, content, at in events:
        if role == "user":
            state.clear()
            state.update(q=clean(content, 400), date=str(at or "")[:40])
        elif role == "assistant" and state.get("q"):
            a = clean(content, 760)
            if a:
                pairs.append((state["q"], a, state["date"]))
                state.clear()
        elif role == "reset":
            state.clear()
    return pairs


def online(s, row, clean):
    tool, sid = row["tool"], row["id"]
    secret = vault.get(secret_id(s, sid), row["wrapped"])
    if not secret:
        raise ValueError()
    mark, state = cursor(s, sid, "api")
    doc = request_api(tool, row["target"], secret, mark)
    records = doc["data"]
    values = []
    coze = tool == tx.API[0]
    for x in records:
        if not isinstance(x, dict):
            continue
        if coze:
            if str(x.get("conversation_id", row["target"])) != row["target"]:
                raise ValueError()
            if (
                x.get("type") not in ("question", "answer")
                or x.get("content_type", "text") != "text"
            ):
                continue
            role = x.get("role")
        else:
            if x.get("session_id", row["target"]) != row["target"]:
                raise ValueError()
            role = {
                "user.message": "user",
                "agent.message": "assistant",
                "user.interrupt": "reset",
            }.get(x.get("type"))
        if role:
            values.append(
                (
                    role,
                    tx.parts(x.get("content")),
                    x.get("processed_at") or x.get("created_at"),
                )
            )
    if coze:
        nextmark = str(
            doc.get("last_id") or (records[-1].get("id") if records else "") or mark
        )
    else:
        # Keep the last page anchor so that new arrivals after the final page are not lost.
        nextmark = doc.get("next_page") or mark
        seen = state.pop("lastId", "")
        if seen:
            index = next(
                (i for i, r in enumerate(records) if r.get("id") == seen), None
            )
            if index is not None:
                records = records[index + 1 :]
                values = [
                    (
                        {
                            "user.message": "user",
                            "agent.message": "assistant",
                            "user.interrupt": "reset",
                        }.get(x.get("type")),
                        tx.parts(x.get("content")),
                        x.get("processed_at"),
                    )
                    for x in records
                ]
    pairs = consume(values, state, clean)
    if not coze and not doc.get("next_page"):
        state["lastId"] = records[-1].get("id", "") if records else seen
    return [("api", nextmark, state, pairs)], bool(
        doc.get("has_more") if coze else doc.get("next_page")
    )


def lobster(file):
    if not file.is_file() or file.is_symlink() or file.parent.resolve() != file.parent:
        raise ValueError()
    db = sqlite3.connect(file.as_uri() + "?mode=ro", uri=True, timeout=1)
    db.execute("PRAGMA query_only=ON")
    db.execute("PRAGMA trusted_schema=OFF")
    return closing(db)


def read_lobster(s, row, clean):
    batches = []
    with lobster(Path(row["target"]) / "lobsterai.sqlite") as db:
        for (session,) in db.execute(
            "SELECT id FROM cowork_sessions WHERE cwd=? ORDER BY updated_at DESC LIMIT 2000",
            (row["cwd"],),
        ):
            stream = digest(session)
            mark, state = cursor(s, row["id"], stream)
            rows = db.execute(
                "SELECT rowid,type,substr(content,1,20000),created_at,metadata FROM cowork_messages WHERE session_id=? AND rowid>? AND type IN ('user','assistant') ORDER BY rowid LIMIT 512",
                (session, int(mark or 0)),
            ).fetchall()
            if not rows:
                continue
            events = [
                (r[1], r[2], r[3])
                for r in rows
                if not any(
                    tx.read_json(r[4] or "{}").get(k)
                    for k in ("isThinking", "isSubagent", "isToolResult")
                )
            ]
            batches.append(
                (stream, str(rows[-1][0]), state, consume(events, state, clean))
            )
            if len(batches) >= 16:
                break
    return batches, False


def executable():
    name = "codearts.exe" if host.WINDOWS else "codearts"
    folders = [
        Path.home() / ".local/bin",
        Path.home() / ".codearts/bin",
        Path.home() / ".codearts/cli/bin",
    ]
    if not host.WINDOWS:
        folders.extend([Path("/usr/local/bin"), Path("/opt/homebrew/bin")])
    folders.extend(
        Path(p)
        for p in os.environ.get("PATH", "").split(os.pathsep)
        if p and Path(p).is_absolute()
    )
    for folder in folders:
        file = folder / name
        if file.is_file() and os.access(file, os.X_OK):
            return str(file)
    raise FileNotFoundError()


def cli(cwd, *args):
    p = subprocess.run(
        [executable(), *args],
        cwd=cwd,
        timeout=10,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        creationflags=0x08000000 if host.WINDOWS else 0,
    )
    if p.returncode or len(p.stdout) > 32 * 1024 * 1024:
        raise ValueError()
    return p.stdout.decode("utf-8")


def codearts(s, row, clean):
    cwd = row["cwd"]
    try:
        data = json.loads(cli(cwd, "session", "list", "--format", "json"))
        sessions = data if isinstance(data, list) else data.get("sessions", [])
        if not isinstance(sessions, list):
            raise ValueError()
    except ValueError:
        sessions = [
            {"id": x} for x in re.findall(r"\bses_[\w-]+", cli(cwd, "session", "list"))
        ]
    batches = []
    offset, _ = cursor(s, row["id"], "position")
    start = int(offset or 0) % max(1, len(sessions))
    scanned = 0
    for x in sessions[start:] + sessions[:start]:
        scanned += 1
        if not isinstance(x, dict):
            continue
        ident = x.get("id") or x.get("sessionID")
        if not isinstance(ident, str) or not re.fullmatch(
            "[a-zA-Z0-9_][a-zA-Z0-9_-]{0,127}", ident
        ):
            continue
        if x.get("directory") and host.project(x["directory"]) != host.project(cwd):
            continue
        stream = digest(ident)
        updated = str(tx.obj(x.get("time")).get("updated") or x.get("updated_at") or "")
        mark, _ = cursor(s, row["id"], stream)
        if updated and mark == updated:
            continue
        if x.get("parentID"):
            continue
        exported = json.loads(cli(cwd, "export", ident))
        info = tx.obj(exported.get("info"))
        if host.project(
            info.get("directory") or exported.get("directory") or x.get("directory")
        ) != host.project(cwd):
            continue
        if info.get("parentID") or info.get("id", ident) != ident:
            continue
        events = []
        if not isinstance(exported.get("messages"), list):
            raise ValueError()
        for m in exported["messages"]:
            meta = tx.obj(m.get("info")) or m
            if meta.get("error"):
                events.append(("reset", "", None))
                continue
            if meta.get("finish") == "tool-calls":
                continue
            events.append(
                (
                    meta.get("role"),
                    tx.parts(m.get("parts", m.get("content"))),
                    tx.obj(meta.get("time")).get("created"),
                )
            )
        batches.append((stream, updated, {}, consume(events, {}, clean)))
        if len(batches) >= 5:
            break
    batches.append(("position", str((start + scanned) % max(1, len(sessions))), {}, []))
    return batches, scanned < len(sessions)


def poll(s, clean, force=False):
    if s.get("paused") == "1":
        return
    for row in s.db.execute(
        "SELECT l.* FROM source_link l JOIN scope ON scope.id=l.id WHERE l.tool IN (SELECT value FROM json_each(?))",
        (json.dumps([LOB, tx.ARTS, *tx.API]),),
    ).fetchall():
        now = int(time.time())
        if not force and now - row["checked"] < (
            20 if row["tool"] == LOB or row["status"] == "继续同步" else 120
        ):
            continue
        try:
            fn = {LOB: read_lobster, tx.ARTS: codearts}.get(row["tool"], online)
            batches, more = fn(s, row, clean)
            result = "继续同步" if more else "已检查"
        except (
            OSError,
            ValueError,
            TypeError,
            KeyError,
            AttributeError,
            sqlite3.Error,
            subprocess.SubprocessError,
            http.client.HTTPException,
        ):
            result = "同步失败，请核对来源和授权"
            batches = []
        with s.db:
            s.db.execute("BEGIN IMMEDIATE")
            if not active(s) or s.get("paused") == "1":
                return
            if not s.db.execute(
                "SELECT 1 FROM source_link l JOIN scope ON scope.id=l.id WHERE l.id=? AND l.checked=? AND l.wrapped IS ?",
                (row["id"], row["checked"], row["wrapped"]),
            ).fetchone():
                continue
            for stream, mark, state, pairs in batches:
                push(s, row["id"], stream, pairs)
                save_cursor(s, row["id"], stream, mark, state)
            s.db.execute(
                "UPDATE source_link SET status=?,checked=? WHERE id=?",
                (result, now, row["id"]),
            )


MARK = "pengtou-trae-v1"


def configure_trae(home, enable):
    import assist

    path = home / ".trae-cn/hooks.json"
    if path.is_symlink() or path.parent.is_symlink():
        raise ValueError()
    prior = path.read_bytes() if path.exists() else None
    if not prior and not enable:
        return
    data = json.loads(prior or b"{}", object_pairs_hook=assist.one_key)
    if not isinstance(data, dict) or (enable and data.get("disableAllHooks")):
        raise ValueError()
    hooks = data.setdefault("hooks", {})
    if not isinstance(hooks, dict):
        raise ValueError()
    for name in ("UserPromptSubmit", "Stop"):
        items = hooks.get(name, [])
        if not isinstance(items, list):
            raise ValueError()
        keep = []
        for item in items:
            commands = tx.obj(item).get("hooks")
            if not isinstance(commands, list):
                raise ValueError()
            commands = [
                c
                for c in commands
                if not (
                    "source_links.py" in str(tx.obj(c).get("command"))
                    and MARK in str(tx.obj(c).get("command"))
                )
            ]
            if commands:
                keep.append(dict(item, hooks=commands))
        if enable:
            keep.append(
                {
                    "hooks": [
                        {
                            "type": "command",
                            "command": assist.command("TRAE", __file__, MARK),
                            "timeout": 6,
                        }
                    ]
                }
            )
        if keep:
            hooks[name] = keep
        else:
            hooks.pop(name, None)
    if not hooks:
        data.pop("hooks", None)
    assist.replace(
        path,
        prior,
        (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()
        if data
        else None,
    )


def hook_change(s, home, enable):
    if getattr(s, "identity", None):
        if enable:
            s.db.execute(
                "INSERT OR IGNORE INTO registry.binding VALUES(?,?)",
                ("trae-hook:" + s.binding_uid, s.binding_uid),
            )
        elif s.db.execute(
            "SELECT 1 FROM registry.binding WHERE sid LIKE 'trae-hook:%'"
        ).fetchone():
            return
    try:
        configure_trae(home, enable)
    except (ValueError, OSError, TypeError) as exc:
        raise engine.DriverError(
            "无法安全修改 TRAE 的 hooks.json，请检查格式和权限。"
        ) from exc


def receive(s, event, clean):
    cwd = host.project(event.get("cwd"))
    ident = event.get("session_id")
    kind = event.get("hook_event_name")
    if (
        not cwd
        or not isinstance(ident, str)
        or not ident
        or kind not in ("UserPromptSubmit", "Stop")
    ):
        return
    with s.db:
        s.db.execute("BEGIN IMMEDIATE")
        now = int(time.time())
        if (
            not active(s)
            or s.get("paused") == "1"
            or not 0 <= now - int(s.get("checked") or 0) < 65
        ):
            return
        row = s.db.execute(
            "SELECT id FROM scope WHERE tool=? AND cwd=?", (tx.TRAE, cwd)
        ).fetchone()
        if not row:
            return
        sid = row[0]
        stream = digest(ident)
        mark, state = cursor(s, sid, stream)
        if kind == "UserPromptSubmit":
            consume([("user", event.get("prompt"), now)], state, clean)
            save_cursor(s, sid, stream, str(now), state)
        else:
            s.db.execute(
                "DELETE FROM source_cursor WHERE sid=? AND stream=?", (sid, stream)
            )
            if (
                not state
                or now - int(mark) > 7200
                or event.get("error")
                or event.get("stop_reason")
                in ("abort", "cancelled", "error", "interrupted")
            ):
                return
            pairs = consume(
                [("assistant", event.get("last_assistant_message"), now)], state, clean
            )
            push(s, sid, stream, pairs)
            if pairs:
                s.db.execute(
                    "UPDATE source_link SET checked=?,status='已检查' WHERE id=?",
                    (now, sid),
                )


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["TRAE", MARK]:
            import accounts, local

            event = tx.read_json(sys.stdin.buffer.read(2**21))
            folder, identity = accounts.route(local.PRIVATE, {"op": "tick"})
            folders = [folder]
            if identity:
                import account_library

                folders.append(account_library.path(local.PRIVATE, identity))
            for folder in folders:
                if not (folder / "memory.sqlite3").exists():
                    continue
                s = local.Store(folder)
                with closing(s.db):
                    s.db.execute("PRAGMA busy_timeout=1500")
                    accounts.setup_sources(s, local.PRIVATE, identity)
                    import source_policy

                    source_policy.attach(s)
                    source_policy.check(s, [tx.TRAE])
                    receive(s, event, local.clean)
    except Exception:
        # Never block the IDE or expose transcripts on stdout/stderr.
        pass
    print("{}")
