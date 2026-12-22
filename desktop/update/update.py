"""Only signed, newer pilot releases from the fixed channel are eligible."""

import base64
import hashlib
import http.client
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parent
WIN = os.name == "nt"
PLATFORM = "win-x64" if WIN else "mac-arm64"
APP = ROOT.parents[1]
REGION = json.loads((ROOT / "region.json").read_bytes())
APP_ID = REGION["appId"]
WORK_PREFIX = ".pt-" + REGION["region"] + "-upgrade-"
BLOCK = 16 * 1024 * 1024
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))


def check(value):
    if not value:
        raise ValueError("invalid update")


def version(v):
    check(
        isinstance(v, str)
        and re.fullmatch(r"(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}", v, re.ASCII)
    )
    return tuple(map(int, v.split(".")))


def installed(app):
    if WIN:
        pkg = json.loads((app / "resources/app/package.json").read_bytes())
        check(pkg["name"] == REGION["package"] and (app / "碰头 AI.exe").is_file())
        return pkg["version"]
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    check(
        info["CFBundleIdentifier"] == APP_ID and info["CFBundleExecutable"] == "Pengtou"
    )
    return info["CFBundleShortVersionString"]


def channel():
    cfg = json.loads((ROOT / "channel.json").read_bytes())
    check(cfg == REGION["channel"])
    return cfg


def get(name, limit):
    import certifi

    from device import ticket
    import pt_gateway

    token = ticket()
    auth = hashlib.sha256(("pengtou-updates-v1:" + token).encode()).hexdigest()
    ctx = ssl.create_default_context(cafile=certifi.where())
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    conn = http.client.HTTPSConnection(
        channel()["host"], context=ctx, timeout=12 if limit < 65536 else 75
    )
    try:
        conn.request(
            "GET",
            "/" + name,
            headers={
                **pt_gateway.headers(ctx, auth),
                "Accept-Encoding": "identity",
                "User-Agent": "Pengtou-Updater/1",
            },
        )
        r = conn.getresponse()
        if r.status != 200:
            raise OSError("update service unavailable")
        data = r.read(limit + 1)
        check(0 < len(data) <= limit)
        return data
    finally:
        conn.close()


def verify(raw, sig):
    key = base64.urlsafe_b64decode(channel()["pub"] + "=")
    check(len(key) == 32 and len(sig) == 64 and len(raw) < 10000)
    if WIN:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

        Ed25519PublicKey.from_public_bytes(key).verify(sig, raw)
    else:
        check(
            subprocess.run(
                [str(ROOT / "pt-verify")], input=key + sig + raw, timeout=8
            ).returncode
            == 0
        )


def manifest():
    env = json.loads(get(PLATFORM + ".json", 16384))
    raw, sig = (
        base64.b64decode(env[k], validate=True) for k in ("payload", "signature")
    )
    verify(raw, sig)
    doc = json.loads(raw)
    check(doc["format"] == 1 and doc["app"] == APP_ID and doc["platform"] == PLATFORM)
    check(type(doc["size"]) is int and 0 < doc["size"] <= 512 * 1024 * 1024)
    check(re.fullmatch("[0-9a-f]{64}", doc["sha256"]))
    check(type(doc["notes"]) is str and 1 <= len(doc["notes"]) <= 400)
    check(time.time() - 365 * 86400 < doc["created"] < time.time() + 86400)
    version(doc["version"])
    return doc


