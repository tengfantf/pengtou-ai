"""Space-local MCP inventory. Never run a configured command or call a tool."""

import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile
import time
from contextlib import closing

import codex_source as cx
import engine
from accounts import AccountError, require, setup_sources
import source_links

SCHEMA = """
CREATE TABLE IF NOT EXISTS mcp_entry(
 id INTEGER PRIMARY KEY AUTOINCREMENT, client TEXT, server TEXT, tool TEXT, label TEXT,
 origin TEXT NOT NULL, UNIQUE(client,server,tool));
CREATE TABLE IF NOT EXISTS mcp_link(
 skill TEXT NOT NULL, name TEXT NOT NULL, entry INTEGER NOT NULL,
 PRIMARY KEY(skill,entry));
CREATE TABLE IF NOT EXISTS mcp_custom(
 entry INTEGER PRIMARY KEY, endpoint TEXT NOT NULL, mode TEXT NOT NULL,
 connection TEXT NOT NULL, description TEXT NOT NULL, icon TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS remove_custom_mcp AFTER DELETE ON mcp_entry
 WHEN OLD.client='custom' BEGIN DELETE FROM mcp_custom WHERE entry=OLD.id; END;
"""
IDENT = re.compile(r"[\w.-]{1,128}")
AUTH = {"oauth", "bearer_token", "not_logged_in", "unsupported"}
OPS = {"discover", "import", "list", "sync", "disable", "save", "delete", "link"}
CARD_ONLY = {
    "weixinpay_" + name
    for name in (
        "query_register",
        "query_pay",
        "confirm_pay",
        "pay_progress",
        "confirm_open_authorization",
        "query_open_authorization",
        "card_state",
        "query_payment_preauthorization",
        "internal_get_open_authorization",
    )
}
MAX_SIZE = 4 * 1024 * 1024


def identifier(value):
    return (
        isinstance(value, str)
        and IDENT.fullmatch(value)
        and not value.startswith(("sk-", "ghp_", "github_pat_", "xoxb-"))
    )


# Read only known per-user files. Never follow a project path or execute a server.
CLIENTS = {
    "Codex": "codex",
    "Claude Code": "claude",
    "WorkBuddy": "workbuddy",
    "Cursor": "cursor",
    "Gemini CLI": "gemini",
    "Qwen Code": "qwen",
    "CodeBuddy": "codebuddy",
    "Kiro": "kiro",
    "GitHub Copilot": "copilot",
    "Antigravity": "antigravity",
}
if not engine.host.WINDOWS:
    CLIENTS["豆包工作"] = "doubao"

FILES = {
    "claude": ".claude.json",
    "workbuddy": ".workbuddy/mcp.json",
    "cursor": ".cursor/mcp.json",
    "gemini": ".gemini/settings.json",
    "qwen": ".qwen/settings.json",
    "codebuddy": ".codebuddy/mcp.json",
    "kiro": ".kiro/settings/mcp.json",
    "copilot": ".copilot/mcp-config.json",
    "antigravity": ".gemini/antigravity/mcp_config.json",
}


def read_config(path, field):
    try:
        if path.is_symlink() or (path.exists() and not path.is_file()):
            return None
        with path.open("rb") as f:
            raw = f.read(MAX_SIZE + 1)
        if len(raw) > MAX_SIZE:
            return None
        if field in ("mcp_servers", "plugins"):
            import tomllib

            servers = tomllib.loads(raw.decode("utf8")).get(field, {})
        else:
            servers = json.loads(raw).get(field, {})
        return servers if isinstance(servers, dict) else None
    except FileNotFoundError:
        return {}
    except (ImportError, OSError, ValueError, AttributeError, RecursionError):
        return None


def user_config(filename, field="mcpServers"):
    path = Path.home()
    for part in Path(filename).parts:
        path = path / part
        if path.is_symlink():
            return None
    return read_config(path, field)


