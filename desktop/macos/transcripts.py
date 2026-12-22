"""Read-only adapters for supported local, user-approved transcript layouts."""

import os
import json
import re
from pathlib import Path
import host_platform as host

QODER = "Qoder CN"
BUDDY = "CodeBuddy"
KIMI = "Kimi Code"
QWEN = "Qwen Code"
COPILOT = "GitHub Copilot"
CURSOR = "Cursor"
CLAW = ("AutoClaw", "Kimi Claw")
COMPAT = ("WorkBuddy", "有道龙虾", *CLAW, "WPS 灵犀")
TRAE = "TRAE"
ARTS = "华为云码道"
API = ("扣子", "DuMate")
SPECIAL = (TRAE, ARTS, *API, "有道龙虾")
PATTERNS = {
    QODER: ("*/*.jsonl", "*/transcript/*.jsonl"),
    BUDDY: ("*/*.jsonl",),
    KIMI: (
        "*/*/agents/main/wire.jsonl",
        "*/*/wire.jsonl",
        "*/agents/main/wire.jsonl",
        "*/wire.jsonl",
    ),
    QWEN: ("*/chats/*.jsonl", "chats/*.jsonl", "*/*.jsonl"),
    CURSOR: (
        "*/agent-transcripts/*.txt",
        "*/agent-transcripts/*.jsonl",
        "*/agent-transcripts/*/*.jsonl",
        "*/*.txt",
        "*/*.jsonl",
    ),
    COPILOT: ("*/events.jsonl",),
    "WorkBuddy": ("*/*.jsonl",),
    "WPS 灵犀": ("*/messages.jsonl", "*/conversation.jsonl", "*/transcript.jsonl"),
    **{name: ("*.jsonl", "*/sessions/*.jsonl") for name in CLAW},
}


def roots(home):
    apps = (
        Path(os.environ.get("APPDATA", home / "AppData/Roaming"))
        if host.WINDOWS
        else home / "Library/Application Support"
    )
    kimi = Path(os.environ.get("KIMI_CODE_HOME", home / ".kimi-code")) / "sessions"
    if (
        not kimi.is_dir()
        and not os.environ.get("KIMI_CODE_HOME")
        and (home / ".kimi/sessions").is_dir()
    ):
        kimi = home / ".kimi/sessions"
    return {
        QODER: Path(os.environ.get("QODERCN_CONFIG_DIR", home / ".qoder-cn"))
        / "projects",
        BUDDY: home / ".codebuddy/projects",
        KIMI: kimi,
        QWEN: home / ".qwen/tmp"
        if not (home / ".qwen/projects").exists() and (home / ".qwen/tmp").is_dir()
        else home / ".qwen/projects",
        CURSOR: home / ".cursor/projects",
        COPILOT: Path(os.environ.get("COPILOT_HOME", home / ".copilot"))
        / "session-state",
        "WorkBuddy": home / ".workbuddy/projects",
        "AutoClaw": home / ".autoclaw/agents",
        "Kimi Claw": home / ".kimi-claw/agents",
        "WPS 灵犀": apps / "WPS 灵犀/serverdir/memory",
    }


def obj(x):
    return x if isinstance(x, dict) else {}


def read_json(raw):
    try:
        return obj(json.loads(raw))
    except (ValueError, UnicodeError, RecursionError, TypeError):
        return {}


def parent_project(record):
    data = obj(record.get("data"))
    for meta in (record, data, obj(data.get("context")), obj(record.get("context"))):
        for k in (
            "cwd",
            "workDir",
            "workingDirectory",
            "workspaceDir",
            "projectPath",
            "workspacePath",
        ):
            p = host.project(meta.get(k))
            if p:
                return p
    return ""


def detect(path, tool, root):
    """Discover only project identifiers. Do not persist messages before opt-in."""
    with path.open("rb") as f:
        for _ in range(12):
            line = f.readline(512 * 1024)
            if not line or len(line) >= 512 * 1024:
                break
            record = read_json(line)
            if record.get("isSidechain") or record.get("isSubagent"):
                return ""
            cwd = parent_project(record)
            if cwd:
                return cwd
    rel = path.relative_to(root)
    if tool == KIMI:
        folder = path.parents[2] if path.parent.name == "main" else path.parent
        state = folder / "state.json"
        if (
            state.is_file()
            and not state.is_symlink()
            and state.stat().st_size < 1024 * 1024
        ):
            cwd = parent_project(read_json(state.read_bytes()))
            if cwd:
                return cwd
        return str(folder.parent if folder.parent != root else folder)
    if tool == COPILOT:
        meta = path.parent / "workspace.yaml"
        if meta.is_file() and not meta.is_symlink():
            with meta.open("rb") as file:
                m = re.search(
                    r"(?m)^cwd:\s*([^\n]+)", file.read(16384).decode("utf8", "replace")
                )
            if m and host.project(m[1].strip().strip("'\"")):
                return host.project(m[1].strip().strip("'\""))
    # No guessing flattened paths. Treat the actual transcript folder as the scope.
    if tool in CLAW and path.parent == root:
        return str(root)
    return str(root / rel.parts[0]) if len(rel.parts) > 1 else ""


