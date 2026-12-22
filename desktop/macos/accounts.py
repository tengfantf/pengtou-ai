"""Account directory, space routing and tenant-bound project authentication."""

import json, re, secrets, sqlite3, ssl, time
import http.client
import threading
from pathlib import Path
from contextlib import closing
import chat_memory
import twins
import engine
import cloud_link
import vault
import im_cache

SIGNED_OUT = "signed-out"


MESSAGES = {
    "replyLimit": "该分身今日回复已达上限，请在「我的分身 → 统计看板」调整，或明天再试。",
    "syncRequired": "请先到「设置 → 云端同步」完成同步。",
    "vaultRequired": "账号服务尚未启用托管加密，请先更新服务端。",
    "syncSize": "同步内容超出容量，请减少资源后重试。",
    "backupFailed": "加密备份未完成，将自动重试。",
    "backupCode": "恢复码错误或加密备份已损坏。",
    "backupDevices": "当前空间已有 4 台设备的备份，请先删除不再需要的备份。",
    "backupKey": "本机备份密钥不可用，请检查系统钥匙串。",
    "backupCapacity": "本空间加密备份压缩后超过 64 MB，已保留上次完整备份。",
    "backupInvalid": "请检查所选文件、对话和备份密码。",
    "backupLimit": "当前空间已保存 8 份备份，请先删除不再需要的备份。",
    "backupPassword": "备份密码错误或备份已损坏。",
    "backupSize": "每次备份最多 8 MB，请分批选择。",
    "noOfflineTwin": "请先在本空间创建分身。",
    "noReplyModel": "没有可用模型，请设置分身模型。",
    "identity": "请使用该账号的登录邮箱。",
    "mcpRead": "无法读取此软件的 MCP 配置，请检查文件格式及权限后重新检测。",
    "mcpChanged": "插件或来源已变更，请重新检测并选择。",
    "mcpSync": "读取 Codex 插件状态失败。请检查 Codex 登录和 MCP 配置后重试。",
    "mcpFields": "请填写名称及有效的 MCP 标识，仅使用字母、数字、下划线、点或短横线。",
    "mcpDuplicate": "该插件已登记。",
    "mcpUsed": "请先在对应的 Skill 中解除依赖。",
    "skillSource": "请刷新后重新选择要同步的软件和技能。",
    "skillPackage": "完整同步失败。请检查是否有链接、凭据文件、不兼容路径或超过 8 MiB、256 项的限制。",
    "skillUpgrade": "完整 Skill 需要新版客户端，请升级后重试。",
    "skillInstall": "安装失败，请检查文件完整性和目标目录。不会覆盖已有文件。",
    "skillFile": "请检查项目授权和 SKILL.md。仅支持非空 UTF-8 文本，最多 32 KiB，不能使用链接。",
    "skillAccount": "请恢复索引，并在官方 Codex 切回该项目绑定的账号和工作区。",
    "skillRecipient": "个人账号无法核验。请在这台电脑重新登录目标个人账号，再切回企业空间。",
    "skillDuplicate": "此版本已有待审申请或已复制到指定账号。",
    "skillBound": "本设备已将这个 Skill 目录标为企业来源。请通过原企业申请副本。",
    "skillLimit": "已达技能试用上限，请检查同步数量、企业库或待审申请。",
    "skillExists": "已有同名文件且内容不同，未覆盖。",
    "feed": "请核对模型、来源目录和索引状态。",
    "audience": "会话成员已变化，请刷新后重新核对。",
    "memory": "请检查当前空间的 Codex 模型、记忆来源、索引状态和会话成员，刷新后重试。",
    "mode": "本地回复和云端托管不能同时开启，请先停用原模式。",
    "summary": "请检查摘要。主题用二至十二个汉字，正文用十六至一百二十个汉字及中文标点，不含敏感内容。",
    "stale": "授权或摘要已经变化，请刷新会话后重试。",
    "freeUnavailable": "免费模型暂不可用，请查看已发布摘要或用自己的模型。",
    "freeFiltered": "免费模型未返回可显示的结果，请参考原摘要。",
    "freeLimit": "免费模型暂不可用或今日额度已用完。请查看原摘要或使用自己的模型。",
    "latest": "最新消息已更新，请刷新后重新确认。",
    "actor": "该身份不在会话中，请检查发言人或被提及的分身。",
    "friend": "联系码无效、已用过或属于你自己。请向对方索取新码。",
    "emailUnavailable": "邮箱验证服务尚未配置，请联系管理员。",
    "emailDelivery": "验证码发送失败，请稍后重试。",
    "emailWait": "发送太频繁，请在上次发送 60 秒后重试。",
    "emailLimit": "验证码发送次数已达上限，请稍后再试。",
    "emailCodeInvalid": "请输入邮件中的 6 位验证码。",
    "emailCodeExpired": "验证码已失效，请重新获取。",
    "emailInvalid": "请输入完整有效的邮箱地址。",
    "emailTaken": "这个邮箱已绑定其他账号，请检查地址或使用原账号登录。",
    "emailBound": "当前账号已有联系邮箱，请刷新后查看。",
    "emailRequired": "请先在个人空间绑定联系邮箱。",
    "friendSelf": "不能添加自己为好友。",
    "friendMissing": "未找到可添加的账号，请核对完整邮箱。",
    "alreadyColleague": "对方已在企业通讯录中，请直接选择同事发消息。",
    "alreadyFriends": "你们已经是好友了。",
    "friendIncoming": "对方已经发来好友申请，请直接处理。",
    "friendSent": "已发送好友申请，请等待对方同意。",
    "friendLimit": "待处理的好友申请已达上限，请稍后再试。",
    "friendGone": "这条好友申请已失效，请刷新通讯录。",
    "chatGone": "你已不在该会话中，或会话已结束。",
    "notContact": "只能选择当前通讯录内的联系人，请刷新后重试。",
    "chatLimit": "达到试用上限，每群最多 50 人，每人最多 150 个会话、100 位好友。",
    "duplicateMember": "该成员已在群中，请刷新后重试。",
    "groupMinimum": "建群至少需要 3 人，请选择至少两位不同的联系人。",
    "chatFile": "附件无效或未上传完整，请重新选择文件。单个附件上限 32 MiB。",
    "chatText": "请输入 1 到 1000 字的消息。",
    "expired": "登录已过期或成员已被移除，请重新登录或切换账号。",
    "invite": "企业邀请码已失效、被撤销或已使用。",
    "login": "邮箱或密码不正确，或账号不可用。请尝试验证码登录。",
    "savedLogin": "无法使用已保存的密码，请重新输入或用验证码登录。",
    "forgetLogin": "未能完全清除本机凭据，请检查系统凭据存储权限。",
    "passwordInvalid": "密码需为 8 至 128 个字符，不能全为空格。",
    "passwordLimit": "密码尝试次数过多，请用验证码登录或 15 分钟后再试。",
    "sameEmail": "新邮箱不能与当前邮箱相同。",
    "emailLoginRequired": "请升级客户端并使用邮箱登录。",
    "peer": "双方须使用同一家企业的不同在职账号。",
    "duplicate": "该企业已有同名成员，请使用不同的工作显示名。",
    "role": "当前账号无此管理权限。",
    "name": "请检查名称的长度与格式。",
    "exists": "这个邮箱已绑定其他账号，请检查地址或使用原账号登录。",
    "limit": "已达到试用人数或待用邀请上限。",
    "members": "请先移除其他成员。",
    "network": "暂时无法核验账号。请检查网络后重试。",
    "invalid": "请检查邮箱、验证码或邀请码。",
    "changed": "身份已切换，请刷新后再操作。",
    "locked": "当前空间已锁定，请切换账号或重新登录。",
    "bound": "项目授权已变化，请刷新后重新选择。",
}


class AccountError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(MESSAGES.get(code, "账号服务暂时不可用，请稍后重试。"))


def require(ok, code="invalid"):
    if not ok:
        raise AccountError(code)


# The native bridge and background sync readers run on distinct threads.
# A warm connection is never shared across threads, hosts or login sessions.
_chat_http = threading.local()


def request(action, **fields):
    import certifi

    config = cloud_link.settings()
    url = json.loads(Path(__file__).with_name("endpoint.json").read_bytes())["url"]
    m = re.fullmatch(r"https://([a-z0-9.-]+)/v1/account", url)
    from host_platform import REGION
    import pt_gateway
    require(m and m[1] == REGION["account"], "network")
    chat = action in ("im_send", "im_sync", "im_helper_find")
    session_key = hash((m[1], config["ticket"], fields.get("token"))) if chat else None
    warm = getattr(_chat_http, "idle", None) if chat else None
    if warm:
        _chat_http.idle = None
        host, session, expires, previous, context = warm
        if host != m[1] or session != session_key or expires <= time.monotonic():
            previous.close()
            warm = None
    if warm:
        ctx = context
    else:
        ctx = ssl.create_default_context(cafile=certifi.where())
        ctx.load_default_certs()
    if action in (
        "check",
        "login",
        "join",
        "register",
        "create",
        "openSpace",
        "addSpace",
    ):
        fields["includeSpaces"] = True
        fields["singleLogin"] = True
    payload = json.dumps(
        dict(action=action, **fields), ensure_ascii=not (action.startswith("skill_") or action in ("im_twin_sync","im_offline_set","im_offline_part","resource_publish"))
    ).encode()
    headers = {
        **pt_gateway.headers(ctx, config["ticket"]),
        "Content-Type": "application/json",
    }
    for attempt in range(2):
        reuse = bool(warm) and attempt == 0
        conn = previous if reuse else http.client.HTTPSConnection(
            m[1],
            timeout=25 if action in ("im_file_put", "im_file_get", "im_offline_part","im_free", "emailCode", "register", "login", "changePassword", "bindEmail", "join", "create") or action.startswith(("skill_", "backup_")) else 5,
            context=ctx,
        )
        sent = False
        try:
            if not reuse:
                conn.connect()
            # Only retry a mutation if TLS failed before transmitting anything.
            sent = True
            conn.request("POST", "/v1/account", payload, headers)
            res = conn.getresponse()
            data = json.loads(
                res.read(
                    12582912
                    if action.startswith("skill_") or action in ("purchaseRules","backup_get","backup_auto_get")
                    else 1500000
                    if action in ("im_sync", "im_twin_sync", "im_file_get")
                    else 65536
                )
            )
            if res.status != 200 or "error" in data:
                raise AccountError(data.get("error", "network"))
            if chat and not res.will_close and res.isclosed() and conn.sock is not None:
                _chat_http.idle = (m[1], session_key, time.monotonic() + 20, conn, ctx)
                conn = None
            return data
        except (OSError, ValueError, http.client.HTTPException) as exc:
            if (
                attempt
                or isinstance(exc, ssl.SSLCertVerificationError)
                or (sent and action not in ("check", "members", "im_sync", "im_send", "im_helper_find"))
            ):
                raise AccountError("network") from exc
            if not reuse:
                time.sleep(0.35)
        finally:
            if conn is not None:
                conn.close()


