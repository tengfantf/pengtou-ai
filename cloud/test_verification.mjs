// Real directory transactions; intercept only the outbound mail provider.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { runInNewContext } from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { mailReport } from "./email_codes.mjs";
import { checkMail } from "./mailer.mjs";
import { Directory } from "./accounts.mjs";

const key = "a".repeat(64),
  other = "b".repeat(64);
const email = "inbox@example.test";
function setup(t) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  const env = {
    PASSWORD_PEPPER: "a".repeat(64),
    SPACE_VAULT_KEY: "c".repeat(64), LOGIN_VAULT_KEY: "b".repeat(64),
    EMAIL_CODE_SECRET: "c".repeat(64),
    MAIL_SCRIPT_SECRET: "f".repeat(64),
    MAIL_FROM: "sender@gmail.com",
    MAIL_SCRIPT_ID: "x".repeat(60),
  };
  const directory = new Directory(
    {
      storage: {
        sql: {
          exec(query, ...args) {
            if (query.trimStart().startsWith("CREATE")) return db.exec(query);
            return { toArray: () => db.prepare(query).all(...args) };
          },
        },
        transactionSync(fn) {
          db.exec("BEGIN");
          try {
            const value = fn();
            db.exec("COMMIT");
            return value;
          } catch (e) {
            db.exec("ROLLBACK");
            throw e;
          }
        },
      },
    },
    env,
  );
  const mailbox = [];
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const tick = (seconds) => {
    now += seconds * 1000;
  };
  // Exercise the actual Apps Script with in-memory Google service adapters.
  const props = new Map([["MAIL_SCRIPT_SECRET", env.MAIL_SCRIPT_SECRET]]);
  const service = runInNewContext(
    readFileSync(new URL("./apps-script/Code.gs", import.meta.url), "utf8") +
      "\ndoPost",
    {
      Date,
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) => props.get(k),
          setProperty: (k, v) => props.set(k, v),
        }),
      },
      ContentService: {
        MimeType: { JSON: "json" },
        createTextOutput: (text) => ({ setMimeType: () => text }),
      },
      LockService: {
        getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }),
      },
      Utilities: {
        base64Encode: (b) => b.toString("base64"),
        computeHmacSha256Signature: (data, key) =>
          createHmac("sha256", key).update(data).digest(),
      },
      MailApp: {
        getRemainingDailyQuota: () => 100 - mailbox.length,
        sendEmail: ({ to, body }) =>
          mailbox.push({ email: to, code: body.match(/[0-9]{6}/)[0] }),
      },
    },
  );
  const mail = t.mock.method(globalThis, "fetch", async (url, params) => {
    assert.equal(
      url,
      "https://script.google.com/macros/s/" + env.MAIL_SCRIPT_ID + "/exec",
    );
    assert.equal(params.redirect, "manual");
    return new Response(service({ postData: { contents: params.body } }));
  });
  async function call(action, fields, error) {
    const res = await directory.fetch(
      new Request("https://directory.internal/", {
        method: "POST",
        body: JSON.stringify({ action, ...fields }),
      }),
    );
    const data = await res.json();
    assert.equal(data.error, error, action);
    assert.equal(res.status, error ? 403 : 200);
    return data;
  }
  async function request(params = { email }) {
    const reply = await call("emailCode", params);
    assert.deepEqual(Object.keys(reply), ["emailChallenge"]);
    assert.equal(mailbox.at(-1).email, params.email.trim().toLowerCase());
    return { ...params, ...reply, emailCode: mailbox.at(-1).code };
  }
  return {
    directory,
    db,
    call,
    request,
    tick,
    mail,
    env,
    mailbox,
    report: () => mailReport(directory, Math.floor(now / 1000)),
  };
}

test("only the latest successful code can bind the original email", async (t) => {
  const { call, request, tick, db } = setup(t);
  await call(
    "register",
    { name: "A", email, verifiedEmail: email },
    "emailCodeInvalid",
  );
  const first = await request({ email: "  INBOX@Example.Test " });
  await call("emailCode", { email }, "emailWait");
  tick(60);
  const next = await request();
  await call("register", { name: "A", ...first }, "emailCodeExpired");
  await call(
    "register",
    { name: "A", ...next, key: other },
    "emailLoginRequired",
  );
  await call(
    "register",
    { name: "A", ...next, email: "new@example.test" },
    "emailCodeExpired",
  );
  await call("join", { name: "A", ...next, code: other }, "invite");
  assert.equal(db.prepare("SELECT count(*) n FROM account").get().n, 0);
  const a = await call("register", { name: "A", ...next });
  assert.equal(a.profile.email, email);
  await call("register", { name: "A", ...next }, "emailTaken");
  await call("emailCode", { email }, "emailTaken");
});

