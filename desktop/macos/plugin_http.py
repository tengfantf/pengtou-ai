"""Bounded MCP Streamable HTTP client. No local launchers, redirects or ambient credentials."""

import http.client
import ipaddress
import json
import re
import socket
import ssl
import time
from urllib.parse import urlsplit

from engine import DriverError
from mcp_library import identifier, MAIL_URL, TDX_URL

VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26")
LIMIT = 2 * 1024 * 1024


class LoginRequired(DriverError):
    """The provider explicitly rejected a grant or requires interaction."""


class Unauthorized(DriverError):
    """HTTP 401 from a resource, distinct from permission and transport failures."""


def check(ok, message="插件响应不符合 MCP 协议，请核对地址和服务版本。"):
    if not ok:
        raise DriverError(message)


def endpoint(url):
    message = "请填写公网 HTTPS 服务地址，不含账号、密钥、参数或锚点。"
    check(
        isinstance(url, str)
        and len(url) <= 1024
        and re.fullmatch(
            r"https://[a-zA-Z0-9.-]+(?::[0-9]+)?(?:/[a-zA-Z0-9._~/-]*)?", url
        ),
        message,
    )
    u = urlsplit(url)
    try:
        check(
            u.hostname
            and "." in u.hostname
            and ".." not in u.hostname
            and u.port != 0
            and all(x not in (".", "..") for x in u.path.split("/")),
            message,
        )
    except ValueError:
        raise DriverError(message) from None
    return u


def address(host, port):
    # Resolve once, reject mixed private/public answers, then pin the socket.
    answers = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    # Some desktop VPNs synthesize benchmark addresses. Only allow that
    # route for a pinned catalog origin, still with TLS hostname verification.
    fixed = {
        (urlsplit(url).hostname, urlsplit(url).port or 443)
        for url in (MAIL_URL, TDX_URL)
    }
    for *_, addr in answers:
        ip = ipaddress.ip_address(addr[0])
        if (host, port) in fixed and ip in ipaddress.ip_network("198.18.0.0/15"):
            continue
        check(
            ip.is_global
            and not ip.is_multicast
            and not ip.is_reserved
            and not (
                ip.version == 6
                and (
                    ip.ipv4_mapped
                    or ip.sixtofour
                    or ip.teredo
                    or ip in ipaddress.ip_network("64:ff9b::/96")
                )
            ),
            "插件只支持公网 HTTPS 服务，不能连接本机或内网地址。",
        )
    check(answers)
    return sorted(answers, key=lambda a: a[0] != socket.AF_INET)[0][-1]


def decode(data):
    try:
        value = json.loads(data)
        check(isinstance(value, dict))
        return value
    except (ValueError, TypeError, RecursionError):
        raise DriverError("插件返回的数据格式无效。") from None


def event(response, expected):
    deadline = time.monotonic() + 20
    remaining = LIMIT
    parts = []
    while remaining > 0 and time.monotonic() < deadline:
        line = response.readline(min(remaining, 262144))
        if not line:
            break
        remaining -= len(line)
        line = line.rstrip(b"\r\n")
        if line.startswith(b"data:"):
            parts.append(line[5:].lstrip())
        elif not line and parts:
            msg = decode(b"\n".join(parts))
            if msg.get("id") == expected:
                return msg
            parts = []
    raise DriverError("未收到完整的插件结果。请先在服务端核对执行状态。")


