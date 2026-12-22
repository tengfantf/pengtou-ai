// Directory owns the revision map. Both source FKs cascade on replacement, withdrawal
// and account removal. A new revision gets a new seq even if the code survives.
export const vectorSchema = `CREATE TABLE IF NOT EXISTS match_doc(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL,
 helper TEXT UNIQUE REFERENCES helper_card(code) ON DELETE CASCADE,
 card TEXT UNIQUE REFERENCES meet_card(id) ON DELETE CASCADE,
 ready INTEGER NOT NULL DEFAULT 0, dense BLOB,
 CHECK((helper IS NULL)<>(card IS NULL)));
CREATE INDEX IF NOT EXISTS match_pending ON match_doc(scope,ready,seq);
CREATE INDEX IF NOT EXISTS match_embedding ON match_doc(scope,seq) WHERE ready=1 AND dense IS NULL;
CREATE INDEX IF NOT EXISTS match_dense ON match_doc(scope,seq) WHERE length(dense)=1024;
CREATE TABLE IF NOT EXISTS match_axis(
 scope TEXT NOT NULL, axis TEXT NOT NULL, doc INTEGER NOT NULL REFERENCES match_doc ON DELETE CASCADE,
 part INTEGER NOT NULL, weight REAL NOT NULL, PRIMARY KEY(scope,axis,doc,part));
CREATE INDEX IF NOT EXISTS match_by_doc ON match_axis(doc);
CREATE TRIGGER IF NOT EXISTS match_public AFTER INSERT ON helper_card BEGIN
 INSERT INTO match_doc(scope,helper) VALUES('public',new.code);
END;
CREATE TRIGGER IF NOT EXISTS match_refresh AFTER INSERT ON helper_expertise BEGIN
 DELETE FROM match_doc WHERE helper=new.code;
 INSERT INTO match_doc(scope,helper) VALUES('public',new.code);
END;
CREATE TRIGGER IF NOT EXISTS match_company AFTER INSERT ON meet_card BEGIN
 INSERT INTO match_doc(scope,card) VALUES(new.tenant,new.id);
END;`;

export function initializeVectors(db) {
  const installed = db.one(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='match_doc'"
  );
  db.store.sql.exec(vectorSchema);
  if (!installed) {
    db.sql(
      "INSERT OR IGNORE INTO match_doc(scope,helper) SELECT 'public',code FROM helper_card"
    );
    db.sql(
      "INSERT OR IGNORE INTO match_doc(scope,card) SELECT tenant,id FROM meet_card"
    );
  }
}

// Shared concept dimensions complement character bigrams. Keep distinct
// specialisms separate even when their parent domain is the same.
const groups = [
  "反欺诈|反作弊|黑灰产治理|薅羊毛|营销风控|羊毛党|多账号套利|多账号防刷|fraud detection",
  "设备指纹|设备识别|设备关联|device fingerprint",
  "语义检索|向量搜索|向量检索|语义搜索|semantic search",
  "检索增强生成|知识库问答|rag",
  "自然语言处理|nlp",
  "计算机视觉|computer vision",
  "数据可视化|图表设计|data visualization",
  "用户研究|用户调研|用户访谈|ux research",
  "数据库索引|索引优化|执行计划|慢查询优化",
  "容灾恢复|灾备|数据备份|备份恢复|backup",
  "灰度上线|金丝雀发布|灰度发布|分批发布|逐步放量|小流量发布|canary",
  "版本回滚|版本回退|恢复旧版|回退版本|rollback",
  "重复投递|单次生效|幂等|重复消费|防重处理|消息去重|idempotency",
  "支付回调|支付通知|支付结果通知|payment callback",
  "入账核对|账务核对|对账",
  "限流|请求节流|流量控制|rate limiting",
  "性能优化|响应提速|降低延迟|慢查询优化|性能调优",
  "故障排查|问题定位|排障|故障诊断|根因分析|troubleshooting",
  "数据迁移|迁库|数据库搬迁|数据库迁移",
  "并发处理|并发控制|竞态条件",
  "代码评审|代码审查|code review",
  "接口测试|api测试|api test",
  "自动化测试|测试自动化|自动化用例",
  "日志分析|日志排查|日志检索",
  "会议纪要|会议记录|会议摘要|meeting minutes",
  "项目复盘|项目回顾|复盘总结",
  "数据清洗|脏数据处理|数据清理",
  "任务拆分|任务分解|任务拆解",
].map((s) => s.split("|"));

