"""Opt-in, local-only mirrors of known user-level Skill directories."""

from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import stat
import sqlite3
import time
import unicodedata

import accounts
import skill_pack as packs

SCHEMA = """
CREATE TABLE IF NOT EXISTS app_skill(
 tool TEXT NOT NULL,name TEXT NOT NULL,version TEXT NOT NULL,signature TEXT NOT NULL,
 changed INTEGER NOT NULL, PRIMARY KEY(tool,name));
CREATE TABLE IF NOT EXISTS app_blob(version TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS twin_skill(
 id TEXT PRIMARY KEY,twin TEXT NOT NULL,name TEXT NOT NULL,version TEXT NOT NULL,
 body TEXT NOT NULL,changed INTEGER NOT NULL,UNIQUE(twin,name));
"""
ERRORS = (OSError, ValueError, RuntimeError)


def enabled(s):
    return (
        getattr(s, "identity", None)
        and s.db.execute(
            "SELECT 1 FROM registry.skill_sources WHERE uid=? UNION ALL SELECT 1 FROM skill_project LIMIT 1",
            (getattr(s, "binding_uid", s.identity[0]),),
        ).fetchone()
    )


def active(s):
    return s.db.execute(
        "SELECT 1 FROM registry.active WHERE uid=? AND epoch=? AND until_at>?",
        (*s.identity, accounts.stamp()),
    ).fetchone()


def count(s):
    return s.db.execute("SELECT count(*) FROM app_blob").fetchone()[0]


def clear(s):
    if getattr(s, "identity", None):
        s.db.execute(
            "DELETE FROM registry.skill_sources WHERE uid=?",
            (getattr(s, "binding_uid", s.identity[0]),),
        )
    s.db.execute("DELETE FROM prefs WHERE k LIKE 'skillPicks:%' OR k LIKE 'skillConsent:%'")
    s.db.execute("DELETE FROM prefs WHERE k='doubaoSkillOwner'")
    s.db.execute("DELETE FROM skill_sync")
    s.db.execute("DELETE FROM skill_project")
    s.db.execute("DELETE FROM app_skill")
    s.db.execute("DELETE FROM app_blob")


def prune(s):
    s.db.execute(
        "DELETE FROM app_blob WHERE version NOT IN (SELECT version FROM app_skill)"
    )


def origin(folder):
    path = unicodedata.normalize("NFC", str(folder)).casefold()
    return "app:" + hashlib.sha256(path.encode()).hexdigest()


def install(a, value, targets):
    # Serialize with scans: a personal install must not be absorbed by a work mirror.
    with closing(a.db()) as db:
        db.execute("BEGIN IMMEDIATE")
        results = packs.install(value, targets)
        for row in results:
            if row["ok"]:
                db.execute(
                    "INSERT OR REPLACE INTO skill_origin VALUES(?,?)",
                    (origin(row["path"]), "personal:" + a.uid),
                )
        db.commit()
        return results


def owner_for(a):
    return (
        "work:" + a.current["tenant"]
        if a.current.get("tenant")
        else "personal:" + a.uid
    )


# The slash cannot occur in a folder name. Preserve legacy keys and library IDs.
PERSONAL = "personal/"
PERSONAL_PREF = "skillPicks:codexPersonal"


def bare_name(key):
    return key.removeprefix(PERSONAL)


def folder_groups(tool):
    yield "", tool
    if tool == "doubao":
        yield PERSONAL, "doubaoPersonal"
    if tool == "codex":
        yield PERSONAL, "codexPersonal"


def skill_folders(tool):
    return [(prefix + name, ident) for prefix, root in folder_groups(tool)
            for name, ident in root_folders(root)]


