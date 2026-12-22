"""Explicit, read-only Codex Markdown source, separate from session permissions."""

from collections import Counter
import hashlib
import os
import re
import stat
import time


TITLE = "Codex 记忆库"
SCHEMA = """
CREATE TABLE IF NOT EXISTS cx_memory_files(path TEXT PRIMARY KEY, stamp TEXT NOT NULL);
"""
MAX_FILE = 8 * 1024 * 1024


def scope_id(store):
    home = store.root("Codex").parent
    return hashlib.sha256(("codex-memory\n" + str(home.resolve())).encode()).hexdigest()


def fingerprint(st):
    return f"{st.st_ino}:{st.st_size}:{st.st_mtime_ns}:{st.st_ctime_ns}"


def discover(store):
    # One version per category. v2 may have summaries but no MEMORY.md.
    home = store.root("Codex").parent
    base = home.resolve()
    result = []
    for category, relative in (
        ("记忆摘要", "memory_summary.md"),
        ("长期记忆", "MEMORY.md"),
        ("用户笔记", "extensions/ad_hoc/notes/*.md"),
        ("任务摘要", "rollout_summaries/*.md"),
    ):
        for version in ("memories_v2", "memories"):
            pattern = home / version / relative
            folder = pattern.parent
            if not folder.is_dir() or folder.resolve() != base / folder.relative_to(
                home
            ):
                continue
            matches = []
            for path in folder.glob(pattern.name):
                if path.name.startswith(".") or path.is_symlink():
                    continue
                try:
                    st = path.lstat()
                except FileNotFoundError:
                    continue
                if stat.S_ISREG(st.st_mode) and st.st_nlink == 1:
                    matches.append((category, path, st))
            if matches:
                result.extend(
                    sorted(matches, key=lambda x: x[2].st_mtime_ns, reverse=True)
                )
                break
    return result


def describe(store):
    saved = store.get("cxLibrary")
    error = ""
    try:
        files = discover(store)
    except (OSError, RuntimeError):
        files = []
        error = "无法检查记忆目录，请检查权限。"
    if not files and not saved and not error:
        return None
    return dict(
        id=saved or scope_id(store),
        cwd=TITLE,
        library=True,
        needsConsent=True,
        count=len(files),
        categories=dict(Counter(x[0] for x in files)),
        warning=error or store.get("cxLibraryWarning"),
        indexed=store.db.execute(
            "SELECT count(DISTINCT ref) FROM cards WHERE sid=? AND hidden=0", (saved,)
        ).fetchone()[0]
        if saved
        else 0,
    )


def excerpts(file, clean):
    category, path, st = file
    if st.st_size > MAX_FILE:
        raise OSError("oversize")
    with open(
        path,
        "rb",
        opener=lambda p, flags: os.open(p, flags | getattr(os, "O_NOFOLLOW", 0)),
    ) as stream:
        if fingerprint(os.fstat(stream.fileno())) != fingerprint(st):
            raise OSError("changed")
        raw = stream.read(MAX_FILE + 1)
        if len(raw) != st.st_size or fingerprint(
            os.fstat(stream.fileno())
        ) != fingerprint(st):
            raise OSError("changed")
    body = raw.decode("utf-8-sig", errors="replace")
    # Remove code before splitting so a fenced block never leaks across cards.
    body = re.sub(r"(?s)```.*?(?:```|$)", "[代码略]", body)
    body = re.sub(
        r"(?is)<(system-reminder|environment_context|instructions|local-command-stdout|user-prompt-submit-hook)[^>]*>.*?(?:</\1>|$)",
        "",
        body,
    )
    body = re.sub(
        r"(?m)^(?:thread_id|rollout_path|cwd|updated_at|git_branch):.*$", "", body
    )
    heading = ""
    chunk = ""
    label = "Codex · " + category
    for line in body.splitlines():
        title = re.match(r"^#{1,6}\s+(.*)", line)
        text = "" if title else clean(line, 20000)
        if chunk and (title or len(chunk) + len(text) >= 760):
            yield label + heading, chunk
            chunk = ""
        if title:
            name = clean(title[1], 100)
            heading = " · " + name if name else ""
        elif text:
            while len(text) > 760:
                yield label + heading, text[:760]
                text = text[760:]
            chunk = (chunk + " " + text).strip()
    if chunk:
        yield label + heading, chunk


def preview(store, clean):
    items = []
    counts = Counter()
    skipped = 0
    for file in discover(store):
        category = file[0]
        if counts[category] >= 2:
            continue
        try:
            for q, a in excerpts(file, clean):
                items.append(dict(q=q, a=a))
                counts[category] += 1
                if counts[category] >= 2:
                    break
        except OSError:
            skipped += 1
    return dict(items=items, skipped=skipped)


def sync(store, sid, clean):
    db = store.db
    existing = dict(db.execute("SELECT path,stamp FROM cx_memory_files"))
    changed = skipped = 0
    for file in discover(store):
        _, path, st = file
        name = str(path)
        stamp = fingerprint(st)
        if existing.pop(name, None) == stamp:
            continue
        try:
            entries = list(excerpts(file, clean))
        except OSError:
            skipped += 1
            continue
        # Keep row IDs, hidden flags and derived records for unchanged excerpts.
        previous = {
            (q, a): i
            for i, q, a in db.execute(
                "SELECT id,q,a FROM cards WHERE sid=? AND path=? AND hidden=0",
                (sid, name),
            )
        }
        date = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(st.st_mtime))
        for q, a in dict.fromkeys(entries):
            if not previous.pop((q, a), None):
                store.card({"path": name, "sid": sid}, q, a, date)
        db.executemany(
            "DELETE FROM cards WHERE id=?", ((i,) for i in previous.values())
        )
        db.execute("INSERT OR REPLACE INTO cx_memory_files VALUES(?,?)", (name, stamp))
        changed += max(1, st.st_size)
    for name in existing:
        db.execute("DELETE FROM cards WHERE sid=? AND path=? AND hidden=0", (sid, name))
        db.execute("DELETE FROM cx_memory_files WHERE path=?", (name,))
        changed += 1
    if changed:
        store.invalidate()
    store.put(
        "cxLibraryWarning",
        f"{skipped} 个文件过大或读取失败，已跳过。" if skipped else "",
    )
    return changed
