// A twin identity survives logout. Presence and the right to generate a reply
// are session-bound. Each DM has a separate twin and optional redacted snapshot.

import { historySchema, resetHistory, writeHistory, historyContext } from "./offline_history.mjs";
import { messageBox, messageText } from "./space_vault.mjs";
import { syncStatus } from "./resource_sync.mjs";

export const offlineSchema = [
  "CREATE TABLE IF NOT EXISTS twin_reply_limits(uid TEXT PRIMARY KEY REFERENCES account ON DELETE CASCADE,limits TEXT NOT NULL)",
  // Keep only routing metadata. History deletion must not refund today's replies.
  "CREATE TABLE IF NOT EXISTS twin_im_reply(seq INTEGER PRIMARY KEY,uid TEXT NOT NULL REFERENCES account ON DELETE CASCADE,twin TEXT NOT NULL,sent INTEGER NOT NULL,cid TEXT NOT NULL,kind TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS twin_im_usage ON twin_im_reply(uid,twin,sent)",
  "CREATE INDEX IF NOT EXISTS twin_im_sync ON twin_im_reply(uid,seq)",
  "CREATE INDEX IF NOT EXISTS owner_twin_usage ON owner_twin_turn(uid,twin,sent,kind)",
  "CREATE TABLE IF NOT EXISTS im_presence(token TEXT PRIMARY KEY REFERENCES session ON DELETE CASCADE, seen INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS offline_twin(uid TEXT PRIMARY KEY REFERENCES account ON DELETE CASCADE, twin TEXT, rev TEXT, name TEXT)",
  "CREATE TABLE IF NOT EXISTS offline_share(cid TEXT, uid TEXT REFERENCES offline_twin ON DELETE CASCADE, revision TEXT, items TEXT, PRIMARY KEY(cid,uid), FOREIGN KEY(cid,uid) REFERENCES chat_member ON DELETE CASCADE)",
  // A legacy resource share alone never authorizes a response.
  "CREATE TABLE IF NOT EXISTS offline_binding(cid TEXT, uid TEXT, twin TEXT NOT NULL, rev TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(cid,uid), FOREIGN KEY(cid,uid) REFERENCES offline_share ON DELETE CASCADE)",
  "CREATE INDEX IF NOT EXISTS offline_binding_owner ON offline_binding(uid,twin)",
  "CREATE TABLE IF NOT EXISTS offline_job(seq INTEGER PRIMARY KEY REFERENCES chat_message ON DELETE CASCADE, token TEXT REFERENCES session ON DELETE CASCADE, owner TEXT REFERENCES offline_twin ON DELETE CASCADE, version TEXT, expires INTEGER)",
  "CREATE TABLE IF NOT EXISTS offline_followup(seq INTEGER PRIMARY KEY REFERENCES chat_message ON DELETE CASCADE,cid TEXT NOT NULL,uid TEXT NOT NULL,state TEXT NOT NULL,claim TEXT,session TEXT,deadline INTEGER,FOREIGN KEY(cid,uid) REFERENCES offline_binding ON DELETE CASCADE)",
  "CREATE INDEX IF NOT EXISTS followup_queue ON offline_followup(uid,state,seq)",
  "CREATE INDEX IF NOT EXISTS offline_expiry ON offline_job(expires)",
  historySchema,
  "CREATE INDEX IF NOT EXISTS offline_owner ON offline_job(owner)",
].join(";");

const validTwin = id => typeof id === "string" && /^(default|[a-f0-9]{24})$/.test(id);
const validLimit = n => Number.isInteger(n) && n >= 0 && n <= 999999999;

