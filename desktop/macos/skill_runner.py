"""Run one packaged entry point with explicit per-run permissions."""

import os
import selectors
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from engine import DriverError

SANDBOX = Path("/usr/bin/sandbox-exec")
TIMEOUT = 30
MAX_OUTPUT = 64000
EXTENSIONS = {".py", ".sh", ".bash", ".js", ".mjs", ".cjs"}
# Paths are sandbox parameters. No script, arguments or path is SBPL source.
PROFILE = """
(version 1)
(deny default)
(allow process-exec (literal (param "BIN")))
(allow sysctl-read)
(allow file-read* (literal "/") (literal (param "BIN"))
  (subpath (param "STDLIB")) (subpath (param "PACK"))
  (subpath "/usr/lib") (subpath "/System/Library")
  (literal "/dev/null") (literal "/dev/urandom"))
(allow file-write* (literal "/dev/null"))
"""
READ = '(allow file-read* (subpath (param "WORK")))'
WRITE = '(allow file-write* (subpath (param "WORK")))'
# Block access to nested hidden files (project credentials and hooks).
PRIVATE = r'(deny file-read* file-write* (require-all (subpath (param "WORK")) (regex #"/[.][^/]+(/|$)")))(deny file-write-unlink (literal (param "WORK")))'


WEB = """
(allow network-outbound (remote tcp "*:80") (remote tcp "*:443"))
(deny network-outbound (remote tcp "localhost:*"))
(allow network-outbound (remote unix-socket (literal "/private/var/run/mDNSResponder")))
(allow file-read-metadata (literal "/var") (literal "/etc"))
(allow file-read* (literal "/private/etc/hosts") (literal "/private/etc/resolv.conf")
  (literal "/private/etc/services") (literal "/private/etc/ssl/cert.pem"))
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo")
  (global-name "com.apple.SystemConfiguration.DNSConfiguration")
  (global-name "com.apple.trustd.agent"))
"""
# Process names are from the local application policy, never from the model.
UTILITIES = (
    "ffmpeg",
    "ffprobe",
    "curl",
    "jq",
    "sox",
    "lame",
    "wc",
    "cat",
    "echo",
    "ls",
    "date",
    "basename",
    "dirname",
    "head",
    "tail",
    "tr",
    "cut",
    "sort",
    "uniq",
    "sed",
    "awk",
    "grep",
    "find",
    "mkdir",
    "cp",
    "mv",
    "touch",
    "rm",
    "zip",
    "unzip",
    "gzip",
    "tar",
    "stat",
    "file",
    "printf",
    "tee",
)
MAC_PATH = "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin"


def supported():
    return sys.platform == "win32" or (sys.platform == "darwin" and SANDBOX.is_file())


def programs():
    if sys.platform == "win32":
        # Windows grants creation of container children, not individual names.
        return []
    return sorted(
        {
            str(Path(found).resolve())
            for name in UTILITIES
            if (found := shutil.which(name, path=MAC_PATH))
        }
    )


def windows_binary(name):
    locations = [
        Path(os.environ.get(key, "")) for key in ("ProgramFiles", "ProgramW6432")
    ]
    if name == "powershell":
        paths = [
            Path(os.environ["SystemRoot"])
            / "System32/WindowsPowerShell/v1.0/powershell.exe"
        ]
    else:
        rel = "Git/bin/bash.exe" if name == "bash" else "nodejs/node.exe"
        paths = [p / rel for p in locations if p.is_absolute()]
    return next((p.resolve() for p in paths if p.is_file()), None)


def node():
    if sys.platform == "win32":
        return windows_binary("node")
    choices = [Path("/opt/homebrew/bin/node"), Path("/usr/local/bin/node")]
    choices += sorted(
        (Path.home() / ".nvm/versions/node").glob("v*/bin/node"), reverse=True
    )
    return next(
        (p.resolve() for p in choices if p.is_file() and os.access(p, os.X_OK)), None
    )


def entrypoints(files):
    return sorted(
        name
        for name, (mode, _) in files.items()
        if mode != "d"
        and (
            Path(name).suffix in EXTENSIONS
            or (sys.platform == "win32" and Path(name).suffix == ".ps1")
        )
        and not any(
            x.startswith(".") or x in ("node_modules", "__pycache__")
            for x in Path(name).parts
        )
        and ".template." not in name
    )


def command(path, argv):
    if path.suffix == ".py":
        return [
            str(Path(sys.executable).resolve()),
            "-I",
            "-B",
            "-S",
            "-X",
            "utf8",
            str(path),
            *argv,
        ]
    if path.suffix in {".sh", ".bash"}:
        bash = windows_binary("bash") if sys.platform == "win32" else "/bin/bash"
        if not bash:
            raise DriverError("未找到 Git Bash，请安装 Git for Windows 后重试。")
        return [str(bash), "--noprofile", "--norc", str(path), *argv]
    if path.suffix == ".ps1" and sys.platform == "win32":
        ps = windows_binary("powershell")
        if not ps:
            raise DriverError("未找到 Windows PowerShell。")
        return [str(ps), "-NoProfile", "-NonInteractive", "-File", str(path), *argv]
    if path.suffix in {".js", ".mjs", ".cjs"}:
        runtime = node()
        if runtime:
            return [
                str(runtime),
                "--no-addons",
                "--jitless",
                "--no-warnings",
                str(path),
                *argv,
            ]
        raise DriverError("未找到 Node.js，无法运行此脚本。")
    raise DriverError("不支持此类技能脚本。")


