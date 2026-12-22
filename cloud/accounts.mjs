import { initializeSplit, resolveRows, authorizedTransaction, schedule, drain, stageBackup, Unavailable } from "./storage_split.mjs";
import { searchRemote } from "./search_shards.mjs";
import { initializeVectors, sharedEmbedding } from "./match_vectors.mjs";
import { createVault, initializeVault, upgradeVault } from "./space_vault.mjs";
import { resourceAction, backupAction, resourceSchema } from "./resource_sync.mjs";
import { heartbeat, nextFollowup } from "./offline.mjs";
import { admit, enroll } from "./devices.mjs";
import { authSchema, prepareAuth, applyAuth, eligible } from "./email_auth.mjs";
import { codeSchema, issueCode } from "./email_codes.mjs";
// Human chat and account directory. AI pairing and local memory stay separate.
import {
  consoleSchema,
  purchaseMatch,
  purchaseRules,
  disabled,
  log,
  setting,
  recordNew,
  retireLogin,
} from "./console.mjs";
import { meet, meetSchema } from "./meet.mjs";
import { skills, skillSchema, cancelSkills } from "./skills.mjs";
import { explain } from "./hosted.mjs";
import {
  bindEmail,
  chat,
  incoming,
  schema,
  removeUser,
  unread,
  pending,
} from "./messages.mjs";
function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store" },
  });
}
function random(n = 32) {
  return hex(crypto.getRandomValues(new Uint8Array(n)));
}
function hex(arr) {
  return [...arr].map((v) => v.toString(16).padStart(2, "0")).join("");
}
async function hash(s) {
  return hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
  );
}
class Denied extends Error {}
function check(ok, code = "invalid") {
  if (!ok) throw new Denied(code);
}
function label(v, n = 20) {
  check(
    typeof v === "string" &&
      v.trim() &&
      v.length <= n &&
      !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(v),
    "name",
  );
  return v.trim();
}
const secret = /^[a-f0-9]{64}$/;
export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (path === "/v1/chat-events") {
      const token = req.headers.get("X-PT-Session") || "";
      const ticket = (req.headers.get("Authorization") || "").match(/^Bearer ([a-f0-9]{64})$/);
      if (req.method !== "GET" || req.headers.has("Origin") || new URL(req.url).search ||
          req.headers.get("Upgrade")?.toLowerCase() !== "websocket" || !secret.test(token) ||
          !ticket || !await admit(env, await hash(ticket[1]))) return json({}, 403);
      return env.DIRECTORY.get(env.DIRECTORY.idFromName("pilot-v1")).fetch(
        "https://directory.internal/chat-events",
        { headers: { Upgrade: "websocket", "X-Session-Digest": await hash(token) } });
    }
    if (path === "/v1/device") return enroll(req, env);
    if (path === "/health" && req.method === "GET")
      return json({ service: "pengtou-accounts-v1" });
    if (
      path !== "/v1/account" ||
      req.method !== "POST" ||
      req.headers.has("Origin")
    )
      return json({}, 404);
    const ticket = (req.headers.get("Authorization") || "").match(
      /^Bearer ([a-f0-9]{64})$/,
    );
    if (!ticket || !(await admit(env, await hash(ticket[1]))))
      return json({ error: "admission" }, 403);
    const len = Number(req.headers.get("Content-Length"));
    if (!(len > 0 && len <= 12582912)) return json({ error: "invalid" }, 400);
    const body = await req.text();
    if (len > 16384) {
      try {
        const action = JSON.parse(body).action;
        if (action !== "backup_put" && !(action === "backup_auto_put" && len <= 4300000) && !(["im_file_put","im_twin_sync","resource_publish","im_offline_part"].includes(action) && len <= 1048576) && !(["im_offline_share","im_offline_set"].includes(action) && len <= 98304) && !["skill_apply", "skill_publish"].includes(action))
          return json({ error: "invalid" }, 400);
      } catch {
        return json({ error: "invalid" }, 400);
      }
    }
    // Only trust the edge for origin and loopback metadata.
    const headers = { "X-Mail-Origin": await hash(req.headers.get("CF-Connecting-IP") || ticket[1]) };
    if (env.LOCAL_ONLY === "true" && new URL(req.url).hostname === "127.0.0.1")
      headers["X-Local-Test"] = "1";
    return env.DIRECTORY.get(env.DIRECTORY.idFromName("pilot-v1")).fetch(
      "https://directory.internal/",
      { method: "POST", body, headers },
    );
  },
};
export class Directory {
  constructor(state, env) {
    this.mail = env;
    this.vault = createVault(env?.SPACE_VAULT_KEY);
    this.ai = env?.AI;

    this.sockets = state;
    this.store = state.storage;
    this.store.sql.exec(
      "CREATE TABLE IF NOT EXISTS org(id TEXT PRIMARY KEY, title TEXT NOT NULL);" +
        "CREATE TABLE IF NOT EXISTS account(id TEXT PRIMARY KEY, name TEXT NOT NULL, secret TEXT UNIQUE NOT NULL, tenant TEXT REFERENCES org(id), role TEXT NOT NULL, UNIQUE(tenant,name));" +
        "CREATE TABLE IF NOT EXISTS session(token TEXT PRIMARY KEY, uid TEXT REFERENCES account ON DELETE CASCADE, expires INTEGER NOT NULL);" +
        "CREATE TABLE IF NOT EXISTS invite(id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, tenant TEXT REFERENCES org ON DELETE CASCADE, expires INTEGER NOT NULL);" +
        "CREATE TABLE IF NOT EXISTS proof(token TEXT PRIMARY KEY, uid TEXT REFERENCES account ON DELETE CASCADE, binding TEXT NOT NULL, expires INTEGER NOT NULL);" +
        "CREATE INDEX IF NOT EXISTS account_sessions ON session(uid);" +
        "CREATE INDEX IF NOT EXISTS pending_invites ON invite(tenant);",
    );
    this.store.sql.exec(schema);
    this.store.sql.exec(resourceSchema);
    initializeVault(this);
    this.store.sql.exec(codeSchema);
    this.store.sql.exec(authSchema);
    this.store.sql.exec(skillSchema);
    this.store.sql.exec(meetSchema);
    initializeVectors(this);
    initializeSplit(this);
    this.store.sql.exec(consoleSchema);
    const legacy = this.sql(
      "SELECT a.id FROM account a JOIN person_org p ON p.employee=a.id JOIN account b ON b.id=p.person AND b.role='personal' WHERE a.tenant=p.tenant AND a.secret!='space:'||a.id",
    );
    if (legacy.length)
      this.store.transactionSync(() => {
        for (const { id } of legacy) {
          retireLogin(this, id);
          log(
            this,
            Math.floor(Date.now() / 1000),
            "工作空间改用个人账号登录",
            id,
            "",
            "",
            "系统",
          );
        }
      });
  }
  async alarm() { await drain(this); }
  limit(key) {
    return setting(this, key);
  }
  sql(query, ...params) {
    return resolveRows(this, query, this.store.sql.exec(query, ...params).toArray());
  }
  one(...args) {
    return this.sql(...args)[0];
  }
  profile(id) {
    return this.one(
      "SELECT a.id,a.name,a.tenant,a.role,o.title AS company,e.email FROM account a LEFT JOIN org o ON o.id=a.tenant LEFT JOIN verified_email e ON e.uid=a.id WHERE a.id=?",
      id,
    );
  }
  // Only the authenticated account may query its own linked space IDs.
  // A scoped work session can never mint a personal or sibling session.
  spaces(uid) {
    return this.sql(
      `WITH root(person) AS (
         SELECT id FROM account WHERE id=? AND role='personal'
         UNION SELECT person FROM person_org WHERE employee=?
       ), related(id) AS (
         SELECT person FROM root
         UNION SELECT employee FROM person_org JOIN root USING(person)
       )
       SELECT a.id FROM related r JOIN account a ON a.id=r.id
       LEFT JOIN account_info i ON i.uid=a.id
       LEFT JOIN org_info o ON o.tenant=a.tenant
       WHERE a.id!=? AND coalesce(i.disabled,0)=0 AND coalesce(o.disabled,0)=0`,
      uid,
      uid,
      uid,
    ).map((row) => row.id);
  }
  identity(uid, r) {
    if (!r.includeSpaces && !r.singleLogin) return {};
    const spaces = this.spaces(uid);
    if (!r.singleLogin) return { spaces };
    const root =
      this.one("SELECT person FROM person_org WHERE employee=?", uid)?.person ||
      uid;
    return {
      spaces,
      loginId: root,
      spaceProfiles: [
        root,
        ...[uid, ...spaces].filter((id) => id !== root),
      ].map((id) => this.profile(id)),
    };
  }
  viewer(token, now) {
    check(token, "expired");
    const session = this.one(
      "SELECT uid,expires FROM session WHERE token=? AND expires>?",
      token,
      now,
    );
    check(session, "expired");
    const me = this.profile(session.uid);
    check(me && !disabled(this, me.id), "expired");
    const uid = me.id,
      t = me.tenant,
      owner = me.role === "owner";
    const root = this.one(
      "SELECT person FROM person_org WHERE employee=?",
      uid,
    )?.person;
    const scope =
      root &&
      this.one(
        "SELECT p.token,p.expires FROM space_session s JOIN session p ON p.token=s.parent WHERE s.child=? AND p.uid=?",
        token,
        root,
      );
    if (
      root &&
      this.one("SELECT 1 FROM account WHERE id=? AND secret='space:'||id", uid)
    )
      check(scope && scope.expires > now && !disabled(this, root), "expired");
    return { session, me, uid, t, owner, root, scope };
  }
  subscribe(token) {
    const { uid } = this.viewer(token, Math.floor(Date.now()/1000));
    const tag = "chat:" + uid;
    const existing = this.sockets.getWebSockets(tag);
    if (existing.length >= 8) return json({}, 429);
    const [client, socket] = Object.values(new WebSocketPair());
    this.sockets.acceptWebSocket(socket, [tag]);
    socket.serializeAttachment({token});
    socket.send("ready");
    return new Response(null, {status:101, webSocket:client});
  }
  webSocketMessage(socket) { socket.close(1008, "receive only"); }
  webSocketClose(socket) { socket.close(); }
  webSocketError(socket) { socket.close(); }