# Cache IDs have no provider semantics. Require a distinctive group of operations
# and match only the exact public service from the provider catalog. A catalog
# record is a routing hint, never permission to inherit WorkBuddy credentials.
MAIL_URL = "https://api.mail.qq.com/mcp"
TDX_URL = "https://txmcp.tdx.com.cn:3001/txmcp"
MAIL_SCOPES = {
    "GetMe": "",
    **dict.fromkeys(
        (
            "ListMessages",
            "GetMessage",
            "ListAttachments",
            "DownloadAttachment",
            "SearchMessages",
        ),
        "mail:read",
    ),
    **dict.fromkeys(("SendMessage", "ReplyMessage", "ForwardMessage"), "mail:send"),
    **dict.fromkeys(
        ("DeleteMessage", "PermanentDeleteMessage", "ClearTrash"), "mail:delete"
    ),
}


def workbuddy_service(names, defaults):
    tools = set(names)
    if {"SearchMessages", "SendMessage"} <= tools <= MAIL_SCOPES.keys():
        provider, title, url = "qq-mail", "QQ 邮箱", MAIL_URL
    elif {"tdx_quotes", "tdx_api_data", "tdx_kline"} <= tools and all(
        n.startswith(("tdx_", "wenda_")) for n in tools
    ):
        provider, title, url = "tdx-connector", "通达信", TDX_URL
    else:
        return {}
    catalog = defaults.get("connector:" + provider)
    if not isinstance(catalog, dict) or catalog.get("url") != url:
        return {}
    return {"serviceName": title, "url": url}


def connection_hint(cfg):
    if not isinstance(cfg, dict):
        return {}
    if cfg.get("cached") is True:
        name = cfg.get("serviceName")
        url = cfg.get("url")
        if (name, url) in (("QQ 邮箱", MAIL_URL), ("通达信", TDX_URL)):
            return dict(endpoint=url, service=name)
        return dict(endpoint="", service="")
    return dict(endpoint=endpoint_hint(cfg), service="")


def config(client):
    if client == "doubao":
        import doubao
        return doubao.plugins()[1]
    if client == "codex":
        return read_config(engine.CODEX / "config.toml", "mcp_servers")
    if client not in FILES:
        return None
    data = user_config(FILES[client])
    if client == "workbuddy" and data is not None:
        # The default connector catalog includes uninstalled, disabled services.
        defaults = user_config(".workbuddy/connectors/default/mcp.json")
        cache = user_config(".workbuddy/mcp-tool-list.json", "entries")
        if defaults is None or cache is None:
            return None
        data = {
            **{
                k: v
                for k, v in defaults.items()
                if isinstance(v, dict) and v.get("disabled") is False
            },
            **data,
        }
        for key, group in cache.items():
            if not isinstance(group, list) or not identifier(key):
                continue
            # WorkBuddy cache keys are opaque, not server names or auth state.
            alias = "cache-" + hashlib.sha256(key.encode()).hexdigest()[:12]
            names = [
                x["name"]
                for x in group
                if isinstance(x, dict) and identifier(x.get("name"))
            ]
            if names and alias not in data:
                data[alias] = {
                    **workbuddy_service(names, defaults),
                    "cached": True,
                    "enabled_tools": names,
                    "tools": {
                        x["name"]: {"description": x.get("description")}
                        for x in group
                        if isinstance(x, dict) and identifier(x.get("name"))
                    },
                }
    return data


def declared(cfg):
    names = set()
    for key in (
        "enabled_tools",
        "disabled_tools",
        "tools",
        "includeTools",
        "excludeTools",
        "disabledTools",
    ):
        field = cfg.get(key, [])
        if isinstance(field, (dict, list)):
            for value in field:
                k = value.get("name") if isinstance(value, dict) else value
                if identifier(k):
                    names.add(k)
    return names