def parts(v):
    if isinstance(v, str):
        return v
    if isinstance(v, dict):
        v = v.get("parts", [v])
    if not isinstance(v, list):
        return ""
    return "\n".join(
        x["text"]
        for x in v
        if isinstance(x, dict)
        and x.get("type", "text") in ("text", "input_text", "output_text")
        and isinstance(x.get("text"), str)
        and not x.get("thought")
        and not x.get("thinking")
    )


RESET = ("reset", "")


def event(tool, o):
    kind = o.get("type")
    if o.get("is_subagent") or o.get("is_sidechain") or o.get("isSynthetic"):
        return RESET
    if not isinstance(kind, (str, type(None))):
        return RESET
    if (
        o.get("isSidechain")
        or o.get("isMeta")
        or o.get("isApiErrorMessage")
        or o.get("isSubagent")
    ):
        return RESET
    if kind in (
        "abort",
        "error",
        "session.error",
        "session.shutdown",
        "user.interrupt",
        "turn.cancel",
        "turn.aborted",
        "session.truncate",
    ) or o.get("subtype") in ("session_clear", "input_rejected", "notification"):
        return RESET
    if tool == QWEN and o.get("subtype") in (
        "notification",
        "subagent",
        "task_notification",
    ):
        return RESET
    if tool == KIMI:
        if kind == "turn.prompt":
            return (
                ("user", parts(o.get("input")))
                if obj(o.get("origin")).get("kind", "user") == "user"
                else RESET
            )
        if kind == "context.append_loop_event":
            e = obj(o.get("event"))
            if e.get("type") == "step.begin":
                return ("step", "")
            if e.get("type") == "content.part":
                return ("part", parts(e.get("part")))
            if e.get("type") == "step.end" and e.get("finishReason") in (
                "end_turn",
                "stop",
            ):
                return ("end", "")
            return None
        if not kind:
            e = obj(o.get("message"))
            v = obj(e.get("payload"))
            if e.get("type") == "TurnBegin":
                return ("user", parts(v.get("user_input")))
            if e.get("type") == "StepBegin":
                return ("step", "")
            if e.get("type") == "ContentPart":
                return ("part", parts(v))
            if e.get("type") == "TurnEnd":
                return ("end", "")
            if e.get("type") in ("TurnCancel", "TurnCancelled", "TurnInterrupted"):
                return RESET
            return None
        if kind != "context.append_message":
            return None
    if tool == COPILOT:
        if kind not in ("user.message", "assistant.message"):
            return None
        m = obj(o.get("data"))
        role = kind.split(".")[0]
        if (
            m.get("agentId")
            or o.get("agentId")
            or m.get("toolRequests")
            or m.get("isSynthetic")
        ):
            return None
    else:
        if tool in CLAW and kind != "message":
            return None
        if kind not in (None, "user", "assistant", "message", "context.append_message"):
            return None
        m = obj(o.get("message")) or o
        role = m.get("role", o.get("role", kind))
        if role == "model":
            role = "assistant"
        if kind in ("user", "assistant") and kind != role:
            return RESET
    if role not in ("user", "assistant"):
        return None
    if m.get("stopReason") in ("aborted", "error") or o.get("error"):
        return RESET
    if role == "assistant" and (
        m.get("stop_reason") == "tool_use"
        or m.get("toolCalls")
        or m.get("tool_calls")
        or o.get("tool_calls")
        or m.get("stopReason") == "toolUse"
    ):
        return None
    raw = m.get("content", m.get("parts", m.get("text", o.get("message"))))
    if isinstance(raw, list) and any(
        obj(x).get("functionCall")
        or obj(x).get("functionResponse")
        or obj(x).get("type")
        in ("tool_use", "tool_result", "function_call", "function_call_output")
        for x in raw
    ):
        return None
    text = parts(raw)
    if tool == CURSOR and role == "user":
        q = re.search(r"<user_query>(.*?)</user_query>", text, re.S)
        if q:
            text = q[1].strip()
    return (role, text) if text else (RESET if role == "user" else None)


def consume(record, tool, cwd, state, clean):
    folder = parent_project(record)
    if folder and folder != cwd:
        state.clear()
        return
    result = event(tool, record)
    if not result:
        return
    role, text = result
    if role == "reset":
        state.clear()
    elif role == "user":
        state.clear()
        state.update(
            q=clean(text, 400),
            at=str(
                record.get("timestamp")
                or record.get("time")
                or record.get("processed_at")
                or ""
            )[:40],
        )
    elif role == "step":
        state.pop("a", None)
    elif role == "part" and state.get("q"):
        state["a"] = (state.get("a", "") + text)[:4096]
    elif role in ("end", "assistant") and state.get("q"):
        q, at = state["q"], state.get("at", "")
        a = clean(state.get("a", "") if role == "end" else text, 760)
        state.clear()
        if a:
            return q, a, at


def cursor_pairs(raw, clean):
    # Legacy Cursor is a labelled plain-text transcript. Never include tool sections.
    chunks = re.split(r"(?m)^(user|assistant):[ \t]*\r?$", raw)
    q = ""
    for role, text in zip(chunks[1::2], chunks[2::2]):
        if role == "user":
            query = re.search(r"<user_query>(.*?)</user_query>", text, re.S)
            q = clean(query[1] if query else text, 400)
        elif q:
            if re.search(r"(?mi)^\s*\[(?:Tool|Thinking|Internal)", text):
                continue
            a = clean(text, 760)
            if a:
                yield q, a, ""
                q = ""
