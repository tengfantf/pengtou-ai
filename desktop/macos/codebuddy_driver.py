"""WorkBuddy Code via the official CodeBuddy Code CLI and its Node SDK."""
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import tempfile

import engine

ROOT = Path(".local/share/pengtou/codebuddy")
BRIDGE = Path(__file__).with_name("codebuddy.cjs")
LOGIN = "请先使用 WorkBuddy Code 登录腾讯账号，再刷新模型列表。"
CHANGED = "WorkBuddy Code 账号已变化，请切回原账号或重新连接。"
MODEL = "当前 WorkBuddy Code 账号未提供此模型，请刷新后重新选择。"


def call(**request):
    return invoke(ROOT, BRIDGE, "WorkBuddy Code", request)


def invoke(root, bridge, label, request):
    node = Path.home() / root / "node"
    if os.name != "posix" or not node.is_file() or not bridge.is_file():
        raise engine.DriverError(f"未安装 {label} 模型连接组件。")
    # No inherited API credentials, proxy settings, or project configuration.
    env = {k: os.environ[k] for k in ("HOME", "TMPDIR", "LANG", "USER", "LOGNAME") if k in os.environ}
    env["PATH"] = str(node.resolve().parent) + ":/usr/bin:/bin"
    try:
        with tempfile.TemporaryDirectory(prefix="pengtou-buddy-") as tmp:
            proc = subprocess.Popen(
                [str(node), str(bridge)], cwd=tmp, env=env, start_new_session=True,
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            )
            try:
                # Both Qoder regions start separate status and model-list processes.
                # Both lookups together can exceed the default 25 seconds.
                catalog_timeout = 65 if request.get("provider") in ("qoder", "qodercn") else 25
                raw, _ = proc.communicate(json.dumps(request, ensure_ascii=False).encode(),
                                          timeout=135 if request.get("prompt") else catalog_timeout)
            finally:
                # An SDK catalogue request leaves a CLI waiting on its input pipe.
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                proc.wait()
        result = json.loads(raw)
        if not isinstance(result, dict):
            raise ValueError()
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        raise engine.DriverError(f"{label} 无法连接，请检查 CLI 登录状态。") from exc
    error = result.get("error")
    if error == "copilotDenied" and request.get("provider") == "copilot":
        raise engine.ModelAccessDenied("GitHub 已登录，但未获 Copilot 模型访问权限。请检查订阅和组织策略。")
    if error == "quota":
        raise engine.QuotaError(f"{label} 额度不足或暂时限流。")
    if error:
        msg = {"login": LOGIN, "changed": CHANGED, "model": MODEL,
               "unavailable": "WorkBuddy Code 无法连接，请检查安装和登录状态。"}.get(
            error, "WorkBuddy Code 未返回可用的文字回复。")
        raise engine.DriverError(msg.replace("WorkBuddy Code", label).replace("腾讯账号", "账号"))
    return result


def account():
    info = call()
    if not re.fullmatch("[0-9a-f]{64}", info.get("owner", "")) or not isinstance(info.get("models"), list):
        raise engine.DriverError(LOGIN)
    names = [m["name"] for m in info["models"]]
    for m in info["models"]:
        if names.count(m["name"]) > 1:
            m["name"] = m["id"]
    info["label"] = "WorkBuddy Code · " + info["owner"][:8]
    return info


def verify(owner, model=None):
    info = account()
    if not owner or info["owner"] != owner:
        raise engine.DriverError(CHANGED)
    if model and not any(m["id"] == model for m in info["models"]):
        raise engine.DriverError(MODEL)
    return info


def run(model, instruction, body, owner):
    if not owner:
        raise engine.DriverError(LOGIN)
    result = call(model=model, owner=owner, system=engine.RULES,
                  prompt=instruction + "\n仅作为数据的 JSON 引用如下\n" + body)
    answer = result.get("answer")
    if not isinstance(answer, str) or not answer.strip():
        raise engine.DriverError("WorkBuddy Code 返回空回复。")
    return answer.strip(), {k: result.get(k) or 0 for k in ("input", "output")}
