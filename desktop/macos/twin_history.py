"""Owner conversations live in the active space DB, separate from human IM."""
import json
import secrets
import sqlite3
import time

import source_links
import twins

SCHEMA = """
CREATE TABLE IF NOT EXISTS twin_im_reply(
  seq INTEGER PRIMARY KEY, twin TEXT NOT NULL, sent INTEGER NOT NULL,
  kind TEXT NOT NULL, cid TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS twin_im_stream ON twin_im_reply(twin,sent DESC);
CREATE TABLE IF NOT EXISTS twin_sending(token TEXT PRIMARY KEY, twin TEXT, sent INTEGER);
CREATE TABLE IF NOT EXISTS twin_chat(
  nonce TEXT PRIMARY KEY, twin TEXT NOT NULL, name TEXT NOT NULL,
  sent INTEGER NOT NULL, kind TEXT NOT NULL, query TEXT NOT NULL,
  reply TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS twin_chat_stream ON twin_chat(twin,sent DESC,nonce DESC);
CREATE INDEX IF NOT EXISTS twin_chat_pending ON twin_chat(sent,nonce) WHERE synced=0;
"""
IM_CURSOR = "twin_reply_cursor"
DAY = 86400000
LIMIT_MESSAGE = "该分身今日回复已达上限，请在「我的分身 → 统计看板」调整，或明天再试。"
CURSOR = "twin_chat_cursor"
COLUMNS = "nonce,twin,name,sent,kind,query,reply"
PAGE = 25


def check(store):
    twins.require(not getattr(store, "shared", False) and source_links.active(store))


