// Local tests for the public installation boundary. No production keys or accounts.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { admit, DeviceRegistry, enroll, fingerprint } from "./devices.mjs";

function fixture() {
  const db = new DatabaseSync(":memory:");
  const storage = {
    sql: {
      exec(q, ...args) {
        if (q.startsWith("CREATE")) return db.exec(q);
        const rows = db.prepare(q).all(...args);
        return { toArray: () => rows };
      },
    },
    transactionSync(fn) {
      db.exec("BEGIN");
      try {
        const v = fn();
        db.exec("COMMIT");
        return v;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
  const store = new DeviceRegistry({ storage });
  const env = {
    DEVICES: {
      idFromName: (name) => name,
      get: () => ({
        fetch: (url, init) => store.fetch(new Request(url, init)),
      }),
    },
    CONSOLE_HASH: "test",
    ADMISSION_HASH: "legacy",
    PILOT_HASH: "legacy-update",
  };
  const register = (extra = {}) =>
    enroll(
      new Request("https://example.org/v1/device", {
        method: "POST",
        headers: { "X-PT-Device": "1", ...extra },
      }),
      env,
    );
  return { db, env, register };
}
test("installation tokens are distinct, hashed and revocable independently of legacy admission", async () => {
  const { db, env, register } = fixture();
  assert.equal((await register({ Origin: "https://example.org" })).status, 404);
  const a = (await (await register()).json()).ticket;
  const b = (await (await register()).json()).ticket;
  assert.notEqual(a, b);
  const [id, other, update] = await Promise.all([
    fingerprint(a),
    fingerprint(b),
    fingerprint(await fingerprint("pengtou-updates-v1:" + a)),
  ]);
  assert(await admit(env, id));
  assert(await admit(env, update, true));
  assert(!(await admit(env, update)));
  assert(!(await admit(env, id, true)));
  assert(!(await admit(env, a)));
  assert(await admit(env, "legacy"));
  assert(await admit(env, "legacy-update", true));
  assert(!JSON.stringify(db.prepare("select * from device").all()).includes(a));
  db.prepare("UPDATE device SET disabled=1 WHERE id=?").run(id);
  assert(!(await admit(env, id)));
  assert(!(await admit(env, update, true)));
  assert(await admit(env, other));
  db.close();
});
test("per-address enrollment bound", async (t) => {
  t.mock.method(Date, "now", () => 1893499200000);
  const { register, db } = fixture();
  for (let i = 0; i < 60; i++) assert.equal((await register()).status, 200);
  assert.equal((await register()).status, 429);
  assert.equal(
    (await register({ "CF-Connecting-IP": "192.0.2.13" })).status,
    200,
  );
  db.close();
});
