import { fileSchema, fileAction, metadata, publishFile } from "./chat_files.mjs";
import { embeddingPlan, indexPending, recall, vectorCTE } from "./match_vectors.mjs";
// People and agents share a conversation. An agent always belongs to one account.
import { messageBox, messageText, readField } from "./space_vault.mjs";
import { syncStatus } from "./resource_sync.mjs";
import { hasReplyQuota, logReply, nextFollowup, claimFollowup, finishFollowup, followupReview, offlineSchema, offlineTwin, offlineAction, enqueue, online } from "./offline.mjs";
import {
  feedState,
  feedAction,
  hostedSchema,
  verifyAudience,
  publish,
  answerHosted,
  sources,
  reserve,
} from "./hosted.mjs";
// Bound each sync response for desktop clients. Stored history has no row cap.
const PAGE_SIZE = 100;
function publicExpertise(x) {
  return typeof x==="string" && x===x.trim() && /^[A-Za-z0-9一-鿿+#. -]{2,24}$/u.test(x)
    && /[A-Za-z一-鿿]/u.test(x)
    && !/私人|隐私|密码|密钥|令牌|账号|姓名|地址|公司|集团|项目代号|客户|保密|机密|\d{5}|https?|www\.|\.com|\.cn|\.net|password|secret|token/i.test(x);
}
export const schema = [
  hostedSchema,
  "CREATE TABLE IF NOT EXISTS helper_card(uid TEXT REFERENCES account ON DELETE CASCADE,twin TEXT NOT NULL,code TEXT UNIQUE NOT NULL,name TEXT NOT NULL,topics TEXT NOT NULL,PRIMARY KEY(uid,twin))",
  "CREATE TABLE IF NOT EXISTS helper_expertise(code TEXT PRIMARY KEY REFERENCES helper_card(code) ON DELETE CASCADE,labels TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS owner_twin_turn(seq INTEGER PRIMARY KEY AUTOINCREMENT,uid TEXT NOT NULL REFERENCES account ON DELETE CASCADE,nonce TEXT NOT NULL,twin TEXT NOT NULL,name TEXT NOT NULL,sent INTEGER NOT NULL,kind TEXT NOT NULL,query TEXT NOT NULL,reply TEXT NOT NULL,UNIQUE(uid,nonce))",
  "CREATE TABLE IF NOT EXISTS owner_twin_asked(turn INTEGER PRIMARY KEY REFERENCES owner_twin_turn ON DELETE CASCADE, asked INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS twin_im_name(uid TEXT REFERENCES account ON DELETE CASCADE,twin TEXT,name TEXT NOT NULL,changed INTEGER NOT NULL,PRIMARY KEY(uid,twin))",
  "CREATE INDEX IF NOT EXISTS owner_twin_sync ON owner_twin_turn(uid,seq)",
  "CREATE TABLE IF NOT EXISTS verified_email(uid TEXT PRIMARY KEY REFERENCES account ON DELETE CASCADE, email TEXT NOT NULL UNIQUE COLLATE NOCASE)",
  "CREATE TABLE IF NOT EXISTS friend_request(id TEXT PRIMARY KEY, sender TEXT NOT NULL REFERENCES account ON DELETE CASCADE, recipient TEXT NOT NULL REFERENCES account ON DELETE CASCADE, created INTEGER NOT NULL, UNIQUE(sender, recipient), CHECK(sender<>recipient))",
  "CREATE TABLE IF NOT EXISTS helper_invite(request TEXT PRIMARY KEY REFERENCES friend_request ON DELETE CASCADE,name TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS friend_inbox ON friend_request(recipient,created)",
  "CREATE TABLE IF NOT EXISTS contact_ticket(uid TEXT PRIMARY KEY REFERENCES account ON DELETE CASCADE, code TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS contact(uid TEXT REFERENCES account ON DELETE CASCADE, peer TEXT REFERENCES account ON DELETE CASCADE, PRIMARY KEY(uid,peer))",
  "CREATE TABLE IF NOT EXISTS conversation(id TEXT PRIMARY KEY, tenant TEXT REFERENCES org ON DELETE CASCADE, pair TEXT UNIQUE, title TEXT, creator TEXT, created INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS chat_member(cid TEXT REFERENCES conversation ON DELETE CASCADE, uid TEXT REFERENCES account ON DELETE CASCADE, start INTEGER NOT NULL, seen INTEGER NOT NULL,human INTEGER,bot INTEGER, PRIMARY KEY(cid,uid))",
  "CREATE TABLE IF NOT EXISTS chat_admin(cid TEXT NOT NULL, uid TEXT NOT NULL, PRIMARY KEY(cid,uid), FOREIGN KEY(cid,uid) REFERENCES chat_member(cid,uid) ON DELETE CASCADE)",
  "CREATE INDEX IF NOT EXISTS chat_inbox ON chat_member(uid,cid)",
  "CREATE TABLE IF NOT EXISTS chat_message(seq INTEGER PRIMARY KEY AUTOINCREMENT,cid TEXT REFERENCES conversation ON DELETE CASCADE, sender TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, sent INTEGER NOT NULL, nonce TEXT NOT NULL,agent INTEGER,target TEXT,reply INTEGER UNIQUE, UNIQUE(cid,sender,nonce))",
  "CREATE INDEX IF NOT EXISTS chat_stream ON chat_message(cid,seq)",
  "CREATE TABLE IF NOT EXISTS chat_member_event(seq INTEGER PRIMARY KEY REFERENCES chat_message(seq) ON DELETE CASCADE, kind TEXT NOT NULL, actor TEXT)",
  "CREATE TABLE IF NOT EXISTS auto_grant(cid TEXT,uid TEXT,token TEXT REFERENCES session ON DELETE CASCADE,expires INTEGER,remaining INTEGER,cursor INTEGER,claim TEXT,driver TEXT,PRIMARY KEY(cid,uid),FOREIGN KEY(cid,uid) REFERENCES chat_member ON DELETE CASCADE)",
  "CREATE INDEX IF NOT EXISTS grant_device ON auto_grant(token,expires)",
  "CREATE TABLE IF NOT EXISTS reply_default(uid TEXT PRIMARY KEY REFERENCES account ON DELETE CASCADE,token TEXT NOT NULL REFERENCES session ON DELETE CASCADE,driver TEXT NOT NULL,name TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS reply_default_group(uid TEXT PRIMARY KEY REFERENCES reply_default ON DELETE CASCADE)",
  "CREATE TABLE IF NOT EXISTS reply_mode(cid TEXT,uid TEXT,mode TEXT NOT NULL,name TEXT,PRIMARY KEY(cid,uid),FOREIGN KEY(cid,uid) REFERENCES chat_member ON DELETE CASCADE)",
  fileSchema,
  offlineSchema,
  "CREATE INDEX IF NOT EXISTS addressed ON chat_message(target,seq)",
].join(";");

export function address(value, check) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  const [local, domain, extra] = email.split("@");
  check(
    email.length <= 254 &&
      extra === undefined &&
      domain &&
      /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/.test(local) &&
      !local.startsWith(".") &&
      !local.endsWith(".") &&
      !local.includes("..") &&
      domain.includes(".") &&
      domain
        .split(".")
        .every((s) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)),
    "emailInvalid"
  );
  return email;
}

// Contact addresses belong to the login, never to each of its workspaces.
// They are not credentials and cannot authorize sign-in or recovery.
export function bindEmail(db, uid, value, check) {
  const email = address(value, check);
  const current = db.one("SELECT email FROM verified_email WHERE uid=?", uid);
  if (current) {
    check(current.email === email, "emailBound");
    return;
  }
  check(
    !db.one("SELECT 1 FROM verified_email WHERE email=?", email),
    "emailTaken"
  );
  // Do not carry over pending invitations made with an unverified address.
  db.sql("DELETE FROM friend_request WHERE recipient=? OR sender=?", uid, uid);
  db.sql("INSERT INTO verified_email VALUES(?,?)", uid, email);
}

// Friendship belongs to the active identity. Only resolve its login for
// verified contact information, never for room membership or contact lists.
const identity = `account a
  LEFT JOIN person_org w ON w.employee=a.id
  LEFT JOIN verified_email e ON e.uid=coalesce(w.person,a.id)
  LEFT JOIN org o ON o.id=a.tenant
  LEFT JOIN org_info oi ON oi.tenant=a.tenant
  LEFT JOIN account_info ai ON ai.uid=a.id
  LEFT JOIN account_info pi ON pi.uid=e.uid`;
const available =
  "e.uid IS NOT NULL AND coalesce(oi.disabled,0)=0 AND coalesce(ai.disabled,0)=0 AND coalesce(pi.disabled,0)=0";
