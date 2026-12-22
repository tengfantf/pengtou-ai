"""Doubao Work snapshots. Never open the browser profile's credential stores."""
from pathlib import Path
import re
import time
import urllib.parse

import engine
import source_links

TOOL = "豆包工作"


def current():
    import source_policy

    root = Path.home() / "Library/Application Support/Doubao"
    try:
        if root.is_symlink() or (root / "Default").is_symlink():
            raise ValueError()
        local = source_policy.profile(root / "Local State")
        settings = source_policy.profile(root / "Default/Preferences")["saman"]
        profile = local["profile"]["info_cache"]["Default"]["saman"]
        user = settings["last_user"]
        uid = profile["user_id"]
        name = profile["display_name"]
        if not (
            re.fullmatch(r"[1-9][0-9]{5,31}", uid)
            and uid == user["user_id"]
            and uid != settings.get("last_guest", {}).get("user_id")
            and profile["sec_id"] and profile["sec_id"] == user["sec_user_id"]
            and isinstance(name, str) and name and name == user["name"]
        ):
            raise ValueError()
        avatar = Path(urllib.parse.urlsplit(user["avatar_url"]).path).name.split("~")[0]
        if not avatar:
            raise ValueError()
    except (ValueError, KeyError, TypeError, AttributeError, OSError):
        raise engine.DriverError("请先在本机登录豆包工作，打开工作窗口后重新核验。") from None
    return dict(owner=source_policy.digest(TOOL, uid), label="ID ····" + uid[-4:],
                name=name, avatar=avatar)


def authorize(store):
    # This response is used inside the native bridge only.
    import source_policy

    account = current()
    source_policy.check(store, [TOOL])
    if account != current() or not source_links.active(store):
        raise engine.DriverError("豆包工作账号或空间已变化，请重新核验。")
    return account


def source(store):
    rows = store.db.execute(
        "SELECT s.id,s.cwd,count(c.id) AS pairs FROM scope s LEFT JOIN cards c "
        "ON c.sid=s.id AND c.hidden=0 WHERE s.tool=? GROUP BY s.id ORDER BY s.rowid DESC",
        (TOOL,),
    )
    projects = [dict(row, needsConsent=True) for row in rows]
    return dict(tool=TOOL, projects=projects, root="", mode="snapshot",
                state="已导入" if projects else "待选择")


def prepare(store, payload, ids, clean):
    if not payload:
        return {}
    account = authorize(store)
    if payload.get("owner") != account["owner"]:
        raise engine.DriverError("豆包工作账号已切换，请返回第一步重新核验。")
    result = {}
    chats = payload["chats"]
    if not 1 <= len(chats) <= 50:
        raise engine.DriverError("请每次选择 1 至 50 条豆包工作对话。")
    for chat in chats:
        cid = chat["cid"]
        if not re.fullmatch(r"[0-9]{4,32}", cid):
            raise ValueError()
        sid = source_links.digest(account["owner"] + "\n" + cid)
        if sid not in ids or sid in result:
            raise engine.DriverError("豆包工作对话已变化，请刷新列表后重新选择。")
        title = clean(chat["title"], 120) or "豆包工作对话"
        pairs = []
        for item in chat["turns"]:
            answer = clean(item["answer"], 760)
            if answer:
                question = clean(item["question"], 400) or "会话标题 · " + title
                pairs.append((question, answer, ""))
        if not pairs:
            raise engine.DriverError("未读到可导入的豆包工作回复，请检查选中的对话。")
        result[sid] = dict(tool=TOOL, cwd=title, pairs=pairs)
    return result


def save(store, snapshots):
    if not snapshots:
        return
    now = int(time.time())
    for sid, chat in snapshots.items():
        source_links.push(store, sid, "history", chat["pairs"])
        store.db.execute("UPDATE scope SET cwd=? WHERE id=? AND tool=?",
                         (chat["cwd"], sid, TOOL))
    store.put("changed", now)


