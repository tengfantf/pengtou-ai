// All keys come from the authenticated space. Chat participants never receive
// the resource catalog or private backups, even on an offline job.
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
export const resourceSchema = [
  "CREATE TABLE IF NOT EXISTS backup_envelope(uid TEXT,device TEXT,box TEXT NOT NULL,PRIMARY KEY(uid,device),FOREIGN KEY(uid,device) REFERENCES backup_device ON DELETE CASCADE)",
  "CREATE TABLE IF NOT EXISTS backup_device(uid TEXT REFERENCES account ON DELETE CASCADE, device TEXT, created INTEGER, size INTEGER, manifest TEXT, staging TEXT, PRIMARY KEY(uid,device))",
  "CREATE TABLE IF NOT EXISTS backup_block(uid TEXT,device TEXT,tag TEXT,data TEXT NOT NULL, PRIMARY KEY(uid,device,tag),FOREIGN KEY(uid,device) REFERENCES backup_device ON DELETE CASCADE)",
  "CREATE TABLE IF NOT EXISTS resource_sync(uid TEXT PRIMARY KEY REFERENCES account ON DELETE CASCADE, enabled INTEGER NOT NULL, revision TEXT NOT NULL, stamp INTEGER, fingerprint TEXT, counts TEXT, catalog TEXT)",
  "CREATE TABLE IF NOT EXISTS private_backup(id TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES account ON DELETE CASCADE, created INTEGER NOT NULL, size INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS backup_owner ON private_backup(uid,created)",
  "CREATE TABLE IF NOT EXISTS backup_part(id TEXT REFERENCES private_backup ON DELETE CASCADE, part INTEGER, data TEXT NOT NULL, PRIMARY KEY(id,part))",
].join(";");

export function syncStatus(db, uid) {
  const row = db.one(
    "SELECT enabled,revision,stamp,fingerprint,counts FROM resource_sync WHERE uid=?",
    uid
  );
  return {
    managedVault: true,
    enabled: row?.enabled !== 0,
    ready: !!(row?.enabled && row.stamp),
    revision: row?.revision || "",
    stamp: row?.stamp || 0,
    fingerprint: row?.fingerprint || "",
    counts: row?.counts ? JSON.parse(row.counts) : null,
  };
}

export function resourceAction(db, { me, r, now, random, check }) {
  const uid = me.id;
  const current = syncStatus(db, uid);
  if (r.action === "resource_status") return current;
  check(r.revision === current.revision, "stale");
  if (r.action === "resource_switch") {
    check(typeof r.enabled === "boolean");
    if (r.enabled === current.enabled) return current;
    db.sql(
      "INSERT OR REPLACE INTO resource_sync(uid,enabled,revision) VALUES(?,?,?)",
      uid,
      Number(r.enabled),
      random()
    );
    if (!r.enabled) {
      db.sql("DELETE FROM offline_share WHERE uid=?", uid);
      db.sql("DELETE FROM offline_job WHERE owner=?", uid);
      db.sql("DELETE FROM backup_device WHERE uid=? AND manifest IS NULL", uid);
      db.sql("UPDATE backup_device SET staging=NULL WHERE uid=?", uid);
      db.sql(
        "DELETE FROM backup_block WHERE uid=? AND tag NOT IN (SELECT value FROM json_each((SELECT manifest FROM backup_device d WHERE d.uid=backup_block.uid AND d.device=backup_block.device)))",
        uid
      );
    }
  } else {
    check(r.action === "resource_publish" && current.enabled, "syncRequired");
    check(
      typeof r.fingerprint === "string" && /^[a-f0-9]{64}$/.test(r.fingerprint)
    );
    const catalog = {},
      counts = {};
    for (const key of ["memory", "skills", "plugins"]) {
      const items = r.catalog?.[key];
      check(Array.isArray(items) && items.length <= 4096, "summary");
      catalog[key] = items.map((item) => {
        check(
          typeof item === "string" &&
            item.trim() &&
            item.length <= 600 &&
            !/[\p{C}\p{Zl}\p{Zp}]|-----BEGIN|bearer\s+|(?:token|secret|password|api[_-]?key|密钥|密码)\s*[:=]/iu.test(
              item
            ),
          "summary"
        );
        return item;
      });
      counts[key] = items.length;
    }
    const revision = random();
    const data = JSON.stringify(catalog);
    check(new TextEncoder().encode(data).length <= 950000, "syncSize");
    db.sql(
      "INSERT OR REPLACE INTO resource_sync VALUES(?,1,?,?,?,?,?)",
      uid,
      revision,
      now,
      r.fingerprint,
      JSON.stringify(counts),
      db.vault.seal(["catalog", uid, revision], data)
    );
  }
  return syncStatus(db, uid);
}

