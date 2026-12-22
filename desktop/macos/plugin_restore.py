"""Restore a space's MCP registrations. Never copy a session or an approval."""

from contextlib import closing
from collections import defaultdict
import io, json, re, secrets, zipfile
import accounts, engine, mcp_library as lib, plugin_runtime as runtime
import plugin_auth, plugin_http as net, source_policy, vault


def descriptors(db, tables):
    # Public client metadata and the limits of the original grant only.
    if "plugin_grant" not in tables:
        return
    for row in db.execute(
        "SELECT client,server,kind,endpoint,actions,tag FROM plugin_grant ORDER BY client,server"
    ):
        grant = dict(row)
        tag = grant.pop("tag")
        if grant["kind"] == "oauth" and "plugin_session" in tables:
            record = db.execute(
                "SELECT profile FROM plugin_session WHERE tag=?", (tag,)
            ).fetchone()
            if record:
                profile = json.loads(record[0])
                if profile.get("subject"):
                    grant["profile"] = {
                        k: profile[k]
                        for k in (
                            "client_id",
                            "issuer",
                            "authorization_endpoint",
                            "token_endpoint",
                            "scope",
                            "subject",
                        )
                    }
        yield (json.dumps(grant, ensure_ascii=False) + "\n").encode()


def read_rows(z, prefix, name):
    path = prefix + "/" + name + ".jsonl"
    if path not in z.namelist():
        return []
    accounts.require(z.getinfo(path).file_size <= 64 * 1024 * 1024, "backupSize")
    rows = [json.loads(line) for line in z.read(path).splitlines() if line]
    accounts.require(
        len(rows) <= 65536 and all(isinstance(r, dict) for r in rows), "backupInvalid"
    )
    return rows


def register(s, key, entries, custom, links):
    c, server = key
    net.check(c in runtime.APPS or c == "custom")
    if c != "custom":
        net.check(lib.identifier(server))
    ids = {}
    with s.db:
        s.db.execute("BEGIN IMMEDIATE")
        runtime.active(s)
        existing = runtime.entry_rows(s, c, server)
        for r in entries:
            tool = r["tool"]
            if c == "custom":
                net.check(len(entries) == 1 and tool == "")
                settings = custom[r["id"]]
                net.endpoint(settings["endpoint"])
                net.check(settings["mode"] in ("public", "oauth", "bearer"))
                checked = runtime.custom_settings(
                    dict(settings, action="custom", registered=True), server
                )
            else:
                net.check(not tool or lib.identifier(tool))
            if tool in existing:
                local_id = existing[tool]
                if c == "custom":
                    same = s.db.execute(
                        "SELECT endpoint FROM mcp_custom WHERE entry=?", (local_id,)
                    ).fetchone()
                    net.check(same and same[0] == checked["endpoint"])
            else:
                label = r["label"]
                net.check(
                    isinstance(label, str) and label.isprintable() and len(label) <= 256
                )
                local_id = s.db.execute(
                    "INSERT INTO mcp_entry(client,server,tool,label,origin) VALUES(?,?,?,?,?)",
                    (
                        c,
                        server,
                        tool,
                        label,
                        "manual"
                        if c == "custom" or r["origin"] == "manual"
                        else "import",
                    ),
                ).lastrowid
                if c == "custom":
                    s.db.execute(
                        "INSERT INTO mcp_custom VALUES(:entry,:endpoint,:mode,:connection,:description,:icon)",
                        dict(checked, entry=local_id),
                    )
            ids[r["id"]] = local_id
        for old, local_id in ids.items():
            for link in links[old]:
                s.db.execute(
                    "INSERT OR IGNORE INTO mcp_link VALUES(?,?,?)",
                    (link["skill"], link["name"], local_id),
                )
    return runtime.entry_rows(s, c, server)