test("wrong guesses persist and expiry is enforced on the server", async (t) => {
  const { call, request, tick } = setup(t);
  const challenge = await request();
  const wrong = challenge.emailCode === "000000" ? "000001" : "000000";
  for (let i = 1; i <= 5; i++)
    await call(
      "register",
      { ...challenge, name: "A", emailCode: wrong },
      i === 5 ? "emailCodeExpired" : "emailCodeInvalid",
    );
  await call("register", { ...challenge, name: "A" }, "emailCodeExpired");
  tick(60);
  const expired = await request();
  tick(300);
  await call("register", { ...expired, name: "A" }, "emailCodeExpired");
});

test("legacy claims do not reserve an address or count as proof; bind sessions are separate", async (t) => {
  const { call, request, db } = setup(t);
  db.exec("CREATE TABLE account_email(uid TEXT PRIMARY KEY,email TEXT UNIQUE)");
  const users = [];
  for (const secret of [key, other]) {
    const digest = Buffer.from(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)),
    ).toString("hex");
    db.prepare("INSERT INTO account VALUES(?,?,?,NULL,'personal')").run(
      secret.slice(0, 32),
      "legacy",
      digest,
    );
    await call("login", { key: secret }, "emailLoginRequired");
    db.prepare("INSERT INTO session VALUES(?,?,?)").run(
      digest,
      secret.slice(0, 32),
      Math.floor(Date.now() / 1000) + 3600,
    );
    users.push({ profile: { id: secret.slice(0, 32) }, token: secret });
  }
  db.prepare("INSERT INTO account_email VALUES(?,?)").run(
    users[0].profile.id,
    email,
  );
  const token = users[1].token;
  assert.equal(
    (await call("check", { token: users[0].token })).profile.email,
    null,
  );
  const proof = await request({ email, token });
  await call(
    "bindEmail",
    { ...proof, token: users[0].token },
    "emailCodeExpired",
  );
  await call(
    "register",
    { ...proof, token: undefined, name: "new" },
    "emailCodeExpired",
  );
  assert.equal((await call("bindEmail", proof)).profile.email, email);
  await call("bindEmail", proof, "emailBound");
});

test("unconfigured and failed sends never validate, including client-supplied test flags", async (t) => {
  const { call, env, mail, db, mailbox } = setup(t);
  env.MAIL_SCRIPT_SECRET = "";
  await call(
    "emailCode",
    { email, LOCAL_ONLY: true, testCode: "123456" },
    "emailUnavailable",
  );
  assert.equal(mailbox.length, 0);
  env.MAIL_SCRIPT_SECRET = "f".repeat(64);
  mail.mock.mockImplementation(async () => new Response("", { status: 429 }));
  await call("emailCode", { email }, "emailDelivery");
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM email_code WHERE verifier IS NOT NULL")
      .get().n,
    0,
  );
});

test("a failed resend leaves the previous challenge valid and reports no private fields", async (t) => {
  const { mail, request, call, env, tick, report } = setup(t);
  const proof = await request();
  tick(61);
  mail.mock.mockImplementation(async () => new Response("", { status: 503 }));
  await call("emailCode", { email }, "emailDelivery");
  await call("register", { ...proof, name: "A" });
  const data = report();
  assert.deepEqual(
    { ...data.totals },
    { requests: 2, accepted: 1, verified: 1, failed: 1 },
  );
  assert.deepEqual(
    data.recent.map((row) => row.state),
    ["response", "queued"],
  );
  assert.ok(data.recent[1].verified);
  for (const field of [
    env.EMAIL_CODE_SECRET,
    env.MAIL_SCRIPT_SECRET,
    proof.emailChallenge,
    email,
    "verifier",
    "scope",
    '"code"',
  ])
    assert(!JSON.stringify(data).includes(field));
  tick(86400);
  assert.equal(report().recent.length, 0);
  assert.equal(report().totals.requests, 0);
});

test("quota check never sends mail, tampered or replayed requests are denied", async (t) => {
  const { env, mail, request, mailbox, report, tick } = setup(t);
  assert.deepEqual(await checkMail(env), { remaining: 100 });
  assert.equal(report().totals.requests, 0);
  assert.equal(mailbox.length, 0);
  await request();
  const [url, opts] = mail.mock.calls.at(-1).arguments;
  const replay = async (options) => (await fetch(url, options)).json();
  assert.equal((await replay(opts)).failure, "auth");
  assert.equal(
    (await replay({ ...opts, body: opts.body.replace("inbox", "someone") }))
      .failure,
    "auth",
  );
  tick(120);
  assert.equal((await replay(opts)).failure, "auth");
  assert.equal(mailbox.length, 1);
  env.MAIL_SCRIPT_SECRET = "e".repeat(64);
  assert.deepEqual(await checkMail(env), { failure: "auth" });
  env.MAIL_SCRIPT_ID = "";
  assert.equal(await checkMail(env), null);
});

