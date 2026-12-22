"""Encrypted local conversation history and bounded startup previews.

The registry owns the account and space. A caller cannot select a cache path,
key, or another user's room. Never persist the complete sync response.
"""

import json
import secrets
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from types import SimpleNamespace

_reads = ThreadPoolExecutor(max_workers=3, thread_name_prefix="chat-sync")
FILE = "message-cache.sqlite3"
MAX_ROOMS = 20
MAX_LINES = 100
MAX_RESTORE = 6 * 1024 * 1024
SAVE_WARNING = "本机聊天记录保存失败，稍后将从云端重试。"
PERSON = "id name role email external company".split()
ROOM = "id ids peer grouped title created sent size preview sender author agent twinId twinName external unread seq legacy creator memberEvent".split()
LINE = "seq sender author body sent nonce agent twinId twinName target reply attachment memberEvent".split()


def pick(row, fields):
    return {k: row[k] for k in fields if k in row}


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def channel(room):
    return [room["id"], bool(room.get("grouped")), None if room.get("grouped") else room.get("peer")]


def room_preview(row):
    room = pick(row, ROOM)
    controls = row.get("replyControls")
    if controls and not room.get("grouped") and not room.get("legacy"):
        # Display only. Never restore a writable policy or its revision.
        offline = controls["offline"]
        room["replyPreview"] = {
            **pick(controls, ("hosted", "enabled", "replyName")),
            "offline": {**pick(offline, ("enabled", "syncReady")),
                        "ref": pick(offline.get("ref") or {}, ("id",))},
        }
    return room


class Pages:
    def __init__(self, db, cipher, scope):
        self.db = db
        self.cipher = cipher
        self.scope = scope

    def read(self, name):
        row = self.db.execute("SELECT body FROM pages WHERE name=?", (name,)).fetchone()
        if not row:
            return None
        return self.open(name, row[0])

    def open(self, name, blob):
        from cryptography.exceptions import InvalidTag

        try:
            return json.loads(self.cipher.decrypt(blob[:12], blob[12:], encode([self.scope, name])))
        except (InvalidTag, TypeError, ValueError):
            return None

    def seal(self, name, value):
        nonce = secrets.token_bytes(12)
        return nonce + self.cipher.encrypt(nonce, encode(value), encode([self.scope, name]))

    def write(self, name, value):
        if self.read(name) == value:
            return
        blob = self.seal(name, value)
        self.db.execute("INSERT OR REPLACE INTO pages VALUES(?,?,?)", (name, time.time_ns(), blob))

    def remove(self, name):
        self.db.execute("DELETE FROM pages WHERE name=?", (name,))

    def rooms(self):
        return [row[0] for row in self.db.execute(
            "SELECT name FROM pages WHERE name GLOB 'room:*' ORDER BY updated DESC")]


