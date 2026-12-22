"""Discover requests, never grant them. The OS sandbox is always authoritative."""

import ast
import json
import re
import shlex
import sys
from pathlib import Path

import skill_runner as runner
from engine import DriverError

# Only observe runs without ANY grants. The first sensitive call stops the
# isolated run before the call. A successful ordinary result is used as-is.
# Output from a skill (including this marker) is untrusted and can at most
# cause a request to review a fixed set of permissions.
MARKER = "PENGTOU_REQUEST_"
PYTHON = r"""
import sys, os, json, runpy
def _watch(event, data):
    exe, args = "", []
    if event in ("subprocess.Popen", "os.posix_spawn", "os.exec"):
        exe, args = os.fsdecode(data[0] or ""), data[1]
        if isinstance(args, (list, tuple)):
            args = [os.fsdecode(a) for a in args[1:]]
        else:
            args = [os.fsdecode(args)]
    elif event in ("os.system", "os.startfile"):
        exe = os.fsdecode(data[0])
    elif event not in ("socket.connect", "socket.getaddrinfo", "socket.gethostbyname",
                       "socket.gethostbyaddr", "socket.sendto", "http.client.connect"):
        return
    elif event in ("socket.connect", "socket.sendto") and data[0].family not in (2, 23, 30):
        return
    frame = sys._getframe(1)
    while frame and frame.f_code.co_filename != sys.argv[0]:
        frame = frame.f_back
    remote = any("://" in a and not a.startswith("file:") for a in args)
    if os.path.basename(exe).lower().removesuffix(".exe") in ("curl", "wget"):
        remote |= any(not a.startswith(("-", "file:")) for a in args)
    body = json.dumps([exe[:1024], remote, frame.f_lineno if frame else 0])
    os.write(2, ("\nPENGTOU_REQUEST_" + body + "\n").encode())
    os._exit(79)
sys.addaudithook(_watch)
del sys.argv[0]
runpy.run_path(sys.argv[0], run_name="__main__")
"""
NODE = r"""
const stop = (file = "", args = []) => {
  const web = /(?:^|[\\/])(curl|wget)(?:\.exe)?$/i.test(file);
  const remote = Array.isArray(args) && args.some(a =>
    !String(a).startsWith("file:") && (String(a).includes("://") || (web && !String(a).startsWith("-")))
  );
  const req = [String(file).slice(0, 1024), remote, 0];
  require("node:fs").writeSync(2, "\nPENGTOU_REQUEST_" + JSON.stringify(req) + "\n");
  process.exit(79);
};
const cp = require("node:child_process");
for (const name of ["execFile", "execFileSync", "exec", "execSync", "spawn", "spawnSync"])
  cp[name] = (cmd, args) => stop(cmd, args);
require("node:net").Socket.prototype.connect = () => stop();
for (const name of ["lookup", "resolve", "resolve4", "resolve6"])
  require("node:dns")[name] = () => stop();
if (globalThis.fetch) globalThis.fetch = () => stop();
require("node:module").syncBuiltinESMExports();
"""


def observe(cmd, path, root):
    if path.suffix == ".py":
        i = cmd.index(str(path))
        return [*cmd[:i], "-c", PYTHON, *cmd[i:]]
    # Keep the preload outside the skill, and use an absolute path. A skill
    # cannot supply, replace or shadow this file.
    preload = root.parent / "observe.cjs"
    preload.write_text(NODE, encoding="utf-8")
    return [cmd[0], "--require", str(preload), *cmd[1:]]


def requested(result):
    if result.get("exitCode") != 79:
        return None

    _, marker, payload = result.get("output", "").rpartition(MARKER)
    if marker:
        try:
            exe, remote, line = json.loads(payload)
            if isinstance(exe, str) and type(remote) is bool and type(line) is int:
                return (exe, remote), line
        except (TypeError, ValueError, RecursionError):
            pass
    return None


def command_name(value):
    if not value:
        return ""
    if sys.platform == "win32":
        return re.split(r"[\\/]", value)[-1].lower().removesuffix(".exe")
    return Path(value).name


def scope(commands, network, options):
    paths = {Path(x).name: x for x in options}
    programs = set()
    for exe, remote in commands:
        if not exe:
            network = True
            continue
        name = command_name(exe)
        if sys.platform != "win32" and name not in paths:
            raise DriverError("技能需要本机未安装或不支持的外部程序，未授予启动权限。")
        programs.add(name)
        if remote and name in ("curl", "wget", "ffmpeg", "ffprobe", "git"):
            network = True
    return network, bool(programs), sorted(paths[x] for x in programs if x in paths)


