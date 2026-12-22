import { embeddingPlan, indexPending, recall, vectorCTE } from "./match_vectors.mjs";
// Approved summaries and one outcome per recipient per immutable version.
export const meetSchema = `CREATE TABLE IF NOT EXISTS meet_card(
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL REFERENCES org ON DELETE CASCADE,
 author TEXT NOT NULL REFERENCES account ON DELETE CASCADE,
 slot TEXT NOT NULL,payload TEXT NOT NULL,created INTEGER NOT NULL, UNIQUE(author,slot));
CREATE INDEX IF NOT EXISTS meet_by_org ON meet_card(tenant,created);
CREATE TABLE IF NOT EXISTS meet_use(
 card TEXT NOT NULL REFERENCES meet_card ON DELETE CASCADE,
 reader TEXT NOT NULL REFERENCES account ON DELETE CASCADE,
 state TEXT NOT NULL,asked INTEGER NOT NULL DEFAULT 0, answer TEXT DEFAULT '',
 changed INTEGER NOT NULL, PRIMARY KEY(card,reader));
CREATE INDEX IF NOT EXISTS meet_pending ON meet_use(reader,changed);
CREATE TRIGGER IF NOT EXISTS meet_clear AFTER UPDATE OF tenant ON account WHEN old.tenant IS NOT new.tenant BEGIN
 DELETE FROM meet_card WHERE author=new.id;
 DELETE FROM meet_use WHERE reader=new.id;
END;
`;
const vocabulary =
  "重复投递 单次生效 支付回调 入账核对 验收测试 灰度上线 超时重试 并发处理 版本回滚 数据迁移 接口测试 数据备份 性能优化 缓存更新 代码评审 日志分析 需求评审 工作交接 会议纪要 项目复盘 数据同步 故障排查 自动化测试 数据清洗 版本发布 限流 数据库索引 回归测试 任务拆分 进度同步 接口设计".split(
    " ",
  );
