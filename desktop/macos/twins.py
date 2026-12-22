"""Private, per-space twin profiles. Offline sharing is handled separately in offline_reply.py."""

import hashlib
import json
import time
import re
import secrets
import unicodedata

from engine import DriverError

KEY = "twins:v1"
DEFAULT_LIMIT = 1000
DEFAULT = {
    "dailyReplyLimit": DEFAULT_LIMIT,
    "id": "default",
    "rev": "initial",
    "name": "工作分身",
    "role": "",
    "style": "",
    "mode": "shared",
    "sources": [],
    "notes": "",
}


def require(check, message="分身已变更，请重新选择。"):
    if not check:
        raise DriverError(message)


def read(store):
    state = (
        json.loads(store.get(KEY))
        if store.get(KEY)
        else {"active": "default", "items": [dict(DEFAULT)]}
    )

    for item in state["items"]:
        item.setdefault("dailyReplyLimit", DEFAULT_LIMIT)
    return state


def reply_limit(req, item):
    limit = req.get("dailyReplyLimit", (item or DEFAULT)["dailyReplyLimit"])
    require(type(limit) is int and 0 <= limit <= 999999999, "每日回复上限请填写 0 至 999999999 的整数。")
    return limit


def write(store, state):
    store.put(KEY, json.dumps(state, ensure_ascii=False))


def resolve(store, ref):
    require(isinstance(ref, dict))
    item = next((v for v in read(store)["items"] if v["id"] == ref.get("id")), None)
    require(item and item["rev"] == ref.get("rev"))
    return item


def allowed(item, ids):
    if item and item["mode"] == "private":
        require(
            isinstance(ids, list) and all(i in item["sources"] for i in ids),
            "请只选择该分身已授权的项目。",
        )


def invalidate(store, removed):
    if not removed or not store.get(KEY):
        return
    state = read(store)
    for p in state["items"]:
        if removed.intersection(p["sources"]):
            p["sources"] = [i for i in p["sources"] if i not in removed]
            previous = p["rev"]
            p["rev"] = secrets.token_hex(12)
            # Saving project removals inside the wizard also updates this
            # profile. Advance only that exact editor's revision atomically.
            if getattr(store, "identity", None) and not store.shared:
                store.db.execute(
                    """UPDATE registry.guide_edit SET target=json_set(target,'$.rev',?)
                    WHERE uid=? AND json_extract(target,'$.id')=? AND json_extract(target,'$.rev')=?""",
                    (p["rev"], store.identity[0], p["id"], previous),
                )
            store.db.execute("DELETE FROM mind_grant WHERE twin=?", (p["id"],))
    write(store, state)


def pristine(store):
    return (
        not store.get(KEY)
        and not store.db.execute("SELECT 1 FROM mind_grant").fetchone()
        and not store.db.execute(
            "SELECT 1 FROM prefs WHERE k LIKE 'imTwin:%' OR k LIKE 'mindCapture:%'"
        ).fetchone()
    )


def save_uploads(store, saved, uploads):
    """Commit files with the twin so cancellation cannot write to the default twin."""
    import mind, skill_pack

    require(isinstance(uploads, list) and len(uploads) <= 16, "一次最多添加 16 份资料。")
    total = 0
    tid = saved["id"]
    for upload in uploads:
        require(isinstance(upload, dict))
        kind, name, body = (upload.get(k) for k in ("kind", "name", "body"))
        require(
            kind in ("memory", "skill")
            and isinstance(name, str) and name.isprintable() and 0 < len(name.strip()) <= 60
            and isinstance(body, str) and body.strip()
            and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069\ud800-\udfff]", body),
            "请检查资料名称和文本内容。",
        )
        name, body = name.strip(), body.strip()
        size = len(body.encode())
        total += size
        require(size <= 32768 and total <= 131072, "每份资料不超过 32 KB，合计不超过 128 KB。")
        version = hashlib.sha256(body.encode()).hexdigest()
        if kind == "memory":
            for offset in range(0, len(body), 1000):
                chunk = body[offset:offset + 1000].strip()
                if chunk:
                    mind.record(store, tid, "manual", f"file:{version}:{offset}", name, chunk, "note")
            continue
        require(not body.startswith(skill_pack.MAGIC), "仅支持 Markdown 技能说明。")
        skills = saved.setdefault("sharedSkills", [])
        require(not any(x["name"] == name for x in skills), "技能已存在，请修改名称或先移除原技能。")
        ident = secrets.token_hex(32)
        store.db.execute(
            "INSERT INTO twin_skill VALUES(?,?,?,?,?,?)",
            (ident, tid, name, version, body, int(time.time())),
        )
        skills.append(dict(id=ident, tool="manual", name=name))


