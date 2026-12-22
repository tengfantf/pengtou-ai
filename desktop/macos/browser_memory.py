"""Native messaging receiver. No listener, browser profile access or cloud transcript API."""

import json
import os
import re
import secrets
import shlex
import shutil
import subprocess
import struct
import sys
import time
from contextlib import closing
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import accounts
import engine
import host_platform
import source_links as links
import source_policy

HOST = host_platform.REGION["nativeHost"]
ORIGIN = "chrome-extension://" + host_platform.REGION["extensionId"] + "/"
TOOLS = ("ChatGPT", "豆包", "DeepSeek", "Kimi")
MAX_FRAME = 4 * 1024 * 1024


def require(value, message="请求无效，请更新浏览器插件。"):
    if not value:
        raise engine.DriverError(message)


def register(home, python):
    folder = host_platform.storage(home) / "WebAI"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    if host_platform.WINDOWS:
        launcher = HERE / "browser_host.cmd"
        require(launcher.is_file(), "缺少浏览器连接程序，请重新安装。")
    else:
        launcher = folder / "host"
        body = shlex.join(
            [python, "-I", "-B", "-S", "-X", "utf8", str(HERE / "browser_memory.py")]
        )
        launcher.write_text("#!/bin/sh\nexec " + body + ' "$@"\n', encoding="utf8")
        launcher.chmod(0o700)
    manifest = json.dumps(
        dict(
            name=HOST,
            description="Pengtou AI",
            path=str(launcher),
            type="stdio",
            allowed_origins=[ORIGIN],
        )
    )
    for vendor in ("Google/Chrome", "Microsoft Edge"):
        if host_platform.WINDOWS:
            import winreg

            target = folder / (HOST + ".json")
            target.write_text(manifest, encoding="utf8")
            key = "Software\\" + (
                "Google\\Chrome" if vendor.startswith("Google") else "Microsoft\\Edge"
            )
            with winreg.CreateKey(
                winreg.HKEY_CURRENT_USER, key + "\\NativeMessagingHosts\\" + HOST
            ) as k:
                winreg.SetValueEx(k, "", 0, winreg.REG_SZ, str(target))
        else:
            root = (
                home / "Library/Application Support" / vendor / "NativeMessagingHosts"
            )
            root.mkdir(parents=True, exist_ok=True)
            (root / (HOST + ".json")).write_text(manifest, encoding="utf8")


def open_extensions():
    # Chrome filters internal URLs on its command line. On macOS use the
    # system URL-open event targeted at Chrome, even when it is not default.
    if not host_platform.WINDOWS:
        try:
            subprocess.run(
                ["/usr/bin/open", "-b", "com.google.Chrome", "chrome://extensions/"],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=True,
                timeout=5,
            )
            return
        except (OSError, subprocess.SubprocessError):
            raise engine.DriverError("无法打开 Chrome，请在 Chrome 地址栏输入 chrome://extensions/。") from None

    from chrome_extensions import open_manager

    try:
        if open_manager():
            return
    except OSError:
        pass
    raise engine.DriverError(
        "请先打开 Chrome 的普通窗口，选好个人资料后重试。也可在 Chrome 菜单中选择「扩展程序 → 管理扩展程序」。"
    )


def setup(s, action):
    require(
        action in ("issue", "revoke", "show", "extensions")
        and getattr(s, "identity", None)
        and not s.shared
    )
    accounts.require(links.active(s), "changed")
    if action == "extensions":
        open_extensions()
        return {}
    if action == "show":
        folder = host_platform.storage(Path.home()) / "WebAI" / "碰头 AI 网页插件"
        source = HERE / "browser-extension"
        require(
            (source / "manifest.json").is_file(),
            "未找到内置插件，请使用试用包中的插件目录。",
        )
        folder.mkdir(parents=True, mode=0o700, exist_ok=True)
        for item in source.iterdir():
            if (
                item.is_file()
                and not item.is_symlink()
                and item.suffix in (".json", ".png", ".html", ".css", ".js")
            ):
                target = folder / item.name
                require(not target.is_symlink())
                shutil.copyfile(item, target)
        if host_platform.WINDOWS:
            os.startfile(folder.parent)
        else:
            subprocess.run(["/usr/bin/open", "-R", str(folder)], check=True)
        return {}
    if action == "issue":
        register(Path.home(), sys.executable)
    with s.db:
        s.db.execute("BEGIN IMMEDIATE")
        accounts.require(links.active(s), "changed")
        if action == "revoke":
            s.db.execute("DELETE FROM prefs WHERE k IN ('webCode','webUntil','webKey')")
            return {}
        code = secrets.token_hex(8)
        s.put("webCode", links.digest(code))
        s.put("webUntil", int(time.time()) + 600)
        return dict(code=code)


def sources(s):
    for tool in TOOLS:
        items = [
            dict(r)
            for r in s.db.execute(
                """SELECT l.id,l.cwd,l.status,l.checked FROM source_link l
               JOIN scope s ON s.id=l.id WHERE l.tool=? ORDER BY l.checked DESC""",
                (tool,),
            )
        ]
        yield dict(
            tool=tool,
            mode="web",
            root="",
            projects=items,
            state="已导入" if items else "等待导入",
        )


