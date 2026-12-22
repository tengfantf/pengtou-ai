"""Open Chrome's own Manage Extensions menu command on Windows."""

import ctypes as c
from ctypes import wintypes as w
import os
from pathlib import Path
import subprocess
import time


# Chromium chrome/app/chrome_command_ids.h and chrome/browser/ui/actions/chrome_action_id.h.
# Internal Chrome command, not a general-purpose IPC endpoint.
IDC_MANAGE_EXTENSIONS = 40022
WM_COMMAND = 0x0111
SMTO_ABORTIFHUNG = 0x0002
SMTO_ERRORONEXIT = 0x0020
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
SW_RESTORE = 9


def chrome_paths():
    for key in ("ProgramW6432", "ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"):
        folder = os.environ.get(key)
        if folder and Path(folder).is_absolute():
            yield Path(folder) / "Google/Chrome/Application/chrome.exe"


def bind(fn, result, *args):
    fn.argtypes = args
    fn.restype = result
    return fn


class ChromeWindows:
    def __init__(self):
        ui = c.WinDLL("user32", use_last_error=True)
        kernel = c.WinDLL("kernel32", use_last_error=True)
        self.callback = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
        self.enum = bind(ui.EnumWindows, w.BOOL, self.callback, w.LPARAM)
        self.visible = bind(ui.IsWindowVisible, w.BOOL, w.HWND)
        self.enabled = bind(ui.IsWindowEnabled, w.BOOL, w.HWND)
        self.minimized = bind(ui.IsIconic, w.BOOL, w.HWND)
        self.restore = bind(ui.ShowWindowAsync, w.BOOL, w.HWND, c.c_int)
        self.activate = bind(ui.SetForegroundWindow, w.BOOL, w.HWND)
        self.window_class = bind(ui.GetClassNameW, c.c_int, w.HWND, w.LPWSTR, c.c_int)
        self.title = bind(ui.GetWindowTextW, c.c_int, w.HWND, w.LPWSTR, c.c_int)
        self.owner = bind(ui.GetWindowThreadProcessId, w.DWORD, w.HWND, w.LPDWORD)
        self.open_process = bind(kernel.OpenProcess, w.HANDLE, w.DWORD, w.BOOL, w.DWORD)
        self.image = bind(
            kernel.QueryFullProcessImageNameW, w.BOOL, w.HANDLE, w.DWORD, w.LPWSTR, w.LPDWORD
        )
        self.close = bind(kernel.CloseHandle, w.BOOL, w.HANDLE)
        self.send = bind(
            ui.SendMessageTimeoutW, c.c_ssize_t, w.HWND, w.UINT, w.WPARAM, w.LPARAM,
            w.UINT, w.UINT, c.POINTER(c.c_size_t)
        )

    def match(self, hwnd, paths):
        if not self.visible(hwnd) or not self.enabled(hwnd):
            return None
        cls = c.create_unicode_buffer(64)
        self.window_class(hwnd, cls, len(cls))
        if cls.value != "Chrome_WidgetWin_1":
            return None
        pid = w.DWORD()
        if not self.owner(hwnd, c.byref(pid)):
            return None
        process = self.open_process(PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value)
        if not process:
            return None
        try:
            image = c.create_unicode_buffer(32768)
            size = w.DWORD(len(image))
            if not self.image(process, 0, image, c.byref(size)) or Path(image.value) not in paths:
                return None
        finally:
            self.close(process)
        # Exclude non-browser widgets, including profile pickers and popups.
        caption = c.create_unicode_buffer(4096)
        self.title(hwnd, caption, len(caption))
        if " - Google Chrome" not in caption.value:
            return None
        return pid.value

    def find(self, paths):
        target = None

        @self.callback
        def visit(hwnd, _):
            nonlocal target
            pid = self.match(hwnd, paths)
            if pid:
                if not self.minimized(hwnd):
                    target = (hwnd, pid)
                    return False
                if target is None:
                    target = (hwnd, pid)
            return True

        self.enum(visit, 0)
        return target

    def show(self, target, paths):
        hwnd, pid = target
        if self.match(hwnd, paths) != pid:
            return False
        if self.minimized(hwnd):
            self.restore(hwnd, SW_RESTORE)
        self.activate(hwnd)
        # Recheck after activation. Never redirect to whoever acquired focus.
        if self.match(hwnd, paths) != pid:
            return False
        result = c.c_size_t()
        return bool(self.send(
            hwnd, WM_COMMAND, IDC_MANAGE_EXTENSIONS, 0,
            SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT, 2000, c.byref(result)
        ))


def open_manager():
    paths = tuple(dict.fromkeys(p for p in chrome_paths() if p.is_file()))
    if not paths:
        return False
    windows = ChromeWindows()
    target = windows.find(paths)
    if target is None:
        # A regular tab gives Chrome a selected tab for menu commands on cold start.
        subprocess.Popen(
            [str(paths[0]), "about:blank"],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            time.sleep(0.2)
            target = windows.find(paths)
            if target:
                break
    return bool(target and windows.show(target, paths))