function normalized(text) {
  return text.normalize("NFKC").trim().toLowerCase();
}
function sparse(text) {
  const v = new Map();
  for (const word of normalized(text).split(/[、，,；;\n]/)) {
    if (!word) continue;
    const english = new Set(word.split(/[^a-z]+/));
    for (const group of groups) {
      if (
        group.some((k) =>
          /^[a-z]+$/.test(k) ? english.has(k) : word.includes(k)
        )
      )
        v.set("c:" + group[0], 3);
    }
    const chars = Array.from(word);
    for (let i = 1; i < chars.length; i++)
      v.set("g:" + chars[i - 1] + chars[i], 1);
  }
  return unit(v);
}
function unit(v) {
  const norm = Math.hypot(...v.values()) || 1;
  return [...v].map(([key, x]) => [key, x / norm]);
}

function workVector(tags, summary = "") {
  const v = new Map();
  for (const tag of tags) {
    v.set("t:" + tag, ["验收测试", "版本发布"].includes(tag) ? 0.55 : 1);
  }
  for (const group of groups) {
    if (tags.some((tag) => group.includes(tag))) v.set("c:" + group[0], 1);
    else if (summary && group.some((term) => summary.includes(term)))
      v.set("c:" + group[0], 0.85);
  }
  return unit(v);
}

export function insertAxes(db, scope, seq, axes) {
  db.sql(
    `INSERT INTO match_axis(scope,axis,doc,part,weight)
    SELECT ?,value->>0,?,value->>1,value->>2 FROM json_each(?)`,
    scope,
    seq,
    JSON.stringify(axes)
  );
}

function documents(db, scope, condition, limit, ...params) {
  // Otherwise SQLite can scan every ready record to discover an empty queue.
  const index =
    condition === "d.ready=1 AND d.dense IS NULL"
      ? "INDEXED BY match_embedding"
      : "";
  return db.sql(
    `SELECT d.seq,h.name,h.topics,e.labels,c.payload FROM match_doc d ${index}
    LEFT JOIN helper_card h ON h.code=d.helper
    LEFT JOIN helper_expertise e ON e.code=d.helper
    LEFT JOIN meet_card c ON c.id=d.card AND c.tenant=d.scope
    WHERE d.scope=? AND ${condition} ORDER BY d.seq LIMIT ?`,
    scope,
    ...params,
    limit
  );
}

// New cards are indexed in the publishing transaction. Also migrate old cards
// in bounded batches on reads, retaining literal search until caught up.
export function indexPending(db, scope, id = null) {
  // Keep the sparse fallback available from publish through remote ACK.
  if (db.remoteIndex) return;
  const rows = id
    ? documents(
        db,
        scope,
        scope === "public"
          ? "d.ready=0 AND d.helper=?"
          : "d.ready=0 AND d.card=?",
        1,
        id
      )
    : documents(db, scope, "d.ready=0", 24);
  for (const row of rows) {
    insertAxes(db, scope, row.seq, documentAxes(row, scope));
    db.sql("UPDATE match_doc SET ready=1 WHERE seq=?", row.seq);
  }
}

export function documentAxes(row, scope) {
  let parts;
  if (scope === "public") {
    const labels = JSON.parse(row.labels || "[]");
    parts = [row.name, ...row.topics.split(/[、，,；;\n]/), ...labels]
      .filter(Boolean)
      .map(sparse);
  } else {
    const x = JSON.parse(row.payload);
    parts = [
      workVector(
        x.tags,
        normalized([x.title, x.when, x.method, x.verify].join(" "))
      ),
    ];
  }
  return parts.flatMap((v, i) => v.map(([k, w]) => [k, i, w]));
}
export function documentText(row, scope) {
  return scope === "public"
    ? [...JSON.parse(row.labels || "[]"), row.topics].filter(Boolean).join("、")
    : JSON.parse(row.payload).tags.join("、");
}

