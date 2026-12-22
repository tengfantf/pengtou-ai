"""The account owner's shared local library and reviewed, versioned exports."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json, re, secrets, sqlite3, time
import accounts, engine, skill_sync

TYPES = {"memory": "记忆", "note": "经验", "tool": "工具"}
PREFIX = "碰头共享库 · "
HEADER = "PT-LIBRARY-1\n"
_reads = ThreadPoolExecutor(max_workers=6, thread_name_prefix="library-read")


def list_job(a, uid, fresh=False, *, prepare_next=False):
    # One read-only directory per verified identity. Never cache bodies, grants
    # or permissions. The inbox always subtracts current local imports.
    now = time.monotonic()
    token = a.session(uid)
    scope = (a.roots.get(uid), token, a.profiles[uid].copy())
    entry = a._resource_lists.get(uid)
    if entry and not fresh:
        saved, start, job, renewal = entry
        if saved == scope:
            # Warm the next directory while the current one is still valid.
            # Keep the 30s deadline and never extend it on failed refreshes.
            if renewal and (renewal[1].done() or now - start >= 30):
                start, job = renewal
                renewal = None
                a._resource_lists[uid] = (scope, start, job, None)
            if now - start < 30 and not job.cancelled():
                if not job.done():
                    return job
                if job.exception() is None:
                    if prepare_next and not renewal and now - start >= 20:
                        next_job = _reads.submit(a.transport, "skill_list", token=token)
                        a._resource_lists[uid] = (scope, start, job, (now, next_job))
                    return job
    job = _reads.submit(a.transport, "skill_list", token=token)
    a._resource_lists[uid] = (scope, now, job, None)
    return job


def prepare(a):
    # Start the next check while the space is still active. A tab switch
    # can use the reply only after full session and directory validation.
    now = accounts.stamp()
    if (not a.error and a.roots.get(a.uid) and a.uid not in a._resource_checks
            and 0 < a.next_check - now <= 17):
        token = a.session(a.uid)
        a._resource_checks[a.uid] = (now, token, _reads.submit(a.transport, "check", token=token))
    # Never activate another company or issue a login to warm a tab.
    if a.current.get("tenant"):
        list_job(a, a.uid, prepare_next=True)
    try:
        root = Personal(a).uid
        list_job(a, root, prepare_next=True)
        # The personal session already authorizes the shared inbox. Check it
        # alongside the inbox before the first return from a company tab.
        if (not a.error and root != a.uid and a.roots.get(a.uid) == root
                and root not in a._resource_checks and root not in a._resource_leases):
            token = a.session(root)
            a._resource_checks[root] = (now, token, _reads.submit(a.transport, "check", token=token))
    except accounts.AccountError:
        pass  # The actual shared tab will report any credential error.


def background_read(a, r):
    """Only run the remote read off the serialized desktop channel.

    The account thread still owns authorization, local DB access and decoding.
    Polls repeat the normal space check before consuming any result.
    """
    cmd = r["command"]
    accounts.require(a.usable, "locked")
    shared = cmd != "skill_list" or r.get("shared") is True
    uid = Personal(a).uid if shared else a.uid
    fields = {}
    if cmd == "library_read":
        fields = dict(id=r["id"], version=r["version"], packVersion=1)
        accounts.require(all(isinstance(fields[k], str) for k in ("id", "version")))
    if cmd != "skill_list":
        accounts.require(r.get("kind") in TYPES)
    op = "skill_vault" if fields else "skill_list"
    key = (a.epoch, uid, op, fields.get("id"), fields.get("version"))
    jobs = a._library_reads
    ticket = r.get("ticket")
    if ticket is None:
        # Bound abandoned reads when a tab is closed before its next poll.
        if len(jobs) >= 32:
            for k in list(jobs):
                if jobs[k][1].done():
                    del jobs[k]
        accounts.require(len(jobs) < 32, "network")
        ticket = secrets.token_hex(12)
        job = (list_job(a, uid, r.get("fresh") is True) if op == "skill_list"
               else _reads.submit(a.transport, op, token=a.session(uid), **fields))
        jobs[ticket] = (key, job)
    else:
        accounts.require(isinstance(ticket, str) and ticket in jobs and jobs[ticket][0] == key, "changed")
        job = jobs[ticket][1]
        if r.get("discard") is True:
            del jobs[ticket]
            if op != "skill_list":
                job.cancel()
            return None, None
    if not job.done():
        return ticket, None
    del jobs[ticket]
    # skill_sync adds device-specific rows and filters exports in-place.
    return None, dict(job.result())


SCHEMA = """CREATE TABLE IF NOT EXISTS imported(
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT, content TEXT, company TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS imported_twins(id TEXT PRIMARY KEY, names TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS forget_imported_twins AFTER DELETE ON imported BEGIN
 DELETE FROM imported_twins WHERE id=old.id;
END;"""


def root_for(base, identity):
    uid, epoch = identity
    accounts.require(uid not in ("trial", accounts.SIGNED_OUT), "locked")
    with closing(
        sqlite3.connect((base / "accounts.sqlite3").as_uri() + "?mode=ro", uri=True)
    ) as db:
        row = db.execute(
            """SELECT coalesce(m.root,a.uid) FROM active a
        LEFT JOIN login_map m ON m.uid=a.uid WHERE a.uid=? AND a.epoch=? AND a.until_at>?""",
            (uid, epoch, accounts.stamp()),
        ).fetchone()
    accounts.require(row and re.fullmatch("[a-f0-9]{32}", row[0]), "changed")
    return row[0]


def path(base, identity):
    return base / "Shared" / root_for(base, identity)


def address(a):
    return (
        (a.base / "Shared" / a.uid)
        if getattr(a, "shared", False)
        else accounts.folder(a.base, a.uid)
    )


class Personal:
    shared = True

    def __init__(self, a):
        self.account = a
        self.base = a.base
        self.epoch = a.epoch
        self.uid = root_for(a.base, (a.uid, a.epoch))
        accounts.require(
            self.uid in a.visible_ids()
            and a.profiles[self.uid].get("role") == "personal",
            "identity",
        )
        self.current = a.profiles[self.uid]

    def db(self):
        return self.account.db()

    def remote(self, op, **kw):
        accounts.require(op in ("skill_list", "skill_vault"), "role")
        return self.account.transport(op, token=self.account.session(self.uid), **kw)

    @property
    def mcp_report(self):
        return getattr(self.account, "shared_report", None)

    @mcp_report.setter
    def mcp_report(self, report):
        self.account.shared_report = report


def approved_rows(s):
    if not getattr(s, "shared", False):
        return []
    return [
        dict(
            id="import-" + r["id"],
            q=r["title"],
            a=r["content"],
            tool="个人分享" if r["id"].startswith("personal-") else "已审批",
            twinNames=json.loads(r["names"] or "[]"),
            cwd=r["company"],
            path="approved",
            stamp=time.strftime("%Y-%m-%d", time.localtime(r["created"])),
        )
        for r in s.db.execute(
            "SELECT * FROM imported LEFT JOIN imported_twins USING(id) WHERE kind='memory'"
        )
    ]


def references(s, twin):
    """Owner chat only. Revalidate saved project links against the live library."""
    from local import Store
    import twins

    twin = twins.resolve(s, twin)
    linked = set(twin.get("sharedMemory", []))
    tools = {x["tool"] for x in twin.get("imports", []) if x["shared"]}
    if not linked or not tools or not getattr(s, "identity", None) or s.shared:
        return []
    base = s.folder.parent.parent
    folder = path(base, s.identity)
    if not (folder / "memory.sqlite3").exists():
        return []
    shared = Store(folder)
    with closing(shared.db):
        accounts.setup_sources(shared, base, s.identity)
        shared.db.execute("BEGIN")
        if shared.get("paused") == "1":
            return []
        ids = [sid for sid, tool in shared.db.execute("SELECT id,tool FROM public_scope")
               if sid in linked and tool in tools]
        if not ids:
            return []
        if shared.get("cxOwner"):
            import codex_source, connections

            backups = (s.acting or {}).get("fallbacks", [])
            if s.driver()[0] == "codex" or any(
                connections.find(s, k)["provider"] == "codex" for k in backups
            ):
                codex_source.verify(shared.get("cxOwner"))
        rows = shared.rows(ids)
        for x in rows:
            x.update(id="account-" + str(x["id"]), tool="共享记忆 · " + x["tool"])
        # Standalone notes and account-wide imports have no project grant.
        for r in shared.db.execute(
            """SELECT id,title,body,updated FROM experience WHERE source IN (
                 SELECT 'memory:' || ref FROM cards WHERE hidden=0
                 AND sid IN (SELECT value FROM json_each(?))
               )""", (json.dumps(ids),)
        ):
            rows.append(
                dict(
                    id="note-" + str(r[0]),
                    q=r[1],
                    a=r[2],
                    tool="共享经验",
                    cwd="本人",
                    path="shared",
                    stamp=time.strftime("%Y-%m-%d", time.localtime(r[3] / 1000)),
                )
            )
        return rows


def snapshot(a, r):
    from local import Store
    import mind, twins

    k = r.get("kind")
    key = r.get("id")
    accounts.require(
        k in TYPES and (
            (a.current.get("tenant") and a.current.get("role") == "member")
            or (a.current.get("role") == "personal" and not a.current.get("tenant"))
        ),
        "role",
    )
    store = Store(accounts.folder(a.base, a.uid))
    with closing(store.db):
        if k == "memory":
            item = next(
                (x for x in mind.library_rows(store) if x["id"] == key), None
            )
            accounts.require(item, "stale")
            data = {"title": item["q"], "body": item["a"]}
            names = [p["name"] for p in twins.read(store)["items"] if p["id"] in item["twinIds"]]
            if names:
                data["twins"] = "、".join(names)
        elif k == "note":
            row = store.db.execute(
                """SELECT title,body,twin FROM experience
                   LEFT JOIN experience_twin ON note=experience.id WHERE id=? AND revision=?""",
                (key, r.get("revision")),
            ).fetchone()
            accounts.require(row, "stale")
            data = dict(title=row["title"], body=row["body"])
            owner = next((p for p in twins.read(store)["items"] if p["id"] == row["twin"]), None)
            if owner:
                data["twins"] = owner["name"]
        else:
            row = store.db.execute(
                "SELECT client,server,tool,label FROM mcp_entry WHERE id=?", (key,)
            ).fetchone()
            accounts.require(row, "stale")
            data = dict(row)
    body = HEADER + json.dumps(dict(kind=k, data=data), ensure_ascii=False, indent=2)
    accounts.require(len(body.encode()) <= 32768, "skillFile")
    version = skill_sync.digest(body)
    return dict(
        name=PREFIX + TYPES[k] + " · " + version[:10], body=body, version=version
    )


def shared_projects(s, imports):
    """Record the selected shared projects at setup, not future imports from the same app."""
    tools = {x["tool"] for x in imports if x["shared"]}
    if not tools or not getattr(s, "identity", None):
        return []
    file = path(s.folder.parent.parent, s.identity) / "memory.sqlite3"
    if not file.is_file():
        return []
    with closing(sqlite3.connect(file.as_uri() + "?mode=ro", uri=True)) as db:
        return [sid for sid, tool in db.execute("SELECT id,tool FROM scope") if tool in tools]


def shared_twins(a, root):
    """Only expose links to this login's shared resources, never full profiles."""
    import twins

    result = []
    with closing(a.db()) as registry:
        linked = {uid for (uid,) in registry.execute(
            "SELECT uid FROM login_map WHERE root=?", (root,)
        )}
    for uid in sorted(a.visible_ids() & (linked | {root})):
        path = accounts.folder(a.base, uid) / "memory.sqlite3"
        if not path.is_file():
            continue
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            row = db.execute("SELECT v FROM prefs WHERE k=?", (twins.KEY,)).fetchone()
        for p in json.loads(row[0])["items"] if row else []:
            skills = [x["id"] for x in p.get("sharedSkills", []) if x.get("tool") != "manual"]
            apps = [x["tool"] for x in p.get("imports", []) if x["shared"]]
            if skills or apps:
                result.append(dict(
                    uid=uid, name=p["name"], skills=skills, apps=apps,
                    **({"memoryIds": p["sharedMemory"]} if p.get("sharedMemory") else {}),
                    disabledActions=[x for x in p.get("disabledActions", []) if x[0]],
                ))
    return result


def handle(a, r, *, cloud=None):
    from local import Store
    import mcp_library

    cmd = r["command"]
    accounts.require(a.current and a.usable, "locked")
    root = root_for(a.base, (a.uid, a.epoch))
    accounts.require(
        root in a.visible_ids() and a.profiles[root]["role"] == "personal", "identity"
    )
    if cmd == "library_twins":
        return dict(items=shared_twins(a, root))
    if cmd in ("library_preview", "library_apply", "library_share"):
        personal = a.uid == root and a.current.get("role") == "personal"
        if cmd != "library_preview":
            accounts.require((cmd == "library_share") == personal, "role")
        item = snapshot(a, r)
        if cmd == "library_preview":
            return dict(item, recipient=a.profiles[root]["name"], target=root)
        accounts.require(
            r.get("confirmed") is True
            and item["version"] == r.get("version")
            and r.get("target") == root,
            "stale",
        )
        if cmd == "library_apply":
            return a.remote(
                "skill_apply",
                **item,
                target=root,
                recipientToken=a.session(root),
                reason=r["reason"],
                packVersion=1,
            )
        item.update(id="personal-" + item["version"], company="个人空间")
    user = Personal(a)
    accounts.require(cmd in ("library_inbox", "library_receive", "library_read", "library_share"))
    k = r.get("kind")
    accounts.require(k in TYPES)
    store = Store(address(user))
    with closing(store.db):
        accounts.setup_sources(store, a.base, (a.uid, a.epoch))
        if cmd == "library_inbox":
            done = {x[0] for x in store.db.execute("SELECT id FROM imported")}
            return dict(
                items=[
                    x
                    for x in (cloud if cloud is not None else user.remote("skill_list"))["vault"]
                    if x["id"] not in done
                    and x["name"].startswith(PREFIX + TYPES[k] + " · ")
                ]
            )
        if cmd != "library_share":
            accounts.require(r.get("confirmed") is True or cmd == "library_read")
            item = cloud if cloud is not None else user.remote(
                "skill_vault", id=r["id"], version=r["version"], packVersion=1
            )
            accounts.require(item["id"] == r["id"], "stale")
        body = item["body"]
        accounts.require(
            item["version"] == r["version"] == skill_sync.digest(body)
            and body.startswith(HEADER)
            and item["name"] == PREFIX + TYPES[k] + " · " + r["version"][:10],
            "stale",
        )
        value = json.loads(body[len(HEADER) :])
        accounts.require(
            isinstance(value, dict)
            and value.get("kind") == k
            and isinstance(value.get("data"), dict),
            "stale",
        )
        data = value["data"]
        if k in ("memory", "note"):
            names = data.get("twins", "")
            accounts.require(isinstance(names, str), "stale")
        if k == "tool":
            store.db.executescript(mcp_library.SCHEMA)
        else:
            accounts.require(
                all(
                    isinstance(data.get(x), str) and data[x].strip()
                    for x in ("title", "body")
                ),
                "stale",
            )
        with store.db:
            store.db.execute("BEGIN IMMEDIATE")
            import source_links

            accounts.require(source_links.active(store), "changed")
            if cmd == "library_read":
                if k == "note":
                    return dict(title=data["title"], body=data["body"], twinNames=[names] if names else [])
                if k == "tool":
                    fields = ("client", "server", "tool", "label")
                    accounts.require(all(isinstance(data.get(x), str) for x in fields), "stale")
                    return {x: data[x] for x in fields}
                return dict(q=data["title"], a=data["body"], twinNames=[names] if names else [])
            cur = store.db.execute(
                "INSERT OR IGNORE INTO imported VALUES(?,?,?,?,?,?)",
                (
                    item["id"],
                    k,
                    data.get("title") if k == "memory" else "",
                    data.get("body") if k == "memory" else "",
                    item["company"],
                    accounts.stamp(),
                ),
            )
            if not cur.rowcount and cmd == "library_share":
                if k != "tool" or store.db.execute(
                    "SELECT 1 FROM mcp_entry WHERE client=? AND server=? AND tool=?",
                    (data["client"], data["server"], data["tool"]),
                ).fetchone():
                    return {"ok": True}
                # A removed plugin registration can be shared again.
            else:
                accounts.require(cur.rowcount, "stale")
            if k in ("memory", "note") and names:
                store.db.execute(
                    "INSERT INTO imported_twins VALUES(?,?)",
                    (item["id"], json.dumps([names], ensure_ascii=False)),
                )
            if k == "tool":
                mcp_library.edit(
                    store.db,
                    {
                        field: data.get(field)
                        for field in ("client", "server", "tool", "label")
                    },
                    "save",
                )
            if k == "note":
                store.db.execute(
                    "INSERT INTO experience(title,body,origin,source,updated) VALUES(?,?,?,?,?)",
                    (
                        data["title"],
                        data["body"],
                        item["company"],
                        "approved:" + item["id"],
                        accounts.stamp() * 1000,
                    ),
                )
    return {"ok": True}
