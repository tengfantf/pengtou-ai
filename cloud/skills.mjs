// All mutations run inside Directory's synchronous transaction.
// Never join the personal library to a live employer or replace an approved body.
const magic = "PTSK1\n",
  pointer = "\u0001pack";
function cleanup(table, event) {
  return (
    "CREATE TRIGGER IF NOT EXISTS gc_" +
    table +
    "_" +
    event +
    " AFTER " +
    event +
    " ON " +
    table +
    " WHEN substr(old.body,1,1)=char(1) BEGIN DELETE FROM skill_part WHERE version=old.version AND NOT EXISTS(SELECT 1 FROM skill_catalog WHERE version=old.version) AND NOT EXISTS(SELECT 1 FROM skill_request WHERE version=old.version AND state='pending') AND NOT EXISTS(SELECT 1 FROM skill_vault WHERE version=old.version); END;"
  );
}
export const skillSchema = `
CREATE TABLE IF NOT EXISTS skill_part(version TEXT NOT NULL,seq INTEGER NOT NULL,data TEXT NOT NULL, PRIMARY KEY(version,seq));
CREATE TABLE IF NOT EXISTS skill_catalog(
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL REFERENCES org ON DELETE CASCADE,
 name TEXT NOT NULL, version TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL,
 UNIQUE(tenant,name,version));
CREATE TABLE IF NOT EXISTS skill_request(
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL REFERENCES org ON DELETE CASCADE,
 applicant TEXT NOT NULL, employee TEXT NOT NULL, target TEXT NOT NULL, recipient TEXT NOT NULL,
 name TEXT NOT NULL, version TEXT NOT NULL, body TEXT NOT NULL, reason TEXT NOT NULL,
 created INTEGER NOT NULL, state TEXT NOT NULL, reviewer TEXT, feedback TEXT, decided INTEGER);
CREATE INDEX IF NOT EXISTS skill_queue ON skill_request(tenant,state,created);
CREATE INDEX IF NOT EXISTS skill_by_employee ON skill_request(applicant,created);
CREATE INDEX IF NOT EXISTS skill_to ON skill_request(target,state);
CREATE TABLE IF NOT EXISTS skill_vault(
 id TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES account ON DELETE CASCADE,
 company TEXT NOT NULL, name TEXT NOT NULL, version TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS skill_library ON skill_vault(uid,created);
CREATE INDEX IF NOT EXISTS skill_pub_version ON skill_catalog(version);
CREATE INDEX IF NOT EXISTS skill_req_version ON skill_request(version,state);
CREATE INDEX IF NOT EXISTS skill_personal_version ON skill_vault(version);
${cleanup("skill_catalog", "DELETE")}
${cleanup("skill_request", "UPDATE")}
${cleanup("skill_request", "DELETE")}
${cleanup("skill_vault", "DELETE")}
`;

export function cancelSkills(db, uid, now) {
  db.sql(
    "UPDATE skill_request SET state='cancelled',decided=?,body='',feedback='账号已停用' WHERE state='pending' AND (applicant=? OR target=?)",
    now,
    uid,
    uid,
  );
}

