"""Windows 10/11 skill host. No unsandboxed fallback or ACLs on the original workspace."""

from contextlib import ExitStack
import ctypes as c
from ctypes import wintypes as w
import hashlib
import os
from pathlib import Path
import secrets
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from engine import DriverError


# Work on a bounded private copy, not a recursively modified ACL on the user's
# project. Refuse Windows redirections, special files and ambiguous names.
def snapshot(root):
    result = {}
    total = 0

    def walk(directory):
        nonlocal total
        for p in directory.iterdir():
            if p.name.startswith("."):
                continue
            info = p.lstat()
            rel = p.relative_to(root)
            if (
                getattr(info, "st_file_attributes", 0) & 0x400
                or stat.S_ISLNK(info.st_mode)
                or ":" in p.name
                or p.name.endswith((" ", "."))
                or len(rel.parts) > 32
                or (sys.platform == "win32" and os.path.isreserved(p.name))
            ):
                raise DriverError("工作目录包含链接或特殊路径，请换用单独的文件夹。")
            if (
                len(result) >= 2048
                or (total := total + info.st_size) > 128 * 1024 * 1024
            ):
                raise DriverError("请将工作目录限制在 2048 项、128 MiB 内。")
            if stat.S_ISDIR(info.st_mode):
                result[rel] = None
                walk(p)
            elif stat.S_ISREG(info.st_mode) and info.st_nlink == 1:
                result[rel] = hashlib.sha256(p.read_bytes()).digest()
            else:
                raise DriverError("工作目录包含不支持的特殊文件。")

    walk(root)
    return result


def stage(source, copy):
    copy.mkdir()
    original = snapshot(source)
    for rel, checksum in original.items():
        if checksum is None:
            (copy / rel).mkdir()
        else:
            shutil.copyfile(source / rel, copy / rel)
    if snapshot(copy) != original:
        raise DriverError("工作目录已变化，请重试。")
    return original


def publish(source, copy, original):
    updated = snapshot(copy)
    if snapshot(source) != original or any(
        (original[k] is None) != (updated[k] is None)
        for k in original.keys() & updated.keys()
    ):
        raise DriverError("工作目录已变化，未写回结果。")
    for rel, checksum in updated.items():
        target = source / rel
        if rel in original and checksum == original[rel]:
            continue
        if checksum is None:
            target.mkdir()
        else:
            with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as f:
                temp = Path(f.name)
            try:
                shutil.copyfile(copy / rel, temp)
                os.replace(temp, target)
            finally:
                temp.unlink(missing_ok=True)
    for rel in sorted(
        original.keys() - updated.keys(), key=lambda p: len(p.parts), reverse=True
    ):
        target = source / rel
        if original[rel] is None:
            if not any(target.iterdir()):
                target.rmdir()
        else:
            target.unlink()


P = c.c_void_p
D = c.c_uint32
Z = c.c_size_t


class Sid(c.Structure):
    _fields_ = [("sid", P), ("attributes", D)]


class Capabilities(c.Structure):
    _fields_ = [("package", P), ("caps", c.POINTER(Sid)), ("count", D), ("reserved", D)]


class Startup(c.Structure):
    _fields_ = [
        ("cb", D),
        ("reserved", P),
        ("desktop", P),
        ("title", P),
        ("position", D * 7),
        ("flags", D),
        ("show", c.c_uint16),
        ("bytes", c.c_uint16),
        ("extra", P),
        ("stdin", P),
        ("stdout", P),
        ("stderr", P),
        ("attributes", P),
    ]


class Process(c.Structure):
    _fields_ = [("process", P), ("thread", P), ("pid", D), ("tid", D)]


class JobLimits(c.Structure):
    _fields_ = [
        ("processTime", c.c_int64),
        ("jobTime", c.c_int64),
        ("flags", D),
        ("minWS", Z),
        ("maxWS", Z),
        ("active", D),
        ("affinity", Z),
        ("priority", D),
        ("scheduling", D),
        ("io", c.c_uint64 * 6),
        ("processMemory", Z),
        ("jobMemory", Z),
        ("peakProcess", Z),
        ("peakJob", Z),
    ]


def check(ok):
    if not ok:
        raise c.WinError(c.get_last_error())


def bind(lib, name, result, *types):
    fn = getattr(lib, name)
    fn.restype = result
    fn.argtypes = types
    return fn


