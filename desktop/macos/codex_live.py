"""Read only new questions from a single explicitly bound local Codex thread.
No transcript edits, no replay on start, no stored question text. Native hooks take precedence.
"""

import datetime
import json
import os
import re
import stat
import time
from contextlib import closing
from pathlib import Path

import assist
import distill
import discovery

GRACE = 1.2
MAX_LINE = 32768
MAX_BATCH = 2 * 1024 * 1024


def locator(home, path, thread):
    root = (home / ".codex/sessions").resolve()
    path = Path(path)
    if path.is_symlink() or not path.is_file():
        raise ValueError("无效会话路径")
    rel = path.resolve().relative_to(root)
    if not re.fullmatch(r"\d{4}/\d{2}/\d{2}/rollout-[^/]+\.jsonl", rel.as_posix()):
        raise ValueError("非本机会话")
    with path.open("rb") as f:
        meta = assist.cx.metadata(f)
    if (
        not thread
        or assist.thread_scope(meta, meta.get("id") or meta.get("session_id")) != thread
    ):
        raise ValueError("会话身份不符")
    return {"date": rel.parent.as_posix(), "file": assist.digest(path.name)}


def locate(home, route):
    pin = route.get("live") or {}
    if not re.fullmatch(r"\d{4}/\d{2}/\d{2}", pin.get("date", "")):
        return
    folder = home / ".codex/sessions" / pin["date"]
    path = next(
        (
            p
            for p in folder.glob("rollout-*.jsonl")
            if assist.digest(p.name) == pin["file"]
        ),
        None,
    )
    if path and locator(home, path, route["thread"]) == pin:
        return path


def allowed(room, db):
    if (
        not room
        or room.retired
        or not room.work
        or not room.listener
        or room.c.get("assist")
    ):
        return
    a = room.directory
    if (
        not a.usable
        or not a.current
        or not a.current.get("tenant")
        or a.epoch != room.epoch
        or distill.get(db, "paused") == "1"
    ):
        return
    grant = assist.grants(db).get("discovery")
    if (
        not grant
        or not grant.get("thread")
        or not grant.get("live")
        or grant.get("ids")
        or grant.get("status") == "changed"
    ):
        return
    twin = assist.actor(db, grant["twin"])
    if twin and twin["mode"] == "shared":
        return grant


def parse(line, now):
    """Only a plain user message. Ignore model text, tool results, file attachments and metadata."""
    if len(line) > MAX_LINE or b'"response_item"' not in line or b'"user"' not in line:
        return
    try:
        item = json.loads(line)
        if item["type"] != "response_item":
            return
        msg = item["payload"]
        if (
            msg["type"] != "message"
            or msg["role"] != "user"
            or len(msg["content"]) != 1
        ):
            return
        block = msg["content"][0]
        if block["type"] != "input_text" or not isinstance(block["text"], str):
            return
        at = datetime.datetime.fromisoformat(
            item["timestamp"].replace("Z", "+00:00")
        ).timestamp()
        if not -3 <= now - at <= 45:
            return
        text = block["text"].strip()
        if (
            not text
            or text.startswith(("<", "# Files", "# Context"))
            or not assist.INTENT.search(text)
        ):
            return
        keys = discovery.signals(text)
        if discovery.valid(keys):
            return keys
    except (
        TypeError,
        ValueError,
        AttributeError,
        IndexError,
        KeyError,
        RecursionError,
        OverflowError,
    ):
        return


class Watch:
    def __init__(self):
        self.reset()

    def reset(self):
        self.pin = None
        self.path = None
        self.pos = 0
        self.file_id = None
        self.pending = {}
        self.discard = False

    def tick(self, room):
        if not room or room.retired or not room.work or not room.listener:
            self.reset()
            return
        with closing(distill.db_open(room.root.parent)) as db:
            route = allowed(room, db)
        if not route:
            self.reset()
            return
        pin = (room.epoch, route["token"], route["live"], route["thread"])
        if self.pin != pin:
            self.reset()
            self.path = locate(room.home, route)
            if not self.path:
                return
            self.pin = pin
        with self.path.open("rb") as fh:
            info = os.fstat(fh.fileno())
            if not stat.S_ISREG(info.st_mode) or self.path.is_symlink():
                self.reset()
                return
            fid = (info.st_dev, info.st_ino)
            if (
                self.file_id is None
                or self.file_id != fid
                or info.st_size < self.pos
                or info.st_size - self.pos > MAX_BATCH
            ):
                self.pending.clear()
                meta = assist.cx.metadata(fh)
                if (
                    assist.thread_scope(meta, meta.get("id") or meta.get("session_id"))
                    != route["thread"]
                ):
                    self.reset()
                    return
                self.file_id = fid
                self.pos = info.st_size
                fh.seek(max(0, self.pos - 1))
                self.discard = fh.read(1) != b"\n"
                return
            fh.seek(self.pos)
            chunk = fh.read(info.st_size - self.pos)
        now = time.time()
        for line in chunk.splitlines(keepends=True):
            if not line.endswith(b"\n"):
                if len(line) > MAX_LINE or self.discard:
                    self.discard = True
                    self.pos += len(line)
                break
            self.pos += len(line)
            if self.discard:
                self.discard = False
                continue
            keys = parse(line, now)
            if keys and len(self.pending) < 6:
                self.pending.setdefault(tuple(keys), time.monotonic() + GRACE)
        for keys, due in list(self.pending.items()):
            if time.monotonic() < due:
                continue
            self.pending.pop(keys)
            if time.monotonic() - due > 35:
                continue
            with room.lock:
                with closing(distill.db_open(room.root.parent)) as db:
                    current = allowed(room, db)
                    if not current or current["token"] != route["token"]:
                        return
                # Same atomic reservation, daily budget, per-topic cooldown and enterprise policy.
                assist.chat_process(
                    room,
                    "",
                    route["thread"],
                    "",
                    time.monotonic() + 6,
                    list(keys),
                    route["thread"],
                    source="desktop",
                )
            break


def run(desk, done):
    watcher = Watch()
    while not done.is_set():
        try:
            watcher.tick(desk.room)
        except Exception:
            # Fail closed on an unavailable transcript, locked database or changed identity.
            watcher.reset()
        done.wait(0.6 if watcher.pin else 3)


def take(room):
    if not room or not getattr(room, "live_notice", None):
        return {}
    with room.lock:
        item = room.live_notice
        room.live_notice = None
        with closing(distill.db_open(room.root.parent)) as db:
            grant = allowed(room, db)
        if (
            not grant
            or grant["token"] != item["token"]
            or time.time() - item["at"] > 30
        ):
            return {}
        return dict(
            hint=item["hint"],
            source=item["source"],
            cardId=item["cardId"],
            matchedTags=item["matchedTags"],
            space=room.epoch,
        )


def resolve_hint(room, hint):
    """Some hosts omit transcript_path. Only resolve against the local pin and verified owner."""
    if not isinstance(hint, str) or not re.fullmatch("[0-9a-f]{64}", hint):
        return ""
    with closing(distill.db_open(room.root.parent)) as db:
        route = allowed(room, db)
    if not route:
        return ""
    path = locate(room.home, route)
    if not path:
        return ""
    with path.open("rb") as f:
        meta = assist.cx.metadata(f)
    session = meta.get("id") or meta.get("session_id")
    if not session or assist.digest("session:" + session) != hint:
        return ""
    return assist.thread_scope(meta, session)
