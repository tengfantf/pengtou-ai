export const consoleSchema = [
  "CREATE TABLE IF NOT EXISTS purchased_ai(tenant TEXT NOT NULL REFERENCES org(id) ON DELETE CASCADE, tool TEXT NOT NULL, digest TEXT NOT NULL, created INTEGER NOT NULL,PRIMARY KEY(tenant,tool,digest))",
  "CREATE INDEX IF NOT EXISTS purchased_lookup ON purchased_ai(tool,digest)",
  "CREATE TABLE IF NOT EXISTS space_session(child TEXT PRIMARY KEY REFERENCES session(token) ON DELETE CASCADE,parent TEXT NOT NULL REFERENCES session(token) ON DELETE CASCADE,employee TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,UNIQUE(parent,employee))",
  "CREATE TABLE IF NOT EXISTS login_vault(uid TEXT PRIMARY KEY REFERENCES account ON DELETE CASCADE, suffix TEXT NOT NULL, box TEXT NOT NULL, revision TEXT NOT NULL, compact INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS platform_session(sid TEXT PRIMARY KEY,stamp TEXT NOT NULL,expires INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS platform_limit(ip TEXT PRIMARY KEY,until_at INTEGER NOT NULL,n INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS platform_log(seq INTEGER PRIMARY KEY AUTOINCREMENT,ts INTEGER NOT NULL,source TEXT NOT NULL,event TEXT NOT NULL,target TEXT NOT NULL,subject TEXT NOT NULL,detail TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS platform_by_target ON platform_log(target,seq)",
  "CREATE INDEX IF NOT EXISTS platform_by_time ON platform_log(ts)",
  "CREATE TABLE IF NOT EXISTS platform_config(k TEXT PRIMARY KEY,v INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS person_org(employee TEXT PRIMARY KEY REFERENCES account ON DELETE CASCADE,person TEXT NOT NULL REFERENCES account ON DELETE CASCADE,tenant TEXT NOT NULL REFERENCES org ON DELETE CASCADE,ts INTEGER NOT NULL,UNIQUE(person,tenant))",
  "CREATE TABLE IF NOT EXISTS account_info(uid TEXT PRIMARY KEY REFERENCES account ON DELETE CASCADE,created INTEGER,disabled INTEGER NOT NULL DEFAULT 0,last_login INTEGER)",
  "CREATE TABLE IF NOT EXISTS org_info(tenant TEXT PRIMARY KEY REFERENCES org ON DELETE CASCADE,created INTEGER,disabled INTEGER NOT NULL DEFAULT 0)",
].join(";");

