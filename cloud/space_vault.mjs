// Synchronous authenticated encryption keeps authorization, retrieval and
// revocation inside Directory's SQLite transaction. The KEK is a Worker secret.
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  hkdfSync,
} from "node:crypto";
import { Buffer } from "node:buffer";

const prefix = "pt-v1:";
export function createVault(secret) {
  if (!/^[a-f0-9]{64}$/.test(secret || ""))
    throw Error("Missing SPACE_VAULT_KEY");
  const master = Buffer.from(secret, "hex");
  function key([purpose, scope]) {
    return hkdfSync(
      "sha256",
      master,
      Buffer.from(scope),
      "pengtou/v1/" + purpose,
      32
    );
  }
  return {
    seal(path, value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key(path), iv);
      cipher.setAAD(Buffer.from(JSON.stringify(path)));
      const data = Buffer.concat([
        iv,
        cipher.update(value, "utf8"),
        cipher.final(),
        cipher.getAuthTag(),
      ]);
      return prefix + data.toString("base64");
    },
    open(path, box) {
      if (!box.startsWith(prefix)) throw Error("Unsealed content");
      const data = Buffer.from(box.slice(prefix.length), "base64");
      const cipher = createDecipheriv(
        "aes-256-gcm",
        key(path),
        data.subarray(0, 12)
      );
      cipher.setAuthTag(data.subarray(-16));
      cipher.setAAD(Buffer.from(JSON.stringify(path)));
      return Buffer.concat([
        cipher.update(data.subarray(12, -16)),
        cipher.final(),
      ]).toString("utf8");
    },
  };
}

export function messageBox(db, cid, sender, nonce, body) {
  return db.vault.seal(["message", cid, sender, nonce], body);
}

export function messageText(db, cid, row) {
  return readField(
    db,
    "chat_message",
    row.seq,
    ["message", cid, row.sender, row.nonce],
    row.body
  );
}
export function readField(db, table, id, path, value) {
  // Only pre-upgrade rows above the committed migration cursor may be clear.
  if (
    db.legacyVault &&
    db.one(
      "SELECT 1 FROM vault_upgrade WHERE tab=? AND pos<? AND high>=?",
      table,
      id,
      id
    )
  )
    return value;
  return db.vault.open(path, value);
}

const targets = {
  chat_message: (row) => ({
    body: ["message", row.cid, row.sender, row.nonce],
  }),
  owner_twin_turn: (row) => ({
    query: ["query", row.uid, row.twin, row.nonce],
    reply: ["reply", row.uid, row.twin, row.nonce],
  }),
  hosted: (row) => ({ cards: ["host", row.uid, row.cid] }),
  host_feed: (row) => ({ cards: ["feed", row.uid, row.cid] }),
  resource_sync: (row) => ({ catalog: ["catalog", row.uid, row.revision] }),
  offline_share: (row) => ({
    items: ["digest", row.uid, row.cid, row.revision],
  }),
};

export function initializeVault(db) {
  db.store.sql.exec(
    "CREATE TABLE IF NOT EXISTS vault_upgrade(tab TEXT PRIMARY KEY,pos INTEGER,high INTEGER);"
  );
  db.store.sql.exec(
    "CREATE TABLE IF NOT EXISTS vault_check(id INTEGER PRIMARY KEY,box TEXT NOT NULL);"
  );
  const path = ["check", "pilot-v1"];
  const mark = db.one("SELECT box FROM vault_check WHERE id=1");
  if (!mark) {
    db.sql(
      "INSERT INTO vault_check VALUES(1,?)",
      db.vault.seal(path, "configured")
    );
  } else if (db.vault.open(path, mark.box) !== "configured")
    throw Error("Wrong space vault");
  for (const table of Object.keys(targets)) {
    db.sql(
      `INSERT OR IGNORE INTO vault_upgrade SELECT ?,0,coalesce(max(rowid),0) FROM ${table}`,
      table
    );
  }
  db.legacyVault = !!db.one("SELECT 1 FROM vault_upgrade WHERE pos<high");
}

// Rowids for non-AUTOINCREMENT tables can be reused. Drain those before
// accepting new writes. The large message streams advance in bounded batches.
export function upgradeVault(db) {
  if (!db.legacyVault) return;
  for (const { tab, pos, high } of db.sql(
    "SELECT * FROM vault_upgrade WHERE pos<high"
  )) {
    if (!Object.hasOwn(targets, tab)) throw Error("Unknown vault table");
    const stream = tab === "chat_message" || tab === "owner_twin_turn";
    const limit =
      tab === "chat_message"
        ? 128
        : tab === "owner_twin_turn" || tab === "resource_sync"
        ? 4
        : 32;
    let cursor = pos;
    do {
      const rows = db.sql(
        `SELECT rowid AS rid,* FROM ${tab} WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT ?`,
        cursor,
        high,
        limit
      );
      for (const row of rows) {
        const fields = Object.entries(targets[tab](row)).filter(
          ([field]) => row[field] != null
        );
        if (fields.length)
          db.sql(
            `UPDATE ${tab} SET ${fields
              .map(([k]) => k + "=?")
              .join(",")} WHERE rowid=?`,
            ...fields.map(([field, path]) => db.vault.seal(path, row[field])),
            row.rid
          );
      }
      cursor = rows.length === limit ? rows.at(-1).rid : high;
    } while (!stream && cursor < high);
    db.sql("UPDATE vault_upgrade SET pos=? WHERE tab=?", cursor, tab);
  }
}
