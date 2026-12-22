"""Detached, single-use swap helper. No network access or user-data directory writes."""

import os
import json
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import time

WIN = os.name == "nt"
REGION = json.loads(Path(__file__).with_name("region.json").read_bytes())


def wait_for_exit(pid, work):
    if pid <= 1:
        raise ValueError()
    if WIN:
        import ctypes

        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.restype = ctypes.c_void_p
        handle = kernel.OpenProcess(0x100000, False, pid)
        if not handle:
            raise OSError()
        try:
            (work / "ready").touch()
            return kernel.WaitForSingleObject(ctypes.c_void_p(handle), 60000) == 0
        finally:
            kernel.CloseHandle(ctypes.c_void_p(handle))
    (work / "ready").touch()
    for _ in range(600):
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        time.sleep(0.1)
    return False


def move(src, dst):
    for attempt in range(60):
        try:
            src.rename(dst)
            return
        except PermissionError:
            if attempt == 59:
                raise
            time.sleep(0.2)


def launch(app):
    binary = app / ("碰头 AI.exe" if WIN else "Contents/MacOS/Pengtou")
    proc = subprocess.Popen(
        [str(binary)],
        cwd=app.parent,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        code = proc.wait(timeout=8)
    except subprocess.TimeoutExpired:
        return
    if code != 0:
        raise RuntimeError("startup failed")


def set_version(v):
    if WIN:
        import winreg

        path = r"Software\Microsoft\Windows\CurrentVersion\Uninstall" + "\\" + REGION["winDir"]
        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            path,
            0,
            winreg.KEY_SET_VALUE | winreg.KEY_WOW64_64KEY,
        ) as key:
            winreg.SetValueEx(key, "DisplayVersion", 0, winreg.REG_SZ, v)


def app_version(app):
    if WIN:
        return json.loads((app / "resources/app/package.json").read_bytes())["version"]
    return plistlib.loads((app / "Contents/Info.plist").read_bytes())[
        "CFBundleShortVersionString"
    ]


def swap(app, work, expected):
    old = work / "previous"
    new = work / "next"
    before = app_version(app)
    if (
        app.is_symlink()
        or new.is_symlink()
        or old.exists()
        or app_version(new) != expected
    ):
        raise ValueError("installation changed")
    moved = False
    try:
        move(app, old)
        move(new, app)
        moved = True
        set_version(expected)
        launch(app)
    except Exception:
        if moved:
            move(app, new)
        if old.exists():
            move(old, app)
        (work / "complete").write_text("failed")
        try:
            set_version(before)
        finally:
            launch(app)
        return False
    shutil.rmtree(old, ignore_errors=True)
    (work / "complete").write_text("ok")
    return True


def main():
    work = Path(__file__).resolve().parent
    app = work.parent / (REGION["winDir"] if WIN else REGION["name"] + ".app")
    if not work.name.startswith(".pt-" + REGION["region"] + "-upgrade-") or not (work / "next").is_dir():
        raise ValueError()
    if not wait_for_exit(int(sys.argv[1]), work):
        (work / "complete").write_text("failed")
        return
    try:
        ok = swap(app, work, sys.argv[2])
    except Exception:
        if (
            not (work / "previous").exists()
            and not (work / "complete").exists()
            and app.is_dir()
        ):
            (work / "complete").write_text("failed")
            launch(app)
        raise
    if ok and not WIN:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