@contextmanager
def database(account, create=False):
    import accounts

    folder = accounts.folder(account.base, account.uid)
    path = folder / FILE
    if not create and not path.is_file():
        yield None
        return
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    scope = [account.roots.get(account.uid, account.uid), account.uid, account.current.get("tenant")]
    with closing(sqlite3.connect(path, timeout=0.15)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS secret(id INTEGER PRIMARY KEY, wrapped BLOB NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS pages(name TEXT PRIMARY KEY, updated INTEGER, body BLOB)")
        db.execute("CREATE TABLE IF NOT EXISTS messages(cid TEXT,seq INTEGER,body BLOB NOT NULL,"
                   "PRIMARY KEY(cid,seq)) WITHOUT ROWID")
        row = db.execute("SELECT wrapped FROM secret WHERE id=1").fetchone()
        slot = "messages-" + account.uid
        saved = getattr(account, "_message_key", None)
        if row and saved and saved[:2] == (slot, row[0]):
            cipher = saved[2]
        else:
            wrapped = row[0] if row else None
            key = bytes.fromhex(account.keys.get(slot, wrapped)) if wrapped else None
            if not key:
                if not create:
                    yield None
                    return
                # A removed vault entry makes the old ciphertext unrecoverable.
                key = AESGCM.generate_key(bit_length=256)
                wrapped = account.keys.save(slot, key.hex())
                if not wrapped:
                    raise OSError("Device vault unavailable")
                db.execute("DELETE FROM pages")
                db.execute("DELETE FROM messages")
                db.execute("INSERT OR REPLACE INTO secret VALUES(1,?)", (wrapped,))
            cipher = AESGCM(key)
            account._message_key = (slot, wrapped, cipher)
        yield Pages(db, cipher, scope)


def forget(account, uid):
    import accounts

    path = accounts.folder(account.base, uid) / FILE
    if not path.exists():
        return
    account._message_key = None
    try:
        account.keys.forget("messages-" + uid)
    except Exception:
        pass
    for suffix in ("", "-journal", "-wal", "-shm"):
        try:
            path.with_name(path.name + suffix).unlink(missing_ok=True)
        except OSError:
            # Do not prevent revocation of the login session.
            account.warn = "未能完全清理本机消息缓存。"


def drop_history(pages, cid):
    pages.remove("room:" + cid)
    pages.remove("history:" + cid)
    pages.db.execute("DELETE FROM messages WHERE cid=?", (cid,))


def merge_ranges(ranges, low, high):
    # Sequence numbers are global. Only join runs proven contiguous by a
    # server page (including its exclusive cursor), never infer from row count.
    merged = []
    for left, right in sorted([*ranges, [low, high]]):
        if merged and left <= merged[-1][1]:
            merged[-1][1] = max(right, merged[-1][1])
        else:
            merged.append([left, right])
    return merged


def line_key(cid, seq):
    return f"message:{cid}:{seq}"


def store_lines(pages, cid, lines):
    pages.db.executemany(
        "INSERT OR REPLACE INTO messages VALUES(?,?,?)",
        ((cid, m["seq"], pages.seal(line_key(cid, m["seq"]), m)) for m in lines),
    )


def read_page(pages, meta, before=None):
    cid = meta["channel"][0]
    low, high = meta["ranges"][-1]
    if before is not None and not low < before <= high:
        return None  # Never jump across a gap during backfill.
    rows = pages.db.execute(
        "SELECT seq,body FROM messages WHERE cid=? AND seq>=? AND seq<? ORDER BY seq DESC LIMIT ?",
        (cid, low, before if before is not None else high + 1, MAX_LINES + 1),
    ).fetchall()
    lines = []
    for seq, blob in rows[:MAX_LINES]:
        m = pages.open(line_key(cid, seq), blob)
        if not m or m["seq"] != seq:
            drop_history(pages, cid)
            return None
        lines.append(m)
    if not lines and low > meta["start"]:
        return None
    return dict(channel=meta["channel"], start=meta["start"], lines=lines[::-1],
                hasOlder=len(rows) > MAX_LINES or low > meta["start"],
                targetNames=meta["targetNames"])


def link_twin_authors(account, rows, db=None):
    """Match this account's delegated replies by receipt, never by a mutable alias."""
    import accounts

    pending = {}
    for row in rows:
        if not row.get("seq") or row.get("twinId"):
            continue
        if not row.get("agent") and not (row.get("grouped") and " · AI" in (row.get("author") or "")):
            continue
        offline = row.get("reply") and row.get("nonce", "").startswith("offline:")
        if (row.get("sender") == account.uid) != bool(offline):
            pending.setdefault(row["seq"], []).append(row)
    if not pending:
        return

    def match(conn):
        for seq, tid in conn.execute(
            "SELECT seq,twin FROM twin_im_reply WHERE seq IN (SELECT value FROM json_each(?))",
            (json.dumps(list(pending)),),
        ):
            for row in pending[seq]:
                row["twinId"] = tid

    try:
        if db is not None:
            match(db)
        else:
            path = accounts.folder(account.base, account.uid) / "memory.sqlite3"
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0)) as conn:
                match(conn)
    except sqlite3.Error:
        pass  # An unavailable or pre-receipt DB must never delay or hide history.