// Only already public fields or fixed enterprise tags enter the embedding
// binding. Never pass a request, a chat, a person name or a summary to it.
export function embeddingPlan(db, scope, terms) {
  if (!db.one("SELECT 1 FROM match_doc WHERE scope=? LIMIT 1", scope))
    return null;
  if (db.split?.movingOut) return { scope, terms, query: terms.join("、"), jobs: [] };
  indexPending(db, scope);
  const jobs = documents(db, scope, "d.ready=1 AND d.dense IS NULL", 12).map(
    (row) => ({
      seq: row.seq,
      text: documentText(row, scope),
    })
  );
  for (const job of jobs)
    if (!job.text)
      db.sql("UPDATE match_doc SET dense=zeroblob(0) WHERE seq=?", job.seq);
  return { scope, terms, query: terms.join("、"), jobs: jobs.filter((j) => j.text) };
}

function quantize(values) {
  if (
    !Array.isArray(values) ||
    values.length !== 1024 ||
    !values.every(Number.isFinite)
  )
    return null;
  const peak = Math.max(...values.map(Math.abs));
  if (!peak) return null;
  return Int8Array.from(values, (x) => Math.round((x / peak) * 127));
}

// Coalesce only identical in-flight inference within one directory. Never
// reuse a match, a permission check or an earlier version of a source card.
export async function sharedEmbedding(db, plan) {
  if (!plan?.query) return null;
  const pending = (db.pendingEmbeddings ??= new Map());
  const key = JSON.stringify([
    plan.scope,
    plan.query,
    plan.jobs.map((j) => j.seq),
  ]);
  if (pending.has(key)) return pending.get(key);
  const result = plan.jobs.length ? embed(db.ai, plan) : enqueueQuery(db, plan);
  pending.set(key, result);
  try {
    return await result;
  } finally {
    pending.delete(key);
  }
}

// Different queries share one short inference batch only after indexing.
// The model receives independent strings, never a concatenated prompt.
// Scope is fixed per queue. Resolve each request with just its own vector.
function enqueueQuery(db, plan) {
  const queues = (db.embeddingQueues ??= new Map());
  let queue = queues.get(plan.scope);
  if (!queue) {
    queue = [];
    queues.set(plan.scope, queue);
    queue.flush = async () => {
      if (queues.get(plan.scope) !== queue) return;
      queues.delete(plan.scope);
      clearTimeout(queue.timer);
      const vectors = await infer(
        db.ai,
        queue.map((item) => item.text)
      );
      queue.forEach(({ resolve }, i) => resolve(vectors?.[i] ?? null));
    };
    queue.timer = setTimeout(queue.flush, 15);
  }
  return new Promise((resolve) => {
    queue.push({ text: plan.query, resolve });
    if (queue.length === 12) void queue.flush();
  }).then((query) => (query ? { ...plan, query, vectors: [] } : null));
}

export async function embed(ai, plan) {
  if (!plan?.query) return null;
  const text = [...new Set([plan.query, ...plan.jobs.map((j) => j.text)])];
  const outputs = await infer(ai, text);
  if (!outputs) return null;
  const byText = new Map(text.map((s, i) => [s, outputs[i]]));
  const query = byText.get(plan.query);
  const vectors = plan.jobs.map((j) => byText.get(j.text));
  return query ? { ...plan, query, vectors } : null;
}

async function infer(ai, text) {
  let timer;
  try {
    const output = await Promise.race([
      ai.run("@cf/baai/bge-m3", { text }),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), 1200);
      }),
    ]);
    if (!Array.isArray(output?.data) || output.data.length !== text.length)
      return null;
    return output.data.map(quantize);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Twelve independent sign bands shortlist dense vectors before exact cosine.
