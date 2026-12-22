"""Read explicitly authorized Skill files into the active space. Never run a skill."""

from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import time
import codex_source as cx
import skill_pack as packs
import skill_sources as apps

SCHEMA = (
    apps.SCHEMA
    + """
CREATE TABLE IF NOT EXISTS skill_project(sid TEXT PRIMARY KEY,cwd TEXT NOT NULL,owner TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS skill_full(sid TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(sid,name));
CREATE TABLE IF NOT EXISTS skill_sync(
 sid TEXT NOT NULL, name TEXT NOT NULL, version TEXT NOT NULL, body TEXT NOT NULL,
 changed INTEGER NOT NULL, error TEXT NOT NULL, PRIMARY KEY(sid,name));
CREATE TRIGGER IF NOT EXISTS clear_skill_full AFTER DELETE ON skill_sync BEGIN
  DELETE FROM skill_full WHERE sid=old.sid AND name=old.name;
END;
CREATE TRIGGER IF NOT EXISTS clear_skill_project AFTER DELETE ON skill_sync BEGIN
  DELETE FROM skill_project WHERE sid=old.sid AND NOT EXISTS(SELECT 1 FROM skill_sync WHERE sid=old.sid);
END;
"""
)
MAX_BYTES = 32768


def digest(body):
    return hashlib.sha256(body.encode()).hexdigest()


def read(project, name):
    if (
        not isinstance(name, str)
        or not 1 <= len(name) <= 100
        or name.strip() != name
        or name.startswith(".")
        or re.search(r"[/\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]", name)
    ):
        raise ValueError()
    base = Path(project)
    if (
        not base.is_absolute()
        or not base.name
        or base == Path.home()
        or str(base).startswith(("//", "\\\\"))
    ):
        raise ValueError()
    path = base / ".agents" / "skills" / name / "SKILL.md"
    if path.resolve(strict=True) != path or path.is_symlink():
        raise ValueError()
    before = path.stat()
    if (
        not stat.S_ISREG(before.st_mode)
        or before.st_nlink != 1
        or before.st_size > MAX_BYTES
    ):
        raise ValueError()
    with path.open("rb") as stream:
        if not os.path.samestat(before, os.fstat(stream.fileno())):
            raise ValueError()
        raw = stream.read(MAX_BYTES + 1)
        after = os.fstat(stream.fileno())
        if (
            after.st_mtime_ns != before.st_mtime_ns
            or len(raw) != before.st_size
            or len(raw) > MAX_BYTES
        ):
            raise ValueError()
    text = raw.decode("utf-8")
    if (
        text.startswith(packs.MAGIC)
        or not text.strip()
        or re.search(
            r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]", text
        )
    ):
        raise ValueError()
    return text


def refresh(store, project_only=False):
    if not project_only:
        apps.refresh(store)
    for row in store.db.execute(
        """SELECT w.sid,w.name,w.version,w.error,s.cwd,
           EXISTS(SELECT 1 FROM skill_full m WHERE m.sid=w.sid AND m.name=w.name) AS full
           FROM skill_sync w JOIN skill_project s ON s.sid=w.sid"""
    ).fetchall():
        body = error = ""
        try:
            body = (packs.collect if row["full"] else read)(row["cwd"], row["name"])
        except (OSError, ValueError, RuntimeError):
            error = (
                "完整包不可读。请检查文件、链接、凭据或大小限制。"
                if row["full"]
                else "源文件不可读、已删除、含异常字符或超过 32 KiB"
            )
        version = digest(body) if body else ""
        if version != row["version"] or error != row["error"]:
            store.db.execute(
                "UPDATE skill_sync SET version=?,body=?,changed=?,error=? WHERE sid=? AND name=?",
                (version, body, int(time.time()), error, row["sid"], row["name"]),
            )