def plugins():
    """Return only display names and remote MCP declarations, never credentials.

    The workspace inventory is keyed by the absolute workspace path. Never
    recurse into .skills, whose example projects include sample mcp.json files.
    """
    import mcp_library as mcp
    import skill_pack
    import source_policy

    home = Path.home().resolve()
    workspace = home / skill_pack.DOUBAO_WORKSPACE
    prefs = workspace.parents[2] / "Preferences"
    native, servers = {}, {}

    def manifest(path):
        try:
            if path.resolve(strict=True) == path and path.stat().st_nlink == 1:
                return source_policy.profile(path)
        except (OSError, RuntimeError):
            pass
        return {}

    def add(row, folder=None):
        if not isinstance(row, dict):
            return
        ident = str(row.get("plugin_id") or row.get("id") or row.get("name") or "")
        if not mcp.identifier(ident) or ident.startswith(".") or ident in native:
            return
        name = row.get("name")
        name = name if mcp.identifier(name) and not name.startswith(".") else ident
        enabled = not (row.get("disabled") is True or row.get("enabled") is False or
                       row.get("status") in ("DISABLED", "FAILED", "REMOVED"))
        native[ident] = dict(id=ident, name=name, enabled=(
            False if not enabled else True if row.get("enabled") is True else None))
        declarations = row.get("mcpServers")
        if not isinstance(declarations, dict) and isinstance(row.get("mcp"), dict):
            declarations = row["mcp"].get("mcpServers")
        if not isinstance(declarations, dict):
            for path in ([folder] if folder else [workspace / ".plugins" / ident,
                                                 workspace / ".plugins" / name]):
                declarations = manifest(path / "mcp.json").get("mcpServers")
                if isinstance(declarations, dict):
                    break
        if not isinstance(declarations, dict):
            return
        for key, value in declarations.items():
            if not mcp.identifier(key) or not isinstance(value, dict):
                continue
            endpoint = mcp.endpoint_hint(value)
            if not endpoint or value.get("type", "streamable-http") != "streamable-http":
                continue
            server = ident + "." + key
            if not mcp.identifier(server) or server in servers:
                continue
            servers[server] = dict(url=endpoint, disabled=not enabled or
                value.get("disabled") is True or value.get("enabled") is False,
                default_tools_approval_mode="prompt")

    settings = manifest(prefs).get("saman", {})
    try:
        installed = settings.get("user_agent_workspace", {}).get("plugin_install_info", {})
        items = installed.get(str(workspace), {}).get("plugins", [])
        if isinstance(items, list):
            for row in items[:512]:
                add(row)
    except AttributeError:
        pass
    # A user may also provide an unpacked Doubao plugin in this separate folder.
    root = home / "Doubao/plugins"
    if root.is_dir() and root.resolve() == root:
        for folder in sorted(root.iterdir())[:512]:
            if not folder.name.startswith(".") and folder.is_dir() and not folder.is_symlink():
                row = manifest(folder / "plugin.json")
                if str(row.get("id") or row.get("name")) not in native:
                    add(row, folder)
    return list(native.values()), servers


def skill_catalog():
    """Only ready system/store folders in the active workspace, when catalogued."""
    import skill_pack
    import source_policy

    root = Path.home().resolve() / skill_pack.DOUBAO_WORKSPACE
    path = root.parents[2] / "Preferences"
    try:
        if path.resolve() != path:
            return {}
        prefs = source_policy.profile(path)
        section = prefs["saman"]["user_agent_workspace"]["remote_skill_install_info_v2"]
        items = section[str(root)]["skills"]
        if isinstance(items, list):
            return {x["name"]: "store" if x.get("skill_source_type") == "STORE" else "system"
                    for x in items if isinstance(x, dict) and x.get("status") == "READY"
                    and isinstance(x.get("name"), str)}
    except (KeyError, OSError, TypeError, RuntimeError):
        pass
    return None
