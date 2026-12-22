"""Desktop-specific paths and Windows hosting, shared by both worker entry points."""

import json
import ntpath
import os
import re
import socket
from pathlib import Path

WINDOWS = os.name == "nt"
REGION = json.loads(Path(__file__).with_name("region.json").read_bytes())


def storage(home):
    if WINDOWS:
        return (
            Path(os.environ.get("LOCALAPPDATA") or home / "AppData/Local")
            / REGION["storage"]
        )
    return home / "Library/Application Support" / REGION["storage"]


def project(raw):
    if not isinstance(raw, str) or len(raw) > 2048 or "\0" in raw:
        return ""
    if raw.startswith("/") and not raw.startswith("//"):
        return raw.rstrip("/") or "/"
    if not WINDOWS:
        return ""
    value = raw.replace("/", "\\")
    if value.lower().startswith("\\\\?\\unc\\"):
        value = "\\\\" + value[8:]
    elif value.startswith("\\\\?\\"):
        value = value[4:]
    if not re.match(r"^(?:[A-Za-z]:\\|\\\\[^\\.?][^\\]*\\[^\\]+)", value):
        return ""
    return ntpath.normcase(ntpath.normpath(value))


def inode(st):
    # Python can expose a 128-bit file ID on Windows. SQLite integers are signed 64-bit.
    return st.st_ino & 0x7FFF_FFFF_FFFF_FFFF if WINDOWS else st.st_ino


def addresses():
    found = list(filter(None, os.environ.get("PENGTOU_INTERFACES", "").split(",")))
    try:
        found.extend(
            row[4][0]
            for row in socket.getaddrinfo(
                socket.gethostname(), None, socket.AF_INET, socket.SOCK_STREAM
            )
        )
    except OSError:
        pass
    return list(dict.fromkeys(found))


def native_codex(home):
    local = Path(os.environ.get("LOCALAPPDATA") or home / "AppData/Local")
    roaming = Path(os.environ.get("APPDATA") or home / "AppData/Roaming")
    dirs = [
        home / ".local/bin",
        home / ".codex/bin",
        local / "Programs/Codex/resources",
        local / "Programs/ChatGPT/resources",
        local / "Microsoft/WindowsApps",
        roaming / "npm",
    ]
    for entry in os.environ.get("PATH", "").split(";"):
        folder = entry.strip().strip('"')
        if re.match(r"^[A-Za-z]:[\\/]", folder):
            dirs.append(Path(folder))
    suffix = Path("vendor/x86_64-pc-windows-msvc/codex/codex.exe")
    for folder in dict.fromkeys(dirs):
        root = folder / "node_modules/@openai"
        for candidate in [
            folder / "codex.exe",
            root / "codex" / suffix,
            root / "codex-win32-x64" / suffix,
            root / "codex/node_modules/@openai/codex-win32-x64" / suffix,
        ]:
            try:
                if candidate.is_file():
                    return str(candidate)
            except OSError:
                continue
    return None


def certificate(key_file, cert_file):
    from datetime import UTC, datetime, timedelta

    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "Pengtou-LAN")])
    now = datetime.now(UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=365))
        .sign(key, hashes.SHA256())
    )
    key_file.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    cert_file.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
