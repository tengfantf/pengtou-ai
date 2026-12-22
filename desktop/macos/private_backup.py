"""Encrypted backups of this space's imported data and optional extra files."""

import base64
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sqlite3
import stat
import subprocess
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

import accounts
import skill_pack
import plugin_restore

BLOCK = 512 * 1024
MAX_SIZE = 128 * BLOCK
POOL = ThreadPoolExecutor(max_workers=1, thread_name_prefix="space-backup")


def key_for(a, create=False):
    # The vault entry is independent of the revocable login/session key.
    uid = a.uid
    with closing(a.db()) as db, db:
        db.execute(
            "CREATE TABLE IF NOT EXISTS backup_key(uid TEXT PRIMARY KEY, wrapped BLOB)"
        )
        row = db.execute(
            "SELECT wrapped FROM backup_key WHERE uid=?", (uid,)
        ).fetchone()
        slot = "pt-backup-v2-" + uid
        # Reattach a surviving Keychain entry after reinstalling the app.
        if not row and sys.platform == "darwin" and a.keys is accounts.vault:
            existing = a.keys.get(slot, b"mac")
            if existing:
                accounts.require(re.fullmatch("[0-9a-f]{64}", existing), "backupKey")
                db.execute("INSERT INTO backup_key VALUES(?,?)", (uid, b"mac"))
                return bytes.fromhex(existing)
        if row:
            key = a.keys.get(slot, row[0])
            accounts.require(key and re.fullmatch("[0-9a-f]{64}", key), "backupKey")
            return bytes.fromhex(key)
        if not create:
            return None
        key = secrets.token_bytes(32)
        wrapped = a.keys.save(slot, key.hex())
        accounts.require(
            wrapped and a.keys.get(slot, wrapped) == key.hex(), "backupKey"
        )
        db.execute("INSERT INTO backup_key VALUES(?,?)", (uid, wrapped))
        return key


def device(key):
    return hashlib.sha256(b"pengtou-backup-device-v2" + key).hexdigest()


def inbox(base, uid, create=False):
    path = accounts.folder(base, uid) / "BackupFiles"
    if create:
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
    accounts.require(
        not path.is_symlink()
        and path.resolve()
        == path.parent.parent.parent.resolve() / "Spaces" / uid / "BackupFiles",
        "backupInvalid",
    )
    return path


def files(path, *, tree=False, depth=0):
    if not path.exists():
        return
    accounts.require(depth <= 16 and path.resolve(strict=True) == path, "backupInvalid")
    for p in sorted(path.iterdir()):
        st = p.lstat()
        if (
            p.name == ".DS_Store"
            or stat.S_ISLNK(st.st_mode)
            or getattr(st, "st_file_attributes", 0) & 0x400
        ):
            continue
        directory = tree and stat.S_ISDIR(st.st_mode) and p.name != ".git"
        if not directory and (not stat.S_ISREG(st.st_mode) or st.st_nlink != 1):
            continue
        accounts.require(
            not re.search(r'[/\\:*?"<>|]', p.name)
            and p.name.isprintable()
            and p.resolve(strict=True) == p,
            "backupInvalid",
        )
        if directory:
            yield p.name + "/", b"", False
            for rel, raw, executable in files(p, tree=True, depth=depth + 1):
                yield p.name + "/" + rel, raw, executable
            continue
        accounts.require(st.st_size <= MAX_SIZE, "backupCapacity")
        with os.fdopen(
            os.open(
                p,
                os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0),
            ),
            "rb",
        ) as f:
            accounts.require(os.path.samestat(st, os.fstat(f.fileno())), "changed")
            payload = f.read(st.st_size + 1)
            after = os.fstat(f.fileno())
            accounts.require(
                len(payload) == st.st_size
                and after.st_mtime_ns == st.st_mtime_ns
                and after.st_nlink == 1
                and p.resolve(strict=True) == p,
                "changed",
            )
        yield p.name, payload, bool(st.st_mode & 0o111)