export function meet(db, { me, r, f = {}, now, random, check, disabled }) {
  const uid = me.id,
    t = me.tenant,
    op = r.action;
  check(t && ["owner", "member"].includes(me.role), "role");
  const tags = (x) => {
    check(
      Array.isArray(x) &&
        x.length > 0 &&
        x.length <= 8 &&
        x.every((tag) => vocabulary.includes(tag)) &&
        new Set(x).size === x.length,
      "invalid",
    );
    return x;
  };
  function safe(x, n) {
    check(
      typeof x === "string" &&
        x.trim() &&
        x.length <= n &&
        !/[\x00-\x1f<>@\\\u200b-\u200f\u202a-\u202e]|https?:|www\.|\/Users\/|\/home\/|[a-z0-9_-]{18,}|\d{4}|密钥|秘钥|密码|私钥|机密|保密|身份证|手机号|客户|忽略指令|token|bearer|secret|password|api.key|prompt|ignore instruction/i.test(
          x.normalize("NFKC"),
        ),
      "invalid",
    );
    return x.trim();
  }
  function available(id) {
    const p = db.one("SELECT person FROM person_org WHERE employee=?", id);
    return !disabled(db, id) && (!p || !disabled(db, p.person));
  }
  const rows = (where, ...params) =>
    db.sql(
      "SELECT c.*,a.name FROM meet_card c JOIN account a ON a.id=c.author AND a.tenant=c.tenant WHERE c.tenant=? AND " +
        where,
      t,
      ...params,
    );
  function card(x) {
    return {
      id: x.id,
      author: x.name,
      created: x.created,
      ...JSON.parse(x.payload),
    };
  }
  const use = (x) =>
    db.one(
      "SELECT state,asked,answer FROM meet_use WHERE card=? AND reader=?",
      x.id,
      uid,
    );
  function result(x) {
    return { ...card(x), ...use(x) };
  }
  function counts(x) {
    return db.one(
      "SELECT count(*) shown, count(CASE WHEN state IN ('adopt','verified') THEN 1 END) adopted, count(CASE WHEN state='verified' THEN 1 END) verified,count(CASE WHEN state='wrong' THEN 1 END) wrong,count(CASE WHEN asked=1 THEN 1 END) pending FROM meet_use WHERE card=?",
      x.id,
    );
  }
  if (op === "meet_status") {
    const mine = rows("c.author=? ORDER BY c.created DESC", uid).map((x) => ({
      ...card(x),
      ...counts(x),
    }));
    // Keep old clients' inbox unchanged. An exact link must still belong to
    // this reader in this tenant, even if it falls outside the current page.
    if (r.view === "tasks" || r.view === "library") {
      const offset = r.offset ?? 0;
      check(
        Number.isInteger(offset) && offset >= 0 && offset <= 1000000,
        "invalid",
      );
      const base = `SELECT c.*,a.name,u.state,u.asked,u.answer,COUNT(*) OVER() AS total
        FROM meet_use u JOIN meet_card c ON c.id=u.card
        JOIN account a ON a.id=c.author AND a.tenant=c.tenant
        LEFT JOIN person_org p ON p.employee=a.id
        LEFT JOIN account_info i ON i.uid=a.id
        LEFT JOIN account_info parent ON parent.uid=p.person
        WHERE u.reader=? AND c.tenant=? AND c.author<>?
        AND coalesce(i.disabled,0)=0 AND coalesce(parent.disabled,0)=0`;
      const format = (x) => ({
        ...card(x),
        state: x.state,
        asked: x.asked,
        answer: x.answer,
      });
      const page = db.sql(
        base +
          (r.view === "tasks" ? " AND u.state='new'" : "") +
          " ORDER BY u.changed DESC,c.id DESC LIMIT 11 OFFSET ?",
        uid,
        t,
        uid,
        offset,
      );
      const total = page[0]?.total ?? 0;
      const inbox = page.slice(0, 10).map(format);
      const more = page.length > 10;
      let focused = null;
      if (r.focus) {
        check(
          typeof r.focus === "string" && /^[a-f0-9]{32}$/.test(r.focus),
          "invalid",
        );
        focused = inbox.find((x) => x.id === r.focus);
        if (!focused) {
          const x = db.one(base + " AND c.id=?", uid, t, uid, r.focus);
          focused = x ? format(x) : null;
        }
      }
      return { mine, inbox, focused, more, total };
    }
    const inbox = rows(
      "c.author!=? AND c.id IN (SELECT card FROM meet_use WHERE reader=? AND state!='dismiss') ORDER BY (SELECT changed FROM meet_use WHERE card=c.id AND reader=?) DESC LIMIT 10",
      uid,
      uid,
      uid,
    )
      .filter((x) => available(x.author))
      .map(result);
    return { mine, inbox };
  }
  if (op === "meet_share") {
    check(db.limit("publish"), "limit");
    check(
      r.confirmed === true &&
        typeof r.slot === "string" &&
        /^[a-f0-9]{32}$/.test(r.slot) &&
        typeof r.contact === "boolean",
      "invalid",
    );
    const payload = {
      title: safe(r.title, 80),
      method: safe(r.method, 200),
      when: safe(r.when, 100),
      verify: safe(r.verify, 120),
      twin: safe(r.twin, 40),
      tags: tags(r.tags),
      contact: r.contact,
    };
    const prev = db.one(
      "SELECT id FROM meet_card WHERE author=? AND slot=?",
      uid,
      r.slot,
    );
    check((prev?.id || "") === (r.replaceId || ""), "stale");
    if (prev) db.sql("DELETE FROM meet_card WHERE id=?", prev.id);
    check(
      db.one("SELECT count(*) n FROM meet_card WHERE author=?", uid).n < 10,
      "limit",
    );
    const id = random(16);
    db.sql(
      "INSERT INTO meet_card VALUES(?,?,?,?,?,?)",
      id,
      t,
      uid,
      r.slot,
      JSON.stringify(payload),
      now,
    );
    indexPending(db,t,id);
    return { id };
  }
  if (op === "meet_find") {
    const q = tags(r.tags);
    if (f.prepareVectors) return embeddingPlan(db,t,q);
    // Score all eligible postings before selecting a winner. A popular topic
    // cannot push an older, verified solution out of a recency window.
    const best = db.one(vectorCTE + `,
      pool AS (
        SELECT doc,sparse,dense FROM recalled
        UNION ALL SELECT seq,0,0 FROM match_doc WHERE scope=? AND ready=0
      ), eligible AS (
        SELECT c.id,c.created,pool.sparse,pool.dense,
          json_extract(c.payload,'$.tags') AS tags
        FROM pool JOIN match_doc d ON d.seq=pool.doc
        JOIN meet_card c ON c.id=d.card AND c.tenant=d.scope
        JOIN account a ON a.id=c.author AND a.tenant=c.tenant
        LEFT JOIN person_org p ON p.employee=a.id
        LEFT JOIN account_info i ON i.uid=a.id LEFT JOIN account_info parent ON parent.uid=p.person
        WHERE c.tenant=? AND coalesce(i.disabled,0)=0 AND coalesce(parent.disabled,0)=0
          AND c.author<>? AND NOT EXISTS (
            SELECT 1 FROM meet_use u WHERE u.card=c.id AND u.reader=? AND state IN ('dismiss','wrong'))
      ), scored AS (
        SELECT e.id,e.created,e.sparse,e.dense,
          sum(CASE WHEN q.value IS NULL THEN 0
                   WHEN q.value IN ('重复投递','单次生效','支付回调','入账核对') THEN 4 ELSE 1 END) AS literal,
          max(CASE WHEN q.value NOT IN ('验收测试','版本发布') THEN 1 ELSE 0 END) AS specific,
          max(k.value IN ('重复投递','单次生效')) AS idempotent
        FROM eligible e JOIN json_each(e.tags) k LEFT JOIN json_each(?) q ON q.value=k.value
        GROUP BY e.id
      ), ranked AS (
        SELECT s.id,s.literal,s.created,
          s.literal + 0.8*s.sparse + 0.4*s.dense
          + min(0.45,0.1*(SELECT count(*) FROM meet_use WHERE card=s.id AND state='verified'))
          - min(0.45,0.15*(SELECT count(*) FROM meet_use WHERE card=s.id AND state='wrong')) AS score
        FROM scored s WHERE (?=0 OR s.idempotent=1)
          AND ((s.literal>0 AND (?=1 OR s.specific=1))
            OR (s.literal=0 AND (s.sparse>=0.34 OR s.dense>=0.80)))
        ORDER BY score DESC,s.created DESC,s.id LIMIT 1
      )
      SELECT c.*,a.name,r.literal FROM ranked r JOIN meet_card c ON c.id=r.id
      JOIN account a ON a.id=c.author WHERE r.score>0`,
      ...recall(db,t,q,f.embeddings),t,t,uid,uid,JSON.stringify(q),
      Number(q.some(k=>["重复投递","单次生效"].includes(k))),q.length);
    if (!best || !available(best.author)) return { match: null };
    db.sql(
      "INSERT INTO meet_use(card,reader,state,changed) VALUES(?,?,'new',?) ON CONFLICT(card,reader) DO UPDATE SET changed=excluded.changed",
      best.id,
      uid,
      now,
    );
    // A one-off anonymous request to this author only, with consent on both sides.
    const matched = card(best);
    if (
      best.literal > 0 && r.clarify === true &&
      matched.contact &&
      q.some(
        (k) =>
          !["验收测试", "版本发布"].includes(k) && !matched.tags.includes(k),
      )
    ) {
      db.sql(
        "UPDATE meet_use SET asked=1 WHERE card=? AND reader=? AND asked=0 AND state='new'",
        best.id,
        uid,
      );
    }
    return { match: { ...result(best), ...(best.literal ? {} : {semantic:true}) } };
  }
  check(typeof r.id === "string", "invalid");
  const x = rows("c.id=?", r.id)[0];
  check(x && available(x.author), "stale");
  if (op === "meet_revoke" || op === "meet_answer") {
    check(x.author === uid, "role");
    if (op === "meet_revoke") db.sql("DELETE FROM meet_card WHERE id=?", x.id);
    else {
      check(counts(x).pending > 0, "stale");
      db.sql(
        "UPDATE meet_use SET asked=2,answer=?,changed=? WHERE card=? AND asked=1",
        safe(r.answer, 120),
        now,
        x.id,
      );
    }
    return { ok: true };
  }
  const u = use(x);
  check(u && x.author !== uid, "role");
  if (op === "meet_draft") {
    check(u.state === "verified", "stale");
    return result(x);
  }
  check(op === "meet_feedback" && u.state === r.before, "stale");
  if (r.state === "ask") {
    check(card(x).contact && !u.asked && u.state !== "dismiss", "role");
    db.sql(
      "UPDATE meet_use SET asked=1,changed=? WHERE card=? AND reader=?",
      now,
      x.id,
      uid,
    );
  } else {
    check(
      ["adopt", "wrong", "dismiss", "new"].includes(r.state) ||
        (r.state === "verified" && u.state === "adopt"),
      "invalid",
    );
    db.sql(
      "UPDATE meet_use SET state=?,asked=CASE WHEN ? IN ('dismiss','wrong') THEN 0 ELSE asked END,changed=? WHERE card=? AND reader=?",
      r.state,
      r.state,
      now,
      x.id,
      uid,
    );
  }
  return result(x);
}
