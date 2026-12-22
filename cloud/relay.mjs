import {admit} from "./devices.mjs";
// Two outbound clients. No application plaintext, private keys, queues, or storage.
const hex = /^[0-9a-f]{64}$/;
const reply = (status, body = "") =>
  new Response(body, { status, headers: { "cache-control": "no-store" } });

async function digest(s) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.search) return reply(404);
    if (url.pathname === "/health") return reply(200, "pengtou-relay-v1");
    if (url.pathname !== "/v1/link" || request.headers.get("Upgrade")?.toLowerCase() !== "websocket" || request.headers.has("Origin")) return reply(404);
    // Private trial admission, independent of each project's random credentials.
    const auth = request.headers.get("Authorization") || "";
    const role = request.headers.get("X-Pt-Role");
    const key = request.headers.get("X-Pt-Key");
    if (!/^Bearer [0-9a-f]{64}$/.test(auth) || !(await admit(env,await digest(auth.slice(7)))) ||
        !hex.test(key) || !["host", "guest"].includes(role)) return reply(403);
    const id = await digest(role === "host" ? await digest(key) : key);
    const obj = env.PAIRS.get(env.PAIRS.idFromName(id));
    // Never propagate credentials, cookies or client addresses to the room handler.
    return obj.fetch("https://pair.internal/" + role, {headers:{Upgrade:"websocket"}});
  }
};

export class TwinPair {
  constructor(state) { this.state = state; }
  socket(role) { return this.state.getWebSockets(role).find(w => w.readyState === 1); }
  fetch(request) {
    const role = new URL(request.url).pathname.slice(1);
    const host = this.socket("host");
    if (role === "guest" && !host) return reply(409);
    if (this.socket(role)) return reply(429);
    const [client, conn] = Object.values(new WebSocketPair());
    this.state.acceptWebSocket(conn, [role]);
    conn.serializeAttachment({role, paired: false});
    if (role === "guest") {
      // Pair IDs prevent a late close or frame from affecting the next session.
      const paired = crypto.randomUUID();
      host.serializeAttachment({role:"host",paired});
      conn.serializeAttachment({role,paired});
      host.send("paired");
      conn.send("paired");
    } else conn.send("waiting");
    return new Response(null, {status:101,webSocket:client});
  }
  peer(ws) {
    const {role,paired} = ws.deserializeAttachment();
    if (!paired) return null;
    const other = this.socket(role === "host" ? "guest" : "host");
    return other?.deserializeAttachment()?.paired === paired ? other : null;
  }
  webSocketMessage(ws, msg) {
    const target = this.peer(ws);
    if (!target || !(msg instanceof ArrayBuffer) || !msg.byteLength || msg.byteLength > 65536) {
      this.drop(ws);
      return;
    }
    try { target.send(msg); } catch { this.drop(ws); }
  }
  drop(ws) {
    const other = this.peer(ws);
    try { other?.close(4001, "peer disconnected"); } catch {}
    try { ws.close(4001,"closed"); } catch {}
  }
  webSocketClose(ws) { this.drop(ws); }
  webSocketError(ws) { this.drop(ws); }
}
