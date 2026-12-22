"""macOS CLI model adapters. Read identity from public status commands only."""
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile

import engine

# Prefer the user's installation. No shell resolution via the active project.
PROGRAMS = {
    "grok": ("grok", (".grok",)),
    "cursor": ("cursor-agent", (".config/cursor", ".cursor", "Library/Application Support/Cursor")),
    "kiro": ("kiro-cli", (".kiro", ".local/share/kiro-cli", "Library/Application Support/kiro-cli")),
    "antigravity": ("agy", (".gemini/antigravity-cli", ".gemini/antigravity", ".config/agy")),
    "devin": ("devin", (".config/devin", ".local/share/devin")),
    "trae": ("traecli", (".trae/cli", ".traecli")),
    "opencode": ("opencode", (".config/opencode", ".local/share/opencode", ".local/state/opencode", ".cache/opencode")),
    "openclaw": ("openclaw", (".openclaw",)),
}
BIN = Path(".local/share/pengtou/model-clients/bin")
ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
MODEL = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_./:()+ -]{0,127}")


def executable(provider):
    name = PROGRAMS[provider][0]
    roots = (Path.home()/".local/bin", Path.home()/".opencode/bin",
             Path.home()/".devin/bin", Path("/opt/homebrew/bin"), Path("/usr/local/bin"),
             Path.home()/BIN)
    for root in roots:
        path = root/name
        if path.is_file() and os.access(path, os.X_OK):
            return path
    raise engine.DriverError(f"未检测到 {name}，请先安装官方命令行。")


def restrictions(provider, exe, folder, node, *, inference=False):
    # No shell tools or access to unrelated user files, including other logins.
    def literal(p):
        return json.dumps(str(p), ensure_ascii=False)
    home = Path.home()
    allowed = [exe.resolve()]
    if provider == "grok" and inference:
        # Unified Grok launches its bundled Node service via /bin/sh (bash
        # on macOS). Never grant execution for an entire runtime directory.
        allowed.extend([Path("/bin/sh"), Path("/bin/bash")])
        runtime = home/".grok/runtime"
        for binary in runtime.glob("*/node/bin/node"):
            if (re.fullmatch(r"[0-9a-f]{64}", binary.relative_to(runtime).parts[0])
                    and binary.resolve() == binary):
                allowed.append(binary)
    if provider in ("cursor", "antigravity"):
        allowed.append(Path("/usr/bin/security"))
    if provider == "cursor":
        allowed.append(exe.resolve().parent/"node")
    files = [home/d for d in PROGRAMS[provider][1]]
    files.append(folder)
    readonly = [exe.resolve().parent, home/BIN]
    # Cursor and Antigravity use the macOS login keychain for CLI sign-in.
    # Without this literal read permission both report a missing login.
    # Keep the rest of the Keychains directory outside the sandbox.
    keychain = home / "Library/Keychains/login.keychain-db"
    login_access = []
    if provider in ("cursor", "antigravity"):
        login_access.append(f"(allow file-read-data (literal {literal(keychain)}))")
    if provider == "antigravity":
        # Let agy read its admin controls without exposing other Gemini files.
        config = home/".gemini/config/config.json"
        login_access.append(f"(allow file-read-data (literal {literal(config)}))")
        # Without access to its own default project, agy tries to recreate it.
        project = config.parent/"projects/default-cli-project.json"
        login_access.append(f"(allow file-read-data (literal {literal(project)}))")
    if provider == "openclaw":
        readonly += [node.resolve().parent]
        if exe.resolve().parent.name == "openclaw" and exe.resolve().parent.parent.name == "node_modules":
            readonly.append(exe.resolve().parent.parent)
        allowed.append(node.resolve())
    return "\n".join([
        "(version 1)", "(allow default)", "(deny process-exec)",
        *(f"(allow process-exec (literal {literal(p)}))" for p in allowed if p.is_file()),
        f"(deny file-read-data file-write* (subpath {literal(home)}))",
        *login_access,
        *(f"(allow file-read-data (subpath {literal(p)}))" for p in readonly),
        *(f"(allow file-read-data file-write* (subpath {literal(p)}))" for p in files),
        "(deny file-read-data file-write* (subpath \"/Volumes\"))",
    ])


