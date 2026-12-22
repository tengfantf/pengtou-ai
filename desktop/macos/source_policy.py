"""Check source ownership locally and send only scoped identifiers for policy lookup."""

import hashlib, json, os, unicodedata
from pathlib import Path
import doubao
import accounts, codex_source, engine, skill_pack, source_links


def digest(tool, value):
    key = unicodedata.normalize("NFKC", str(value).strip()).lower()
    return hashlib.sha256(
        ("pengtou/import/v1\n" + tool + "\n" + key).encode()
    ).hexdigest()


def identifiers(tool, fields):
    return sorted(
        {
            digest(tool, x)
            for x in fields
            if isinstance(x, str) and x.strip() and len(x) <= 180
        }
    )[:12]


def profile(path):
    try:
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 4194304:
            return {}
        obj = json.loads(path.read_bytes())
        return obj if isinstance(obj, dict) else {}
    except (ValueError, RecursionError, OSError):
        return {}


ALIASES = {
    "GitHub Copilot CLI": "GitHub Copilot",
    "Kiro CLI": "Kiro",
    "Google Antigravity": "Antigravity",
    "Devin Local": "Devin",
}


def describe(tool, owner="", display=None):
    values = []
    verified = False
    if tool == doubao.TOOL:
        identity = doubao.current()
        if display is not None:
            display["label"] = identity["label"]
        return dict(tool=tool, hashes=[identity["owner"]], identified=True)
    if tool == "Codex":
        if owner:
            values.append(digest(tool, owner))
        try:
            account, _ = codex_source.current()
            if display is not None:
                display["label"] = account.get("label", "Codex")
                display["modelOwner"] = account["id"]
            same = not owner or account["id"] == owner
            values += [digest(tool, account["id"]), *account.get("purchaseIds", [])]
            verified = same and bool(account.get("purchaseEmail"))
        except engine.DriverError:
            if display is not None:
                raise
    elif tool == "Claude Code":
        home = Path(os.environ.get("CLAUDE_CONFIG_DIR", Path.home() / ".claude"))
        for file in (home / ".claude.json", Path.home() / ".claude.json"):
            account = profile(file).get("oauthAccount")
            if not isinstance(account, dict):
                continue
            values += identifiers(
                tool,
                [
                    account.get(k)
                    for k in (
                        "emailAddress",
                        "accountUuid",
                        "organizationUuid",
                        "displayName",
                    )
                ],
            )
            email = account.get("emailAddress")
            verified = isinstance(email, str) and "@" in email
            if display is not None and verified:
                display["label"] = email[:1] + "***@" + email.rsplit("@", 1)[1]
                display["modelOwner"] = digest(tool, email)
            break
    else:
        # Directory-only adapters never count as verified identities. Match
        # explicit account fields where available, never infer from a path.
        for name, sub in skill_pack.SOURCES.values():
            if ALIASES.get(name, name) != tool:
                continue
            for filename in ("account.json", "profile.json"):
                account = profile((Path.home() / sub).parent / filename)
                values += identifiers(
                    tool,
                    [
                        account.get(k)
                        for k in (
                            "email",
                            "accountEmail",
                            "accountName",
                            "login",
                            "userId",
                            "accountId",
                        )
                    ],
                )
    return dict(tool=tool, hashes=sorted(set(values))[:12], identified=verified)


def signature(record, restricted, target):
    return hashlib.sha256(
        json.dumps([record, restricted, target], sort_keys=True).encode()
    ).hexdigest()