def launch(root, cmd, cwd, writable, network, external, timeout, max_output):
    import msvcrt

    kernel = c.WinDLL("kernel32", use_last_error=True)
    adv = c.WinDLL("advapi32", use_last_error=True)
    user = c.WinDLL("userenv", use_last_error=True)
    close = bind(kernel, "CloseHandle", D, P)
    free = bind(kernel, "LocalFree", P, P)
    profile = "Pengtou.Skill." + secrets.token_hex(12)
    text = w.LPCWSTR
    with ExitStack() as stack:
        package = P()
        create = bind(
            user, "CreateAppContainerProfile", c.c_long, text, text, text, P, D, P
        )
        if create(profile, profile, "Pengtou skill", None, 0, c.byref(package)) != 0:
            raise DriverError("无法创建 Windows 隔离环境，已停止执行。")
        stack.callback(bind(user, "DeleteAppContainerProfile", c.c_long, text), profile)
        stack.callback(bind(adv, "FreeSid", P, P), package)
        sid_text = P()
        check(bind(adv, "ConvertSidToStringSidW", D, P, P)(package, c.byref(sid_text)))
        stack.callback(free, sid_text)
        sid = "*" + c.wstring_at(sid_text)
        caps = Capabilities(package, None, 0, 0)
        if network:
            internet = P()
            check(
                bind(adv, "ConvertStringSidToSidW", D, text, P)(
                    "S-1-15-3-1", c.byref(internet)
                )
            )
            stack.callback(free, internet)
            caps.caps = c.pointer(Sid(internet, 4))
            caps.count = 1

        windows = Path(os.environ["SystemRoot"])
        system = windows / "System32"

        def acl(folder, *rules):
            subprocess.run(
                [str(system / "icacls.exe"), str(folder), *rules],
                check=True,
                timeout=15,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )

        # All ACL changes are confined to a unique disposable directory.
        (root / "tmp").mkdir()
        acl(root, "/grant", sid + ":(OI)(CI)RX")
        acl(root / "tmp", "/grant", sid + ":(OI)(CI)M")
        acl(root / "tmp", "/setintegritylevel", "(OI)(CI)L")
        if writable:
            acl(cwd, "/grant", sid + ":(OI)(CI)M")
            acl(cwd, "/setintegritylevel", "(OI)(CI)L")

        job = bind(kernel, "CreateJobObjectW", P, P, text)(None, None)
        check(job)
        stack.callback(close, job)
        limits = JobLimits()
        limits.flags = (
            0x2000 | 0x8 | 0x200
        )  # Kill on close, active processes, job memory
        limits.active = 16 if external else 1
        limits.jobMemory = 768 * 1024 * 1024
        check(
            bind(kernel, "SetInformationJobObject", D, P, D, P, D)(
                job, 9, c.byref(limits), c.sizeof(limits)
            )
        )
        # Only pass a null input and the result pipe. No application handles.
        read, write = os.pipe()
        stack.callback(os.close, read)
        sink = stack.enter_context(open(os.devnull, "rb"))
        with os.fdopen(write, "wb", buffering=0):
            stdin, stdout = [msvcrt.get_osfhandle(fd) for fd in (sink.fileno(), write)]
            for handle in (stdin, stdout):
                os.set_handle_inheritable(handle, True)
            si = Startup()
            si.cb = c.sizeof(si)
            si.flags = 0x101  # STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW
            si.stdin, si.stdout, si.stderr = stdin, stdout, stdout
            attributes = {
                0x20009: caps,
                0x2000D: P(job),
                0x20002: (P * 2)(stdin, stdout),
            }
            if not external:
                attributes[0x2000E] = D(1)  # PROCESS_CREATION_CHILD_PROCESS_RESTRICTED
            init = bind(kernel, "InitializeProcThreadAttributeList", D, P, D, D, P)
            size = Z()
            init(None, len(attributes), 0, c.byref(size))
            check(size.value)
            buffer = c.create_string_buffer(size.value)
            check(init(buffer, len(attributes), 0, c.byref(size)))
            stack.callback(
                bind(kernel, "DeleteProcThreadAttributeList", None, P), buffer
            )
            si.attributes = c.addressof(buffer)
            update = bind(kernel, "UpdateProcThreadAttribute", D, P, D, Z, P, Z, P, P)
            for key, value in attributes.items():
                check(
                    update(buffer, 0, key, c.byref(value), c.sizeof(value), None, None)
                )

            # No parent credentials, search paths from user profiles or inherited proxies.
            env = {
                "SystemRoot": str(windows),
                "WINDIR": str(windows),
                "SystemDrive": windows.drive,
                "COMSPEC": str(system / "cmd.exe"),
                "PATH": str(system),
                "USERPROFILE": str(root),
                "TEMP": str(root / "tmp"),
                "TMP": str(root / "tmp"),
            }
            if external:
                env["PATH"] = ";".join(
                    [
                        str(system),
                        str(Path(cmd[0]).parent),
                        *[
                            str(Path(os.environ["ProgramFiles"]) / sub)
                            for sub in ("ffmpeg/bin", "Git/usr/bin", "nodejs")
                        ],
                    ]
                )
            block = c.create_unicode_buffer(
                "\0".join(k + "=" + v for k, v in sorted(env.items())) + "\0"
            )
            pi = Process()
            start = bind(
                kernel, "CreateProcessW", D, text, P, P, P, D, D, P, text, P, P
            )
            # Apply the job, child policy and AppContainer atomically at creation.
            check(
                start(
                    cmd[0],
                    c.create_unicode_buffer(subprocess.list2cmdline(cmd)),
                    None,
                    None,
                    True,
                    0x08000000 | 0x00080000 | 0x400,
                    block,
                    str(cwd),
                    c.byref(si),
                    c.byref(pi),
                )
            )
            stack.callback(close, pi.process)
            close(pi.thread)
        terminate = bind(kernel, "TerminateJobObject", D, P, D)
        stack.callback(terminate, job, 1)
        peek = bind(kernel, "PeekNamedPipe", D, P, P, D, P, P, P)
        wait = bind(kernel, "WaitForSingleObject", D, P, D)
        pipe = msvcrt.get_osfhandle(read)
        output = bytearray()
        deadline = time.monotonic() + timeout
        while True:
            if time.monotonic() > deadline:
                raise DriverError("技能运行超时，已停止。")
            available = D()
            if (
                not peek(pipe, None, 0, None, c.byref(available), None)
                and c.get_last_error() != 109
            ):
                check(False)
            if available.value:
                output.extend(os.read(read, min(available.value, 8192)))
                if len(output) > max_output:
                    raise DriverError("技能输出过长，已停止。")
                continue
            if wait(pi.process, 15) == 0:
                if (
                    peek(pipe, None, 0, None, c.byref(available), None)
                    and available.value
                ):
                    continue
                break
        code = D()
        check(bind(kernel, "GetExitCodeProcess", D, P, P)(pi.process, c.byref(code)))
        check(terminate(job, 1))
        # Termination is asynchronous. Do not copy back results until all
        # descendants have released the private workspace.
        accounting = (D * 12)()
        query = bind(kernel, "QueryInformationJobObject", D, P, D, P, D, P)
        for _ in range(100):
            check(query(job, 1, c.byref(accounting), c.sizeof(accounting), None))
            if not accounting[
                10
            ]:  # JOBOBJECT_BASIC_ACCOUNTING_INFORMATION.ActiveProcesses
                break
            time.sleep(0.02)
        else:
            raise DriverError("子程序仍在退出，未写回结果。")
        return dict(
            exitCode=code.value,
            output=output.decode("utf-8", "replace")
            .replace(str(root), "[技能环境]")
            .strip(),
        )


def execute(pack, cmd, work, write, network, external, timeout, max_output):
    root = pack.parent
    cwd = pack
    if work:
        cwd = root / "work"
        original = stage(Path(work), cwd)
    if cmd[0] == str(Path(sys.executable).resolve()):
        # Use a clean copy of the shipped embeddable runtime; do not grant
        # the container access to the application's data or installation.
        py = root / "python"
        py.mkdir()
        for src in Path(sys.executable).parent.iterdir():
            if src.is_file() and src.suffix.lower() in (
                ".dll",
                ".exe",
                ".pyd",
                ".zip",
                "._pth",
            ):
                shutil.copyfile(src, py / src.name)
        cmd = [str(py / Path(cmd[0]).name), *cmd[1:]]
    try:
        result = launch(root, cmd, cwd, write, network, external, timeout, max_output)
    except (OSError, subprocess.SubprocessError) as exc:
        raise DriverError("Windows 隔离环境或程序启动失败，已停止执行。") from exc
    if work and write and result["exitCode"] == 0:
        if not cwd.is_dir() or cwd.is_symlink() or cwd.is_junction():
            raise DriverError("工作副本异常，未写回。")
        publish(Path(work), cwd, original)
    return result