function contactIdentity(db, id) {
  return db.one(
    `SELECT a.id,a.tenant,e.uid AS login,e.email FROM ${identity}
    WHERE a.id=? AND ${available}`,
    id
  );
}
export function incoming(db, uid) {
  return db.sql(
    `SELECT r.id,a.name,e.email,o.title AS company FROM ${identity}
     JOIN friend_request r ON r.sender=a.id
     WHERE r.recipient=? AND ${available} ORDER BY r.created DESC,r.rowid DESC`,
    uid
  );
}
// Only explicit smart grants may see unaddressed human text. The per-member
// cursor consumes a question even when the local model chooses silence.
export function pending(db, token, now, smartCapable = true) {
  return db.one(`
    SELECT g.cid,m.seq,p.mode='smart' AS smart
    FROM auto_grant g JOIN chat_message m ON m.cid=g.cid AND m.seq>g.cursor
    LEFT JOIN reply_mode p ON p.cid=g.cid AND p.uid=g.uid
    WHERE g.token=? AND ((g.expires IS NULL AND g.remaining IS NULL) OR (g.expires>? AND g.remaining>0))
      AND (m.target=g.uid OR (p.mode='smart' AND m.target IS NULL))
      AND (coalesce(p.mode,'')!='smart' OR
        (?=1 AND m.sender!=g.uid AND m.agent=0 AND m.reply IS NULL
         AND NOT EXISTS(SELECT 1 FROM chat_file f WHERE f.seq=m.seq)))
      AND NOT EXISTS(SELECT 1 FROM chat_message z WHERE z.reply=m.seq)
    ORDER BY m.seq LIMIT 1`, token, now, Number(smartCapable)) || null;
}

export function removeUser(db, id) {
  const memberships = db.sql("SELECT cid FROM chat_member WHERE uid=?", id);
  for (const { cid } of memberships) depart(db, cid, id, "remove", null);
}
// Keep events in the same ordered, encrypted stream as messages. The sender
// and author snapshot identify the affected account even after account removal.
// Only the server can attach event metadata. A NULL agent never triggers a bot.
const eventText = {
  join: "加入了群聊", exit: "退出了群聊", kick: "被移出群聊",
  remove: "离开了群聊", disband: "因群聊解散而离开",
};
function memberEvent(db, cid, id, kind, actor, sent = Date.now()) {
  const nonce = "member:" + crypto.randomUUID();
  const { seq } = db.one(
    "INSERT INTO chat_message(cid,sender,author,body,sent,nonce) SELECT ?,id,name,?,?,? FROM account WHERE id=? RETURNING seq",
    cid, messageBox(db, cid, id, nonce, eventText[kind]), sent, nonce, id
  );
  db.sql("INSERT INTO chat_member_event(seq,kind,actor) VALUES(?,?,?)", seq, kind, actor);
}
function depart(db, cid, id, kind, actor) {
  const room = db.one("SELECT * FROM conversation WHERE id=?", cid);
  if (!room.pair) memberEvent(db, cid, id, kind, actor);
  db.sql("DELETE FROM chat_member WHERE cid=? AND uid=?", cid, id);
  db.sql("DELETE FROM auto_grant WHERE cid=?", cid);
  db.sql("DELETE FROM hosted WHERE cid=?", cid);
  const next = db.one(
    "SELECT uid FROM chat_member WHERE cid=? ORDER BY rowid LIMIT 1",
    cid
  );
  // A group with no memberships disappears from every inbox. Retain its
  // conversation, messages and membership log just like a disbanded group.
  if (room.pair) db.sql("DELETE FROM conversation WHERE id=?", cid);
  else if (next && room.creator === id) {
    db.sql("DELETE FROM chat_admin WHERE cid=? AND uid=?", cid, next.uid);
    db.sql("UPDATE conversation SET creator=? WHERE id=?", next.uid, cid);
  }
}
export function unread(db, id) {
  return db.one(
    "SELECT count(*) n FROM chat_member p JOIN chat_message m ON m.cid=p.cid AND m.seq>p.seen WHERE p.uid=? AND m.sender!=? AND NOT EXISTS(SELECT 1 FROM chat_member_event e WHERE e.seq=m.seq)",
    id,
    id
  ).n;
}
// This stream has exactly one reader/writer: the authenticated workspace
// identity. It never creates IM rooms, membership, invitations or grants.
function syncOwnTwins(db, { me, r, check, label }) {
  const { turns, after } = r;
  check(Number.isSafeInteger(after) && after >= 0);
  check(Array.isArray(turns) && turns.length <= 8);
  // A receipt is required even for a name update. A stale installation must
  // never replace a more recent rename. No message rows are rewritten.
  if (r.imNames !== undefined) {
    check(Array.isArray(r.imNames) && r.imNames.length <= 500);
    const names = r.imNames.map(entry => {
      check(Array.isArray(entry) && entry.length === 3);
      const [tid, name, changed] = entry;
      check(typeof tid === "string" && /^(default|[a-f0-9]{24})$/.test(tid));
      check(Number.isSafeInteger(changed) && changed >= 0);
      return [tid, label(name), Math.min(changed, Date.now())];
    });
    db.sql(`INSERT INTO twin_im_name(uid,twin,name,changed)
      SELECT ?,json_extract(j.value,'$[0]'),json_extract(j.value,'$[1]'),json_extract(j.value,'$[2]')
      FROM json_each(?) j WHERE EXISTS(
        SELECT 1 FROM twin_im_reply WHERE uid=? AND twin=json_extract(j.value,'$[0]'))
      ON CONFLICT(uid,twin) DO UPDATE SET name=excluded.name,changed=excluded.changed
      WHERE excluded.changed>twin_im_name.changed`, me.id, JSON.stringify(names), me.id);
  }
  const accepted = [];
  for (const item of turns) {
    check(item && typeof item === "object");
    const { nonce, twin, sent, kind, query, reply } = item;
    check(typeof nonce === "string" && /^[a-f0-9]{32}$/.test(nonce));
    check(typeof twin === "string" && /^(default|[a-f0-9]{24})$/.test(twin));
    const name = label(item.name);
    check(Number.isSafeInteger(sent) && sent > 0 && sent <= 8640000000000000);
    check(kind === "chat" || kind === "task");
    check(typeof query === "string" && query.trim() && typeof reply === "string");
    check(query.length + reply.length <= 500000);
    const saved = db.one(
      "INSERT INTO owner_twin_turn(uid,nonce,twin,name,sent,kind,query,reply) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(uid,nonce) DO NOTHING RETURNING seq",
      me.id, nonce, twin, name, sent, kind,
      db.vault.seal(["query",me.id,twin,nonce],query),
      db.vault.seal(["reply",me.id,twin,nonce],reply)
    );
    if (saved && Number.isSafeInteger(item.asked) && item.asked > 0 && item.asked <= sent)
      db.sql("INSERT INTO owner_twin_asked VALUES(?,?)", saved.seq, item.asked);
    accepted.push(nonce);
  }
  const rows = db.sql(
    "SELECT seq,nonce,twin,name,sent,kind,query,reply,asked FROM owner_twin_turn LEFT JOIN owner_twin_asked ON turn=seq WHERE uid=? AND seq>? ORDER BY seq LIMIT 9",
    me.id, after
  );
  let size = 0;
  const page = [];
  for (const row of rows) {
    for (const col of ["query","reply"])
      row[col] = readField(db,"owner_twin_turn",row.seq,[col,me.id,row.twin,row.nonce],row[col]);
    if (!row.asked) delete row.asked;
    if (row.kind === "file") {
      const file = db.one("SELECT * FROM chat_file WHERE turn=?", row.seq);
      if (file) row.attachment = metadata(db,file);
    }
    size += new TextEncoder().encode(JSON.stringify(row)).length;
    if (page.length === 8 || (page.length && size > 900000)) break;
    page.push(row);
  }
  const result = { accepted, turns: page, more: rows.length > page.length };
  if (r.replyAfter !== undefined) {
    check(Number.isSafeInteger(r.replyAfter) && r.replyAfter >= 0);
    const replies = db.sql("SELECT seq,twin,sent,cid,kind FROM twin_im_reply WHERE uid=? AND seq>? ORDER BY seq LIMIT 201",
      me.id, r.replyAfter);
    result.replyEvents = replies.slice(0,200);
    result.more ||= replies.length > 200;
  }
  return result;
}