export const options = {
  register: [1, 0, 1, "开放个人注册", "账号与企业"],
  create: [1, 0, 1, "允许客户端创建企业", "账号与企业"],
  join: [1, 0, 1, "允许凭邀请加入企业", "账号与企业"],
  invite: [1, 0, 1, "允许企业管理员生成邀请", "账号与企业"],
  seats: [50, 2, 50, "每家企业人数上限（含管理员）", "账号与企业"],
  invites: [20, 1, 20, "每家企业有效邀请上限", "账号与企业"],
  hours: [24, 1, 168, "邀请有效期（小时）", "账号与企业"],
  days: [30, 1, 30, "新登录会话有效期（天）", "账号与企业"],
  contacts: [100, 1, 100, "个人联系人上限", "通讯与分身"],
  rooms: [150, 1, 150, "每个账号可加入的会话数", "通讯与分身"],
  grants: [1, 0, 1, "允许新增本地自动回复授权", "通讯与分身"],
  hosting: [1, 0, 1, "允许新增或更新云端托管", "通讯与分身"],
  budget: [40, 0, 40, "每日免费解读次数（全平台）", "通讯与分身"],
  publish: [1, 0, 1, "允许发布企业 Skill", "Skill 管理"],
  apply: [1, 0, 1, "允许提交带走申请", "Skill 管理"],
  catalog: [60, 1, 60, "每家企业上架版本上限", "Skill 管理"],
  requests: [100, 1, 100, "每家企业待审申请上限", "Skill 管理"],
  copies: [200, 1, 200, "每个个人账号副本上限", "Skill 管理"],
};
export function setting(db, key) {
  return (
    db.one("SELECT v FROM platform_config WHERE k=?", key)?.v ?? options[key][0]
  );
}
export function log(
  db,
  ts,
  event,
  target,
  subject = "",
  detail = "",
  source = "客户端",
) {
  db.sql(
    "INSERT INTO platform_log(ts,source,event,target,subject,detail) VALUES(?,?,?,?,?,?)",
    ts,
    source,
    event,
    target,
    subject,
    detail,
  );
}
export function recordNew(db, p, now, via = "客户端") {
  db.sql("INSERT INTO account_info(uid,created) VALUES(?,?)", p.id, now);
  if (p.role === "owner") {
    db.sql("INSERT INTO org_info(tenant,created) VALUES(?,?)", p.tenant, now);
    log(db, now, "创建企业", p.tenant, p.company, "管理员 " + p.id, via);
  }
  log(
    db,
    now,
    p.tenant ? "加入企业" : "注册个人账号",
    p.id,
    p.name,
    p.tenant || "",
    via,
  );
}
export function retireLogin(db, uid) {
  // Expire old credentials without deleting their space, chat history or grants.
  db.sql(
    "UPDATE account SET secret='space:'||id WHERE id=? AND tenant IS NOT NULL",
    uid,
  );
  db.sql("DELETE FROM login_vault WHERE uid=?", uid);
  db.sql("DELETE FROM initial_password WHERE uid=?", uid);
  db.sql("UPDATE session SET expires=0 WHERE uid=?", uid);
  db.sql("DELETE FROM proof WHERE uid=?", uid);
}
export function disabled(db, id) {
  return !!db.one(
    "SELECT 1 FROM account a LEFT JOIN account_info i ON i.uid=a.id LEFT JOIN org_info o ON o.tenant=a.tenant WHERE a.id=? AND (i.disabled=1 OR o.disabled=1)",
    id,
  );
}
const valid = (x) => typeof x === "string" && /^[a-f0-9]{32}$/.test(x);
function validTool(x) {
  return (
    typeof x === "string" &&
    /^[\p{L}\p{N} ._-]{1,48}$/u.test(x) &&
    x.trim() === x
  );
}
export function purchaseRules(db, tenant, r, now, check, source) {
  check(
    valid(tenant) && db.one("SELECT 1 FROM org WHERE id=?", tenant),
    "role",
  );
  if (r.mode !== "list") {
    check(
      ["add", "remove"].includes(r.mode) &&
        validTool(r.tool) &&
        Array.isArray(r.hashes) &&
        r.hashes.length >= 1 &&
        r.hashes.length <= 100 &&
        r.hashes.every(
          (x) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x),
        ),
      "invalid",
    );
    const values = JSON.stringify([...new Set(r.hashes)]);
    if (r.mode === "add") {
      db.sql(
        "INSERT OR IGNORE INTO purchased_ai SELECT ?,?,value,? FROM json_each(?)",
        tenant,
        r.tool,
        now,
        values,
      );
      check(
        db.one("SELECT count(*) n FROM purchased_ai WHERE tenant=?", tenant)
          .n <= 1000,
        "limit",
      );
    } else
      db.sql(
        "DELETE FROM purchased_ai WHERE tenant=? AND tool=? AND digest IN (SELECT value FROM json_each(?))",
        tenant,
        r.tool,
        values,
      );
    log(
      db,
      now,
      r.mode === "add" ? "登记采购账号" : "移除采购账号",
      tenant,
      r.tool,
      r.hashes.length + " 项",
      source,
    );
  }
  return {
    rules: db.sql(
      "SELECT tool,digest,created FROM purchased_ai WHERE tenant=? ORDER BY tool,created DESC,digest",
      tenant,
    ),
  };
}
export function purchaseMatch(db, me, r, check) {
  check(
    Array.isArray(r.sources) && r.sources.length > 0 && r.sources.length <= 40,
    "invalid",
  );
  const orgs = me
    ? [me.id, ...db.spaces(me.id)]
        .map((x) => db.profile(x))
        .filter((x) => x?.tenant)
    : [];
  const result = r.sources.map(({ tool, hashes, identified }) => {
    check(
      validTool(tool) &&
        Array.isArray(hashes) &&
        hashes.length <= 12 &&
        hashes.every((x) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x)),
      "invalid",
    );
    const matches = db.sql(
      "SELECT DISTINCT tenant FROM purchased_ai WHERE tool=? AND digest IN (SELECT value FROM json_each(?)) LIMIT 2",
      tool,
      JSON.stringify(hashes),
    );
    if (!matches.length && identified !== true) {
      const linked = orgs.filter((o) =>
        db.one(
          "SELECT 1 FROM purchased_ai WHERE tool=? AND tenant=? LIMIT 1",
          tool,
          o.tenant,
        ),
      );
      if (linked.length)
        return {
          tool,
          restricted: true,
          unknown: true,
          allowed:
            linked.length === 1 && linked[0].tenant === me.tenant && !r.shared,
          company: linked.length === 1 ? linked[0].company : "",
          space: linked.length === 1 ? linked[0].id : "",
        };
    }
    if (!matches.length) return { tool, restricted: false, allowed: true };
    const org =
      matches.length === 1 && orgs.find((x) => x.tenant === matches[0].tenant);
    return {
      tool,
      restricted: true,
      allowed: !!org && org.tenant === me.tenant && !r.shared,
      company: org?.company || "",
      space: org?.id || "",
    };
  });
  return { result };
}