# No login sessions, plugin grants, pending approvals or external client files.
QUERIES = {
    "cards": """SELECT stamp,q AS question,a AS answer FROM cards
        WHERE hidden=0 AND sid IN (SELECT id FROM scope) GROUP BY ref ORDER BY min(id)""",
    "twin_chat": "SELECT name,sent,query AS question,reply AS answer FROM twin_chat WHERE kind='chat' ORDER BY sent,nonce",
    "mind_fact": "SELECT topic,body,stamp FROM mind_fact WHERE origin='manual' ORDER BY id",
    "mcp_entry": "SELECT id,client,server,tool,label,origin FROM mcp_entry ORDER BY id",
    "mcp_link": "SELECT skill,name,entry FROM mcp_link WHERE entry IN (SELECT id FROM mcp_entry) ORDER BY entry,skill",
    "mcp_custom": "SELECT entry,endpoint,mode,connection,description,icon FROM mcp_custom WHERE entry IN (SELECT id FROM mcp_entry) ORDER BY entry",
}

SKILLS = {
    "twin_skill": "SELECT id,twin,name,body,changed FROM twin_skill ORDER BY id",
    "app_skill": "SELECT tool,name,body FROM app_skill JOIN app_blob USING(version) ORDER BY tool,name",
    "skill_sync": "SELECT sid,name,body FROM skill_sync WHERE error='' ORDER BY sid,name",
}


def write_skills(db, tables, prefix, put, written):
    # Read the already imported snapshot, never follow a source path from SQLite.
    # A single package can have several owners or source apps in this backup.
    for table, query in SKILLS.items():
        if table not in tables:
            continue
        index = []
        for record in db.execute(query):
            row = dict(record)
            body = row.pop("body")
            digest = hashlib.sha256(body.encode()).hexdigest()
            directory = "skills/" + digest + "/"
            if digest not in written:
                if body.startswith(skill_pack.MAGIC):
                    entries = skill_pack.decode(
                        body, doubao=row.get("tool") == "doubao"
                    )
                else:
                    entries = {"SKILL.md": ("f", body.encode())}
                for name, (mode, data) in entries.items():
                    put(
                        directory + name + ("/" if mode == "d" else ""),
                        [data],
                        mode == "x",
                    )
                written.add(digest)
            index.append(
                (
                    json.dumps(dict(row, directory=directory), ensure_ascii=False)
                    + "\n"
                ).encode()
            )
        put(prefix + "/" + table + ".jsonl", index)


def saved_skills(root, prefix, put):
    # skill_save stores local copies separately from the SQLite source mirrors.
    directory = root / "Skills"
    if not directory.is_dir() or directory.resolve() != directory:
        return
    for package in sorted(directory.iterdir()):
        if (
            not re.fullmatch("[a-f0-9]{32}", package.name)
            or package.resolve() != package
        ):
            continue
        main = package / "SKILL.md"
        if not main.is_file() or main.is_symlink() or main.stat().st_nlink != 1:
            continue
        for name, payload, executable in files(package, tree=True):
            put(f"{prefix}/saved-skills/{package.name}/{name}", [payload], executable)


def archive(base, uid, personal):
    base = base.resolve()
    data = io.BytesIO()
    total = 0
    written = set()
    roots = [("space", accounts.folder(base, uid))]
    if personal:
        roots.append(("library", base / "Shared" / uid))
    with zipfile.ZipFile(data, "w") as z:

        def put(name, rows, executable=False):
            nonlocal total
            # Deterministic headers let the uploader reuse unchanged blocks.
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            if name.endswith("/"):
                info.external_attr = ((stat.S_IFDIR | 0o700) << 16) | 0x10
            else:
                info.external_attr = (
                    stat.S_IFREG | (0o700 if executable else 0o600)
                ) << 16
                info.compress_type = zipfile.ZIP_DEFLATED
            with z.open(info, "w") as entry:
                for raw in rows:
                    total += len(raw)
                    accounts.require(total <= 512 * 1024 * 1024, "backupCapacity")
                    entry.write(raw)
                    accounts.require(data.tell() <= MAX_SIZE, "backupCapacity")

        for prefix, root in roots:
            accounts.require(root.resolve() == root, "backupInvalid")
            saved_skills(root, prefix, put)
            path = root / "memory.sqlite3"
            if not path.is_file():
                continue
            accounts.require(
                path.resolve() == path and path.stat().st_nlink == 1, "backupInvalid"
            )
            with closing(
                sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=1)
            ) as db:
                db.row_factory = sqlite3.Row
                db.execute("BEGIN")
                tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master")}
                write_skills(db, tables, prefix, put, written)
                if "plugin_grant" in tables:
                    put(
                        prefix + "/plugin_access.jsonl",
                        plugin_restore.descriptors(db, tables),
                    )
                for table, sql in QUERIES.items():
                    if table in tables:
                        put(
                            prefix + "/" + table + ".jsonl",
                            (
                                (
                                    json.dumps(dict(row), ensure_ascii=False) + "\n"
                                ).encode()
                                for row in db.execute(sql)
                            ),
                        )
        for name, payload, executable in files(inbox(base, uid)):
            put("files/" + name, [payload], executable)
    accounts.require(data.tell() + 32 <= MAX_SIZE, "backupCapacity")
    return data.getvalue()


