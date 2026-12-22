// Admission is per installation. Account and project authorization remain separate.
export async function fingerprint(value) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}
function registry(env) {
  return env.DEVICES.get(env.DEVICES.idFromName("devices-v1"));
}
export async function admit(env, hash, update = false) {
  if (hash === (update ? env.PILOT_HASH : env.ADMISSION_HASH)) return true;
  if (!env.DEVICES) return false;
  const res = await registry(env).fetch(
    "https://devices.internal/" + (update ? "update" : "client"),
    { method: "POST", body: hash },
  );
  return res.status === 204;
}
export async function enroll(req, env) {
  if (
    !env.DEVICES ||
    req.method !== "POST" ||
    req.headers.has("Origin") ||
    req.headers.get("X-PT-Device") !== "1" ||
    Number(req.headers.get("Content-Length")) > 0
  )
    return new Response(null, { status: 404 });
  const bucket = Math.floor(Date.now() / 3600000);
  const ip = await fingerprint(
    env.CONSOLE_HASH +
      ":" +
      bucket +
      ":" +
      (req.headers.get("CF-Connecting-IP") || "local"),
  );
  return registry(env).fetch("https://devices.internal/new", {
    method: "POST",
    body: ip,
  });
}
export class DeviceRegistry {
  constructor(state) {
    this.store = state.storage;
    this.sql = (q, ...params) => state.storage.sql.exec(q, ...params);
    this.sql(
      "CREATE TABLE IF NOT EXISTS device(id TEXT PRIMARY KEY, updater TEXT UNIQUE, created INTEGER, disabled INTEGER DEFAULT 0);CREATE TABLE IF NOT EXISTS enroll_limit(ip TEXT PRIMARY KEY, bucket INTEGER, n INTEGER)",
    );
  }
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const value = await req.text();
    if (!/^[0-9a-f]{64}$/.test(value))
      return new Response(null, { status: 400 });
    if (path === "/client" || path === "/update") {
      const col = path === "/client" ? "id" : "updater";
      const ok = this.sql(
        "SELECT 1 FROM device WHERE " + col + "=? AND disabled=0",
        value,
      ).toArray().length;
      return new Response(null, { status: ok ? 204 : 403 });
    }
    if (path !== "/new") return new Response(null, { status: 404 });
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("");
    const id = await fingerprint(token),
      updater = await fingerprint(
        await fingerprint("pengtou-updates-v1:" + token),
      );
    const hour = Math.floor(Date.now() / 3600000);
    const allowed = this.store.transactionSync(() => {
      this.sql("DELETE FROM enroll_limit WHERE bucket<?", hour);
      const n =
        this.sql("SELECT n FROM enroll_limit WHERE ip=?", value).toArray()[0]
          ?.n || 0;
      if (n >= 60) return false;
      this.sql(
        "INSERT OR REPLACE INTO enroll_limit VALUES(?,?,?)",
        value,
        hour,
        n + 1,
      );
      this.sql(
        "INSERT INTO device(id,updater,created) VALUES(?,?,?)",
        id,
        updater,
        Math.floor(Date.now() / 1000),
      );
      return true;
    });
    if (!allowed)
      return new Response(null, {
        status: 429,
        headers: { "retry-after": "3600" },
      });
    return Response.json(
      { ticket: token },
      { headers: { "cache-control": "private, no-store" } },
    );
  }
}
