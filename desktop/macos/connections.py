"""Per-login model references on this device. Never store tokens or conversation content."""

from contextlib import closing
import json
import secrets
import sqlite3
import codex_source
import engine
import source_links
import twins
import vault
import api_driver


def scope(s):
    path = s.folder
    if path.parent.name == "Shared":
        return path.parent.parent / "models.sqlite3", path.name
    if path.parent.name != "Spaces":
        return path / "models.sqlite3", "trial"
    base = path.parent.parent
    uid = path.name
    if (base / "accounts.sqlite3").exists():
        with closing(
            sqlite3.connect((base / "accounts.sqlite3").as_uri() + "?mode=ro", uri=True)
        ) as db:
            row = db.execute(
                "SELECT root FROM login_map WHERE uid=?", (uid,)
            ).fetchone()
            if row:
                uid = row[0]
    return base / "models.sqlite3", uid


def items(s):
    path, uid = scope(s)
    if not path.exists():
        return []
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        rows = [
            dict(row)
            for row in db.execute(
                "SELECT id,provider,model,owner FROM connections WHERE uid=? ORDER BY rowid",
                (uid,),
            )
        ]
        for row in rows:
            if row["provider"] == "api":
                cfg = db.execute(
                    "SELECT endpoint,protocol FROM model_api WHERE id=?", (row["id"],)
                ).fetchone()
                if not cfg:
                    raise engine.DriverError("API 连接不完整，请重新添加。")
                row.update(dict(cfg), owner="")
        return rows


def credentials(s, connection, model):
    path, uid = scope(s)
    twins.require(source_links.active(s), "账号已变化，请重新登录。")
    if not path.exists():
        raise engine.DriverError("API 连接不可用，请重新添加。")
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        row = db.execute(
            """SELECT endpoint,protocol,wrapped FROM model_api a JOIN connections c USING(id)
                   WHERE c.uid=? AND id=? AND c.provider='api' AND c.model=?""",
            (uid, connection, model),
        ).fetchone()
    twins.require(row, "API 连接已移除，请重新选择模型。")
    try:
        item = json.loads(vault.get("model-" + connection, row[2]))
        if (
            item["uid"],
            item["id"],
            item["endpoint"],
            item["protocol"],
            item["model"],
        ) != (uid, connection, row[0], row[1], model):
            raise ValueError()
        return api_driver.parse(item)
    except (TypeError, KeyError, ValueError, OSError, RecursionError):
        raise engine.DriverError("无法读取本机 API Key，请重新添加连接。") from None


