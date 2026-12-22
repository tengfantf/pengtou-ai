"""One two-person project per desktop. Network peers receive only matched exports. No model calls in this worker."""

import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import socket
import socketserver
import sqlite3
import ssl
import subprocess
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import assist
import cloud_link
import accounts
import im_cache
import engine
import chat_agent
import offline_reply
import feed
import distill
import host_platform as host

PORT = 47863
MAX_WIRE = 512 * 1024
TTL = 24 * 3600
NETWORKS = [
    ipaddress.ip_network(n)
    for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.1/32")
]
OFFLINE = "暂时连不上中继。请确认两台电脑在同一内网、允许本地网络访问，且发起人的客户端已打开。"
REMOTE_OFFLINE = "异地连接中断。请检查双方 Tailscale、设备访问权限、主机 TCP 47863 和碰头 AI 是否在线。"
TAILNET = ipaddress.IPv4Network("100.64.0.0/10")


class Problem(Exception):
    pass


def now():
    return int(time.time())


def check(ok, msg="请求无效，请刷新后再试。"):
    if not ok:
        raise Problem(msg)


def field(v, n):
    check(
        isinstance(v, str)
        and 0 < len(v.strip()) <= n
        and not re.search(
            r"[\x00-\x09\x0b-\x1f\u202a-\u202e\u2066-\u2069\ud800-\udfff]", v
        ),
        "请检查填写内容和长度。",
    )
    return v.strip()


def digest(b):
    return hashlib.sha256(b).hexdigest()


def private(ip):
    try:
        return isinstance(ip, str) and any(
            ipaddress.IPv4Address(ip) in n for n in NETWORKS
        )
    except ValueError:
        return False


def overlay(ip):
    try:
        return isinstance(ip, str) and ipaddress.IPv4Address(ip) in TAILNET
    except ValueError:
        return False