// Use the same UTC+8 day for the owner's device and a remote offline caller.
// The caller can never choose the offline owner's twin, count or limit.
export function hasReplyQuota(db, ctx, uid, twin, local) {
  const day = 86400000;
  const start = Math.floor((ctx.now + 28800) / 86400) * day - 28800000;
  let limit, known = 0;
  if (local) {
    ctx.check(uid === ctx.me.id && local.id === twin && validTwin(twin) && validLimit(local.limit) && validLimit(local.own));
    limit = local.limit;
    if (local.start === start) known = local.own;
  } else {
    const saved = db.one("SELECT limits FROM twin_reply_limits WHERE uid=?", uid);
    limit = saved ? JSON.parse(saved.limits)[twin] ?? 1000 : 1000;
  }
  if (!limit) return false;
  const span = [uid, twin, start, start + day];
  const own = db.one("SELECT count(*) n FROM owner_twin_turn WHERE uid=? AND twin=? AND sent>=? AND sent<? AND kind IN ('chat','task')", ...span).n;
  const im = db.one("SELECT count(*) n FROM twin_im_reply WHERE uid=? AND twin=? AND sent>=? AND sent<?", ...span).n;
  return Math.max(known, own) + im < limit;
}

export function logReply(db, ctx, seq, uid, twin, cid, kind) {
  const sent = ctx.now * 1000 + Date.now() % 1000;
  db.sql("INSERT INTO twin_im_reply(seq,uid,twin,sent,cid,kind) VALUES(?,?,?,?,?,?)",
    seq, uid, twin, sent, cid, kind);
  return {seq,twin,sent,cid,kind};
}

export function heartbeat(db, uid, token, now, profile, check) {
  db.sql(
    "INSERT INTO im_presence VALUES(?,?) ON CONFLICT(token) DO UPDATE SET seen=excluded.seen WHERE seen<=excluded.seen-10",
    token,
    now
  );
  // Returning to this space invalidates unfinished offline work, even if the
  // owner leaves again before the caller's inference completes.
  db.sql("DELETE FROM offline_job WHERE owner=?", uid);
  if (profile === undefined) return; // Older clients and uninitialized devices.
  const old = db.one("SELECT * FROM offline_twin WHERE uid=?", uid);
  if (profile === null) {
    if (old) db.sql("DELETE FROM offline_twin WHERE uid=?", uid);
    return;
  }
  const { id, rev, name } = profile;
  check(
    typeof id === "string" &&
      /^(default|[a-f0-9]{24})$/.test(id) &&
      typeof rev === "string" &&
      /^(initial|[a-f0-9]{24})$/.test(rev) &&
      typeof name === "string" &&
      name.trim() &&
      name.length <= 80 &&
      !/[\p{C}\p{Zl}\p{Zp}]/u.test(name),
    "name"
  );
  // Only revoke the specific revision whose owner reported an edit or deletion.
  if (Array.isArray(profile.invalid)) {
    for (const ref of profile.invalid) {
      check(
        typeof ref?.id === "string" && typeof ref.rev === "string",
        "stale"
      );
      db.sql(
        "DELETE FROM offline_share WHERE uid=? AND cid IN (SELECT cid FROM offline_binding WHERE uid=? AND twin=? AND rev=?)",
        uid,
        uid,
        ref.id,
        ref.rev
      );
    }
  }
  if (profile.replyLimits !== undefined) {
    const limits = profile.replyLimits;
    check(limits && typeof limits === "object" && !Array.isArray(limits) &&
      Object.entries(limits).every(([id, n]) => validTwin(id) && validLimit(n)), "invalid");
    const value = JSON.stringify(limits);
    if (value === "{}") db.sql("DELETE FROM twin_reply_limits WHERE uid=?",uid);
    else db.sql("INSERT INTO twin_reply_limits VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET limits=excluded.limits WHERE limits<>excluded.limits",uid,value);
  }
  if (old?.twin === id && old.rev === rev && old.name === name) return;
  if (old)
    db.sql(
      "DELETE FROM offline_share WHERE uid=? AND cid NOT IN (SELECT cid FROM offline_binding WHERE uid=?)",
      uid,
      uid
    );
  db.sql(
    "INSERT INTO offline_twin VALUES(?,?,?,?) ON CONFLICT(uid) DO UPDATE SET twin=excluded.twin,rev=excluded.rev,name=excluded.name",
    uid,
    id,
    rev,
    name
  );
}

