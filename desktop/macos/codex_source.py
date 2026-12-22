"""Read scoped local Codex metadata. Never read token files or send chat data."""

import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import threading


def fingerprint(account, user):
    if not all(
        isinstance(v, str) and v.strip() and len(v) <= 256 for v in (account, user)
    ):
        return ""
    return hashlib.sha256(json.dumps([account, user]).encode()).hexdigest()


def metadata(f):
    line = f.readline(1024 * 1024)
    if not line.endswith(b"\n"):
        return {}
    try:
        obj = json.loads(line)
    except (ValueError, RecursionError):
        return {}
    if not isinstance(obj, dict) or obj.get("type") != "session_meta":
        return {}
    m = obj.get("payload")
    if (
        not isinstance(m, dict)
        or m.get("agent_path")
        or (isinstance(m.get("source"), dict) and "subagent" in m["source"])
    ):
        return {}
    return m


def owner(meta):
    if (
        meta.get("account_scoped") is not True
        or meta.get("forked_from_id")
        or meta.get("history_base")
    ):
        return ""
    return fingerprint(meta.get("creator_account_id"), meta.get("creator_user_id"))


def scope_key(profile, cwd):
    return hashlib.sha256(("Codex\n" + profile + "\n" + cwd).encode()).hexdigest()


def rpc(cli, env):
    with (
        tempfile.TemporaryDirectory() as work,
        subprocess.Popen(
            [cli, "app-server"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            cwd=work,
            env=env,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ) as proc,
    ):
        timer = threading.Timer(12, proc.kill)
        timer.start()
        try:

            def send(method, params, i=None):
                q = dict(method=method, params=params)
                if i is not None:
                    q["id"] = i
                proc.stdin.write((json.dumps(q) + "\n").encode())
                proc.stdin.flush()
                if i is None:
                    return
                for _ in range(100):
                    line = proc.stdout.readline(1024 * 1024)
                    if not line:
                        break
                    result = json.loads(line)
                    if result.get("id") == i and "method" not in result:
                        return result["result"]
                raise ValueError()

            send(
                "initialize",
                {
                    "clientInfo": {"name": "pengtou", "version": "0.28.28"},
                    "capabilities": {"experimentalApi": True},
                },
                1,
            )
            send("initialized", {})
            return send("account/read", {"refreshToken": False}, 2)
        finally:
            timer.cancel()
            if proc.poll() is None:
                proc.kill()


def current():
    import engine

    try:
        cli = engine.binary()
        if not cli:
            raise ValueError()
        result = rpc(cli, engine.environment())
        a = result["account"]
        workspace = result["workspaceRouting"]["chatgptAccountId"]
        tag = fingerprint(workspace, result["userId"])
        if (
            a["type"] != "chatgpt"
            or not tag
            or not re.fullmatch(r"[0-9A-Za-z_-]{1,128}", workspace)
        ):
            raise ValueError()
        email = a.get("email") or ""
        name = (
            email[:1] + "***@" + email.rsplit("@", 1)[1] if "@" in email else "ChatGPT"
        )
        label = " · ".join(
            filter(None, [name, a.get("workspaceName"), a.get("planType"), tag[:8]])
        )
        from source_policy import identifiers

        return {
            "id": tag,
            "label": label,
            "purchaseEmail": bool(email),
            "purchaseIds": identifiers(
                "Codex", [email, workspace, result["userId"], tag, a.get("name")]
            ),
        }, workspace
    except (
        OSError,
        TypeError,
        ValueError,
        KeyError,
        AttributeError,
        RecursionError,
        subprocess.SubprocessError,
    ):
        raise engine.DriverError(
            "无法核验 Codex 工作区。请在官方 Codex 登录并更新至支持账号标识的版本，再重新核验。"
        ) from None


def verify(expected):
    import engine

    profile, workspace = current()
    if not expected or profile["id"] != expected:
        raise engine.DriverError(
            "Codex 账号或工作区与记忆来源不一致。请切回原账号，或使用本机模型。"
        )
    return profile, workspace


def skill_id(cwd):
    return "skill:" + hashlib.sha256(cwd.casefold().encode()).hexdigest()


def project_skills(cwd):
    """Inventory only, one level deep. Do not follow links or read instructions."""
    import skill_pack

    project = Path(cwd)
    if (
        not project.is_absolute()
        or str(project).startswith(("//", "\\\\"))
        or project == Path.home()
        or not project.name
    ):
        return []
    try:
        base = project / ".agents" / "skills"
        if base.resolve() != base or not base.is_dir():
            return []
        names = []
        for child in sorted(base.iterdir(), key=lambda path: path.name.casefold()):
            if len(names) >= 100:
                break
            try:
                skill_pack.component(child.name)
            except ValueError:
                continue
            path = child / "SKILL.md"
            if (
                len(child.name) <= 100 and not child.name.startswith(".")
                and not child.is_symlink()
                and child.is_dir()
                and not path.is_symlink()
                and path.is_file()
                and path.resolve() == path
            ):
                names.append(child.name)
        return sorted(names)
    except (OSError, RuntimeError, ValueError):
        return []