def clear_chat_followup(home, cid):
    # A human message doesn't capture twin memory. Usually there isn't even
    # a follow-up to clear. Avoid opening/migrating a Store and taking a
    # writer lock for every message.
    path = home / "memory.sqlite3"
    if not path.is_file():
        return
    with closing(sqlite3.connect(path.as_uri() + "?mode=rw", uri=True, timeout=0.3)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mind_followup'").fetchone():
            return
        current = db.execute("SELECT stamp FROM mind_followup WHERE cid=?", (cid,)).fetchone()
        if current:
            with db:
                db.execute("PRAGMA secure_delete=ON")
                db.execute("DELETE FROM mind_followup WHERE cid=? AND stamp=?", (cid, current[0]))


def stamp():
    return int(time.time())


def folder(base, uid):
    require(re.fullmatch("[a-f0-9]{32}", uid))
    return base / "Spaces" / uid


def route(base, req):
    path = base / "accounts.sqlite3"
    require(path.exists(), "locked")
    with closing(
        sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=5)
    ) as db:
        row = db.execute(
            "SELECT uid,epoch,until_at FROM active WHERE singleton=1"
        ).fetchone()
    require(row, "locked")
    uid, epoch, until = row
    require(uid not in ("trial", SIGNED_OUT), "locked")
    require(
        req.get("space") == epoch or (not req.get("space") and req.get("op") == "tick"),
        "changed",
    )
    require(until > stamp(), "locked")
    if req.get("shared") is True:
        import account_library

        return account_library.path(base, (uid, epoch)), (uid, epoch)
    return folder(base, uid), (uid, epoch)


def setup_sources(store, base, identity):
    if not identity:
        return
    store.identity = identity
    store.shared = store.folder.parent == base / "Shared"
    store.binding_uid = identity[0]
    if store.shared:
        import account_library

        require(store.folder == account_library.path(base, identity), "identity")
        store.binding_uid = "shared:" + store.folder.name
        store.db.executescript(account_library.SCHEMA)
    store.db.execute("ATTACH DATABASE ? AS registry", (str(base / "accounts.sqlite3"),))
    # Another destination's selection never authorizes this one. Previously
    # hidden projects remain available, but require an explicit choice in setup.
    store.manual_sources = {
        row[0] for row in store.db.execute(
            """SELECT sid FROM registry.binding WHERE uid<>?
               UNION SELECT sid FROM registry.enterprise_origin""",
            (store.binding_uid,),
        )
    }


def bind_sources(store, ids):
    if not getattr(store, "identity", None):
        return
    uid, epoch = store.identity
    db = store.db
    db.execute("BEGIN IMMEDIATE")
    require(
        db.execute(
            "SELECT 1 FROM registry.active WHERE uid=? AND epoch=? AND until_at>?",
            (uid, epoch, stamp()),
        ).fetchone(),
        "changed",
    )
    write_bindings(store, ids, replace=True)


def write_bindings(store, ids, *, replace=False):
    """Caller holds an immediate transaction and has checked the active space."""
    db = store.db
    active_uid = store.identity[0]
    uid = store.binding_uid
    corporate = db.execute(
        "SELECT 1 FROM registry.profiles WHERE uid=? AND json_extract(profile,'$.tenant') IS NOT NULL",
        (active_uid,),
    ).fetchone()
    # This is a hint for initial selection only. Import policy is checked
    # separately against the actual AI account in source_policy.validate.
    if corporate and not store.shared:
        db.executemany(
            "INSERT OR IGNORE INTO registry.enterprise_origin VALUES(?)",
            ((sid,) for sid in ids),
        )
    if replace:
        db.execute("DELETE FROM registry.binding WHERE uid=?", (uid,))
    db.executemany(
        "INSERT INTO registry.binding(sid,uid) VALUES(?,?) ON CONFLICT(uid,sid) DO NOTHING",
        ((sid, uid) for sid in set(ids)),
    )


def setup_bindings(db):
    # Rebuild the two single-owner tables in one transaction. Keep column
    # order for the desktop helpers that append browser, hook and skill rows.
    db.execute("BEGIN IMMEDIATE")
    keys = [r[1] for r in db.execute("PRAGMA table_info(binding)") if r[5]]
    if keys == ["sid"]:
        db.execute("ALTER TABLE binding RENAME TO old_binding")
    db.execute("""CREATE TABLE IF NOT EXISTS binding(
        sid TEXT NOT NULL, uid TEXT NOT NULL, PRIMARY KEY(uid,sid))""")
    if keys == ["sid"]:
        db.execute("INSERT INTO binding(sid,uid) SELECT sid,uid FROM old_binding")
        db.execute("DROP TABLE old_binding")
    keys = [r[1] for r in db.execute("PRAGMA table_info(skill_sources)") if r[5]]
    if keys == ["tool"]:
        db.execute("ALTER TABLE skill_sources RENAME TO old_skill_sources")
    db.execute("""CREATE TABLE IF NOT EXISTS skill_sources(
        tool TEXT NOT NULL, uid TEXT NOT NULL, owner TEXT NOT NULL, note TEXT NOT NULL,
        PRIMARY KEY(uid,tool))""")
    if keys == ["tool"]:
        db.execute("INSERT INTO skill_sources SELECT * FROM old_skill_sources")
        db.execute("DROP TABLE old_skill_sources")
        # Old scans claimed every user-level folder they saw. Preserve the
        # old scope until a new selection is confirmed. Project IDs are separate.
        db.execute("""UPDATE skill_origin SET tenant='legacy:' || tenant
            WHERE folder LIKE 'app:%' AND (tenant LIKE 'work:%' OR tenant LIKE 'personal:%')""")