def snapshot(s, r):
    from accounts import require

    if r["sid"].startswith("manual:"):
        row = s.db.execute(
            "SELECT name,body,version FROM twin_skill WHERE twin=? AND name=? AND version=?",
            (r["sid"][7:], r["name"], r.get("version")),
        ).fetchone()
        require(row and apps.active(s), "stale")
        return dict(row)
    if r["sid"].startswith("app:"):
        return apps.snapshot(s, r)
    row = s.db.execute(
        """SELECT w.* FROM skill_sync w JOIN skill_project p USING(sid)
        WHERE w.sid=? AND w.name=?""",
        (r["sid"], r["name"]),
    ).fetchone()
    require(row and apps.active(s) and row["body"] and row["version"] == r.get("version"), "stale")
    return dict(name=row["name"], body=row["body"], version=row["version"])


def project_paths(s, owner):
    # Use authenticated session metadata, never a path supplied by the UI.
    return dict(s.db.execute(
        """SELECT p.sid,p.cwd FROM (
            SELECT sid,cwd FROM files WHERE tool='Codex'
            UNION SELECT id,cwd FROM scope WHERE tool='Codex'
              AND id NOT IN (SELECT v FROM prefs WHERE k='cxLibrary')
            UNION SELECT sid,cwd FROM skill_project
        ) p JOIN cx_origins o USING(sid) WHERE o.owner=? ORDER BY p.cwd""",
        (owner,),
    ))


def project_access(a, s, cwd):
    lock = s.db.execute(
        "SELECT tenant FROM registry.skill_origin WHERE folder=?", (cx.skill_id(cwd),)
    ).fetchone()
    return not lock or lock[0] == a.current.get("tenant")


def project_choices(a, s, owner):
    selected = {}
    for sid, name in s.db.execute("SELECT sid,name FROM skill_sync ORDER BY name"):
        selected.setdefault(sid, []).append(name)
    groups = []
    for sid, cwd in project_paths(s, owner).items():
        if not project_access(a, s, cwd):
            continue
        names = cx.project_skills(cwd)
        picks = selected.get(sid, [])
        if names or picks:
            groups.append(dict(id=sid, cwd=cwd, choices=sorted(set(names + picks)), picks=picks))
    return groups


def verify_owner(expected):
    import engine
    from accounts import AccountError

    try:
        cx.verify(expected)
    except engine.DriverError as exc:
        raise AccountError("skillAccount") from exc


def apply_projects(a, s, owner, changes):
    """Apply per-skill changes in the same transaction as user-folder choices."""
    from accounts import require, AccountError

    db = s.db
    paths = project_paths(s, owner)
    names = {}
    remaining = 100 - apps.count(s)
    grants = {tuple(row) for row in db.execute("SELECT sid,name FROM skill_sync")}
    for change in changes:
        key = (change["sid"], change["name"])
        if change["enable"]:
            grants.add(key)
        else:
            grants.discard(key)
    require(len(grants) <= remaining, "skillLimit")
    for change in changes:
        sid, name = change["sid"], change["name"]
        require(sid in paths and isinstance(name, str) and type(change["enable"]) is bool, "skillFile")
        if not change["enable"]:
            db.execute("DELETE FROM skill_sync WHERE sid=? AND name=?", (sid, name))
            continue
        cwd = paths[sid]
        require(project_access(a, s, cwd), "skillBound")
        if sid not in names:
            names[sid] = cx.project_skills(cwd)
        require(name in names[sid], "skillFile")
        full = change.get("full") is True
        try:
            body = (packs.collect if full else read)(cwd, name)
        except (OSError, ValueError, RuntimeError) as exc:
            raise AccountError("skillPackage" if full else "skillFile") from exc
        if a.current.get("tenant"):
            db.execute("INSERT OR IGNORE INTO registry.skill_origin VALUES(?,?)",
                       (cx.skill_id(cwd), a.current["tenant"]))
        db.execute("INSERT OR IGNORE INTO skill_project VALUES(?,?,?)", (sid, cwd, owner))
        db.execute(
            """INSERT INTO skill_sync VALUES(?,?,?,?,?,?)
            ON CONFLICT(sid,name) DO UPDATE SET version=excluded.version,body=excluded.body,
            changed=excluded.changed,error=excluded.error""",
            (sid, name, digest(body), body, int(time.time()), ""),
        )
        db.execute("DELETE FROM skill_full WHERE sid=? AND name=?", (sid, name))
        if full:
            db.execute("INSERT INTO skill_full VALUES(?,?)", (sid, name))


