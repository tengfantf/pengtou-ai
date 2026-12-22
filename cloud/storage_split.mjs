import { createHash, randomUUID } from "node:crypto";
import {
  internal,
  lanes,
  moveVectors,
  deleteVector,
} from "./search_shards.mjs";
import { upgradeVault } from "./space_vault.mjs";

const fields = {
  chat_message: ["body"],
  chat_file_part: ["data"],
  owner_twin_turn: ["query", "reply"],
  backup_part: ["data"],
  backup_block: ["data"],
  match_doc: [],
};
const digest = (s) => createHash("sha256").update(s).digest("hex");
const isRef = (s) =>
  typeof s === "string" &&
  /^ptx:[bc]:\d+:[a-f0-9]{64}:[a-f0-9-]{36}:[a-f0-9]{64}$/.test(s);
function reference(tab, row, value) {
  const backup = tab.startsWith("backup_");
  if (!backup && !value.startsWith("pt-v1:")) throw Error("Unsealed message");
  const group =
    tab === "chat_message"
      ? [row.cid, Math.floor(row.seq / 10000)]
      : tab === "owner_twin_turn"
      ? [row.uid, row.twin, Math.floor(row.seq / 256)]
      : [row.id ?? row.uid, row.device];
  return [
    "ptx",
    backup || tab === "chat_file_part" ? "b" : "c",
    value.length,
    digest(JSON.stringify([tab, ...group])),
    randomUUID(),
    digest(value),
  ].join(":");
}
function verified(ref, value) {
  const parts = ref.split(":");
  if (
    !isRef(ref) ||
    typeof value !== "string" ||
    value.length !== Number(parts[2]) ||
    digest(value) !== parts[5]
  )
    throw new Unavailable();
  return value;
}
export class Unavailable extends Error {}
export class HistoryShard {
  constructor(state) {
    this.store = state.storage;
    this.store.sql.exec(
      "CREATE TABLE IF NOT EXISTS history(ref TEXT PRIMARY KEY,box TEXT NOT NULL);"
    );
  }
  async fetch(req) {
    const { op, refs, box } = await req.json();
    if (!refs.every((ref) => isRef(ref) && ref.startsWith("ptx:c:")))
      return new Response(null, { status: 400 });
    const sql = (...p) => this.store.sql.exec(...p).toArray();
    if (op === "put")
      sql(
        "INSERT OR IGNORE INTO history VALUES(?,?)",
        refs[0],
        verified(refs[0], box)
      );
    else if (op === "delete") sql("DELETE FROM history WHERE ref=?", refs[0]);
    else if (op !== "read") return new Response(null, { status: 400 });
    return Response.json(
      op === "delete"
        ? []
        : sql(
            "SELECT ref,box FROM history WHERE ref IN (SELECT value FROM json_each(?))",
            JSON.stringify(refs)
          )
    );
  }
}
const history = (db, op, refs, box) =>
  internal(db.mail.HISTORY, "history-v1/" + refs[0].split(":")[3], {
    op,
    refs,
    box,
  });
const objectKey = (ref) => "backup/v1/" + ref;
async function readValues(db, refs) {
  const result = new Map(),
    groups = new Map();
  for (const ref of new Set(refs)) {
    const key = ref.startsWith("ptx:b:") ? ref : ref.split(":")[3];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ref);
  }
  const queue = [...groups.values()];
  await Promise.all(
    Array.from({ length: Math.min(5, queue.length) }, async () => {
      while (queue.length) {
        const group = queue.pop(),
          ref = group[0];
        if (ref.startsWith("ptx:b:")) {
          const file = await db.mail.BACKUP_FILES.get(objectKey(ref));
          result.set(ref, verified(ref, await file?.text()));
        } else {
          for (const { ref, box } of await history(db, "read", group))
            result.set(ref, verified(ref, box));
          for (const key of group)
            if (!result.has(key)) throw new Unavailable();
        }
      }
    })
  );
  return result;
}