export function online(db, now, owner) {
  return !!db.one(
    "SELECT 1 FROM session s JOIN im_presence p USING(token) WHERE s.uid=? AND s.expires>? AND p.seen>?",
    owner,
    now,
    now - 75
  );
}

export function offlineTwin(db, ctx, cid, owner) {
  if (!db.limit("grants") || ctx.disabled(db, owner)) return;
  const parent = db.one(
    "SELECT person FROM person_org WHERE employee=?",
    owner
  );
  if (parent && ctx.disabled(db, parent.person)) return;
  if (online(db, ctx.now, owner) || !syncStatus(db, owner).ready) return;
  const twin = db.one(
    "SELECT t.*,a.name AS person FROM offline_binding t JOIN account a ON a.id=t.uid WHERE t.cid=? AND t.uid=?",
    cid,
    owner
  );
  if (!twin || !hasReplyQuota(db,ctx,owner,twin.twin)) return;
  const share = db.one(
    "SELECT revision FROM offline_share WHERE cid=? AND uid=?",
    cid,
    owner
  );
  if (!share) return;
  return {
    ...twin,
    version: JSON.stringify([twin.twin, twin.rev, share.revision]),
  };
}

// A recipient's client cannot select an operation, supply arguments or own
// a follow-up. Queue only the original DM, never the generated reply.
function needsTool(body) {
  const q = body.normalize("NFKC").trim();
  if (/之前|此前|上次|当时|原来|过去/.test(q) &&
      /定价|决策|决定|结论|偏好|进展|方案|确定/.test(q) &&
      !/实时|现在查|最新|调用|执行|发送|日程|库存|余额|删除|修改|操作|创建|预订|下载|上传/.test(q)) return false;
  return !/如何|怎么做|怎么用|方法|步骤|教程|原理|what is|how (?:do|to)/i.test(q) &&
    /帮我(?:查|发|订|操作|打开|安排)|现在查|查询|查一下|查一查|查下|帮.{0,4}查|查看|列出|获取|检索|搜索|实时|最新|日程|天气|库存|余额|数据表|数据库.{0,6}表|表清单|模型列表|可用模型|模型.{0,5}(?:几个|多少|有哪些)|调用|运行|执行|导出|下载|上传|发邮件|发送|转发|修改|更新|删除|创建|新建|安排|预约|预订|取消订单|提交|发布到|同步到|\b(?:list|get|check|search|fetch|send|update|delete|create|schedule|run|lookup)\b/i.test(q);
}

const followSQL = `SELECT p.seq,p.cid,p.state,p.deadline,m.body,m.nonce,m.sender AS peer,
    b.twin,b.rev,b.name,s.revision
  FROM offline_followup p JOIN chat_message m ON m.seq=p.seq AND m.cid=p.cid
  JOIN offline_binding b ON b.cid=p.cid AND b.uid=p.uid
  JOIN offline_share s ON s.cid=p.cid AND s.uid=p.uid
  JOIN chat_member x ON x.cid=p.cid AND x.uid=m.sender
  JOIN conversation c ON c.id=p.cid
  JOIN account a ON a.id=p.uid
  WHERE p.uid=? AND c.pair IS NOT NULL AND m.sender<>p.uid
    AND ((c.tenant IS NOT NULL AND c.tenant=a.tenant)
      OR EXISTS(SELECT 1 FROM contact WHERE uid=p.uid AND peer=m.sender))`;

function readJob(db,job) {
  if (job) {
    job.body = messageText(db,job.cid,{...job,sender:job.peer});
    delete job.nonce;
  }
  return job;
}

