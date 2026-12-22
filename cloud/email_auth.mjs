// Password records live in account.secret. Legacy hex digests are never accepted.

import { address } from "./messages.mjs";
import { emailProof, verifyCode, consumeCode } from "./email_codes.mjs";

export const authSchema = [
  "CREATE TABLE IF NOT EXISTS initial_password(uid TEXT PRIMARY KEY REFERENCES account ON DELETE CASCADE, box TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS pending_email(uid TEXT PRIMARY KEY REFERENCES account ON DELETE CASCADE, email TEXT NOT NULL UNIQUE COLLATE NOCASE)",
  "CREATE TABLE IF NOT EXISTS password_limit(bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS password_expiry ON password_limit(expires)",
].join(";");

export function initialPassword() {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => alphabet[b & 63]).join("");
}

export async function passwordRecord(
  env,
  password,
  salt = crypto.randomUUID(),
) {
  if (!/^[a-f0-9]{64}$/.test(env.PASSWORD_PEPPER || ""))
    throw new Error("Password configuration missing");
  const enc = new TextEncoder();
  const pepper = await crypto.subtle.importKey(
    "raw",
    enc.encode(env.PASSWORD_PEPPER),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const value = await crypto.subtle.sign("HMAC", pepper, enc.encode(password));
  const base = await crypto.subtle.importKey("raw", value, "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: enc.encode(salt),
      iterations: 100000,
      hash: "SHA-256",
    },
    base,
    256,
  );
  return ["pw1", salt, btoa(String.fromCharCode(...new Uint8Array(bits)))].join(
    ":",
  );
}

function owner(db, email) {
  return db.one(
    "SELECT a.id,a.secret,e.email FROM account a LEFT JOIN verified_email e ON a.id=e.uid LEFT JOIN pending_email p ON a.id=p.uid WHERE (e.email=? OR (e.uid IS NULL AND p.email=?)) AND NOT EXISTS(SELECT 1 FROM person_org WHERE employee=a.id)",
    email,
    email,
  );
}

function current(db, token, now, check, disabled) {
  const row = db.one(
    "SELECT s.uid,e.email FROM session s LEFT JOIN verified_email e ON e.uid=s.uid WHERE s.token=? AND s.expires>? AND NOT EXISTS(SELECT 1 FROM person_org WHERE employee=s.uid)",
    token || "",
    now,
  );
  check(row && !disabled(db, row.uid), "expired");
  return row;
}

// Re-evaluated after asynchronous work, inside the directory transaction.
export function eligible(db, p, now, check, disabled) {
  const { purpose, email, token } = p;
  const found = owner(db, email);
  if (purpose === "register") return check(!found, "emailTaken");
  if (purpose === "login") {
    check(
      found && !disabled(db, found.id) && (!p.uid || p.uid === found.id),
      "login",
    );
    return found;
  }
  const me = current(db, token, now, check, disabled);
  if (purpose === "bind") {
    check(!me.email, "emailBound");
    check(!found || found.id === me.uid, "emailTaken");
  } else if (purpose === "newEmail") {
    check(me.email && me.email !== email, "sameEmail");
    check(!found, "emailTaken");
  } else check(me.email && me.email === email, "identity");
  return me;
}

function limit(db, bucket, max, now, check) {
  const row = db.one(
    "SELECT attempts FROM password_limit WHERE bucket=?",
    bucket,
  );
  check(!row || row.attempts < max, "passwordLimit");
  db.sql(
    "INSERT INTO password_limit VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1",
    bucket,
    now + 900,
  );
}

async function byPassword(db, r, req, hash, check) {
  const email = address(r.email, check);
  check(
    typeof r.password === "string" &&
      r.password.length > 0 &&
      r.password.length <= 128,
    "login",
  );
  const bucket = await hash("password:" + email);
  const ip = "ip:" + (req.headers.get("X-Mail-Origin") || "unknown");
  const now = Math.floor(Date.now() / 1000);
  db.store.transactionSync(() => {
    db.sql("DELETE FROM password_limit WHERE expires<=?", now);
    limit(db, ip, 50, now, check);
    limit(db, bucket, 8, now, check);
  });
  const row = owner(db, email);
  const hasPassword = row?.email && row.secret.startsWith("pw1:");
  const candidate = await passwordRecord(
    db.mail,
    r.password,
    hasPassword ? row.secret.split(":")[1] : undefined,
  );
  check(hasPassword && candidate === row.secret, "login");
  return { email, uid: row.id, record: candidate, bucket, ip };
}