def description(cfg, tool):
    """Display bounded plain text only. Never persist, export or run it."""
    if not isinstance(cfg, dict):
        return ""
    item = cfg
    if tool:
        tools = cfg.get("tools", {})
        if isinstance(tools, list):
            item = next(
                (x for x in tools if isinstance(x, dict) and x.get("name") == tool), {}
            )
        else:
            item = tools.get(tool) if isinstance(tools, dict) else None
    text = item.get("description") if isinstance(item, dict) else None
    if not isinstance(text, str):
        return ""
    text = " ".join(text.split())
    if re.search(
        r"(?i)secret|private|password|token|bearer|api[ _-]?key|authorization|cookie|密钥|口令|密码|令牌|凭证|https?://|/Users/|/home/|[<>@\\]|[a-z]:/|(?:sk-|ghp_|github_pat_|xoxb-)|[A-Za-z0-9_-]{28,}|[\u202a-\u202e\u2066-\u2069]",
        text,
    ):
        return ""
    return text if len(text) <= 180 else text[:179] + "…"


def endpoint_hint(cfg):
    # Don't forward configuration headers, query strings, or private URL tokens.
    if isinstance(cfg, dict):
        url = cfg.get("url") or cfg.get("httpUrl")
        if isinstance(url, str) and re.fullmatch(
            r"https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?(?:/(?:v[0-9]+/)?mcp/?)?", url
        ):
            return url
    return ""


def discover(client):
    configs = config(client)
    require(configs is not None, "mcpRead")
    choices = {}
    for server, cfg in sorted(configs.items()):
        if not identifier(server) or not isinstance(cfg, dict):
            continue
        cached = client == "workbuddy" and cfg.get("cached") is True
        if not cached and not any(
            isinstance(cfg.get(k), str) and cfg[k].strip()
            for k in ("command", "url", "httpUrl")
        ):
            continue
        for tool in sorted(declared(cfg)) or [""]:
            if cached and not tool:
                continue
            key = server + "/" + tool
            choices[key] = dict(
                key=key,
                client=client,
                server=server,
                tool=tool,
                cached=cached,
                **connection_hint(cfg),
                description=description(cfg, tool),
                disabled=rules(cfg, tool) in ("invalid", "disabled", "deny"),
            )
            require(len(choices) <= 2048, "mcpRead")
    return choices


def native_plugins():
    """Local inventory only. Cache presence implies neither enablement nor access."""
    from skill_pack import regular
    import stat

    def directories(path):
        try:
            if not stat.S_ISDIR(regular(path).st_mode):
                return
            for child in path.iterdir():
                if identifier(child.name) and not child.name.startswith("."):
                    yield child
        except (OSError, ValueError):
            return

    def title(version, name):
        try:
            folder = version / ".codex-plugin"
            for parent in (version, folder):
                if not stat.S_ISDIR(regular(parent).st_mode):
                    return None
            path = folder / "plugin.json"
            info = regular(path)
            if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_SIZE:
                return None
            with path.open("rb") as f:
                manifest = json.loads(f.read(MAX_SIZE + 1))
            if manifest.get("name", name) != name:
                return None
            label = manifest.get("interface", {}).get("displayName")
            if isinstance(label, str) and re.fullmatch(r"[\w ·（）()&，、+.-]{1,80}", label):
                return label
            return name
        except (OSError, ValueError, TypeError, AttributeError, RecursionError):
            return None

    plugins = {}
    settings = read_config(engine.CODEX / "config.toml", "plugins") or {}
    for key, cfg in settings.items():
        parts = key.split("@")
        if len(parts) not in (1, 2) or not all(identifier(part) for part in parts):
            continue
        enabled = cfg.get("enabled") if isinstance(cfg, dict) else cfg
        plugins[key] = dict(id=key, name=parts[0], enabled=enabled if type(enabled) is bool else None)
    def version_key(path):
        return [int(part) if part.isdigit() and part.isascii() else part.casefold()
                for part in re.split(r"([0-9]+)", path.name)]

    root = engine.CODEX / "plugins"
    try:
        safe = stat.S_ISDIR(regular(root).st_mode)
    except (OSError, ValueError):
        safe = False
    if safe:
        for market in directories(root / "cache"):
            for package in directories(market):
                key = package.name + "@" + market.name
                for version in sorted(directories(package), key=version_key, reverse=True):
                    label = title(version, package.name)
                    if label:
                        row = plugins.setdefault(key, dict(id=key, enabled=None))
                        row.update(name=label, cached=True)
                        break
    return sorted(plugins.values(), key=lambda row: row["id"].casefold())


