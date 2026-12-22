"""Interactive installer only. Never run this from app startup or the updater."""

import ctypes
import hashlib
import http.client
import json
import os
from pathlib import Path
import platform
import shutil
import signal
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request

MODEL = "qwen3.5:9b"
GIB = 1 << 30
WINDOWS = sys.platform == "win32"
HOME = Path.home()
RELEASE = "https://github.com/ollama/ollama/releases/download/v0.40.25/"
# Official release asset sizes and SHA-256 digests. Review together when updating.
MAC = ("Ollama-darwin.zip", 238525777, "f5aef5fd69ab8da5d075bff558caaae58f663cc10894e7ca1f5ce854aa765c2d")
WIN = ("OllamaSetup.exe", 2108669680, "60604424688d1f4faf091db6fc83b7c995124f2f5880ef49385108cd8fad2489")


class Skip(Exception):
    """A short, user-visible explanation. Never include arbitrary server output."""


def check_system():
    if WINDOWS:
        if sys.getwindowsversion().build < 19045 or platform.machine().lower() not in ("amd64", "x86_64"):
            raise Skip("需要 Windows 10 22H2 或更新版本的 x64 系统")
        kb = ctypes.c_ulonglong()
        if not ctypes.windll.kernel32.GetPhysicallyInstalledSystemMemory(ctypes.byref(kb)):
            raise Skip("无法确认物理内存")
        memory = kb.value * 1024
    elif sys.platform == "darwin" and platform.machine() == "arm64" and int(platform.mac_ver()[0].split(".")[0]) >= 14:
        memory = int(subprocess.check_output(["/usr/sbin/sysctl", "-n", "hw.memsize"], timeout=5))
    else:
        raise Skip("系统或处理器不受支持")
    if memory < 16 * GIB:
        raise Skip("物理内存不足 16 GB")


def check_space(models, runtime=None):
    # Budget for the download, extraction and installed runtime on its actual volume.
    volumes = {}
    for path, needed in [(models, 12), (runtime, 8 if WINDOWS else 2)]:
        if path is None:
            continue
        if not path.is_absolute():
            raise Skip("无法确认模型存储位置")
        path = path.resolve()
        while not path.exists() and path != path.parent:
            path = path.parent
        if not path.is_dir() or not os.access(path, os.W_OK):
            raise Skip("存储位置不可写")
        device = path.stat().st_dev
        volumes[device] = volumes.get(device, 0) + needed
        if shutil.disk_usage(path).free < volumes[device] * GIB:
            raise Skip(f"磁盘空间不足，需要至少 {volumes[device]} GiB 可用空间")


def installed():
    # Match the desktop driver's loopback address, ignoring proxies and OLLAMA_HOST.
    conn = http.client.HTTPConnection("127.0.0.1", 11434, timeout=3)
    try:
        try:
            conn.connect()
        except ConnectionRefusedError:
            return None  # Service absent, distinct from a healthy empty catalog.
        conn.request("GET", "/api/tags")
        res = conn.getresponse()
        if res.status != 200:
            raise Skip("本机 Ollama 服务异常")
        rows = json.loads(res.read(4 << 20))["models"]
        for row in rows:
            if MODEL in (row.get("name"), row.get("model")):
                if row.get("remote_host") or row.get("remote_model"):
                    raise Skip("已有同名的远程模型，已保留原配置")
                return True
        return False
    finally:
        conn.close()


class HTTPSOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urllib.parse.urlsplit(newurl).scheme.lower() != "https":
            raise Skip("Ollama 下载地址校验失败")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(folder, asset, report):
    name, size, expected = asset
    target = folder / name
    ctx = ssl.create_default_context()
    if WINDOWS:
        ctx.load_verify_locations(str(Path(sys.executable).resolve().parents[1] / "certifi/cacert.pem"))
    opener = urllib.request.build_opener(HTTPSOnly, urllib.request.HTTPSHandler(context=ctx))
    digest = hashlib.sha256()
    count = 0
    report("正在下载 Ollama…", 0)
    deadline = time.monotonic() + 3600
    with opener.open(RELEASE + name, timeout=30) as response, target.open("xb") as dest:
        while block := response.read(512 * 1024):
            count += len(block)
            if count > size or time.monotonic() > deadline:
                raise Skip("Ollama 下载异常或超时")
            digest.update(block)
            dest.write(block)
            report("正在下载 Ollama", count * 100 // size)
    if count != size or digest.hexdigest() != expected:
        raise Skip("Ollama 安装文件校验失败")
    return target


def runtime_path():
    if WINDOWS:
        return Path(os.environ["LOCALAPPDATA"]) / "Programs/Ollama/ollama app.exe"
    system = Path("/Applications/Ollama.app")
    return system if system.exists() else HOME / "Applications/Ollama.app"


def install_runtime(app, report):
    base = app.parent.parent if WINDOWS else app.parent
    base.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=base, prefix=".pt-ollama-", ignore_cleanup_errors=True) as tmp:
        folder = Path(tmp)
        pkg = download(folder, WIN if WINDOWS else MAC, report)
        report("正在安装已校验的 Ollama…")
        if app.exists() or installed() is not None:
            return
        if WINDOWS:
            subprocess.run([str(pkg), "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART",
                            "/SP-", "/DIR=" + str(app.parent)], check=True, timeout=900, cwd=folder)
        else:
            subprocess.run(["/usr/bin/ditto", "-x", "-k", pkg, folder], check=True, timeout=180)
            staged = folder / "Ollama.app"
            subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", staged],
                           check=True, timeout=90)
            if not app.exists():
                staged.rename(app)