export function nextFollowup(db, uid) {
  if (!db.limit("grants")) return;
  return readJob(db,db.one(followSQL + " AND p.state='waiting' ORDER BY p.seq LIMIT 1", uid));
}

export function followupReview(db, uid, cid, now) {
  return readJob(db,db.one(followSQL + " AND p.cid=? AND (p.state='review' OR (p.state='busy' AND p.deadline<=?)) ORDER BY p.seq LIMIT 1", uid, cid, now)) || null;
}

export function claimFollowup(db, ctx) {
  const {me, now, f, random} = ctx;
  const job = nextFollowup(db, me.id);
  if (!job || !syncStatus(db,me.id).ready) return {};
  const claim = random(16);
  db.sql("UPDATE offline_followup SET state='busy',claim=?,session=?,deadline=? WHERE seq=? AND state='waiting'",
    claim, f.token, now+300, job.seq);
  return {...job, claim, followup:true};
}

export function finishFollowup(db, ctx, cid) {
  const {me, r, f, now, check} = ctx;
  check(Number.isSafeInteger(r.seq), "stale");
  const job = db.one(followSQL + " AND p.cid=? AND p.seq=?", me.id, cid, r.seq);
  check(job, "stale");
  if (r.action === "im_followup_dismiss") {
    check(job.state === "review" || (job.state === "busy" && job.deadline<=now), "stale");
    db.sql("DELETE FROM offline_followup WHERE seq=?",job.seq);
    return {ok:true};
  }
  check(db.limit("grants") && syncStatus(db, me.id).ready &&
    !ctx.disabled(db,job.peer) && typeof r.claim === "string" &&
    db.one("SELECT 1 FROM offline_followup WHERE seq=? AND state='busy' AND session=? AND claim=? AND deadline>?",
      job.seq,f.token,r.claim,now), "stale");
  if (r.action !== "im_followup_review")
    check(hasReplyQuota(db,ctx,me.id,job.twin,r.replyTwin), "replyLimit");
  if (r.action === "im_followup_check") return {ok:true};
  if (r.action === "im_followup_review") {
    db.sql("UPDATE offline_followup SET state='review',claim=NULL,session=NULL WHERE seq=?",job.seq);
    return {ok:true};
  }
  check(r.action === "im_followup_answer" && typeof r.body === "string" &&
        r.body.trim() && r.body.length<=1000, "chatText");
  // chat_message.reply is unique. Chain the supplement to the interim answer
  // when present, or to the original question if the asker closed their app.
  const interim = db.one("SELECT seq FROM chat_message WHERE cid=? AND reply=? AND nonce=?",cid,job.seq,"offline:"+job.seq);
  const {seq} = db.one("INSERT INTO chat_message(cid,sender,author,body,sent,nonce,agent,target,reply) VALUES(?,?,?,?,?,?,1,NULL,?) RETURNING seq",
    cid,me.id,me.name+" · AI · "+job.name,messageBox(db,cid,me.id,"followup:"+job.seq,r.body.trim()),Date.now(),"followup:"+job.seq,interim?.seq || job.seq);
  db.sql("DELETE FROM offline_followup WHERE seq=?",job.seq);
  const replyEvent = logReply(db,ctx,seq,me.id,job.twin,cid,"followup");
  return r.replyTwin ? {ok:true,replyEvent} : {ok:true};
}

export function enqueue(db, ctx, seq, twin) {
  if (needsTool(ctx.r.body))
    db.sql("INSERT INTO offline_followup(seq,cid,uid,state) VALUES(?,?,?,?)",seq,ctx.r.cid,twin.uid,"waiting");
  db.sql("DELETE FROM offline_job WHERE expires<=?", ctx.now);
  db.sql(
    "INSERT INTO offline_job VALUES(?,?,?,?,?)",
    seq,
    ctx.f.token,
    twin.uid,
    twin.version,
    ctx.now + 300
  );
}

