"""Anonymous per-installation admission. Never upload local account or machine identifiers."""

import http.client
import json
import os
from pathlib import Path
import re
import ssl
import tempfile


def ticket():
    from host_platform import REGION, storage
    import pt_gateway
    import certifi

    root = Path(__file__).resolve().parent
    folder = storage(Path.home())
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = folder / "device-v1"

    def existing():
        if path.is_symlink():
            raise OSError("invalid credential path")
        value = path.read_text("ascii").strip()
        if not re.fullmatch("[0-9a-f]{64}", value):
            raise ValueError("device admission")
        return value

    if path.exists():
        return existing()
    endpoint = json.loads((root / "endpoint.json").read_bytes())["url"]
    m = re.fullmatch(
        r"https://(" + re.escape(REGION["account"]) + ")/v1/account", endpoint
    )
    if not m:
        raise ValueError("device endpoint")
    ctx = ssl.create_default_context(cafile=certifi.where())
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_default_certs()
    conn = http.client.HTTPSConnection(m[1], timeout=12, context=ctx)
    try:
        conn.request(
            "POST",
            "/v1/device",
            body=b"",
            headers={**pt_gateway.headers(ctx), "X-PT-Device": "1", "User-Agent": "Pengtou-Device/1"},
        )
        res = conn.getresponse()
        if res.status != 200:
            raise OSError("device enrollment unavailable")
        token = json.loads(res.read(1024))["ticket"]
        if not re.fullmatch("[0-9a-f]{64}", token):
            raise ValueError("device admission")
    finally:
        conn.close()
    # Publish only complete credentials, including if two client processes start together.
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as f:
        f.write(token.encode("ascii"))
    try:
        try:
            os.link(f.name, path)
        except FileExistsError:
            pass
    finally:
        os.unlink(f.name)
    return existing()