def request(
    url,
    method="GET",
    body=None,
    headers=None,
    expected=None,
    optional=False,
    *,
    renewal=False,
):
    u = endpoint(url)
    conn = None
    try:
        addr = address(u.hostname, u.port or 443)
        ctx = ssl.create_default_context()
        try:
            import certifi

            ctx.load_verify_locations(certifi.where())
        except ImportError:
            pass
        conn = http.client.HTTPSConnection(u.hostname, u.port, timeout=15, context=ctx)
        conn._create_connection = lambda *a, **kw: socket.create_connection(
            addr[:2], timeout=15
        )
        conn.request(method, u.path or "/", body, headers or {})
        res = conn.getresponse()
        if res.status == 404 and optional:
            return None, None
        if renewal and res.status in (400, 401, 403):
            error = decode(res.read(32768)).get("error")
            if error in (
                "invalid_grant",
                "invalid_client",
                "unauthorized_client",
                "interaction_required",
                "login_required",
                "consent_required",
            ):
                raise LoginRequired("插件授权已失效，请重新授权。")
        if res.status == 401:
            raise Unauthorized("插件拒绝了当前登录，请检查授权状态。")
        if res.status == 403:
            raise DriverError("插件没有此操作的权限，请检查服务商的权限设置。")
        check(200 <= res.status < 300, "插件请求未成功，请核对服务地址和授权方式。")
        if expected is False:
            return {}, None
        if res.getheader("Content-Type", "").lower().startswith("text/event-stream"):
            check(expected is not None)
            result = event(res, expected)
        else:
            data = res.read(LIMIT + 1)
            check(len(data) <= LIMIT, "插件响应过大，请缩小查询范围。")
            result = decode(data)
        return result, res.getheader("Mcp-Session-Id")
    except (OSError, ValueError, http.client.HTTPException) as exc:
        raise DriverError(
            "无法安全连接插件或请求超时，请检查地址、证书和网络。"
        ) from exc
    finally:
        if conn:
            conn.close()


class Client:
    def __init__(self, url, token):
        self.url = url
        self.headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if token:
            check(re.fullmatch(r"[!-~]{1,4096}", token), "请检查插件访问令牌。")
            self.headers["Authorization"] = "Bearer " + token
        self.seq = 0

    def rpc(self, method, params, notice=False):
        self.seq += 1
        msg = dict(jsonrpc="2.0", method=method, params=params)
        if not notice:
            msg["id"] = self.seq
        result, session = request(
            self.url,
            "POST",
            json.dumps(msg, allow_nan=False).encode(),
            self.headers,
            False if notice else self.seq,
        )
        if notice:
            return
        check(
            result.get("jsonrpc") == "2.0"
            and result.get("id") == self.seq
            and not result.get("error")
            and isinstance(result.get("result"), dict),
            "MCP 服务拒绝请求或响应无效，请核对操作及参数。",
        )
        if method == "initialize" and session:
            check(re.fullmatch(r"[!-~]{1,1024}", session))
            self.headers["Mcp-Session-Id"] = session
        return result["result"]

    def tools(self):
        result = self.rpc(
            "initialize",
            dict(
                protocolVersion=VERSIONS[0],
                capabilities={},
                clientInfo=dict(name="Pengtou", version="1.0"),
            ),
        )
        check(
            result.get("protocolVersion") in VERSIONS
            and "tools" in result.get("capabilities", {})
        )
        self.headers["MCP-Protocol-Version"] = result["protocolVersion"]
        self.rpc("notifications/initialized", {}, True)
        tools = {}
        params = {}
        for _ in range(12):
            page = self.rpc("tools/list", params)
            check(isinstance(page.get("tools"), list))
            for item in page["tools"]:
                name = item.get("name") if isinstance(item, dict) else None
                if not identifier(name):
                    continue
                check(name not in tools and len(tools) < 2048)
                schema = item.get("inputSchema")
                check(isinstance(schema, dict) and schema.get("type") == "object")
                tools[name] = item
            cursor = page.get("nextCursor")
            if not cursor:
                return tools
            check(isinstance(cursor, str) and len(cursor) < 4096)
            params = {"cursor": cursor}
        raise DriverError("操作目录分页过多，未授权。")

    def call(self, name, args):
        try:
            result = self.rpc("tools/call", dict(name=name, arguments=args))
            check(not result.get("isError"))
        except DriverError as error:
            raise DriverError(
                "插件未返回成功结果，未自动重试。请先在原服务确认是否已经执行。"
            ) from error
        parts = [
            x["text"]
            for x in result.get("content", [])
            if isinstance(x, dict)
            and x.get("type") == "text"
            and isinstance(x.get("text"), str)
        ]
        if not parts and "structuredContent" in result:
            parts.append(json.dumps(result["structuredContent"], ensure_ascii=False))
        text = "\n".join(parts)
        token = self.headers.get("Authorization", "")[7:]
        if token:
            text = text.replace(token, "***")
        return text[:12000] + ("…（已截断）" if len(text) > 12000 else "")