function commitBlock(db, stage, index, box) {
  if (!stage) return box;
  const ref = stage.refs[index];
  if (
    !db.one(
      "DELETE FROM split_gc WHERE ref=? AND due>? RETURNING id",
      ref,
      Date.now()
    )
  )
    throw Error("Expired upload");
  return ref;
}

export function backupAction(
  db,
  { me, r, now, random, check, planBackup, stage }
) {
  const uid = me.id;
  const list = () =>
    db.sql(
      "SELECT id,created,size FROM private_backup WHERE uid=? ORDER BY created DESC,id",
      uid
    );
  if (r.action === "backup_list")
    return {
      backups: list(),
      automatic: db.sql(
        "SELECT device,created,size,EXISTS(SELECT 1 FROM backup_envelope e WHERE e.uid=d.uid AND e.device=d.device) managed FROM backup_device d WHERE uid=? AND manifest IS NOT NULL ORDER BY created DESC",
        uid
      ),
    };
  if (r.action.startsWith("backup_auto_"))
    return automatic(db, { me, r, now, check, planBackup, stage });
  if (r.action === "backup_put") {
    const box = r.box;
    check(
      typeof box === "string" &&
        box.length >= 64 &&
        box.length <= 12000000 &&
        box.length % 4 === 0 &&
        !/[^A-Za-z0-9+/=]/.test(box) &&
        box.startsWith("UFRB"),
      "backupInvalid"
    );
    check(list().length < 8, "backupLimit");
    const id = stage?.id ?? random(16);
    if (planBackup) {
      const parts = [];
      for (let i = 0; i < box.length; i += 750000)
        parts.push(box.slice(i, i + 750000));
      return { uid, id, parts };
    }
    if (stage) check(stage.uid === uid);
    db.sql(
      "INSERT INTO private_backup VALUES(?,?,?,?)",
      id,
      uid,
      now,
      box.length
    );
    for (let i = 0; i < box.length; i += 750000)
      db.sql(
        "INSERT INTO backup_part VALUES(?,?,?)",
        id,
        i,
        commitBlock(
          db,
          stage,
          i / 750000,
          stage ? null : box.slice(i, i + 750000)
        )
      );
    return { backups: list(), id };
  }
  check(
    typeof r.id === "string" &&
      db.one("SELECT 1 FROM private_backup WHERE uid=? AND id=?", uid, r.id),
    "stale"
  );
  if (r.action === "backup_get") {
    return {
      box: db
        .sql("SELECT data FROM backup_part WHERE id=? ORDER BY part", r.id)
        .map((p) => p.data)
        .join(""),
    };
  }
  check(r.action === "backup_delete" && r.confirmed === true);
  db.sql("DELETE FROM private_backup WHERE uid=? AND id=?", uid, r.id);
  return { backups: list() };
}