def local_page(account, cid, before=None, start=None):
    if not account.usable or not isinstance(cid, str) or not cid:
        return None
    try:
        with database(account) as pages:
            saved = pages and pages.read("lists")
            room = saved and next((r for r in saved["rooms"] if r["id"] == cid), None)
            if not room:
                return None
            meta = pages.read("history:" + cid)
            if not meta and before is None:
                # A pre-upgrade group may have only a recent preview. Treat its
                # lower edge as unknown until the server confirms the boundary.
                preview = pages.read("room:" + cid)
                if preview and preview["channel"] == channel(room):
                    link_twin_authors(account, preview["lines"])
                    return dict(preview, hasOlder=len(preview["lines"]) >= MAX_LINES)
            if not meta or meta["channel"] != channel(room):
                return None
            if before is not None and (type(before) is not int or start != meta["start"]):
                return None
            page = read_page(pages, meta, before)
            if page:
                link_twin_authors(account, page["lines"])
            return page
    except Exception:
        return None  # Fall through to a cloud read if the vault/disk is unavailable.


def archive(account, pages, room, req, result, lines):
    cid = room["id"]
    key = "history:" + cid
    identity = channel(room)
    start = result.get("start", 0)
    meta = pages.read(key)
    if not meta or meta["channel"] != identity or meta["start"] != start:
        previous = pages.read("room:" + cid)
        if meta or (previous and previous["start"] != start):
            cancel_room_reads(account, cid)
        drop_history(pages, cid)
        meta = dict(channel=identity, start=start, ranges=[], targetNames=[])
        # Older builds only persisted a tail. It is usable for incremental
        # reads, but its first message is not proof of the start of history.
        if (previous and previous["channel"] == identity and previous["start"] == start
                and previous["lines"] and req.get("after") == previous["lines"][-1]["seq"]):
            old = previous["lines"]
            store_lines(pages, cid, old)
            meta["ranges"] = [[old[0]["seq"], old[-1]["seq"]]]
    before = req.get("before")
    after = req.get("after", 0)
    if before and not any(lo <= before <= hi for lo, hi in meta["ranges"]):
        return
    # An exclusive cursor only proves continuity if we have the cursor
    # message. A changed membership boundary invalidates the previous tail.
    missing = after > start and not any(lo <= after <= hi for lo, hi in meta["ranges"])
    if missing and not lines:
        return
    if not before and not req.get("after") and not result.get("hasOlder"):
        pages.db.execute("DELETE FROM messages WHERE cid=?", (cid,))
        meta["ranges"] = []
    store_lines(pages, cid, lines)
    low = lines[0]["seq"] if missing or result.get("hasOlder") else max(start, after)
    high = before or (lines[-1]["seq"] if lines else low)
    meta["ranges"] = merge_ranges(meta["ranges"], low, high)
    meta["targetNames"] = [[m["id"], m["name"]] for m in result.get("members", [])]
    pages.write(key, meta)
    # A small startup preview is independent of the unbounded encrypted history.
    if not before and (lines or not pages.read("room:" + cid)):
        page = read_page(pages, meta)
        if page is not None:
            pages.write("room:" + cid, page)


def cancel_room_reads(account, cid):
    # An outstanding pre-exit read must never repopulate the archive.
    jobs = account._im_reads
    for ticket, (key, future, _) in list(jobs.items()):
        if key[-1].get("cid") == cid:
            jobs.pop(ticket)
            future.cancel()