export function skills(db, { me, r, f, now, random, check, label }) {
  const t = me.tenant,
    uid = me.id,
    admin = me.role === "owner",
    op = r.action;
  const id = () => {
    check(typeof r.id === "string" && /^[a-f0-9]{32}$/.test(r.id));
    return r.id;
  };
  const version = (x) => {
    check(x && x.version === r.version, "stale");
    if (x.body === pointer && !["skill_cancel", "skill_retire"].includes(op))
      check(r.packVersion === 1, "skillUpgrade");
    return x;
  };
  // Expand the package only after checking the caller's access to its version.
  function output(x) {
    if (x.body !== pointer) return x;
    const parts = db.sql(
      "SELECT data FROM skill_part WHERE version=? ORDER BY seq",
      x.version,
    );
    check(parts.length && parts.length <= 12, "stale");
    return { ...x, body: parts.map((v) => v.data).join("") };
  }
  const input = () => {
    const name = label(r.name, 100);
    if (typeof r.body === "string" && r.body.startsWith(magic)) {
      check(
        r.packVersion === 1 &&
          name === r.name &&
          !/[\\/]/.test(name) &&
          r.body.length <= 11800000 &&
          !/[^\x20-\x7e]/.test(r.body.slice(magic.length)),
        "skillPackage",
      );
      check(r.version && r.version === f.bodyHash, "stale");
      let files;
      try {
        files = JSON.parse(r.body.slice(magic.length));
      } catch {
        check(false, "skillPackage");
      }
      check(
        Array.isArray(files) && files.length > 0 && files.length <= 256,
        "skillPackage",
      );
      const names = new Set();
      let total = 0,
        main = false;
      for (const row of files) {
        check(Array.isArray(row) && row.length === 3, "skillPackage");
        const [path, mode, data] = row;
        check(
          typeof path === "string" &&
            path.length <= 240 &&
            !/[\\:\0-\x1f<>|"?*]/.test(path) &&
            path.split("/").every((v) => v && !/[ .]$/.test(v)) &&
            !names.has(path.toLowerCase()),
          "skillPackage",
        );
        names.add(path.toLowerCase());
        check(
          ["d", "x", "f"].includes(mode) &&
            typeof data === "string" &&
            !(data.length % 4) &&
            !(mode === "d" && data),
          "skillPackage",
        );
        total +=
          (data.length / 4) * 3 -
          (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
        if (path === "SKILL.md" && data.length && data.length <= 43692)
          main = true;
      }
      check(main && total <= 8388608, "skillPackage");
      if (
        !db.one("SELECT 1 FROM skill_part WHERE version=? LIMIT 1", f.bodyHash)
      ) {
        for (let i = 0; i < r.body.length; i += 1000000)
          db.sql(
            "INSERT INTO skill_part VALUES(?,?,?)",
            f.bodyHash,
            i / 1000000,
            r.body.slice(i, i + 1000000),
          );
      }
      return { name, version: f.bodyHash, body: pointer };
    }
    check(
      name === r.name &&
        !/[\\/]/.test(name) &&
        typeof r.body === "string" &&
        r.body.trim() &&
        new TextEncoder().encode(r.body).length <= 32768 &&
        !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/u.test(
          r.body,
        ),
      "skillFile",
    );
    check(f.bodyHash && r.version === f.bodyHash, "stale");
    return { name, version: f.bodyHash, body: r.body };
  };
  if (!t) {
    check(me.role === "personal", "role");
    if (op === "skill_list")
      return {
        vault: db.sql(
          "SELECT id,name,company,version,created FROM skill_vault WHERE uid=? ORDER BY created DESC",
          uid,
        ),
      };
    check(op === "skill_vault", "role");
    return output(
      version(
        db.one(
          "SELECT id,name,company,version,body FROM skill_vault WHERE id=? AND uid=?",
          id(),
          uid,
        ),
      ),
    );
  }
  if (op === "skill_list") {
    const fields =
      "id,applicant,employee,target,recipient,name,version,reason,created,state,reviewer,feedback,decided";
    const scope = admin ? "tenant=?" : "applicant=?";
    const read = (pending) =>
      db.sql(
        "SELECT " +
          fields +
          " FROM skill_request WHERE " +
          scope +
          " AND state" +
          (pending ? "=" : "!=") +
          "'pending' ORDER BY coalesce(decided,created) DESC LIMIT 100",
        admin ? t : uid,
      );
    return {
      catalog: db.sql(
        "SELECT id,name,version,created FROM skill_catalog WHERE tenant=? ORDER BY created DESC",
        t,
      ),
      requests: [...read(true), ...read(false)],
    };
  }
  if (op === "skill_publish") {
    check(admin, "role");
    const x = input();
    const prior = db.one(
      "SELECT id FROM skill_catalog WHERE tenant=? AND name=? AND version=?",
      t,
      x.name,
      x.version,
    );
    if (prior) return prior;
    check(
      db.one("SELECT count(*) n FROM skill_catalog WHERE tenant=?", t).n <
        db.limit("catalog"),
      "skillLimit",
    );
    const key = random(16);
    db.sql(
      "INSERT INTO skill_catalog VALUES(?,?,?,?,?,?)",
      key,
      t,
      x.name,
      x.version,
      x.body,
      now,
    );
    return { id: key };
  }
  if (op === "skill_catalog" || op === "skill_retire") {
    const x = version(
      db.one(
        "SELECT id,name,version,body FROM skill_catalog WHERE tenant=? AND id=?",
        t,
        id(),
      ),
    );
    if (op === "skill_catalog") return output(x);
    check(admin, "role");
    db.sql("DELETE FROM skill_catalog WHERE id=? AND tenant=?", x.id, t);
    return { ok: true };
  }
  if (op === "skill_apply") {
    check(me.role === "member", "role");
    const x =
      r.id === undefined
        ? input()
        : version(
            db.one(
              "SELECT name,version,body FROM skill_catalog WHERE tenant=? AND id=?",
              t,
              id(),
            ),
          );
    check(f.recipientToken && typeof r.target === "string", "skillRecipient");
    const dest = db.one(
      "SELECT a.name,a.id FROM session s JOIN account a ON a.id=s.uid WHERE s.token=? AND s.expires>? AND a.tenant IS NULL AND a.role='personal' AND a.id=?",
      f.recipientToken,
      now,
      r.target,
    );
    const linked = db.one(
      "SELECT person FROM person_org WHERE employee=?",
      uid,
    );
    check(dest && (!linked || linked.person === dest.id), "skillRecipient");
    const reason = label(r.reason, 200);
    check(
      !db.one(
        "SELECT 1 FROM skill_request WHERE tenant=? AND applicant=? AND target=? AND version=? AND state IN ('pending','approved')",
        t,
        uid,
        dest.id,
        x.version,
      ),
      "skillDuplicate",
    );
    check(
      db.one(
        "SELECT count(*) n FROM skill_request WHERE tenant=? AND state='pending'",
        t,
      ).n < db.limit("requests"),
      "skillLimit",
    );
    const key = random(16);
    db.sql(
      "INSERT INTO skill_request(id,tenant,applicant,employee,target,recipient,name,version,body,reason,created,state) VALUES(?,?,?,?,?,?,?,?,?,?,?,'pending')",
      key,
      t,
      uid,
      me.name,
      dest.id,
      dest.name,
      x.name,
      x.version,
      x.body,
      reason,
      now,
    );
    return { id: key };
  }
  check(["skill_review", "skill_cancel", "skill_decide"].includes(op), "role");
  const x = version(
    db.one("SELECT * FROM skill_request WHERE id=? AND tenant=?", id(), t),
  );
  check(x.state === "pending", "stale");
  if (op === "skill_review") {
    check(admin || x.applicant === uid, "role");
    return output(x);
  }
  if (op === "skill_cancel") {
    check(x.applicant === uid, "role");
    db.sql(
      "UPDATE skill_request SET state='cancelled',decided=?,body='' WHERE id=?",
      now,
      x.id,
    );
    return { ok: true };
  }
  check(admin && x.applicant !== uid, "role");
  check(
    typeof r.approve === "boolean" &&
      r.target === x.target &&
      r.applicant === x.applicant,
    "stale",
  );
  const note = r.feedback || !r.approve ? label(r.feedback, 200) : "";
  if (r.approve) {
    check(
      db.one(
        "SELECT 1 FROM account WHERE tenant=? AND id=? AND role='member'",
        t,
        x.applicant,
      ),
      "role",
    );
    check(
      db.one(
        "SELECT 1 FROM account WHERE id=? AND tenant IS NULL AND role='personal'",
        x.target,
      ),
      "skillRecipient",
    );
    check(
      db.one("SELECT count(*) n FROM skill_vault WHERE uid=?", x.target).n <
        db.limit("copies"),
      "skillLimit",
    );
    db.sql(
      "INSERT INTO skill_vault VALUES(?,?,?,?,?,?,?)",
      x.id,
      x.target,
      me.company,
      x.name,
      x.version,
      x.body,
      now,
    );
  }
  db.sql(
    "UPDATE skill_request SET state=?,reviewer=?,feedback=?,decided=?,body='' WHERE id=?",
    r.approve ? "approved" : "rejected",
    me.name,
    note,
    now,
    x.id,
  );
  return { ok: true };
}