def preview_entries(db, client, choices):
    existing = {
        tuple(x)
        for x in db.execute(
            "SELECT server, tool FROM mcp_entry WHERE client=?", (client,)
        )
    }
    result = dict(choices=[
        dict(row, existing=(row["server"], row["tool"]) in existing)
        for row in choices.values()
    ])
    if client == "codex":
        # Separate namespace: native extensions are never MCP import or grant IDs.
        result["native"] = native_plugins()
    elif client == "doubao":
        import doubao
        result["native"] = doubao.plugins()[0]
    return result


def import_entries(db, r, op):
    client = CLIENTS[r["app"]]
    choices = discover(client)
    if op == "discover":
        return preview_entries(db, client, choices)
    ids = r.get("ids")
    require(
        r.get("confirmed") is True
        and isinstance(ids, list)
        and 0 < len(ids) <= 2048
        and all(
            isinstance(k, str) and k in choices and not choices[k]["disabled"]
            for k in ids
        ),
        "mcpChanged",
    )
    db.executemany(
        "INSERT OR IGNORE INTO mcp_entry(client,server,tool,label,origin) VALUES(?,?,?,?,'import')",
        [
            (client, x["server"], x["tool"], x["tool"] or x["server"])
            for x in (choices[k] for k in set(ids))
        ],
    )
    return dict(saved=True)


def inventory():
    """Only keep public identifiers, enablement and coarse auth enums in RAM."""
    cli = engine.binary()
    if not cli:
        raise ValueError()
    with tempfile.TemporaryDirectory() as cwd:
        result = subprocess.run(
            [cli, "mcp", "list", "--json"],
            cwd=cwd,
            env=engine.environment(),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            timeout=12,
            check=True,
        )
    if len(result.stdout) > MAX_SIZE:
        raise ValueError()
    data = json.loads(result.stdout)
    if not isinstance(data, list) or len(data) > 512:
        raise ValueError()
    safe = {}
    for row in data:
        if not isinstance(row, dict) or not identifier(row.get("name")):
            continue
        auth = row.get("auth_status")
        safe[row["name"]] = (
            row.get("enabled") is True,
            auth if auth in AUTH else "unknown",
        )
    return safe


def rules(cfg, tool):
    if tool in CARD_ONLY:
        return "disabled"
    allow = cfg.get("enabled_tools", cfg.get("includeTools"))
    deny = cfg.get(
        "disabled_tools", cfg.get("disabledTools", cfg.get("excludeTools", []))
    )
    tools = cfg.get("tools", {})
    if isinstance(tools, list):
        tools = {
            entry["name"]: entry
            for entry in tools
            if isinstance(entry, dict) and identifier(entry.get("name"))
        }
    if (
        not isinstance(deny, list)
        or (allow is not None and not isinstance(allow, list))
        or not isinstance(tools, dict)
    ):
        return "invalid"
    if (
        cfg.get("enabled") is False
        or cfg.get("disabled") is True
        or (tool and (tool in deny or (allow is not None and tool not in allow)))
    ):
        return "disabled"
    mode = cfg.get("default_tools_approval_mode")
    item = tools.get(tool, {})
    if isinstance(item, dict):
        if item.get("disabled") is True or item.get("enabled") is False:
            return "disabled"
        mode = item.get("approval_mode", mode)
    return mode if mode in ("approve", "prompt", "deny") else "configured"


