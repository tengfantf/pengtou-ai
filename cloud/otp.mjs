// Shared challenge policy, audit events, rate limits and proof binding.
import { mailConfig } from "./mailer.mjs";

export const codeSchema = [
  "CREATE TABLE IF NOT EXISTS email_code(id TEXT PRIMARY KEY, address TEXT NOT NULL, scope TEXT NOT NULL, origin TEXT NOT NULL, sent INTEGER NOT NULL, verifier TEXT, tries INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS email_dest ON email_code(address,sent)",
  "CREATE INDEX IF NOT EXISTS email_origin ON email_code(origin,sent)",
  "CREATE INDEX IF NOT EXISTS email_sent ON email_code(sent)",
  "CREATE TABLE IF NOT EXISTS mail_event(id TEXT PRIMARY KEY, sent INTEGER NOT NULL, purpose TEXT NOT NULL, state TEXT NOT NULL, verified INTEGER)",
  "CREATE INDEX IF NOT EXISTS mail_event_time ON mail_event(sent)",
].join(";");

export const codePolicy = {
  seconds: 300,
  cooldown: 60,
  guesses: 5,
  perAddress: 10,
  perOrigin: 30,
};

export function mailReport(db, now) {
  const since = now - 86400;
  const totals = db.one(
    "SELECT count(*) requests,count(CASE WHEN state IN ('queued','simulated') THEN 1 END) accepted,count(verified) verified,count(CASE WHEN state NOT IN ('queued','simulated') THEN 1 END) failed FROM mail_event WHERE sent>?",
    since,
  );
  const recent = db.sql(
    "SELECT e.sent,e.purpose,e.state,e.verified,c.tries,c.verifier IS NOT NULL AS active FROM mail_event e LEFT JOIN email_code c USING(id) WHERE e.sent>? ORDER BY e.sent DESC,e.rowid DESC LIMIT 20",
    since,
  );
  return {
    config: mailConfig(db.mail),
    policy: codePolicy,
    now,
    totals,
    recent,
  };
}

export async function challenge(r, proof, hash, check) {
  const { email, purpose, token, uid, old } = proof;
  const scope = await hash(JSON.stringify([purpose, token, uid, old]));
  const target = await hash("email:" + email);
  if (r.action === "emailCode") return { ...proof, scope, target };
  const { emailChallenge: id, emailCode: code } = r;
  check(
    typeof id === "string" &&
      /^[a-f0-9]{32}$/.test(id) &&
      typeof code === "string" &&
      /^[0-9]{6}$/.test(code),
    "emailCodeInvalid",
  );
  return { ...proof, scope, target, id, code };
}

export function reserve(db, req, {scope, target}, id, check, validate) {
  const origin = req.headers.get("X-Mail-Origin") || "unknown";
  const now = Math.floor(Date.now() / 1000);
  db.store.transactionSync(() => {
    db.sql("DELETE FROM email_code WHERE sent<=?", now - 86400);
    validate(now);
    const recent = db.one(
      "SELECT count(*) n,max(sent) last FROM email_code WHERE address=?",
      target,
    );
    check(!recent.n || recent.last <= now - codePolicy.cooldown, "emailWait");
    check(recent.n < codePolicy.perAddress, "emailLimit");
    check(
      db.one(
        "SELECT count(*) n FROM email_code WHERE origin=? AND sent>?",
        origin,
        now - 3600,
      ).n < codePolicy.perOrigin,
      "emailLimit",
    );
    db.sql("DELETE FROM mail_event WHERE sent<=?", now - 86400);
    db.sql(
      "INSERT INTO email_code(id,address,scope,origin,sent) VALUES(?,?,?,?,?)",
      id,
      target,
      scope,
      origin,
      now,
    );
  });
  return now;
}

export function consumeCode(db, { id, target }, now) {
  db.sql("UPDATE email_code SET verifier=NULL WHERE address=?", target);
  db.sql("UPDATE mail_event SET verified=? WHERE id=?", now, id);
}