def display_names(choices):
    # Read only the optional UI label, never SKILL.md, scripts or prompt fields.
    result = {}
    for key in choices:
        try:
            name = bare_name(key)
            packs.component(name)
            root = directory("codexPersonal" if key.startswith(PERSONAL) else "codex")
            folder = root / name
            for part in (folder, folder / "agents"):
                packs.check(stat.S_ISDIR(packs.regular(part).st_mode))
            path = folder / "agents/openai.yaml"
            packs.check(stat.S_ISREG(packs.regular(path).st_mode))
            with path.open("rb") as f:
                text = f.read(8192).decode("utf-8", errors="ignore")
            match = re.search(r"(?m)^[ \t]+display_name:[ \t]*([^\r\n]{1,100})$", text)
            if match:
                label = match[1].strip().strip("\"'")
                if re.fullmatch(r"[\w ·（）()&，、+.-]{1,80}", label) and label != name:
                    result[key] = label
        except ERRORS:
            continue
    return result


def root_folders(tool):
    """List direct folder names only. Do not open Skill files before opt-in."""
    result = []
    try:
        children = sorted(directory(tool).iterdir(), key=lambda p: p.name.casefold())
    except ERRORS:
        return []
    catalog = None
    if tool == "doubao":
        import doubao
        catalog = doubao.skill_catalog()
    for folder in children:
        name = folder.name
        if catalog is not None and name not in catalog:
            continue
        if (
            name.startswith(".")
            or len(name) > 100
            or (tool == "claude" and name.casefold() == "synced")
        ):
            continue
        try:
            packs.component(name)
            if not stat.S_ISDIR(packs.regular(folder).st_mode) or not stat.S_ISREG(
                packs.regular(folder / "SKILL.md").st_mode
            ):
                continue
        except ERRORS:
            continue
        result.append((name, origin(folder)))
    return result


def folder_access(s, folder, owner):
    lock = s.db.execute(
        "SELECT tenant FROM registry.skill_origin WHERE folder=?", (folder,)
    ).fetchone()
    if not lock or lock[0] in (owner, "legacy:" + owner):
        return "allowed"
    # Legacy versions marked ordinary files and installed copies alike.
    # Upgrading alone must not expand any existing background subscription.
    return "confirm" if lock[0].startswith("legacy:") else "protected"


def candidates(s, tool, owner, folders=None):
    folders = skill_folders(tool) if folders is None else folders
    result = {}
    for name, folder in folders:
        access = folder_access(s, folder, owner)
        if access != "protected":
            result[name] = access
    return result


def manual_items(s, requested, *, excerpts=False, package=False):
    """A manually supplied Markdown skill has guidance only, never executable files."""
    if not requested or getattr(s, "shared", False):
        return []
    items = []
    for row in s.db.execute(
        "SELECT * FROM twin_skill WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name",
        (json.dumps(sorted(requested)),),
    ):
        body = row["body"]
        if hashlib.sha256(body.encode()).hexdigest() != row["version"]:
            continue
        item = dict(id=row["id"], name=row["name"], tool="manual")
        if package:
            item.update(version=row["version"], files={"SKILL.md": ("f", body.encode())})
        elif excerpts:
            item = dict(
                id="skill-" + row["id"], skill=True, source="手动上传",
                project="分身技能", q=row["name"], a=body[:2400],
                truncated=len(body) > 2400, version=row["version"],
                stamp=time.strftime("%Y-%m-%d", time.localtime(row["changed"])), session="",
            )
        items.append(item)
    return items


def shared_items(s, tool=None, requested=None, *, excerpts=False, package=False):
    """Resolve linked guidance from local uploads and this login's live mirrors."""
    import account_library

    local = manual_items(s, requested, excerpts=excerpts, package=package) if not tool else []
    if not getattr(s, "identity", None):
        return local
    if not active(s):
        return []
    directory = account_library.path(s.folder.parent.parent, s.identity)
    uid = "shared:" + directory.name
    enabled_tools = {
        r[0]
        for r in s.db.execute(
            "SELECT tool FROM registry.skill_sources WHERE uid=?", (uid,)
        )
        if r[0] in packs.SOURCES and (tool is None or tool == r[0])
    }
    items = library_rows(
        directory, enabled_tools, requested, excerpts=excerpts, package=package,
        projects=tool in (None, "codex")
    )
    accounts.require(active(s), "changed")
    return items + local