export function chat(db, ctx) {
  if (ctx.r.action === "im_twin_sync") return syncOwnTwins(db, ctx);
  const { me, r, now, f, issued, digest, check, random, label } = ctx;
  const uid = me.id,
    t = me.tenant,
    op = r.action;
  const people = () => {
    const colleagues = t
      ? db.sql(
          "SELECT id,name,role FROM account WHERE tenant=? AND id!=? ORDER BY name",
          t,
          uid
        )
      : [];
    const friends = db
      .sql(
        `SELECT a.id,a.name,e.email,o.title AS company,a.tenant IS NOT NULL AS work
       FROM ${identity} JOIN contact c ON c.peer=a.id
       WHERE c.uid=? AND (a.tenant IS NULL OR a.tenant IS NOT ?) ORDER BY a.name`,
        uid,
        t
      )
      .map(({ work, ...person }) => {
        const external = !!(t || work);
        return {
          ...person,
          external,
          role: external ? "external" : "personal",
        };
      });
    return [...colleagues, ...friends];
  };
  function checkPeer(id) {
    const self = contactIdentity(db, uid);
    const peer = contactIdentity(db, id);
    check(self, "emailRequired");
    check(peer, "friendMissing");
    check(self.login !== peer.login, "friendSelf");
    for (const [org, other] of [
      [t, peer],
      [peer.tenant, self],
    ]) {
      if (org)
        check(
          org !== other.tenant &&
            !db.one(
              "SELECT 1 FROM person_org WHERE tenant=? AND person=?",
              org,
              other.login
            ),
          "alreadyColleague"
        );
    }
    check(
      !db.one("SELECT 1 FROM contact WHERE uid=? AND peer=?", uid, id),
      "alreadyFriends"
    );
  }
  const stamp = Date.now();
  const adminFlag = "EXISTS(SELECT 1 FROM chat_admin g WHERE g.cid=p.cid AND g.uid=p.uid) AS groupAdmin,";
  const valid = (v) => typeof v === "string" && /^[0-9a-f]{32}$/.test(v);
  const requirePeople = (ids, direct = false) => {
    check(
      Array.isArray(ids) &&
        ids.length >= 1 &&
        ids.length <= 49 &&
        ids.every(
          (id) => typeof id === "string" && valid(id.replace(/^ai:/, ""))
        ) &&
        new Set(ids).size === ids.length
    );
    const allowed = new Map(
      people()
        .filter((x) => direct || !x.external)
        .map((a) => [a.id, a])
    );
    check(
      ids.every(
        (id) =>
          (id === "ai:" + uid && ids.length >= 1) ||
          allowed.has(id.replace(/^ai:/, ""))
      ),
      "notContact"
    );
    return direct && allowed.get(ids[0].replace(/^ai:/, ""))?.external;
  };
  function connect(peer) {
    checkPeer(peer);
    for (const id of [uid, peer])
      check(
        db.one("SELECT count(*) n FROM contact WHERE uid=?", id).n <
          db.limit("contacts"),
        "chatLimit"
      );
    db.sql(
      "INSERT OR IGNORE INTO contact VALUES(?,?),(?,?)",
      uid,
      peer,
      peer,
      uid
    );
    db.sql(
      "DELETE FROM friend_request WHERE (sender=? AND recipient=?) OR (sender=? AND recipient=?)",
      uid,
      peer,
      peer,
      uid
    );
  }
  if (op === "im_helper_list") {
    return {items:db.sql(`SELECT h.twin,h.name,h.topics,h.code,e.labels FROM helper_card h
      LEFT JOIN helper_expertise e ON e.code=h.code WHERE h.uid=?`,uid)
      .map(({labels,...card})=>({...card,auto:JSON.parse(labels || "[]")}))};
  }
  function publicHelperName(value, topics) {
    const name = label(value,20);
    check(typeof topics==="string" && topics.length<=80 &&
      !/[\p{C}@<>/\\]|\d{7}/u.test(name+topics),"name");
    return name;
  }
  if (op === "im_helper_refresh" || (op === "im_helper_set" && r.enable)) {
    const labels = r.auto ?? [];
    check(Array.isArray(labels) && labels.length<=12 && labels.every(publicExpertise));
    if (op === "im_helper_refresh") {
      const card=db.one(`SELECT h.name,h.topics,e.labels FROM helper_card h LEFT JOIN helper_expertise e ON h.code=e.code
        WHERE h.uid=? AND h.twin=? AND h.code=?`,uid,r.twin,r.helperCode);
      if (!card || (card.labels || "[]")!==JSON.stringify(r.priorLabels)) return {updated:false};
      // Older clients refresh labels only. A rename also requires the name
      // seen before inference, so a slow job cannot undo a later rename.
      if (r.name !== undefined) {
        if (r.priorName !== card.name) return {updated:false};
        const name = publicHelperName(r.name,card.topics);
        if (name !== card.name)
          db.sql("UPDATE helper_card SET name=? WHERE code=?",name,r.helperCode);
      }
      // Inserting labels also rebuilds the index for name-only changes.
      db.sql("INSERT OR REPLACE INTO helper_expertise VALUES(?,?)",r.helperCode,JSON.stringify(labels));
      indexPending(db,"public",r.helperCode);
      return {updated:true};
    }
  }
  if (op === "im_helper_set") {
    check(typeof r.twin==="string" && /^(default|[0-9a-f]{24})$/.test(r.twin) &&
      r.confirmed===true && typeof r.enable==="boolean");
    if (!r.enable) {
      db.sql("DELETE FROM helper_card WHERE uid=? AND twin=?",uid,r.twin);
    } else {
      check(contactIdentity(db,uid),"emailRequired");
      const name = publicHelperName(r.name,r.topics);
      const code=random(16);
      db.sql("INSERT OR REPLACE INTO helper_card(uid,twin,code,name,topics) VALUES(?,?,?,?,?)",
        uid,r.twin,code,name,r.topics.trim());
      db.sql("INSERT INTO helper_expertise VALUES(?,?)",code,JSON.stringify(r.auto ?? []));
      indexPending(db,"public",code);
      return {enabled:true,code,auto:r.auto ?? []};
    }
    return {enabled:r.enable};
  }
  if (op === "im_helper_find") {
    check(Array.isArray(r.terms) && r.terms.length>0 && r.terms.length<=8 &&
      r.terms.every(x=>typeof x==="string" && /^[\p{L}\p{N}+#. -]{2,24}$/u.test(x)) &&
      typeof r.contacts==="boolean" && typeof r.strangers==="boolean" && (r.contacts||r.strangers));
    const terms = [...new Set(r.terms.map(x=>x.toLowerCase().trim()).filter(x=>x.length>=2))];
    if (f.prepareVectors) {
      if (terms.every(publicExpertise)) return embeddingPlan(db,"public",terms);
      // Unapproved terms can search sparse postings but never enter inference.
      return db.split ? {scope:"public",terms,query:"",jobs:[]} : null;
    }
    const directory = new Map(r.contacts ? people().map(p=>[p.id,p.name]) : []);
    const hits = text => terms.filter(term=>text.toLowerCase().includes(term));
    let best = null;
    function consider(score, result) {
      if (score && (!best || score>best.score)) best={score,result};
    }
    if (r.contacts) {
      const hints = new Set(Array.isArray(r.hints) ? r.hints : []);
      const pool = [...directory.keys()].map(peer=>({peer,pair:[uid,peer].sort().join("-")}));
      for (const row of db.sql(
        `SELECT j.value->>'peer' peer,c.id cid,m.mode,m.name,d.name pref FROM json_each(?) j
         LEFT JOIN conversation c ON c.pair=(j.value->>'pair')
         LEFT JOIN reply_mode m ON m.cid=c.id AND m.uid=(j.value->>'peer')
         LEFT JOIN reply_default d ON d.uid=(j.value->>'peer') AND EXISTS(
           SELECT 1 FROM session s WHERE s.token=d.token AND s.expires>?)`,JSON.stringify(pool),now)) {
        const name = (!row.mode || row.mode==="default") ? row.pref : row.name;
        const direct = hits(name||"");
        const related = row.cid && db.sql("SELECT seq,sender,nonce,body FROM chat_message WHERE cid=? AND sender=? AND agent=1 AND reply IS NOT NULL ORDER BY seq DESC LIMIT 30",row.cid,row.peer)
          .some(m=>hits(messageText(db,row.cid,m)).length);
        const score = (hints.has(row.peer)?8:0)+direct.length*4+(related?2:0);
        if (score && !ctx.disabled(db,row.peer))
          consider(score,{peer:row.peer,name:directory.get(row.peer),reason:hints.has(row.peer)?"hint":direct.length?"name":"history"});
      }
    }
    // Only explicitly published twin cards participate. Never expose the
    // stranger's workspace, login, account ID, private role or transcript.
    // Use the index for stranger discovery. Contacts retain literal matching
    // even in mixed searches. Unindexed legacy rows are still searchable.
    const rows = r.contacts ? db.sql(
      `SELECT h.uid,h.name,h.topics,h.code,coalesce(l.labels,'[]') labels,0 sparse,0 dense
       FROM json_each(?) j JOIN helper_card h ON h.uid=j.value
       LEFT JOIN helper_expertise l ON l.code=h.code ORDER BY h.code`,
      JSON.stringify([...directory.keys()])) : [];
    const self = r.strangers && contactIdentity(db,uid);
    if (self) {
      // Apply the same login, company and friendship exclusions as checkPeer
      // before shortlisting. Recheck the winning card before returning it.
      rows.push(...db.sql(vectorCTE + `,
        pool AS (
          SELECT doc,sparse,dense FROM recalled
          UNION ALL SELECT seq,0,0 FROM match_doc WHERE scope='public' AND ready=0
        ), eligible AS (
          SELECT h.uid,h.name,h.topics,h.code,coalesce(l.labels,'[]') labels,
                 p.sparse,p.dense
          FROM pool p JOIN match_doc d ON d.seq=p.doc JOIN helper_card h ON h.code=d.helper
          JOIN ${identity} LEFT JOIN helper_expertise l ON l.code=h.code
          WHERE a.id=h.uid AND ${available} AND e.uid<>?
            AND (? IS NULL OR a.tenant IS NOT ?)
            AND NOT EXISTS (SELECT 1 FROM person_org WHERE tenant=? AND person=e.uid)
            AND NOT EXISTS (SELECT 1 FROM person_org WHERE tenant=a.tenant AND person=?)
            AND NOT EXISTS (SELECT 1 FROM contact WHERE uid=? AND peer=a.id)
        ), ranked AS (
          SELECT x.*,sum(CASE
            WHEN instr(lower(x.labels),json_quote(q.value)) THEN 10
            WHEN instr(lower(x.labels),q.value) THEN 7
            WHEN instr(lower(x.topics),q.value) THEN 5
            WHEN instr(lower(x.name),q.value) THEN 2 ELSE 0 END) literal
          FROM eligible x CROSS JOIN json_each(?) q GROUP BY x.code
        )
        SELECT * FROM ranked WHERE literal>0 OR sparse>=0.56 OR dense>=0.74
        ORDER BY literal+(CASE WHEN literal=0 THEN 3.5 ELSE 0.95 END)*max(sparse,dense) DESC,code LIMIT 50`,
        ...recall(db,"public",terms,f.embeddings),self.login,t,t,t,self.login,uid,JSON.stringify(terms)));
    }
    for (const row of rows) {
      const known=directory.has(row.uid);
      if (known ? !r.contacts : !r.strangers) continue;
      const labels=JSON.parse(row.labels).map(x=>x.toLowerCase());
      const rank=t=>labels.findIndex(label=>label.includes(t));
      const derived=terms.filter(t=>rank(t)>=0);
      const manual=hits(row.topics).filter(t=>!derived.includes(t));
      const matched=[...new Set([...derived,...manual,...hits(row.name)])];
      const semantic=!matched.length;
      if (semantic && (known || (row.sparse<0.56 && row.dense<0.74))) continue;
      const similarity=known ? 0 : Math.max(row.sparse,row.dense);
      const score=derived.reduce((n,t)=>n+(labels.includes(t)?10:7)+(12-rank(t))/16,0)
        +manual.length*5+(matched.length-derived.length-manual.length)*2
        +(known ? 1 : similarity*(semantic ? 3.5 : 0.95));
      if (best && score<=best.score) continue;
      if (!known) {
        try { checkPeer(row.uid); } catch { continue; }
      } else if (ctx.disabled(db,row.uid)) continue;
      consider(score,{name:known ? directory.get(row.uid)+" · "+row.name : row.name,
        reason:"card",matched:semantic ? terms : matched,...(semantic ? {semantic:true} : {}),
        ...(known?{peer:row.uid}:{code:row.code})});
    }
    return {match:best?.result || null};
  }
  if (op === "im_friend_request" || op === "im_helper_request") {
    // Redeem only a still-published card. Revocation invalidates old results.
    const peer = op === "im_helper_request"
      ? (r.confirmed === true && valid(r.helperCode) &&
         db.one("SELECT uid FROM helper_card WHERE code=?", r.helperCode)?.uid)
      : db.one("SELECT uid FROM verified_email WHERE email=?",address(r.email,check))?.uid;
    check(peer, "friendMissing");
    checkPeer(peer);
    check(
      !db.one(
        "SELECT 1 FROM friend_request WHERE sender=? AND recipient=?",
        peer,
        uid
      ),
      "friendIncoming"
    );
    check(
      !db.one(
        "SELECT 1 FROM friend_request WHERE sender=? AND recipient=?",
        uid,
        peer
      ),
      "friendSent"
    );
    for (const id of [uid, peer]) {
      check(
        db.one("SELECT count(*) n FROM contact WHERE uid=?", id).n <
          db.limit("contacts"),
        "chatLimit"
      );
      check(
        db.one(
          "SELECT count(*) n FROM friend_request WHERE sender=? OR recipient=?",
          id,
          id
        ).n < db.limit("contacts"),
        "friendLimit"
      );
    }
    const requestId = random(16);
    db.sql(
      "INSERT INTO friend_request VALUES(?,?,?,?)",
      requestId,
      uid,
      peer,
      now
    );
    if (op === "im_helper_request")
      db.sql("INSERT INTO helper_invite SELECT ?,name FROM helper_card WHERE code=?",requestId,r.helperCode);
    return { sent: true };
  }
  if (op === "im_friend_reply") {
    check(
      valid(r.requestId) && ["accept", "decline", "cancel"].includes(r.decision)
    );
    const request = db.one(
      "SELECT sender,recipient FROM friend_request WHERE id=?",
      r.requestId
    );
    check(
      request &&
        (r.decision === "cancel" ? request.sender : request.recipient) === uid,
      "friendGone"
    );
    if (r.decision === "accept") {
      check(
        incoming(db, uid).some((x) => x.id === r.requestId),
        "friendGone"
      );
      connect(request.sender);
      return { peer: request.sender };
    }
    db.sql("DELETE FROM friend_request WHERE id=?", r.requestId);
    return { ok: true };
  }
  if (op === "im_ticket") {
    check(contactIdentity(db, uid), "emailRequired");
    db.sql(
      "INSERT OR REPLACE INTO contact_ticket VALUES(?,?,?)",
      uid,
      digest,
      now + 86400
    );
    return { code: issued };
  }
  if (op === "im_redeem") {
    check(f.code, "friend");
    const p = db.one(
      "SELECT a.id FROM contact_ticket c JOIN account a ON a.id=c.uid WHERE c.code=? AND c.expires>?",
      f.code,
      now
    );
    check(p && p.id !== uid, "friend");
    connect(p.id);
    db.sql("DELETE FROM contact_ticket WHERE uid=?", p.id);
    return { peer: p.id };
  }
  // A reply policy belongs to the recipient's authenticated workspace identity.
  // Existing DM-only defaults need fresh consent before covering groups.
  // Legacy agent addresses never inherit a default.
  const unified = r.byAccount === true;
  const aliasFor = () => {
    const name = label(r.twinName, 20);
    check(name && !/[\p{C}\p{Zl}\p{Zp}]/u.test(name), "name");
    return name;
  };
  const defaultFor = (id, group = false) =>
    db.one(
      "SELECT d.* FROM reply_default d JOIN session s ON d.token=s.token " +
        (group ? "JOIN reply_default_group g ON g.uid=d.uid " : "") +
        "WHERE d.uid=? AND s.expires>?",
      id,
      now
    );
  function policy(cid, id, mode, name = null) {
    db.sql(
      "INSERT OR REPLACE INTO reply_mode VALUES(?,?,?,?)",
      cid,
      id,
      mode,
      name
    );
  }
  if (op === "im_default") {
    check(unified && r.confirmed === true && typeof r.enable === "boolean");
    if (r.enable) {
      check(db.limit("grants"), "limit");
      check(typeof r.driver === "string" && r.driver.length <= 200);
      db.sql(
        "INSERT OR REPLACE INTO reply_default VALUES(?,?,?,?)",
        uid,
        f.token,
        r.driver,
        aliasFor()
      );
      // REPLACE cascades to the old scope, including when saved by older clients.
      if (r.groups === true)
        db.sql("INSERT INTO reply_default_group VALUES(?)", uid);
    } else db.sql("DELETE FROM reply_default WHERE uid=?", uid);
    db.sql(
      "DELETE FROM auto_grant WHERE uid=? AND cid IN (SELECT cid FROM reply_mode WHERE uid=? AND mode='default')",
      uid,
      uid
    );
    return { ok: true };
  }
  function inherit(cid, id, cursor, group = false) {
    const mode = db.one(
      "SELECT mode FROM reply_mode WHERE cid=? AND uid=?",
      cid,
      id
    )?.mode;
    if (mode && mode !== "default") return;
    if (db.one("SELECT 1 FROM hosted WHERE cid=? AND uid=?", cid, id)) return;
    const pref = defaultFor(id, group);
    if (!pref || !db.limit("grants")) return;
    const grant = db.one(
      "SELECT token,driver FROM auto_grant WHERE cid=? AND uid=?",
      cid,
      id
    );
    if (
      grant &&
      (!mode || (grant.token === pref.token && grant.driver === pref.driver))
    )
      return;
    db.sql(
      "INSERT OR REPLACE INTO auto_grant VALUES(?,?,?,NULL,NULL,?,NULL,?)",
      cid,
      id,
      pref.token,
      cursor,
      pref.driver
    );
    policy(cid, id, "default");
  }
  function addActors(cid, actors, high, group) {
    const users = new Set(actors.map((x) => x.replace(/^ai:/, "")));
    const joined = [];
    for (const id of users) {
      const human = Number(actors.includes(id)),
        bot = Number(actors.includes("ai:" + id));
      const old = db.one(
        "SELECT * FROM chat_member WHERE cid=? AND uid=?",
        cid,
        id
      );
      if (old) {
        check(!((human && old.human) || (bot && old.bot)), "duplicateMember");
        db.sql(
          "UPDATE chat_member SET human=max(human,?),bot=max(bot,?) WHERE cid=? AND uid=?",
          human,
          bot,
          cid,
          id
        );
      } else {
        check(
          db.one(
            unified
              ? "SELECT count(DISTINCT coalesce(replace(c.pair,'ai:',''),c.id)) n FROM chat_member m JOIN conversation c ON c.id=m.cid WHERE m.uid=?"
              : "SELECT count(*) n FROM chat_member WHERE uid=?",
            id
          ).n < db.limit("rooms") ||
            (unified &&
              actors.length === 2 &&
              db.one(
                "SELECT 1 FROM conversation WHERE replace(pair,'ai:','')=? AND id!=?",
                [...actors].sort().join("-"),
                cid
              )),
          "chatLimit"
        );
        db.sql(
          "INSERT INTO chat_member VALUES(?,?,?,?,?,?)",
          cid,
          id,
          high,
          high,
          human,
          bot
        );
        if (group) joined.push(id);
      }
    }
    check(
      db.one("SELECT sum(human+bot) n FROM chat_member WHERE cid=?", cid).n <=
        50,
      "chatLimit"
    );
    db.sql("DELETE FROM auto_grant WHERE cid=?", cid);
    db.sql("DELETE FROM hosted WHERE cid=?", cid);
    for (const id of joined) memberEvent(db, cid, id, "join", uid, stamp);
  }
  if (op === "im_help") {
    // Match and deliver in one directory transaction. No directory-wide probe
    // messages, provisional rooms, or fallback to a human/group.
    check(unified && Array.isArray(r.candidates) && r.candidates.length > 0 &&
      r.candidates.every(x => x && valid(x.id) && typeof x.hint === "boolean") &&
      typeof r.topic === "string" && /^[\u4e00-\u9fff]{2,16}$/.test(r.topic) &&
      valid(r.nonce));
    const body = r.topic === "重复投递" ? "同一事件重复投递时，如何验收只生效一次？"
      : r.topic + "有哪些通用做法和注意事项？";
    if (db.sql("SELECT seq,cid,sender,nonce,body FROM chat_message WHERE sender=? AND agent=1 AND sent>?",
      uid, stamp - 600000).some(m => messageText(db,m.cid,m) === body)) return {status:"recent"};
    const allowed = new Set(people().map(p => p.id));
    const pool = r.candidates.filter(x => allowed.has(x.id)).map(x => ({
      id:x.id, hint:x.hint, pair:[uid,x.id].sort().join("-")
    }));
    const rows = db.sql(
      `WITH pool AS (SELECT value->>'id' peer,value->>'pair' pair,value->>'hint' hint FROM json_each(?))
       SELECT p.peer,p.hint,c.id cid,m.mode,m.name,d.name pref,h.uid hosted,
         EXISTS(SELECT 1 FROM auto_grant g JOIN session s ON g.token=s.token
           WHERE g.cid=c.id AND g.uid=p.peer AND s.expires>?
           AND ((g.remaining IS NULL AND g.expires IS NULL) OR (g.remaining>0 AND g.expires>?))) local,
         0 related
       FROM pool p LEFT JOIN conversation c ON c.pair=p.pair
       LEFT JOIN reply_mode m ON m.cid=c.id AND m.uid=p.peer
       LEFT JOIN hosted h ON h.cid=c.id AND h.uid=p.peer
       LEFT JOIN reply_default d ON d.uid=p.peer AND EXISTS(
         SELECT 1 FROM session s WHERE s.token=d.token AND s.expires>?)`,
      JSON.stringify(pool),now,now,now
    );
    // Only narrow work domains count. A generic assistant name is not a match.
    const domains = [
      [/测试|验收|用例|回归/, /测试|质检|质量保障|\bQA\b/i],
      [/灰度|上线|发布|部署|回滚|故障|监控/, /运维|发布|SRE|DevOps/i],
      [/数据迁移|数据库|备份|索引|慢查询/, /数据库|DBA|数据工程/i],
      [/产品设计|需求评审|需求分析|产品需求/, /产品经理|产品设计|产品顾问/],
      [/支付回调|入账核对/, /支付|对账/],
      [/接口设计|并发|限流|重试|缓存/, /后端|架构师/],
    ];
    let best = null, top = 0, tied = false;
    for (const row of rows) {
      const pref = (!row.mode || row.mode === "default") && db.limit("grants") && row.pref;
      if (!row.hosted && !row.local && !pref) continue;
      const name = row.hosted ? "" : pref || row.name || "";
      const domain = domains.some(([topic, role]) => topic.test(r.topic) && role.test(name));
      if (row.cid) row.related = Number(db.sql(
        "SELECT seq,sender,nonce,body FROM chat_message WHERE cid=? AND sender=? AND agent=1 AND reply IS NOT NULL ORDER BY seq DESC LIMIT 30",
        row.cid,row.peer).some(m => messageText(db,row.cid,m).includes(r.topic)));
      const score = 8 * row.hint + 4 * Number(name.includes(r.topic)) + 2 * row.related + Number(domain);
      if (!score || score < top || ctx.disabled(db,row.peer)) continue;
      if (score === top) { tied = true; continue; }
      best = row;
      top = score;
      tied = false;
    }
    if (!best || tied) return {status:tied ? "ambiguous" : "miss"};
    const peer = best.peer;
    const invoke = fields => chat(db,{...ctx,helpPeer:peer,r:{byAccount:true,...fields}});
    const cid = best.cid || invoke({action:"im_create",ids:[peer]}).cid;
    const result = invoke({action:"im_send",cid,delegate:true,
      twinName:r.twinName,body,nonce:r.nonce});
    return {cid,peer,seq:result.seq,status:"sent"};
  }
  if (op === "im_create") {
    const ids =
      unified && Array.isArray(r.ids)
        ? r.ids.map((id) =>
            typeof id === "string" ? id.replace(/^ai:/, "") : id
          )
        : r.ids;
    if (unified) check(Array.isArray(ids) && !ids.includes(uid), "notContact");
    const external = requirePeople(ids, Array.isArray(ids) && ids.length === 1);
    check(
      ids.some((id) => id !== "ai:" + uid),
      "notContact"
    );
    const self =
      !unified && ids.length === 1 && r.agent === true ? "ai:" + uid : uid;
    const pair = ids.length === 1 ? [self, ...ids].sort().join("-") : null;
    // Legacy requests can contain both a person and their AI address.
    if (!pair || r.title)
      check(new Set([uid, ...ids.map(id => id.replace(/^ai:/, ""))]).size >= 3, "groupMinimum");
    if (pair) {
      const found = db.one("SELECT id FROM conversation WHERE pair=?", pair);
      if (found) return { cid: found.id };
    }
    const cid = random(16);
    db.sql(
      "INSERT INTO conversation VALUES(?,?,?,?,?,?)",
      cid,
      external ? null : t,
      pair,
      pair ? null : label(r.title, 40),
      uid,
      stamp
    );
    addActors(cid, [self, ...ids], 0, !pair);
    return { cid };
  }
  if (op === "im_claim") {
    const job = pending(db, f.token, now, r.smartCapable === true);
    if (!job) return r.followup === true ? claimFollowup(db, ctx) : {};
    const claim = random(16);
    const grant = db.one(
      "UPDATE auto_grant SET remaining=remaining-1,cursor=?,claim=? WHERE cid=? AND uid=? RETURNING driver",
      job.seq,
      claim,
      job.cid,
      uid
    );
    return {
      ...job,
      inherited:
        db.one(
          "SELECT mode FROM reply_mode WHERE cid=? AND uid=?",
          job.cid,
          uid
        )?.mode === "default",
      claim,
      driver: grant.driver,
      body: messageText(db,job.cid,db.one("SELECT seq,sender,nonce,body FROM chat_message WHERE seq=?", job.seq)),
    };
  }
  const cid = r.cid;
  // An external DM has no organization owner. Require the exact workspace
  // member AND a contact edge to its peer. No group gets this exception.
  const scope = `(c.tenant IS ? OR (c.tenant IS NULL AND c.pair IS NOT NULL
    AND EXISTS(SELECT 1 FROM contact f JOIN chat_member other ON other.uid=f.peer
               WHERE f.uid=p.uid AND other.cid=c.id)))`;
  const access = () => {
    check(valid(cid), "chatGone");
    const room = db.one(
      "SELECT c.*,p.start,p.seen,p.bot,p.human FROM chat_member p JOIN conversation c ON c.id=p.cid WHERE c.id=? AND p.uid=? AND " +
        scope,
      cid,
      uid,
      t
    );
    check(room, "chatGone");
    return room;
  };
  // Keep historic rooms intact (including nonces, local task IDs and read
  // cursors). Present their messages as one ordered stream on new clients.
  const accountPair = (room) => room.pair && !room.pair.includes("ai:");
  if (op === "im_sync") {
    // The list and the opened thread must agree, including expired grants,
    // explicit manual overrides and inherited defaults.
    const replyFlags = "EXISTS(SELECT 1 FROM hosted h WHERE h.cid=p.cid AND h.uid=p.uid) hosted,EXISTS(SELECT 1 FROM auto_grant g WHERE g.uid=p.uid AND g.cid=p.cid AND ((g.expires IS NULL AND g.remaining IS NULL) OR (g.remaining>0 AND g.expires>unixepoch())) AND EXISTS(SELECT 1 FROM session s WHERE s.token=g.token AND s.expires>unixepoch())) enabled";
    const replyState = (member, mode, eligible, preference) => {
      const follow = !!(eligible && (!mode || mode.mode === "default") && !member.hosted);
      const pref = follow && preference();
      const enabled = !!(member.enabled || pref);
      return {
        follow, enabled,
        replyName: member.hosted ? "云端摘要助手"
          : enabled ? pref?.name || mode?.name || "AI 分身" : "",
      };
    };
    const offlineState = (revision, binding, syncReady, history) => ({
      history: !binding ? null : history == null ? "summary" : history ? "ready" : "pending",
      revision: revision || "", syncReady, enabled: syncReady && !!binding,
      ref: syncReady && binding ? binding : null,
    });
    const rooms = db.sql(
      "SELECT c.id,c.title,c.created,c.pair,c.pair IS NULL AS grouped,c.creator,p.human,p.bot," + adminFlag +
        "(SELECT a.id FROM chat_member x JOIN account a ON a.id=x.uid WHERE x.cid=c.id AND x.uid!=? LIMIT 1) peer," +
        "(SELECT x.bot FROM chat_member x WHERE x.cid=c.id AND x.uid!=p.uid LIMIT 1) peerBot," +
        (unified
          ? "(SELECT count(*) FROM chat_member x WHERE x.cid=c.id) size,"
          : "(SELECT sum(x.human+x.bot) FROM chat_member x WHERE x.cid=c.id) size,") +
        "(SELECT count(*) FROM chat_message l WHERE l.cid=c.id AND l.seq>p.seen AND l.sender!=? AND NOT EXISTS(SELECT 1 FROM chat_member_event e WHERE e.seq=l.seq)) unread," +
        "(SELECT kind FROM chat_member_event e WHERE e.seq=m.seq) memberEvent," +
        "m.seq,m.sent,m.author,m.sender,m.agent,m.nonce,m.body FROM chat_member p JOIN conversation c ON p.cid=c.id LEFT JOIN chat_message m ON m.seq=(SELECT max(seq) FROM chat_message WHERE cid=c.id AND seq>p.start) WHERE p.uid=? AND " +
        scope +
        " ORDER BY coalesce(m.sent,c.created) DESC",
      uid,
      uid,
      uid,
      t
    );
    for (const row of rooms) {
      row.preview = row.seq ? messageText(db,row.id,row).slice(0,65) : null;
      delete row.body;
      delete row.nonce;
    }
    const previews = new Map(rooms.filter(x => x.grouped && x.agent).map(x => [x.seq, x]));
    if (previews.size) {
      for (const {seq, name} of db.sql(
        `SELECT e.seq,n.name FROM twin_im_reply e JOIN twin_im_name n USING(uid,twin)
         WHERE e.seq IN (SELECT value FROM json_each(?))`, JSON.stringify([...previews.keys()])
      )) previews.get(seq).twinName = name;
    }
    const directory = people();
    const externalIds = new Set(
      directory.filter((x) => x.external).map((x) => x.id)
    );
    for (const row of rooms)
      row.external = !row.grouped && externalIds.has(row.peer);
    const combined = new Map(),
      visible = [];
    for (const row of rooms) {
      const legacy = row.pair?.includes("ai:");
      delete row.pair;
      if (!unified || row.grouped) {
        visible.push(row);
        continue;
      }
      let entry = combined.get(row.peer);
      if (!entry) {
        entry = { ...row, legacy: !!legacy, ids: [], unread: 0 };
        combined.set(row.peer, entry);
        visible.push(entry);
      }
      entry.ids.push(row.id);
      entry.unread += row.unread;
      if ((row.seq || 0) > (entry.seq || 0)) {
        for (const k of ["seq", "sent", "author", "sender", "agent", "preview"])
          entry[k] = row[k];
      }
      if (!legacy)
        Object.assign(entry, {
          id: row.id,
          human: 1,
          bot: 0,
          peerBot: 0,
          legacy: false,
        });
    }
    if (unified) {
      const waiting = new Set(db.sql(
        "SELECT DISTINCT cid FROM offline_followup WHERE uid=? AND (state='review' OR (state='busy' AND deadline<=?))",
        uid, now
      ).map(x => x.cid));
      for (const room of visible) if (waiting.has(room.id)) room.followupReview = true;
    }
    const result = {
      rooms: visible,
      people: directory,
      job: !!pending(db, f.token, now) || !!nextFollowup(db,uid),
    };
    if (unified) {
      const pref = defaultFor(uid);
      result.defaultReply = pref
        ? { name: pref.name, local: pref.token === f.token }
        : null;
      result.byAccount = true;
      if (r.replyControls === true && r.offlineCapable === true) {
        // One indexed lookup across this user's memberships, never one
        // request per chat. Attach only to visible, canonical direct rooms.
        const direct = new Map(visible.filter(x => !x.grouped && !x.legacy && x.size === 2)
          .map(x => [x.id, x]));
        if (direct.size) {
          const ready = syncStatus(db, uid).ready;
          const inherited = pref && db.limit("grants") && pref;
          const rows = db.sql(
            `SELECT p.cid,${replyFlags},m.mode,m.name,s.revision,b.twin,b.rev,b.name AS offlineName,h.parts=h.received AS history
             FROM chat_member p
             LEFT JOIN reply_mode m ON m.cid=p.cid AND m.uid=p.uid
             LEFT JOIN offline_share s ON s.cid=p.cid AND s.uid=p.uid
             LEFT JOIN offline_binding b ON b.cid=p.cid AND b.uid=p.uid
             LEFT JOIN offline_history h ON h.cid=p.cid AND h.uid=p.uid
             WHERE p.uid=?`, uid
          );
          for (const row of rows) {
            const entry = direct.get(row.cid);
            if (!entry) continue;
            const mode = row.mode ? row : null;
            const online = replyState(row, mode, true, () => inherited);
            const binding = row.twin && { id: row.twin, rev: row.rev, name: row.offlineName };
            entry.replyControls = {
              hosted: !!row.hosted, enabled: online.enabled, replyName: online.replyName,
              offline: offlineState(row.revision, binding, ready, row.history),
            };
          }
        }
      }
    }
    result.incoming = incoming(db, uid);
    result.outgoing = db.sql(
      "SELECT r.id,coalesce(h.name,e.email) email FROM friend_request r LEFT JOIN helper_invite h ON h.request=r.id LEFT JOIN verified_email e ON e.uid=r.recipient WHERE r.sender=? AND (h.name IS NOT NULL OR e.email IS NOT NULL) ORDER BY r.created DESC,r.rowid DESC",
      uid
    );
    if (cid) {
      const room = access();
      result.start = room.start;
      result.members = db.sql(
        "SELECT a.id,a.name,p.human,p.bot," + adminFlag + replyFlags + " FROM chat_member p JOIN account a ON p.uid=a.id WHERE p.cid=? ORDER BY p.rowid",
        cid
      );
      const stream =
        unified && room.pair ? visible.find((x) => x.ids?.includes(cid)) : null;
      const ids = stream?.ids || [cid];
      const placeholders = ids.map(() => "?").join(",");
      if (unified) {
        if (accountPair(room) && ids.length > 1) {
          result.legacyReplies = !!db.one(
            `SELECT 1 FROM auto_grant WHERE uid=? AND cid IN (${placeholders}) AND cid!=?
            UNION ALL SELECT 1 FROM hosted WHERE uid=? AND cid IN (${placeholders}) AND cid!=?`,
            uid,
            ...ids,
            cid,
            uid,
            ...ids,
            cid
          );
        }
        for (const member of result.members) {
          const mode = db.one(
            "SELECT mode,name FROM reply_mode WHERE cid=? AND uid=?",
            cid,
            member.id
          );
          const group = !room.pair && !!member.human;
          if (!room.pair && member.id === uid)
            member.groupMode = mode?.mode === "smart" ? "smart" : "mention";
          Object.assign(member, replyState(member, mode, accountPair(room) || group,
            () => db.limit("grants") && defaultFor(member.id, group)));
        }
      }
      if (unified && accountPair(room) && r.offlineCapable === true) {
        const other = result.members.find(m=>m.id!==uid);
        if (other) {
          const offline = offlineTwin(db,ctx,cid,other.id);
          other.offlineName = offline?.name || "";
          other.noOfflineTwin = !offline && !other.hosted && !online(db,now,other.id) &&
            (!other.enabled || !!db.one("SELECT 1 FROM offline_twin WHERE uid=?",other.id));
        }
        const share = db.one("SELECT revision,parts=received AS history FROM offline_share LEFT JOIN offline_history USING(uid,cid) WHERE uid=? AND cid=?",uid,cid);
        const binding = db.one("SELECT twin AS id,rev,name FROM offline_binding WHERE uid=? AND cid=?",uid,cid);
        const syncReady = syncStatus(db, uid).ready;
        result.followup = syncReady && binding ? followupReview(db, uid, cid, now) : null;
        result.offlineShare = { ...offlineState(share?.revision, binding, syncReady, share?.history), items: [] };
      }
      const host = db.one(
        "SELECT rev,cards FROM hosted WHERE cid=? AND uid=?",
        cid,
        uid
      );
      result.host = host
        ? { rev: host.rev, cards: JSON.parse(db.vault.open(["host",uid,cid],host.cards)) }
        : null;
      if (host) {
        const feed = feedState(db, cid, uid, f.token);
        if (feed)
          result.host.feed = {
            marker: feed.marker,
            cards: feed.cards,
            local: feed.local,
          };
      }
      result.grant =
        db.one(
          "SELECT remaining,expires,driver,expires IS NULL AS persistent,token=? AS local FROM auto_grant WHERE cid=? AND uid=? AND (expires IS NULL OR expires>?)",
          f.token,
          cid,
          uid,
          now
        ) || null;
      if (result.grant && unified)
        result.grant.inherited = result.members.find(
          (x) => x.id === uid
        ).follow;
      const history = r.before !== undefined;
      if (history) check(Number.isSafeInteger(r.before) && r.before > 0);
      const after =
        !history && Number.isSafeInteger(r.after)
          ? Math.max(room.start, r.after)
          : room.start;
      // Legacy clients expect the newest messages in chronological order.
      // Both cursors are exclusive and cannot bypass the membership boundary.
      const page = db.sql(
        `SELECT cid,seq,sender,author,body,sent,nonce,agent,target,reply,
          (SELECT kind FROM chat_member_event e WHERE e.seq=chat_message.seq) memberEvent
          FROM chat_message WHERE cid IN (${placeholders}) AND seq>?` +
          (history ? " AND seq<?" : "") +
          " ORDER BY seq DESC LIMIT ?",
        ...ids,
        after,
        ...(history ? [r.before] : []),
        PAGE_SIZE + 1
      );
      result.hasOlder = page.length > PAGE_SIZE;
      if (result.hasOlder) page.pop();
      for (const row of page) {
        row.body = messageText(db,row.cid,row);
        if (row.agent && row.nonce.startsWith("smart:"))
          row.reply = Number(row.nonce.split(":")[1]);
        delete row.cid;
      }
      if (page.length) {
        const bySeq = new Map(page.map(row => [row.seq, row]));
        for (const file of db.sql(
          "SELECT * FROM chat_file WHERE seq IN (SELECT value FROM json_each(?))",
          JSON.stringify([...bySeq.keys()])
        )) bySeq.get(file.seq).attachment = metadata(db,file);
      }
      // The client can already have the tail in SQLite. Refresh its labels
      // even on an empty delta, enforcing the same room and membership start.
      const cached = r.authorSeqs ?? [];
      check(Array.isArray(cached) && cached.length <= PAGE_SIZE && cached.every(Number.isSafeInteger));
      const agents = new Map(page.filter(m => m.agent).map(m => [m.seq, m]));
      if (agents.size || cached.length) {
        const labels = db.sql(
          `SELECT m.seq,n.name FROM chat_message m JOIN twin_im_reply e ON e.seq=m.seq AND e.cid=m.cid
           JOIN twin_im_name n ON n.uid=e.uid AND n.twin=e.twin
           WHERE m.seq IN (SELECT value FROM json_each(?)) AND m.seq>? AND m.cid IN (${placeholders})`,
          JSON.stringify([...agents.keys(), ...cached]), room.start, ...ids);
        for (const {seq, name} of labels) {
          if (agents.has(seq)) agents.get(seq).twinName = name;
          else (result.authorNames ??= {})[seq] = name;
        }
      }
      result.lines = page.reverse();
      if (
        !history &&
        Number.isSafeInteger(r.read) &&
        (ids.length > 1 || r.read > room.seen) &&
        db.one(
          `SELECT 1 FROM chat_message WHERE cid IN (${placeholders}) AND seq=?`,
          ...ids,
          r.read
        )
      ) {
        db.sql(
          `UPDATE chat_member SET seen=max(seen,?) WHERE cid IN (${placeholders}) AND uid=?`,
          r.read,
          ...ids,
          uid
        );
        const entry = stream || rooms.find((x) => x.id === cid);
        entry.unread = db.one(
          `SELECT count(*) n FROM chat_message m JOIN chat_member p ON p.cid=m.cid WHERE m.cid IN (${placeholders}) AND m.seq>p.seen AND m.sender!=? AND p.uid=? AND NOT EXISTS(SELECT 1 FROM chat_member_event e WHERE e.seq=m.seq)`,
          ...ids,
          uid,
          uid
        ).n;
      }
    }
    return result;
  }
  if (["im_file_get","im_file_put","im_file_private"].includes(op))
    return fileAction(db, ctx, cid ? access() : null);
  const room = access();
  if (op.startsWith("im_followup_")) {
    check(unified && accountPair(room), "role");
    return finishFollowup(db,ctx,cid);
  }
  if (["im_offline_part","im_offline_get","im_offline_answer","im_offline_share","im_offline_set"].includes(op)) {
    check(unified && accountPair(room),"role");
    return offlineAction(db,ctx,cid);
  }
  // Publishing and enabling are always for the authenticated member only.
  const canReply = room.bot || (room.human && unified);
  const hostingRoom = { ...room, bot: room.bot || (room.human && !room.pair?.includes("ai:")) };
  if (
    unified &&
    accountPair(room) &&
    ["im_enable", "im_disable", "im_follow", "im_host", "im_feed_on"].includes(
      op
    )
  ) {
    for (const table of ["auto_grant", "hosted"]) {
      db.sql(
        `DELETE FROM ${table} WHERE uid=? AND cid IN
        (SELECT id FROM conversation WHERE replace(pair,'ai:','')=? AND id!=?)`,
        uid,
        room.pair,
        cid
      );
    }
  }
  if (op === "im_follow") {
    check(unified && (accountPair(room) || (!room.pair && room.human)), "role");
    check(
      !db.one("SELECT 1 FROM hosted WHERE cid=? AND uid=?", cid, uid),
      "mode"
    );
    db.sql("DELETE FROM auto_grant WHERE cid=? AND uid=?", cid, uid);
    db.sql("DELETE FROM reply_mode WHERE cid=? AND uid=?", cid, uid);
    return { ok: true };
  }
  if (op.startsWith("im_feed_")) {
    const result = feedAction(db, ctx, cid, hostingRoom);
    if (op === "im_feed_on") policy(cid, uid, "manual");
    return result;
  }
  if (op === "im_host") {
    const result = publish(db, ctx, cid, hostingRoom);
    policy(cid, uid, "manual");
    return result;
  }
  if (op === "im_unhost") {
    check(hostingRoom.bot && valid(r.revision), "role");
    check(
      db.one(
        "DELETE FROM hosted WHERE cid=? AND uid=? AND rev=? RETURNING uid",
        cid,
        uid,
        r.revision
      ),
      "stale"
    );
    return { ok: true };
  }
  if (op === "im_sources" || op === "im_free") {
    const result = sources(db, ctx, cid, room);
    if (op === "im_free") reserve(db, ctx);
    return result;
  }
  if (op === "im_enable") {
    check(
      !db.one("SELECT 1 FROM hosted WHERE cid=? AND uid=?", cid, uid),
      "mode"
    );
    check(canReply, "role");
    check(typeof r.driver === "string" && r.driver.length <= 200);
    // Only a new, explicit consent can lift both limits. Older clients keep their original policy.
    const persistent = r.persistent === true;
    if (r.groupMode !== undefined)
      check(!room.pair && unified && persistent && !r.include && r.twinName &&
        ["smart","mention"].includes(r.groupMode), "mode");
    if (persistent) verifyAudience(db, cid, r, check);
    let cursor = db.one(
      "SELECT coalesce(max(seq),0) n FROM chat_message WHERE cid=?",
      cid
    ).n;
    if (r.include) {
      check(
        r.include === cursor &&
          cursor > room.start &&
          db.one(
            "SELECT 1 FROM chat_message WHERE cid=? AND seq=? AND target=?",
            cid,
            cursor,
            uid
          ),
        "latest"
      );
      cursor--;
    }
    db.sql(
      "INSERT OR REPLACE INTO auto_grant VALUES(?,?,?,?,?,?,NULL,?)",
      cid,
      uid,
      f.token,
      persistent ? null : now + 86400,
      persistent ? null : 10,
      cursor,
      r.driver
    );
    policy(cid, uid, r.groupMode === "smart" ? "smart" : "local",
      r.twinName === undefined ? null : aliasFor());
    return { ok: true, persistent };
  }
  if (op === "im_disable") {
    policy(cid, uid, "manual");
    db.sql("DELETE FROM auto_grant WHERE uid=? AND cid=?", uid, cid);
    return { ok: true };
  }
  if (op === "im_send" || op === "im_answer") {
    const auto = op === "im_answer",
      agent = auto || r.agent === true;
    // A human can sign an individual delegated message without changing the
    // membership, auto-reply grants or audience of an existing conversation.
    check(
      auto || (agent ? room.bot : room.human || (unified && room.bot)),
      "actor"
    );
    const delegated = !agent && r.delegate === true;
    const named = r.twinName !== undefined;
    check(!delegated || named, "actor");
    check(!named || agent || delegated, "actor");
    const alias = named ? label(r.twinName, 20) : "";
    if (alias) check(!/[\p{C}\p{Zl}\p{Zp}]/u.test(alias), "name");
    const author =
      me.name +
      (agent || delegated ? " · AI" + (alias ? " · " + alias : "") : "");
    let offline;
    let target = null,
      reply = null;
    if (r.attachment !== undefined)
      check(!agent && valid(r.attachment), "chatFile");
    let nonce = r.nonce;
    if (auto) {
      check(valid(r.claim), "role");
      const grant = db.one(
        "SELECT cursor FROM auto_grant WHERE cid=? AND uid=? AND token=? AND claim=? AND (expires IS NULL OR expires>?)",
        cid,
        uid,
        f.token,
        r.claim,
        now
      );
      check(grant, "role");
      const question = db.one(
        "SELECT target,sender,agent FROM chat_message WHERE cid=? AND seq=? AND reply IS NULL",
        cid, grant.cursor
      );
      const policyName = db.one(
        "SELECT name,mode FROM reply_mode WHERE cid=? AND uid=?",
        cid,
        uid
      );
      const expected =
        policyName?.mode === "default"
          ? defaultFor(uid)?.name
          : policyName?.name;
      if (expected) check(alias === expected, "actor");
      if (question?.target === uid) reply = grant.cursor;
      else {
        check(!room.pair && policyName?.mode === "smart" && question &&
          question.target === null && question.sender !== uid && !question.agent, "role");
        // Multiple twins may answer the same group question. Keep the unique
        // reply column for directed messages and bind the source in the sealed nonce.
        nonce = `smart:${grant.cursor}:${r.nonce}`;
      }
      db.sql(
        "UPDATE auto_grant SET claim=NULL WHERE cid=? AND uid=?",
        cid,
        uid
      );
    } else if (r.attachment) {
      // Files are shared with participants, without triggering model calls.
    } else if (room.pair) {
      if (accountPair(room)) {
        const peer = db.one(
          "SELECT uid FROM chat_member WHERE cid=? AND uid!=?",
          cid,
          uid
        ).uid;
        const high = db.one(
          "SELECT coalesce(max(seq),0) n FROM chat_message WHERE cid=?",
          cid
        ).n;
        if (unified && r.offlineCapable === true)
          offline = offlineTwin(db,ctx,cid,peer);
        if (!offline) {
          // A message left while offline must not become a queued online
          // auto-reply when the device returns. Keep legacy clients unchanged.
          const away = unified && r.offlineCapable === true &&
            !online(db,now,peer) && db.one("SELECT 1 FROM offline_twin WHERE uid=?",peer);
          if (!away) inherit(cid, peer, high);
          if (db.one("SELECT 1 FROM hosted WHERE cid=? AND uid=?", cid, peer) ||
              (!away && db.one("SELECT 1 FROM auto_grant WHERE cid=? AND uid=?",cid,peer)))
            target = peer;
        }
      } else
        target =
          db.one(
            "SELECT uid FROM chat_member WHERE cid=? AND bot=1 AND uid!=?",
            cid,
            uid
          )?.uid || null;
    } else if (r.target) {
      // Only a directed group message can create a grant. Never replay
      // group history or grant a non-member permission to reply.
      if (valid(r.target) && r.target !== uid &&
          db.one("SELECT 1 FROM chat_member WHERE cid=? AND uid=? AND human=1", cid, r.target)) {
        const high = db.one("SELECT coalesce(max(seq),0) n FROM chat_message WHERE cid=?", cid).n;
        inherit(cid, r.target, high, true);
      }
      check(
        valid(r.target) &&
          r.target !== uid &&
          db.one(
            "SELECT 1 FROM chat_member p WHERE cid=? AND uid=? AND (bot=1 OR EXISTS(SELECT 1 FROM auto_grant g WHERE g.cid=p.cid AND g.uid=p.uid) OR EXISTS(SELECT 1 FROM hosted h WHERE h.cid=p.cid AND h.uid=p.uid))",
            cid,
            r.target
          ),
        "actor"
      );
      target = r.target;
    }
    check(
      typeof r.body === "string" &&
        r.body.trim() &&
        r.body.length <= 1000 &&
        valid(r.nonce),
      "chatText"
    );
    if (ctx.helpPeer) check(accountPair(room) && target === ctx.helpPeer && delegated, "actor");
    const old = db.one(
      "SELECT seq,body FROM chat_message WHERE cid=? AND sender=? AND nonce=?",
      cid,
      uid,
      nonce
    );
    if (old) {
      check(messageText(db,cid,{...old,sender:uid,nonce:nonce}) === r.body.trim());
      check(db.one("SELECT id FROM chat_file WHERE seq=?",old.seq)?.id === r.attachment, "chatFile");
      const waiting = r.offlineCapable === true && db.one(
        "SELECT 1 FROM offline_job WHERE seq=? AND token=? AND expires>?", old.seq, f.token, now
      );
      const receipt = waiting ? {seq:old.seq,offline:true} : {seq:old.seq};
      if (r.replyTwin) {
        const event = db.one("SELECT seq,twin,sent,cid,kind FROM twin_im_reply WHERE uid=? AND seq=?",uid,old.seq);
        if (event) receipt.replyEvent = event;
      }
      return receipt;
    }
    const actor = named && !r.attachment && r.replyTwin;
    if (actor) check(hasReplyQuota(db,ctx,uid,actor.id,actor), "replyLimit");
    const { seq } = db.one(
      "INSERT INTO chat_message(cid,sender,author,body,sent,nonce,agent,target,reply) VALUES(?,?,?,?,?,?,?,?,?) RETURNING seq",
      cid,
      uid,
      author,
      messageBox(db,cid,uid,nonce,r.body.trim()),
      stamp,
      nonce,
      Number(agent || delegated),
      target,
      reply
    );
    const receipt = {seq};
    if (actor) receipt.replyEvent = logReply(db,ctx,seq,uid,actor.id,cid,auto ? "auto" : "delegate");
    if (r.attachment) publishFile(db,ctx,seq);
    // A manual answer supersedes outstanding work, without changing the
    // user's explicit choice for the next incoming message.
    if (!auto && !ctx.helpPeer && accountPair(room))
      db.sql(
        "UPDATE auto_grant SET cursor=?,claim=NULL WHERE cid=? AND uid=?",
        seq,
        cid,
        uid
      );
    if (!auto && !ctx.helpPeer && accountPair(room)) {
      // Answer the displayed review, or the latest outstanding question for
      // an ordinary unthreaded reply. Do not discard unrelated earlier work.
      const answered = Number.isSafeInteger(r.followupSeq) ? r.followupSeq :
        db.one("SELECT max(seq) seq FROM offline_followup WHERE cid=? AND uid=?",cid,uid).seq;
      if (answered)
        db.sql("DELETE FROM offline_followup WHERE cid=? AND uid=? AND seq=?",cid,uid,answered);
    }
    if (offline) {
      enqueue(db,ctx,seq,offline);
      return {...receipt, offline:true};
    }
    if (!auto && target)
      answerHosted(db, cid, uid, target, seq, r.body.trim(), stamp);
    return receipt;
  }
  check(!room.pair, "role");
  if (op === "im_exit") {
    depart(db, cid, uid, "exit", uid);
    return { ok: true };
  }
  if (op === "im_disband") {
    check(room.creator === uid || db.one("SELECT 1 FROM chat_admin WHERE cid=? AND uid=?", cid, uid), "role");
    check(unified && r.confirmed === true && r.title === room.title, "stale");
    // Revoke everyone's access and dependent reply grants atomically. Keep
    // the parent conversation and its messages for server-side retention.
    for (const member of db.sql("SELECT uid FROM chat_member WHERE cid=?", cid))
      memberEvent(db, cid, member.uid, "disband", uid, stamp);
    db.sql("DELETE FROM chat_member WHERE cid=?", cid);
    return { ok: true };
  }
  check(room.creator === uid, "role");
  if (op === "im_group_admin") {
    check(unified && valid(r.peer) && r.peer !== uid && typeof r.enabled === "boolean", "role");
    check(db.one("SELECT 1 FROM chat_member WHERE cid=? AND uid=? AND human=1", cid, r.peer), "role");
    db.sql(r.enabled
      ? "INSERT OR IGNORE INTO chat_admin(cid,uid) VALUES(?,?)"
      : "DELETE FROM chat_admin WHERE cid=? AND uid=?", cid, r.peer);
    return { ok: true };
  }
  if (op === "im_title") {
    db.sql(
      "UPDATE conversation SET title=? WHERE id=?",
      label(r.title, 40),
      cid
    );
    return { ok: true };
  }
  if (op === "im_add") {
    if (unified) check(Array.isArray(r.ids) && r.ids.every(valid));
    requirePeople(r.ids);
    const high = db.one(
      "SELECT coalesce(max(seq),0) seq FROM chat_message WHERE cid=?",
      cid
    ).seq;
    addActors(cid, r.ids, high, true);
    return { ok: true };
  }
  if (op === "im_kick") {
    check(typeof r.peer === "string", "role");
    const id = r.peer.replace(/^ai:/, ""),
      bot = r.peer !== id;
    check(valid(id), "role");
    const member = db.one(
      "SELECT * FROM chat_member WHERE cid=? AND uid=?",
      cid,
      id
    );
    if (unified) {
      check(member && id !== uid && !bot, "role");
      depart(db, cid, id, "kick", uid);
      return { ok: true };
    }
    check(
      member &&
        (bot ? member.bot : member.human) &&
        (id !== uid || (bot && member.human)),
      "role"
    );
    if (member.bot && member.human) {
      db.sql(
        "UPDATE chat_member SET human=?,bot=? WHERE cid=? AND uid=?",
        Number(bot),
        Number(!bot),
        cid,
        id
      );
      db.sql("DELETE FROM auto_grant WHERE cid=?", cid);
      db.sql("DELETE FROM hosted WHERE cid=?", cid);
    } else depart(db, cid, id, "kick", uid);
    return { ok: true };
  }
  check(false);
}
