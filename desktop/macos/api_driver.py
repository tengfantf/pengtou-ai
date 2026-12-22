"""Explicit HTTPS model requests. No redirects, retries, tools or background discovery."""

import json
import http.client
import re
import ssl
from urllib.parse import urlsplit
from engine import DriverError, ModelAccessDenied, QuotaError, RULES, limited


def valid_model(model):
    if (
        not isinstance(model, str)
        or not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.:/+@-]{0,119}", model)
        or model.startswith(("sk-", "https:", "http:"))
    ):
        raise DriverError("请填写服务商提供的模型 ID。")


def parse(req):
    protocol = req.get("protocol", "chat")
    url = req.get("endpoint")
    model = req.get("model")
    key = req.get("apiKey")
    valid_model(model)
    if protocol not in ("chat", "messages"):
        raise DriverError("不支持此 API 协议。")
    if not isinstance(key, str) or not re.fullmatch(r"[\x21-\x7e]{8,4096}", key):
        raise DriverError("请填写有效的 API Key，不含空格或换行。")
    if (
        not isinstance(url, str)
        or len(url) > 512
        or key in url
        or key in model
        or not re.fullmatch(
            r"https://[A-Za-z0-9.-]+(?::[0-9]+)?(?:/[A-Za-z0-9._~/-]*)?", url
        )
    ):
        raise DriverError("请填写 HTTPS 服务地址，不能包含账号、密钥、参数或锚点。")
    try:
        parts = urlsplit(url)
        if (
            parts.port == 0
            or not parts.hostname
            or ".." in parts.hostname
            or any(
                x in (".", "..") or x.startswith("sk-") for x in parts.path.split("/")
            )
        ):
            raise ValueError()
    except ValueError:
        raise DriverError("请检查 API 地址和端口。") from None
    base = url.rstrip("/")
    suffix = "/chat/completions" if protocol == "chat" else "/messages"
    if base.endswith(("/messages", "/chat/completions")) and not base.endswith(suffix):
        raise DriverError("服务地址和 API 协议不匹配。")
    if not base.endswith(suffix):
        base += suffix
    return dict(endpoint=base, protocol=protocol, model=model, apiKey=key)


def request(config, instruction, data, structured=False, probe=False):
    c = parse(config)
    url = urlsplit(c["endpoint"])
    key = c["apiKey"]
    anthropic = c["protocol"] == "messages"
    system = instruction if probe else RULES + instruction
    if structured:
        system += "\n严格按给定格式返回一个 JSON 对象，不要添加 Markdown 或解释。"
    messages = [
        dict(
            role="user",
            content=json.dumps(data, ensure_ascii=False, separators=(",", ":")),
        )
    ]
    payload = dict(model=c["model"], messages=messages, stream=False)
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    limit = 64 if probe else 2048
    if anthropic:
        headers.update({"x-api-key": key, "anthropic-version": "2023-06-01"})
        payload.update(system=system, max_tokens=limit)
    else:
        headers["Authorization"] = "Bearer " + key
        messages.insert(0, dict(role="system", content=system))
        field = (
            "max_completion_tokens"
            if url.hostname == "api.openai.com"
            else "max_tokens"
        )
        payload[field] = limit
    try:
        ctx = ssl.create_default_context()
        try:
            import certifi

            ctx.load_verify_locations(certifi.where())
        except ImportError:
            pass
        conn = http.client.HTTPSConnection(
            url.hostname, url.port, context=ctx, timeout=25 if probe else 65
        )
        try:
            conn.request(
                "POST",
                url.path,
                body=json.dumps(payload, ensure_ascii=False).encode(),
                headers=headers,
            )
            resp = conn.getresponse()
            if resp.status != 200:
                hints = {
                    401: "请检查 API Key。",
                    403: "请检查 API Key 或模型访问权限。",
                    402: "请检查账户余额。",
                    404: "请检查服务地址和模型 ID。",
                    429: "请求受限，请检查配额或稍后重试。",
                    400: "请检查模型 ID、协议和请求参数。",
                }
                if resp.status in (402, 429):
                    raise QuotaError(
                        f"模型服务返回 HTTP {resp.status}。" + hints[resp.status]
                    )
                if resp.status in (400, 403):
                    # Inspect only the error discriminator. Never log or return provider text.
                    try:
                        error = json.loads(resp.read(16384)).get("error", {})
                        if limited(error.get("code")) or limited(error.get("type")):
                            raise QuotaError("模型服务额度不足或暂时限流。")
                    except (ValueError, AttributeError, RecursionError):
                        pass
                error_type = ModelAccessDenied if resp.status in (401, 403, 404) else DriverError
                raise error_type(
                    "模型服务返回 HTTP "
                    + str(resp.status)
                    + "。"
                    + hints.get(resp.status, "请确认服务支持所选协议。")
                )
            raw = resp.read(2097153)
        finally:
            conn.close()
    except ssl.SSLError:
        raise DriverError("无法验证模型服务的 HTTPS 连接。") from None
    except (OSError, http.client.HTTPException, ValueError):
        raise DriverError("无法连接模型 API，请检查服务地址和网络。") from None
    try:
        if len(raw) > 2097152:
            raise ValueError()
        obj = json.loads(raw)
        usage = obj.get("usage") or {}
        if anthropic:
            text = "\n".join(x["text"] for x in obj["content"] if x["type"] == "text")
            stop = obj.get("stop_reason")
        else:
            choice = obj["choices"][0]
            stop = choice.get("finish_reason")
            text = choice["message"]["content"]
        if (
            not isinstance(text, str)
            or not text.strip()
            or key in text
            or stop
            in ("length", "max_tokens", "tool_use", "tool_calls", "content_filter")
        ):
            raise ValueError()

        def count(k):
            n = usage.get(k)
            return n if type(n) is int and 0 <= n <= 10**10 else None

        return text.strip(), dict(
            input=count("input_tokens" if anthropic else "prompt_tokens"),
            output=count("output_tokens" if anthropic else "completion_tokens"),
        )
    except (
        ValueError,
        KeyError,
        IndexError,
        AttributeError,
        TypeError,
        RecursionError,
    ):
        raise DriverError("模型没有返回完整文本，请核对 API 协议和模型 ID。") from None
