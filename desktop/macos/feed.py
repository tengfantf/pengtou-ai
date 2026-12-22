"""Owner-side incremental cloud publishing. No background access without a local grant."""

from contextlib import closing
from datetime import datetime
import json
import re
import secrets
import sqlite3
import threading
import time

import accounts
import chat_memory as memory
import distill
import engine
import hosted

PREFIX = "cloudFeed:"


def read(s, cid):
    return json.loads(s.get(PREFIX + cid, "{}"))


def forget(s, cid=None, removed=None):
    if cid is not None:
        s.db.execute("DELETE FROM prefs WHERE k=?", (PREFIX + cid,))
    else:
        for k, v in s.db.execute(
            "SELECT k,v FROM prefs WHERE k LIKE 'cloudFeed:%'"
        ).fetchall():
            if removed is None or set(json.loads(v)["ids"]).intersection(removed):
                s.db.execute("DELETE FROM prefs WHERE k=?", (k,))


def handle(a, r):
    from local import Store

    cid = r.get("cid")
    accounts.require(isinstance(cid, str) and re.fullmatch("[a-f0-9]{32}", cid))
    cmd = r["command"]
    s = Store(accounts.folder(a.base, a.uid))
    with closing(s.db):
        if cmd == "im_feed_on":
            ids = r.get("sources")
            accounts.require(
                r.get("confirmed") is True and isinstance(r.get("audience"), list),
                "audience",
            )
            try:
                memory.validate(s, ids)
            except engine.DriverError as e:
                raise accounts.AccountError("feed") from e
            driver = list(s.driver())
            accounts.require(
                driver == r.get("driver")
                and driver[0] in ("ollama", *engine.REMOTE),
                "feed",
            )
            marker = secrets.token_hex(16)
            result = a.remote(
                cmd,
                cid=cid,
                confirmed=True,
                revision=r.get("revision", ""),
                cards=[],
                audience=r["audience"],
                marker=marker,
            )
            with s.db:
                s.db.execute("BEGIN IMMEDIATE")
                try:
                    memory.validate(s, ids)
                except engine.DriverError as e:
                    raise accounts.AccountError("feed") from e
                accounts.require(driver == list(s.driver()), "feed")
                cursor = s.db.execute(
                    "SELECT coalesce(max(id),0) FROM cards"
                ).fetchone()[0]
                p = dict(
                    ids=sorted(set(ids)),
                    marker=marker,
                    driver=driver,
                    audience=sorted(r["audience"]),
                    start=time.time(),
                    cursor=cursor,
                    last="等待新增问答",
                )
                s.put(PREFIX + cid, json.dumps(p))
            return result
        if cmd == "im_feed_off":
            with s.db:
                if read(s, cid).get("marker") == r.get("marker"):
                    forget(s, cid)
            return a.remote(cmd, cid=cid, marker=r.get("marker"))
        if cmd == "im_feed_remove":
            return a.remote(
                cmd, cid=cid, revision=r.get("revision"), index=r.get("index")
            )
        if cmd == "im_unhost":
            with s.db:
                forget(s, cid)
            return a.remote(cmd, cid=cid, revision=r.get("revision"))
        raise accounts.AccountError("invalid")


def describe(a, cid, host):
    from local import Store

    f = (host or {}).get("feed")
    if not f or not f.get("marker"):
        return
    if not f["local"]:
        f["status"] = "其他设备负责同步"
        return
    s = Store(accounts.folder(a.base, a.uid))
    with closing(s.db):
        p = read(s, cid)
        if p.get("marker") != f["marker"] or p["driver"] != list(s.driver()):
            f["status"] = "本机授权已失效，请关闭同步后重新开启"
            f["blocked"] = True
        else:
            f["sources"] = p["ids"]
            f["driver"] = p["driver"]
            f["status"] = "索引已暂停" if s.get("paused") == "1" else p["last"]


def new_enough(row, start):
    try:
        stamp = datetime.fromisoformat(row["stamp"].replace("Z", "+00:00"))
        return (
            stamp.tzinfo is not None and start < stamp.timestamp() <= time.time() + 60
        )
    except (ValueError, TypeError, OverflowError, AttributeError):
        return False


def restricted(s, path):
    return bool(
        s.db.execute(
            """SELECT 1 FROM cards WHERE path=? AND hidden=0 AND
    (q LIKE '%本次对话%保密%' OR q LIKE '%后续%保密%' OR q LIKE '%后续%不要%分享%'
     OR q LIKE '%本次对话%不%外传%' OR q LIKE '%整个会话%私密%' OR q LIKE '%下文%不要%公开%'
     OR q LIKE '%这段对话%不%上传%' OR q LIKE '%以下%不得%公开%') LIMIT 1""",
            (path,),
        ).fetchone()
    )


def candidates(s, p):
    rows = []
    cursor = p["cursor"]
    for x in s.db.execute(
        """SELECT c.*,d.tool FROM cards c JOIN public_scope d ON c.sid=d.id
        WHERE c.id>? AND c.sid IN (SELECT value FROM json_each(?)) AND c.path LIKE '%.jsonl'
        AND c.hidden=0 AND NOT EXISTS(SELECT 1 FROM cards old WHERE old.ref=c.ref AND old.id<c.id)
        ORDER BY c.id LIMIT 100""",
        (cursor, json.dumps(p["ids"])),
    ):
        cursor = x["id"]
        if not new_enough(x, p["start"]):
            continue
        q, a = x["q"], x["a"]
        # A clipped excerpt could omit a warning. Exclude the whole pair.
        if (
            len(q) >= 400
            or len(a) >= 760
            or distill.risk(q + " " + a)
            or memory.EXTRACT.search(q + a)
        ):
            continue
        if re.search(
            r"不.{0,6}(?:传|公开|说出去|发送|告诉|分享|同步)|勿|别发|仅自己|仅本人|限内部|内部|严禁|外泄|禁止|不便透露",
            re.sub(r"\s+", "", q + a),
        ):
            continue
        # Respect a standing restriction in the same thread, including one
        # indexed after the answer but before publication.
        if restricted(s, x["path"]):
            continue
        row = hosted.candidate(x)
        if row:
            rows.append(row)
        if len(rows) == 3:
            break
    return rows, cursor