def status(row, cfg, report, synced):
    server, tool = row["server"], row["tool"]
    rec = report.get(server) if row["client"] == "codex" else None
    if row["origin"] == "codex" and not synced:
        return "inactive", "unknown"
    if row["origin"] == "codex" and not rec:
        return "missing", "unknown"
    if rec and not rec[0]:
        return "disabled", "unknown"
    if cfg is None:
        return "invalid", "unknown"
    if server not in cfg and not rec:
        return "missing", "unknown"
    settings = cfg.get(server, {})
    if not isinstance(settings, dict):
        return "invalid", "unknown"
    if row["client"] == "workbuddy" and settings.get("cached") is True:
        return ("cached" if tool in declared(settings) else "missing"), "unknown"
    if not rec and not any(
        isinstance(settings.get(k), str) and settings[k].strip()
        for k in ("command", "url", "httpUrl")
    ):
        return "invalid", "unknown"
    policy = rules(settings, tool)
    return policy, rec[1] if rec and policy not in (
        "disabled",
        "deny",
        "invalid",
    ) else "unknown"


def purge(store):
    store.db.execute("DELETE FROM prefs WHERE k IN ('mcpOwner','mcpStamp')")
    store.db.execute(
        "DELETE FROM mcp_entry WHERE origin='codex' AND id NOT IN (SELECT entry FROM mcp_link)"
    )


def forget(store):
    import plugin_runtime

    plugin_runtime.clear(store)
    if store.db.execute(
        "SELECT 1 FROM sqlite_master WHERE name='mcp_entry'"
    ).fetchone():
        purge(store)


def sync(store, r):
    owner = store.get("mcpOwner")
    if not owner:
        require(r.get("confirmed") is True, "identity")
        owner = r.get("owner")
    require(owner and store.get("cxOwner") in ("", owner), "skillAccount")
    try:
        cx.verify(owner)
        report = inventory()
        cx.verify(owner)
    except engine.DriverError:
        raise AccountError("skillAccount") from None
    except (ValueError, OSError, TypeError, RecursionError, subprocess.SubprocessError):
        raise AccountError("mcpSync") from None
    settings = config("codex") or {}
    found = set()
    for server in report:
        cfg = settings.get(server, {})
        names = declared(cfg) if isinstance(cfg, dict) else set()
        found.add((server, ""))
        found.update((server, name) for name in names)
        require(len(found) <= 2048, "mcpSync")
    db = store.db
    for entry, server, tool in db.execute(
        "SELECT id,server,tool FROM mcp_entry WHERE origin='codex' AND id NOT IN (SELECT entry FROM mcp_link)"
    ).fetchall():
        if (server, tool) not in found:
            db.execute("DELETE FROM mcp_entry WHERE id=?", (entry,))
    db.executemany(
        "INSERT OR IGNORE INTO mcp_entry(client,server,tool,label,origin) VALUES('codex',?,?,?,'codex')",
        [(s, k, k or s) for s, k in sorted(found)],
    )
    store.put("mcpOwner", owner)
    store.put("mcpStamp", int(time.time()))
    return report


def edit(db, r, op):
    key = r.get("id")
    if op == "link":
        skill = r.get("skill")
        name = r.get("name")
        ids = r.get("ids")
        require(
            isinstance(skill, str)
            and 0 < len(skill) <= 1024
            and isinstance(name, str)
            and 0 < len(name) <= 256
            and isinstance(ids, list)
            and len(ids) <= 128
            and all(type(i) == int for i in ids)
        )
        known = {x[0] for x in db.execute("SELECT id FROM mcp_entry")}
        require(set(ids) <= known)
        db.execute("DELETE FROM mcp_link WHERE skill=?", (skill,))
        db.executemany(
            "INSERT INTO mcp_link VALUES(?,?,?)", [(skill, name, i) for i in set(ids)]
        )
        return
    if op == "delete":
        require(
            type(key) == int
            and not db.execute(
                "SELECT 1 FROM mcp_link WHERE entry=?", (key,)
            ).fetchone(),
            "mcpUsed",
        )
        require(
            db.execute(
                "DELETE FROM mcp_entry WHERE id=? AND origin IN ('manual','import')",
                (key,),
            ).rowcount
        )
        return
    client = r.get("client")
    label = r.get("label")
    server = r.get("server")
    tool = r.get("tool", "")
    require(
        client in CLIENTS.values()
        and identifier(server)
        and (tool == "" or identifier(tool))
        and isinstance(label, str)
        and 0 < len(label.strip()) <= 80
        and label.isprintable(),
        "mcpFields",
    )
    try:
        if key is None:
            db.execute(
                "INSERT INTO mcp_entry(client,server,tool,label,origin) VALUES(?,?,?,?,'manual')",
                (client, server, tool, label),
            )
        else:
            require(
                type(key) == int
                and db.execute(
                    "UPDATE mcp_entry SET label=? WHERE id=? AND client=? AND server=? AND tool=?",
                    (label, key, client, server, tool),
                ).rowcount
            )
    except sqlite3.IntegrityError:
        raise AccountError("mcpDuplicate") from None


