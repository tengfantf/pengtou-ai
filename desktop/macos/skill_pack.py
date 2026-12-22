"""A portable, non-executing file manifest for private Skill transfers."""

import base64
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import tempfile
import unicodedata

MAGIC = "PTSK1\n"
MAX_BYTES = 8 * 1024 * 1024
MAX_ENTRIES = 256
# Only the local Doubao mirror accepts larger template and script collections.
# Portable packages and the enterprise review protocol retain their own limits.
DOUBAO_MAX_BYTES = 32 * 1024 * 1024
DOUBAO_MAX_ENTRIES = 1024
# Include base64 padding per file and JSON-escaped paths (<= 240 UTF-8 bytes).
DOUBAO_MAX_BODY = 4 * ((DOUBAO_MAX_BYTES + 2) // 3) + DOUBAO_MAX_ENTRIES * 1536
TARGETS = {
    "codex": ("Codex", ".agents/skills"),
    "claude": ("Claude Code", ".claude/skills"),
    "kimi": ("Kimi Code", ".kimi-code/skills"),
    "workbuddy": ("WorkBuddy", ".workbuddy/skills"),
    "codebuddy": ("CodeBuddy", ".codebuddy/skills"),
    "cursor": ("Cursor", ".cursor/skills"),
    "gemini": ("Gemini CLI", ".gemini/skills"),
    "qwen": ("Qwen Code", ".qwen/skills"),
    "qoder": ("Qoder", ".qoder/skills"),
    "qoderwork": ("QoderWork", ".qoderwork/skills"),
    "copilot": ("GitHub Copilot CLI", ".copilot/skills"),
    "opencode": ("OpenCode", ".config/opencode/skills"),
    "kiro": ("Kiro CLI", ".kiro/skills"),
    "antigravity": ("Google Antigravity", ".gemini/config/skills"),
    "openclaw": ("OpenClaw", ".openclaw/skills"),
    "devin": ("Devin Local", ".config/devin/skills"),
}


# Doubao manages its own workspace. It is a source, never an install target.
DOUBAO_WORKSPACE = "Library/Application Support/Doubao/Default/.doubao/agent_mode/workspace"
SOURCES = dict(TARGETS)
if os.name != "nt":
    SOURCES["doubao"] = ("豆包工作", DOUBAO_WORKSPACE + "/.skills")


def destinations():
    return [
        dict(id=k, name=name, path="~/" + path) for k, (name, path) in TARGETS.items()
    ]


def check(ok):
    if not ok:
        raise ValueError("invalid skill package")


def component(v):
    check(
        isinstance(v, str)
        and v
        and v == v.strip()
        and len(v.encode()) <= 180
        and not v.endswith(".")
        and not re.search(r'[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]', v)
    )
    check(
        not re.fullmatch(
            r"(?i)(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])", v.split(".")[0].rstrip()
        )
    )
    low = v.casefold()
    check(
        low
        not in (
            ".git",
            ".ssh",
            ".env",
            "id_rsa",
            "id_ed25519",
            "auth.json",
            "credentials.json",
        )
        and not low.startswith(".env.")
        and not low.endswith((".pem", ".key", ".p12", ".pfx"))
    )


def regular(path):
    st = path.lstat()
    check(
        not stat.S_ISLNK(st.st_mode)
        and not getattr(st, "st_file_attributes", 0) & 0x400
    )
    return st


def collect(project, name):
    component(name)
    check(not name.startswith("."))
    base = Path(project)
    check(
        base.is_absolute()
        and base.name
        and base != Path.home()
        and not str(base).startswith(("//", "\\\\"))
    )
    return indexed(base / ".agents" / "skills" / name)[1]


def indexed(root, previous=None, *, doubao=False, guidance=False):
    """Validate the tree each pass. Only reopen files when metadata changes."""
    check(root.resolve(strict=True) == root)
    entries = []
    remaining = DOUBAO_MAX_BYTES if doubao else MAX_BYTES
    max_entries = DOUBAO_MAX_ENTRIES if doubao else MAX_ENTRIES

    def walk(folder, depth=0):
        nonlocal remaining
        check(depth <= 16 and stat.S_ISDIR(regular(folder).st_mode))
        for p in folder.iterdir():
            if p.name == ".DS_Store" or (guidance and p.name != "SKILL.md"):
                continue
            component(p.name)
            st = regular(p)
            check(len(entries) < max_entries and p.resolve(strict=True) == p)
            rel = p.relative_to(root).as_posix()
            if stat.S_ISDIR(st.st_mode):
                entries.append([rel, "d", ""])
                walk(p, depth + 1)
                continue
            check(
                stat.S_ISREG(st.st_mode)
                and st.st_nlink == 1
                and st.st_size <= remaining
            )
            remaining -= st.st_size
            entries.append([rel, "x" if st.st_mode & 0o111 else "f", st])

    if guidance:
        check(doubao and stat.S_ISREG(regular(root / "SKILL.md").st_mode))
    walk(root)
    entries.sort(key=lambda x: x[0])
    stamp = hashlib.sha256()
    for rel, mode, st in entries:
        facts = (
            (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
            if st
            else ()
        )
        stamp.update(repr((rel, mode, facts)).encode())
    signature = ("guidance:" if guidance else "") + stamp.hexdigest()
    if previous == signature:
        return signature, None
    for entry in entries:
        rel, mode, st = entry
        if mode == "d":
            continue
        p = root / rel
        check(p.resolve(strict=True) == p and os.path.samestat(regular(p), st))
        with p.open("rb") as f:
            check(os.path.samestat(st, os.fstat(f.fileno())))
            raw = f.read(st.st_size + 1)
            after = os.fstat(f.fileno())
            check(
                len(raw) == st.st_size
                and st.st_mtime_ns == after.st_mtime_ns
                and after.st_nlink == 1
            )
        entry[2] = base64.b64encode(raw).decode("ascii")
    body = MAGIC + json.dumps(sorted(entries), ensure_ascii=True, separators=(",", ":"))
    decode(body, doubao=doubao)
    return signature, body


def decode(body, *, doubao=False):
    max_bytes = DOUBAO_MAX_BYTES if doubao else MAX_BYTES
    max_entries = DOUBAO_MAX_ENTRIES if doubao else MAX_ENTRIES
    check(body.startswith(MAGIC) and len(body) <= (DOUBAO_MAX_BODY if doubao else 11800000))
    rows = json.loads(body[len(MAGIC) :])
    check(type(rows) == list and 0 < len(rows) <= max_entries)
    result = {}
    seen = set()
    total = 0
    for row in rows:
        check(type(row) == list and len(row) == 3)
        path, mode, b64 = row
        check(
            isinstance(path, str)
            and len(path.encode()) <= 240
            and mode in ("f", "x", "d")
            and isinstance(b64, str)
        )
        parts = path.split("/")
        check(len(parts) <= 17)
        for part in parts:
            component(part)
        if len(parts) > 1:
            check(result.get("/".join(parts[:-1]), ("",))[0] == "d")
        key = unicodedata.normalize("NFC", path).casefold()
        check(key not in seen)
        seen.add(key)
        raw = base64.b64decode(b64.encode("ascii"), validate=True)
        total += len(raw)
        check(total <= max_bytes and (mode != "d" or not raw))
        result[path] = (mode, raw)
    mode, main = result.get("SKILL.md", ("", b""))
    check(
        mode in ("f", "x")
        and len(main) <= (65536 if doubao else 32768)
        and main.decode().strip()
        and b"\x00" not in main
    )
    return result


def folder_name(main, fallback):
    # Prefer the portable identifier declared by the author, never a path from the client.
    head = re.match(r"\A\ufeff?---\r?\n(.*?)\r?\n---(?:\r?\n|$)", main, re.S)
    if head:
        m = re.search(
            r"""(?m)^name:\s*['"]?([a-z0-9][a-z0-9-]{0,63})['"]?[ \t]*\r?$""", head[1]
        )
        if m:
            return m[1]
    return fallback


def details(item, *, doubao=False):
    body = item["body"]
    if not body.startswith(MAGIC):
        return dict(item, packed=False)
    files = decode(body, doubao=doubao)
    main = files["SKILL.md"][1].decode()
    entries = []
    for name, (mode, raw) in files.items():
        if mode == "d":
            continue
        try:
            text = raw.decode()
            binary = "\x00" in text
        except UnicodeError:
            binary = True
        entries.append(
            dict(
                path=name,
                size=len(raw),
                binary=binary,
                executable=mode == "x",
                hash=hashlib.sha256(raw).hexdigest(),
            )
        )
    return dict(
        item,
        packed=True,
        body=main,
        files=entries,
        folder=folder_name(main, item["name"]),
    )


def inspect(body, name, offset, *, doubao=False):
    files = decode(body, doubao=doubao)
    check(
        name in files and files[name][0] != "d" and type(offset) == int and offset >= 0
    )
    raw = files[name][1]
    try:
        text = raw.decode()
    except UnicodeError:
        text = None
    if text is None or "\x00" in text:
        if len(raw) < 400000 and (
            raw.startswith(b"\x89PNG\r\n\x1a\n") or raw.startswith(b"\xff\xd8\xff")
        ):
            fmt = "png" if raw.startswith(b"\x89") else "jpeg"
            return {
                "image": "data:image/"
                + fmt
                + ";base64,"
                + base64.b64encode(raw).decode()
            }
        return {"binary": True}
    return {"text": text[offset : offset + 32000], "more": len(text) > offset + 32000}


def install(item, targets, home=None, archive=None):
    home = (home or Path.home()).resolve()
    check(
        type(targets) == list
        and targets
        and all(isinstance(k, str) and k in TARGETS for k in targets)
        and len(set(targets)) == len(targets)
    )
    files = decode(item["body"])
    slug = folder_name(files["SKILL.md"][1].decode(), item["name"])
    component(slug)
    check(not slug.startswith("."))
    results = []
    for k in targets:
        label, sub = TARGETS[k]
        root = home / sub
        if archive is not None:
            root = archive.resolve() / "Skills"
            slug = item["id"]
            check(re.fullmatch("[a-f0-9]{32}", slug))
        dest = root / slug
        row = dict(id=k, name=label, path=str(dest), ok=False)
        try:
            if k == "claude" and slug.casefold() == "synced":
                raise ValueError()
            check(root.resolve() == root)
            root.mkdir(mode=0o700, parents=True, exist_ok=True)
            check(root.resolve() == root)
            if os.path.lexists(dest):
                raise FileExistsError()
            # Stage outside the discovery directory; never partially install a package.
            with tempfile.TemporaryDirectory(
                prefix=".pt-skill-", dir=root.parent
            ) as tmp:
                stage = Path(tmp) / "content"
                stage.mkdir(mode=0o700)
                for path, (mode, raw) in files.items():
                    file = stage / path
                    if mode == "d":
                        file.mkdir(mode=0o700)
                        continue
                    with file.open("xb") as f:
                        f.write(raw)
                    if os.name != "nt":
                        file.chmod(0o700 if mode == "x" else 0o600)
                if os.path.lexists(dest):
                    raise FileExistsError()
                stage.rename(dest)
            row.update(ok=True)
        except FileExistsError:
            row["error"] = "已存在同名目录，未覆盖"
        except (OSError, RuntimeError, ValueError):
            row["error"] = "请检查目录权限、路径长度、链接或保留名称"
        results.append(row)
    return results


def attachment(folder, item, name):
    # Review a binary separately, without its executable extension or original path.
    mode, raw = decode(item["body"])[name]
    check(mode != "d")
    root = folder.resolve() / "SkillReview"
    check(root.resolve() == root)
    root.mkdir(mode=0o700, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        prefix="review-", suffix=".bin", dir=root, delete=False
    ) as f:
        f.write(raw)
        return {"path": f.name}