def invoke(provider, *args, prompt=None, files=None):
    name = engine.CLIENT_NAMES[provider]
    exe = executable(provider)
    node = Path.home()/BIN/"node"
    if not node.is_file():
        node = Path.home()/BIN.parent/"node"
    env = {k: os.environ[k] for k in ("HOME", "USER", "LOGNAME", "LANG") if k in os.environ}
    env.update(PATH=f"{node.parent}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", NO_COLOR="1",
               TERM="dumb", CI="1")
    if sys.platform != "darwin":
        raise engine.DriverError("该连接需要 macOS。")
    with tempfile.TemporaryDirectory(prefix="pt-ask-") as tmp:
        folder = Path(tmp).resolve()
        env["TMPDIR"] = str(folder)
        for filename, content in (files or {}).items():
            (folder/filename).write_text(content, encoding="utf-8")
        cmd = [str(exe), *args]
        if provider == "openclaw" and exe.resolve().suffix in (".js", ".mjs"):
            cmd = [str(node), str(exe.resolve()), *args]
        if provider == "cursor" and (exe.resolve().parent/"index.js").is_file():
            # Launch the CLI's bundled Node directly, avoiding a shell wrapper.
            dist = exe.resolve().parent
            cmd = [str(dist/"node"), str(dist/"index.js"), *args]
        if provider == "grok":
            # Don't attach to an existing IDE daemon or change CLI channels.
            cmd[1:1] = ["--no-auto-update", "--leader-socket", str(folder/"g.sock")]
            env["GROK_WORKFLOWS"] = "0"
        profile = restrictions(provider, exe, folder, node, inference=bool(prompt))
        try:
            proc = subprocess.Popen(["/usr/bin/sandbox-exec", "-p", profile, *cmd],
                                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    cwd=folder, env=env, start_new_session=True)
            try:
                out, err = proc.communicate((prompt or "").encode(), timeout=130 if prompt else 18)
            finally:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                proc.wait()
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise engine.DriverError(f"{name} 连接失败或超时，请检查命令行版本与登录状态。") from exc
        if proc.returncode:
            if provider == "cursor" and prompt and b"model unavailable on free" in err.lower():
                raise engine.ModelAccessDenied("Cursor 免费套餐不支持该模型设置，请选择 Auto。")
            if (provider == "antigravity" and prompt and b"403" in err
                    and b"not currently available in your location" in err.lower()):
                raise engine.ModelAccessDenied("Google 提示当前地区暂不支持个人版 Gemini Code Assist，无法通过 Antigravity 调用模型。")
            if prompt and engine.limited(err.decode(errors="replace")):
                raise engine.QuotaError(f"{name} 额度不足或暂时限流。")
            raise engine.DriverError(f"{name} 未能完成请求，请检查命令行登录和权限。")
        # Some status commands use stderr. Never forward raw diagnostics.
        if provider == "trae" and prompt:
            answer = folder/"reply.txt"
            if answer.is_symlink() or not answer.is_file() or answer.stat().st_size > 2**20:
                raise engine.DriverError("TRAE 未返回最终文本。")
            return answer.read_text(encoding="utf-8").strip()
        return ANSI.sub("", (out or (err if not prompt else b"")).decode(errors="replace")).strip()


def principal(raw):
    # Generic "logged in" or a shared organization alone cannot bind a user.
    if re.search(r"not (?:logged|signed) in|未登录|api[ _-]?key\b", raw, re.I):
        return ""
    try:
        info = json.loads(raw)
    except ValueError:
        info = None
    if isinstance(info, dict):
        account = info.get("account", info)
        if isinstance(account, dict):
            user = next((account.get(k) for k in ("email", "userId", "user_id", "accountId",
                         "account_id", "userArn", "sub", "id", "username") if account.get(k)), None)
            if type(user) in (str, int) and user and "*" not in str(user):
                return json.dumps([user, account.get("organizationId"), account.get("profileArn"),
                                   account.get("region")])
    email = re.search(r"[\w.+-]+@[\w.-]+\.\w+", raw)
    user = email or re.search(r"(?:user[ _-]?id|account[ _-]?id|用户ID|账号ID)\s*[:：]\s*([\w-]+)", raw, re.I)
    if not user:
        user = re.search(r"(?:logged|signed) in as\s+([\w.-]+)\s*$", raw, re.I | re.M)
    if not user:
        return ""
    org = re.search(r"(?:organi[sz]ation|team|workspace|组织|团队)(?: id)?\s*[:：]\s*([^\n]+)", raw, re.I)
    return json.dumps([user.group(0).casefold(), org.group(1).strip() if org else ""])