// Only resolve references in the four trusted SQL projections. An exception
// rolls back the entire synchronous transaction before any network operation.
class Need extends Error {
  constructor(refs) {
    super();
    this.refs = refs;
  }
}
export function resolveRows(db, q, rows) {
  if (!db.payloadCache || !rows.length) return rows;
  const tab = q
    .match(
      /\b(?:chat_message|chat_file_part|owner_twin_turn|backup_part|backup_block)\b/i
    )?.[0]
    .toLowerCase();
  if (!tab) return rows;
  const missing = [];
  for (const row of rows)
    for (const field of fields[tab]) {
      const ref = row[field];
      if (!isRef(ref)) continue;
      if (db.payloadCache.has(ref)) row[field] = db.payloadCache.get(ref);
      else missing.push(ref);
    }
  if (missing.length) throw new Need(missing);
  return rows;
}
export async function authorizedTransaction(db, fn) {
  if (!db.split) return db.store.transactionSync(fn);
  const cache = new Map();
  let size = 0;
  for (let retry = 0; retry < 64; retry++) {
    try {
      return db.store.transactionSync(() => {
        db.payloadCache = cache;
        try {
          return fn();
        } finally {
          db.payloadCache = null;
        }
      });
    } catch (e) {
      if (!(e instanceof Need)) throw e;
      for (const ref of new Set(e.refs)) size += Number(ref.split(":")[2]);
      if (size > 24000000) throw new Unavailable();
      try {
        for (const [ref, value] of await readValues(db, e.refs))
          cache.set(ref, value);
      } catch {
        throw new Unavailable();
      }
    }
  }
  throw new Unavailable();
}

const queues = ["split_gc", "split_remove", "split_move"];
const retryFields = "tries INTEGER DEFAULT 0,due INTEGER DEFAULT 0";
export function initializeSplit(db) {
  const mode = db.mail?.DATA_PLANE;
  const installed = db.one(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='split_state'"
  );
  if (!mode && !installed) return;
  if (
    !["split-v1", "restore-v1"].includes(mode) ||
    !db.mail.HISTORY ||
    !db.mail.SEARCH ||
    !db.mail.BACKUP_FILES
  )
    throw Error("Missing split storage configuration");
  db.split = { movingOut: mode === "split-v1" };
  db.store.sql
    .exec(`CREATE TABLE IF NOT EXISTS split_state(id INTEGER PRIMARY KEY,mode TEXT);
 CREATE TABLE IF NOT EXISTS split_scan(tab TEXT PRIMARY KEY,pos INTEGER,high INTEGER);
 CREATE TABLE IF NOT EXISTS split_move(id INTEGER PRIMARY KEY AUTOINCREMENT,tab TEXT,rid INTEGER,${retryFields},UNIQUE(tab,rid));
 CREATE TABLE IF NOT EXISTS split_gc(id INTEGER PRIMARY KEY AUTOINCREMENT,ref TEXT UNIQUE,${retryFields});
 CREATE TABLE IF NOT EXISTS split_remove(id INTEGER PRIMARY KEY AUTOINCREMENT,scope TEXT,seq INTEGER UNIQUE,${retryFields});
 CREATE TABLE IF NOT EXISTS split_lanes(scope TEXT,lane INTEGER,n INTEGER,PRIMARY KEY(scope,lane));
 CREATE INDEX IF NOT EXISTS split_move_due ON split_move(due,id);
 CREATE INDEX IF NOT EXISTS split_gc_due ON split_gc(due,id);
 CREATE INDEX IF NOT EXISTS split_remove_due ON split_remove(due,id);
 CREATE TRIGGER IF NOT EXISTS split_published AFTER UPDATE OF ready ON match_doc WHEN old.ready<>2 AND new.ready=2 BEGIN
 INSERT INTO split_lanes VALUES(new.scope,CASE WHEN new.scope='public' THEN (new.seq+new.seq/${lanes})%${lanes} ELSE 0 END,1)
 ON CONFLICT(scope,lane) DO UPDATE SET n=n+1;
 END;
 CREATE TRIGGER IF NOT EXISTS split_restore_vector AFTER UPDATE OF ready ON match_doc WHEN old.ready=2 AND new.ready<>2 BEGIN
 UPDATE split_lanes SET n=n-1 WHERE scope=old.scope AND lane=CASE WHEN old.scope='public' THEN (old.seq+old.seq/${lanes})%${lanes} ELSE 0 END;
 END;`);
  for (const [tab, cols] of Object.entries(fields)) {
    const cleanup =
      tab === "match_doc"
        ? `
 INSERT OR IGNORE INTO split_remove(scope,seq) VALUES(old.scope,old.seq);
 UPDATE split_lanes SET n=n-1 WHERE old.ready=2 AND scope=old.scope AND lane=CASE WHEN old.scope='public' THEN (old.seq+old.seq/${lanes})%${lanes} ELSE 0 END;`
        : cols
            .map(
              (c) =>
                `INSERT OR IGNORE INTO split_gc(ref) SELECT old.${c} WHERE substr(old.${c},1,4)='ptx:';`
            )
            .join("\n");
    db.store.sql
      .exec(`CREATE TRIGGER IF NOT EXISTS split_add_${tab} AFTER INSERT ON ${tab}
 WHEN (SELECT mode FROM split_state WHERE id=1)='split-v1' ${
   tab.startsWith("backup_") ? "AND substr(new.data,1,4)<>'ptx:'" : ""
 } BEGIN
 INSERT OR IGNORE INTO split_move(tab,rid) VALUES('${tab}',new.rowid); END;
 CREATE TRIGGER IF NOT EXISTS split_del_${tab} AFTER DELETE ON ${tab} BEGIN
 DELETE FROM split_move WHERE tab='${tab}' AND rid=old.rowid;
 ${cleanup} END;`);
  }
  if (db.one("SELECT mode FROM split_state WHERE id=1")?.mode !== mode)
    db.store.transactionSync(() => {
      db.sql("INSERT OR REPLACE INTO split_state VALUES(1,?)", mode);
      db.sql("DELETE FROM split_move");
      for (const tab of Object.keys(fields))
        db.sql(
          `INSERT OR REPLACE INTO split_scan SELECT ?,0,coalesce(max(rowid),0) FROM ${tab}`,
          tab
        );
    });
}