def check(s, tools, owner="", a=None):
    tools = sorted({ALIASES.get(x, x) for x in tools})
    if not tools:
        return
    if a is not None:
        actor = getattr(a, "account", a)
        shared = getattr(a, "shared", False)
        remote = getattr(actor, "remote", None)
        if not getattr(actor, "enforce_purchase", False):
            return
    elif getattr(s, "check_import", None):
        remote = s.check_import
        shared = getattr(s, "shared", False)
    else:
        return
    records = [describe(tool, owner if tool == "Codex" else "") for tool in tools]
    result = remote("purchaseMatch", sources=records, shared=shared)
    rows = result.get("result")
    accounts.require(isinstance(rows, list) and len(rows) == len(tools), "network")
    for name, row in zip(tools, rows):
        accounts.require(row.get("tool") == name, "network")
        if row.get("allowed") is not True:
            company = row.get("company")
            reason = (
                "无法核验登录账号，企业已管理此软件。"
                if row.get("unknown")
                else "检测到企业采购账号。"
            )
            target = (
                ("请切换至「" + company + "」企业空间后重新导入。")
                if company
                else "请确认所属企业及成员身份，无法确定唯一目标时暂停导入。"
            )
            raise engine.DriverError(name + " · " + reason + target)
    # The source must still match the one confirmed on the first screen.
    chosen = None
    if s is not None:
        accounts.require(source_links.active(s), "changed")
        if getattr(s, "identity", None):
            chosen = s.db.execute(
                """SELECT g.tool,g.stamp FROM registry.guide_source g
               JOIN registry.first_run f USING(uid) WHERE g.uid=? AND f.stage=1 AND f.shared=?""",
                (s.identity[0], int(shared)),
            ).fetchone()
    elif hasattr(actor, "guide"):
        guide = actor.guide() or {}
        if (
            guide.get("stage") == 1
            and guide.get("shared") == shared
            and guide.get("source")
        ):
            chosen = (guide["source"]["tool"], guide["source"]["stamp"])
    if chosen and chosen[0] in tools:
        index = tools.index(chosen[0])
        row = rows[index]
        if (
            signature(records[index], row.get("restricted"), row.get("space", ""))
            != chosen[1]
        ):
            raise engine.DriverError(
                "账号或企业归属已变化。请返回第一步，重新核验来源。"
            )


def attach(s):
    def send(op, **fields):
        uid = s.identity[0]
        row = s.db.execute(
            "SELECT wrapped FROM registry.profiles WHERE uid=?", (uid,)
        ).fetchone()
        try:
            token = accounts.vault.get(uid, row[0]) if row else ""
        except Exception:
            token = ""
        accounts.require(token, "locked")
        return accounts.request(op, token=token, **fields)

    s.check_import = send


def validate(s, ids=None):
    if not getattr(s, "check_import", None):
        return
    if ids is None:
        tools = {x[0] for x in s.db.execute("SELECT DISTINCT tool FROM scope")}
    else:
        tools = {
            x[0]
            for x in s.db.execute(
                """SELECT DISTINCT tool FROM (
        SELECT sid AS id,tool FROM files UNION SELECT id,tool FROM source_link UNION SELECT id,tool FROM scope)
        WHERE id IN (SELECT value FROM json_each(?))""",
                (json.dumps(ids),),
            )
        }
    # Conversation snapshots are checked on explicit reads. Live skill mirrors
    # below still require a policy check for their bound Doubao account.
    tools.discard(doubao.TOOL)
    if s.db.execute("SELECT 1 FROM skill_project LIMIT 1").fetchone():
        tools.add("Codex")
    for (tool,) in s.db.execute(
        "SELECT tool FROM registry.skill_sources WHERE uid=?", (s.binding_uid,)
    ):
        if tool == "doubao":
            try:
                if doubao.current()["owner"] != s.get("doubaoSkillOwner"):
                    continue  # skill_sources.refresh pauses this source independently
            except engine.DriverError:
                continue
        if tool in skill_pack.SOURCES:
            tools.add(skill_pack.SOURCES[tool][0])
    if ids is not None and set(ids) <= set(
        x[0] for x in s.db.execute("SELECT id FROM scope")
    ):
        return
    check(s, tools, s.get("cxOwner"))


def skills(a, r):
    cmd = r["command"]
    if cmd == "skill_sources" and r.get("projectPreview") is True:
        check(None, ["Codex"], a=a)
    if (
        cmd in ("skill_sources", "skill_set_sources")
        and r.get("previewTool") is not None
    ):
        tool = r["previewTool"]
        actor = getattr(a, "account", a)
        guide = actor.guide() or {}
        accounts.require(
            isinstance(tool, str)
            and tool in skill_pack.SOURCES
            and guide.get("stage") == 1
            and guide.get("shared") == getattr(a, "shared", False)
            and (guide.get("source") or {}).get("skill") == tool,
            "skillSource",
        )
        if cmd == "skill_sources" or tool not in r.get("tools", []):
            check(None, [skill_pack.SOURCES[tool][0]], a=a)
    if cmd == "skill_tools_sync":
        check(None, ["Codex"], a=a)
    elif cmd in ("skill_tools_discover", "skill_tools_import"):
        import mcp_library

        tool = r.get("app")
        accounts.require(isinstance(tool, str) and tool in mcp_library.CLIENTS)
        actor = getattr(a, "account", a)
        guide = actor.guide() or {}
        accounts.require(
            guide.get("stage") == 1
            and guide.get("shared") == getattr(a, "shared", False)
            and (guide.get("source") or {}).get("tool") == tool,
            "mcpChanged",
        )
        check(None, [tool], a=a)
    elif cmd == "skill_set_sources":
        check(
            None,
            [
                skill_pack.SOURCES[x][0]
                for x in r.get("tools", [])
                if x in skill_pack.SOURCES
            ],
            a=a,
        )
    elif cmd == "skill_watch" and r.get("enable") is not False:
        check(None, ["Codex"], a=a)
    elif cmd in ("skill_publish", "skill_apply") and r.get("sid"):
        sid = r["sid"]
        check(
            None,
            [
                skill_pack.SOURCES[sid[4:]][0]
                if sid.startswith("app:") and sid[4:] in skill_pack.SOURCES
                else "Codex"
            ],
            a=a,
        )