def has_material(store, req):
    """An account or an import route alone is not an imported resource."""
    import account_library, mcp_library, skill_sources
    from contextlib import closing
    import sqlite3

    if any(x.get("kind") in ("memory", "skill") and x.get("body", "").strip()
           for x in req.get("uploads", [])):
        return True
    if req.get("sharedSkillIds"):
        try:
            if skill_sources.resolve_shared(store, req["sharedSkillIds"]):
                return True
        except DriverError:
            pass

    def has_projects(db, shared):
        tools = {x["tool"] for x in req.get("imports", []) if x["shared"] is shared}
        if tools and any(tool in tools for (tool,) in db.execute("SELECT DISTINCT tool FROM public_scope")):
            return True
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mcp_entry'").fetchone():
            clients = {mcp_library.CLIENTS.get(tool) for tool in tools}
            ids = set() if shared else set(req.get("manualPluginIds", []))
            return any(ident in ids or client in clients for ident, client in
                       db.execute("SELECT id,client FROM mcp_entry"))
        return False

    if has_projects(store.db, False):
        return True
    if getattr(store, "identity", None) and any(x["shared"] for x in req.get("imports", [])):
        path = account_library.path(store.folder.parent.parent, store.identity) / "memory.sqlite3"
        if path.is_file():
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
                return has_projects(db, True)
    return False


def missing_setup(store, req):
    import connections
    missing = []
    if not has_material(store, req):
        missing.append(3)
    try:
        choice = req.get("connection")
        require(choice and connections.find(store, choice).get("model"))
        connections.check_order(store, choice, req.get("fallbacks", []))
    except DriverError:
        missing.append(4)
    if not (req.get("name") or "").strip():
        missing.append(5)
    return missing