def tailnet():
    """Only authorize PT2 from a running local Tailscale client, never by prefix alone."""
    if host.WINDOWS:
        paths = [
            Path(
                os.environ.get("ProgramW6432")
                or os.environ.get("ProgramFiles")
                or r"C:\Program Files"
            )
            / "Tailscale/tailscale.exe",
        ]
    else:
        paths = [
            Path("/usr/local/bin/tailscale"),
            Path("/opt/homebrew/bin/tailscale"),
            Path("/Applications/Tailscale.app/Contents/MacOS/Tailscale"),
        ]
    cli = next((x for x in paths if x.is_file() and os.access(x, os.X_OK)), None)
    check(
        cli,
        "未找到 Tailscale。请从 tailscale.com/download 安装到默认位置并登录，再重新检测。",
    )
    try:
        result = subprocess.run(
            [str(cli), "status", "--json"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=dict(os.environ, TAILSCALE_BE_CLI="1"),
            timeout=4,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            check=True,
        )
        status = json.loads(result.stdout)
        check(
            status.get("BackendState") == "Running",
            "请在 Tailscale 中登录并连接，再重新检测。",
        )
        ips = (
            status.get("TailscaleIPs")
            or status.get("Self", {}).get("TailscaleIPs")
            or []
        )
        ip = next((x for x in ips if overlay(x)), None)
        check(ip, "未找到 Tailscale IPv4 地址。请检查网络状态和地址分配。")
        peers = {
            x
            for device in (status.get("Peer") or {}).values()
            for x in device.get("TailscaleIPs") or []
            if overlay(x) and x != ip
        }
        return ip, peers
    except (
        OSError,
        subprocess.SubprocessError,
        ValueError,
        TypeError,
        AttributeError,
        RecursionError,
    ):
        raise Problem(
            "无法读取 Tailscale 状态。请检查客户端、登录状态和命令行集成。"
        ) from None


def addresses():
    if host.WINDOWS:
        return [s for s in host.addresses() if s != "127.0.0.1" and private(s)]
    out = subprocess.check_output(["/sbin/ifconfig"], timeout=4, text=True)
    return list(
        dict.fromkeys(
            ip
            for ip in re.findall(r"\binet ([0-9.]+) ", out)
            if ip != "127.0.0.1" and private(ip)
        )
    )


def card(data):
    check(isinstance(data, dict))
    return {"title": field(data.get("title"), 48), "body": field(data.get("body"), 600)}


def match(q, cards):
    """Deterministic, extractive responder. Only explicitly approved cards enter this function."""

    def tokens(text):
        parts = re.findall(r"[a-z0-9][a-z0-9.+_-]*|[\u4e00-\u9fff]+", text.lower())
        return {
            t
            for word in parts
            for t in (
                [word]
                if word.isascii()
                else [word[i : i + 2] for i in range(len(word) - 1)]
            )
        } - {
            "如何",
            "怎么",
            "什么",
            "我们",
            "这个",
            "可以",
            "是否",
            "一个",
            "哪些",
            "为什么",
            "有没",
            "没有",
            "需要",
            "时候",
            "之前",
            "处理",
            "问题",
        }

    terms = tokens(q)
    best = None
    high = 0
    for c in cards:
        title, body = tokens(c["title"]), tokens(c["body"])
        score = 4 * len(terms & title) + len(terms & body)
        if c["title"].lower() in q.lower():
            score += 10
        if score > high and (
            score >= 2 or any(t.isascii() and len(t) > 2 for t in terms & body)
        ):
            best = card(c)
            high = score
    return best


def wire(sock, value):
    raw = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode() + b"\n"
    check(len(raw) <= MAX_WIRE)
    sock.sendall(raw)


def read(sock):
    with sock.makefile("rb") as f:
        raw = f.readline(MAX_WIRE + 1)
    check(len(raw) <= MAX_WIRE and raw.endswith(b"\n"))
    v = json.loads(raw)
    check(isinstance(v, dict))
    return v


def call(c, payload, port=PORT):
    remote = c.get("remote", False)
    source = None
    if remote:
        check(overlay(c["ip"]) and overlay(c.get("source")) and c["source"] != c["ip"])
        source = (c["source"], 0)
    else:
        check(private(c["ip"]))
    # The one-time invitation pins the exact self-signed certificate before any credentials leave.
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    with (
        socket.create_connection(
            (c["ip"], port), timeout=4, source_address=source
        ) as raw,
        ctx.wrap_socket(raw) as sock,
    ):
        check(
            hmac.compare_digest(digest(sock.getpeercert(binary_form=True)), c["pin"]),
            "中继身份不匹配，已停止发送。请向发起人核对邀请。",
        )
        # A work invitation requires two directory calls by the host.
        sock.settimeout(22 if payload.get("proof") else 10)
        wire(sock, payload)
        r = read(sock)
        if r.get("error"):
            raise Problem(field(r["error"], 140))
        return r


class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        self.request.settimeout(4)
        with self.server.ctx.wrap_socket(self.request, server_side=True) as s:
            try:
                result = self.server.room.remote(read(s), self.server)
            except Problem as e:
                result = {"error": str(e)}
            except (ValueError, TypeError, KeyError, RecursionError):
                result = {"error": "消息格式无效。"}
            wire(s, result)


class Server(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = not host.WINDOWS
    daemon_threads = True

    def __init__(self, room, ctx):
        self.room, self.ctx = room, ctx
        self.slots = threading.BoundedSemaphore(8)
        super().__init__((room.c["ip"], room.port), Handler)

    def verify_request(self, request, client_address):
        return (overlay if self.room.c.get("remote") else private)(client_address[0])

    def process_request(self, request, addr):
        if not self.slots.acquire(False):
            self.shutdown_request(request)
            return
        super().process_request(request, addr)

    def process_request_thread(self, *args):
        try:
            super().process_request_thread(*args)
        finally:
            self.slots.release()

    def handle_error(self, *args):
        pass


class Team:
    def __init__(self, root, port=PORT, home=None, directory=None):
        self.directory = directory
        self.retired = False
        self.work = bool(
            directory and directory.current and directory.current.get("tenant")
        )
        self.home = Path(home) if home else Path.home()
        self.pending = {}
        self.listener = None
        self.root = Path(root)
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.path = self.root / "room.json"
        self.key = self.root / "host.key"
        self.cert = self.root / "host.pem"
        self.port = port
        self.lock = threading.RLock()
        self.server = None
        self.guest = None
        self.last = 0
        self.error = ""
        self.view = {}
        self.c = json.loads(self.path.read_text()) if self.path.exists() else {}
        if self.c.get("host"):
            try:
                self.listen()
            except (OSError, Problem):
                self.error = (
                    REMOTE_OFFLINE
                    if self.c.get("remote")
                    else "中继未启动。检查本机地址或端口，恢复网络后重试。"
                )

    def guard(self, fresh=False):
        check(not self.retired, "空间已切换。")
        if not self.directory:
            return
        if self.work and fresh:
            self.directory.refresh(self.c.get("peer_uid"), force=True)
            check(not self.directory.error, "企业身份核验失败，请稍后重试。")
        check(self.directory.usable, "当前空间已锁定。")
        if self.work and self.c.get("peer") and not self.c.get("departed"):
            check(
                self.c.get("peer_uid") and not self.directory.peer_blocked,
                "协作成员已离开企业，请结束该项目。",
            )

    def account_op(self, op, **kw):
        try:
            return self.directory.remote(op, **kw)
        except accounts.AccountError as exc:
            raise Problem(str(exc)) from exc

    def save(self):
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.c, ensure_ascii=False))
        tmp.chmod(0o600)
        tmp.replace(self.path)

    def listen(self):
        if self.c.get("cloud"):
            check(re.fullmatch("[0-9a-f]{64}", self.c["link"]))
        elif self.c.get("remote"):
            check(overlay(self.c["ip"]), "异地项目地址无效。")
        else:
            check(private(self.c["ip"]), "本地项目地址无效。")
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(self.cert, self.key)
        if self.c.get("cloud"):
            self.server = cloud_link.Host(ctx, self.c["link"], self.cloud_request)
            return
        self.server = Server(self, ctx)
        threading.Thread(
            target=self.server.serve_forever, args=(0.12,), daemon=True
        ).start()

    def cloud_request(self, req, server):
        try:
            result = self.remote(req, server)
            if req.get("action") == "poll" and req.get("seen") == digest(
                json.dumps(result).encode()
            ):
                return {"unchanged": True}
            return result
        except Problem as e:
            return {"error": str(e)}
        except (ValueError, TypeError, KeyError, RecursionError):
            return {"error": "消息格式无效。"}

    def cloud_call(self, c, params):
        if self.guest is None:
            self.guest = cloud_link.Guest(c["link"], c["pin"])
        try:
            answer = self.guest.call(params)
        except OSError as exc:
            raise Problem(cloud_link.OFFLINE) from exc
        if answer.get("error"):
            raise Problem(field(answer["error"], 140))
        return answer

    def stop(self):
        if self.guest:
            self.guest.close()
            self.guest = None
        if self.server:
            self.server.shutdown()
            self.server.server_close()
            self.server = None

    def learn_off(self):
        token = self.c.pop("learning", None)
        if token:
            self.save()
            distill.revoke(self.root.parent, token)

    def disconnect_hook(self):
        try:
            assist.disable(self)
        except (OSError, ValueError, sqlite3.Error, TypeError):
            raise Problem(
                "已停用自动求助。工具配置有变化，请检查 hooks 设置后再次移除。"
            )

    def reset(self):
        self.disconnect_hook()
        self.learn_off()
        self.stop()
        self.c = {}
        self.view = {}
        self.error = ""
        self.last = 0
        for p in (self.path, self.key, self.cert, self.path.with_suffix(".tmp")):
            p.unlink(missing_ok=True)

    def invite(self):
        if self.c.get("cloud"):
            self.stop()
            self.c["link"] = secrets.token_hex(32)
            self.listen()
        self.c.update(invite=secrets.token_hex(20), until=now() + 600)
        self.save()

    def create(self, ip, name, project, remote=False, cloud=False):
        check(not self.c)
        if cloud:
            check(not remote)
            ip = ""
        elif remote:
            check(
                overlay(ip) and ip == tailnet()[0], "Tailscale 地址已改变，请重新检测。"
            )
        else:
            check(private(ip))
        project = field(project, 32)
        name = field(name, 20)
        try:
            if host.WINDOWS:
                host.certificate(self.key, self.cert)
            else:
                subprocess.run(
                    [
                        "/usr/bin/openssl",
                        "req",
                        "-x509",
                        "-newkey",
                        "rsa:2048",
                        "-nodes",
                        "-sha256",
                        "-days",
                        "365",
                        "-subj",
                        "/CN=Pengtou-LAN",
                        "-keyout",
                        str(self.key),
                        "-out",
                        str(self.cert),
                    ],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    check=True,
                    timeout=12,
                )
            self.key.chmod(0o600)
            self.c = {
                "host": True,
                "cloud": cloud,
                "remote": remote,
                "ip": ip,
                "project": project,
                "name": name,
                "pin": digest(ssl.PEM_cert_to_DER_cert(self.cert.read_text())),
                "cards": [],
                "tasks": [],
                "peer": "",
                "approved": False,
                "paused": False,
            }
            if not cloud:
                self.listen()
            self.invite()
        except (OSError, subprocess.SubprocessError):
            self.reset()
            if cloud:
                raise Problem(cloud_link.OFFLINE)
            raise Problem("无法启动中继，请检查所选地址和端口 47863 是否可用。")

    def join(self, code, name):
        check(not self.c)
        code = field(code, 256)
        check(
            code.startswith("W-") == self.work,
            "企业项目需切换到同一企业账号，普通项目请使用个人账号。",
        )
        if self.work:
            code = code[2:]
        m = re.fullmatch(
            r"PT([123])-([0-9.]{7,15}|[0-9a-f]{64})-([0-9a-f]{64})-([0-9a-f]{40})",
            re.sub(r"\s", "", field(code, 256)),
        )
        check(m, "请输入完整的碰头 AI 邀请码。")
        remote = m[1] == "2"
        source = None
        cloud = m[1] == "3"
        if cloud:
            check(re.fullmatch("[0-9a-f]{64}", m[2]), "云端邀请码格式无效。")
        elif remote:
            check(overlay(m[2]), "异地邀请码地址无效。")
            source, peers = tailnet()
            check(
                m[2] in peers,
                "Tailscale 中未发现邀请方地址。请先接受设备共享或加入同一团队网络，核对主机地址。",
            )
        else:
            check(private(m[2]), "局域网邀请码地址无效。")
        c = {
            "host": False,
            "remote": remote,
            "source": source,
            "cloud": cloud,
            "ip": "" if cloud else m[2],
            "pin": m[3],
            "name": field(name, 20),
            "token": secrets.token_hex(32),
            "cards": [],
            "paused": False,
        }
        payload = {
            "action": "join",
            "name": c["name"],
            "invite": m[4],
            "token": c["token"],
        }
        if self.work:
            binding = digest((c["pin"] + c["token"]).encode())
            payload["proof"] = self.account_op("issue", binding=binding)["proof"]
        if cloud:
            c["link"] = m[2]
            try:
                r = self.cloud_call(c, payload)
                field(r.get("project"), 32)
                field(r.get("peer"), 20)
            except Exception:
                self.stop()
                raise
        else:
            try:
                r = call(c, payload, self.port)
            except OSError as exc:
                raise Problem(REMOTE_OFFLINE if remote else OFFLINE) from exc
        if self.work:
            try:
                member = self.account_op(
                    "verify", binding=binding, proof=r.get("proof")
                )
                c["peer_uid"] = member["id"]
                r["peer"] = member["name"]
            except Problem:
                self.stop()
                raise
        c.update(project=field(r["project"], 32), peer=field(r["peer"], 20))
        self.c = c
        self.save()
        self.view = {"approved": False, "tasks": [], "online": True}

    def remote(self, r, server):
        with self.lock:
            c = self.c
            check(server is self.server and c.get("host"))
            self.guard(False)
            token = field(r.get("token"), 64)
            check(re.fullmatch("[0-9a-f]{64}", token))
            auth = digest(token.encode())
            if r.get("action") == "join":
                check(
                    not c["peer"]
                    and c["until"] > now()
                    and hmac.compare_digest(c["invite"], field(r.get("invite"), 40)),
                    "邀请已使用或已过期，请发起人重新邀请。",
                )
                result = {}
                if self.work:
                    binding = digest((c["pin"] + token).encode())
                    member = self.account_op(
                        "verify", binding=binding, proof=r.get("proof")
                    )
                    result = self.account_op("issue", binding=binding)
                    c["peer_uid"] = member["id"]
                    name = member["name"]
                    c["name"] = self.directory.current["name"]
                else:
                    check("proof" not in r, "空间类型不符。")
                    name = field(r.get("name"), 20)
                check(name != c["name"], "请使用不同的显示名。")
                c.update(peer=name, auth=auth, until=0, invite="")
                self.last = now()
                self.save()
                return {"project": c["project"], "peer": c["name"], **result}
            check(
                c.get("auth") and hmac.compare_digest(c["auth"], auth),
                "成员身份已失效，请退出并重新加入。",
            )
            if r["action"] != "poll":
                self.guard(True)
            if r["action"] == "leave":
                self.learn_off()
                c.update(approved=False, departed=True, auth="", tasks=[])
                self.save()
                return {}
            self.last = now()
            return self.route(r, False)

    def route(self, r, owner):
        c = self.c
        act = r["action"]
        tasks = c["tasks"]
        live = [t for t in tasks if now() - t["at"] < TTL]
        if len(live) != len(tasks):
            tasks[:] = live
            self.save()
        if act != "poll":
            check(c["approved"], "请等待发起人确认成员。")
            if act == "ask":
                check(len(tasks) < 40, "试用项目 24 小时内最多 40 条，请稍后再试。")
                tasks.insert(
                    0,
                    {
                        "id": secrets.token_hex(12),
                        "owner": owner,
                        "at": now(),
                        "q": field(r.get("q"), 360),
                        "status": "waiting",
                        "proactive": r.get("proactive") is True,
                    },
                )
            else:
                t = next((x for x in tasks if x["id"] == r.get("id")), None)
                check(t, "问题已过期。")
                if act == "answer":
                    check(
                        t["owner"] != owner and t["status"] in ("waiting", "miss"),
                        "这条问题已处理。",
                    )
                    if r.get("card") is None:
                        check(t["status"] == "waiting")
                        t.update(status="miss")
                    else:
                        t.update(
                            status="returned",
                            card=card(r["card"]),
                            automatic=r.get("automatic") is True,
                        )
                elif act == "done":
                    check(t["owner"] == owner and t["status"] != "done")
                    t["status"] = "done"
                else:
                    raise Problem("未知操作。")
            self.save()
        return {
            "approved": c["approved"],
            "online": now() - self.last < 15 if owner else True,
            "tasks": [dict(t, mine=t["owner"] == owner) for t in tasks]
            if c["approved"]
            else [],
        }

    def exchange(self, action, **params):
        self.guard(action not in ("poll", "leave"))
        c = self.c
        req = dict(action=action, **params)
        if c["host"]:
            self.view = self.route(req, True)
        elif c.get("cloud"):
            if action == "poll" and self.view:
                req["seen"] = digest(json.dumps(self.view).encode())
            response = self.cloud_call(c, dict(req, token=c["token"]))
            if not response.get("unchanged"):
                self.view = response
        else:
            self.view = call(c, dict(req, token=c["token"]), self.port)
        self.error = ""
        if c.get("cloud") and c["host"] and self.server and not self.server.connected:
            self.error = self.server.error

    def pump(self):
        with self.lock:
            c = self.c
            if not c:
                return
            try:
                self.guard()
                if c["host"] and not self.server:
                    self.listen()
                self.exchange("poll")
                if c["paused"] or not self.view["approved"]:
                    return
                if (
                    c.get("learning")
                    and not c["host"]
                    and now() - c.get("connected", 0) >= 20
                ):
                    c["connected"] = now()
                    self.save()
                export = None
                for t in self.view["tasks"]:
                    if not t["mine"] and t["status"] in ("waiting", "miss"):
                        hit = match(t["q"], c["cards"])
                        if not hit and c.get("learning"):
                            if export is None:
                                export = distill.snapshot(
                                    self.root.parent, c["learning"]
                                )
                            if not export.get("paused"):
                                hit = match(
                                    t["q"],
                                    [
                                        x
                                        for x in export["cards"]
                                        if distill.permitted_question(
                                            t["q"], x["title"]
                                        )
                                    ],
                                )
                        if hit or t["status"] == "waiting":
                            self.exchange(
                                "answer", id=t["id"], card=hit, automatic=True
                            )
                            break
            except Problem as e:
                self.error = str(e)
            except (OSError, ValueError, TypeError, KeyError, RecursionError):
                self.error = (
                    REMOTE_OFFLINE
                    if c.get("remote")
                    else OFFLINE
                    if not c["host"]
                    else "中继异常，检查本机网络地址与端口。"
                )

    def state(self):
        c = self.c
        if not c:
            return {"active": False, "ips": addresses()}
        if c["host"]:
            self.view = self.route({"action": "poll"}, True)
        data = {
            k: c[k]
            for k in ("host", "name", "peer", "project", "ip", "cards", "paused")
        }
        data.update(
            room=c["pin"][:16],
            active=True,
            cloud=bool(c.get("cloud")),
            remote=bool(c.get("remote")),
            error=self.error,
            online=False,
            approved=False,
            tasks=[],
            departed=c.get("departed", False),
        )
        data.update(
            {k: v for k, v in self.view.items() if k in ("approved", "online", "tasks")}
        )
        if c.get("learning"):
            data["learning"] = distill.snapshot(self.root.parent, c["learning"])
        if c.get("assist"):
            a = c["assist"]
            data["assist"] = {k: a[k] for k in ("ids", "tools", "status", "at")}
            data["assist"]["active"] = (
                not a.get("disabled")
                and bool(self.listener)
                and not c["paused"]
                and not c.get("departed")
                and assist.allowed(self.root.parent, a, a["ids"][0])
            )
        if c["peer"] and not data["approved"] and not data["departed"]:
            auth = c["auth"] if c["host"] else digest(c["token"].encode())
            data["verify"] = digest((auth + c["pin"]).encode())[:8].upper()
        if c.get("cloud"):
            data["relayReady"] = (
                bool(self.server and self.server.connected)
                if c["host"]
                else bool(self.guest and self.guest.link)
            )
            if c["host"] and self.server:
                data["error"] = self.server.error
            if not data["relayReady"]:
                data["online"] = False
        if data["error"]:
            data["online"] = False
            if not c["host"]:
                data["tasks"] = []
        if c["host"] and not c["peer"] and c["until"] > now() and self.server:
            if c.get("cloud"):
                if data["relayReady"]:
                    data.update(
                        code="PT3-"
                        + cloud_link.guest_key(c["link"])
                        + "-{pin}-{invite}".format(**c),
                        until=c["until"],
                    )
                return data
            prefix = "PT2" if c.get("remote") else "PT1"
            data.update(
                code=prefix + "-{ip}-{pin}-{invite}".format(**c), until=c["until"]
            )
        return data

    def handle(self, r):
        with self.lock:
            op = r.get("action")
            if op == "discovery":
                import discovery

                check(r.get("space") == self.epoch)
                return discovery.handle(self, r)
            c = self.c
            if op not in (
                "pairInfo",
                "chatAskOff",
                "chatAskState",
                "chatAskOn",
                "notice",
                "todos",
                "state",
                "end",
                "askOff",
                "learnOff",
                "pause",
                "remove",
            ):
                self.guard(op in ("approve", "askOn", "learnOn", "create", "join"))
            if self.directory and self.directory.current and op in ("create", "join"):
                r = dict(r, name=self.directory.current["name"])
            if op in ("notice", "todos"):
                if not c:
                    return {"count": 0}
                view = self.state()
                verify = bool(c["host"] and view.get("verify"))
                count = int(verify)
                pending = []
                for t in view["tasks"]:
                    if (t["mine"] and t["status"] == "returned") or (
                        not t["mine"] and t["status"] in ("waiting", "miss")
                    ):
                        count += 1
                        pending.append(t)
                if op == "todos":
                    return dict(
                        count=count,
                        verify=verify,
                        tasks=pending,
                        room=view["room"],
                        peer=view["peer"],
                        project=view["project"],
                    )
                return {"count": count}
            if op in ("chatAskOn", "chatAskOff", "chatAskState"):
                check(self.directory and self.directory.current, "请先登录。")
                try:
                    return assist.chat_settings(self, r)
                except (OSError, ValueError, TypeError, KeyError, sqlite3.Error):
                    raise Problem(
                        "请刷新会话，核对成员、分身、记忆来源和工具钩子配置。"
                    )
            if op == "checkTailnet":
                ip, peers = tailnet()
                return {"ip": ip, "hasPeers": bool(peers)}
            if op == "previewAsk":
                msg = assist.event(
                    {
                        "hook_event_name": "UserPromptSubmit",
                        "prompt": r.get("prompt"),
                        "cwd": "/sample",
                        "session_id": "preview",
                    },
                    "Codex",
                )
                return {
                    "question": assist.question(msg["topic"])
                    if msg and msg.get("topic")
                    else ""
                }
            if op == "pairInfo":
                return dict(
                    active=bool(c), project=c.get("project", ""), peer=c.get("peer", ""),
                    room=c.get("pin", "")[:16],
                )
            if op == "state":
                return self.state()
            if op == "create":
                remote = r.get("remote") is True
                cloud = r.get("cloud") is True
                if not remote and not cloud:
                    check(r.get("ip") in addresses(), "请先连接局域网，选择本机地址。")
                self.create(r.get("ip"), r["name"], r["project"], remote, cloud)
            elif op == "join":
                self.join(r["code"], r["name"])
            else:
                check(c and r.get("room") == c["pin"][:16], "项目已变化，请刷新。")
                if op == "end":
                    if not c["host"]:
                        try:
                            self.exchange("leave")
                        except (Problem, OSError, ValueError):
                            pass
                    self.reset()
                elif op == "invite":
                    check(c["host"] and not c["peer"])
                    self.invite()
                elif op == "approve":
                    check(
                        c["host"]
                        and c["peer"]
                        and not c.get("departed")
                        and r["peer"] == c["peer"]
                    )
                    c["approved"] = True
                    self.save()
                elif op == "pause":
                    c["paused"] = bool(r["paused"])
                    self.save()
                elif op == "askOn":
                    check(
                        self.listener
                        and not c.get("assist")
                        and (
                            c.get("approved")
                            if c["host"]
                            else self.view.get("approved")
                        )
                        and c["peer"] == r.get("peer")
                        and not c.get("departed")
                        and not c["paused"]
                        and not self.error,
                        "请确认两人已配对、通讯运行正常，并使用单个客户端。",
                    )
                    try:
                        assist.enable(self, r["ids"])
                    except (OSError, ValueError, TypeError, sqlite3.Error):
                        raise Problem(
                            "未能开启。请确认索引运行中、配置文件是有效的 JSON 且可写，工具允许启用钩子。"
                        )
                elif op == "askOff":
                    self.disconnect_hook()
                elif op == "learnOn":
                    check(
                        (c.get("approved") if c["host"] else self.view.get("approved"))
                        and c["peer"] == r.get("peer")
                        and not c.get("departed")
                        and not c["paused"]
                        and not self.error,
                        "请先确认同事身份并恢复通讯。",
                    )
                    token = secrets.token_hex(24)
                    try:
                        distill.enable(self.root.parent, token, r)
                    except (ValueError, TypeError, sqlite3.Error):
                        raise Problem("请确认记忆来源和模型仍有效，且索引未暂停。")
                    c["learning"] = token
                    c["connected"] = now()
                    self.save()
                elif op == "learnOff":
                    self.learn_off()
                elif op == "suppress":
                    distill.revoke(self.root.parent, c.get("learning"), r["id"])
                elif op == "add":
                    check(
                        c.get("approved") if c["host"] else self.view.get("approved"),
                        "请先完成成员确认。",
                    )
                    check(len(c["cards"]) < 30, "最多授权 30 张卡。")
                    c["cards"].insert(0, dict(card(r), id=secrets.token_hex(8)))
                    self.save()
                elif op == "remove":
                    c["cards"] = [x for x in c["cards"] if x["id"] != r["id"]]
                    self.save()
                elif op == "ask":
                    self.exchange("ask", q=field(r["q"], 360))
                elif op == "done":
                    self.exchange("done", id=r["id"])
                elif op == "answer":
                    self.exchange("answer", id=r["id"], card=card(r), automatic=False)
                elif op == "refresh":
                    self.pump()
                else:
                    raise Problem("未知操作。")
            return self.state()