def library_id(uid, client, name):
    return hashlib.sha256(json.dumps([uid, client, name]).encode()).hexdigest()


def library_rows(directory, enabled_tools, requested, *, excerpts=False, package=False, projects=True):
    uid = "shared:" + directory.name
    path = directory / "memory.sqlite3"
    if not path.is_file() or (not enabled_tools and not projects):
        return []
    items = []
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        rows = []
        if enabled_tools:
            rows.extend(db.execute(
                """SELECT tool,name,version,changed,NULL,NULL FROM app_skill JOIN app_blob USING(version)
                WHERE tool IN (SELECT value FROM json_each(?)) ORDER BY tool,name COLLATE NOCASE""",
                (json.dumps(sorted(enabled_tools)),),
            ))
        if projects and db.execute("SELECT 1 FROM sqlite_master WHERE name='skill_project'").fetchone():
            rows.extend(db.execute(
                """SELECT 'codex',name,version,changed,sid,cwd FROM skill_sync
                JOIN skill_project USING(sid) JOIN skill_full USING(sid,name)
                WHERE error='' ORDER BY cwd,name COLLATE NOCASE"""
            ))
        for client, name, version, changed, sid, cwd in rows:
            ident = library_id(uid, client, sid + "/" + name if sid else name)
            if requested is not None and ident not in requested:
                continue
            item = dict(id=ident, tool=client, name=bare_name(name))
            if not excerpts and not package:
                if sid and requested is None:
                    item["cwd"] = cwd
                items.append(item)
                continue
            if sid:
                row = db.execute(
                    "SELECT body FROM skill_sync WHERE sid=? AND name=? AND version=?",
                    (sid, name, version),
                ).fetchone()
            else:
                row = db.execute(
                    "SELECT body FROM app_blob WHERE version=?", (version,)
                ).fetchone()
            if not row or hashlib.sha256(row[0].encode()).hexdigest() != version:
                continue
            try:
                files = packs.decode(row[0], doubao=client == "doubao")
                if package:
                    items.append(dict(**item, version=version, files=files,
                                      personal=name.startswith(PERSONAL)))
                    continue
                text = files["SKILL.md"][1].decode().strip()
            except (ValueError, KeyError, TypeError):
                continue
            if not text:
                continue
            # Only the previewed guidance reaches the model. Attachments,
            # scripts and metadata from the package are never passed on.
            items.append(
                dict(
                    id="skill-" + ident,
                    skill=True,
                    source="共享技能",
                    project=packs.SOURCES[client][0],
                    q=bare_name(name),
                    a=text[:2400],
                    truncated=len(text) > 2400,
                    version=version,
                    stamp=time.strftime("%Y-%m-%d", time.localtime(changed)),
                    session="",
                )
            )
    return items


def save_guide_links(a, db, route, ids):
    """Persist display metadata for resume. The twin save revalidates access."""
    import account_library

    accounts.require(
        isinstance(ids, list) and all(isinstance(i, str) and len(i) == 64 for i in ids)
    )
    items = []
    if ids:
        directory = account_library.path(a.base, (a.uid, a.epoch))
        allowed = {
            r[0]
            for r in db.execute(
                "SELECT tool FROM skill_sources WHERE uid=?",
                ("shared:" + directory.name,),
            )
            if r[0] in packs.SOURCES
        }
        items = library_rows(directory, allowed, set(ids))
    for row in route:
        row["sharedSkills"] = [
            item for item in items if item["tool"] == row.get("skill")
        ]


def resolve_shared(s, ids, twin=None):
    import engine

    if (
        not isinstance(ids, list)
        or not all(isinstance(x, str) and len(x) == 64 for x in ids)
        or len(set(ids)) != len(ids)
    ):
        raise engine.DriverError("请重新选择共享技能。")
    if not ids:
        return []
    items = shared_items(s, requested=set(ids))
    owned = {x["id"] for x in (twin or {}).get("sharedSkills", []) if x["tool"] == "manual"}
    if len(items) != len(ids) or any(x["tool"] == "manual" and x["id"] not in owned for x in items):
        raise engine.DriverError("共享技能已变更，请刷新并重新选择。")
    by_id = {x["id"]: x for x in items}
    return [by_id[i] for i in ids]