def download(doc, file):
    h = hashlib.sha256()
    with file.open("xb") as out:
        for offset in range(0, doc["size"], BLOCK):
            length = min(doc["size"] - offset, BLOCK)
            name = doc["sha256"] + "-" + str(offset // BLOCK) + ".bin"
            data = get(name, length)
            check(len(data) == length)
            h.update(data)
            out.write(data)
    check(h.hexdigest() == doc["sha256"] and file.stat().st_size == doc["size"])


def stage(doc, work):
    pkg = work / ("PengtouUpdateStage.exe" if WIN else "update.zip")
    download(doc, pkg)
    if WIN:
        subprocess.run([str(pkg), "/S"], timeout=240, check=True, cwd=work)
        new = work / "next"
        check((new / "Uninstall.exe").is_file())
    else:
        subprocess.run(
            ["/usr/bin/ditto", "-x", "-k", str(pkg), str(work)], timeout=120, check=True
        )
        new = work / (REGION["name"] + ".app")
        subprocess.run(
            ["/usr/bin/codesign", "--verify", "--deep", "--strict", str(new)],
            check=True,
            timeout=60,
        )
    check(not new.is_symlink() and installed(new) == doc["version"])
    pkg.unlink()
    if not WIN:
        new.rename(work / "next")


def default_app():
    if WIN:
        return Path(os.environ["LOCALAPPDATA"]) / "Programs" / REGION["winDir"]
    return Path.home() / "Applications" / (REGION["name"] + ".app")


def handoff(work, parent, target):
    # The helper runs outside the installation, so Windows can rename the current folder.
    runtime = "python" if WIN else "runtime"
    shutil.copytree(ROOT / runtime, work / runtime)
    shutil.copyfile(ROOT / "region.json", work / "region.json")
    shutil.copyfile(ROOT / "apply_update.py", work / "apply_update.py")
    exe = work / runtime / ("python.exe" if WIN else "bin/python3.12")
    kwargs = (
        {
            "creationflags": subprocess.DETACHED_PROCESS
            | subprocess.CREATE_NEW_PROCESS_GROUP
        }
        if WIN
        else {"start_new_session": True}
    )
    proc = subprocess.Popen(
        [
            str(exe),
            "-I",
            "-S",
            "-B",
            "-X",
            "utf8",
            str(work / "apply_update.py"),
            str(parent),
            target,
        ],
        cwd=work.parent,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        **kwargs,
    )
    for _ in range(120):
        if (work / "ready").is_file():
            return
        if proc.poll() is not None:
            raise RuntimeError()
        time.sleep(0.05)
    proc.terminate()
    raise RuntimeError()


def perform(req):
    current = installed(APP)
    op = req["op"]
    if op == "updateInfo":
        # Clean only completed updater workspaces. A failed rollback is retained.
        failed = False
        if APP == default_app():
            for work in APP.parent.glob(WORK_PREFIX + "*"):
                if (
                    work.is_symlink()
                    or (work / "previous").exists()
                    or not (work / "ready").is_file()
                    or not (work / "complete").is_file()
                ):
                    continue
                if (work / "complete").read_text() == "failed":
                    failed = True
                shutil.rmtree(work, ignore_errors=True)
        return dict(current=current, failed=failed)
    check(op in ("updateCheck", "updateInstall"))
    doc = manifest()
    newer = version(doc["version"]) > version(current)
    if op == "updateCheck":
        return dict(
            current=current,
            available=newer,
            latest=doc["version"],
            notes=doc["notes"],
            notesEn=doc.get("notesEn", ""),
            size=doc["size"],
            digest=doc["sha256"],
        )
    check(
        newer
        and req.get("version") == doc["version"]
        and req.get("digest") == doc["sha256"]
        and req.get("confirmed") is True
    )
    if APP != default_app() or APP.is_symlink():
        return {
            "driverError": "请先用正式安装包安装到当前用户的应用目录，再使用一键更新。"
        }
    if shutil.disk_usage(APP.parent).free < doc["size"] * 4 + 256 * 1024 * 1024:
        return {"driverError": "可用磁盘空间不足，请先释放空间再更新。"}
    work = Path(tempfile.mkdtemp(dir=APP.parent, prefix=WORK_PREFIX))
    try:
        stage(doc, work)
        handoff(work, os.getppid(), doc["version"])
    except Exception:
        shutil.rmtree(work, ignore_errors=True)
        raise
    return {"restart": True}


if __name__ == "__main__":
    try:
        result = perform(json.load(sys.stdin))
    except (OSError, http.client.HTTPException):
        result = {
            "driverError": "暂时无法下载更新。请检查网络、磁盘空间和目录权限后重试。"
        }
    except Exception:
        result = {
            "driverError": "版本或安装包校验未通过，未替换当前应用。请重新检查更新。"
        }
    print(json.dumps(result))