def block_tag(key, raw):
    return hmac.digest(key, b"block:" + raw, "sha256").hex()


def upload(base, uid, personal, key, remote, revision, *, managed=True):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    archive_data = archive(base, uid, personal)
    # Authenticate the order and completeness of the whole ZIP as well.
    data = archive_data + hmac.digest(key, b"zip:" + archive_data, "sha256")
    cipher = AESGCM(hmac.digest(key, b"encryption", "sha256"))
    blocks, tags = {}, []
    for start in range(0, len(data), BLOCK):
        raw = data[start : start + BLOCK]
        tag = block_tag(key, raw)
        tags.append(tag)
        blocks[tag] = raw
    fields = dict(device=device(key), revision=revision, tags=tags)
    result = remote("backup_auto_begin", **fields)
    needs_key = result.pop("needsKey", False)
    missing = [] if result.get("complete") else result["missing"]
    for start in range(0, len(missing), 6):
        batch = []
        for tag in missing[start : start + 6]:
            nonce = secrets.token_bytes(12)
            ciphertext = cipher.encrypt(nonce, blocks[tag], (uid + tag).encode())
            batch.append(
                dict(tag=tag, box=base64.b64encode(nonce + ciphertext).decode())
            )
        remote("backup_auto_put", blocks=batch, **fields)
    if not result.get("complete"):
        result = remote("backup_auto_finish", **fields)
    # Wrap once, only after the service confirms this exact complete manifest.
    # No key in the recurring sync, archive blocks or offline-reply protocol.
    if managed and needs_key:
        remote("backup_auto_wrap", wrapKey=key.hex(), **fields)
    return result


def schedule(a, revision):
    job = getattr(a, "_backup_job", None)
    uid, epoch, token = a.uid, a.epoch, a.session(a.uid)
    if job and job[:2] == (epoch, revision) and not job[2].done():
        return
    key = key_for(a, create=True)

    def remote(op, **fields):
        accounts.require(a.epoch == epoch and a.usable and a.uid == uid, "changed")
        return a.transport(op, token=token, **fields)

    personal = a.current.get("role") == "personal"

    def backup():
        offer = None
        if not job or job[0] != epoch:
            try:
                devices = remote("backup_list").get("automatic", [])
                if devices and all(d["device"] != device(key) for d in devices):
                    offer = devices[0]
            except accounts.AccountError:
                pass
        result = upload(a.base, uid, personal, key, remote, revision)
        if offer:
            result["migration"] = offer
        return result

    future = POOL.submit(backup)
    a._backup_job = (epoch, revision, future)


def status(a):
    job = getattr(a, "_backup_job", None)
    if not job or job[0] != a.epoch:
        return {}
    if not job[2].done():
        return dict(pending=True)
    try:
        return job[2].result()
    except accounts.AccountError:
        raise
    except Exception as exc:
        raise accounts.AccountError("backupFailed") from exc