def start_runtime(app, report):
    report("正在启动 Ollama…")
    if WINDOWS:
        subprocess.Popen([str(app)], cwd=app.parent, stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        subprocess.run(["/usr/bin/open", "-g", "-j", str(app)], check=True, timeout=20)
    for _ in range(60):
        report("正在等待本机 Ollama 服务…")
        ready = installed()
        if ready is not None:
            return ready
        time.sleep(1)
    raise Skip("Ollama 未启动，请打开后重试")


def pull(report):
    report("正在获取千问模型清单…")
    conn = http.client.HTTPConnection("127.0.0.1", 11434, timeout=90)
    try:
        conn.request("POST", "/api/pull", json.dumps({"model": MODEL, "stream": True}),
                     {"Content-Type": "application/json"})
        res = conn.getresponse()
        if res.status != 200:
            raise Skip("Ollama 未能下载千问，请检查网络和版本")
        deadline = time.monotonic() + 3 * 3600
        while raw := res.readline(65536):
            row = json.loads(raw)
            if row.get("error") or time.monotonic() > deadline:
                raise Skip("千问下载失败或超时，请检查网络和磁盘空间")
            if row.get("status") == "success":
                if installed():
                    return
                break
            total = row.get("total", 0)
            if total:
                report("正在下载千问模型文件", min(100, row.get("completed", 0) * 100 // total))
            else:
                report("正在准备并校验千问模型…")
        raise Skip("未确认千问模型安装成功")
    finally:
        conn.close()


def setup(report):
    report("正在检查千问安装条件…")
    check_system()
    ready = installed()
    if ready:
        return "本机已有千问 qwen3.5:9b，已复用。"
    models = Path(os.getenv("OLLAMA_MODELS") or HOME / ".ollama/models").expanduser()
    if ready is None:
        app = runtime_path()
        if not app.exists():
            # Never replace a CLI-only installation with a second distribution.
            if shutil.which("ollama") or (WINDOWS and (app.parent / "ollama.exe").exists()):
                raise Skip("已检测到 Ollama 命令行，请启动服务后重试")
            check_space(models, app.parent)
            install_runtime(app, report)
        else:
            check_space(models)
        ready = installed()
        if ready is None:
            ready = start_runtime(app, report)
    if not ready:
        check_space(models)
        pull(report)
    return "千问 qwen3.5:9b 已就绪，可在「我的分身」中选择本机模型。"


class WindowsProgress:
    """Windows Shell IProgressDialog, independent of the main NSIS wizard."""

    def __init__(self):
        from uuid import UUID

        ole = ctypes.OleDLL("ole32")
        ole.CoInitialize(None)
        clsid = UUID("f8383852-fcd3-11d1-a6b9-006097df5bd4").bytes_le
        iid = UUID("ebbc7c04-315e-11d2-b62f-006097df5bd4").bytes_le
        self.obj = ctypes.c_void_p()
        ole.CoCreateInstance(clsid, None, 1, iid, ctypes.byref(self.obj))
        self.table = ctypes.cast(self.obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        self.call(5, ctypes.c_wchar_p("碰头 AI · 安装本机千问"))
        self.call(3, ctypes.c_void_p(), ctypes.c_void_p(), ctypes.c_uint(0), ctypes.c_void_p())
        self.line(2, "可先使用碰头 AI，取消只会停止模型安装。")

    def call(self, slot, *args):
        prototype = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *map(type, args))
        return prototype(self.table[slot])(self.obj, *args)

    def line(self, index, message):
        self.call(10, ctypes.c_uint(index), ctypes.c_wchar_p(message), ctypes.c_int(0), ctypes.c_void_p())

    def update(self, text, percent):
        if self.call(7):
            raise Skip("已取消下载")
        self.line(1, text)
        self.call(8, ctypes.c_uint(percent), ctypes.c_uint(100))

    def close(self):
        self.call(4)
        self.call(2)
        ctypes.windll.ole32.CoUninitialize()


def main():
    cancelled = False
    previous = None
    dialog = WindowsProgress() if WINDOWS else None

    def cancel(*_):
        nonlocal cancelled
        cancelled = True

    def report(text, percent=None):
        nonlocal previous
        if cancelled:
            raise Skip("已取消下载")
        line = text if percent is None else f"{text} · {percent}%"
        if dialog:
            dialog.update(line, percent or 0)
        elif previous != line:
            print(line, flush=True)
        previous = line

    if not WINDOWS:
        signal.signal(signal.SIGTERM, cancel)
    try:
        result = setup(report)
    except Skip as exc:
        result = f"已跳过千问安装。{exc}。"
    except Exception:
        result = "千问安装未完成。请检查网络、存储空间和 Ollama 服务后重试。"
    finally:
        if dialog:
            dialog.close()
    if WINDOWS:
        ctypes.windll.user32.MessageBoxW(None, result, "碰头 AI · 本机千问", 0x40)
    else:
        print(result, flush=True)


if __name__ == "__main__":
    main()