def preview(a, s, data, tool, *, folders=None, project_owner=None):
    accounts.require(isinstance(tool, str) and tool in packs.SOURCES, "skillSource")
    target = next(x for x in data["sources"] if x["id"] == tool)
    if tool == "codex":
        import codex_source, engine, skill_sync

        if project_owner is None and s.db.execute("SELECT 1 FROM cx_origins LIMIT 1").fetchone():
            try:
                project_owner = codex_source.current()[0]["id"]
            except engine.DriverError as exc:
                target["projectError"] = str(exc)
        if project_owner:
            target["projectOwner"] = project_owner
            target["projects"] = skill_sync.project_choices(a, s, project_owner)
    shared = getattr(s, "shared", False)
    linked = target["inSharedLibrary"] or (shared and target["selected"])
    # A project may be linked without subscribing to the Codex user folder.
    if linked or tool == "codex":
        items = shared_items(s, tool)
        if items or linked:
            target["librarySkills"] = items
        if items and not shared:
            target["inSharedLibrary"] = True
    choices = candidates(s, tool, owner_for(a), folders)
    confirmed = s.get("skillConsent:" + tool) == "1"
    pending = {name for name, access in choices.items() if access == "confirm" and not confirmed}
    if pending:
        target["needsConsent"] = sorted(pending)
    if tool == "doubao":
        import doubao
        catalog = doubao.skill_catalog() or {}
        target["storeSkills"] = [key for key in choices if catalog.get(key) == "store"]
    if tool == "codex":
        target["displayNames"] = display_names(choices)
    for prefix, root in folder_groups(tool):
        names = [key for key in choices if key.startswith(PERSONAL) == bool(prefix)]
        picks = json.loads(s.get("skillPicks:" + root, "[]" if prefix else "null")) if target["selected"] else []
        if pending.intersection(names):
            picks = [x for x in (names if picks is None else picks) if x not in pending]
        if prefix:
            target["personal"] = dict(path=target["personalPath"], choices=names, picks=picks)
        else:
            target.update(choices=names, picks=picks)


