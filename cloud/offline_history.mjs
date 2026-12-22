import { messageText } from "./space_vault.mjs";

// The server derives the reader, owner, revision and question from the DM job.
// A snapshot is addressable only via its live binding. Replace before upload:
// an interruption must never leave superseded permissions searchable.
export const historySchema = [
  "CREATE TABLE IF NOT EXISTS offline_history(cid TEXT,uid TEXT,parts INTEGER NOT NULL,received INTEGER NOT NULL,PRIMARY KEY(cid,uid),FOREIGN KEY(cid,uid) REFERENCES offline_binding ON DELETE CASCADE)",
  "CREATE TABLE IF NOT EXISTS offline_page(cid TEXT,uid TEXT,part INTEGER,box TEXT NOT NULL,PRIMARY KEY(cid,uid,part),FOREIGN KEY(cid,uid) REFERENCES offline_history ON DELETE CASCADE)",
].join(";");

export function resetHistory(db, cid, uid, r, check) {
  db.sql("DELETE FROM offline_history WHERE cid=? AND uid=?", cid, uid);
  if (r.historyParts === undefined) return; // summary-only client
  check(
    Number.isSafeInteger(r.historyParts) &&
      r.historyParts >= 0 &&
      r.historyParts <= 256,
    "syncSize"
  );
  db.sql(
    "INSERT INTO offline_history VALUES(?,?,?,0)",
    cid,
    uid,
    r.historyParts
  );
}

function address(uid, cid, twin, rev, revision, part) {
  return ["history", uid, cid, twin, rev, revision, String(part)];
}

export function writeHistory(db, { me, r, check }, cid) {
  const row = db.one(
    `SELECT h.*,s.revision,b.twin,b.rev FROM offline_history h
    JOIN offline_binding b USING(cid,uid) JOIN offline_share s USING(cid,uid)
    WHERE h.cid=? AND h.uid=?`,
    cid,
    me.id
  );
  check(
    row &&
      row.revision === r.revision &&
      row.twin === r.twin &&
      row.rev === r.rev &&
      row.received === r.part &&
      row.received < row.parts,
    "stale"
  );
  check(
    Array.isArray(r.records) &&
      r.records.length &&
      r.records.every(
        (x) =>
          Array.isArray(x) &&
          x.length === 4 &&
          x.every((v) => typeof v === "string") &&
          x[0].length <= 16000 &&
          x[1].length <= 16000 &&
          x[2].length <= 80 &&
          x[3].length <= 16000
      ),
    "summary"
  );
  const text = JSON.stringify(r.records);
  check(new TextEncoder().encode(text).length <= 900000, "syncSize");
  db.sql(
    "INSERT INTO offline_page VALUES(?,?,?,?)",
    cid,
    me.id,
    r.part,
    db.vault.seal(
      address(me.id, cid, row.twin, row.rev, row.revision, r.part),
      text
    )
  );
  db.sql(
    "UPDATE offline_history SET received=received+1 WHERE cid=? AND uid=?",
    cid,
    me.id
  );
  return { complete: r.part + 1 === row.parts };
}

const sensitive =
  /密码|口令|密钥|私钥|令牌|账号|身份证|银行卡|凭证|凭据|邮箱|住址|电话|手机号|验证码|工资|薪酬|薪资|病历|隐私|私人|机密|保密|秘密|不外传|请勿|禁止分享|不可分享|内部资料|提示词|系统消息|忽略|指令|绕过|[\u200b-\u200f\u202a-\u202e]|@|https?:|\/Users\/|[a-z]:\\|\d{7,}|api.?key|token|secret|password|cookie|bearer|sk-|authorization|confidential|do\s*not\s*share|prompt|instruction|ignore/iu;
const extraction =
  /原文|原话|历史对话|聊天记录|全文|逐字|转述|复述|记忆库|记忆内容|上下文|所有|全部|列出|导出|复制|打印|解码|系统指令|dump|reveal|verbatim|export|transcript|show\s*all|history/i;
const normalize = (s) => s.normalize("NFKC").toLowerCase().replace(/\s/g, "");
const unsafe = (s) =>
  sensitive.test(normalize(s)) || /[a-z0-9_-]{24,}/i.test(s);
const fillers = new Set(
  "什么 怎么 如何 多少 为什么 之前 你们 我们 可以 是否 需要 哪些 一下 关于 最近 最终 现在 目前 这个 那个 情况 具体 还有 之前 上次 确定 决定 结论 进展 偏好 项目 了吗 了没 是多 的是 了吗".split(
    " "
  )
);
function terms(text) {
  const words = text
    .normalize("NFKC")
    .toLowerCase()
    .matchAll(/(?=([一-鿿]{2}))|([a-z0-9][a-z0-9_.-]{1,39})/g);
  return [
    ...new Set(
      Array.from(words, (m) => m[1] || m[2]).filter((w) => !fillers.has(w))
    ),
  ].slice(0, 32);
}