function scan(db) {
  if (db.one("SELECT 1 FROM split_move LIMIT 1 OFFSET 96")) return;
  for (const { tab, pos, high } of db.sql(
    "SELECT * FROM split_scan WHERE pos<high"
  )) {
    if (!Object.hasOwn(fields, tab)) throw Error("Unknown migration");
    const rows = db.sql(
      `SELECT rowid AS rid FROM ${tab} WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT 12`,
      pos,
      high
    );
    db.sql(
      "INSERT OR IGNORE INTO split_move(tab,rid) SELECT ?,value->>'rid' FROM json_each(?)",
      tab,
      JSON.stringify(rows)
    );
    db.sql(
      "UPDATE split_scan SET pos=? WHERE tab=?",
      rows.length < 12 ? high : rows.at(-1).rid,
      tab
    );
  }
}

async function movePayload(db, { id, tab, rid }) {
  if (!Object.hasOwn(fields, tab)) throw Error("Unknown migration");
  const row = db.one(`SELECT * FROM ${tab} WHERE rowid=?`, rid);
  if (!row) return;
  const out = db.split.movingOut;
  const cols = fields[tab].filter((c) => isRef(row[c]) !== out);
  if (!cols.length) return;
  const refs = cols.map((c) => (out ? reference(tab, row, row[c]) : row[c]));
  let values = refs;
  if (out) {
    // Persist cleanup intent before the first external write. Only the alarm
    // drains this queue, never concurrently with its own in-flight copies.
    for (const ref of refs) db.sql("INSERT INTO split_gc(ref) VALUES(?)", ref);
    for (const [i, ref] of refs.entries()) {
      const box = row[cols[i]];
      if (ref.startsWith("ptx:b:")) {
        await db.mail.BACKUP_FILES.put(objectKey(ref), box);
        await readValues(db, [ref]);
      } else {
        const [saved] = await history(db, "put", [ref], box);
        if (saved?.ref !== ref) throw new Unavailable();
        verified(ref, saved.box);
      }
    }
  } else {
    const data = await readValues(db, refs);
    values = refs.map((ref) => data.get(ref));
  }
  db.store.transactionSync(() => {
    // The queue id also protects against rowid reuse following a cascade.
    if (!db.one("SELECT 1 FROM split_move WHERE id=?", id)) return;
    if (
      !db.one(
        `UPDATE ${tab} SET ${cols
          .map((c) => c + "=?")
          .join(",")} WHERE rowid=? AND ${cols
          .map((c) => c + "=?")
          .join(" AND ")} RETURNING rowid`,
        ...values,
        rid,
        ...cols.map((c) => row[c])
      )
    )
      throw Error("Payload changed");
    for (const ref of refs)
      db.sql(
        out
          ? "DELETE FROM split_gc WHERE ref=?"
          : "INSERT OR IGNORE INTO split_gc(ref) VALUES(?)",
        ref
      );
  });
}

async function cleanup(db, ref) {
  if (!isRef(ref)) throw Error("Invalid reference");
  if (ref.startsWith("ptx:b:"))
    await db.mail.BACKUP_FILES.delete(objectKey(ref));
  else await history(db, "delete", [ref]);
}

