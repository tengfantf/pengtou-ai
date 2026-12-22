import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

// A part fits in a 1 MiB RPC after base64, and in one encrypted SQLite row.
const CHUNK = 672 * 1024;
const MAX = 32 * 1024 * 1024;
export const fileSchema = `
 CREATE TABLE IF NOT EXISTS chat_file(
 id TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES account ON DELETE CASCADE,
 cid TEXT REFERENCES conversation ON DELETE CASCADE, twin TEXT,
 seq INTEGER UNIQUE REFERENCES chat_message ON DELETE CASCADE,
 turn INTEGER UNIQUE REFERENCES owner_twin_turn ON DELETE CASCADE,
 size INTEGER NOT NULL, name TEXT NOT NULL, expires INTEGER);
 CREATE INDEX IF NOT EXISTS chat_file_expiry ON chat_file(expires) WHERE expires IS NOT NULL;
 CREATE INDEX IF NOT EXISTS chat_file_pending ON chat_file(uid) WHERE expires IS NOT NULL;
 CREATE TABLE IF NOT EXISTS chat_file_part(
 id TEXT REFERENCES chat_file ON DELETE CASCADE, part INTEGER, hash TEXT, data TEXT NOT NULL,
 PRIMARY KEY(id,part))`;

export function metadata(db, row) {
  return {
    id: row.id,
    size: row.size,
    cid: row.cid,
    name: db.vault.open(["filename", row.uid, row.id], row.name),
  };
}

function complete(db, ctx, id, cid, twin) {
  const { me, check } = ctx;
  const row = db.one(
    "SELECT * FROM chat_file WHERE id=? AND uid=? AND cid IS ? AND twin IS ?",
    id,
    me.id,
    cid,
    twin
  );
  check(
    row &&
      row.expires > ctx.now &&
      db.one("SELECT count(*) n FROM chat_file_part WHERE id=?", id).n === Math.ceil(row.size / CHUNK),
    "chatFile"
  );
  return row;
}

export function publishFile(db, ctx, seq) {
  const { attachment, cid } = ctx.r;
  complete(db, ctx, attachment, cid, null);
  db.sql("UPDATE chat_file SET seq=?,expires=NULL WHERE id=?", seq, attachment);
}

// Private attachments belong to the owner's history only. Do not pass file
// content or filenames to the task matcher, model context or auto-replies.
function publishPrivate(db, ctx, twin) {
  const { r, me, check, label } = ctx;
  const { attachment, body } = r;
  check(typeof body === "string" && body.trim() && body.length <= 400, "chatText");
  const old = db.one(
    "SELECT turn FROM chat_file WHERE id=? AND uid=? AND twin=?",
    attachment,
    me.id,
    twin
  );
  if (old?.turn) {
    const row = db.one("SELECT query FROM owner_twin_turn WHERE seq=?", old.turn);
    check(db.vault.open(["query", me.id, twin, attachment], row.query) === body.trim(), "chatFile");
    return { ok: true };
  }
  complete(db, ctx, attachment, null, twin);
  const { seq } = db.one(
    "INSERT INTO owner_twin_turn(uid,nonce,twin,name,sent,kind,query,reply) VALUES(?,?,?,?,?,'file',?,?) RETURNING seq",
    me.id,
    attachment,
    twin,
    label(r.twinName),
    Date.now(),
    db.vault.seal(["query", me.id, twin, attachment], body.trim()),
    db.vault.seal(["reply", me.id, twin, attachment], "")
  );
  db.sql("UPDATE chat_file SET turn=?,expires=NULL WHERE id=?", seq, attachment);
  return { ok: true };
}

export function fileAction(db, ctx, room) {
  const { r, me, check, now } = ctx;
  const { attachment: id, part, size, data, name } = r;
  const cid = room ? room.id : null;
  const twin = room ? null : r.twinId;
  check(typeof id === "string" && /^[a-f0-9]{32}$/.test(id), "chatFile");
  if (!room) check(typeof twin === "string" && /^(default|[a-f0-9]{24})$/.test(twin), "chatFile");
  if (r.action === "im_file_private") {
    check(!room);
    return publishPrivate(db, ctx, twin);
  }
  check(Number.isSafeInteger(part) && part >= 0 && part < Math.ceil(MAX / CHUNK), "chatFile");
  const path = ["attachment", id, part];
  if (r.action === "im_file_get") {
    // Recheck membership and the join boundary on every part, including
    // when split storage resumes this transaction after a remote read.
    const file = db.one("SELECT uid,cid,twin,seq,turn FROM chat_file WHERE id=?", id);
    check(
      room
        ? file?.cid === cid && file.seq > room.start
        : file?.uid === me.id && file.twin === twin && file.turn,
      "chatGone"
    );
    const row = db.one("SELECT data FROM chat_file_part WHERE id=? AND part=?", id, part);
    check(row, "chatFile");
    return { data: db.vault.open(path, row.data) };
  }
  check(r.action === "im_file_put" && (!room || room.human || (room.bot && r.byAccount)), "actor");
  check(
    Number.isSafeInteger(size) &&
      size > 0 &&
      size <= MAX &&
      typeof name === "string" &&
      name.trim() &&
      name.length <= 200 &&
      !/[\p{C}/\\:]/u.test(name),
    "chatFile"
  );
  const bytes = Math.min(CHUNK, size - part * CHUNK);
  check(bytes > 0 && typeof data === "string" && data.length === Math.ceil(bytes / 3) * 4, "chatFile");
  const raw = Buffer.from(data, "base64");
  check(raw.length === bytes && raw.toString("base64") === data, "chatFile");
  db.sql("DELETE FROM chat_file WHERE id IN (SELECT id FROM chat_file WHERE expires<=? LIMIT 4)", now);
  const file = db.one("SELECT * FROM chat_file WHERE id=?", id);
  if (!file) {
    check(
      part === 0 &&
        db.one("SELECT count(*) n FROM chat_file WHERE uid=? AND expires IS NOT NULL", me.id).n < 8,
      "chatFile"
    );
    db.sql(
      "INSERT INTO chat_file(id,uid,cid,twin,size,name,expires) VALUES(?,?,?,?,?,?,?)",
      id,
      me.id,
      cid,
      twin,
      size,
      db.vault.seal(["filename", me.id, id], name),
      now + 3600
    );
  } else {
    check(
      file.uid === me.id &&
        file.cid === cid &&
        file.twin === twin &&
        file.size === size &&
        metadata(db, file).name === name,
      "chatFile"
    );
  }
  const hash = createHash("sha256").update(raw).digest("hex");
  const prior = db.one("SELECT hash FROM chat_file_part WHERE id=? AND part=?", id, part);
  if (prior) check(prior.hash === hash, "chatFile");
  else {
    check(!file || file.expires, "chatFile");
    db.sql("INSERT INTO chat_file_part VALUES(?,?,?,?)", id, part, hash, db.vault.seal(path, data));
  }
  return { ok: true };
}