def watch(a, s, r):
    from accounts import require

    if r.get("enable") is True:
        require(r.get("confirmed") is True, "skillFile")
        row = s.db.execute("SELECT owner FROM cx_origins WHERE sid=?", (r["sid"],)).fetchone()
        require(row, "skillAccount")
        verify_owner(row[0])
    with s.db as db:
        db.execute("BEGIN IMMEDIATE")
        require(apps.active(s), "changed")
        if r.get("enable") is False:
            db.execute("DELETE FROM skill_sync WHERE sid=? AND name=?", (r["sid"], r["name"]))
        else:
            require(r.get("enable") is True, "skillFile")
            apply_projects(a, s, row[0], [r])
            s.put("paused", 0)
    return {"ok": True}


def save(folder, item):
    from accounts import require

    require(
        re.fullmatch("[a-f0-9]{32}", item["id"])
        and digest(item["body"]) == item["version"],
        "stale",
    )
    # Outside any agent's discovery roots. Do not overwrite user edits.
    directory = folder / "Skills" / item["id"]
    require(
        directory.resolve() == folder.resolve() / "Skills" / item["id"], "skillFile"
    )
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = directory / "SKILL.md"
    try:
        with path.open("xb") as stream:
            stream.write(item["body"].encode())
    except FileExistsError:
        require(
            not path.is_symlink()
            and path.is_file()
            and path.stat().st_size <= MAX_BYTES
            and path.read_bytes() == item["body"].encode(),
            "skillExists",
        )
    return {"path": str(path)}


def handle(a, r, *, cloud=None):
    from accounts import AccountError

    try:
        return process(a, r, cloud=cloud)
    except (
        OSError,
        ValueError,
        TypeError,
        RuntimeError,
        KeyError,
        RecursionError,
    ) as e:
        raise AccountError("skillPackage") from e