  // Notify only after the transaction commits. Never put a message, sender,
  // room id or cursor on the socket. im_sync enforces the current history boundary.
  notifyChat(recipients) {
    for (const {uid} of recipients) {
      for (const socket of this.sockets.getWebSockets("chat:" + uid)) {
        try {
          const {token} = socket.deserializeAttachment();
          check(this.viewer(token, Math.floor(Date.now()/1000)).uid === uid);
          socket.send("changed");
        } catch {
          try { socket.close(1008, "session ended"); } catch {}
        }
      }
    }
  }
  async fetch(req) {
    try {
      if (new URL(req.url).pathname === "/chat-events")
        return this.subscribe(req.headers.get("X-Session-Digest"));
      if (new URL(req.url).pathname === "/platform")
        return new Response(null, {status: 404});
      if (this.legacyVault) {
        this.store.transactionSync(() => upgradeVault(this));
        this.legacyVault = !!this.one("SELECT 1 FROM vault_upgrade WHERE pos<high");
      }
      const r = await req.json();
      check(r && typeof r.action === "string");
      const fields = {};
      for (const k of [
        "token",
        "code",
        "proof",
        "previous",
        "recipientToken",
      ])
        if (r[k] !== undefined) {
          check(typeof r[k] === "string" && secret.test(r[k]));
          fields[k] = await hash(r[k]);
        }
      if (r.action.startsWith("skill_") && typeof r.body === "string")
        fields.bodyHash = await hash(r.body);
      const auth = await prepareAuth(this,r,fields,req,hash,check,disabled);
      if (auth?.error) return json(auth,403);
      if (auth?.send) {
        return json(await issueCode(this,this.mail,req,auth.send,check,random,now=>eligible(this,auth.send,now,check,disabled)));
      }
      const issued = random(),
        digest = await hash(issued);
      // Authorize and validate before inference, then re-check the session and
      // all live permissions inside the final transaction after the await.
      if ((this.ai || this.split) && (r.action === "meet_find" || (r.action === "im_helper_find" && r.strangers === true))) {
        const plan = this.store.transactionSync(() =>
          this.handle(r, {...fields, prepareVectors:true}, issued, digest, Math.floor(Date.now()/1000)));
        if (this.split) {
          try { fields.embeddings = await searchRemote(this,plan); }
          catch { throw new Unavailable(); }
        } else fields.embeddings = await sharedEmbedding(this,plan);
      }
      if (this.split?.movingOut && ["backup_put","backup_auto_put"].includes(r.action)) {
        const plan = this.store.transactionSync(() =>
          this.handle(r, {...fields, planBackup:true}, issued, digest, Math.floor(Date.now()/1000)));
        fields.stage = await stageBackup(this,plan);
      }
      const watch = this.sockets.getWebSockets && [
        "im_send", "im_answer", "im_help", "im_offline_answer", "im_followup_answer",
        "im_create", "im_add", "im_kick", "im_exit"
      ].includes(r.action);
      let recipients;
      const result = await authorizedTransaction(this, () => {
        const now = Math.floor(Date.now() / 1000);
        if (auth) {
          const failure=applyAuth(this,auth,fields,now,check,disabled,bindEmail,log);
          if(failure)return failure;
        }
        const cursor = watch && this.one("SELECT coalesce(max(seq),0) seq FROM chat_message").seq;
        // A kick or disband removes access before the post-commit member lookup.
        const removed = this.sockets.getWebSockets && ["im_kick", "im_disband"].includes(r.action)
          && typeof r.cid === "string" ? this.sql("SELECT uid FROM chat_member WHERE cid=?", r.cid) : [];
        const answer=this.handle(r, fields, issued, digest, now);
        if (removed.length) recipients = removed;
        else if (watch) recipients = this.sql(
          "SELECT DISTINCT p.uid FROM chat_message m JOIN chat_member p ON p.cid=m.cid WHERE m.seq>? AND m.seq>p.start AND (p.uid!=m.sender OR m.reply IS NOT NULL)",
          cursor);

        if (auth?.initial) {
          answer.initialPassword = auth.initial;
        }
        return answer;
      });
      if (result?.error) return json(result, 403);
      if (recipients?.length) {
        // Delivery failure must never turn a committed send into an error.
        try { this.notifyChat(recipients); } catch {}
      }
      if (r.action !== "im_free") return json(result);
      const body = await explain(this.ai, result, check);
      const fresh = await authorizedTransaction(this, () =>
        this.handle(
          { ...r, action: "im_sources" },
          fields,
          issued,
          digest,
          Math.floor(Date.now() / 1000),
        ),
      );
      check(result.revision === fresh.revision, "stale");
      return json({ reply: body });
    } catch (e) {
      if (e instanceof Unavailable) return json({ error: "storage" }, 503);
      return e instanceof Denied
        ? json({ error: e.message }, 403)
        : json({ error: "server" }, 500);
    } finally {
      if (this.split) await schedule(this);
    }
  }
  handle(r, f, issued, digest, now) {
    const op = r.action;
    const attach = op === "addSpace";
    const mode = attach ? r.mode : op;
    if (attach || ["register", "create", "join", "login"].includes(op)) {
      if (attach)
        check((mode === "create" || mode === "join") && f.token);
      else check(op === "login" ? f.loginId : f.passwordRecord, "login");
      let row = attach
        ? this.one(
            "SELECT a.id FROM account a JOIN session s ON s.uid=a.id WHERE s.token=? AND s.expires>? AND a.role='personal'",
            f.token,
            now,
          )
        : op === "login" ? this.one("SELECT id FROM account WHERE id=?",f.loginId) : null;
      let enter;
      if (attach) check(row && !disabled(this, row.id), "expired");
      if (op === "login") check(row && !disabled(this, row.id), "login");
      else {
        check(this.limit(mode), "limit");
        check(attach || !row, "exists");
        const name = mode==="register" && (r.name == null || (typeof r.name === "string" && !r.name.trim())) ? "用户"+random(3) : label(r.name);
        let tenant = null,
          role = "personal";
        if (mode === "create") {
          tenant = random(16);
          role = "owner";
          this.sql("INSERT INTO org VALUES(?,?)", tenant, label(r.company, 40));
        }
        if (mode === "join") {
          check(f.code, "invite");
          const inv = this.one(
            "SELECT tenant FROM invite WHERE code=? AND expires>?",
            f.code,
            now,
          );
          check(
            inv &&
              !this.one(
                "SELECT 1 FROM org_info WHERE tenant=? AND disabled=1",
                inv.tenant,
              ),
            "invite",
          );
          tenant = inv.tenant;
          role = "member";
          check(
            !this.one(
              "SELECT 1 FROM account WHERE tenant=? AND name=?",
              tenant,
              name,
            ),
            "duplicate",
          );
          check(
            this.one("SELECT count(*) n FROM account WHERE tenant=?", tenant)
              .n < this.limit("seats"),
            "limit",
          );
          this.sql("DELETE FROM invite WHERE code=?", f.code);
        }
        const unified = tenant && (attach || r.singleLogin === true);
        if (!attach) {
          row = { id: random(16) };
          this.sql(
            "INSERT INTO account VALUES(?,?,?,?,?)",
            row.id,
            name,
            f.passwordRecord,
            unified ? null : tenant,
            unified ? "personal" : role,
          );
          bindEmail(this, row.id, f.verifiedEmail, check);
          recordNew(this, this.profile(row.id), now);
        }
        if (unified) {
          check(
            !this.one(
              "SELECT 1 FROM person_org WHERE person=? AND tenant=?",
              row.id,
              tenant,
            ),
            "duplicate",
          );
          enter = random(16);
          this.sql(
            "INSERT INTO account VALUES(?,?,?,?,?)",
            enter,
            name,
            "space:" + enter,
            tenant,
            role,
          );
          this.sql(
            "INSERT INTO person_org VALUES(?,?,?,?)",
            enter,
            row.id,
            tenant,
            now,
          );
          recordNew(this, this.profile(enter), now);
        }
        if (attach)
          return {
            profile: this.profile(row.id),
            enter,
            ...this.identity(row.id, { singleLogin: true }),
          };
      }
      this.sql(
        "INSERT INTO account_info(uid,last_login) VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET last_login=excluded.last_login",
        row.id,
        now,
      );
      // An expired session cannot authenticate. Retain its digest only to
      // recover a standing grant after a fresh sign-in on the same device.
      this.sql(
        "DELETE FROM session WHERE expires<=? AND NOT EXISTS(SELECT 1 FROM auto_grant g WHERE g.token=session.token AND g.expires IS NULL) AND NOT EXISTS(SELECT 1 FROM hosted h WHERE h.token=session.token) AND NOT EXISTS(SELECT 1 FROM reply_default d WHERE d.token=session.token)",
        now,
      );
      const expires = now + this.limit("days") * 86400;
      this.sql("INSERT INTO session VALUES(?,?,?)", digest, row.id, expires);
      heartbeat(this,row.id,digest,now,undefined,check);
      return {
        profile: this.profile(row.id),
        token: issued,
        expires,
        ...(enter ? { enter } : {}),
        ...this.identity(row.id, r),
      };
    }
    const { session, me, uid, t, owner, root, scope } = this.viewer(f.token, now);
    if (op === "changeEmail" || op === "changePassword") {
      check(!root && f.verifiedEmail, "role");
      return {profile:me};
    }
    if (op === "bindEmail") {
      check(!root, "role");
      bindEmail(this, uid, f.verifiedEmail, check);
      return { profile: this.profile(uid) };
    }
    if (op === "purchaseMatch") return purchaseMatch(this, me, r, check);
    if (op === "purchaseRules") {
      check(t && owner, "role");
      return purchaseRules(this, t, r, now, check, me.name);
    }
    if (op === "openSpace") {
      check(
        me.role === "personal" &&
          typeof r.uid === "string" &&
          this.spaces(uid).includes(r.uid),
        "identity",
      );
      const previous = this.one(
        "SELECT child FROM space_session WHERE parent=? AND employee=?",
        f.token,
        r.uid,
      )?.child;
      if (
        previous &&
        previous === f.previous &&
        this.one(
          "SELECT 1 FROM session WHERE token=? AND uid=? AND expires>?",
          previous,
          r.uid,
          now,
        )
      ) {
        this.sql(
          "UPDATE session SET expires=? WHERE token=?",
          session.expires,
          previous,
        );
        heartbeat(this,r.uid,previous,now,undefined,check);
        return {
          profile: this.profile(r.uid),
          token: r.previous,
          expires: session.expires,
          ...this.identity(r.uid, { singleLogin: true }),
        };
      }
      this.sql(
        "INSERT INTO session VALUES(?,?,?)",
        digest,
        r.uid,
        session.expires,
      );
      for (const old of new Set([previous, f.previous]))
        if (old && old !== digest) {
          this.sql(
            "UPDATE hosted SET token=? WHERE uid=? AND token=?",
            digest,
            r.uid,
            old,
          );
          this.sql("UPDATE reply_default SET token=? WHERE uid=? AND token=?",digest,uid,old);
          this.sql(
            "UPDATE auto_grant SET token=?,claim=NULL WHERE uid=? AND token=? AND expires IS NULL",
            digest,
            r.uid,
            old,
          );
        }
      if (previous) this.sql("DELETE FROM session WHERE token=?", previous);
      this.sql(
        "INSERT INTO space_session VALUES(?,?,?)",
        digest,
        f.token,
        r.uid,
      );
      this.sql("UPDATE account_info SET last_login=? WHERE uid=?", now, r.uid);
      heartbeat(this,r.uid,digest,now,undefined,check);
      return {
        profile: this.profile(r.uid),
        token: issued,
        expires: session.expires,
        ...this.identity(r.uid, { singleLogin: true }),
      };
    }
    if (op === "resume") {
      check(f.previous && f.previous !== f.token);
      this.sql(
        "UPDATE hosted SET token=? WHERE uid=? AND token=?",
        f.token,
        uid,
        f.previous,
      );
      this.sql("UPDATE reply_default SET token=? WHERE uid=? AND token=?",f.token,uid,f.previous);
      this.sql(
        "UPDATE auto_grant SET token=?,claim=NULL WHERE uid=? AND token=? AND expires IS NULL",
        f.token,
        uid,
        f.previous,
      );
      return { ok: true };
    }
    const switches = {
      skill_publish: "publish",
      skill_apply: "apply",
      im_enable: "grants",
      im_host: "hosting",
      im_feed_on: "hosting",
      im_feed_append: "hosting",
    };
    if (Object.hasOwn(switches, op))
      check(
        this.limit(switches[op]),
        op.startsWith("skill_") ? "skillLimit" : "limit",
      );
    if (op.startsWith("resource_")) return resourceAction(this, { me, r, now, random, check });
    if (op.startsWith("backup_")) return backupAction(this, { me, r, now, random, check, planBackup:f.planBackup, stage:f.stage });
    if (op.startsWith("meet_")) return meet(this,{me,r,f,now,random,check,disabled});
    if (op.startsWith("skill_"))
      return skills(this, { me, r, f, now, random, check, label });
    if (["check","im_sync","im_send","im_answer","im_offline_share","im_offline_set","im_presence"].includes(op))
      heartbeat(this, uid, f.token, now, r.offlineProfile, check);
    if (op === "im_presence") return {ok:true};
    if (op.startsWith("im_"))
      return chat(this, {
        disabled,
        me,
        r,
        now,
        f,
        issued,
        digest,
        check,
        random,
        label,
      });
    if (op === "logout") {
      const login = scope?.token || f.token;
      this.sql(
        "DELETE FROM session WHERE token IN (SELECT child FROM space_session WHERE parent=?)",
        login,
      );
      this.sql("DELETE FROM session WHERE token=?", login);
      return { ok: true };
    }
    if (op === "close") {
      check(
        !this.one("SELECT 1 FROM person_org WHERE person=?", uid),
        "members",
      );
      check(f.closeVerified,"login");
      if (owner)
        check(
          !this.one("SELECT 1 FROM account WHERE tenant=? AND id!=?", t, uid),
          "members",
        );
      log(this, now, "注销账号", uid, me.name, t || "");
      if (owner) log(this, now, "删除企业", t, me.company);
      cancelSkills(this, uid, now);
      removeUser(this, uid);
      this.sql("DELETE FROM account WHERE id=?", uid);
      if (owner) this.sql("DELETE FROM org WHERE id=?", t);
      return { ok: true };
    }
    if (op === "check") {
      // Renew only devices actually checking in with standing consent.
      // Limit writes to once a day, even when polling every few seconds.
      if (
        session.expires <= now + (this.limit("days") - 1) * 86400 &&
        this.one(
          "SELECT 1 FROM auto_grant WHERE token=? AND expires IS NULL UNION ALL SELECT 1 FROM hosted h JOIN host_feed f USING(cid,uid) WHERE h.token=? AND f.marker IS NOT NULL UNION ALL SELECT 1 FROM reply_default WHERE token=? LIMIT 1",
          f.token,
          f.token,
          f.token,
        )
      ) {
        session.expires = now + this.limit("days") * 86400;
        if (scope)
          this.sql(
            "UPDATE session SET expires=max(expires,?) WHERE token=?",
            session.expires,
            scope.token,
          );
        this.sql(
          "UPDATE session SET expires=? WHERE token=?",
          session.expires,
          f.token,
        );
      }
      const peerActive =
        !r.peer ||
        !!(
          t &&
          this.one(
            "SELECT 1 FROM account WHERE id=? AND tenant=? AND id!=?",
            r.peer,
            t,
            uid,
          )
        );
      return {
        profile: me,
        ...this.identity(uid, r),
        peerActive,
        expires: session.expires,
        skillPending: owner
          ? this.one(
              "SELECT count(*) n FROM skill_request WHERE tenant=? AND state='pending'",
              t,
            ).n
          : 0,
        unread: unread(this, uid),
        friendPending: incoming(this, uid).length,
        job: !!pending(this, f.token, now) || !!nextFollowup(this,uid),
      };
    }
    if (op === "rename") {
      const name = label(r.name);
      if (t)
        check(
          !this.one(
            "SELECT 1 FROM account WHERE tenant=? AND name=? AND id!=?",
            t,
            name,
            uid,
          ),
          "duplicate",
        );
      log(this, now, "修改名称", uid, name, "原名 " + me.name);
      this.sql("UPDATE account SET name=? WHERE id=?", name, uid);
      return { profile: this.profile(uid) };
    }
    check(t, "role");
    if (op === "members") {
      const members = this.sql(
        "SELECT id,name,role FROM account WHERE tenant=? ORDER BY role DESC,name",
        t,
      );
      const pending = owner
        ? this.sql(
            "SELECT id,expires FROM invite WHERE tenant=? AND expires>? ORDER BY expires DESC",
            t,
            now,
          )
        : [];
      return { members, pending };
    }
    if (op === "leave") {
      check(!owner, "role");
      log(this, now, "主动离开企业", uid, me.name, t);
      cancelSkills(this, uid, now);
      removeUser(this, uid);
      this.sql("DELETE FROM account WHERE id=?", uid);
      return { ok: true };
    }
    if (op === "issue" || op === "verify") {
      check(secret.test(r.binding));
      if (op === "issue") {
        this.sql("DELETE FROM proof WHERE expires<=?", now);
        this.sql(
          "INSERT INTO proof VALUES(?,?,?,?)",
          digest,
          uid,
          r.binding,
          now + 90,
        );
        return { proof: issued };
      }
      check(f.proof, "peer");
      const x = this.one(
        "SELECT a.id,a.name FROM proof p JOIN account a ON a.id=p.uid WHERE p.token=? AND p.binding=? AND p.expires>? AND a.tenant=? AND a.id!=?",
        f.proof,
        r.binding,
        now,
        t,
        uid,
      );
      check(x, "peer");
      this.sql("DELETE FROM proof WHERE token=?", f.proof);
      return x;
    }
    check(owner, "role");
    if (op === "invite") {
      check(this.limit("invite") && this.limit("join"), "limit");
      this.sql("DELETE FROM invite WHERE expires<=?", now);
      check(
        this.one("SELECT count(*) n FROM invite WHERE tenant=?", t).n <
          this.limit("invites"),
        "limit",
      );
      const id = random(16),
        expires = now + 3600 * this.limit("hours");
      this.sql("INSERT INTO invite VALUES(?,?,?,?)", id, digest, t, expires);
      log(this, now, "创建企业邀请", t, me.company, uid);
      return { id, code: issued, expires };
    }
    if (op === "cancel") {
      this.sql("DELETE FROM invite WHERE id=? AND tenant=?", r.id, t);
      log(this, now, "撤销企业邀请", t, me.company, uid);
      return { ok: true };
    }
    if (op === "remove") {
      check(
        this.one(
          "SELECT 1 FROM account WHERE id=? AND tenant=? AND role='member'",
          r.id,
          t,
        ),
        "role",
      );
      log(
        this,
        now,
        "移除企业成员",
        r.id,
        this.profile(r.id).name,
        t + " · " + uid,
      );
      cancelSkills(this, r.id, now);
      removeUser(this, r.id);
      this.sql("DELETE FROM account WHERE id=? AND tenant=?", r.id, t);
      return { ok: true };
    }
    throw new Denied("invalid");
  }
}