def record(account, req, result):
    """Only invoked under the desktop lock. Never retry a send on storage errors."""
    if not account.usable:
        return
    cid = req.get("cid")
    exiting = req["command"] in ("im_exit", "im_disband")
    if not exiting and req.get("byAccount") is not True:
        return
    account._im_revision = getattr(account, "_im_revision", 0) + 1
    if exiting or result.get("gone"):
        cancel_room_reads(account, cid)
    try:
        with database(account, create=not exiting) as pages:
            if pages is None:
                return
            if exiting:
                drop_history(pages, cid)
                saved = pages.read("lists")
                if saved:
                    saved["rooms"] = [r for r in saved["rooms"] if r["id"] != cid]
                    pages.write("lists", saved)
                return
            link_twin_authors(account, [*result["rooms"], *result.get("lines", [])])
            rooms = {r["id"]: room_preview(r) for r in result["rooms"]}
            if result.get("gone"):
                rooms.pop(cid, None)
            saved = dict(rooms=list(rooms.values()), people=[pick(p, PERSON) for p in result["people"]])
            previous = pages.read("lists")
            if previous != saved:
                for old in (previous or {}).get("rooms", []):
                    current = rooms.get(old["id"])
                    if (not current or channel(old) != channel(current)
                            or sorted(old.get("ids", [])) != sorted(current.get("ids", []))
                            or (current.get("seq") or 0) < (old.get("seq") or 0)):
                        cancel_room_reads(account, old["id"])
                        drop_history(pages, old["id"])
                for (name,) in pages.db.execute("SELECT name FROM pages WHERE name GLOB 'history:*'").fetchall():
                    if name[8:] not in rooms:
                        drop_history(pages, name[8:])
                for name in pages.rooms():
                    if name[5:] not in rooms:
                        pages.remove(name)
                pages.write("lists", saved)
            account._im_list = (account.epoch, time.monotonic())
            if account.warn == SAVE_WARNING:
                account.warn = ""
            if not cid or cid not in rooms or "lines" not in result:
                return
            lines = [pick(m, LINE) for m in result["lines"]]
            archive(account, pages, rooms[cid], req, result, lines)
            for name in pages.rooms()[MAX_ROOMS:]:
                pages.remove(name)
    except Exception:
        account.warn = account.warn or SAVE_WARNING
        return False


def next_sync(account, skip):
    """Refresh the index when idle. Prioritize new tails over older pages."""
    epoch, checked = getattr(account, "_im_list", (None, 0))
    if epoch != account.epoch or time.monotonic() - checked >= 60:
        return {"cid": ""}
    with database(account) as pages:
        saved = pages and pages.read("lists")
        if not saved:
            return None
        older = None
        for room in saved["rooms"]:
            cid = room["id"]
            if cid in skip or not room.get("seq"):
                continue
            meta = pages.read("history:" + cid)
            if not meta or meta["channel"] != channel(room):
                return dict(cid=cid, after=0)
            low, high = meta["ranges"][-1]
            if high < room["seq"]:
                return dict(cid=cid, after=high)
            if not older and low > meta["start"]:
                older = dict(cid=cid, before=low)
        return older


def backfill_once(desk, skip):
    """No read receipts or agent actions. Hold no desktop lock during HTTP."""
    import accounts

    with desk.lock:
        a = desk.registry
        if getattr(desk, "closing", False) or not a.usable:
            return False
        if any(deadline > time.monotonic() for _, _, deadline in a._im_reads.values()):
            return False  # Let a foreground list/session update settle first.
        request = next_sync(a, skip)
        if not request:
            return False
        token = a.session(a.uid)
        scope = (a.uid, a.epoch, getattr(a, "_im_revision", 0))
    try:
        result = a.transport("im_sync", token=token, byAccount=True, offlineCapable=True,
                             replyControls=True, **request)
    except accounts.AccountError as exc:
        if exc.code != "chatGone" or not request["cid"]:
            raise
        result = None
    with desk.lock:
        if (getattr(desk, "closing", False) or not a.usable
                or scope != (a.uid, a.epoch, getattr(a, "_im_revision", 0))):
            return False
        if result is None:
            record(a, dict(command="im_exit", cid=request["cid"]), {})
        else:
            if record(a, dict(command="im_sync", byAccount=True, **request), result) is False:
                raise OSError(SAVE_WARNING)
            if request["cid"] and (not result.get("lines") or not result.get("hasOlder")):
                skip.add(request["cid"])
        return True


def backfill(desk, done):
    # Run on the authenticated desktop even if the user never opens a room.
    # All progress lives in SQLite. Each pass has a bounded number of requests.
    delay = 1
    while not done.wait(delay):
        skip = set()
        try:
            for _ in range(30):
                if not backfill_once(desk, skip) or done.wait(0.35):
                    break
            delay = 4
        except Exception:
            delay = min(60, max(5, delay * 2))