def select(a, s, r):
    ids = r.get("tools")
    accounts.require(
        r.get("confirmed") is True
        and type(ids) == list
        and all(isinstance(t, str) and t in packs.SOURCES for t in ids)
        and len(set(ids)) == len(ids),
        "skillSource",
    )
    changes = r.get("projectChanges", [])
    accounts.require(isinstance(changes, list), "skillSource")
    if changes:
        import skill_sync

        accounts.require(r.get("previewTool") == "codex" and all(
            isinstance(x, dict) and x.get("full") is True for x in changes
        ), "skillSource")
        skill_sync.verify_owner(r.get("projectOwner"))
    with s.db as db:
        db.execute("BEGIN IMMEDIATE")
        accounts.require(active(s), "changed")
        owner = owner_for(a)
        uid = getattr(s, "binding_uid", a.uid)
        tool = r.get("previewTool")
        previous = {
            x[0]
            for x in db.execute(
                "SELECT tool FROM registry.skill_sources WHERE uid=?", (uid,)
            )
        }
        for stale in previous.symmetric_difference(ids):
            db.execute(
                "DELETE FROM prefs WHERE k IN (?,?)",
                ("skillPicks:" + stale, "skillConsent:" + stale),
            )
        if "doubao" in previous.symmetric_difference(ids):
            db.execute("DELETE FROM prefs WHERE k IN ('skillPicks:doubaoPersonal','doubaoSkillOwner')")
        if "doubao" in ids and ("doubao" not in previous or tool == "doubao"):
            import doubao
            account = doubao.current()["owner"]
            accounts.require(s.get("doubaoSkillOwner") in ("", account), "skillAccount")
            s.put("doubaoSkillOwner", account)
            if tool is None:
                s.put("skillPicks:doubaoPersonal", "null")
        if "codex" in previous.symmetric_difference(ids):
            db.execute("DELETE FROM prefs WHERE k=?", (PERSONAL_PREF,))
            if "codex" in ids and tool is None:
                s.put(PERSONAL_PREF, "null")
        if tool is not None:
            accounts.require(
                isinstance(tool, str)
                and tool in packs.SOURCES
                and set(ids) - {tool} == previous - {tool},
                "skillSource",
            )
            if tool in ids:
                groups = [("", "skillPicks:" + tool, r.get("picks"))]
                if tool in ("codex", "doubao"):
                    groups.append((PERSONAL, "skillPicks:" + tool + "Personal", r.get("personalPicks", [])))
                accounts.require(any(p is None or p for _, _, p in groups), "skillSource")
                available = None
                for prefix, pref, picks in groups:
                    if picks is not None:
                        if available is None:
                            available = candidates(s, tool, owner)
                        accounts.require(
                            isinstance(picks, list)
                            and all(isinstance(x, str) and x.startswith(PERSONAL) == bool(prefix)
                                    and x in available for x in picks), "skillSource",
                        )
                        picks = sorted(set(picks))
                    if picks is None and not prefix:
                        db.execute("DELETE FROM prefs WHERE k=?", (pref,))
                    else:
                        s.put(pref, json.dumps(picks))
                # Remove deselections even when sync is paused.
                for (key,) in db.execute("SELECT name FROM app_skill WHERE tool=?", (tool,)).fetchall():
                    if any(key.startswith(PERSONAL) == bool(prefix) and picks is not None
                           and key not in picks for prefix, _, picks in groups):
                        db.execute("DELETE FROM app_skill WHERE tool=? AND name=?", (tool, key))
                prune(s)
        db.execute("DELETE FROM registry.skill_sources WHERE uid=?", (uid,))
        for source in ids:
            if source not in previous or source == tool:
                s.put("skillConsent:" + source, 1)
            db.execute(
                "INSERT INTO registry.skill_sources VALUES(?,?,?,?)",
                (source, uid, owner, "等待同步"),
            )
        db.execute(
            "DELETE FROM app_skill WHERE tool NOT IN (SELECT tool FROM registry.skill_sources WHERE uid=?)",
            (uid,),
        )
        prune(s)
        # Only a confirmed, nonempty selection resumes the target library.
        # Browsing the picker or dropping a source leaves a manual pause intact.
        if changes:
            skill_sync.apply_projects(a, s, r["projectOwner"], changes)
        if tool in ids or set(ids) - previous or any(x["enable"] for x in changes):
            s.put("paused", 0)
        refresh(s)


def directory(tool):
    root = Path.home().resolve()
    if tool == "doubaoPersonal":
        path = packs.DOUBAO_WORKSPACE + "/.user_skills"
    else:
        path = ".codex/skills" if tool == "codexPersonal" else packs.SOURCES[tool][1]
    for part in path.split("/"):
        root = root / part
        packs.check(stat.S_ISDIR(packs.regular(root).st_mode))
    packs.check(root.resolve(strict=True) == root)
    return root