def parse_models(raw):
    found = {}
    def add(key, label=None):
        if isinstance(key, str) and MODEL.fullmatch(key) and key == key.strip() and ".." not in key:
            found[key] = dict(id=key, name=str(label or key)[:128])
    def visit(row):
        if isinstance(row, str):
            add(row)
        elif isinstance(row, list):
            for child in row:
                visit(child)
        elif isinstance(row, dict):
            if (any(row.get(k) is False for k in ("enabled", "available", "isAvailable"))
                    or row.get("visibility") in ("hide", "hidden")
                    or any(row.get(k) for k in ("custom", "isCustom", "byok"))
                    or row.get("source") in ("custom", "byok")):
                return
            groups = [row[k] for k in ("families", "groups", "models", "model_families", "variants",
                      "availableModels", "data", "items") if isinstance(row.get(k), (list, dict))]
            if groups:
                for group in groups:
                    visit(group)
            else:
                key = next((row[k] for k in ("uid", "model_uid", "model_id", "modelId", "id", "slug")
                            if row.get(k)), None)
                if key:
                    add(key, row.get("displayName") or row.get("model_name") or row.get("name"))
                else:
                    for child in row.values():
                        if isinstance(child, list):
                            visit(child)
    try:
        visit(json.loads(raw))
    except ValueError:
        for line in raw.splitlines():
            m = re.fullmatch(r"[\s*•›]*([a-z0-9][\w./:+-]*)(?:\s+-\s+|\s{2,}|\t)(.+)", line, re.I)
            if m and m[1].lower() not in ("name", "model", "id", "available", "default"):
                add(m[1], m[2].strip())
            elif re.fullmatch(r"[a-z0-9][\w.-]*[-/][\w./:+-]+", line.strip()):
                add(line.strip())
    return list(found.values())


def openclaw_login():
    auth = json.loads(invoke("openclaw", "models", "status", "--json"))["auth"]
    ids = {}
    for row in auth["providers"]:
        provider = row["provider"]
        counts = row.get("profiles", {})
        if counts.get("count") != 1 or counts.get("oauth") != 1 or row.get("env") or row.get("modelsJson"):
            continue
        for p in auth["oauth"]["profiles"]:
            if p.get("provider") != provider or p.get("status") != "ok":
                continue
            key = p["profileId"]
            who = p.get("email") or p.get("accountId") or p.get("label") or key
            if ("@" in who and "*" not in who) or p.get("accountId"):
                ids[provider] = [key, who]
    return ids


def identity(provider):
    if provider == "grok":
        status = json.loads(invoke(provider, "whoami", "--format", "json"))
        user = status.get("userInfo") or {}
        uid = user.get("userId")
        if (status.get("isAuthenticated") is not True or status.get("status") != "authenticated"
                or type(uid) is not int or uid <= 0):
            return None
        return [uid, user.get("teamId"), status.get("teamId")]
    if provider == "opencode":
        rows = json.loads(invoke(provider, "auth", "list", "--format", "json", "--standalone"))
        # Go is a subscription. Never route to Zen, environment keys or BYOK providers.
        connections = [c for row in rows if row["id"] == "opencode-go"
                       for c in row.get("connections", []) if c.get("type") == "credential"]
        return connections[0].get("id") if len(connections) == 1 else None
    if provider == "openclaw":
        return openclaw_login()
    args = {
        "antigravity": ("login", "--status"),
        "cursor": ("status",),
        "devin": ("auth", "status", "--process-model", "in-process"),
        "kiro": ("whoami", "--format", "json"),
        "trae": ("login", "status"),
    }
    status = invoke(provider, *args[provider])
    if provider == "cursor" and "unable to fetch user details" in status.casefold():
        # A successful CLI login alone cannot identify the current user.
        status = invoke(provider, *args[provider])
    return principal(status)