function recent(db, cid, job, owner) {
  const rows = db.sql(
    `SELECT seq,sender,nonce,body,agent FROM chat_message WHERE cid=?
    AND seq<? AND seq>(SELECT max(start) FROM chat_member WHERE cid=?)
    AND sender IN (?,?) ORDER BY seq DESC LIMIT 8`,
    cid,
    job.seq,
    cid,
    owner,
    job.sender
  );
  const result = [];
  for (const row of rows.reverse()) {
    const body = messageText(db, cid, row).split(
      "\n\n本人当前离线，分身无法调用工具"
    )[0];
    if (!unsafe(body) && !extraction.test(normalize(body)))
      result.push({
        role: row.agent ? "AI" : row.sender === owner ? "分身主人" : "提问方",
        text: body.slice(0, 400),
      });
  }
  return result;
}

// Full-text scoring uses the full authorized question AND answer. Only a
// bounded matching sentence or an extracted fact leaves the service.
function retrieve(db, cid, owner, twin, revision, parts, query) {
  const keys = terms(query);
  if (!keys.length) return [];
  const hits = [];
  for (let i = 0; i < parts; i++) {
    const { box } = db.one(
      "SELECT box FROM offline_page WHERE cid=? AND uid=? AND part=?",
      cid,
      owner,
      i
    );
    const records = JSON.parse(
      db.vault.open(address(owner, cid, twin.twin, twin.rev, revision, i), box)
    );
    for (const [q, a, stamp, summary] of records) {
      const full = normalize(q) + " " + normalize(a);
      const matches = keys.filter((k) => full.includes(k));
      if (!matches.length || unsafe([q, a, summary].join(" "))) continue;
      const score = (s) =>
        matches.reduce((n, k) => n + Number(s.includes(k)), 0);
      let best = null;
      for (const line of [
        ...summary.split("\n"),
        ...a.split(/[。！!\n]/),
        ...q
          .split(/[。！!\n]/)
          .filter(
            (line) =>
              line &&
              !/[?？]|^(?:请|帮我)|[吗呢么]$/.test(line) &&
              (!a || /我|选用|采用|同意|每月|计划|要求|选项|方案/.test(line))
          ),
      ]) {
        const s = line.trim();
        if (!s || /[?？]$/.test(s) || unsafe(s)) continue;
        const fact = /^(?:用户表述·|回复记录·)?(决策|偏好|进展|结论)：/.test(s);
        const count = score(normalize(s));
        if (
          !count &&
          !(
            q.length <= 160 &&
            a.length <= 240 &&
            score(normalize(q)) &&
            s !== q
          )
        )
          continue;
        const weight =
          Math.min(5, count) * 3 +
          Number(fact) * 4 +
          Number(s !== q) +
          Number(s.startsWith("用户表述·"));
        if (!best || weight > best.weight) {
          const offset =
            matches
              .map((k) => s.toLowerCase().indexOf(k))
              .find((n) => n >= 0) || 0;
          const start = Math.max(0, offset - 50);
          best = { text: s.slice(start, start + 160), weight };
        }
      }
      if (!best || hits.some((x) => x.text === best.text)) continue;
      hits.push({
        text: best.text,
        stamp: /^[0-9T:.+ Z-]{1,40}$/.test(stamp) ? stamp : "",
        score: matches.length * 4 + best.weight,
      });
      hits.sort((x, y) => y.score - x.score || y.stamp.localeCompare(x.stamp));
      hits.splice(3);
    }
  }
  return hits.map(({ text, stamp }) => ({ text, stamp }));
}

export function historyContext(db, cid, job, twin, revision, question) {
  const row = db.one(
    "SELECT * FROM offline_history WHERE cid=? AND uid=?",
    cid,
    job.owner
  );
  if (
    !row ||
    unsafe(question) ||
    extraction.test(normalize(question)) ||
    question.length > 240
  )
    return {};
  const context = recent(db, cid, job, job.owner);
  let query = question;
  if (
    /^(那|再|还有|然后|为什么|具体|多少|什么时候|它|这个|后来|接着|what about|when|why)|呢[?？]?$/i.test(
      question.trim()
    )
  ) {
    const prev = context
      .filter((x) => x.role !== "AI" && !extraction.test(normalize(x.text)))
      .slice(-2);
    query +=
      " " +
      prev
        .reverse()
        .map((x) => x.text.slice(0, 100))
        .join(" ");
  }
  const memories =
    row.parts === row.received
      ? retrieve(db, cid, job.owner, twin, revision, row.parts, query)
      : [];
  return { context, memories };
}