def refresh(s, verify=None):
    # Called in Store.sync's immediate transaction, even when no project is bound.
    if not enabled(s) or s.get("paused") == "1" or not active(s):
        return
    db = s.db
    uid = getattr(s, "binding_uid", s.identity[0])
    roots = dict(
        db.execute("SELECT tool,owner FROM registry.skill_sources WHERE uid=?", (uid,))
    )
    old = {(r["tool"], r["name"]): r for r in db.execute("SELECT * FROM app_skill")}
    remaining = 100 - db.execute("SELECT count(*) FROM skill_sync").fetchone()[0]
    versions = set()
    for tool in packs.SOURCES:
        if tool not in roots or (verify and tool != verify[0]):
            continue
        catalog = None
        if tool == "doubao":
            import doubao, engine
            catalog = doubao.skill_catalog()
            try:
                same = doubao.current()["owner"] == s.get("doubaoSkillOwner")
            except engine.DriverError:
                same = False
            if not same:
                db.execute("UPDATE registry.skill_sources SET note=? WHERE uid=? AND tool=?",
                           ("豆包工作账号已变化，已暂停同步", uid, tool))
                for key in list(old):
                    if key[0] == tool:
                        old.pop(key)
                continue
        confirmed = s.get("skillConsent:" + tool) == "1"
        total = invalid = blocked = over = 0
        readable = inaccessible = False
        for prefix, root in folder_groups(tool):
            picks = json.loads(s.get("skillPicks:" + root, "[]" if prefix else "null"))
            if picks == []:
                continue
            allowed = set(picks) if picks is not None else None
            try:
                children = sorted(directory(root).iterdir(), key=lambda f: f.name)
                readable = True
            except FileNotFoundError:
                continue
            except ERRORS:
                inaccessible = True
                continue
            for folder in children:
                name = prefix + folder.name
                if not prefix and catalog is not None and name not in catalog:
                    continue
                if allowed is not None and name not in allowed:
                    continue
                if folder.name.startswith(".") or (
                    tool == "claude" and name.casefold() == "synced"
                ):
                    continue
                key = (tool, name)
                row = old.get(key)
                try:
                    packs.component(folder.name)
                    packs.check(len(folder.name) <= 100)
                    if not stat.S_ISDIR(packs.regular(folder).st_mode):
                        continue
                    access = folder_access(s, origin(folder), roots[tool])
                    if access == "protected" or (access == "confirm" and not confirmed):
                        blocked += 1
                        continue
                    packs.check(
                        stat.S_ISREG(packs.regular(folder / "SKILL.md").st_mode)
                    )
                    previous = row["signature"] if row and key != verify else None
                    if tool == "doubao":
                        try:
                            sig, body = packs.indexed(folder, previous, doubao=True)
                        except ValueError:
                            # Keep only a validated, complete SKILL.md if attachments
                            # exceed package limits or cannot be safely mirrored.
                            sig, body = packs.indexed(folder, previous, doubao=True, guidance=True)
                    else:
                        sig, body = packs.indexed(folder, previous)
                except ERRORS:
                    invalid += 1
                    continue
                version = (
                    hashlib.sha256(body.encode()).hexdigest()
                    if body is not None
                    else row["version"]
                )
                if version not in versions and len(versions) >= remaining:
                    over += 1
                    continue
                if body is not None and version not in versions:
                    db.execute(
                        "INSERT OR IGNORE INTO app_blob VALUES(?,?)", (version, body)
                    )
                if not row or sig != row["signature"] or version != row["version"]:
                    changed = (
                        row["changed"]
                        if row and version == row["version"]
                        else accounts.stamp()
                    )
                    db.execute(
                        "INSERT OR REPLACE INTO app_skill VALUES(?,?,?,?,?)",
                        (tool, name, version, sig, changed),
                    )
                old.pop(key, None)
                versions.add(version)
                total += 1
        note = "目录尚未创建"
        if readable:
            note = f"已同步 {total} 项"
            if blocked:
                note += f" · 受限 {blocked}"
            if invalid:
                note += f" · 跳过 {invalid}"
            if over:
                note += f" · 超限 {over}"
        if inaccessible:
            note = (note + " · " if readable else "") + "目录不可读或含链接"
        db.execute(
            "UPDATE registry.skill_sources SET note=? WHERE tool=? AND uid=? AND note!=?",
            (note, tool, uid, note),
        )
    if verify:
        old = {k: v for k, v in old.items() if k[0] == verify[0]}
    if old:
        db.executemany("DELETE FROM app_skill WHERE tool=? AND name=?", old.keys())
    prune(s)


