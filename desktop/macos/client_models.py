"""Model discovery and text-only requests through user-authorized local clients."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re

import codebuddy_driver
import engine
import native_models

PROFILES = {"copilot": (".copilot", ".config/gh"), "qoder": (".qoder",),
            "qodercn": (".qoder-cn",), "qwen": (".qwen",)}
ROOT = Path(".local/share/pengtou/model-clients")
BRIDGE = Path(__file__).with_suffix(".cjs")


def invoke(provider, **params):
    label = engine.CLIENT_NAMES[provider]
    return codebuddy_driver.invoke(ROOT, BRIDGE, label, dict(provider=provider, **params))


def account(provider):
    if provider in native_models.PROGRAMS:
        return native_models.account(provider)
    if provider == "codebuddy":
        return codebuddy_driver.account()
    label = engine.CLIENT_NAMES[provider]
    if not any((Path.home() / name).is_dir() for name in PROFILES[provider]):
        raise engine.DriverError(f"请先登录 {label} 命令行。")
    info = invoke(provider)
    owner, models = info.get("owner"), info.get("models")
    if not isinstance(owner, str) or not re.fullmatch("[a-f0-9]{64}", owner) or not isinstance(models, list) or not models:
        raise engine.DriverError(f"未能核验 {label} 账号和模型。")
    info["label"] = label + " · " + owner[:8]
    return info


def verify(provider, owner, model=None):
    info = account(provider)
    if not owner or info["owner"] != owner:
        raise engine.DriverError(f"{engine.CLIENT_NAMES[provider]} 账号已变化，请重新连接。")
    if model and not any(m["id"] == model for m in info["models"]):
        raise engine.DriverError("当前账号未提供此模型，请刷新后重新选择。")
    return info


def catalog():
    def read(provider):
        try:
            return account(provider)
        except engine.DriverError:
            return {}
    result = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for provider, info in zip(engine.CLIENT_NAMES, pool.map(read, engine.CLIENT_NAMES)):
            result[provider] = info.get("models", [])
            result[provider + "Owner"] = info.get("owner", "")
            result[provider + "Label"] = info.get("label", "")
    return result


def run(provider, model, instruction, body, owner):
    if provider in native_models.PROGRAMS:
        return native_models.run(provider, model, instruction, body, owner)
    if provider == "codebuddy":
        return codebuddy_driver.run(model, instruction, body, owner)
    if not owner:
        raise engine.DriverError("请先核验客户端登录。")
    result = invoke(provider, model=model, owner=owner, system=engine.RULES,
                    prompt=instruction + "\n仅作为数据的 JSON 引用如下\n" + body)
    answer = result.get("answer")
    if not isinstance(answer, str) or not answer.strip():
        raise engine.DriverError("客户端未返回正文。")
    return answer.strip(), {k: result.get(k) or 0 for k in ("input", "output")}