def authenticate(s, token):
    accounts.require(links.active(s), "changed")
    require(
        isinstance(token, str)
        and len(token) == 64
        and secrets.compare_digest(s.get("webKey"), links.digest(token)),
        "请切回配对的碰头 AI 空间，或重新配对。",
    )


def receive(s, req):
    import local

    op = req.get("op")
    require(getattr(s, "identity", None) and not s.shared)
    if op == "pair":
        with s.db:
            s.db.execute("BEGIN IMMEDIATE")
            accounts.require(links.active(s), "changed")
            code = req.get("code")
            require(
                isinstance(code, str)
                and re.fullmatch("[0-9a-f]{16}", code)
                and int(s.get("webUntil", 0)) > time.time()
                and secrets.compare_digest(s.get("webCode"), links.digest(code)),
                "配对码无效或已过期，请核对当前空间。",
            )
            profile = json.loads(
                s.db.execute(
                    "SELECT profile FROM registry.profiles WHERE uid=?",
                    (s.identity[0],),
                ).fetchone()[0]
            )
            token = secrets.token_hex(32)
            s.put("webKey", links.digest(token))
            s.db.execute("DELETE FROM prefs WHERE k IN ('webCode','webUntil')")
            return dict(
                token=token,
                space=(profile.get("company") or "个人空间")
                + " · "
                + profile.get("name", ""),
            )
    token = req.get("token")
    authenticate(s, token)
    require(op in ("import", "sync"))
    tool, chat = req.get("tool"), req.get("chat")
    require(
        tool in TOOLS
        and isinstance(chat, str)
        and re.fullmatch(r"[a-zA-Z0-9_-]{4,160}", chat)
    )
    sid = links.digest("web-v1\n" + tool + "\n" + chat)
    raw = req.get("pairs")
    require(isinstance(raw, list) and 0 < len(raw) <= 150)
    pairs = []
    stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    for row in raw:
        require(
            isinstance(row, list)
            and len(row) == 2
            and all(isinstance(v, str) and len(v) <= 5000 for v in row)
        )
        q, a = local.clean(row[0], 400), local.clean(row[1], 760)
        if q and a:
            pairs.append((q, a, stamp))
    require(pairs, "没有可导入的完整问答。")
    require(s.get("paused") != "1", "索引已暂停，请先在记忆库恢复。")
    source_policy.check(s, [tool])
    with s.db:
        s.db.execute("BEGIN IMMEDIATE")
        authenticate(s, token)
        require(s.get("paused") != "1", "索引已暂停，请先在记忆库恢复。")
        record = s.db.execute(
            """SELECT target FROM source_link l JOIN scope p ON p.id=l.id
               WHERE l.id=? AND l.tool=?""",
            (sid, tool),
        ).fetchone()
        if op == "sync" and (
            not record or not secrets.compare_digest(record[0], req.get("grant", ""))
        ):
            return dict(revoked=True)
        if not record:
            # Append in the same transaction. Never replace another source or reset twin ownership.
            accounts.write_bindings(s, [sid])
            label = (local.clean(req.get("title"), 64) or tool) + " · " + sid[:6]
            grant = secrets.token_hex(16)
            s.db.execute("INSERT INTO scope VALUES(?,?,?,0)", (sid, tool, label))
            import mind
            mind.bind_origins(s, [sid])
            s.db.execute(
                "INSERT INTO source_link(id,tool,cwd,target) VALUES(?,?,?,?)",
                (sid, tool, label, grant),
            )
            s.invalidate()
            if s.get("provider") in engine.REMOTE:
                s.put("autoBio", 0)
        else:
            grant = record[0]
            accounts.require(
                s.db.execute(
                    "SELECT 1 FROM registry.binding WHERE sid=? AND uid=?",
                    (sid, s.identity[0]),
                ).fetchone(),
                "bound",
            )
        added = links.push(s, sid, "web", pairs)
        count = s.db.execute(
            "SELECT count(*) FROM cards WHERE sid=? AND hidden=0", (sid,)
        ).fetchone()[0]
        s.db.execute(
            "UPDATE source_link SET status=?,checked=? WHERE id=?",
            (str(count) + " 条问答", int(time.time()), sid),
        )
        return dict(added=added, total=count, grant=grant)


def dispatch(req):
    import local

    folder, identity = accounts.route(local.PRIVATE, {"op": "tick"})
    s = local.Store(folder)
    with closing(s.db):
        accounts.setup_sources(s, local.PRIVATE, identity)
        source_policy.attach(s)
        return receive(s, req)


def serve(reader, writer, origin):
    try:
        require(origin == ORIGIN)
        (size,) = struct.unpack("=I", reader.read(4))
        require(0 < size <= MAX_FRAME)
        data = reader.read(size)
        require(len(data) == size)
        req = json.loads(data.decode("utf8"))
        require(isinstance(req, dict))
        result = dispatch(req)
    except (accounts.AccountError, engine.DriverError) as exc:
        result = dict(error=str(exc))
    except Exception:
        result = dict(error="本机导入失败，请检查碰头 AI 登录状态和插件版本。")
    body = json.dumps(result).encode()
    writer.write(struct.pack("=I", len(body)) + body)
    writer.flush()


if __name__ == "__main__":
    os.umask(0o077)
    serve(sys.stdin.buffer, sys.stdout.buffer, sys.argv[1] if len(sys.argv) > 1 else "")