def status(s):
    import source_policy

    uid = getattr(s, "binding_uid", s.identity[0])
    accounts.require(active(s), "changed")
    bindings = dict(s.db.execute(
        "SELECT tool,note FROM registry.skill_sources WHERE uid=?", (uid,)
    ))
    # Disclose a destination only if it is this login's own shared library.
    linked = s.db.execute(
        "SELECT root FROM registry.login_map WHERE uid=?", (s.identity[0],)
    ).fetchone()
    library = "shared:" + (linked[0] if linked else s.identity[0])
    shared_tools = {
        row[0] for row in s.db.execute(
            "SELECT tool FROM registry.skill_sources WHERE uid=?", (library,)
        )
    } if uid != library else set()
    sources = [dict(id=k, name=name, path="~/" + path)
               for k, (name, path) in packs.SOURCES.items()]
    for target in sources:
        tool = target["id"]
        if tool == "doubao":
            target["personalPath"] = "~/" + packs.DOUBAO_WORKSPACE + "/.user_skills"
            target["guidanceOnly"] = [x[0] for x in s.db.execute(
                "SELECT name FROM app_skill WHERE tool='doubao' AND signature LIKE 'guidance:%'")]
        if tool == "codex":
            target["personalPath"] = "~/.codex/skills"
        target.update(
            partial=tool in bindings and (bool(s.get("skillPicks:" + tool))
                or (tool in ("codex","doubao") and s.get("skillPicks:" + tool + "Personal") != "null")),
            selected=tool in bindings,
            blocked=False,
            inSharedLibrary=tool in shared_tools,
            note=bindings.get(tool, ""),
        )
    grouped = {}
    for tool, name, version, changed, signature in s.db.execute(
        """SELECT tool,name,version,changed,signature FROM app_skill JOIN registry.skill_sources USING(tool)
        WHERE uid=? ORDER BY changed DESC,tool,name""",
        (uid,),
    ):
        row = grouped.setdefault(
            version,
            dict(
                sid="app:" + tool,
                name=name,
                version=version,
                changed=changed,
                full=not signature.startswith("guidance:"),
                apps=[],
            ),
        )
        label = packs.SOURCES[tool][0]
        row.setdefault("sourceApps", []).append(source_policy.ALIASES.get(label, label))
        # Identical packages from different apps can be linked independently.
        if uid == library:
            row.setdefault("libraryIds", []).append(library_id(uid, tool, name))
        if name.startswith(PERSONAL):
            label += " · 个人技能" if tool == "doubao" else " · ~/.codex/skills"
        if name != row["name"]:
            label += " / " + bare_name(name)
        if label not in row["apps"]:
            row["apps"].append(label)
    projects = []
    for row in s.db.execute(
        """SELECT sid,name,version,changed,error,cwd,
           EXISTS(SELECT 1 FROM skill_full m WHERE m.sid=w.sid AND m.name=w.name) AS full
           FROM skill_sync w JOIN skill_project USING(sid) ORDER BY cwd,name"""
    ):
        item = dict(row, sourceApps=["Codex"])
        if uid == library and row["full"]:
            item["libraryIds"] = [library_id(uid, "codex", row["sid"] + "/" + row["name"])]
        projects.append(item)
    uploads = [
        dict(sid="manual:" + row["twin"], name=row["name"], version=row["version"],
             changed=row["changed"], manualTwin=row["twin"])
        for row in s.db.execute("SELECT twin,name,version,changed FROM twin_skill ORDER BY changed DESC")
    ]
    return dict(
        sources=sources, local=uploads + list(grouped.values()) + projects, syncPaused=s.get("paused") == "1"
    )


def snapshot(s, r):
    accounts.require(active(s), "changed")
    row = s.db.execute(
        """SELECT name,body,version FROM app_skill JOIN app_blob USING(version)
        JOIN registry.skill_sources USING(tool) WHERE uid=? AND tool=? AND name=? AND version=?""",
        (
            getattr(s, "binding_uid", s.identity[0]),
            r["sid"][4:],
            r["name"],
            r.get("version"),
        ),
    ).fetchone()
    accounts.require(row, "stale")
    return dict(row, name=bare_name(row["name"]))