// Keep the last complete encrypted snapshot readable during retries. Tags
// identify blocks within one device only. The owner can recover a wrapped device key after signing in.
function automatic(db, { me, r, now, check, planBackup, stage }) {
  const uid = me.id,
    device = r.device;
  const hex = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
  check(hex(device));
  const current = db.one(
    "SELECT * FROM backup_device WHERE uid=? AND device=?",
    uid,
    device
  );
  const path = ["backup", uid, device];
  if (r.action === "backup_auto_key") {
    check(current?.manifest, "stale");
    const row = db.one(
      "SELECT box FROM backup_envelope WHERE uid=? AND device=?",
      uid,
      device
    );
    check(row, "backupCode");
    return { key: db.vault.open(path, row.box) };
  }
  if (r.action === "backup_auto_get") {
    check(current?.manifest, "stale");
    const tags = JSON.parse(current.manifest);
    if (r.offset == null) return { tags };
    check(
      Number.isSafeInteger(r.offset) &&
        r.offset >= 0 &&
        r.offset < tags.length &&
        tags[r.offset] === r.tag,
      "stale"
    );
    return {
      blocks: db
        .sql(
          "SELECT data FROM json_each(?) j JOIN backup_block b ON b.tag=j.value WHERE uid=? AND device=? ORDER BY j.key",
          JSON.stringify(tags.slice(r.offset, r.offset + 6)),
          uid,
          device
        )
        .map((row) => row.data),
    };
  }
  if (r.action === "backup_auto_delete") {
    check(current && r.confirmed === true, "stale");
    db.sql("DELETE FROM backup_device WHERE uid=? AND device=?", uid, device);
    return { ok: true };
  }
  const status = syncStatus(db, uid);
  check(status.ready && status.revision === r.revision, "syncRequired");
  const tags = r.tags;
  check(
    Array.isArray(tags) &&
      tags.length > 0 &&
      tags.length <= 128 &&
      tags.every(hex),
    "backupSize"
  );
  const manifest = JSON.stringify(tags);
  const clean = () =>
    db.sql(
      "DELETE FROM backup_block WHERE uid=? AND device=? AND tag NOT IN (SELECT value FROM json_each(?) UNION SELECT value FROM json_each(?))",
      uid,
      device,
      manifest,
      current?.manifest || "[]"
    );
  if (r.action === "backup_auto_wrap") {
    check(current?.manifest === manifest, "stale");
    check(
      hex(r.wrapKey) &&
        createHash("sha256")
          .update("pengtou-backup-device-v2")
          .update(Buffer.from(r.wrapKey, "hex"))
          .digest("hex") === device,
      "backupInvalid"
    );
    db.sql(
      "INSERT OR IGNORE INTO backup_envelope VALUES(?,?,?)",
      uid,
      device,
      db.vault.seal(path, r.wrapKey)
    );
    return { managed: true };
  }
  if (r.action === "backup_auto_begin") {
    const needsKey = !db.one(
      "SELECT 1 FROM backup_envelope WHERE uid=? AND device=?",
      uid,
      device
    );
    if (current?.manifest === manifest && !current.staging)
      return {
        complete: true,
        created: current.created,
        size: current.size,
        needsKey,
      };
    if (!current)
      check(
        db.one("SELECT count(*) AS n FROM backup_device WHERE uid=?", uid).n <
          4,
        "backupDevices"
      );
    db.sql(
      "INSERT INTO backup_device(uid,device,staging) VALUES(?,?,?) ON CONFLICT(uid,device) DO UPDATE SET staging=excluded.staging",
      uid,
      device,
      manifest
    );
    clean();
    const present = new Set(
      db
        .sql(
          "SELECT tag FROM backup_block WHERE uid=? AND device=?",
          uid,
          device
        )
        .map((x) => x.tag)
    );
    return {
      needsKey,
      missing: [...new Set(tags.filter((tag) => !present.has(tag)))],
    };
  }
  check(current?.staging === manifest, "stale");
  if (r.action === "backup_auto_put") {
    check(
      Array.isArray(r.blocks) && r.blocks.length > 0 && r.blocks.length <= 6
    );
    for (const { tag, box } of r.blocks) {
      check(
        tags.includes(tag) &&
          typeof box === "string" &&
          box.length >= 40 &&
          box.length <= 699100 &&
          box.length % 4 === 0 &&
          !/[^a-zA-Z0-9+/=]/.test(box),
        "backupInvalid"
      );
    }
    if (planBackup) return { uid, device, parts: r.blocks.map((b) => b.box) };
    if (stage) check(stage.uid === uid && stage.device === device);
    for (const [i, { tag, box }] of r.blocks.entries()) {
      if (
        db.one(
          "SELECT 1 FROM backup_block WHERE uid=? AND device=? AND tag=?",
          uid,
          device,
          tag
        )
      ) {
        if (stage)
          db.sql("UPDATE split_gc SET due=0 WHERE ref=?", stage.refs[i]);
        continue;
      }
      db.sql(
        "INSERT INTO backup_block VALUES(?,?,?,?)",
        uid,
        device,
        tag,
        commitBlock(db, stage, i, box)
      );
    }
    return { ok: true };
  }
  check(r.action === "backup_auto_finish");
  const sizes = new Map(
    db
      .sql(
        "SELECT tag,CASE WHEN substr(data,1,6)='ptx:b:' THEN cast(substr(data,7) AS INTEGER) ELSE length(data) END AS n FROM backup_block WHERE uid=? AND device=?",
        uid,
        device
      )
      .map((x) => [x.tag, x.n])
  );
  check(
    tags.every((t) => sizes.has(t)),
    "stale"
  );
  const size = tags.reduce((n, t) => n + sizes.get(t), 0);
  db.sql(
    "UPDATE backup_device SET created=?,size=?,manifest=?,staging=NULL WHERE uid=? AND device=?",
    now,
    size,
    manifest,
    uid,
    device
  );
  db.sql(
    "DELETE FROM backup_block WHERE uid=? AND device=? AND tag NOT IN (SELECT value FROM json_each(?))",
    uid,
    device,
    manifest
  );
  return { complete: true, created: now, size };
}