def selected_nodes(tree, args, line):
    # Restrict lookahead to straight-line code after an observed call. When
    # preflighting a folder, resolve simple CLI dispatch without evaluating
    # expressions, importing anything or exposing the folder.
    stack = [tree]
    while stack:
        node = stack.pop()
        if line:
            if getattr(node, "end_lineno", line) < line:
                continue
            if (
                isinstance(
                    node,
                    (
                        ast.If,
                        ast.IfExp,
                        ast.FunctionDef,
                        ast.AsyncFunctionDef,
                        ast.For,
                        ast.While,
                        ast.Try,
                        ast.ClassDef,
                        ast.Match,
                        ast.Lambda,
                        ast.BoolOp,
                    ),
                )
                and node.lineno > line
            ):
                continue
        if isinstance(node, ast.If):
            test = node.test
            if isinstance(test, ast.Compare) and len(test.ops) == 1:
                left, right = test.left, test.comparators[0]
                if (
                    isinstance(left, ast.Subscript)
                    and isinstance(left.value, ast.Attribute)
                    and isinstance(left.value.value, ast.Name)
                    and left.value.value.id == "sys"
                    and left.value.attr == "argv"
                    and isinstance(left.slice, ast.Constant)
                    and type(left.slice.value) is int
                    and 1 <= left.slice.value <= len(args)
                    and isinstance(right, ast.Constant)
                    and isinstance(right.value, str)
                    and isinstance(test.ops[0], (ast.Eq, ast.NotEq))
                ):
                    match = args[left.slice.value - 1] == right.value
                    stack.extend(
                        node.body
                        if match == isinstance(test.ops[0], ast.Eq)
                        else node.orelse
                    )
                    continue
            if line:
                for branch in (node.body, node.orelse):
                    if any(stmt.lineno <= line <= stmt.end_lineno for stmt in branch):
                        stack.extend(branch)
                continue
        yield node
        stack.extend(ast.iter_child_nodes(node))


def python_calls(source, args, line=0):
    # With a work directory we must ask before running ANY code. Inspect the
    # entry only, never import it, and never execute it twice with file access.
    if len(source) > 256 * 1024:
        return [], False
    try:
        tree = ast.parse(source)
    except (SyntaxError, ValueError, RecursionError):
        return [], False
    commands = []
    network = False
    for call in selected_nodes(tree, args, line):
        if not isinstance(call, ast.Call) or (line and call.lineno <= line):
            continue
        func = call.func
        name = getattr(func, "attr", getattr(func, "id", ""))
        module = getattr(getattr(func, "value", None), "id", "")
        if (
            name
            in {
                "urlopen",
                "urlretrieve",
                "create_connection",
                "getaddrinfo",
                "gethostbyname",
                "sendto",
                "HTTPConnection",
                "HTTPSConnection",
            }
            or (name == "connect" and module != "sqlite3")
            or (
                module in {"requests", "httpx", "aiohttp"}
                and name in {"get", "put", "post", "delete", "request", "patch", "head"}
            )
        ):
            network = True
        if (
            name
            not in {
                "run",
                "Popen",
                "call",
                "check_output",
                "check_call",
                "create_subprocess_exec",
                "startfile",
                "system",
            }
            or not call.args
        ):
            continue
        if name == "run" and module not in ("subprocess", "sp", ""):
            continue
        value = call.args[0]
        values = value.elts if isinstance(value, (ast.List, ast.Tuple)) else [value]
        if not values:
            continue
        exe = values[0]
        if isinstance(exe, ast.Constant) and isinstance(exe.value, str):
            commands.append(
                (
                    exe.value,
                    any(
                        isinstance(v, ast.Constant) and "://" in str(v.value)
                        for v in values
                    )
                    or any("://" in a for a in args),
                )
            )
        elif sys.platform == "win32":
            commands.append(("dynamic", False))
    return commands, network


def preflight(entry, source, args):
    if entry.endswith(".py"):
        return python_calls(source, args)
    if len(source) > 256 * 1024:
        return [], False
    commands = []
    if entry.endswith((".sh", ".bash")):
        # Look at command positions only. Neither documentation, arguments,
        # comments nor strings printed by the skill constitute requests.
        try:
            lexer = shlex.shlex(source, posix=True, punctuation_chars=";&|()\n")
            lexer.whitespace = " \t\r"
            lexer.whitespace_split = True
            start = True
            for word in lexer:
                if not word.strip(";&|()\n") or word in (
                    "then",
                    "do",
                    "else",
                    "if",
                    "elif",
                    "while",
                    "command",
                ):
                    start = True
                elif start and not re.match(r"^[A-Za-z_]\w*=", word):
                    start = False
                    if word in ("$1", "${1}") and args:
                        word = args[0]
                    if (
                        "/" in word or word not in ("echo", "printf", "test", "pwd")
                    ) and command_name(word) in runner.UTILITIES:
                        commands.append(
                            (word, "://" in source or any("://" in a for a in args))
                        )
        except ValueError:
            pass
        return commands, "/dev/tcp/" in source
    if entry.endswith(".ps1"):
        code = re.sub(r"(?m)^\s*#.*", "", source)
        network = bool(
            re.search(
                r"(?i)\b(Invoke-WebRequest|Invoke-RestMethod|iwr|irm|DownloadString|DownloadFile|HttpClient)\b",
                code,
            )
        )
        for tool in re.findall(
            r"(?im)(?:^|[;|{])\s*(?:&\s*|Start-Process\s+(?:-FilePath\s+)?)?['\"]?([\w.-]+)",
            code,
        ):
            if tool.lower().endswith(".exe") or tool.lower() in runner.UTILITIES:
                commands.append((tool, "://" in code))
        if (
            re.search(r"(?i)\bStart-Process\b|\[[\w.]*process\]::start\(", code)
            and not commands
        ):
            commands.append(("dynamic", False))
        return commands, network
    code = re.sub(r"(?m)^\s*//.*", "", source)
    network = bool(
        re.search(
            r"\b(?:fetch|(?:https?|axios|net|tls)\.(?:get|post|request|connect|createConnection))\s*\(",
            code,
        )
    )
    for tool in re.findall(
        r"""\b(?:spawn|execFile|exec)(?:Sync)?\s*\(\s*["'` ]([^"'\s`]+)""", code
    ):
        commands.append((tool, "://" in code or any("://" in a for a in args)))
    return commands, network