def handle(a, r):
    from local import Store

    op = r["command"][len("skill_tools_") :]
    require(op in OPS)
    import account_library

    actor = getattr(a, "account", a)
    identity = (actor.uid, a.epoch)
    require(r.get("space", identity[1]) == identity[1], "changed")
    store = Store(account_library.address(a))
    db = store.db
    with closing(db), db:
        setup_sources(store, a.base, identity)
        require(source_links.active(store), "changed")
        db.executescript(SCHEMA)
        if op in ("discover", "import"):
            result = import_entries(db, r, op)
            require(source_links.active(store), "changed")
            return result
        previous = set()
        if (
            op in ("sync", "delete", "disable", "link")
            and db.execute(
                "SELECT 1 FROM sqlite_master WHERE name='plugin_grant'"
            ).fetchone()
        ):
            previous = {
                row[0]
                for row in db.execute(
                    "SELECT tag FROM plugin_grant WHERE kind!='public'"
                )
            }
        if op == "sync":
            a.mcp_report = None
            # Inventory may outlive a login. Roll back before publishing any
            # result or removing credentials if the destination has changed.
            report = sync(store, r)
        elif op == "disable":
            a.mcp_report = None
            purge(store)
        elif op != "list":
            edit(db, r, op)
        owner = store.get("mcpOwner")
        if op == "link" and not owner:
            purge(store)
        require(source_links.active(store), "changed")
        scope = (identity[1], store.binding_uid, owner)
        if op == "sync":
            a.mcp_report = (scope, report)
        if previous:
            import plugin_runtime

            removed = previous - {
                row[0] for row in db.execute("SELECT tag FROM plugin_grant")
            }
            if removed:
                db.commit()
                for tag in removed:
                    plugin_runtime.forget_secret(tag)
        cache = getattr(a, "mcp_report", None)
        synced = bool(
            owner
            and cache
            and cache[0] == scope
            and 0 <= time.time() - int(store.get("mcpStamp", "0")) <= 300
            and store.get("cxOwner") in ("", owner)
        )
        report = cache[1] if synced else {}
        entries = [
            dict(x)
            for x in db.execute("SELECT * FROM mcp_entry ORDER BY client,server,tool")
        ]
        configs = {c: config(c) for c in {x["client"] for x in entries} if c != "custom"}
        custom = {x["entry"]: dict(x) for x in db.execute("SELECT * FROM mcp_custom")}
        links = {}
        usage = {}
        for skill, name, entry in db.execute("SELECT skill,name,entry FROM mcp_link"):
            links.setdefault(skill, []).append(entry)
            usage.setdefault(entry, []).append(name)
        for row in entries:
            row["skills"] = usage.get(row["id"], [])
            if row["client"] == "custom":
                row.update(custom[row["id"]], policy="configured", auth="unknown")
                continue
            cfg = (configs[row["client"]] or {}).get(row["server"], {})
            row.update(connection_hint(cfg))
            row["policy"], row["auth"] = status(
                row, configs[row["client"]], report, synced
            )
            cfg = (configs[row["client"]] or {}).get(row["server"])
            row["description"] = description(cfg, row["tool"])
            row["endpoint"] = endpoint_hint(cfg)
        return dict(
            entries=entries,
            links=links,
            enabled=bool(owner),
            stamp=int(store.get("mcpStamp", "0")),
            synced=synced,
        )