class Desktop:
    def __init__(self, base, accounts_db=None):
        self.base = base
        self.registry = accounts_db or accounts.Accounts(base)
        self.lock = threading.RLock()
        self.room = None
        self.listener = None
        self.sync()

    def sync(self):
        a = self.registry
        if self.room and (self.room.epoch != a.epoch or not a.usable):
            old = self.room
            with old.lock:
                old.retired = True
                old.pending.clear()
                old.stop()
                self.room = None
        if a.usable and not self.room:
            room = Team(accounts.folder(self.base, a.uid) / "Relay", directory=a)
            room.epoch = a.epoch
            self.room = room
            if room.work and room.c.get("peer_uid"):
                a.refresh(room.c["peer_uid"], force=True)
            if self.listener:
                self.listener.room = room
            else:
                try:
                    self.listener = assist.listen(room, self.base / "Relay")
                except OSError:
                    pass
            room.listener = self.listener

    def handle(self, req):
        with self.lock:
            a = self.registry
            if req.get("action") == "accounts":
                if self.room:
                    with self.room.lock:
                        result = a.handle(req)
                        self.sync()
                else:
                    result = a.handle(req)
                    self.sync()
                if req.get("command") == "im_local" or "pendingChat" in (result.get("result") or {}):
                    return result
                chat_agent.schedule(self)
                extra = result.get("result") or {}
                offline_reply.start(self, req, extra)
                if req.get("command") == "im_sync":
                    state = getattr(self, "offline_status", {}).get((a.epoch, req.get("cid")))
                    if state:
                        extra["offlineStatus"] = state[1]
                # Restoring a saved pairing may have required another membership check.
                response = {**result, **a.snapshot()}
                if (req.get("restoreChats") is True and req.get("command") in ("status", "switch")
                        and self.room and a.usable and self.room.epoch == a.epoch):
                    with self.room.lock:
                        response["chatSeed"] = im_cache.restore(a, self.room.c)
                return response
            if req.get("action") in ("notice", "todos") and not self.room:
                return {"count": 0}
            check(self.room and a.usable, "当前空间已锁定，请重新登录或切换账号。")
            check(
                req.get("space") == a.epoch
                or not req.get("space")
                and req.get("action") == "notice",
                "空间已切换。",
            )
            if req.get("action") in ("chatAskOn", "chatAskOff", "chatAskState"):
                check(req.get("space") == a.epoch)
            data = self.room.handle(req)
            if req.get("action") in ("state", "ask", "answer", "done", "end"):
                im_cache.record_pair(a, data)
            if self.room.work and data.get("code"):
                data["code"] = "W-" + data["code"]
            return data

    def pump(self):
        # Snapshot the credentials and presence while locked. The HTTP round
        # trip must not stall clicks on the single desktop request channel.
        reply = None
        fields = None
        with self.lock:
            a = self.registry
            room = self.room
            peer = room.c.get("peer_uid") if room else None
            before = (a.epoch, a.next_check, a.until)
            if a.uid != accounts.SIGNED_OUT and a.next_check <= accounts.stamp():
                try:
                    fields = dict(token=a.session(a.uid), peer=peer, **offline_reply.presence(a))
                except accounts.AccountError as exc:
                    reply = exc
        if fields:
            try:
                reply = a.transport("check", **fields)
            except accounts.AccountError as exc:
                reply = exc
        with self.lock:
            if getattr(self, "closing", False):
                return
            if reply is not None and self.room is room:
                with (room.lock if room else self.lock):
                    if before == (a.epoch, a.next_check, a.until) and (
                        not room or peer == room.c.get("peer_uid")
                    ):
                        a.refresh(peer, reply=reply)
            self.sync()
            chat_agent.schedule(self)
            feed.schedule(self)
            room = self.room
        if room and not room.retired:
            room.pump()

    def close(self):
        with self.lock:
            self.closing = True
            if self.room:
                self.room.retired = True
                self.room.stop()
            if self.listener:
                self.listener.shutdown()
                self.listener.server_close()
                (
                    self.base / "Relay" / ("ask.json" if host.WINDOWS else "ask.sock")
                ).unlink(missing_ok=True)