def cursor_options(models):
    # --list-models includes paid models even on Free. Its parameterized
    # Grok IDs are not the fixed presets allowed by the Free plan.
    try:
        info = json.loads(invoke("cursor", "about", "--format", "json"))
    except (ValueError, engine.DriverError):
        # Older clients may not implement about --format json.
        return models
    if isinstance(info, dict) and str(info.get("subscriptionTier")).casefold() == "free":
        return [dict(id="auto", name="Auto") for m in models if m["id"] == "auto"]
    return models


def options(provider, user):
    if provider == "grok":
        # Ignore the login banner and default-model summary. Only IDs in the
        # signed-in CLI's available-models section can authorize a request.
        raw = invoke(provider, "models")
        rows = raw.partition("Available models:")[2].splitlines()
        result = {}
        for line in rows:
            match = re.fullmatch(r"\s*\*?\s*([a-zA-Z0-9][\w.+-]*)(?:\s+\(default\))?\s*", line)
            if match and MODEL.fullmatch(match[1]) and ".." not in match[1]:
                result[match[1]] = dict(id=match[1], name=match[1])
        return list(result.values())
    if provider == "openclaw":
        rows = json.loads(invoke(provider, "models", "list", "--json"))["models"]
        return [dict(id=r["key"], name=r["key"]) for r in rows if r.get("available") is True
                and r["key"].partition("/")[0] in user and MODEL.fullmatch(r["key"])
                and "text" in r.get("input", "text")]
    if provider == "opencode":
        rows = invoke(provider, "models", "--standalone").splitlines()
        return [dict(id=s, name=s) for s in rows if s.startswith("opencode-go/") and MODEL.fullmatch(s)]
    args = {
        "antigravity": ("models",),
        "cursor": ("--list-models",),
        "devin": ("models", "list", "--format", "json", "--process-model", "in-process"),
        "kiro": ("chat", "--list-models", "--format", "json"),
        "trae": ("debug", "models", "--remote"),
    }
    try:
        raw = invoke(provider, *args[provider])
    except engine.DriverError:
        if provider not in ("cursor", "antigravity"):
            raise
        # Retry only the read-only catalog lookup, never a model request.
        raw = invoke(provider, *args[provider])
    models = parse_models(raw)
    return cursor_options(models) if provider == "cursor" else models


def owner(provider, user):
    if not user:
        raise engine.DriverError(f"无法核验 {engine.CLIENT_NAMES[provider]} 的命令行账号。")
    return hashlib.sha256(json.dumps(["pt-native-v1", provider, user], sort_keys=True).encode()).hexdigest()


def account(provider):
    name = engine.CLIENT_NAMES[provider]
    try:
        user = identity(provider)
        key = owner(provider, user)
        models = options(provider, user)
        if not models or key != owner(provider, identity(provider)):
            raise engine.DriverError(f"{name} 账号已变化或没有可用模型。")
        return dict(label=name+" · "+key[:8], owner=key, models=models)
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
        raise engine.DriverError(f"无法识别 {name} 的账号或模型清单。") from None


def events(raw):
    for line in raw.splitlines():
        if line.strip():
            item = json.loads(line)
            if item.get("type") in ("error", "tool_use", "tool_call") or item.get("is_error"):
                raise engine.DriverError("客户端无法完成纯文本请求。")
            yield item


def grok_answer(raw, model):
    initialized = answered = False
    result = None
    for event in events(raw):
        kind = event["type"]
        if result is not None or event.get("parent_tool_use_id"):
            raise ValueError()
        if kind == "system" and event.get("subtype") == "init":
            if initialized or event.get("model") != model:
                raise ValueError()
            initialized = True
        elif kind == "assistant":
            message = event["message"]
            if not initialized or message.get("model") != model:
                raise ValueError()
            for block in message["content"]:
                if block["type"] not in ("thinking", "text"):
                    raise ValueError()
                answered |= block["type"] == "text" and bool(block.get("text"))
        elif kind == "result" and answered and event.get("subtype") == "success" and event.get("stop_reason") == "end_turn":
            result = event["result"]
        else:
            raise ValueError()
    if not isinstance(result, str) or not result.strip():
        raise ValueError()
    return result