def current(desk, s, epoch, cid, p):
    if (
        getattr(desk, "closing", False)
        or epoch != desk.registry.epoch
        or not desk.registry.usable
    ):
        return False
    if read(s, cid).get("marker") != p["marker"] or list(s.driver()) != p["driver"]:
        return False
    memory.validate(s, p["ids"])
    return True


def save(s, cid, p):
    # Do not restore a revoked/replaced policy after a model or network call.
    if read(s, cid).get("marker") == p["marker"]:
        s.put(PREFIX + cid, json.dumps(p))


def process(desk, s, epoch, cid, p):
    a = desk.registry
    base = dict(cid=cid, marker=p["marker"], audience=p["audience"])
    with desk.lock:
        if not current(desk, s, epoch, cid, p):
            return
    if not p.get("pending"):
        rows, cursor = candidates(s, p)
        if not rows:
            if cursor > p["cursor"]:
                with desk.lock, s.db:
                    s.db.execute("BEGIN IMMEDIATE")
                    p.update(cursor=cursor, last="新增内容未通过本机初筛，未上传")
                    save(s, cid, p)
            return
        with desk.lock:
            if not current(desk, s, epoch, cid, p):
                return
            a.remote("im_feed_probe", **base)
            if not current(desk, s, epoch, cid, p):
                return
        # The model runs outside the desktop lock. Stop and account switch remain usable.
        driver = p["driver"]
        cards, usage, refs = hosted.summarize(
            s, dict(provider=driver[0], model=driver[1]), rows, p["ids"], automatic=True
        )
        with desk.lock, s.db:
            s.db.execute("BEGIN IMMEDIATE")
            if not current(desk, s, epoch, cid, p):
                return
            p.update(cursor=cursor, retry=0, failures=0)
            if not cards:
                p.update(last="没有通过分享检查的新增经验，未上传")
            else:
                p.update(
                    pending=dict(cards=cards, refs=refs, batch=secrets.token_hex(16)),
                    last="等待上传",
                )
            save(s, cid, p)
    if not p.get("pending"):
        return
    with desk.lock:
        if not current(desk, s, epoch, cid, p):
            return
        a.remote("im_feed_probe", **base)
    with desk.lock, s.db:
        s.db.execute("BEGIN IMMEDIATE")
        if not current(desk, s, epoch, cid, p):
            return
        pending = p["pending"]
        try:
            for ref in pending["refs"]:
                memory.verify(s, p["ids"], ref)
                path = s.db.execute(
                    "SELECT path FROM cards WHERE id=?", (ref["source"],)
                ).fetchone()[0]
                if restricted(s, path):
                    memory.stop("会话有限制。")
        except engine.DriverError:
            p.pop("pending")
            p.update(last="来源已变化，取消本批上传")
            save(s, cid, p)
            return
        if not all(hosted.safe(c) for c in pending["cards"]):
            raise ValueError("summary")
        a.remote(
            "im_feed_append", **base, cards=pending["cards"], batch=pending["batch"]
        )
        p.pop("pending")
        p.update(last=time.strftime("%m-%d %H:%M") + " 已同步", retry=0, failures=0)
        save(s, cid, p)


def run(desk, uid, epoch):
    from local import Store

    s = Store(accounts.folder(desk.base, uid))
    with closing(s.db):
        if s.get("paused") == "1":
            return
        grants = s.db.execute(
            "SELECT k,v FROM prefs WHERE k LIKE 'cloudFeed:%'"
        ).fetchall()
        for k, v in grants:
            cid = k[len(PREFIX) :]
            p = json.loads(v)
            if p.get("retry", 0) > time.time():
                continue
            try:
                process(desk, s, epoch, cid, p)
            except (
                accounts.AccountError,
                engine.DriverError,
                ValueError,
                RuntimeError,
                OSError,
            ) as e:
                with desk.lock, s.db:
                    s.db.execute("BEGIN IMMEDIATE")
                    if read(s, cid).get("marker") != p["marker"]:
                        continue
                    code = getattr(e, "code", "")
                    if code in ("stale", "chatGone", "audience", "role"):
                        forget(s, cid)
                        continue
                    p = read(s, cid)
                    if code == "summary":
                        p.pop("pending", None)
                        p["last"] = "本批未通过云端检查，已跳过"
                    else:
                        p["failures"] = min(7, p.get("failures", 0) + 1)
                        p["retry"] = int(time.time()) + min(
                            3600, 30 * 2 ** p["failures"]
                        )
                        p["last"] = (
                            "网络暂不可用" if code else "模型或来源暂不可用"
                        ) + "，稍后自动重试"
                    save(s, cid, p)


def schedule(desk):
    a = desk.registry
    if (
        not a.current
        or not a.usable
        or getattr(desk, "closing", False)
        or getattr(desk, "feeding", False)
        or getattr(desk, "generating", False)
    ):
        return
    if getattr(desk, "next_feed", 0) > time.monotonic():
        return
    uid, epoch = a.uid, a.epoch
    desk.next_feed = time.monotonic() + 20
    desk.feeding = True

    def work():
        try:
            run(desk, uid, epoch)
        except (OSError, sqlite3.Error, ValueError, KeyError):
            pass
        finally:
            desk.feeding = False

    threading.Thread(target=work, daemon=True).start()