def listen_chat(desk, done, signal):
    """Hold one outbound socket for the active login, outside the request lock."""
    delay = 1
    while not done.is_set():
        a = desk.registry
        epoch = a.epoch
        connected = False
        try:
            with desk.lock:
                epoch = a.epoch
                token = a.session(a.uid) if a.usable else None
            if not token:
                done.wait(1)
                continue
            with cloud_link.chat_events(token) as ws:
                if ws.recv(timeout=8) != "ready":
                    raise ValueError("unexpected chat handshake")
                while not done.is_set() and epoch == a.epoch and a.usable:
                    if not connected:
                        connected = True
                        a.chat_push_epoch = epoch
                        signal()  # catch up from the last trusted cursor on reconnect
                    try:
                        event = ws.recv(timeout=1)
                    except TimeoutError:
                        continue
                    if event != "changed":
                        break
                    if epoch == a.epoch and a.usable:
                        signal()
        except Exception:
            # Older endpoints and unavailable networks use the existing sync path.
            pass
        finally:
            if connected:
                a.chat_push_epoch = None
                signal()
        if epoch != a.epoch:
            delay = 1
            continue
        if connected:
            delay = 1
        for _ in range(delay):
            if done.wait(1) or epoch != a.epoch:
                break
        delay = min(30, delay * 2)