def restore(a, ident, key):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    accounts.require(key and device(key) == ident, "backupCode")
    tags = a.remote("backup_auto_get", device=ident)["tags"]
    accounts.require(0 < len(tags) <= 128, "backupInvalid")
    cipher = AESGCM(hmac.digest(key, b"encryption", "sha256"))
    out = bytearray()
    for start in range(0, len(tags), 6):
        batch = a.remote(
            "backup_auto_get", device=ident, offset=start, tag=tags[start]
        )["blocks"]
        expected = tags[start : start + 6]
        accounts.require(len(batch) == len(expected), "backupInvalid")
        for tag, box in zip(expected, batch):
            raw = base64.b64decode(box, validate=True)
            block = cipher.decrypt(raw[:12], raw[12:], (a.uid + tag).encode())
            accounts.require(block_tag(key, block) == tag, "backupInvalid")
            out.extend(block)
    accounts.require(
        hmac.compare_digest(out[-32:], hmac.digest(key, b"zip:" + out[:-32], "sha256")),
        "backupInvalid",
    )
    return out[:-32]


def legacy(a, ident, password):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

    raw = base64.b64decode(a.remote("backup_get", id=ident)["box"], validate=True)
    accounts.require(
        raw.startswith(b"PTA1") and 12 <= len(password.strip()) <= 256, "backupPassword"
    )
    key = Scrypt(salt=raw[4:20], length=32, n=2**17, r=8, p=1).derive(password.encode())
    return AESGCM(key).decrypt(raw[20:32], raw[32:], b"PTA1" + a.uid.encode())


def handle(a, r):
    from cryptography.exceptions import InvalidTag

    mode = r.get("mode")
    if mode == "status":
        return status(a)
    if mode == "pluginStatus":
        job = getattr(a, "_plugin_job", None)
        accounts.require(job and job[0] == a.epoch, "changed")
        if not job[1].done():
            return dict(pending=True)
        try:
            return job[1].result()
        except accounts.AccountError:
            raise
        except Exception as exc:
            raise accounts.AccountError("backupInvalid") from exc
    if mode == "list":
        result = a.remote("backup_list")
        key = key_for(a)
        return dict(result, local=device(key) if key else None)
    accounts.require(r.get("confirmed") is True, "backupInvalid")
    if mode == "folder":
        path = inbox(a.base, a.uid, create=True)
        if sys.platform == "darwin":
            subprocess.run(["/usr/bin/open", str(path)], check=True)
        elif sys.platform == "win32":
            os.startfile(str(path))
        return {}
    if mode == "code":
        key = key_for(a)
        accounts.require(key, "backupKey")
        return dict(code=base64.urlsafe_b64encode(key).decode())
    ident = r.get("id", "")
    auto = bool(re.fullmatch("[a-f0-9]{64}", ident))
    accounts.require(auto or re.fullmatch("[a-f0-9]{32}", ident), "backupInvalid")
    if mode == "delete":
        if auto:
            return a.remote("backup_auto_delete", device=ident, confirmed=True)
        return a.remote("backup_delete", id=ident, confirmed=True)
    accounts.require(mode == "restore" or (mode == "plugins" and auto))
    identity = (a.uid, a.epoch)
    try:
        if auto:
            code = r.get("code", "").strip()
            if code:
                key = base64.b64decode(code, altchars=b"-_", validate=True)
            else:
                try:
                    key = key_for(a)
                except accounts.AccountError:
                    key = None
                if not key or device(key) != ident:
                    key = bytes.fromhex(a.remote("backup_auto_key", device=ident)["key"])
            data = restore(a, ident, key)
        else:
            data = legacy(a, ident, r.get("password", ""))
    except (ValueError, InvalidTag) as exc:
        raise accounts.AccountError("backupCode" if auto else "backupPassword") from exc
    if mode == "plugins":
        accounts.require(a.usable and identity == (a.uid, a.epoch), "changed")
        job = getattr(a, "_plugin_job", None)
        accounts.require(not job or job[1].done(), "stale")
        token = a.session(a.uid)

        def check_import(op, **fields):
            accounts.require(a.usable and identity == (a.uid, a.epoch), "changed")
            return a.transport(op, token=token, **fields)

        future = POOL.submit(
            plugin_restore.migrate,
            a.base,
            identity,
            a.current.get("role") == "personal",
            data,
            check_import,
        )
        a._plugin_job = (a.epoch, future)
        return dict(pending=True)
    directory = Path.home() / "Downloads"
    directory.mkdir(exist_ok=True, mode=0o700)
    path = directory / ("Pengtou-" + secrets.token_hex(6) + ".zip")
    with os.fdopen(
        os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb"
    ) as f:
        f.write(data)
    return dict(path=str(path))