def background_read(a, req, fields):
    """Keep a slow cloud sync off the serial UI channel. Only the account
    worker may consume and apply the reply, after rechecking its scope."""
    import accounts
    import offline_reply

    token = a.session(a.uid)
    key = (a.epoch, a.uid, a.roots.get(a.uid), a.current.get("tenant"), token, fields)
    jobs = a._im_reads
    ticket = req.get("ticket")
    if ticket is None:
        for ident, (_, future, deadline) in list(jobs.items()):
            if time.monotonic() > deadline:
                jobs.pop(ident)
                future.cancel()
        accounts.require(len(jobs) < 16, "network")
        ticket = secrets.token_hex(12)
        a._im_revision += 1
        future = _reads.submit(a.transport, "im_sync", token=token, **fields,
                               **offline_reply.presence(a), offlineCapable=True)
        jobs[ticket] = (key, future, time.monotonic() + 45)
    else:
        accounts.require(isinstance(ticket, str) and ticket in jobs and jobs[ticket][0] == key,
                         "changed")
        future = jobs[ticket][1]
        if req.get("discard") is True:
            jobs.pop(ticket)
            future.cancel()
            return None, None
    if not future.done():
        return ticket, None
    jobs.pop(ticket)
    return None, future.result()


def record_pair(account, data):
    if not account.usable:
        return
    try:
        ready = data.get("active") and data.get("approved") and not data.get("departed")
        with database(account, create=bool(ready)) as pages:
            if ready:
                pages.write("pair", pick(data, ("room", "peer", "tasks")))
            elif pages:
                pages.remove("pair")
    except Exception:
        return


def restore(account, pairing=None):
    """Return an initial view only after the existing online identity check."""
    import accounts
    import twin_history

    if not account.usable:
        return None
    identity = account.uid, account.epoch
    folder = accounts.folder(account.base, account.uid)
    seed = dict(active=account.uid, space=account.epoch, loginId=account.roots.get(account.uid),
                tenant=account.current.get("tenant"), rooms=[], twins=[])
    remaining = MAX_RESTORE
    try:
        with database(account) as pages:
            lists = pages.read("lists") if pages else None
            list_size = len(encode(lists))
            if lists and list_size <= remaining:
                seed["lists"] = lists
                remaining -= list_size
                visible = {r["id"]: channel(r) for r in lists["rooms"]}
                for name in pages.rooms()[:MAX_ROOMS]:
                    page = pages.read(name)
                    if page and visible.get(name[5:]) == page["channel"]:
                        size = len(encode(page))
                        if size <= remaining:
                            seed["rooms"].append(page)
                            remaining -= size
            if pages and pairing and not account.peer_blocked and not pairing.get("departed"):
                pair = pages.read("pair")
                if pair and pair["room"] == pairing["pin"][:16] and pair["peer"] == pairing["peer"]:
                    pair["tasks"] = [t for t in pair["tasks"] if time.time() - t["at"] < 86400]
                    pair["project"] = pairing["project"]
                    size = len(encode(pair))
                    if size <= remaining:
                        seed["pair"] = pair
                        remaining -= size
    except Exception:
        pass
    # Twin history already lives in the private space DB. Do not duplicate it.
    path = folder / "memory.sqlite3"
    if path.is_file():
        try:
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0.15)) as db:
                db.row_factory = sqlite3.Row
                link_twin_authors(account, [m for page in seed["rooms"] for m in page["lines"]], db)
                # Older read-only snapshots can predate the preferences table.
                has_prefs = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='prefs'").fetchone()
                def read_pref(key, default=""):
                    item = has_prefs and db.execute("SELECT v FROM prefs WHERE k=?", (key,)).fetchone()
                    return item[0] if item else default
                store = SimpleNamespace(db=db, folder=folder, get=read_pref)
                accounts.setup_sources(store, account.base, identity)
                index = twin_history.threads(store)
                remaining -= len(encode(index))
                if remaining >= 0:
                    seed["index"] = index
                    for thread in index["threads"][:12]:
                        tid = thread["twin"]
                        page = dict(id=tid, lines=twin_history.history(store, {"id": tid})["lines"])
                        size = len(encode(page))
                        if size <= remaining:
                            seed["twins"].append(page)
                            remaining -= size
        except Exception:
            pass
    if account.usable and identity == (account.uid, account.epoch):
        return seed
    return None
