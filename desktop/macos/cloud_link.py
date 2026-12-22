"""One persistent inner TLS connection over a two-member WebSocket relay."""

import hashlib
import hmac
import json
from pathlib import Path
import re
import ssl
import threading
import time

OFFLINE = "云端中继暂未连通。请检查双方网络及客户端是否运行，连接恢复后会自动重试。"
LIMIT = 512 * 1024


def guest_key(host_key):
    return hashlib.sha256(host_key.encode()).hexdigest()


def settings():
    file = Path(__file__).with_name("relay.json")
    config = json.loads(file.read_bytes())
    if config.get("admission") == "device-v1":
        from device import ticket

        config["ticket"] = ticket()
    from host_platform import REGION
    if config["url"] != "wss://" + REGION["relay"] + "/v1/link" or not re.fullmatch("[0-9a-f]{64}", config["ticket"]):
        raise ValueError()
    return config


def chat_events(token):
    import certifi
    import pt_gateway
    from host_platform import REGION
    from websockets.sync.client import connect

    ctx = ssl.create_default_context(cafile=certifi.where())
    ctx.load_default_certs()
    return connect(
        "wss://" + REGION["account"] + "/v1/chat-events",
        ssl=ctx, additional_headers={
            **pt_gateway.headers(ctx, settings()["ticket"]), "X-PT-Session": token,
        },
        open_timeout=8, close_timeout=1, ping_interval=15, ping_timeout=10,
        compression=None, max_size=64, max_queue=16,
    )


def dial(role, key):
    import certifi
    from websockets.sync.client import connect

    import pt_gateway
    config = settings()
    ctx = ssl.create_default_context(cafile=certifi.where())
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_default_certs()
    return connect(
        config["url"],
        ssl=ctx,
        additional_headers={
            **pt_gateway.headers(ctx, config["ticket"]),
            "X-Pt-Role": role,
            "X-Pt-Key": key,
        },
        open_timeout=8,
        close_timeout=1,
        ping_interval=22,
        ping_timeout=25,
        compression=None,
        max_size=65536,
        max_queue=16,
        user_agent_header="Pengtou/0.10",
    )


class Stream:
    """TLS MemoryBIO keeps inner data encrypted across the public relay."""

    def __init__(self, ws, ctx, server):
        self.ws = ws
        self.src = ssl.MemoryBIO()
        self.dest = ssl.MemoryBIO()
        self.tls = ctx.wrap_bio(self.src, self.dest, server_side=server)
        self.perform(self.tls.do_handshake, time.monotonic() + 10)

    def flush(self):
        while self.dest.pending:
            self.ws.send(self.dest.read(32768))

    def perform(self, fn, deadline):
        while True:
            try:
                result = fn()
                self.flush()
                return result
            except ssl.SSLWantReadError:
                self.flush()
                chunk = self.ws.recv(timeout=max(0, deadline - time.monotonic()))
                if not isinstance(chunk, bytes) or not chunk or len(chunk) > 65536:
                    raise OSError()
                self.src.write(chunk)

    def send(self, value):
        buf = (
            json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()
            + b"\n"
        )
        if len(buf) > LIMIT:
            raise ValueError()
        self.perform(lambda: self.tls.write(buf), time.monotonic() + 6)

    def receive(self, timeout=8):
        deadline = time.monotonic() + timeout
        buf = bytearray()
        while len(buf) < LIMIT:
            piece = self.perform(lambda: self.tls.read(32768), deadline)
            if not piece:
                raise OSError()
            buf.extend(piece)
            if buf.endswith(b"\n"):
                break
        if len(buf) > LIMIT or not buf.endswith(b"\n"):
            raise ValueError()
        data = json.loads(buf)
        if not isinstance(data, dict):
            raise ValueError()
        return data


class Host:
    def __init__(self, ctx, key, respond):
        self.ctx = ctx
        self.key = key
        self.respond = respond
        self.stop = threading.Event()
        self.connected = False
        self.ws = None
        self.error = ""
        threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        delay = 1
        while not self.stop.is_set():
            try:
                with dial("host", self.key) as ws:
                    self.ws = ws
                    if self.stop.is_set():
                        return
                    if ws.recv(timeout=8) != "waiting":
                        raise OSError()
                    self.error = ""
                    self.connected = True
                    delay = 1
                    if ws.recv() != "paired":
                        raise OSError()
                    stream = Stream(ws, self.ctx, True)
                    while not self.stop.is_set():
                        req = stream.receive(45)
                        stream.send(self.respond(req, self))
            except Exception:
                self.error = OFFLINE
            finally:
                self.connected = False
                self.ws = None
            self.stop.wait(delay)
            delay = min(20, delay * 2)

    def shutdown(self):
        self.stop.set()
        self.connected = False
        ws = self.ws
        if ws:
            ws.close()

    def server_close(self):
        pass


class Guest:
    def __init__(self, key, pin):
        self.key = key
        self.pin = pin
        self.ws = None
        self.link = None
        self.retry = 0
        self.delay = 2

    def close(self):
        self.link = None
        if self.ws is not None:
            ws, self.ws = self.ws, None
            try:
                ws.close()
            except Exception:
                pass

    def call(self, payload):
        if time.monotonic() < self.retry:
            raise OSError(OFFLINE)
        try:
            if not self.link:
                # Only retry the outbound connection before sending any join or business request.
                try:
                    self.ws = dial("guest", self.key)
                except ssl.SSLCertVerificationError:
                    raise
                except OSError:
                    if payload.get("action") != "join":
                        raise
                    time.sleep(0.6)
                    self.ws = dial("guest", self.key)
                if self.ws.recv(timeout=8) != "paired":
                    raise OSError()
                ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
                ctx.minimum_version = ssl.TLSVersion.TLSv1_2
                # The host's self-signed certificate is pinned by the out-of-band invitation.
                ctx.check_hostname = False
                ctx.verify_mode = ssl.CERT_NONE
                stream = Stream(self.ws, ctx, False)
                actual = hashlib.sha256(
                    stream.tls.getpeercert(binary_form=True)
                ).hexdigest()
                if not hmac.compare_digest(actual, self.pin):
                    raise ValueError("certificate mismatch")
                self.link = stream
            self.link.send(payload)
            data = self.link.receive(22 if payload.get("proof") else 10)
            self.delay = 2
            return data
        except Exception as e:
            self.close()
            self.retry = time.monotonic() + self.delay
            self.delay = min(self.delay * 2, 30)
            raise OSError(OFFLINE) from e
