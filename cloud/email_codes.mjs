import { deliver, mailConfig } from "./mailer.mjs";

import { challenge, reserve, codePolicy } from "./otp.mjs";
export { codeSchema, consumeCode, mailReport } from "./otp.mjs";

function digits() {
  const sample = new Uint32Array(1);
  do crypto.getRandomValues(sample);
  while (sample[0] >= 4294000000);
  return String(sample[0] % 1000000).padStart(6, "0");
}

async function verifier(env, id, code, check) {
  check(env.EMAIL_CODE_SECRET?.length >= 32, "emailUnavailable");
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(env.EMAIL_CODE_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(id + ":" + code),
  );
  return btoa(String.fromCharCode(...new Uint8Array(mac)));
}

// An OTP is scoped to its purpose, mailbox and (for changes) authenticated session.
export async function emailProof(db, r, proof, hash, check) {
  const bound = await challenge(r, proof, hash, check);
  if (r.action === "emailCode") return bound;
  const { scope, target, id, code } = bound;
  return {
    ...proof,
    scope,
    target,
    id,
    mac: await verifier(db.mail, id, code, check),
  };
}

export async function issueCode(db, env, req, proof, check, random, validate) {
  const { email, scope, target } = proof;
  const config = mailConfig(env);
  check(
    config.simulated ||
      (config.sender && config.deployed && config.credentials),
    "emailUnavailable",
  );
  const id = random(16),
    code = digits();
  const mac = await verifier(env, id, code, check);
  const loopback = req.headers.get("X-Local-Test") === "1";
  const now = reserve(db, req, proof, id, check, validate);
  let receipt;
  try {
    receipt = await deliver(env, email, code, loopback);
  } catch {
    receipt = { failure: "network" };
  }
  db.store.transactionSync(() => {
    const state = !receipt
      ? "unconfigured"
      : receipt.failure || (config.simulated ? "simulated" : "queued");
    db.sql(
      "INSERT INTO mail_event VALUES(?,?,?,?,NULL)",
      id,
      now,
      proof.purpose,
      state,
    );
    if (!receipt) db.sql("DELETE FROM email_code WHERE id=?", id);
    if (!receipt || receipt.failure) return;
    db.sql(
      "UPDATE email_code SET verifier=NULL WHERE address=? AND scope=?",
      target,
      scope,
    );
    db.sql("UPDATE email_code SET verifier=? WHERE id=?", mac, id);
  });
  check(receipt, "emailUnavailable");
  check(!receipt.failure, "emailDelivery");
  return {
    emailChallenge: id,
    ...(config.simulated && loopback && env.LOCAL_ONLY === "true"
      ? receipt
      : {}),
  };
}

// Called in the same transaction as registration/binding. A wrong guess returns
// an error instead of throwing so the attempt counter is committed.
export function verifyCode(db, proof, now) {
  const { id, scope, target, mac } = proof;
  const row = db.one(
    "SELECT sent,tries,verifier FROM email_code WHERE id=? AND scope=? AND address=?",
    id,
    scope,
    target,
  );
  if (
    !row?.verifier ||
    row.sent + codePolicy.seconds <= now ||
    row.tries >= codePolicy.guesses
  )
    return "emailCodeExpired";
  if (row.verifier !== mac) {
    db.sql("UPDATE email_code SET tries=tries+1 WHERE id=?", id);
    return row.tries + 1 >= codePolicy.guesses
      ? "emailCodeExpired"
      : "emailCodeInvalid";
  }
}