def main():
    os.umask(0o077)
    desk = Desktop(host.storage(Path.home()))
    done = threading.Event()

    def run():
        while not done.is_set():
            try:
                desk.pump()
            except (
                OSError,
                Problem,
                accounts.AccountError,
                sqlite3.Error,
                ValueError,
                KeyError,
            ):
                pass
            room = desk.room
            done.wait(
                1
                if room
                and room.c.get("peer")
                and not room.c.get("departed")
                and not room.error
                else 3
            )

    threading.Thread(target=run, daemon=True).start()
    if os.environ.get("PT_CHAT_EVENTS") == "1":
        # Keep unsolicited notifications off the serialized JSON response stream.
        threading.Thread(target=listen_chat, args=(desk, done, lambda: os.write(2, b"\x1e")),
                         daemon=True).start()
    threading.Thread(target=im_cache.backfill, args=(desk, done), daemon=True).start()
    if sys.platform == "darwin":
        import codex_live

        threading.Thread(target=codex_live.run, args=(desk, done), daemon=True).start()
    try:
        for line in sys.stdin:
            try:
                request = json.loads(line)
                if request.get("action") == "liveNotice" and sys.platform == "darwin":
                    with desk.lock:
                        data = codex_live.take(desk.room)
                else:
                    data = desk.handle(request)
            except (Problem, accounts.AccountError, engine.DriverError) as e:
                data = {"driverError": str(e)}
            except (
                sqlite3.Error,
                OSError,
                ValueError,
                KeyError,
                TypeError,
                AttributeError,
                RecursionError,
            ):
                room = desk.room
                data = {
                    "driverError": cloud_link.OFFLINE
                    if room and room.c.get("cloud")
                    else REMOTE_OFFLINE
                    if room and room.c.get("remote")
                    else OFFLINE
                }
            print(
                json.dumps(data, ensure_ascii=False, separators=(",", ":")), flush=True
            )
    finally:
        done.set()
        desk.close()


if __name__ == "__main__":
    main()