def process(a, r, *, cloud=None):
    import accounts, account_library
    from accounts import require
    from local import Store

    op = r["command"]
    ref = {k: r[k] for k in ("id", "version") if k in r}
    ref["packVersion"] = 1
    source = r.get("source")
    inspecting = op in ("skill_file", "skill_attachment")
    if inspecting:
        require(source in ("review", "vault", "local", "catalog"))
        if op == "skill_attachment":
            require(
                source == "review"
                and a.current.get("role") == "owner"
                and r.get("confirmed") is True,
                "role",
            )
        op = "skill_" + source
    if op in (
        "skill_install",
        "skill_catalog",
        "skill_vault",
        "skill_review",
        "skill_save",
        "skill_retire",
        "skill_cancel",
    ):
        if op in ("skill_retire", "skill_cancel", "skill_save", "skill_install"):
            require(r.get("confirmed") is True)
        value = a.remote(
            "skill_vault" if op in ("skill_save", "skill_install") else op, **ref
        )
        if "body" in value:
            require(
                digest(value["body"]) == ref["version"] == value["version"], "stale"
            )
            if value["body"].startswith(account_library.HEADER):
                require(op == "skill_review" and not inspecting, "role")
            if inspecting:
                if r["command"] == "skill_attachment":
                    return packs.attachment(
                        accounts.folder(a.base, a.uid), value, r["file"]
                    )
                return packs.inspect(value["body"], r["file"], r.get("offset", 0))
            if op == "skill_install":
                require(
                    a.current.get("role") == "personal" and value["id"] == r["id"],
                    "role",
                )
                return {"results": apps.install(a, value, r["targets"])}
            if op == "skill_save":
                folder = accounts.folder(a.base, a.uid)
                if value["body"].startswith(packs.MAGIC):
                    result = packs.install(value, ["codex"], archive=folder)[0]
                    require(result["ok"], "skillExists")
                    return {"path": result["path"]}
                return save(folder, value)
            return packs.details(value)
        return value
    if op == "skill_decide":
        require(r.get("confirmed") is True)
        return a.remote(
            op,
            **ref,
            approve=r["approve"],
            target=r["target"],
            applicant=r["applicant"],
            feedback=r.get("feedback", ""),
        )
    s = Store(account_library.address(a))
    with closing(s.db):
        accounts.setup_sources(s, a.base, (getattr(a, "account", a).uid, a.epoch))
        if op in ("skill_list", "skill_sources", "skill_set_sources"):
            out = {} if op != "skill_list" else (cloud if cloud is not None else a.remote(op))
            if op == "skill_list":
                if "vault" in out:
                    out["vault"] = [
                        x
                        for x in out["vault"]
                        if not x["name"].startswith(account_library.PREFIX)
                    ]
                out["targets"] = packs.destinations()
            if op == "skill_set_sources":
                apps.select(a, s, r)
            out.update(apps.status(s))
            if op != "skill_list" and r.get("previewTool") is not None:
                # Reuse only the owner just verified by the successful change.
                verified = op == "skill_set_sources" and r.get("projectChanges")
                apps.preview(a, s, out, r["previewTool"],
                             project_owner=r["projectOwner"] if verified else None)
            if op == "skill_sources" and r.get("projectPreview") is True:
                owner = cx.current()[0]["id"]
                with s.db:
                    s.db.execute("BEGIN IMMEDIATE")
                    require(apps.active(s), "changed")
                    s.index("Codex")
                out["projects"] = project_choices(a, s, owner)
            return out
        if op == "skill_watch":
            return watch(a, s, r)
        if op == "skill_local":
            item = snapshot(s, r)
            doubao = r.get("sid") == "app:doubao"
            if inspecting:
                return packs.inspect(item["body"], r["file"], r.get("offset", 0), doubao=doubao)
            return packs.details(item, doubao=doubao)
        require(op in ("skill_apply", "skill_publish") and r.get("confirmed") is True)
        if r.get("source") in ("experience", "reuse"):
            # Publish only the reviewed text. No note provenance or other files are sent.
            require(
                a.current.get("tenant")
                and a.current["role"]
                == ("owner" if op == "skill_publish" else "member"),
                "role",
            )
            if r["source"] == "reuse":
                require(op == "skill_apply" and a.current["role"] == "member", "role")
                require(
                    a.remote("meet_draft", id=r["noteId"])["state"] == "verified",
                    "stale",
                )
            else:
                item = s.db.execute(
                    "SELECT id FROM experience WHERE id=? AND revision=?",
                    (r["noteId"], r["revision"]),
                ).fetchone()
                require(item, "stale")
            name, body = r["name"], r["body"]
            require(
                isinstance(name, str)
                and re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", name)
                and len(name) <= 64,
                "skillFile",
            )
            packs.component(name)
            require(
                isinstance(body, str)
                and body.startswith("---\nname: " + name + "\ndescription: ")
                and len(body.encode()) <= MAX_BYTES
                and "\n---\n" in body[4:],
                "skillFile",
            )
            ref = dict(name=name, body=body, version=digest(body))
        elif "id" not in ref:
            with s.db:
                s.db.execute("BEGIN IMMEDIATE")
                require(s.get("paused") != "1", "skillAccount")
                if r["sid"].startswith("app:"):
                    apps.refresh(s, verify=(r["sid"][4:], r["name"]))
                else:
                    refresh(s, project_only=True)
            ref = snapshot(s, r)
        else:
            require(op == "skill_apply")
        if op == "skill_apply":
            target = r["target"]
            require(
                target in a.visible_ids()
                and getattr(a, "roots", {}).get(a.uid, target) == target
                and a.profiles.get(target, {}).get("role") == "personal",
                "skillRecipient",
            )
            ref.update(
                target=target, recipientToken=a.session(target), reason=r["reason"]
            )
        ref["packVersion"] = 1
        return a.remote(op, **ref)