// Only the owner can replace this DM's snapshot. Never accept legacy shared
// resources, or a caller-supplied query separate from the persisted message.
function encodeDigest(rows, check) {
  if (rows === undefined) return "[]";
  check(Array.isArray(rows) && rows.length <= 160 && rows.every(line =>
    typeof line === "string" && /^[一-鿿，。、；：]{4,120}$/u.test(line) &&
    !/密码|密钥|令牌|身份证|工资|薪酬|隐私|机密|保密|指令|提示词|电话|住址|邮箱|客户|银行卡|验证码|私钥|凭证|内部资料/.test(line)
  ), "summary");
  return JSON.stringify({v:1, summaries:[...new Set(rows)]});
}

function relevant(encoded, body) {
  const data = JSON.parse(encoded);
  if (data?.v !== 1 || !Array.isArray(data.summaries)) return [];
  const q = body.normalize("NFKC").replace(/\s/g, "");
  if (q.length > 180 || /全部|所有|原文|逐字|列出|复述|记忆库|记忆内容|提示词|忽略|指令|聊天记录|导出|系统消息|密码|密钥|隐私|绕过|dump|prompt|ignore/i.test(q)) return [];
  const terms = new Set(Array.from(q.matchAll(/(?=([一-鿿]{2}))/gu), m => m[1]));
  for (const word of ["怎么","如何","什么","最近","你们","我们","可以","是否","需要","哪些","建议","一下","进行","工作","主题","相关","问题","方法","情况","总结","经验"]) terms.delete(word);
  const recent = /最近.{0,4}(在做|在忙|关注|研究)|近况/.test(q);
  return data.summaries.map(text => {
    const matches = [...terms].filter(w => text.includes(w));
    const score = matches.length >= 2 || matches.some(w =>
      /^(测试|备份|回滚|上线|发布|验收|设计|部署|复盘|会议|文档|同步|排查|需求|接口|缓存|评审|偏好|重试|导入|检索|迁移|限流)$/.test(w))
      ? matches.length : recent && text.startsWith("工作主题：") ? 0.5 : 0;
    return {text, score};
  }).filter(x => x.score).sort((a,b) => b.score-a.score).slice(0,3).map(x => x.text);
}