def change(store, req):
    import mind, source_links

    with store.db:
        store.db.execute("BEGIN IMMEDIATE")
        require(source_links.active(store))
        state = read(store)
        items = state["items"]
        op = req.get("action")
        item = resolve(store, req["ref"]) if req.get("ref") is not None else None
        if op == "appendSkill":
            # An additive Markdown-only skill changes neither the driver's
            # identity nor existing grants. Do not invalidate the running task.
            require(item and req.get("confirmed") is True)
            save_uploads(store, items[items.index(item)], [
                dict(kind="skill", name=req.get("name"), body=req.get("body"))
            ])
        elif op == "replyLimit":
            require(item and "dailyReplyLimit" in req)
            # A quota change must not disconnect existing IM or memory grants.
            items[items.index(item)]["dailyReplyLimit"] = reply_limit(req, item)
        elif op == "activate":
            require(item)
            state["active"] = item["id"]
        elif op == "assign":
            import connections

            require(item)
            key = req.get("connection")
            require(isinstance(key, str))
            backups = connections.check_order(
                store, key, req.get("fallbacks", []), verify=True
            )
            if not key:
                store.binding(None)
            if key != item.get("connection", "") or backups != item.get(
                "fallbacks", []
            ):
                mind.invalidate(store, item["id"])
                items[items.index(item)] = {
                    **item,
                    "connection": key,
                    "fallbacks": backups,
                    "rev": secrets.token_hex(12),
                }
        elif op == "readSpace":
            require(item and type(req.get("enabled")) is bool)
            item = next(x for x in items if x["id"] == item["id"])
            item["mode"] = "shared" if req["enabled"] else "private"
            item["rev"] = secrets.token_hex(12)
            store.db.execute(
                "UPDATE mind_grant SET rev=? WHERE twin=?", (item["rev"], item["id"])
            )
        elif op == "delete":
            require(item)
            mind.invalidate(store, item["id"], delete=True)
            store.db.execute("DELETE FROM twin_skill WHERE twin=?", (item["id"],))
            if store.db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='task_progress'"
            ).fetchone():
                store.db.execute(
                    "DELETE FROM task_progress WHERE twin=?", (item["id"],)
                )
            items.remove(item)
            if item["id"] == state["active"]:
                state["active"] = items[0]["id"] if items else None
        else:
            require(op in ("save", "setup", "editSetup"))
            if op == "setup":
                missing = missing_setup(store, req)
                require(3 not in missing, "第 3 步接入资料，请上传资料或从 AI 账号导入。")
                require(4 not in missing, "第 4 步选择模型，请为分身选择模型。")
                require(5 not in missing, "第 5 步创建分身，请填写分身名称。")
            editing = op == "editSetup"
            if editing:
                require(item is not None)
            if op in ("setup", "editSetup"):
                # The wizard may initialize the placeholder, never overwrite an
                # edited profile or revoke an already authorized automation.
                require(editing or item is None or pristine(store))
                choice = req.get("connection", "")
                require(isinstance(choice, str))
                import connections

                backups = connections.check_order(
                    store,
                    choice,
                    req.get("fallbacks", []),
                    verify=editing
                    and (
                        choice != item.get("connection", "")
                        or req.get("fallbacks", []) != item.get("fallbacks", [])
                    ),
                )

            def text(key, limit):
                value = req.get(key, "")
                require(
                    isinstance(value, str)
                    and len(value) <= limit
                    and not re.search(
                        r"[\x00-\x08\x0b-\x1f\x7f\ud800-\udfff\u202a-\u202e\u2066-\u2069]",
                        value,
                    ),
                    "请检查分身名称和内容长度。",
                )
                return value.strip()

            name = unicodedata.normalize("NFC", text("name", 20))
            require(
                name and name.isprintable() and len(name.encode("utf-16-le")) <= 40,
                "请检查分身名称和内容长度。",
            )
            require(
                all(
                    name.casefold() != p["name"].casefold() or p == item for p in items
                ),
                "这个分身名称已使用。",
            )
            mode = req.get("mode")
            require(mode in ("private", "shared"))
            scoped = mode == "private"
            ids = req.get("sources", []) if scoped else []
            known = {x[0] for x in store.db.execute("SELECT id FROM public_scope")}
            require(
                isinstance(ids, list)
                and all(isinstance(i, str) and i in known for i in ids),
                "项目已变化，请重新选择。",
            )
            saved = dict(
                id=item["id"] if item else secrets.token_hex(12),
                rev=secrets.token_hex(12),
                name=name,
                dailyReplyLimit=reply_limit(req, item),
                role=text("role", 120),
                style=text("style", 80),
                mode=mode,
                sources=list(dict.fromkeys(ids)),
                notes=text("notes", 2000) if scoped else (item or {}).get("notes", ""),
            )
            if op in ("setup", "editSetup") and "imports" in req:
                imports = req["imports"]
                require(isinstance(imports, list) and len(imports) <= 40)
                saved["imports"] = []
                for row in imports:
                    require(
                        isinstance(row, dict)
                        and isinstance(row.get("tool"), str)
                        and 0 < len(row["tool"]) <= 100
                        and isinstance(row.get("stamp", ""), str)
                        and len(row.get("stamp", "")) <= 64
                        and type(row.get("shared")) is bool
                    )
                    saved["imports"].append(
                        dict(
                            tool=row["tool"],
                            stamp=row.get("stamp", ""),
                            shared=row["shared"],
                        )
                    )
                require(len({x["tool"] for x in saved["imports"]}) == len(imports))
                import account_library

                saved["sharedMemory"] = account_library.shared_projects(store, saved["imports"])
            if op in ("setup", "editSetup") and "sharedSkillIds" in req:
                import skill_sources

                saved["sharedSkills"] = skill_sources.resolve_shared(
                    store, req["sharedSkillIds"], item
                )
                store.db.execute(
                    "DELETE FROM twin_skill WHERE twin=? AND id NOT IN (SELECT value FROM json_each(?))",
                    (saved["id"], json.dumps(req["sharedSkillIds"])),
                )
            if op in ("setup", "editSetup") and "manualPluginIds" in req:
                ids = req["manualPluginIds"]
                require(isinstance(ids, list) and len(ids) <= 256 and all(type(x) is int for x in ids))
                saved["manualPlugins"] = []
                if ids:
                    require(store.db.execute("SELECT 1 FROM sqlite_master WHERE name='mcp_entry'").fetchone())
                    saved["manualPlugins"] = [dict(row) for row in store.db.execute(
                        "SELECT id,client,server,tool,label FROM mcp_entry WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id",
                        (json.dumps(ids),),
                    )]
                    require(len(saved["manualPlugins"]) == len(ids), "插件登记已变化，请移除失效项后重新添加。")
            if op in ("setup", "editSetup") and "disabledActions" in req:
                blocked = req["disabledActions"]
                require(
                    isinstance(blocked, list)
                    and len(blocked) <= 4096
                    and all(
                        isinstance(x, list)
                        and len(x) == 4
                        and type(x[0]) is bool
                        and all(isinstance(y, str) and len(y) <= 256 for y in x[1:])
                        for x in blocked
                    )
                )
                saved["disabledActions"] = blocked
            if op in ("setup", "editSetup") and choice:
                saved["connection"] = choice
                saved["fallbacks"] = backups
            if item:
                for field in ("imports", "disabledActions", "sharedSkills", "sharedMemory", "manualPlugins"):
                    if field in item and field not in saved:
                        saved[field] = item[field]
                if not editing and item.get("connection"):
                    saved["connection"] = item["connection"]
                    saved["fallbacks"] = item.get("fallbacks", [])
                # An unchanged edit must not withdraw automatic merge consent.
                keys = (
                    "name",
                    "role",
                    "style",
                    "mode",
                    "sources",
                    "notes",
                    "connection",
                    "fallbacks",
                )
                if (
                    editing
                    and all(saved.get(k, []) == item.get(k, []) for k in keys)
                    and not req.get("uploads")
                    and saved.get("manualPlugins", []) == item.get("manualPlugins", [])
                    and saved.get("sharedSkills", []) == item.get("sharedSkills", [])
                    and saved.get("disabledActions", [])
                    == item.get("disabledActions", [])
                ):
                    saved["rev"] = item["rev"]
                else:
                    mind.invalidate(store, item["id"])
                if name != item["name"]:
                    store.put("twinRenamed:" + item["id"], time.time_ns() // 1000000)
                items[items.index(item)] = saved
            else:
                items.append(saved)
            if not item or op == "setup":
                state["active"] = saved["id"]
            if op in ("setup", "editSetup"):
                save_uploads(store, saved, req.get("uploads", []))
                tools = {x["tool"] for x in saved.get("imports", []) if not x["shared"]}
                store.db.executemany(
                    """UPDATE mind_origin SET twin=? WHERE twin=''
                       AND sid IN (SELECT id FROM public_scope WHERE tool=?)""",
                    [(saved["id"], tool) for tool in tools],
                )
        write(store, state)
        mind.bump(store)


def context(item):
    if not item:
        return {}
    return (
        {"职责": item["role"], "表达风格": item["style"]}
        if item["role"] or item["style"]
        else {}
    )


def bind(store, cid, tag, item):
    store.put(
        "imTwin:" + cid,
        json.dumps({"marker": tag[-1], "id": item["id"], "rev": item["rev"]}),
    )


def granted(store, cid, tag):
    state = json.loads(store.get("imTwin:" + cid, "null"))
    if state and state["marker"] == tag[-1]:
        return resolve(store, state)
    return None
