"""File completed Pengtou builds by OS, retaining the five newest versions."""

import hashlib
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LIMIT = 5
FORMATS = {
    "dmg": ("macOS", "碰头AI-v{}-macOS-Apple芯片-arm64.dmg"),
    "exe": ("Windows", "碰头AI-v{}-Windows-x64.exe"),
    "portable-mac": ("macOS", "碰头AI-{}-云端协作-arm64.dmg"),
    "portable-win": ("Windows", "碰头AI-{}-Windows-x64.zip"),
}
VERSION = r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}"


def regional_template(template, region):
    if region is None:
        return template
    label = {"domestic": "国内版", "international": "国外版"}[region]
    return template.replace("碰头AI-", "碰头AI-" + label + "-", 1)


def store(root, kind, version, built, region=None):
    system, template = FORMATS[kind]
    if not re.fullmatch(VERSION, version):
        raise ValueError("Invalid release version")
    if built.is_symlink() or not built.is_file() or not built.stat().st_size:
        raise ValueError("Expected a completed, nonempty package")
    base = root / "碰头 AI 安装包"
    folder = base / system
    if base.is_symlink() or folder.is_symlink():
        raise ValueError("Installer output must be a real directory")
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / regional_template(template, region).format(version)
    if target.is_symlink():
        raise ValueError("Refusing to replace a symbolic link")
    digest = hashlib.sha256()
    with built.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    built.replace(target)
    # Match only our exact filenames. Different formats of a version count once.
    names = [fmt for platform, fmt in FORMATS.values() if platform == system]
    if region == "domestic":
        names = [regional_template(fmt, region) for fmt in names] + [
            fmt.replace("碰头AI-", "碰头AI-WorkBuddy-") for fmt in names
        ]
    else:
        names += [regional_template(fmt, "international") for fmt in names]
    patterns = [
        re.compile(re.escape(fmt).replace(re.escape("{}"), "(" + VERSION + ")"))
        for fmt in names
    ]
    versions = {}
    for item in folder.iterdir():
        if item.is_symlink() or not item.is_file():
            continue
        for pattern in patterns:
            match = pattern.fullmatch(item.name)
            if match:
                number = tuple(map(int, match[1].split(".")))
                versions.setdefault(number, []).append(item)
                break
    for number in sorted(versions, reverse=True)[LIMIT:]:
        for item in versions[number]:
            item.unlink(missing_ok=True)
            print("已清理旧安装包", item)
    if target.exists():
        print(digest.hexdigest(), target)
    else:
        print("该版本不在最新五个版本内，未保留", version)


if __name__ == "__main__":
    store(ROOT, sys.argv[1], sys.argv[2], Path(sys.argv[3]))