def limits():
    import resource

    for kind, limit in (
        (resource.RLIMIT_CPU, 20),
        (resource.RLIMIT_CORE, 0),
        (resource.RLIMIT_FSIZE, 64 * 1024 * 1024),
        (resource.RLIMIT_NOFILE, 128),
    ):
        resource.setrlimit(kind, (limit, limit))


def run(
    files,
    entry,
    argv,
    work=None,
    write=False,
    *,
    network=False,
    external=False,
    binaries=(),
    observe=False,
):
    if not supported() or entry not in entrypoints(files):
        raise DriverError("此设备或脚本不支持隔离执行。")
    with tempfile.TemporaryDirectory(prefix="pt-skill-") as folder:
        root = Path(folder).resolve() / "pack"
        root.mkdir()
        # skill_pack.decode already rejected links, duplicate paths and traversal.
        for name, (kind, data) in files.items():
            dest = root / name
            if not dest.is_relative_to(root) or ".." in dest.parts:
                raise DriverError("技能包路径无效。")
            if kind == "d":
                dest.mkdir()
            else:
                dest.write_bytes(data)
        cmd = command(root / entry, argv)
        if observe:
            import skill_permissions

            if work or write or network or external or binaries:
                raise DriverError("无法在已授权环境中探测技能权限。")
            cmd = skill_permissions.observe(cmd, root / entry, root)
        if sys.platform == "win32":
            import skill_windows

            return skill_windows.execute(
                root, cmd, work, write, network, external, TIMEOUT, MAX_OUTPUT
            )
        profile = PROFILE
        if observe and not entry.endswith(".py"):
            profile += '\n(allow file-read* (literal (param "PRELOAD")))'

        env = {"HOME": str(root), "PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8"}
        args = [
            str(SANDBOX),
            "-D",
            f"BIN={cmd[0]}",
            "-D",
            f"PACK={root}",
            "-D",
            f"STDLIB={Path(os.__file__).resolve().parent}",
        ]
        if observe and not entry.endswith(".py"):
            args.extend(["-D", f"PRELOAD={root.parent / 'observe.cjs'}"])
        if network or external:
            profile += '\n(allow file-read* (literal "/private/etc/ssl/openssl.cnf"))'
        if network:
            profile += WEB
            env.update(SSL_CERT_FILE="/etc/ssl/cert.pem", NODE_USE_SYSTEM_CA="1")
        if external:
            if not binaries or not set(binaries) <= set(programs()):
                raise DriverError("可执行程序已变化，请重新确认。")
            env["PATH"] = MAC_PATH
            profile += "\n(allow process-fork)"
            # Homebrew tools may dynamically link libraries from their cellar.
            profile += '\n(allow file-read* (regex #"^/(opt/homebrew|usr/local)/Cellar/[^/]+/[^/]+/lib/.*[.]dylib$"))'
            for i, exe in enumerate(binaries):
                args.extend(["-D", f"TOOL{i}={exe}"])
                profile += (
                    f'\n(allow file-read* process-exec (literal (param "TOOL{i}")))'
                )
        # SQLite and Node resolve each component before opening a file.
        # Only stat ancestors, never allow directory listings or their contents.
        ancestors = set(root.parents)
        if work:
            ancestors.update(Path(work).parents)
        if external:
            for exe in binaries:
                ancestors.update(Path(exe).parents)
                link = Path("/opt/homebrew/bin") / Path(exe).name
                if link.is_symlink():
                    ancestors.add(link)
        for i, parent in enumerate(sorted(ancestors)):
            args.extend(["-D", f"P{i}={parent}"])
            profile += f'\n(allow file-read-metadata (literal (param "P{i}")))'
        if work:
            args.extend(["-D", f"WORK={work}"])
            profile += "\n" + READ + ("\n" + WRITE if write else "") + "\n" + PRIVATE
        # No shell command string, inherited tokens, input, or parent descriptors.
        with subprocess.Popen(
            [*args, "-p", profile, *cmd],
            cwd=work or root,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            start_new_session=True,
            preexec_fn=limits,
        ) as proc:
            output = bytearray()
            end = time.monotonic() + TIMEOUT
            try:
                with selectors.DefaultSelector() as sel:
                    sel.register(proc.stdout, selectors.EVENT_READ)
                    while True:
                        remaining = end - time.monotonic()
                        if remaining <= 0 or not sel.select(remaining):
                            raise DriverError(
                                "技能运行超时，已停止。请检查本次文件变更，避免重复执行。"
                            )
                        chunk = os.read(proc.stdout.fileno(), 8192)
                        if not chunk:
                            break
                        output.extend(chunk)
                        if len(output) > MAX_OUTPUT:
                            raise DriverError(
                                "技能输出过长，已停止。请检查本次文件变更。"
                            )
                    code = proc.wait(timeout=max(0, end - time.monotonic()))
            except subprocess.TimeoutExpired:
                raise DriverError("技能运行超时，已停止。") from None
            finally:
                # A child may keep running after its parent has returned.
                if external or proc.poll() is None:
                    try:
                        os.killpg(proc.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
        return dict(
            exitCode=code,
            output=output.decode("utf8", "replace")
            .replace(str(root), "[技能包]")
            .strip(),
        )
