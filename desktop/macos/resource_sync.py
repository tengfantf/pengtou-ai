"""Publish only the active space's summaries. Never invoke a model or plugin."""

from contextlib import closing
import hashlib
import json
import re
import sqlite3
import unicodedata

import accounts
import offline_digest
import skill_pack
import skill_sources


def description(value):
    text = " ".join(unicodedata.normalize("NFKC", value or "").split())
    if (
        not text
        or not text.isprintable()
        or offline_digest.blocked(text)
        or re.search(
            r"[\\/`{}=]|-----BEGIN|^#!|\b(?:curl|sudo|bash|powershell|eval|exec)\b",
            text,
            re.I,
        )
    ):
        return ""
    return text[:240]


def skill_description(name, body, client):
    title = description(skill_sources.bare_name(name))
    if not title:
        return ""
    if body.startswith(skill_pack.MAGIC):
        try:
            body = skill_pack.decode(body, doubao=client == "doubao")["SKILL.md"][
                1
            ].decode()
        except (KeyError, TypeError, ValueError):
            return ""
    # Only the description field or a short plain-language introduction.
    head = re.match(r"\A\ufeff?---\r?\n(.*?)\r?\n---(?:\r?\n|$)", body, re.S)
    if head:
        match = re.search(r"^description:[ \t]*(.+)$", head[1], re.M)
        intro = match[1].strip(" \"'") if match else ""
    else:
        intro = offline_digest.outline(body[:1200], "技能主题：")
    detail = description(intro)
    return title + (" · " + detail if detail and detail not in ("|", ">") else "")


def collect(db, catalog):
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master")}
    # Only existing merged summaries and a vocabulary-based topic digest of
    # visible cards. No question, answer, path, project name or private fact.
    if "mind_live" in tables:
        for (summary,) in db.execute(
            "SELECT DISTINCT summary FROM mind_live WHERE state='merged'"
        ):
            if text := description(summary):
                catalog["memory"].add(text)
    if "public_scope" in tables:
        ids = {row[0] for row in db.execute("SELECT id FROM public_scope")}
        catalog["memory"].update(filter(None, offline_digest.scoped_cards(db, ids)))
    if "mind_fact" in tables:
        for (body,) in db.execute(
            "SELECT body FROM mind_fact WHERE origin='manual' ORDER BY id DESC LIMIT 2000"
        ):
            if text := offline_digest.outline(body, "工作主题："):
                catalog["memory"].add(text)
    for table, query in (
        ("twin_skill", "SELECT name,body,'manual' FROM twin_skill"),
        (
            "app_skill",
            "SELECT name,body,tool FROM app_skill JOIN app_blob USING(version)",
        ),
        ("skill_sync", "SELECT name,body,'codex' FROM skill_sync WHERE error=''"),
    ):
        if table in tables:
            for name, body, client in db.execute(query):
                if text := skill_description(name, body, client):
                    catalog["skills"].add(text)
    if "mcp_entry" in tables:
        join = "LEFT JOIN mcp_custom ON entry=id" if "mcp_custom" in tables else ""
        detail = "description" if join else "''"
        for server, tool, label, desc in db.execute(
            f"SELECT server,tool,label,{detail} FROM mcp_entry {join}"
        ):
            parts = dict.fromkeys(
                filter(None, map(description, (server, tool, label, desc)))
            )
            if parts:
                catalog["plugins"].add(" · ".join(parts)[:290])


def snapshot(a):
    catalog = {key: set() for key in ("memory", "skills", "plugins")}
    folders = [accounts.folder(a.base, a.uid)]
    # The personal library belongs to its owner, never to an enterprise.
    if a.current.get("role") == "personal":
        folders.append(a.base / "Shared" / a.uid)
    for folder in folders:
        path = folder / "memory.sqlite3"
        if path.is_file():
            with closing(
                sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=1)
            ) as db:
                db.execute("BEGIN")
                collect(db, catalog)
    return {k: sorted(v) for k, v in catalog.items()}


def handle(a, r):
    mode = r.get("mode")
    accounts.require(mode in ("auto", "sync", "enable", "disable", "status"))
    state = a.remote("resource_status")
    if mode in ("enable", "disable"):
        accounts.require(state["revision"] == r.get("revision"), "stale")
        state = a.remote(
            "resource_switch", enabled=mode == "enable", revision=state["revision"]
        )
    if not state["enabled"]:
        path = accounts.folder(a.base, a.uid) / "memory.sqlite3"
        if path.is_file():
            with closing(sqlite3.connect(str(path), timeout=1)) as db, db:
                db.execute("DELETE FROM prefs WHERE k GLOB 'offlineReply:*'")
    if mode == "status" or not state["enabled"]:
        return state
    accounts.require(state.get("managedVault") is True, "vaultRequired")
    catalog = snapshot(a)
    encoded = json.dumps(catalog, ensure_ascii=False, separators=(",", ":")).encode()
    accounts.require(
        len(encoded) <= 950000 and all(len(v) <= 4096 for v in catalog.values()),
        "syncSize",
    )
    fingerprint = hashlib.sha256(encoded).hexdigest()
    accounts.require(a.usable and r.get("space") == a.epoch, "changed")
    if mode != "auto" or not state["ready"] or state["fingerprint"] != fingerprint:
        state = a.remote(
            "resource_publish",
            revision=state["revision"],
            catalog=catalog,
            fingerprint=fingerprint,
        )
    import private_backup

    try:
        private_backup.schedule(a, state["revision"])
        state["backup"] = {"pending": True}
    except (OSError, sqlite3.Error, accounts.AccountError):
        state["backup"] = {"error": accounts.MESSAGES["backupKey"]}
    # Per-twin grants can change independently of the space-wide catalog.
    import offline_reply

    offline_reply.refresh(a)
    return state