// Small collections use exact search to avoid approximate misses.
export function bands(v, probe = false) {
  const keys = [];
  for (let b = 0; b < 12; b++) {
    let bits = 0,
      margin = Infinity,
      flip = 0;
    for (let i = 0; i < 8; i++) {
      let sum = 0;
      for (let j = 0; j < 10; j++)
        sum += v[(b * 8 + i) * 10 + j] * (j % 2 ? -1 : 1);
      if (Math.abs(sum) < margin) {
        margin = Math.abs(sum);
        flip = 1 << (7 - i);
      }
      bits = bits * 2 + Number(sum > 0);
    }
    keys.push("b:" + b + ":" + bits);
    // Probe the nearest one-bit neighbour only at query time. No reindex.
    if (probe) keys.push("b:" + b + ":" + (bits ^ flip));
  }
  return keys;
}
function cosine(a, b) {
  let ab = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return ab / Math.sqrt(aa * bb) || 0;
}
function denseMatches(db, scope, batch) {
  if (!batch || batch.scope !== scope) return [];
  batch.jobs.forEach(({ seq }, i) => {
    const v = batch.vectors[i];
    // The author may have revoked or refreshed the card while inference ran.
    if (
      !v ||
      !db.one(
        "UPDATE match_doc SET dense=? WHERE seq=? AND scope=? AND dense IS NULL RETURNING seq",
        v.buffer,
        seq,
        scope
      )
    )
      return;
    insertAxes(
      db,
      scope,
      seq,
      bands(v).map((key) => [key, -1, 0])
    );
  });
  const large = db.one(
    "SELECT 1 FROM match_doc INDEXED BY match_dense WHERE scope=? AND length(dense)=1024 LIMIT 1 OFFSET 256",
    scope
  );
  const rows = large
    ? db.sql(
        `WITH shortlist AS (
    SELECT doc,count(*) n FROM match_axis WHERE scope=? AND axis IN (SELECT value FROM json_each(?))
    GROUP BY doc ORDER BY n DESC,doc DESC LIMIT 512)
    SELECT seq,dense FROM shortlist CROSS JOIN match_doc WHERE seq=doc AND scope=?`,
        scope,
        JSON.stringify(bands(batch.query, true)),
        scope
      )
    : db.sql(
        "SELECT seq,dense FROM match_doc WHERE scope=? AND length(dense)=1024",
        scope
      );
  return rows
    .map((row) => [row.seq, cosine(batch.query, new Int8Array(row.dense))])
    .filter(([, sim]) => sim >= 0.68);
}

// Each sparse part has unit length: the sum of products on shared dimensions
// is cosine similarity. Only matching postings are read, including for old cards.
export function recall(db, scope, terms, batch) {
  indexPending(db, scope);
  const inputs = scope === "public" ? terms.map(sparse) : [workVector(terms)];
  const axes = inputs.flatMap((v, i) => v.map(([k, w]) => [k, i, w]));
  // While migrating, combine remote hits with the remaining legacy postings.
  const dense = denseMatches(db, scope, batch?.query ? batch : null);
  if (db.split && batch?.scope === scope) dense.push(...batch.remote);
  return [JSON.stringify(axes), scope, JSON.stringify(dense)];
}
export const vectorCTE = `WITH sparse_hits AS (
  SELECT a.doc,a.part,q.value->>1 AS term,
    sum(a.weight*(q.value->>2)) AS sim
  FROM json_each(?) q CROSS JOIN match_axis a
  WHERE a.scope=? AND a.axis=q.value->>0 GROUP BY a.doc,a.part,term
), similarities AS (
  SELECT doc,max(sim) sparse,0 dense FROM sparse_hits GROUP BY doc
  UNION ALL SELECT value->>0,coalesce(value->>2,0),value->>1 FROM json_each(?)
), recalled AS (
  SELECT doc,max(sparse) AS sparse,max(dense) AS dense FROM similarities GROUP BY doc
)`;
