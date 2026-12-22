"""An interactive public OAuth client for MCP. Authorization codes never enter the WebView."""

import base64, hashlib, http.server, json, os, secrets, subprocess, sys, time
from urllib.parse import parse_qs, urlencode, urlsplit
import plugin_http as net
from plugin_http import check
from engine import DriverError
from mcp_library import MAIL_URL, TDX_URL


def discover(url):
    u = net.endpoint(url)
    root = "https://" + u.netloc
    resource = None
    for suffix in dict.fromkeys((u.path.rstrip("/"), "")):
        resource, _ = net.request(
            root + "/.well-known/oauth-protected-resource" + suffix, optional=True
        )
        if resource:
            break
    check(
        resource
        and resource.get("resource", "").rstrip("/") == url.rstrip("/")
        and isinstance(resource.get("authorization_servers"), list)
        and resource["authorization_servers"],
        "未发现与该插件匹配的 OAuth 服务，可改用该服务签发的访问令牌。",
    )
    issuer = resource["authorization_servers"][0]
    auth = net.endpoint(issuer)
    base = "https://" + auth.netloc
    path = auth.path.rstrip("/")
    for target in dict.fromkeys(
        (
            base + "/.well-known/oauth-authorization-server" + path,
            base + "/.well-known/openid-configuration" + path,
            base + path + "/.well-known/openid-configuration",
        )
    ):
        meta, _ = net.request(target, optional=True)
        if meta:
            break
    check(
        meta
        and meta.get("issuer") == issuer
        and "S256" in meta.get("code_challenge_methods_supported", []),
        "授权服务器没有声明支持 PKCE S256，请改用访问令牌。",
    )
    return validate_endpoints(meta)


def validate_endpoints(meta):
    auth = net.endpoint(meta.get("issuer"))
    for key in ["authorization_endpoint", "token_endpoint", "registration_endpoint"]:
        if key == "registration_endpoint" and not meta.get(key):
            continue
        dest = net.endpoint(meta.get(key))
        check(dest.netloc == auth.netloc, "授权服务跨域，请改用访问令牌。")
    return meta