def resume(s, key, saved, entries):
    c, server = key
    existing = runtime.grant(s, c, server)
    if existing:
        current = runtime.ensure_session(s, existing)
        if current.get("retrying"):
            return "retry"
        return "login" if runtime.public(current)["expired"] else "connected"
    if not saved:
        return "configured"
    kind = saved["kind"]
    url = saved["endpoint"]
    net.endpoint(url)
    if c == "custom":
        row = s.db.execute(
            "SELECT endpoint,mode FROM mcp_custom WHERE entry=?", (entries[""],)
        ).fetchone()
        net.check(row and tuple(row) == (url, kind))
    cfg = runtime.configuration(c, server)
    if c != "custom" and (c == "doubao" or lib.endpoint_hint(cfg)):
        net.check(lib.endpoint_hint(cfg) == url)
    # Never grant a newly advertised operation or trust a changed tool schema.
    actions = {
        name: fp
        for name, fp in json.loads(saved["actions"]).items()
        if ("" in entries or name in entries)
        and runtime.valid_config(cfg, name)
        and re.fullmatch("[a-f0-9]{64}", fp)
    }
    net.check(actions)
    token = refresh = ""
    expires = 0
    profile = saved.get("profile")
    if kind == "oauth" and profile and profile.get("subject"):
        runtime.active(s)
        token, expires, refresh, profile = plugin_auth.login(
            url,
            profile["client_id"],
            profile["scope"],
            profile["issuer"],
            resume=profile,
        )
    elif kind != "public":
        return "login"
    runtime.active(s)
    tools = net.Client(url, token).tools()
    net.check(
        all(n in tools and runtime.digest(tools[n]) == fp for n, fp in actions.items())
    )
    tag = "mcp-" + secrets.token_hex(20)
    try:
        with s.db:
            s.db.execute("BEGIN IMMEDIATE")
            runtime.active(s)
            net.check(
                not runtime.grant(s, c, server)
                and runtime.entry_rows(s, c, server) == entries
            )
            wrapped = vault.save(tag, runtime.secret(token, refresh)) if token else b""
            s.db.execute(
                "INSERT INTO plugin_grant VALUES(?,?,?,?,?,?,?,?)",
                (c, server, tag, url, kind, wrapped, expires, runtime.dump(actions)),
            )
            if kind == "oauth":
                s.db.execute(
                    "INSERT INTO plugin_session(tag,profile,renewable) VALUES(?,?,?)",
                    (tag, runtime.dump(profile), bool(refresh)),
                )
    except Exception:
        if token:
            runtime.forget_secret(tag)
        raise
    return "connected"


def migrate(base, identity, personal, data, check_import):
    from local import Store

    uid, epoch = identity
    roots = [("space", accounts.folder(base, uid))]
    if personal:
        roots.append(("library", base / "Shared" / uid))
    result = dict(connected=0, configured=0, login=[], retry=[], skipped=[])
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for prefix, root in roots:
            groups = defaultdict(list)
            for r in read_rows(z, prefix, "mcp_entry"):
                if all(
                    k in r
                    for k in ("id", "client", "server", "tool", "label", "origin")
                ):
                    groups[r["client"], r["server"]].append(r)
                elif isinstance(r.get("server"), str):
                    result["skipped"].append(r["server"])
            if not groups:
                continue
            custom = {r["entry"]: r for r in read_rows(z, prefix, "mcp_custom")}
            links = defaultdict(list)
            for r in read_rows(z, prefix, "mcp_link"):
                links[r["entry"]].append(r)
            access = {
                (r["client"], r["server"]): r
                for r in read_rows(z, prefix, "plugin_access")
            }
            accounts.require(
                root.resolve() == base.resolve() / root.parent.name / uid
                and not (root / "memory.sqlite3").is_symlink(),
                "backupInvalid",
            )
            s = Store(root)
            with closing(s.db):
                accounts.setup_sources(s, base, (uid, epoch))
                runtime.active(s)
                s.check_import = check_import
                s.db.executescript(lib.SCHEMA + runtime.SCHEMA)
                checked = set()
                for key, items in groups.items():
                    label = key[1]
                    try:
                        if key[0] in runtime.APPS and key[0] not in checked:
                            source_policy.check(s, [runtime.APPS[key[0]]])
                            checked.add(key[0])
                        entries = register(s, key, items, custom, links)
                        status = resume(s, key, access.get(key), entries)
                    except (net.LoginRequired, net.Unauthorized):
                        status = "login"
                    except (engine.DriverError, OSError):
                        status = "retry"
                    except accounts.AccountError as e:
                        if e.code in ("changed", "locked", "expired"):
                            raise
                        status = "retry" if e.code == "network" else "skipped"
                    except (ValueError, KeyError, TypeError, AttributeError):
                        status = "skipped"
                    if status in ("connected", "configured"):
                        result[status] += 1
                    else:
                        result[status].append(label)
    return result