class Accounts:
    def __init__(self, base, transport=request, keys=vault):
        self.base = base
        base.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.path = base / "accounts.sqlite3"
        self.transport = transport
        self.enforce_purchase = transport is request
        self.keys = keys
        self.tokens = {}
        self._library_reads = {}
        self._im_reads = {}
        self._im_revision = 0
        self._resource_lists = {}
        self._resource_checks = {}
        self._resource_leases = {}
        self._preview = None
        self._guide_models = None
        self.related = set()
        self.error = ""
        self.next_check = 0
        self.peer_blocked = False
        self.unread = 0
        self.friend_pending = 0
        self.skill_pending = 0
        self.has_job = False
        self.agent_error = ""
        self.agent_cid = ""
        self.reply_model_issue = None
        self.warn = ""
        with closing(self.db()) as db, db:
            db.executescript("""
              CREATE TABLE IF NOT EXISTS login_map(uid TEXT PRIMARY KEY, root TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS profiles(uid TEXT PRIMARY KEY, profile TEXT NOT NULL, wrapped BLOB);
              CREATE TABLE IF NOT EXISTS saved_login(singleton INTEGER PRIMARY KEY CHECK(singleton=1),uid TEXT NOT NULL,email TEXT NOT NULL,slot TEXT NOT NULL,wrapped BLOB NOT NULL);
              CREATE TABLE IF NOT EXISTS active(singleton INTEGER PRIMARY KEY CHECK(singleton=1),uid TEXT,epoch TEXT,until_at INTEGER);
              CREATE TABLE IF NOT EXISTS skill_origin(folder TEXT PRIMARY KEY,tenant TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS guide_twin(uid TEXT PRIMARY KEY);
              CREATE TABLE IF NOT EXISTS guide_edit(uid TEXT PRIMARY KEY, target TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS guide_pending(uid TEXT PRIMARY KEY, items TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS guide_route(uid TEXT PRIMARY KEY, items TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS guide_models(uid TEXT PRIMARY KEY, items TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS guide_clients(uid TEXT PRIMARY KEY, items TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS guide_source(uid TEXT PRIMARY KEY,tool TEXT NOT NULL,stamp TEXT NOT NULL,skill TEXT NOT NULL, label TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS enterprise_origin(sid TEXT PRIMARY KEY);
            """)
            setup_bindings(db)
            db.execute("""INSERT OR IGNORE INTO enterprise_origin
                SELECT b.sid FROM binding b JOIN profiles p ON p.uid=b.uid
                WHERE json_extract(p.profile,'$.tenant') IS NOT NULL""")
            # Only migrate profiles known before setup was introduced. New
            # spaces get a separate guide even on a shared workstation.
            if not db.execute(
                "SELECT 1 FROM sqlite_master WHERE name='first_run' AND type='table'"
            ).fetchone():
                db.execute(
                    "CREATE TABLE first_run(uid TEXT PRIMARY KEY, stage INTEGER NOT NULL, connection TEXT NOT NULL, shared INTEGER NOT NULL)"
                )
                db.execute("INSERT INTO first_run SELECT uid,5,'',0 FROM profiles")
            # Never resume a legacy guest session or reserve its project directories.
            db.execute(
                "INSERT OR IGNORE INTO active VALUES(1,?,?,0)",
                (SIGNED_OUT, secrets.token_hex(12)),
            )
            db.execute(
                "UPDATE active SET uid=?,epoch=? WHERE uid='trial'",
                (SIGNED_OUT, secrets.token_hex(12)),
            )
            db.execute("DELETE FROM binding WHERE uid='trial'")
            db.execute("DELETE FROM skill_sources WHERE uid='trial'")
            self.uid, self.epoch = db.execute("SELECT uid,epoch FROM active").fetchone()
            db.execute("UPDATE active SET until_at=0")
            self.roots = dict(db.execute("SELECT uid,root FROM login_map"))
            self.profiles = {
                k: json.loads(p)
                for k, p in db.execute("SELECT uid,profile FROM profiles")
            }
        self.until = 0
        self.refresh(force=True)

    def db(self):
        return sqlite3.connect(self.path, timeout=6)

    def saved_login(self):
        with closing(self.db()) as db:
            return db.execute("SELECT uid,email,slot,wrapped FROM saved_login").fetchone()

    def clear_login(self, uid=None):
        with closing(self.db()) as db, db:
            row = db.execute("SELECT uid,slot FROM saved_login").fetchone()
            if not row or (uid is not None and row[0] != uid):
                return
            if re.fullmatch(r"login-[a-f0-9]{32}", row[1]):
                try:
                    self.keys.forget(row[1])
                except Exception as exc:
                    raise AccountError("forgetLogin") from exc
            db.execute("DELETE FROM saved_login")

    def save_login(self, uid, email, password):
        # Separate from revocable device sessions, which are deleted on logout.
        slot = "login-" + secrets.token_hex(16)
        value = json.dumps([email, password])
        wrapped = self.keys.save(slot, value)
        try:
            require(wrapped, "savedLogin")
            self.clear_login()
            with closing(self.db()) as db, db:
                db.execute("INSERT INTO saved_login VALUES(1,?,?,?,?)", (uid, email, slot, wrapped))
        except Exception:
            self.keys.forget(slot)
            raise

    def saved_password(self, email):
        row = self.saved_login()
        require(
            row and self.uid == SIGNED_OUT and row[1] == email
            and re.fullmatch(r"login-[a-f0-9]{32}", row[2]),
            "savedLogin",
        )
        try:
            owner, password = json.loads(self.keys.get(row[2], row[3]))
        except Exception as exc:
            raise AccountError("savedLogin") from exc
        require(owner == email and isinstance(password, str) and password, "savedLogin")
        return password

    @property
    def current(self):
        return self.profiles.get(self.uid)

    @property
    def usable(self):
        return bool(self.current) and self.until > stamp()

    def session(self, uid):
        require(uid in self.profiles, "expired")
        if uid not in self.tokens:
            with closing(self.db()) as db:
                row = db.execute(
                    "SELECT wrapped FROM profiles WHERE uid=?", (uid,)
                ).fetchone()
            try:
                self.tokens[uid] = self.keys.get(uid, row[0])
            except Exception as exc:
                raise AccountError("locked") from exc
        require(self.tokens[uid], "expired")
        return self.tokens[uid]

    def remote(self, op, **fields):
        if op in ("check", "im_sync", "im_send", "im_presence", "im_offline_set"):
            import offline_reply
            fields.update(offline_reply.presence(self))
            if fields.get("byAccount"):
                fields["offlineCapable"] = True
        return self.transport(op, token=self.session(self.uid), **fields)

    def directory(self, data):
        root = data.get("loginId")
        if not root:
            return
        entries = {x["id"]: x for x in data["spaceProfiles"]}
        uid = data["profile"]["id"]
        require(
            uid in entries
            and root in entries
            and set(entries) == {uid, *data["spaces"]},
            "identity",
        )
        with closing(self.db()) as db, db:
            for ident, profile in entries.items():
                if self.profiles.get(ident) != profile or self.roots.get(ident) != root:
                    db.execute(
                        "INSERT INTO profiles VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET profile=excluded.profile",
                        (ident, json.dumps(profile), b""),
                    )
                    db.execute(
                        "INSERT OR REPLACE INTO login_map VALUES(?,?)", (ident, root)
                    )
                self.profiles[ident] = profile
                self.roots[ident] = root

    def open_space(self, root, uid, *, in_guide=False):
        if uid == root:
            data = self.transport("check", token=self.session(root))
            require(data["profile"]["id"] == root, "identity")
            self.directory(data)
            self.activate(root, data.get("spaces", []), in_guide=in_guide, expires=data.get("expires"))
            return
        params = {"uid": uid, "token": self.session(root)}
        if uid in self.profiles:
            try:
                params["previous"] = self.session(uid)
            except AccountError:
                pass
        data = self.transport("openSpace", **params)
        require(
            data.get("loginId") == root and data["profile"]["id"] == uid, "identity"
        )
        self.remember(data, in_guide=in_guide)

    def recover_space(self):
        # Upgrade an existing installation only with proof from the personal
        # session and an exact membership ID from the server. No name matching.
        if not self.current or not self.current.get("tenant"):
            return False
        known = self.roots.get(self.uid)
        candidates = (
            [known]
            if known
            else [i for i, p in self.profiles.items() if p["role"] == "personal"]
        )
        for root in candidates:
            try:
                data = self.transport("check", token=self.session(root))
                if data.get("loginId") != root or data["profile"]["id"] != root:
                    continue
                if self.uid in data["spaces"]:
                    self.open_space(root, self.uid)
                elif known:
                    self.directory(data)
                    self.activate(root, data["spaces"])
                else:
                    continue
                return True
            except AccountError:
                continue
        return False

    def remember(self, data, *, in_guide=False):
        self.directory(data)
        p = data["profile"]
        uid = p["id"]
        folder(self.base, uid)
        self.tokens[uid] = data["token"]
        self.warn = ""
        try:
            wrapped = self.keys.save(uid, data["token"])
        except Exception:
            wrapped = b""
            self.warn = (
                "系统凭据服务不可用，本次登录只在当前进程内有效。下次请使用邮箱登录。"
            )
        with closing(self.db()) as db, db:
            db.execute(
                "INSERT OR REPLACE INTO profiles VALUES(?,?,?)",
                (uid, json.dumps(p), wrapped),
            )
        self.profiles[uid] = p
        self.activate(uid, data.get("spaces", []), in_guide=in_guide, expires=data.get("expires"))

    def visible_ids(self):
        # The same OS user may have signed in as multiple people. Only an
        # authenticated directory response can associate separate identities.
        if self.uid == SIGNED_OUT:
            return set()
        return {self.uid} | (self.related if self.usable else set())

    def _clear_preview(self):
        if self._preview:
            self._preview.cancel()
            self._preview = None

    def activate(self, uid, spaces=(), *, in_guide=False, lease=None, expires=None):
        self._clear_preview()
        require(uid == SIGNED_OUT or uid in self.profiles, "identity")
        # A multi-app guide may traverse several spaces under the same login.
        if not in_guide:
            self._clear_model_preview()
        self.shared_report = None
        self.mcp_report = None
        for key, job in self._library_reads.values():
            if key[2] != "skill_list":
                job.cancel()
        self._resource_lists = {}
        self._resource_checks = {}
        self._library_reads.clear()
        self._resource_leases = {}
        self.related = set(spaces)
        self.uid = uid
        self._message_key = None
        for _, future, _ in self._im_reads.values():
            future.cancel()
        self._im_reads.clear()
        self.epoch = secrets.token_hex(12)
        self.until = stamp() + 75 if uid != SIGNED_OUT else 0
        if expires is not None:
            self.until = min(self.until, expires)
        self.error = ""
        self.next_check = stamp() + 35
        if lease:
            self.until, self.next_check = lease
        self.peer_blocked = False
        self.unread = 0
        self.friend_pending = 0
        self.skill_pending = 0
        self.has_job = False
        self.agent_error = ""
        self.agent_cid = ""
        self.reply_model_issue = None
        with closing(self.db()) as db, db:
            db.execute(
                "UPDATE active SET uid=?,epoch=?,until_at=?",
                (uid, self.epoch, self.until),
            )

    def switch_resource(self, root, uid):
        # Re-enter only an already verified session, within its original
        # heartbeat interval. Never renew either deadline by switching tabs.
        lists = self._resource_lists
        checks = self._resource_checks.copy()
        leases = self._resource_leases.copy()
        now = stamp()
        if self.error or not self.usable:
            leases, checks, lists = {}, {}, {}
        elif self.uid in self.tokens:
            leases[self.uid] = (self.until, self.next_check, self.current.copy())
        # Accept a completed check only for the exact session and unchanged
        # directory. Neither a pending job nor a failed check extends access.
        if uid in checks and checks[uid][2].done():
            started, token, job = checks.pop(uid)
            try:
                data = job.result()
                require(
                    token == self.tokens.get(uid) and data.get("loginId") == root
                    and data["profile"] == self.profiles[uid]
                    and {uid, *data["spaces"]} == self.visible_ids()
                    and {p["id"]: p for p in data["spaceProfiles"]}
                    == {k: self.profiles[k] for k in self.visible_ids()},
                    "changed",
                )
                leases[uid] = (min(started + 75, data["expires"]), started + 35, data["profile"])
            except (AccountError, KeyError, TypeError, ValueError, OSError):
                leases.pop(uid, None)
                lists.pop(uid, None)
        saved = leases.get(uid)
        if (saved and min(saved[:2]) > now and uid in self.tokens
                and saved[2] == self.profiles[uid]):
            self.activate(uid, self.visible_ids() - {uid}, lease=saved[:2])
        else:
            self._resource_leases.clear()
            self._resource_checks.clear()
            checks.pop(uid, None)
            self.open_space(root, uid)
        # Only this explicit same-login switch can carry list metadata.
        # Activation still discards all tickets and rotates the space epoch.
        if self.usable and self.roots.get(self.uid) == root:
            self._resource_lists = {k: v for k, v in lists.items() if k in self.visible_ids()}
            self._resource_checks = {k: v for k, v in checks.items() if k in self.visible_ids()}
        self._resource_leases = {
            k: value for k, value in leases.items()
            if k in self.visible_ids() and self.roots.get(k) == root
            and self.profiles[k] == value[2] and min(value[:2]) > stamp()
        }

    def forget(self, uid):
        import feed
        from local import Store

        space = Store(folder(self.base, uid))
        with closing(space.db), space.db:
            feed.forget(space)
            space.db.execute("DELETE FROM prefs WHERE k='askGrant'")
            import skill_sources

            setup_sources(space, self.base, (uid, self.epoch))
            skill_sources.clear(space)
            import mcp_library

            mcp_library.forget(space)
        im_cache.forget(self, uid)
        self.tokens.pop(uid, None)
        with closing(self.db()) as db, db:
            db.execute("DELETE FROM profiles WHERE uid=?", (uid,))
            db.execute("DELETE FROM login_map WHERE uid=?", (uid,))
        self.roots.pop(uid, None)
        self.profiles.pop(uid, None)
        try:
            self.keys.forget(uid)
        except Exception:
            pass
        if self.uid == uid:
            self.activate(SIGNED_OUT)

    def refresh(self, peer=None, force=False, *, reply=None):
        if self.uid == SIGNED_OUT or (not force and self.next_check > stamp()):
            return
        try:
            if isinstance(reply, AccountError):
                raise reply
            data = self.remote("check", peer=peer) if reply is None else reply
            p = data["profile"]
            require(p["id"] == self.uid, "expired")
            self.directory(data)
            self.profiles[self.uid] = p
            self.related = set(data.get("spaces", []))
            self.has_job = bool(data.get("job"))
            self.unread = data.get("unread", 0)
            self.friend_pending = data.get("friendPending", 0)
            self.skill_pending = data.get("skillPending", 0)
            self.peer_blocked = bool(peer and not data.get("peerActive"))
            self.until = min(stamp() + 75, data["expires"])
            self.error = ""
            self.next_check = stamp() + 35
        except AccountError as e:
            self._resource_leases.clear()
            self._resource_checks.clear()
            self._resource_lists.clear()
            if e.code == "expired" and self.recover_space():
                return
            self.error = str(e)
            if e.code != "network":
                self.until = 0
            self.next_check = stamp() + 15
        with closing(self.db()) as db, db:
            db.execute(
                "UPDATE active SET until_at=? WHERE epoch=?", (self.until, self.epoch)
            )
            if self.current:
                db.execute(
                    "UPDATE profiles SET profile=? WHERE uid=?",
                    (json.dumps(self.current), self.uid),
                )

    def _clear_model_preview(self):
        if self._guide_models is not None:
            self._guide_models.cancel()
            self._guide_models = None

    def _guide_clients(self, selections):
        from concurrent.futures import ThreadPoolExecutor
        import source_policy

        rows = [r for r in selections if r["tool"] in engine.GUIDE_TOOLS]
        if len(rows) < 2:
            return [c for row in rows if (c := self._guide_client(row))]
        with ThreadPoolExecutor(max_workers=4) as pool:
            # Only the CLI probes run in parallel. Update guide state on this thread.
            return [self._prime_client(c) for c in pool.map(source_policy.model_client, rows) if c]

    def _guide_client(self, selection):
        import source_policy

        return Accounts._prime_client(self, source_policy.model_client(selection))

    def _prime_client(self, client):
        import guide_preview
        if client and "models" in client:
            if self._guide_models is None:
                self._guide_models = guide_preview.ModelPreview()
            # Keep the guide database limited to account references.
            self._guide_models.prime(client, client.pop("models"))
        return client

    def guide_models(self, raw, *, preload=False, retry_empty=False):
        import guide_preview

        # Client owners and space restrictions always come from verified sources.
        clients = [c for c in json.loads(raw) if not c["space"] or c["space"] == self.uid]
        if self._guide_models is None:
            self._guide_models = guide_preview.ModelPreview()
        self._guide_models.prepare(clients, retry_empty=retry_empty)
        return [] if preload else self._guide_models.read(clients)

    def edit_target(self, ref, *, preview=None):
        """Only store a revision and local import references, never credentials or notes."""
        import account_library, mcp_library, skill_pack, source_policy, twins

        require(isinstance(ref, dict), "changed")
        home = folder(self.base, self.uid)
        with closing(
            sqlite3.connect((home / "memory.sqlite3").as_uri() + "?mode=ro", uri=True)
        ) as db:
            row = db.execute("SELECT v FROM prefs WHERE k=?", (twins.KEY,)).fetchone()
            items = json.loads(row[0])["items"] if row else [twins.DEFAULT]
            item = next((x for x in items if x["id"] == ref.get("id")), None)
            require(item and item["rev"] == ref.get("rev"), "changed")
        target = dict(id=item["id"], rev=item["rev"])
        if preview is not None and item.get("imports"):
            import guide_preview

            # Return names only to this editor. Don't persist them in guide_edit.
            preview["savedImports"] = guide_preview.saved_imports(self, item)
        if "imports" in item:
            return dict(target, imports=item["imports"])

        # Older profiles didn't keep a per-app route. Recover connected source
        # names from this login only, preferring this space when both have it.
        apps = {}
        locations = [(home, self.uid, False)]
        if any(
            p.get("role") == "personal"
            for uid, p in self.profiles.items()
            if uid in self.visible_ids()
        ):
            library = account_library.path(self.base, (self.uid, self.epoch))
            locations.append((library, "shared:" + library.name, True))
        clients = {v: k for k, v in mcp_library.CLIENTS.items()}
        for directory, uid, shared in locations:
            path = directory / "memory.sqlite3"
            if not path.is_file():
                continue
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
                names = {
                    x[0]
                    for x in db.execute(
                        "SELECT name FROM sqlite_master WHERE type='table'"
                    )
                }
                if "scope" in names:
                    for (tool,) in db.execute(
                        "SELECT DISTINCT tool FROM scope ORDER BY tool"
                    ):
                        apps.setdefault(tool, shared)
                if "skill_project" in names and db.execute("SELECT 1 FROM skill_project LIMIT 1").fetchone():
                    apps.setdefault("Codex", shared)
                if "plugin_grant" in names:
                    for (client,) in db.execute(
                        "SELECT DISTINCT client FROM plugin_grant ORDER BY client"
                    ):
                        if client in clients:
                            apps.setdefault(clients[client], shared)
            with closing(self.db()) as db:
                for (key,) in db.execute(
                    "SELECT tool FROM skill_sources WHERE uid=? ORDER BY tool", (uid,)
                ):
                    if key in skill_pack.SOURCES:
                        tool = skill_pack.SOURCES[key][0]
                        apps.setdefault(source_policy.ALIASES.get(tool, tool), shared)
        return dict(
            target,
            imports=[dict(tool=k, shared=v) for k, v in apps.items()],
            legacy=True,
        )

    def guide(self, *, include_models=True):
        if not self.current or not self.usable:
            return None
        with closing(self.db()) as db:
            row = db.execute(
                "SELECT stage,connection,shared FROM first_run WHERE uid=?", (self.uid,)
            ).fetchone()
            adding = bool(
                db.execute(
                    "SELECT 1 FROM guide_twin WHERE uid=?", (self.uid,)
                ).fetchone()
            )
            edit = db.execute(
                "SELECT target FROM guide_edit WHERE uid=?", (self.uid,)
            ).fetchone()
            ordered = db.execute(
                "SELECT items FROM guide_models WHERE uid=?", (self.uid,)
            ).fetchone()
            picked = db.execute(
                "SELECT tool,stamp,skill,label FROM guide_source WHERE uid=?",
                (self.uid,),
            ).fetchone()
            remaining = db.execute(
                "SELECT items FROM guide_pending WHERE uid=?", (self.uid,)
            ).fetchone()
            route = db.execute(
                "SELECT items FROM guide_route WHERE uid=?", (self.uid,)
            ).fetchone()
            stage, connection, shared = row or (0, "", 0)
            pending = json.loads(remaining[0]) if remaining else []
            route = json.loads(route[0]) if route else []
            # A resumed guide may have only a legacy pending queue.
            last_source = (
                stage == 1
                and picked
                and not pending
                and (not route or route[-1]["stamp"] == picked[1])
            )
            clients = None
            if include_models and (stage == 2 or last_source):
                clients = db.execute(
                    "SELECT items FROM guide_clients WHERE uid=?", (self.uid,)
                ).fetchone()
        available = []
        if clients:
            available = self.guide_models(clients[0], preload=stage == 1)
        elif include_models and stage == 5:
            self._clear_model_preview()
        selection = (
            dict(zip(("tool", "stamp", "skill", "label"), picked)) if picked else None
        )
        if stage == 1 and selection:
            import mcp_library, skill_pack, source_policy

            # Refresh supported imports even when resuming an older guide.
            selection["skill"] = next(
                (
                    k
                    for k, (name, _) in skill_pack.SOURCES.items()
                    if source_policy.ALIASES.get(name, name) == selection["tool"]
                ),
                "",
            )
            selection["mcp"] = mcp_library.CLIENTS.get(selection["tool"], "")
        if stage == 1 and not selection:
            stage = 0
        return (
            {
                "stage": stage,
                "creatingTwin": adding,
                "editingTwin": json.loads(edit[0]) if edit and adding else None,
                "connection": connection,
                "order": json.loads(ordered[0])
                if ordered
                else ([connection] if connection else []),
                "shared": bool(shared),
                "source": selection,
                "pending": pending,
                "route": route,
                "clients": available,
            }
            if stage < 5
            else None
        )

    def snapshot(self):
        visible = self.visible_ids()
        saved = self.saved_login() if self.uid == SIGNED_OUT else None
        return {
            "savedEmail": saved[1] if saved else "",
            "signedOut": self.uid == SIGNED_OUT,
            "guide": self.guide(),
            "active": self.uid,
            "loginId": self.roots.get(self.uid),
            "unread": self.unread,
            "friendPending": self.friend_pending,
            "localChatHistory": True,
            "chatPush": self.usable and getattr(self, "chat_push_epoch", None) == self.epoch,
            "skillPending": self.skill_pending,
            "space": self.epoch,
            "profiles": [p for uid, p in self.profiles.items() if uid in visible],
            "locked": not self.usable,
            "problem": self.error or self.warn,
        }

    def helper_profiles(self):
        import helper_expertise
        cards = self.remote("im_helper_list")
        helper_expertise.schedule(self, cards["items"])
        return cards

    def handle(self, r):
        op = r.get("command")
        if op == "status":
            return self.snapshot()
        require(r.get("space") == self.epoch, "changed")
        extra = {}
        cloud = None
        if op in ("findHelper", "im_helper_set", "im_helper_list", "im_helper_request"):
            require(self.current and self.usable, "locked")
            if op == "findHelper":
                import assist
                extra = assist.find_helper(self, r)
            elif op == "im_helper_list":
                extra = self.helper_profiles()
            elif op == "im_helper_request":
                require(r.get("confirmed") is True)
                extra = self.remote(op, helperCode=r["code"], confirmed=True)
            else:
                from local import Store
                require(r.get("confirmed") is True and type(r["enable"]) is bool)
                store = Store(folder(self.base,self.uid))
                with closing(store.db):
                    twin = twins.resolve(store,r["twin"])
                    extra = self.remote(op,twin=twin["id"],name=twin["name"],topics=r.get("topics",""),
                                        confirmed=True,enable=r["enable"])
                    if r["enable"] and extra.get("code"):
                        import helper_expertise
                        helper_expertise.schedule(self, [dict(twin=twin["id"],name=twin["name"],
                                                              code=extra["code"],auto=extra["auto"])])
            return {"result":extra}
        if op in ("im_file_put", "im_file_get", "im_file_private"):
            require(self.current and self.usable, "locked")
            fields = {k: r[k] for k in ("cid", "twinId", "attachment", "part") if k in r}
            if op == "im_file_put":
                fields.update(data=r["data"], name=r["name"], size=r["size"])
            if op == "im_file_private":
                from local import Store
                store = Store(folder(self.base, self.uid))
                with closing(store.db):
                    twin = twins.resolve(store, r["twin"])
                    require(twin["id"] == fields.get("twinId"), "changed")
                    fields.update(twinName=twin["name"], body=r["body"])
            return {"result": self.remote(op, byAccount=True, **fields)}
        if op == "im_local":
            require(self.usable and r.get("byAccount") is True, "locked")
            page = im_cache.local_page(self, r.get("cid"), r.get("before"), r.get("start"))
            return dict(self.snapshot(), result=page)
        if op == "resource_prepare":
            import account_library

            require(self.usable, "locked")
            account_library.prepare(self)
            return {"result": {}}
        if op in ("skill_publish", "skill_decide", "skill_apply", "library_receive", "library_share", "library_apply"):
            self._resource_lists.clear()
        if r.get("background") is True and op in ("library_inbox", "library_read", "skill_list"):
            import account_library

            ticket, cloud = account_library.background_read(self, r)
            if ticket:
                return {"result": {"pendingResource": ticket}}
            if cloud is None:
                return {"result": {}}
        if op == "forgetLogin":
            require(self.uid == SIGNED_OUT, "locked")
            self.clear_login()
            return self.snapshot()
        if self.uid == SIGNED_OUT:
            require(op in ("login", "register", "create", "join", "emailCode"), "locked")
        if op in ("emailCode", "login", "register", "create", "join"):
            require("key" not in r, "emailLoginRequired")
        if op == "emailCode":
            purpose = r.get("purpose")
            target = {"purpose": purpose}
            if purpose not in ("login", "register"):
                root = self.roots.get(self.uid, self.uid)
                require(self.usable and root in self.visible_ids(), "locked")
                target["token"] = self.session(root)
            data = self.transport(op, email=r.get("email"), **target)
            require(data.get("emailChallenge"), "emailDelivery")
            extra = {"emailChallenge": data["emailChallenge"]}
        elif op in ("register", "create", "login", "join"):
            attach = op in ("create", "join") and r.get("useAccount") is True
            if attach:
                root = self.roots.get(self.uid)
                require(
                    self.usable
                    and root in self.visible_ids()
                    and self.profiles[root]["role"] == "personal",
                    "identity",
                )
                payload = {"token": self.session(root), "mode": op}
            else:
                payload = {"email": r.get("email")}
                if op == "login" and r.get("useSaved") is True:
                    payload["password"] = self.saved_password(payload["email"])
                elif op == "login" and "password" in r:
                    payload["password"] = r["password"]
                else:
                    payload.update(emailChallenge=r.get("emailChallenge"), emailCode=r.get("emailCode"))
            if op != "login":
                payload["name"] = r.get("name")
            if op == "create":
                payload["company"] = r.get("company")
            if op == "join":
                code = r.get("code", "").strip()
                require(re.fullmatch("ORG1-[a-f0-9]{64}", code), "invite")
                payload["code"] = code[5:]
            data = self.transport("addSpace" if attach else op, **payload)
            uid = data["profile"]["id"]
            if data.get("initialPassword"):
                extra["initialPassword"] = data["initialPassword"]
            if op == "login" and uid in self.profiles:
                # Re-authentication is separate from sharing consent. A second
                # computer cannot inherit replies by authenticating the same account.
                try:
                    previous = self.session(uid)
                except AccountError:
                    previous = None
                if previous and previous != data["token"]:
                    self.transport("resume", token=data["token"], previous=previous)
            if attach:
                require(data.get("loginId") == root and uid == root, "identity")
                self.directory(data)
            else:
                self.remember(data)
            if op == "login" and "password" in payload and r.get("useSaved") is not True:
                try:
                    if r.get("rememberPassword") is True:
                        self.save_login(uid, data["profile"]["email"], payload["password"])
                    else:
                        self.clear_login(uid)
                except Exception:
                    self.warn = "已登录，但无法更新本机记住的账号密码，请检查系统凭据存储权限。"
            if data.get("enter"):
                # The membership already exists even if switching goes offline.
                self.activate(uid, data["spaces"])
                try:
                    self.open_space(uid, data["enter"])
                except AccountError as exc:
                    self.warn = str(exc)
        elif op in ("bindEmail", "changePassword", "changeEmail"):
            require(self.usable, "locked")
            root = self.roots.get(self.uid, self.uid)
            require(root in self.visible_ids(), "identity")
            fields = dict(email=r.get("email"),emailChallenge=r.get("emailChallenge"),emailCode=r.get("emailCode"))
            if op == "changeEmail":
                fields.update(newEmail=r.get("newEmail"),newEmailChallenge=r.get("newEmailChallenge"),newEmailCode=r.get("newEmailCode"))
            elif op == "changePassword":
                fields["password"] = r.get("password")
            data = self.transport(op, token=self.session(root), **fields)
            if data.get("initialPassword"):
                extra["initialPassword"] = data["initialPassword"]
            profile = data["profile"]
            require(profile["id"] == root and profile.get("email"), "identity")
            if op in ("changePassword", "changeEmail"):
                try:
                    self.clear_login(root)
                except (AccountError, sqlite3.Error):
                    self.warn = MESSAGES["forgetLogin"]
            self.profiles[root] = profile
            with closing(self.db()) as db, db:
                db.execute(
                    "UPDATE profiles SET profile=? WHERE uid=?",
                    (json.dumps(profile), root),
                )
        elif op == "guideSource":
            import source_policy

            require(self.current and self.usable, "locked")
            extra = (
                source_policy.preview_many(self, r["tools"], partial=True)
                if "tools" in r
                else source_policy.preview(self, r)
            )
        elif op == "guideModelOptions":
            import source_policy

            # An editor can open Models without ever opening or saving Sources.
            # Recheck the selected accounts without advancing the guide.
            guide = self.guide(include_models=False) or {}
            require((guide.get("creatingTwin") and guide["stage"] < 4) or guide.get("stage") == 2, "changed")
            picks = r.get("picks")
            require(isinstance(picks, list) and 1 <= len(picks) <= len(engine.GUIDE_TOOLS) and all(
                isinstance(p, dict) and p.get("tool") in engine.GUIDE_TOOLS
                and isinstance(p.get("stamp"), str) and p["stamp"] for p in picks
            ))
            if not guide.get("creatingTwin"):
                selected = {(row["tool"], row["stamp"]) for row in guide.get("route", [])}
                require(all((p["tool"], p["stamp"]) in selected for p in picks), "changed")
            rows = source_policy.preview_many(self, [p["tool"] for p in picks], partial=True)
            eligible = []
            for row, pick in zip(rows, picks):
                if row.get("stamp") != pick["stamp"] or (
                    row["restricted"] and row["space"] != self.uid
                ):
                    continue
                eligible.append(row)
            extra = self.guide_models(json.dumps(self._guide_clients(eligible)), retry_empty=True)
        elif op == "guidePrefetch":
            import guide_preview

            require(self.current and self.usable, "locked")
            guide = self.guide(include_models=False) or {}
            require(guide.get("stage") == 1, "changed")
            route = guide["route"]
            index = r.get("sourceIndex")
            require(
                type(index) is int
                and 0 < index < len(route)
                and route[index - 1]["stamp"] == guide["source"]["stamp"]
                and route[index]["stamp"] == r.get("stamp"),
                "changed",
            )
            target = route[index]
            if not self._preview or self._preview.row != target:
                self._clear_preview()
                self._preview = guide_preview.Preview(self.epoch, target)
        elif op == "guideImports":
            import account_library, mcp_library, skill_sync, source_policy

            # Both previews are for the same verified source and destination.
            # Never accept folder, client or operation names from the caller.
            require(self.current and self.usable, "locked")
            guide = self.guide(include_models=False) or {}
            source = guide.get("source") or {}
            require(
                guide.get("stage") == 1
                and guide["shared"] == (r.get("shared") is True)
                and source.get("stamp") == r.get("stamp")
                and source.get("tool") == r.get("tool")
                and source.get("skill")
                and source.get("mcp"),
                "changed",
            )
            user = account_library.Personal(self) if guide["shared"] else self
            source_policy.check(None, [source["tool"]], a=user)
            try:
                extra["skills"] = skill_sync.handle(
                    user, dict(command="skill_sources", previewTool=source["skill"])
                )
            except AccountError as exc:
                extra["skills"] = dict(error=str(exc))
            try:
                extra["plugins"] = mcp_library.handle(
                    user, dict(command="skill_tools_discover", app=source["tool"])
                )
            except AccountError as exc:
                extra["plugins"] = dict(error=str(exc))
        elif op == "guide":
            prepared = None
            prepare_current = False
            require(self.current and self.usable, "locked")
            stage = r.get("stage")
            original = self.uid
            starting = r.get("createTwin") is True or "editTwin" in r
            new_edit = None
            with closing(self.db()) as db:
                adding = bool(
                    db.execute(
                        "SELECT 1 FROM guide_twin WHERE uid=?", (original,)
                    ).fetchone()
                )
            if starting:
                prior = self.guide(include_models=False)
                # The completed creation can reopen the saved twin in the editor.
                # edit_target still validates the ID and revision in this space.
                from_trial = (adding and "editTwin" in r and prior
                              and prior["stage"] == 4 and not prior["editingTwin"])
                require(
                    stage == 0
                    and (prior is None or from_trial)
                    and not r.get("locations")
                    and not r.get("advance"),
                    "changed",
                )
                adding = True
                if "editTwin" in r:
                    new_edit = self.edit_target(r["editTwin"], preview=extra)
            destination = r.get("destination", self.uid)
            shared = r.get("shared") is True
            selection = None
            client = None
            detail_clients = None
            pending = []
            route = []
            skipping = stage == 2 and r.get("skipImport") is True
            if stage == 0 and r.get("locations") is True:
                previous = self.guide(include_models=False) or {}
                require(previous.get("stage") == 1)
                route = previous["route"]
                if not route:
                    # A guide started before per-app destinations were stored.
                    import source_policy

                    rows = [previous["source"], *previous["pending"]]
                    route = source_policy.preview_many(self, [x["tool"] for x in rows])
                    if route[0]["stamp"] == rows[0]["stamp"]:
                        route[0].update(destination=self.uid, shared=previous["shared"])
                shared = False
            if stage == 0 and r.get("advance") is True:
                previous = self.guide(include_models=False) or {}
                require(previous.get("stage") == 1 and previous.get("pending"))
                pending = previous["pending"]
                shared = False
            if stage == 1:
                import browser_memory, source_policy

                previous = self.guide(include_models=False) or {}
                if "route" in r or "sourceIndex" in r:
                    if "route" in r:
                        submitted = r["route"]
                        require(
                            (
                                previous.get("stage") == 0
                                or (
                                    adding
                                    and previous.get("stage") in (1, 2, 3)
                                )
                            )
                            and isinstance(submitted, list)
                            and submitted
                            and all(isinstance(x, dict) for x in submitted)
                        )
                        # Only the first app is opening now. Its destination
                        # determines which policy result can authorize its preview.
                        first_shared = submitted[0].get("shared") is True
                        rows = source_policy.preview_many(
                            self, [x.get("tool") for x in submitted],
                            destination_shared=first_shared if adding else None,
                        )
                        allowed = rows[0].get("allowed", False)
                        for row, item in zip(rows, submitted):
                            row.pop("allowed", None)
                            target = item.get("destination")
                            library = item.get("shared") is True
                            require(
                                isinstance(target, str)
                                and target in self.visible_ids()
                                and (not adding or target == original),
                                "identity",
                            )
                            if row["stamp"] != item.get("stamp"):
                                raise engine.DriverError(
                                    row["tool"]
                                    + " · AI 账号或企业规则已变化，请重新核验。"
                                )
                            if row["restricted"] and (
                                library or target != row["space"]
                            ):
                                raise engine.DriverError(
                                    "该来源只能导入对应的企业空间。请重新核验。"
                                )
                            route.append(dict(row, destination=target, shared=library))
                        index = 0
                    else:
                        route = previous["route"]
                        index = r["sourceIndex"]
                        require(
                            previous.get("stage") == 1
                            and type(index) is int
                            and 0 <= index < len(route)
                        )
                        current = next(
                            (
                                j
                                for j, x in enumerate(route)
                                if x["tool"] == previous["source"]["tool"]
                            ),
                            None,
                        )
                        require(current is not None and (
                            adding or abs(index - current) == 1
                        ))
                        target = route[index]
                        row = source_policy.preview_many(
                            self, [target["tool"]], destination_shared=target["shared"]
                        )[0]
                        if row["stamp"] != route[index]["stamp"]:
                            self._clear_preview()
                            raise engine.DriverError(
                                row["tool"] + " · AI 账号或企业规则已变化，请重新核验。"
                            )
                        allowed = row.get("allowed", False)
                    selection = route[index]
                    # Shared data is accessed through the current personal login
                    # without changing the space that will own the twin.
                    shared = selection["shared"]
                    destination = self.uid if shared else selection["destination"]
                    if (
                        "route" not in r
                        and self._preview
                        and (destination != original or allowed)
                    ):
                        prepared = self._preview.take(self.epoch, selection)
                    prepare_current = (
                        adding and allowed and r.get("prepareImports") is True
                        and selection["tool"] not in browser_memory.TOOLS
                    )
                    if adding and "route" in r:
                        # Every submitted row was just verified. Software tabs may
                        # be visited in any order or left untouched.
                        detail_clients = self._guide_clients(
                            [x for x in route if x["tool"] not in engine.MODEL_TOOLS]
                        )
                    elif not adding or selection["tool"] not in engine.MODEL_TOOLS:
                        client = self._guide_client(selection)
                elif previous.get("stage") == 2 and "tool" not in r:
                    selection = previous.get("source")
                    if not selection:
                        stage = 0
                else:
                    # Trust queued previews only for display. Check the active
                    # account and its destination again on every transition.
                    rest = r.get("pending", [])
                    require(
                        isinstance(rest, list)
                        and len(rest) < 40
                        and all(isinstance(x, dict) for x in rest)
                    )
                    submitted = [r, *rest]
                    saved = previous.get("pending", [])
                    if saved and [(x["tool"], x["stamp"]) for x in saved] == [
                        (x.get("tool"), x.get("stamp")) for x in submitted
                    ]:
                        rows = [source_policy.preview(self, r), *saved[1:]]
                    else:
                        rows = source_policy.preview_many(
                            self, [x.get("tool") for x in submitted]
                        )
                    selection, pending = rows[0], rows[1:]
                    for row, item in zip(rows, submitted):
                        if row["stamp"] != item.get("stamp"):
                            raise source_policy.engine.DriverError(
                                row["tool"] + " · AI 账号或企业规则已变化，请重新核验。"
                            )
                    if selection["restricted"] and (
                        not selection["space"]
                        or selection["space"] != destination
                        or shared
                    ):
                        raise source_policy.engine.DriverError(
                            "该来源只能导入对应的企业空间。请重新核验。"
                        )
                    client = self._guide_client(selection)
            if adding and stage == 2 and not skipping:
                # SDK login probes can take seconds and aren't needed for imports.
                # Direct jumps to Models use guideModelOptions instead.
                previous = self.guide(include_models=False) or {}
                saved_route = previous.get("route", [])
                if previous.get("stage") == 1 and any(
                    x["tool"] in engine.MODEL_TOOLS for x in saved_route
                ):
                    detail_clients = self._guide_clients(saved_route)
            if stage == 1:
                # Native messages always resolve to an active, non-shared space.
                if (shared and selection and selection["tool"] in browser_memory.TOOLS) or any(
                    item.get("shared") and item["tool"] in browser_memory.TOOLS for item in route
                ):
                    raise engine.DriverError("网页版对话请导入个人空间或企业空间。")
            # The twin belongs to the space that opened the wizard. Validate
            # both the complete queue and single-source/legacy transitions.
            if adding:
                require(
                    destination == original
                    and all(x.get("destination") == original for x in route),
                    "identity",
                )
            self._clear_preview()
            if destination != original:
                root = self.roots.get(original)
                require(
                    stage == 1
                    and not shared
                    and root
                    and destination in self.visible_ids()
                    and self.roots.get(destination) == root,
                    "identity",
                )
                self.open_space(root, destination, in_guide=True)
                require(self.uid == destination, "changed")
            key = r.get("connection", "")
            require(
                type(stage) is int
                and 0 <= stage <= 5
                and isinstance(key, str)
                and re.fullmatch(r"(?:[0-9a-f]{32})?", key)
            )
            with closing(self.db()) as db, db:
                db.execute("BEGIN IMMEDIATE")
                require(
                    db.execute(
                        "SELECT 1 FROM active WHERE uid=? AND epoch=?",
                        (self.uid, self.epoch),
                    ).fetchone(),
                    "changed",
                )
                if starting:
                    db.execute(
                        "INSERT OR REPLACE INTO guide_twin VALUES(?)", (original,)
                    )
                if starting or stage == 5 or original != self.uid:
                    db.execute(
                        "DELETE FROM guide_edit WHERE uid IN (?,?)",
                        (original, self.uid),
                    )
                    if new_edit:
                        db.execute(
                            "INSERT INTO guide_edit VALUES(?,?)",
                            (original, json.dumps(new_edit)),
                        )
                if adding and (skipping or stage == 1):
                    db.execute(
                        "UPDATE guide_edit SET target=json_set(target,'$.keepImports',?) WHERE uid=?",
                        (int(skipping and r.get("keepImports") is True), self.uid),
                    )
                if stage == 5 or original != self.uid:
                    db.execute(
                        "DELETE FROM guide_twin WHERE uid IN (?,?)",
                        (original, self.uid),
                    )
                db.execute(
                    "DELETE FROM guide_pending WHERE uid IN (?,?)", (original, self.uid)
                )
                if "sharedSkillIds" in r and not skipping:
                    import skill_sources

                    require(stage == 2 or (stage == 1 and "sourceIndex" in r))
                    if stage == 2:
                        saved = db.execute(
                            "SELECT items FROM guide_route WHERE uid=?", (self.uid,)
                        ).fetchone()
                        route = json.loads(saved[0]) if saved else []
                    skill_sources.save_guide_links(self, db, route, r["sharedSkillIds"])
                if skipping or route or stage in (0, 5) or (stage == 1 and "tool" in r):
                    db.execute(
                        "DELETE FROM guide_route WHERE uid IN (?,?)",
                        (original, self.uid),
                    )
                    if route:
                        db.execute(
                            "INSERT INTO guide_route VALUES(?,?)",
                            (self.uid, json.dumps(route)),
                        )
                # Carry every completed selection across the queue, including
                # a destination switch within this login. Never trust UI labels.
                if skipping or stage == 5 or (stage == 0 and not pending):
                    db.execute("DELETE FROM guide_clients WHERE uid=?", (self.uid,))
                elif stage == 2 and detail_clients is not None:
                    db.execute(
                        "INSERT OR REPLACE INTO guide_clients VALUES(?,?)",
                        (self.uid, json.dumps(detail_clients)),
                    )
                elif stage == 1 and ("tool" in r or route):
                    old = db.execute(
                        "SELECT items FROM guide_clients WHERE uid=?", (original,)
                    ).fetchone()
                    clients = [
                        x
                        for x in (
                            json.loads(old[0]) if old and "route" not in r else []
                        )
                        if x["tool"] != selection["tool"]
                    ]
                    if client:
                        clients.append(client)
                    if detail_clients is not None:
                        clients = detail_clients
                    db.execute(
                        "DELETE FROM guide_clients WHERE uid IN (?,?)",
                        (original, self.uid),
                    )
                    if clients:
                        db.execute(
                            "INSERT INTO guide_clients VALUES(?,?)",
                            (self.uid, json.dumps(clients)),
                        )
                if skipping or stage != 2 or original != self.uid:
                    db.execute(
                        "DELETE FROM guide_models WHERE uid IN (?,?)",
                        (original, self.uid),
                    )
                if stage == 3:
                    backups = r.get("fallbacks", [])
                    require(
                        (
                            key
                            or (
                                r.get("followSpace") is True
                                and not backups
                                and db.execute(
                                    "SELECT 1 FROM guide_edit WHERE uid=?", (self.uid,)
                                ).fetchone()
                            )
                        )
                        and isinstance(backups, list)
                        and all(
                            isinstance(k, str) and re.fullmatch(r"[0-9a-f]{32}", k)
                            for k in backups
                        )
                        and len(set([key, *backups])) == 1 + len(backups)
                    )
                    db.execute(
                        "INSERT INTO guide_models VALUES(?,?)",
                        (self.uid, json.dumps([key or "space", *backups])),
                    )
                if pending:
                    db.execute(
                        "INSERT INTO guide_pending VALUES(?,?)",
                        (self.uid, json.dumps(pending)),
                    )
                if selection:
                    db.execute(
                        "INSERT OR REPLACE INTO guide_source VALUES(?,?,?,?,?)",
                        (
                            self.uid,
                            selection["tool"],
                            selection["stamp"],
                            selection["skill"],
                            selection["label"],
                        ),
                    )
                if skipping or stage in (0, 5) or original != self.uid:
                    db.execute("DELETE FROM guide_source WHERE uid=?", (original,))
                if original != self.uid:
                    db.execute(
                        "INSERT OR REPLACE INTO first_run VALUES(?,5,'',0)", (original,)
                    )
                db.execute(
                    "INSERT OR REPLACE INTO first_run VALUES(?,?,?,?)",
                    (self.uid, stage, key if stage == 3 else "", int(shared)),
                )
            if prepared or prepare_current:
                import guide_preview

                # The transition is committed. Failed speculation must not
                # turn a successful switch into an error or lose user edits.
                try:
                    if destination != original:
                        # The previous policy reply covered the old space only.
                        source_policy.check(None, [selection["tool"]], a=self)
                    extra["prepared"] = guide_preview.materialize(
                        self, selection, prepared,
                        refresh_projects=bool(prepare_current and previous.get("editingTwin")),
                    )
                except (AccountError, engine.DriverError, OSError, sqlite3.Error, ValueError, KeyError, TypeError):
                    pass
        elif op == "switch":
            uid = r.get("uid")
            require(uid in self.visible_ids(), "identity")
            root = self.roots.get(self.uid)
            if root:
                require(self.roots.get(uid) == root, "identity")
                self.warn = ""
                if r.get("resource") is True and uid != self.uid:
                    self.switch_resource(root, uid)
                else:
                    self.open_space(root, uid)
                return dict(self.snapshot(), result={})
            data = self.transport("check", token=self.session(uid))
            require(data["profile"]["id"] == uid, "expired")
            spaces = data.get("spaces", [])
            if self.uid != uid:
                require(self.uid in spaces, "identity")
            self.profiles[uid] = data["profile"]
            self.warn = ""
            self.activate(uid, spaces)
        elif op == "logout":
            uid = r.get("uid", self.uid)
            require(uid in self.profiles and uid in self.visible_ids(), "identity")
            self.warn = ""
            root = self.roots.get(uid, uid)
            group = {i for i, rid in self.roots.items() if rid == root} | {uid, root}
            if self.uid in group and self.usable:
                try:
                    self.remote("im_presence")
                except AccountError:
                    pass
            try:
                self.transport("logout", token=self.session(root))
            except AccountError as exc:
                if exc.code == "network":
                    self.warn = "已退出本机。网络异常，远端设备会话可能持续到过期。"
            if (self.base / "Shared" / root / "memory.sqlite3").exists():
                import mcp_library, skill_sources
                from local import Store

                shared = Store(self.base / "Shared" / root)
                with closing(shared.db), shared.db:
                    setup_sources(shared, self.base, (self.uid, self.epoch))
                    skill_sources.clear(shared)
                    mcp_library.forget(shared)
            for ident in group:
                if ident in self.profiles:
                    self.forget(ident)
            self.activate(SIGNED_OUT)
        elif op == "resourceSync":
            import resource_sync
            require(self.current and self.usable, "locked")
            extra = resource_sync.handle(self, r)
        elif op == "privateBackup":
            import private_backup
            require(self.current and self.usable, "locked")
            extra = private_backup.handle(self, r)
        elif op == "im_followup_dismiss":
            require(self.current and self.usable, "locked")
            extra = self.remote(op, byAccount=True, cid=r["cid"], seq=r["seq"])
        elif op in ("im_offline_set", "im_presence"):
            import offline_reply

            require(self.current and self.usable, "locked")
            if op == "im_presence":
                extra = self.remote(op)
            else:
                require(r.get("confirmed") is True and not r.get("items"), "audience")
                extra = offline_reply.configure(self, r)
        elif op == "twinChatSync":
            import twin_history
            from local import Store

            require(self.current and self.usable, "locked")
            store = Store(folder(self.base, self.uid))
            with closing(store.db):
                setup_sources(store, self.base, (self.uid, self.epoch))
                extra = twin_history.sync(store, self.remote)
                epoch, deadline = getattr(self, "_helper_refresh", (None, 0))
                if epoch != self.epoch or time.monotonic() >= deadline:
                    self._helper_refresh = self.epoch, time.monotonic() + 300
                    try:
                        self.helper_profiles()
                    except Exception:
                        # Retry on the next interval without interrupting chat sync.
                        pass
        elif op in ("im_feed_on", "im_feed_off", "im_feed_remove", "im_unhost"):
            import feed

            require(self.current and self.usable, "locked")
            extra = feed.handle(self, r)
        elif op in (
            "im_sync",
            "im_create",
            "im_send",
            "im_host",
            "im_sources",
            "im_free",
            "im_ticket",
            "im_redeem",
            "im_friend_request",
            "im_friend_reply",
            "im_add",
            "im_exit",
            "im_disband",
            "im_group_admin",
            "im_kick",
            "im_title",
            "im_enable",
            "im_follow",
            "im_default",
            "im_disable",
        ):
            require(self.current and self.usable, "locked")
            fields = {
                k: r[k]
                for k in (
                    "cid",
                    "ids",
                    "after",
                    "before",
                    "read",
                    "nonce",
                    "body",
                    "peer",
                    "title",
                    "agent",
                    "target",
                    "followupSeq",
                    "include",
                )
                if k in r
            }
            twin = None
            if r.get("byAccount") is True:
                fields["byAccount"] = True
                if op == "im_sync":
                    fields["replyControls"] = True
                    if r.get("authorSeqs"):
                        fields["authorSeqs"] = r["authorSeqs"]
            if op == "im_group_admin":
                require(fields.get("byAccount") and type(r.get("enabled")) is bool, "role")
                fields["enabled"] = r["enabled"]
            if op == "im_send" and "attachment" in r:
                fields["attachment"] = r["attachment"]
            if op == "im_disband":
                require(fields.get("byAccount") and r.get("confirmed") is True and fields.get("title"), "role")
                fields["confirmed"] = True
            if op in ("im_create", "im_enable", "im_send", "im_default") and "twin" in r:
                from local import Store

                store = Store(folder(self.base, self.uid))
                with closing(store.db):
                    try:
                        twin = twins.resolve(store, r["twin"])
                        if op == "im_enable" and r.get("memory"):
                            twins.allowed(twin, r.get("sources"))
                    except engine.DriverError as exc:
                        raise AccountError("changed") from exc
                if op in ("im_enable", "im_default", "im_send"):
                    fields["twinName"] = twin["name"]
                if op == "im_send":
                    if r.get("agent") is not True:
                        require(r.get("delegate") is True, "actor")
                        fields["delegate"] = True
            if op == "im_host":
                import hosted

                cards = r.get("cards")
                require(
                    isinstance(cards, list)
                    and 1 <= len(cards) <= 12
                    and all(map(hosted.safe, cards)),
                    "summary",
                )
                require(
                    r.get("confirmed") is True and isinstance(r.get("audience"), list),
                    "audience",
                )
                fields = dict(
                    cid=r["cid"],
                    revision=r.get("revision", ""),
                    confirmed=True,
                    audience=r["audience"],
                    cards=[dict(title=c["title"], body=c["body"]) for c in cards],
                )
            elif op in ("im_sources", "im_free"):
                fields = dict(cid=r["cid"], seq=r.get("seq"))
            if op == "im_default":
                from local import Store
                import connections

                require(r.get("confirmed") is True and isinstance(r.get("enable"), bool))
                fields = dict(byAccount=True, confirmed=True, enable=r["enable"])
                store = Store(folder(self.base, self.uid))
                with closing(store.db):
                    if r["enable"]:
                        require(twin is not None, "changed")
                        store.acting = twin
                        fields["groups"] = r.get("groups") is True
                        tag = connections.reply_driver(store, twin) if fields["groups"] else list(store.driver())
                        require(tag, "noReplyModel")
                        require(tag == r.get("driver") and tag[1], "changed")
                        tag.extend(["ordered" if fields["groups"] else "general", secrets.token_hex(16)])
                        fields.update(driver=json.dumps(tag), twinName=twin["name"])
                    else:
                        with store.db:
                            store.db.execute("DELETE FROM prefs WHERE k IN ('imTwin:default','imGeneral:default')")
            group_mode = r.get("groupMode") if op == "im_enable" else None
            if group_mode is not None:
                import connections

                require(group_mode in ("smart", "mention") and r.get("group") is True
                        and r.get("persistent") is True and not r.get("memory")
                        and twin and fields.get("byAccount"), "invalid")
                fields["groupMode"] = group_mode
                store = Store(folder(self.base, self.uid))
                with closing(store.db):
                    store.acting = twin
                    group_driver = connections.reply_driver(store, twin)
                    require(group_driver, "noReplyModel")
            if op in ("im_enable", "im_disable", "im_follow"):
                from local import Store

                require(
                    isinstance(r.get("cid"), str)
                    and re.fullmatch("[a-f0-9]{32}", r["cid"])
                )
                with closing(Store(folder(self.base, self.uid)).db) as db, db:
                    db.execute(
                        "DELETE FROM prefs WHERE k IN (?,?,?)",
                        (
                            chat_memory.PREFIX + r["cid"],
                            "imGeneral:" + r["cid"],
                            "imTwin:" + r["cid"],
                        ),
                    )
                self.agent_error = ""
            if op == "im_enable":
                store = Store(folder(self.base, self.uid))
                with closing(store.db):
                    store.acting = twin
                    if group_mode:
                        tag = group_driver
                    else:
                        try:
                            require(
                                list(store.driver()) == r.get("driver")
                                and store.driver()[1],
                                "changed",
                            )
                        except engine.DriverError as exc:
                            raise AccountError("changed") from exc
                        tag = list(store.driver())
                    persistent = r.get("persistent") is True
                    if persistent:
                        fields.update(persistent=True, audience=r.get("audience"))
                    if r.get("memory") is True:
                        try:
                            tag = chat_memory.bind(
                                store,
                                r["cid"],
                                r.get("sources"),
                                r.get("audience"),
                                r.get("group"),
                                tag,
                                persistent=persistent,
                            )
                        except engine.DriverError as exc:
                            raise AccountError("memory") from exc
                    elif persistent:
                        # Bind even general replies to a local switch, so a failed
                        # network request to disable cannot keep spending quota.
                        marker = secrets.token_hex(16)
                        with store.db:
                            store.put("imGeneral:" + r["cid"], marker)
                        tag.extend(["ordered" if group_mode else "general", marker])
                    if twin:
                        require(persistent, "invalid")
                        with store.db:
                            twins.bind(store, r["cid"], tag, twin)
                    fields["driver"] = json.dumps(tag)
            if op == "im_friend_request":
                fields["email"] = r.get("email")
            if op == "im_friend_reply":
                fields.update(requestId=r.get("requestId"), decision=r.get("decision"))
            if op == "im_redeem":
                code = r.get("code", "").strip()
                require(re.fullmatch("PTC-[a-f0-9]{64}", code), "friend")
                fields["code"] = code[4:]
            try:
                if op == "im_sync" and fields.get("byAccount") and r.get("background") is True:
                    ticket, extra = im_cache.background_read(self, r, fields)
                    if extra is None:
                        return {"result": {"pendingChat": ticket}}
                else:
                    if op == "im_send" and twin and not fields.get("attachment"):
                        import twin_history
                        store = Store(folder(self.base, self.uid))
                        with closing(store.db):
                            extra = twin_history.send_im(store, twin, self.remote, op, **fields)
                    else:
                        extra = self.remote(op, **fields)
            except AccountError as e:
                if e.code == "expired":
                    self.until = self.next_check = 0
                    self.error = str(e)
                    with closing(self.db()) as db, db:
                        db.execute(
                            "UPDATE active SET until_at=0 WHERE epoch=?", (self.epoch,)
                        )
                if e.code != "chatGone" or op != "im_sync":
                    raise
                im_cache.record(self, dict(command="im_exit", cid=r.get("cid")), {})
                extra = dict(self.remote("im_sync", byAccount=fields.get("byAccount", False),
                                         replyControls=fields.get("replyControls", False)), gone=True)
            if op == "im_disband":
                require(extra.get("ok") is True, "network")
            if op in ("im_sync", "im_exit", "im_disband"):
                im_cache.record(self, r, extra)
            if (
                op in ("im_exit", "im_disband", "im_sync")
                and r.get("cid")
                and (op in ("im_exit", "im_disband") or extra.get("gone"))
            ):
                import assist

                try:
                    with (
                        closing(
                            assist.distill.db_open(folder(self.base, self.uid))
                        ) as db,
                        db,
                    ):
                        db.execute("BEGIN IMMEDIATE")
                        routes = assist.grants(db)
                        if routes.pop(r["cid"], None):
                            assist.save_chats(db, routes)
                except sqlite3.Error:
                    pass
            if op == "im_send":
                import mind
                from local import Store

                # A successful send must never be retried because a local note failed.
                try:
                    home = folder(self.base, self.uid)
                    if not twin and not r.get("agent"):
                        clear_chat_followup(home, r["cid"])
                    elif twin:
                        s = Store(home)
                        with closing(s.db):
                            setup_sources(s, self.base, (self.uid, self.epoch))
                            mind.capture(s, twin, "chat", str(r["cid"]) + ":" + str(r["nonce"]), r["body"])
                except (
                    sqlite3.Error,
                    OSError,
                    ValueError,
                    KeyError,
                    engine.DriverError,
                ):
                    self.agent_error = "消息已发送，本机分身记忆未保存。"
            if op == "im_default":
                if self.reply_model_issue and self.agent_error == MESSAGES["noReplyModel"]:
                    self.agent_error = ""
                self.reply_model_issue = None
            if op == "im_default" and r["enable"]:
                store = Store(folder(self.base, self.uid))
                with closing(store.db), store.db:
                    store.put("imGeneral:default", tag[-1])
                    twins.bind(store, "default", tag, twin)
            if op == "im_ticket":
                extra["code"] = "PTC-" + extra["code"]
            if op == "im_sync":
                self.friend_pending = len(extra.get("incoming", []))
                if extra.get("host"):
                    import feed

                    feed.describe(self, r["cid"], extra["host"])
                self.has_job = bool(extra.get("job"))
                if self.reply_model_issue and (extra.get("defaultReply") or {}).get("local"):
                    extra["replyModelIssue"] = self.reply_model_issue
                extra["agentError"] = (
                    self.agent_error if self.agent_cid == r.get("cid") else ""
                )
                if extra.get("grant") and r.get("cid"):
                    from local import Store

                    store = Store(folder(self.base, self.uid))
                    with closing(store.db):
                        grant = extra["grant"]
                        tag = json.loads(grant["driver"])
                        try:
                            if grant.get("local"):
                                binding = "default" if grant.get("inherited") else r["cid"]
                                store.acting = twins.granted(store, binding, tag)
                                if store.acting:
                                    extra["replyTwin"] = store.acting["name"]
                                ordered = len(tag) == 4 and tag[2] == "ordered"
                                if grant.get("persistent") and (
                                    (not store.acting if ordered else list(store.driver()) != tag[:2])
                                    or (
                                        len(tag) == 4
                                        and store.get("imGeneral:" + binding) != tag[3]
                                    )
                                ):
                                    extra["agentError"] = (
                                        "本机授权已失效，请停用后重新开启。"
                                    )
                            extra["memory"] = chat_memory.describe(
                                store, r["cid"], grant
                            )
                        except engine.DriverError:
                            extra["agentError"] = (
                                "分身或模型连接已变更，请停用后重新授权。"
                            )
                self.unread = sum(x["unread"] for x in extra["rooms"])
        elif isinstance(op, str) and op.startswith("library_"):
            import account_library

            extra = account_library.handle(self, r, cloud=cloud)
        elif (
            isinstance(op, str) and op.startswith("skill_") and r.get("shared") is True
        ):
            import account_library, mcp_library, skill_sync

            require(self.current and self.usable, "locked")
            user = account_library.Personal(self)
            import source_policy

            source_policy.skills(user, r)
            if op.startswith("skill_tools_"):
                extra = mcp_library.handle(user, r)
            else:
                require(
                    op
                    in (
                        "skill_list",
                        "skill_sources",
                        "skill_set_sources",
                        "skill_watch",
                        "skill_local",
                        "skill_vault",
                        "skill_file",
                        "skill_install",
                        "skill_save",
                    ),
                    "role",
                )
                extra = skill_sync.handle(user, r, cloud=cloud)
        elif isinstance(op, str) and op.startswith("skill_tools_"):
            import mcp_library

            require(self.current and self.usable, "locked")
            import source_policy

            source_policy.skills(self, r)
            extra = mcp_library.handle(self, r)
        elif isinstance(op, str) and op.startswith("skill_"):
            import skill_sync

            require(self.current and self.usable, "locked")
            import source_policy

            source_policy.skills(self, r)
            extra = skill_sync.handle(self, r, cloud=cloud)
            if op == "skill_list" and self.current.get("role") == "owner":
                self.skill_pending = sum(
                    x["state"] == "pending" for x in extra["requests"]
                )
        elif op == "purchaseRules":
            require(
                self.usable and self.current and self.current.get("role") == "owner",
                "role",
            )
            extra = self.remote(
                "purchaseRules",
                mode=r.get("mode"),
                tool=r.get("tool"),
                hashes=r.get("hashes"),
            )
        elif op == "members":
            extra = self.remote("members")
        elif op == "invite":
            extra = self.remote("invite")
            extra["code"] = "ORG1-" + extra["code"]
        elif op in ["cancel", "remove"]:
            self.remote(op, id=r.get("id"))
        elif op == "rename":
            data = self.remote(op, name=r.get("name"))
            self.profiles[self.uid] = data["profile"]
            with closing(self.db()) as db, db:
                db.execute(
                    "UPDATE profiles SET profile=? WHERE uid=?",
                    (json.dumps(self.current), self.uid),
                )
        elif op == "leave":
            root = self.roots.get(self.uid)
            self.remote("leave")
            self.forget(self.uid)
            if root and root in self.profiles:
                self.open_space(root, root)
        else:
            raise AccountError("invalid")
        return dict(self.snapshot(), result=extra)