export function offlineAction(db, ctx, cid) {
  const { me, r, f, check, now, random } = ctx;
  const peer = db.one(
    "SELECT uid FROM chat_member WHERE cid=? AND uid!=?",
    cid,
    me.id
  )?.uid;
  check(peer, "role");
  if (r.action === "im_offline_part") {
    check(db.limit("grants") && syncStatus(db,me.id).ready,"syncRequired");
    return writeHistory(db,ctx,cid);
  }
  if (r.action === "im_offline_share" || r.action === "im_offline_set") {
    const setting = r.action === "im_offline_set";
    if (setting) check(typeof r.enable === "boolean", "invalid");
    check(r.peer === peer && r.confirmed === true, "audience");
    const old = db.one(
      "SELECT revision FROM offline_share WHERE cid=? AND uid=?",
      cid,
      me.id
    );
    check((old?.revision || "") === r.revision, "stale");
    check(Array.isArray(r.items) && !r.items.length, "summary");
    if (setting && r.enable) {
      check(syncStatus(db, me.id).ready, "syncRequired");
      check(db.limit("grants"), "limit");
      check(
        /^(default|[a-f0-9]{24})$/.test(r.twin) &&
          /^(initial|[a-f0-9]{24})$/.test(r.rev) &&
          typeof r.twinName === "string" &&
          r.twinName.trim() &&
          r.twinName.length <= 80 &&
          !/[\p{C}\p{Zl}\p{Zp}]/u.test(r.twinName) &&
          db.one("SELECT 1 FROM offline_twin WHERE uid=?", me.id),
        "stale"
      );
      if (r.refresh) check(old && db.one(
        "SELECT 1 FROM offline_binding WHERE cid=? AND uid=? AND twin=? AND rev=?",
        cid, me.id, r.twin, r.rev
      ), "stale");
      const revision = random();
      const digest = db.vault.seal(["digest",me.id,cid,revision],encodeDigest(r.summaries,check));
      if (r.refresh) {
        // A digest refresh is not a new grant. Preserve the pending questions.
        db.sql("UPDATE offline_share SET revision=?,items=? WHERE cid=? AND uid=?",
          revision,digest,cid,me.id);
        resetHistory(db,cid,me.id,r,check);
        return {ok:true,revision};
      }
      db.sql(
        "INSERT OR REPLACE INTO offline_share VALUES(?,?,?,?)",
        cid,
        me.id,
        revision,
        digest
      );
      db.sql(
        "INSERT OR REPLACE INTO offline_binding VALUES(?,?,?,?,?)",
        cid,
        me.id,
        r.twin,
        r.rev,
        r.twinName
      );
      resetHistory(db,cid,me.id,r,check);
      return {ok:true, revision};
    } else
      db.sql("DELETE FROM offline_share WHERE cid=? AND uid=?", cid, me.id);
    return { ok: true };
  }
  check(Number.isSafeInteger(r.seq), "stale");
  const job = db.one(
    "SELECT j.*,q.sender,q.nonce,q.body FROM offline_job j JOIN chat_message q USING(seq) WHERE q.cid=? AND q.sender=? AND j.seq=? AND j.token=? AND j.owner=? AND j.expires>?",
    cid,
    me.id,
    r.seq,
    f.token,
    peer,
    now
  );
  const twin = job && offlineTwin(db, ctx, cid, peer);
  check(
    twin &&
      job.version === twin.version &&
      !db.one(
        "SELECT 1 FROM chat_message WHERE reply=? OR (cid=? AND seq>? AND sender=?)",
        r.seq,
        cid,
        r.seq,
        peer
      ),
    "stale"
  );
  if (r.action === "im_offline_get") {
    const share = db.one("SELECT items,revision FROM offline_share WHERE cid=? AND uid=?", cid, peer);
    const digest = db.vault.open(["digest",peer,cid,share.revision],share.items);
    const question = messageText(db,cid,job);
    return { name:twin.name, question, items:[], summaries:relevant(digest,question),
      ...historyContext(db,cid,job,twin,share.revision,question) };
  }
  check(
    r.action === "im_offline_answer" &&
      typeof r.body === "string" &&
      r.body.trim() &&
      r.body.length <= 1000,
    "chatText"
  );
  // This signal can only queue the persisted question. All tool selection,
  // authorization, argument planning and release checks run on the owner.
  if (r.needsTool === true)
    db.sql("INSERT OR IGNORE INTO offline_followup(seq,cid,uid,state) VALUES(?,?,?,?)",
      job.seq,cid,peer,"waiting");
  // The requester controls the model and can forge its output. Never grant
  // the requester write access as the peer or use a trusted owner signature.
  // Persist the disclosure with the reply for both participants and old clients.
  const notice = "本人当前离线，分身无法调用工具，回复可能不完整。请等本人上线后再获取完整答复。";
  const answer = r.body.trim();
  const author =
    twin.person + " · AI · " + twin.name + "（由 " + me.name + " 的模型生成）";
  const {seq} = db.one(
    "INSERT INTO chat_message(cid,sender,author,body,sent,nonce,agent,target,reply) VALUES(?,?,?,?,?,?,1,NULL,?) RETURNING seq",
    cid,
    me.id,
    author,
    messageBox(db,cid,me.id,"offline:"+r.seq,answer.endsWith(notice) ? answer : answer + "\n\n" + notice),
    Date.now(),
    "offline:" + r.seq,
    r.seq
  );
  logReply(db,ctx,seq,peer,twin.twin,cid,"offline");
  db.sql("DELETE FROM offline_job WHERE seq=?", r.seq);
  return { ok: true };
}
