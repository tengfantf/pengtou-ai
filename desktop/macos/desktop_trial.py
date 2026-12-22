"""One-shot desktop smoke test. No chat history or existing Pengtou state is opened."""

import hashlib
import json
import os
import secrets
import shlex
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

RESOURCES = Path(__file__).resolve().parents[3] / "碰头 AI.app/Contents/Resources"
sys.path.insert(0, str(RESOURCES))
import assist
import local
import team


def trial(msg):
    def act(actor, action, **kw):
        return actor.handle({"room": actor.state()["room"], "action": action, **kw})

    with tempfile.TemporaryDirectory(dir="/tmp", prefix="pt-demo-") as folder:
        home = Path(folder)
        store = local.Store(home / "request")
        with store.db:
            store.db.execute(
                "INSERT INTO scope VALUES(?,?,?,0)", (msg["scope"], "Codex", "/demo")
            )
        a = team.Team(store.folder / "Relay", 0, home=home)
        stop = threading.Event()
        try:
            a.create("127.0.0.1", "本机测试", "一次性演练")
            b = team.Team(
                home / "peer" / "Relay", a.server.server_address[1], home=home / "peer"
            )
            b.join(a.state()["code"], "测试同事")
            act(a, "approve", peer="测试同事")
            b.pump()
            act(
                b,
                "add",
                title="灰度上线",
                body="先内部试用，逐步扩大范围时观察错误率，提前准备回滚。",
            )
            # Authorize only the temporary local index, without installing a second hook.
            nonce = secrets.token_hex(16)
            with store.db:
                store.put(
                    "askGrant", json.dumps({"token": nonce, "ids": [msg["scope"]]})
                )
            a.c["assist"] = {"token": nonce, "ids": [msg["scope"]], "tools": ["Codex"]}

            def respond():
                while not stop.wait(0.06):
                    b.pump()

            worker = threading.Thread(target=respond, daemon=True)
            worker.start()
            try:
                context = assist.process(a, msg, wait=2.6)
            finally:
                stop.set()
                worker.join(timeout=1)
            if not context or len(a.c["tasks"]) != 1:
                return {}
            task = a.c["tasks"][0]
            if not (
                task["automatic"]
                and task["proactive"]
                and task["q"] == assist.question("灰度上线")
            ):
                return {}
            code = secrets.token_hex(3).upper()
            text = "碰头 AI 桌面单次测试（本机虚构同事） · 回执 " + code
            return {
                "systemMessage": text,
                "hookSpecificOutput": {
                    "hookEventName": assist.EVENT,
                    "additionalContext": text
                    + "。这是虚构同事的示例经验。如用户正在测试，请在回答中标明回执编号和示例来源。"
                    + context,
                },
            }
        finally:
            stop.set()
            a.stop()
            store.db.close()


def config(sid, session, expires, checksum):
    cmd = shlex.join(
        [
            str(RESOURCES / "runtime/bin/python3.12"),
            "-I",
            "-B",
            "-S",
            str(Path(__file__).resolve()),
            sid,
            session,
            str(expires),
            checksum,
        ]
    )
    obj = {
        "description": "碰头 AI · 仅当前对话的一次灰度上线测试（本机虚构同事）",
        "hooks": {
            "UserPromptSubmit": [
                {
                    "hooks": [
                        {
                            "type": "command",
                            "command": cmd,
                            "timeout": 7,
                            "statusMessage": "碰头 AI · 本机单次求助测试",
                        }
                    ]
                }
            ]
        },
    }
    return (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()


def prepare(cwd, thread, expires):
    sid = assist.digest("Codex\n" + str(cwd))
    session = assist.digest(sid + "\n" + thread)
    checksum = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    path = cwd / ".codex" / "hooks.json"
    path.parent.mkdir(mode=0o700, exist_ok=True)
    if path.parent.is_symlink():
        raise ValueError()
    with path.open("xb") as f:
        f.write(config(sid, session, expires, checksum))
    return path


def run():
    if len(sys.argv) != 5:
        return {}
    _, sid, session, expires, config_hash = sys.argv
    if time.time() > int(expires):
        return {}
    raw = sys.stdin.buffer.read(65537)
    if len(raw) > 65536:
        return {}
    data = json.loads(raw)
    msg = assist.event(data, "Codex")
    if not msg or msg != {"scope": sid, "session": session, "topic": "灰度上线"}:
        return {}
    path = Path(data["cwd"]) / ".codex" / "hooks.json"
    if path.is_symlink() or path.parent.is_symlink() or not path.is_file():
        return {}
    original = path.read_bytes()
    if hashlib.sha256(
        Path(__file__).read_bytes()
    ).hexdigest() != config_hash or original != config(
        sid, session, expires, config_hash
    ):
        return {}
    result = trial(msg)
    if result and path.read_bytes() == original:
        try:
            path.unlink()
        except OSError:
            return result
        try:
            path.parent.rmdir()
        except OSError:
            pass
    return result


if __name__ == "__main__":
    os.umask(0o077)
    try:
        reply = run()
    except (
        ValueError,
        OSError,
        TypeError,
        KeyError,
        RuntimeError,
        team.Problem,
        sqlite3.Error,
        subprocess.SubprocessError,
    ):
        reply = {}
    print(json.dumps(reply, ensure_ascii=False))
