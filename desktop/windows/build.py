"""Build portable x64 ZIP on macOS or Windows. Requires Node, uv and Python 3.9+."""

import base64
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CACHE = ROOT / "runtime/win"
VER = json.loads((HERE / "package.json").read_text(encoding="utf-8"))["version"]
DIST = (ROOT / "runtime/editions/base/win" if "--edition-base" in sys.argv else CACHE) / "Pengtou"
APP = DIST / "resources/app"
FILES = {
    "electron.zip": (
        "https://github.com/electron/electron/releases/download/v45.8.2/electron-v45.8.2-win32-x64.zip",
        "995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3",
    ),
    "py314.zip": (
        "https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip",
        "52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964",
    ),
}


def run(*args):
    subprocess.run([shutil.which(args[0]) or args[0], *args[1:]], cwd=ROOT, check=True)


def stage():
    CACHE.mkdir(parents=True, exist_ok=True)
    run("npm", "--prefix", "prototype", "run", "build")
    for filename, (link, sha) in FILES.items():
        target = CACHE / filename
        if not target.exists():
            run(
                "curl",
                "-fLSs",
                "--retry",
                "2",
                "--max-time",
                "600",
                link,
                "-o",
                str(target) + ".download",
            )
            Path(str(target) + ".download").replace(target)
        if hashlib.sha256(target.read_bytes()).hexdigest() != sha:
            raise ValueError(filename + " checksum mismatch")
    if DIST.exists():
        shutil.rmtree(DIST)
    with zipfile.ZipFile(CACHE / "electron.zip") as z:
        for name in z.namelist():
            if name == "resources/default_app.asar":
                continue
            if name.startswith("locales/") and name not in {
                "locales/zh-CN.pak",
                "locales/zh-TW.pak",
                "locales/en-US.pak",
            }:
                continue
            z.extract(name, DIST)
    (DIST / "electron.exe").rename(DIST / "碰头 AI.exe")
    run("node", "desktop/windows/brand.mjs", str(DIST / "碰头 AI.exe"))
    APP.mkdir(parents=True)
    shutil.copyfile(ROOT / "desktop/installer/qwen_setup.py", APP / "qwen_setup.py")
    py = APP / "python"
    with zipfile.ZipFile(CACHE / "py314.zip") as z:
        z.extractall(py)
    deps = CACHE / "deps314"
    if not all(
        (deps / name).exists()
        for name in [
            "cryptography-48.0.1.dist-info",
            "cffi-2.1.1.dist-info",
            "pycparser-3.12.dist-info",
        ]
    ):
        run(
            "uv",
            "pip",
            "install",
            "--target",
            str(deps),
            "--python-version",
            "3.14",
            "--python-platform",
            "x86_64-pc-windows-msvc",
            "--only-binary",
            ":all:",
            "cryptography==48.0.1",
            "cffi==2.1.1",
            "pycparser==3.12",
        )
    for name in [
        "cryptography",
        "cffi",
        "pycparser",
        "cryptography-48.0.1.dist-info",
        "cffi-2.1.1.dist-info",
        "pycparser-3.12.dist-info",
    ]:
        shutil.copytree(
            deps / name,
            py / name,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
    shutil.copyfile(
        deps / "_cffi_backend.cp314-win_amd64.pyd",
        py / "_cffi_backend.cp314-win_amd64.pyd",
    )
    for name in ("chrome_extensions.py", "browser_host.cmd", "bridge.cjs", "preload.cjs", "main.cjs", "package.json", "icon.png"):
        shutil.copyfile(HERE / name, APP / name)
    for name in ("local", "team", "engine", "assist", "distill", "host_platform"):
        shutil.copyfile(ROOT / "desktop/macos" / (name + ".py"), APP / (name + ".py"))
    run(sys.executable, "-B", "cloud/bundle.py", str(APP))
    html = (ROOT / "prototype/index.html").read_text(encoding="utf-8")
    scripts = re.findall("<script>(.*?)</script>", html, re.S)
    if len(scripts) != 1:
        raise ValueError("Unexpected inline script count")
    integrity = base64.b64encode(hashlib.sha256(scripts[0].encode()).digest()).decode()
    policy = f"default-src 'none'; script-src 'sha256-{integrity}'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"
    html = html.replace(
        '<meta charset="utf-8">',
        f'<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="{policy}">',
    )
    (APP / "index.html").write_bytes(html.encode())
    shutil.copyfile(ROOT / "README.md", DIST / "README.md")


def archive():
    tmp = CACHE / "bundle.tmp"
    with zipfile.ZipFile(
        tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6
    ) as z:
        for f in sorted(DIST.rglob("*")):
            if f.is_file() and "__pycache__" not in f.parts and f.name != ".DS_Store":
                z.write(f, f.relative_to(CACHE).as_posix())
    with zipfile.ZipFile(tmp) as z:
        if z.testzip():
            raise ValueError("ZIP integrity check failed")
    run(sys.executable, "-B", "desktop/installer/store_package.py", "portable-win", VER, tmp)


if __name__ == "__main__":
    if "--archive-only" not in sys.argv:
        stage()
    if "--stage-only" not in sys.argv:
        archive()