test("only follow Google content redirects with a fresh GET and require matching receipt", async (t) => {
  const { mail, env, call, report } = setup(t);
  let payload;
  mail.mock.mockImplementation(async (url, opts) => {
    if (opts.method === "POST") {
      payload = JSON.parse(JSON.parse(opts.body).payload);
      return Response.redirect(
        "https://script.googleusercontent.com/macros/echo",
        302,
      );
    }
    assert.equal(opts.body, undefined);
    assert.equal(opts.redirect, "manual");
    return Response.json({ id: payload.id, remaining: 33 });
  });
  assert.deepEqual(await checkMail(env), { remaining: 33 });
  mail.mock.mockImplementation(async () =>
    Response.redirect("https://example.test/", 302),
  );
  assert.deepEqual(await checkMail(env), { failure: "forbidden" });
  mail.mock.mockImplementation(async () =>
    Response.json({ id: "unexpected", accepted: true }),
  );
  await call("emailCode", { email }, "emailDelivery");
  assert.equal(report().recent[0].state, "response");
});

test("email registration, dual login, password and dual mailbox changes retain the same user", async (t) => {
  const { call, request, tick, db } = setup(t);
  const a = await call("register", { name: "A", ...(await request()) });
  assert.match(a.initialPassword, /^[A-Za-z0-9_-]{8}$/);
  assert(
    !db
      .prepare("SELECT secret FROM account")
      .get()
      .secret.includes(a.initialPassword),
  );
  assert.equal(db.prepare("SELECT count(*) n FROM initial_password").get().n, 0);
  const same = await call("login", {
    email: email.toUpperCase(),
    password: a.initialPassword,
  });
  assert.equal(same.profile.id, a.profile.id);
  assert.equal(same.initialPassword, undefined);
  await call("login", { email, password: "incorrect" }, "login");
  tick(60);
  const loginCode = await request({ email, purpose: "login" });
  const token = a.token,
    password = "New password 1";
  await call(
    "changePassword",
    { ...loginCode, token, password },
    "emailCodeExpired",
  );
  assert.equal((await call("login", loginCode)).profile.id, a.profile.id);
  await call("login", loginCode, "emailCodeExpired");
  tick(60);
  const change = await request({ token, email, purpose: "password" });
  await call(
    "changePassword",
    { ...change, password: "bad" },
    "passwordInvalid",
  );
  await call("changePassword", { ...change, password });
  assert.equal(db.prepare("SELECT count(*) n FROM initial_password").get().n,0);
  await call("changePassword", { ...change, password }, "emailCodeExpired");
  await call("check", { token: same.token }, "expired");
  await call("login", { email, password: a.initialPassword }, "login");
  await call("login", { email, password });
  tick(60);
  const original = await request({ email, token, purpose: "oldEmail" });
  const next = await request({
    email: "second@example.test",
    token,
    purpose: "newEmail",
  });
  const pair = {
    ...original,
    newEmail: next.email,
    newEmailChallenge: next.emailChallenge,
    newEmailCode: next.emailCode,
  };
  await call("changeEmail", { ...pair, newEmailCode: "" }, "emailCodeInvalid");
  await call(
    "changeEmail",
    { ...pair, newEmail: "different@example.test" },
    "emailCodeExpired",
  );
  await call("changeEmail", { ...pair, emailCode: "" }, "emailCodeInvalid");
  assert.equal((await call("changeEmail", pair)).profile.email, next.email);
  await call("login", { email, password }, "login");
  assert.equal(
    (await call("login", { email: next.email, password })).profile.id,
    a.profile.id,
  );
  assert.equal((await call("check", { token })).profile.email, next.email);
});

test("admin provisioning requires email proof; password attempts are throttled independently", async (t) => {
  const { call, request, db, tick } = setup(t);
  db.prepare("INSERT INTO account VALUES(?,?,?,NULL,'personal')").run(
    "c".repeat(32),
    "Pending",
    "pending:test",
  );
  db.prepare("INSERT INTO pending_email VALUES(?,?)").run(
    "c".repeat(32),
    email,
  );
  await call("emailCode", { email, purpose: "register" }, "emailTaken");
  const a = await call("login", await request({ email, purpose: "login" }));
  assert.equal(a.profile.email, email);
  assert.equal(a.initialPassword.length, 8);
  for (let i = 0; i < 8; i++)
    await call("login", { email, password: "bad" }, "login");
  await call("login", { email, password: a.initialPassword }, "passwordLimit");
  tick(901);
  await call("login", { email, password: a.initialPassword });
});

test("community blocks platform access and retires the old login", async t => {
  const { call, request, tick, directory } = setup(t);
  const a = await call("register", { name: "Admin test", ...(await request()) });
  const id = a.profile.id;
  const res = await directory.fetch(new Request("https://directory.internal/platform", {method:"POST", body:"{}"}));
  assert.equal(res.status,404);
  tick(61);
  const password = "changed-by-account-owner";
  const proof = await request({token:a.token,email,purpose:"password"});
  await call("changePassword",{...proof,password});
  await call("login",{email,password:a.initialPassword},"login");
  assert.equal((await call("login",{email,password})).profile.id,id);
});