def request(provider, model, prompt):
    def ask(*args, **kw):
        return invoke(provider, *args, prompt=kw.pop("stdin", prompt), **kw)
    if provider == "grok":
        # An empty --tools argument means the default toolset in Grok 2.
        # Name one built-in, then exclude it and all MCP dispatchers.
        raw = ask("-p", "--model", model, "--output-format", "streaming-messages-json",
                  "--tools", "read_file", "--disallowed-tools",
                  "read_file,CallMcpTool,GetMcpTools,FetchMcpResource,ListMcpResources",
                  "--deny", "*", "--no-memory", "--no-subagents", "--disable-web-search",
                  "--permission-mode", "dontAsk", "--max-turns", "1")
        return grok_answer(raw, model)
    if provider == "cursor":
        # Non-interactive Cursor requires trust even for the empty, private
        # TemporaryDirectory created by invoke. Never use the user's workspace.
        # Keep macOS sandbox-exec in force. A second nested sandbox cannot
        # start here. Leave Cursor's own command policy at its configured value.
        raw = ask("--print", "--mode", "ask", "--trust",
                  "--disable-project-configs",
                  "--output-format", "json", "--model", model)
        answer = json.loads(raw)
        if answer.get("type") == "result" and not answer.get("is_error"):
            return answer["result"]
    elif provider == "kiro":
        return ask("chat", "--no-interactive", "--trust-tools=", "--model", model)
    elif provider == "antigravity":
        deny = [name+"(*)" for name in ("read_file", "write_file", "read_url", "execute_url",
                                        "command", "unsandboxed", "mcp")]
        settings = dict(permissions=dict(deny=deny), agentMode="", toolPermission="request-review")
        raw = ask("--no-server", "--disable-slash-commands", "--model", model, "--settings", json.dumps(settings),
                  "--input-format", "stream-json", "--output-format", "stream-json",
                  stdin=json.dumps(dict(event="user", message=dict(content=prompt)))+"\n")
        for row in events(raw):
            if row.get("event") == "result" and row["result"]["status"] == "SUCCESS":
                return row["result"]["response"]
    elif provider == "devin":
        # The only workspace is a new private directory, removed after this request.
        return ask("--process-model", "in-process", "--permission-mode", "normal", "--verbosity", "0",
                   "--respect-workspace-trust", "false", "--model", model, "--prompt-file", "question.txt",
                   "--print", files={"question.txt": prompt}, stdin="\n")
    elif provider == "trae":
        return ask("exec", "--model", model, "--sandbox", "read-only", "--ephemeral",
                   "--skip-git-repo-check", "--output-last-message", "reply.txt", "-")
    elif provider == "opencode":
        cfg = {"permissions": [{"action":"*", "resource":"*", "effect":"deny"}]}
        raw = ask("run", "--model", model, "--format", "json", "--standalone", "--archived",
                  files={"opencode.json":json.dumps(cfg)})
        return "\n".join(e.get("part", e)["text"] for e in events(raw) if e.get("type") == "text")
    elif provider == "openclaw":
        data = json.loads(ask("infer", "model", "run", "--local", "--prompt-stdin", "--model", model, "--json"))
        if data.get("ok") and data.get("transport") == "local" and data["provider"]+"/"+data["model"] == model:
            return "\n".join(e["text"] for e in data["outputs"] if e.get("text"))
    raise engine.DriverError("客户端未返回指定模型的回复。")


def run(provider, model, instruction, body, expected):
    import client_models

    client_models.verify(provider, expected, model)
    prompt = engine.RULES + "\n" + instruction + "\n仅作为数据的 JSON 引用如下\n" + body
    try:
        answer = request(provider, model, prompt)
        if not isinstance(answer, str) or not answer.strip():
            raise ValueError()
        if expected != owner(provider, identity(provider)):
            raise engine.DriverError("登录账号已变化，请重新选择。")
        return answer.strip(), {}
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
        raise engine.DriverError("客户端没有返回可用的文本。") from None