def change(s, r):
    path, uid = scope(s)
    twins.require(source_links.active(s))
    adding = r["action"] == "connect"
    cfg = None
    if adding:
        provider, model = r.get("provider"), r.get("model")
        engine.validate(provider, model)
        ident = secrets.token_hex(16)
        owner = codex_source.current()[0]["id"] if provider == "codex" else ""
        if provider in engine.CLIENT_NAMES:
            import client_models

            owner = client_models.verify(provider, r.get("expectedOwner"), model)["owner"]
        if provider == "claude":
            owner = engine.claude_account().get("owner")
            twins.require(
                owner, "未能确认 Claude Code 当前账号，请检查客户端登录状态。"
            )
        if r.get("expectedOwner"):
            twins.require(
                owner == r["expectedOwner"], "客户端账号已变化，请切回已核验的账号。"
            )
        if provider == "api":
            cfg = api_driver.parse(r)
            owner = ident
    created = False
    try:
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS connections(
            uid TEXT NOT NULL, id TEXT PRIMARY KEY,provider TEXT NOT NULL, model TEXT NOT NULL,owner TEXT NOT NULL,
            UNIQUE(uid,provider,model,owner))""")
            db.execute("""CREATE TABLE IF NOT EXISTS model_api(
              id TEXT PRIMARY KEY,endpoint TEXT NOT NULL,protocol TEXT NOT NULL,wrapped BLOB NOT NULL)""")
            db.execute("BEGIN IMMEDIATE")
            if adding:
                if cfg:
                    wrapped = vault.save(
                        "model-" + ident, json.dumps(dict(cfg, uid=uid, id=ident))
                    )
                    created = True
                    db.execute(
                        "INSERT INTO model_api VALUES(?,?,?,?)",
                        (ident, cfg["endpoint"], cfg["protocol"], wrapped),
                    )
                twins.require(source_links.active(s))
                db.execute(
                    "INSERT OR IGNORE INTO connections VALUES(?,?,?,?,?)",
                    (uid, ident, provider, model, owner),
                )
                return db.execute(
                    "SELECT id FROM connections WHERE uid=? AND provider=? AND model=? AND owner=?",
                    (uid, provider, model, owner),
                ).fetchone()[0]
            ident = r.get("connection")
            twins.require(
                db.execute(
                    "DELETE FROM connections WHERE uid=? AND id=?", (uid, ident)
                ).rowcount
                == 1,
                "连接已移除，请刷新。",
            )
            if db.execute("DELETE FROM model_api WHERE id=?", (ident,)).rowcount:
                vault.forget("model-" + ident)
    except OSError:
        raise engine.DriverError("无法访问系统凭据存储，请检查本机权限。") from None
    except Exception:
        if created:
            vault.forget("model-" + ident)
        raise


def find(s, key, check=False):
    row = next((x for x in items(s) if x["id"] == key), None)
    twins.require(row, "模型连接已移除，请重新选择驱动模型。")
    if row["provider"] == "codex":
        twins.require(
            row["owner"] and s.get("cxOwner") in ("", row["owner"]),
            "模型连接与当前空间绑定的 Codex 账号不一致。",
        )
        if check:
            codex_source.verify(row["owner"])
    elif row["provider"] in engine.CLIENT_NAMES and check:
        import client_models

        client_models.verify(row["provider"], row["owner"], row["model"])
    elif row["provider"] == "claude" and check:
        engine.verify_claude(row["owner"])
    if check:
        engine.validate(row["provider"], row["model"])
    return row


def check_order(s, primary, fallbacks, *, verify=False):
    twins.require(
        isinstance(primary, str)
        and isinstance(fallbacks, list)
        and all(isinstance(k, str) and k for k in fallbacks)
        and len(set([primary, *fallbacks])) == len(fallbacks) + 1
        and (primary or not fallbacks),
        "请选择不同的模型连接。",
    )
    if primary:
        for key in [primary, *fallbacks]:
            row = find(s, key, verify)
            twins.require(
                not fallbacks or row["provider"] in (*engine.REMOTE, "ollama"),
                "请为模型优先列表选择已连接的账号、本地模型或 API。",
            )
    return fallbacks


def binding(s, key, get, *, check=False):
    """Resolve a twin's connection or the active space default for this library."""
    owner = get("cxOwner", "")
    if key:
        row = find(s, key, check=check)
        provider, model = row["provider"], row["model"]
        if provider == "codex" and owner and owner != row["owner"]:
            raise engine.DriverError("分身模型与空间账号不匹配。")
        owner = key if provider == "api" else row["owner"] or owner
    else:
        provider = get("provider", "ollama")
        model = get("driverModel", engine.DEFAULT)
        if provider == "codex":
            if owner and s.get("cxOwner") not in ("", owner):
                raise engine.DriverError("分身模型与资料账号不匹配。")
            owner = owner or s.get("cxOwner")
    return (provider, model), owner


class NoReplyModel(engine.DriverError):
    def __init__(self):
        super().__init__("没有可用模型，请设置分身模型。")


def reply_models(s, twin):
    """Check only this revision's ordered connections, without generating text."""
    primary = twin.get("connection") or s.get("defaultConnection")
    keys = [primary, *twin.get("fallbacks", [])]
    for priority, key in enumerate(keys, 1):
        try:
            driver, owner = binding(s, key, s.get, check=True)
            provider, model = driver
            if not model:
                continue
            if not key:
                engine.validate(provider, model)
                if provider == "codex" and owner:
                    codex_source.verify(owner)
                elif provider == "claude":
                    engine.verify_claude(owner)
                elif provider in engine.CLIENT_NAMES:
                    import client_models

                    client_models.verify(provider, owner, model)
            if provider == "api":
                credentials(s, owner, model)
        except engine.DriverError:
            continue
        yield priority, key, driver, owner


def reply_driver(s, twin):
    first = next(reply_models(s, twin), None)
    return list(first[2]) if first else None


def generate_reply(s, instruction, body, guard):
    twin = s.acting
    for priority, key, driver, owner in reply_models(s, twin):
        guard()
        try:
            text, usage = engine.generate_for(
                s, *driver, instruction, body, source=owner, fallbacks=[]
            )
        except (engine.QuotaError, engine.ModelAccessDenied):
            continue
        # Do not retry ambiguous failures (e.g. timeouts) on another provider.
        guard()
        twins.require(binding(s, key, s.get) == (driver, owner))
        return text, dict(usage or {}, viaProvider=driver[0], viaModel=driver[1], priority=priority)
    raise NoReplyModel()


def reset_inherited(s):
    pinned = {x["id"] for x in twins.read(s)["items"] if x.get("connection")}
    for (tid,) in s.db.execute("SELECT twin FROM mind_grant").fetchall():
        if tid not in pinned:
            s.db.execute("DELETE FROM mind_grant WHERE twin=?", (tid,))
    grants = s.db.execute(
        "SELECT k FROM prefs WHERE k LIKE 'imGeneral:%' OR k LIKE 'imMemory:%'"
    ).fetchall()
    for (key,) in grants:
        ref = json.loads(s.get("imTwin:" + key.split(":", 1)[1], "{}"))
        if ref.get("id") not in pinned:
            s.db.execute("DELETE FROM prefs WHERE k=?", (key,))