export async function prepareAuth(db, r, f, req, hash, check, disabled) {
  const action = r.action;
  const creating = ["register", "create", "join"].includes(action);
  const kinds = {
    bindEmail: "bind",
    changePassword: "password",
    changeEmail: "oldEmail",
    login: "login",
    close: "close",
  };
  if (!creating && !Object.hasOwn(kinds, action) && action !== "emailCode")
    return null;
  check(r.key === undefined, "emailLoginRequired");
  if (action === "login" && r.password !== undefined)
    return { passwordLogin: await byPassword(db, r, req, hash, check) };
  const purpose =
    action === "emailCode"
      ? r.purpose || (f.token ? "bind" : "register")
      : creating
        ? "register"
        : kinds[action];
  check(
    [
      "register",
      "bind",
      "login",
      "password",
      "oldEmail",
      "newEmail",
      "close",
    ].includes(purpose),
  );
  check(
    ["register", "login"].includes(purpose) ? !f.token : !!f.token,
    "identity",
  );
  const proofs = [];
  async function add(kind, fields) {
    const p = {
      email: address(fields.email, check),
      purpose: kind,
      token: f.token,
    };
    const row = eligible(db, p, Math.floor(Date.now() / 1000), check, disabled);
    if (kind === "login") p.uid = row.id;
    if (kind === "newEmail") p.old = row.email;
    proofs.push(await emailProof(db, fields, p, hash, check));
  }
  await add(purpose, r);
  if (action === "emailCode") return { send: proofs[0] };
  if (action === "changeEmail")
    await add("newEmail", {
      email: r.newEmail,
      emailCode: r.newEmailCode,
      emailChallenge: r.newEmailChallenge,
    });
  const state = { proofs };
  if (action === "changePassword")
    state.bucket = await hash("password:" + proofs[0].email);
  if (action === "changePassword") {
    check(
      typeof r.password === "string" &&
        r.password.length >= 8 &&
        r.password.length <= 128 &&
        r.password.trim(),
      "passwordInvalid",
    );
  }
  if (
    creating ||
    action === "bindEmail" ||
    action === "changePassword" ||
    (action === "login" && !owner(db, proofs[0].email)?.email)
  ) {
    const error = db.store.transactionSync(() =>
      verifyCode(db, proofs[0], Math.floor(Date.now() / 1000)),
    );
    if (error) return { error };
    if (action !== "changePassword") state.initial = initialPassword();
    state.record = await passwordRecord(db.mail, state.initial || r.password);

  }
  return state;
}

function revokeOthers(db, uid, token) {
  db.sql(
    "DELETE FROM session WHERE token IN (SELECT child FROM space_session JOIN session ON parent=token WHERE uid=? AND parent!=?)",
    uid,
    token,
  );
  db.sql("DELETE FROM session WHERE uid=? AND token!=?", uid, token);
  db.sql(
    "DELETE FROM proof WHERE uid=? OR uid IN (SELECT employee FROM person_org WHERE person=?)",
    uid,
    uid,
  );
}

// All checks, consumption, credential updates and session creation commit together.
export function applyAuth(db, auth, f, now, check, disabled, bindEmail, log) {
  if (auth.passwordLogin) {
    const { uid, email, record, bucket, ip } = auth.passwordLogin;
    const row = owner(db, email);
    check(
      row?.id === uid &&
        row.email &&
        row.secret === record &&
        !disabled(db, uid),
      "login",
    );
    db.sql("DELETE FROM password_limit WHERE bucket=?", bucket);
    db.sql(
      "UPDATE password_limit SET attempts=max(0,attempts-1) WHERE bucket=?",
      ip,
    );
    f.loginId = uid;
    return;
  }
  const [p, next] = auth.proofs;
  const row = eligible(db, p, now, check, disabled);
  if (next) eligible(db, next, now, check, disabled);
  for (const proof of auth.proofs) {
    const error = verifyCode(db, proof, now);
    if (error) return { error };
  }
  for (const proof of auth.proofs) consumeCode(db, proof, now);
  f.verifiedEmail = p.email;
  if (p.purpose === "register") {
    f.passwordRecord = auth.record;
    return;
  }
  if (p.purpose === "close") {
    f.closeVerified = true;
    return;
  }
  if (p.purpose === "login") {
    f.loginId = row.id;
    if (row.email) return;
    check(auth.record, "login");
    bindEmail(db, row.id, p.email, check);
  }
  const uid = row.uid || row.id;
  if (p.purpose === "oldEmail") {
    check(next && next.old === p.email, "identity");
    db.sql("UPDATE verified_email SET email=? WHERE uid=?", next.email, uid);
    db.sql("DELETE FROM initial_password WHERE uid=?", uid);
    log(db, now, "修改邮箱", uid);
  }
  if (auth.record) {
    db.sql("UPDATE account SET secret=? WHERE id=?", auth.record, uid);
    db.sql("DELETE FROM login_vault WHERE uid=?", uid);
    db.sql("DELETE FROM initial_password WHERE uid=?", uid);
    db.sql("DELETE FROM pending_email WHERE uid=?", uid);
    if (p.purpose === "password") {
      db.sql("DELETE FROM password_limit WHERE bucket=?", auth.bucket);
      log(db, now, "修改密码", uid);
    }
  }
  if (p.token) revokeOthers(db, uid, p.token);
}