export function nextDue(db) {
  if (
    db.legacyVault ||
    (db.one("SELECT 1 FROM split_scan WHERE pos<high") &&
      !db.one("SELECT 1 FROM split_move LIMIT 1 OFFSET 96"))
  )
    return 0;
  return db.one(
    "SELECT min(due) AS due FROM (SELECT min(expires)*1000 AS due FROM chat_file WHERE expires IS NOT NULL UNION ALL " +
      queues
        .map((t) => "SELECT min(due) AS due FROM " + t)
        .join(" UNION ALL ") +
      ")"
  ).due;
}
export async function schedule(db) {
  if (!db.split || db.draining) return;
  const due = nextDue(db);
  if (due == null) return;
  const at = Math.max(Date.now() + 150, due);
  const old = await db.store.getAlarm();
  if (old == null || old > at) await db.store.setAlarm(at);
}

export async function drain(db) {
  if (!db.split || db.draining) return;
  db.draining = true;
  try {
    if (db.legacyVault) {
      db.store.transactionSync(() => upgradeVault(db));
      db.legacyVault = !!db.one("SELECT 1 FROM vault_upgrade WHERE pos<high");
      return;
    }
    db.sql("DELETE FROM chat_file WHERE id IN (SELECT id FROM chat_file WHERE expires<=unixepoch() LIMIT 4)");
    db.store.transactionSync(() => scan(db));
    for (const table of queues) {
      // Chat bodies are limited to 1,000 characters. Give bursts of chat
      // more throughput without enlarging the AI or large-object batches.
      const pending = db.sql(
        `SELECT * FROM ${table} WHERE due<=? ORDER BY due,id LIMIT ?`,
        Date.now(),
        table === "split_move" ? 48 : 12
      );
      const jobs = pending.filter((j, i) => i < 12 || j.tab === "chat_message");
      const run = async (job, work) => {
        try {
          await work();
          db.sql(`DELETE FROM ${table} WHERE id=?`, job.id);
        } catch {
          db.sql(
            `UPDATE ${table} SET tries=tries+1,due=? WHERE id=?`,
            Date.now() + Math.min(300000, 1000 * 2 ** job.tries),
            job.id
          );
        }
      };
      if (table === "split_move")
        await moveVectors(
          db,
          jobs.filter((j) => j.tab === "match_doc"),
          run
        );
      const rest = jobs.filter((j) => j.tab !== "match_doc");
      for (let i = 0; i < rest.length; i += 4)
        await Promise.all(
          rest
            .slice(i, i + 4)
            .map((j) =>
              run(j, () =>
                table === "split_gc"
                  ? cleanup(db, j.ref)
                  : table === "split_remove"
                  ? deleteVector(db, j.scope, j.seq)
                  : movePayload(db, j)
              )
            )
        );
    }
  } finally {
    db.draining = false;
    await schedule(db);
  }
}

// New backup data goes directly to R2. A short lease owns each staged object
// until a second authenticated transaction commits its reference.
export async function stageBackup(db, { parts, ...owner }) {
  const tab = owner.id ? "backup_part" : "backup_block";
  const refs = parts.map((value) => reference(tab, owner, value));
  db.store.transactionSync(() => {
    for (const ref of refs)
      db.sql(
        "INSERT INTO split_gc(ref,due) VALUES(?,?)",
        ref,
        Date.now() + 3600000
      );
  });
  await schedule(db);
  try {
    for (let start = 0; start < refs.length; start += 4) {
      const writes = await Promise.allSettled(
        refs.slice(start, start + 4).map(async (ref, i) => {
          await db.mail.BACKUP_FILES.put(objectKey(ref), parts[start + i]);
          await readValues(db, [ref]);
        })
      );
      if (writes.some((x) => x.status === "rejected")) throw new Unavailable();
    }
    return { ...owner, refs };
  } catch {
    for (const ref of refs)
      db.sql("UPDATE split_gc SET due=0 WHERE ref=?", ref);
    throw new Unavailable();
  }
}

// Only the authenticated platform route exposes counts. Never include keys,
// filenames, tenant IDs, search terms, message content or object references.
export function splitStatus(db) {
  if (!db.split) return { mode: "inline" };
  const queuesByName = {};
  for (const table of queues)
    queuesByName[table] = db.one(
      `SELECT count(*) pending,coalesce(sum(tries>0),0) retrying,min(due) next FROM ${table}`
    );
  const scans = db.sql("SELECT tab,pos,high FROM split_scan ORDER BY tab");
  return {
    mode: db.mail.DATA_PLANE,
    vaultPending: db.legacyVault,
    queues: queuesByName,
    scans,
    indexed: db.one("SELECT coalesce(sum(n),0) n FROM split_lanes").n,
    idle:
      !db.legacyVault &&
      scans.every((s) => s.pos === s.high) &&
      Object.values(queuesByName).every((q) => q.pending === 0),
  };
}