def today():
    # All participants, including an offline twin's caller, share one reset time.
    offset = 8 * 3600000
    return (time.time_ns() // 1000000 + offset) // DAY * DAY - offset


def check_limit(store, ref):
    twin = twins.resolve(store, ref)
    tid, start = twin["id"], today()
    own, im, pending = store.db.execute("""
        SELECT (SELECT count(*) FROM twin_chat WHERE twin=?1 AND sent>=?2 AND sent<?3 AND kind IN ('chat','task')),
               (SELECT count(*) FROM twin_im_reply WHERE twin=?1 AND sent>=?2 AND sent<?3),
               (SELECT count(*) FROM twin_sending WHERE twin=?1 AND sent>=?2 AND sent>?4)
        """, (tid, start, start + DAY, time.time_ns() // 1000000 - 120000)).fetchone()
    limit = twin["dailyReplyLimit"]
    twins.require(own + im + pending < limit, LIMIT_MESSAGE)
    return dict(id=tid, limit=limit, own=own, start=start)


def record_im(db, event):
    db.execute("""INSERT INTO twin_im_reply(seq,twin,sent,kind,cid) VALUES(:seq,:twin,:sent,:kind,:cid)
        ON CONFLICT(seq) DO UPDATE SET sent=excluded.sent,kind=excluded.kind,cid=excluded.cid,twin=excluded.twin""", event)


def send_im(store, twin, remote, op, **fields):
    # Reserve across processes without holding a SQLite lock during transport.
    token = secrets.token_hex(16)
    with store.db:
        store.db.execute("BEGIN IMMEDIATE")
        now = time.time_ns() // 1000000
        store.db.execute("DELETE FROM twin_sending WHERE sent<=?", (now - 120000,))
        quota = check_limit(store, twin)
        store.db.execute("INSERT INTO twin_sending VALUES(?,?,?)", (token, twin["id"], now))
    event = None
    try:
        result = remote(op, replyTwin=quota, **fields)
        event = result.pop("replyEvent", None)
        if not event:  # Previous servers only acknowledge receipt.
            kind = {"im_answer":"auto", "im_send":"delegate", "im_followup_answer":"followup"}[op]
            seq = -fields["seq"] if op == "im_followup_answer" else result["seq"]
            event = dict(seq=seq, twin=twin["id"], cid=fields["cid"], kind=kind, sent=time.time_ns() // 1000000)
        return result
    finally:
        try:
            with store.db:
                store.db.execute("DELETE FROM twin_sending WHERE token=?", (token,))
                if event:
                    record_im(store.db, event)
        except sqlite3.Error:
            # Acknowledged messages are reconciled by the next history sync.
            pass


def daily_usage(store, ids, start=None):
    start = today() if start is None else start
    return dict(store.db.execute("""
        SELECT value,
          (SELECT count(*) FROM twin_chat WHERE twin=value AND sent>=?2 AND sent<?3 AND kind IN ('chat','task')) +
          (SELECT count(*) FROM twin_im_reply WHERE twin=value AND sent>=?2 AND sent<?3)
        FROM json_each(?1)""", (json.dumps(ids), start, start + DAY)))


def stats(store, req):
    check(store)
    days, tid = req.get("days", 7), req.get("id") or ""
    twins.require(type(days) is int and days in (1, 7, 30))
    ids = [x["id"] for x in twins.read(store)["items"]]
    twins.require(not tid or tid in ids)
    start = today()
    since = start - (days - 1) * DAY
    args = (json.dumps([tid] if tid else ids), since, start + DAY)
    events = """
      WITH selected AS (SELECT value AS id FROM json_each(?1)),
      events AS (
        SELECT twin,sent,kind,NULL AS cid,nonce,NULL AS seq FROM twin_chat
          WHERE twin IN (SELECT id FROM selected) AND sent>=?2 AND sent<?3 AND kind IN ('chat','task')
        UNION ALL
        SELECT twin,sent,kind,cid,NULL,seq FROM twin_im_reply
          WHERE twin IN (SELECT id FROM selected) AND sent>=?2 AND sent<?3
      ) """
    with store.db:
        store.db.execute("BEGIN")
        usage = daily_usage(store, ids, start)
        counts = dict(store.db.execute(events + "SELECT kind,count(*) FROM events GROUP BY kind", args))
        rooms = store.db.execute(events + "SELECT count(DISTINCT cid) FROM events", args).fetchone()[0]
        trend = [0] * days
        for index, count in store.db.execute(events + """
          SELECT (sent-?2)/86400000 AS bucket,count(*) FROM events GROUP BY bucket""", args):
            trend[index] = count
        recent = [dict(row) for row in store.db.execute(events + """
          SELECT e.twin,e.sent,e.kind,e.cid,e.seq,substr(c.query,1,96) AS question,substr(c.reply,1,128) AS answer
          FROM (SELECT * FROM events ORDER BY sent DESC LIMIT 20) e
          LEFT JOIN twin_chat c ON e.nonce=c.nonce ORDER BY e.sent DESC""", args)]
    return dict(usage=usage, counts=counts, rooms=rooms, trend=trend, since=since, recent=recent)


def append(store, twin, query, reply, kind="chat", asked=None):
    # Caller holds the transaction. A completed task is archived in the same
    # commit that consumes its checkpoint, including on background completion.
    check(store)
    check_limit(store, twin)
    nonce = secrets.token_hex(16)
    sent = time.time_ns() // 1_000_000
    latest = store.db.execute(
        "SELECT max(sent) FROM twin_chat WHERE twin=?", (twin["id"],)
    ).fetchone()[0]
    if latest is not None:
        sent = max(sent, latest + 1)
    store.db.execute(
        "INSERT INTO twin_chat (" + COLUMNS + ") VALUES(?,?,?,?,?,?,?)",
        (nonce, twin["id"], twin["name"], sent, kind, query, reply),
    )
    if type(asked) is int and 0 < asked <= sent:
        store.put("chatAsked:" + nonce, asked)
    return nonce


def threads(store):
    check(store)
    rows = store.db.execute("""
        SELECT twin, name, sent, nonce, kind, substr(coalesce(nullif(reply,''),query),1,100) AS preview
        FROM twin_chat WHERE nonce IN (
            SELECT (SELECT nonce FROM twin_chat WHERE twin=c.twin ORDER BY sent DESC,nonce DESC LIMIT 1)
            FROM (SELECT DISTINCT twin FROM twin_chat) c
        ) ORDER BY sent DESC,nonce DESC""")
    return dict(
        threads=[dict(row) for row in rows],
        pending=[row[0] for row in store.db.execute(
            "SELECT DISTINCT twin FROM twin_chat WHERE synced=0"
        )],
    )


def chat_line(store, row):
    line = dict(row)
    nonce = line["nonce"]
    if asked := store.get("chatAsked:" + nonce):
        line["asked"] = int(asked)
    if line["kind"] == "file":
        line["attachment"] = json.loads(store.get("chatFile:" + nonce, "null"))
    if line["kind"] == "task" and (helper := store.get("helper:" + nonce)):
        line["helper"] = json.loads(helper)
    return line


def saved_line(store, nonce):
    return chat_line(store, store.db.execute(
        "SELECT nonce,name,sent,kind,query,reply FROM twin_chat WHERE nonce=?", (nonce,)
    ).fetchone())


def history(store, req):
    check(store)
    tid = req["id"]
    before = req.get("before")
    cursor = ""
    args = [tid]
    if before:
        cursor = " AND (sent,nonce)<(SELECT sent,nonce FROM twin_chat WHERE twin=? AND nonce=?)"
        args.extend([tid, before])
    rows = store.db.execute(
        "SELECT nonce,name,sent,kind,query,reply FROM twin_chat WHERE twin=?" + cursor
        + " ORDER BY sent DESC,nonce DESC LIMIT ?", (*args, PAGE + 1)
    ).fetchall()
    lines = [chat_line(store, row) for row in reversed(rows[:PAGE])]
    return dict(lines=lines, older=len(rows) > PAGE)


def context(store, twin):
    # Task results can include sensitive outputs. Never replay them into a model.
    from local import clean

    check(store)
    rows = store.db.execute(
        """SELECT query,reply FROM twin_chat WHERE twin=? AND kind='chat'
           ORDER BY sent DESC,nonce DESC LIMIT 6""", (twin["id"],)
    ).fetchall()
    return [{"提问": clean(q, 400), "回答": clean(a, 600)} for q, a in reversed(rows)]


def restore(store, tid):
    # Other devices have no local model, tools, credentials or memory grants for
    # this ID. Recreate only a named, private profile on explicit owner action.
    with store.db:
        store.db.execute("BEGIN IMMEDIATE")
        check(store)
        roster = twins.read(store)
        row = store.db.execute(
            "SELECT name FROM twin_chat WHERE twin=? ORDER BY sent DESC,nonce DESC LIMIT 1",
            (tid,),
        ).fetchone()
        twins.require(row and all(t["id"] != tid for t in roster["items"]))
        names = {t["name"].casefold() for t in roster["items"]}
        name = row[0]
        n = 1
        while name.casefold() in names:
            n += 1
            suffix = " " + str(n)
            name = row[0][: max(1, (20 - len(suffix)) // 2)] + suffix
        roster["items"].append(dict(twins.DEFAULT, id=tid, name=name, mode="private",
                                    rev=secrets.token_hex(12)))
        if not roster["active"]:
            roster["active"] = tid
        twins.write(store, roster)


def sync(store, remote):
    """Never hold a local DB write lock while waiting on the network."""
    check(store)
    after = int(store.get(CURSOR, 0))
    out = []
    size = 0
    for row in store.db.execute(
        "SELECT " + COLUMNS + " FROM twin_chat WHERE synced=0 ORDER BY sent,nonce LIMIT 8"
    ):
        item = dict(row)
        if asked := store.get("chatAsked:" + row["nonce"]):
            item["asked"] = int(asked)
        size += len(json.dumps(item, ensure_ascii=False).encode())
        if out and size > 480000:
            break
        out.append(item)
    cursor = int(store.get(IM_CURSOR, 0))
    # Piggyback display names only for twins that have actually spoken in IM.
    # Never publish a fresh install's implicit default over another device.
    labels = []
    if profiles := store.get(twins.KEY):
        labels = [list(row) for row in store.db.execute("""
            SELECT json_extract(p.value,'$.id'),json_extract(p.value,'$.name'),CAST(COALESCE(t.v,'0') AS INTEGER)
            FROM json_each(?, '$.items') p
            LEFT JOIN prefs t ON t.k='twinRenamed:' || (json_extract(p.value,'$.id'))
            WHERE EXISTS(SELECT 1 FROM twin_im_reply e WHERE e.twin=(json_extract(p.value,'$.id')))
            """, (profiles,))]
    data = remote("im_twin_sync", after=after, turns=out, replyAfter=cursor,
                  **({"imNames": labels} if labels else {}))
    twins.require(data.get("accepted") == [x["nonce"] for x in out])
    with store.db:
        store.db.execute("BEGIN IMMEDIATE")
        check(store)
        twins.require(int(store.get(CURSOR, 0)) == after)
        store.db.executemany(
            "UPDATE twin_chat SET synced=1 WHERE nonce=?", [(x["nonce"],) for x in out]
        )
        for row in data["turns"]:
            twins.require(row["seq"] > after)
            after = row["seq"]
            if row.get("asked"):
                store.put("chatAsked:" + row["nonce"], row["asked"])
            if row.get("attachment") and row["kind"] == "file":
                store.put("chatFile:" + row["nonce"], json.dumps(row["attachment"]))
            store.db.execute(
                "INSERT INTO twin_chat (" + COLUMNS + ",synced) VALUES(?,?,?,?,?,?,?,1)"
                " ON CONFLICT(nonce) DO NOTHING",
                tuple(row[name] for name in COLUMNS.split(",")),
            )
        for event in data.get("replyEvents", []):
            twins.require(event["seq"] > cursor)
            cursor = event["seq"]
            record_im(store.db, event)
        if cursor > int(store.get(IM_CURSOR, 0)):
            store.put(IM_CURSOR, cursor)
        if data["turns"]:
            store.put(CURSOR, after)
    result = threads(store)
    return dict(result, more=bool(result["pending"] or data["more"]))