def launch(url):
    if sys.platform == "darwin":
        subprocess.run(
            ["/usr/bin/open", url],
            check=True,
            timeout=8,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    elif sys.platform == "win32":
        os.startfile(url)
    else:
        raise DriverError("请在桌面应用中完成登录。")


class Loopback(http.server.HTTPServer):
    def get_request(self):
        sock, addr = super().get_request()
        sock.settimeout(2)
        return sock, addr


class Callback(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        target = urlsplit(self.path)
        params = parse_qs(target.query)
        if (
            self.headers.get("Host") != "127.0.0.1:" + str(self.server.server_port)
            or target.path != "/callback"
            or params.get("state") != [self.server.state]
            or params.get("iss", [self.server.issuer]) != [self.server.issuer]
        ):
            self.send_error(400)
            return
        ok = len(params.get("code", [])) == 1 and not params.get("error")
        self.server.oauth_error = params.get("error", [""])[0]
        self.server.code = params["code"][0] if ok else ""
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write("请回到碰头 AI 查看授权结果，可以关闭此页面。".encode())


def subject(meta, result, client, nonce):
    """Only bind a provider identity verified for this exact sign-in."""
    import jwt

    try:
        uri = meta["jwks_uri"]
        check(net.endpoint(uri).netloc == net.endpoint(meta["issuer"]).netloc)
        token = result["id_token"]
        header = jwt.get_unverified_header(token)
        alg = header["alg"]
        check(alg in ("RS256", "ES256", "PS256"))
        keys, _ = net.request(uri)
        matched = [
            k
            for k in keys["keys"]
            if k.get("kid") == header.get("kid")
            and k.get("use", "sig") == "sig"
            and k.get("alg", alg) == alg
        ]
        check(len(matched) == 1)
        key = jwt.PyJWK.from_dict(matched[0], algorithm=alg)
        claims = jwt.decode(
            token,
            key.key,
            algorithms=[alg],
            audience=client,
            issuer=meta["issuer"],
            options={"require": ["exp", "iat", "sub", "nonce", "iss", "aud"]},
        )
        check(
            claims["nonce"] == nonce
            and claims["sub"]
            and claims.get("azp", client) == client
            and claims["aud"] in (client, [client])
        )
        return hashlib.sha256(
            json.dumps([meta["issuer"], client, claims["sub"]]).encode()
        ).hexdigest()
    except (KeyError, TypeError, ValueError, jwt.PyJWTError) as exc:
        raise DriverError("无法核对插件登录身份，请稍后重试。") from exc


def session(result, previous=""):
    check(
        str(result.get("token_type", "")).lower() == "bearer"
        and isinstance(result.get("access_token"), str)
        and result["access_token"],
        "服务未签发可用的访问令牌。",
    )
    renewal = result.get("refresh_token", previous)
    check(isinstance(renewal, str) and len(renewal) <= 16384)
    return (
        result["access_token"],
        int(time.time()) + max(1, int(result.get("expires_in", 3600))),
        renewal,
    )


def renew(url, profile, refresh):
    # Send only to the exact, TLS-validated issuer endpoint used at sign-in.
    check(
        net.endpoint(profile["issuer"]).netloc
        == net.endpoint(profile["token_endpoint"]).netloc
    )
    payload = dict(
        grant_type="refresh_token",
        refresh_token=refresh,
        client_id=profile["client_id"],
        resource=url,
    )
    result, _ = net.request(
        profile["token_endpoint"],
        "POST",
        urlencode(payload).encode(),
        {"Content-Type": "application/x-www-form-urlencoded"},
        renewal=True,
    )
    return session(result, refresh)


def login(url, client, scope, issuer, *, manual=None, resume=None):
    if manual is not None:
        check(issuer and isinstance(manual, dict))
        meta = validate_endpoints(
            dict(
                issuer=issuer,
                authorization_endpoint=manual.get("authorization_endpoint"),
                token_endpoint=manual.get("token_endpoint"),
                registration_endpoint=manual.get("registration_endpoint"),
            )
        )
    else:
        meta = discover(url)
    if issuer is None:
        # One-click sign-in only for explicitly mapped services and issuers.
        trusted = {
            MAIL_URL: {"api.mail.qq.com", "mail.qq.com", "oauth.mail.qq.com"},
            TDX_URL: {
                "txmcp.tdx.com.cn:3001",
                "txmcp.tdx.com.cn",
                "auth.tdx.com.cn",
                "oauth.tdx.com.cn",
            },
        }
        issuer = meta["issuer"]
        check(
            net.endpoint(issuer).netloc in trusted.get(url, set()),
            "登录服务尚未核实，请在高级设置中核对服务商后再授权。",
        )
        check(
            meta.get("registration_endpoint"),
            "服务商没有开放自动注册。可先跳过，待服务商支持后再授权。",
        )
    check(meta["issuer"] == issuer, "授权服务发生变化，请重新检查。")
    check(isinstance(scope, str) and len(scope) <= 512)
    oidc = (
        manual is None
        and "openid" in meta.get("scopes_supported", [])
        and bool(meta.get("jwks_uri"))
        and "none" in meta.get("prompt_values_supported", ["none"])
    )
    if oidc:
        try:
            oidc = net.endpoint(meta["jwks_uri"]).netloc == net.endpoint(issuer).netloc
        except DriverError:
            oidc = False
    if resume:
        if not oidc or not client or not resume.get("subject"):
            raise net.LoginRequired("服务商未提供免交互登录。")
        check(
            client == resume["client_id"]
            and scope == resume["scope"]
            and all(
                resume.get(k) == meta[k]
                for k in ("issuer", "token_endpoint", "authorization_endpoint")
            )
        )
    if oidc and "openid" not in scope.split():
        scope = (scope + " openid").strip()
    with Loopback(("127.0.0.1", 0), Callback) as server:
        server.state = secrets.token_urlsafe(32)
        server.issuer = issuer
        server.code = None
        server.oauth_error = ""
        server.timeout = 1
        redirect = f"http://127.0.0.1:{server.server_port}/callback"
        if not client:
            check(
                meta.get("registration_endpoint"),
                "服务不支持自动注册，请填写该服务提供的公开客户端 ID。",
            )
            data = dict(
                client_name="Pengtou AI",
                redirect_uris=[redirect],
                token_endpoint_auth_method="none",
                grant_types=["authorization_code"],
                response_types=["code"],
            )
            if "refresh_token" in meta.get("grant_types_supported", []):
                data["grant_types"].append("refresh_token")
            registered, _ = net.request(
                meta["registration_endpoint"],
                "POST",
                json.dumps(data).encode(),
                {"Content-Type": "application/json"},
            )
            client = registered.get("client_id")
        check(
            isinstance(client, str)
            and 0 < len(client) <= 512
            and isinstance(scope, str)
            and len(scope) <= 512
        )
        verifier = secrets.token_urlsafe(48)
        challenge = (
            base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
            .decode()
            .rstrip("=")
        )
        common = dict(client_id=client, redirect_uri=redirect, resource=url)
        params = dict(
            **common,
            response_type="code",
            state=server.state,
            code_challenge=challenge,
            code_challenge_method="S256",
        )
        if scope:
            params["scope"] = scope
        if oidc:
            params["nonce"] = secrets.token_urlsafe(32)
        if resume:
            params["prompt"] = "none"
        try:
            launch(meta["authorization_endpoint"] + "?" + urlencode(params))
        except (OSError, subprocess.SubprocessError):
            raise DriverError("无法打开系统浏览器，请检查默认浏览器。") from None
        deadline = time.monotonic() + (20 if resume else 120)
        while server.code is None and time.monotonic() < deadline:
            server.handle_request()
        if server.oauth_error in (
            "access_denied",
            "consent_required",
            "login_required",
            "interaction_required",
            "account_selection_required",
            "invalid_client",
            "unauthorized_client",
        ):
            raise net.LoginRequired("服务商要求确认登录，请重新授权。")
        check(server.code, "登录未完成，请稍后重试。")
        payload = dict(
            **common,
            code=server.code,
            grant_type="authorization_code",
            code_verifier=verifier,
        )
        result, _ = net.request(
            meta["token_endpoint"],
            "POST",
            urlencode(payload).encode(),
            {"Content-Type": "application/x-www-form-urlencoded"},
            **({"renewal": True} if resume else {}),
        )
        profile = dict(
            issuer=issuer,
            client_id=client,
            scope=scope,
            token_endpoint=meta["token_endpoint"],
            authorization_endpoint=meta["authorization_endpoint"],
        )
        if oidc:
            profile["subject"] = subject(meta, result, client, params["nonce"])
            if resume and profile["subject"] != resume["subject"]:
                raise net.LoginRequired("浏览器登录的是其他账号，请切换回原账号。")
        return (*session(result), profile)