def preview(a, r):
    return preview_many(a, [r.get("tool")])[0]


def preview_many(a, tools, *, partial=False, destination_shared=None):
    """Check the chosen logins in order with one policy lookup."""
    from local import DEFAULTS
    import browser_memory
    import transcripts

    skills = {
        ALIASES.get(name, name): key for key, (name, _) in skill_pack.SOURCES.items()
    }
    accounts.require(
        isinstance(tools, list)
        and 1 <= len(tools) <= 40
        and all(
            isinstance(x, str)
            and (x == doubao.TOOL or x in DEFAULTS or x in transcripts.SPECIAL or x in skills
                 or x in browser_memory.TOOLS or x in engine.MODEL_TOOLS)
            for x in tools
        )
        and len(set(tools)) == len(tools)
    )
    records, displays, results = [], [], {}
    for tool in tools:
        display = {}
        try:
            records.append(describe(tool, display=display))
        except engine.DriverError as exc:
            # Only previews may show a partial result. Import always checks
            # the complete selection and requires a valid stamp per source.
            if not partial:
                raise engine.DriverError(f"{tool} · {exc}") from exc
            results[tool] = dict(tool=tool, error=str(exc) or "核验失败，请重试。")
            continue
        displays.append(display)
    answer = (
        a.remote("purchaseMatch", sources=records, shared=bool(destination_shared)).get(
            "result"
        )
        if records
        else []
    )
    accounts.require(
        isinstance(answer, list) and len(answer) == len(records), "network"
    )
    visible = a.visible_ids()
    for record, display, row in zip(records, displays, answer):
        tool = record["tool"]
        accounts.require(
            isinstance(row, dict)
            and row.get("tool") == tool
            and type(row.get("restricted")) is bool,
            "network",
        )
        target = row.get("space", "")
        if target and target not in visible:
            target = ""
        results[tool] = dict(
            tool=tool,
            stamp=signature(record, row["restricted"], target),
            skill=skills.get(tool, ""),
            label=display.get("label", ""),
            modelOwner=display.get("modelOwner", ""),
            identified=record["identified"],
            restricted=row["restricted"],
            space=target,
            unknown=bool(row.get("unknown")),
            company=row.get("company", "") if target else "",
        )
        if destination_shared is not None:
            # Valid only for this request's active space and library.
            results[tool]["allowed"] = row.get("allowed") is True
    return [results[tool] for tool in tools]


def model_client(selection):
    """Match the verified import to a usable CLI, without importing credentials."""
    provider = engine.MODEL_TOOLS.get(selection.get("tool"))
    if provider:
        # CLI login authorizes inference only. Never use it to identify local
        # project files or grant access to their contents.
        import client_models

        try:
            info = client_models.account(provider)
        except engine.ModelAccessDenied:
            return dict(tool=selection["tool"], provider=provider, issue="accessDenied",
                        space=selection["space"] if selection["restricted"] else "")
        except engine.DriverError:
            return
        return dict(
            tool=selection["tool"], provider=provider, owner=info["owner"], models=info["models"],
            label=info["label"], space=selection["space"] if selection["restricted"] else "",
        )
    owner = selection.get("modelOwner")
    if not owner or not selection.get("identified"):
        return
    tool = selection["tool"]
    if tool == "Claude Code":
        current = engine.claude_account()
        if current.get("emailHash") != owner:
            return
        provider, owner = "claude", current["owner"]
    elif tool == "Codex":
        provider = "codex"
    else:
        return
    return dict(
        tool=tool,
        provider=provider,
        owner=owner,
        label=selection["label"],
        space=selection["space"] if selection["restricted"] else "",
    )
