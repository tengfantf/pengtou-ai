// Private Durable Object namespace. No public route or credentials.
// Only revision IDs, normalized postings and int8 vectors persist here.
import {
  bands,
  documentAxes,
  documentText,
  embed,
  insertAxes,
  recall,
  sharedEmbedding,
  vectorCTE,
} from "./match_vectors.mjs";

export const lanes = 16;
const nameFor = (scope, lane) => JSON.stringify(["search-v1", scope, lane]);
function laneFor(scope, seq) {
  // Publishing a helper can allocate two revisions. Mix higher digits so
  // a stream of even sequence numbers still reaches every lane.
  return scope === "public" ? (seq + Math.floor(seq / lanes)) % lanes : 0;
}

export async function internal(ns, name, payload) {
  const stub = ns.get(ns.idFromName(name));
  const response = await stub.fetch("https://internal/operation", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw Error("Shard unavailable");
  return response.json();
}
export class SearchShard {
  constructor(state) {
    this.store = state.storage;
    this.remoteIndex = true;
    this.store.sql
      .exec(`CREATE TABLE IF NOT EXISTS match_doc(seq INTEGER PRIMARY KEY,scope TEXT NOT NULL,dense BLOB);
 CREATE INDEX IF NOT EXISTS match_dense ON match_doc(scope,seq) WHERE length(dense)=1024;
 CREATE TABLE IF NOT EXISTS match_axis(scope TEXT,axis TEXT,doc INTEGER REFERENCES match_doc ON DELETE CASCADE,part INTEGER,weight REAL,PRIMARY KEY(scope,axis,doc,part));
 CREATE INDEX IF NOT EXISTS match_by_doc ON match_axis(doc);`);
  }
  sql(q, ...p) {
    return this.store.sql.exec(q, ...p).toArray();
  }
  one(...p) {
    return this.sql(...p)[0];
  }
  async fetch(req) {
    const { op, seq, scope, axes, vector, terms } = await req.json();
    if (op === "find") {
      const batch = vector
        ? { scope, query: Int8Array.from(vector), jobs: [], vectors: [] }
        : null;
      const rows = this.sql(
        vectorCTE +
          " SELECT doc,sparse,dense FROM recalled ORDER BY max(sparse,dense) DESC,doc DESC LIMIT 128",
        ...recall(this, scope, terms, batch)
      );
      return Response.json(rows.map((x) => [x.doc, x.dense, x.sparse]));
    }
    if (op !== "put" && op !== "delete")
      return new Response(null, { status: 400 });
    this.store.transactionSync(() => {
      this.sql("DELETE FROM match_doc WHERE scope=? AND seq=?", scope, seq);
      if (op === "put") {
        this.sql(
          "INSERT INTO match_doc VALUES(?,?,?)",
          seq,
          scope,
          vector ? Int8Array.from(vector).buffer : null
        );
        insertAxes(this, scope, seq, axes);
      }
    });
    return Response.json({ seq });
  }
}

export async function searchRemote(db, plan) {
  if (!plan) return null;
  const { scope, terms } = plan;
  const batch = db.ai ? await sharedEmbedding(db, plan) : null;
  const req = {
    op: "find",
    scope,
    terms,
    vector: batch ? [...batch.query] : null,
  };
  // A migration can retire the local posting during a fan-out. Refresh
  // once on handoff without running the model again. Always recheck source
  // revisions and permissions in the directory after these awaits.
  let results;
  for (let attempt = 0; attempt < 2; attempt++) {
    const snapshot = db.searchEpoch ?? 0;
    const active = db.sql(
      "SELECT lane FROM split_lanes WHERE scope=? AND n>0",
      scope
    );
    results = await Promise.all(
      active.map(({ lane }) =>
        internal(db.mail.SEARCH, nameFor(scope, lane), req)
      )
    );
    if ((db.searchEpoch ?? 0) === snapshot) break;
  }
  return { scope, ...batch, remote: results.flat() };
}

export function deleteVector(db, scope, seq) {
  // A failed removal from a previous rollback might be due again after
  // re-enabling split mode. Never delete a republished live revision.
  if (
    db.one(
      "SELECT 1 FROM match_doc WHERE seq=? AND scope=? AND ready=2",
      seq,
      scope
    )
  )
    return;
  return internal(db.mail.SEARCH, nameFor(scope, laneFor(scope, seq)), {
    op: "delete",
    scope,
    seq,
  });
}

export async function moveVectors(db, jobs, run) {
  const rows = jobs.map((job) => {
    const row = db.one(
      `SELECT d.seq,d.scope,d.ready,d.dense,h.name,h.topics,e.labels,c.payload FROM match_doc d
 LEFT JOIN helper_card h ON h.code=d.helper LEFT JOIN helper_expertise e ON e.code=d.helper
 LEFT JOIN meet_card c ON c.id=d.card AND c.tenant=d.scope WHERE d.seq=?`,
      job.rid
    );
    if (row) row.text = documentText(row, row.scope);
    return { job, row };
  });
  const pending = rows
    .map((r) => r.row)
    .filter((r) => r && r.ready !== 2 && r.text && !r.dense);
  let vectors = new Map();
  if (db.ai && db.split.movingOut && pending.length) {
    const jobs = pending.map(({ seq, text }) => ({ seq, text }));
    const batch = await embed(db.ai, { query: jobs[0].text, jobs });
    jobs.forEach(({ seq }, i) => vectors.set(seq, batch?.vectors[i]));
  }
  await Promise.all(
    rows.map(({ job, row }) =>
      run(job, async () => {
        if (!row) return;
        const { seq, scope, ready } = row;
        const lane = laneFor(scope, seq);
        const axes = documentAxes(row, scope);
        if (!db.split.movingOut) {
          if (ready !== 2) return;
          // Rebuild sparse postings from canonical data. Dense embeddings refill lazily.
          db.store.transactionSync(() => {
            if (
              !db.one(
                "UPDATE match_doc SET ready=1,dense=NULL WHERE seq=? AND ready=2 RETURNING seq",
                seq
              )
            )
              return;
            insertAxes(db, scope, seq, axes);
            db.sql(
              "INSERT OR IGNORE INTO split_remove(scope,seq) VALUES(?,?)",
              scope,
              seq
            );
          });
          return;
        }
        if (ready === 2) return;
        const v = row.dense ? new Int8Array(row.dense) : vectors.get(seq);
        if (db.ai && row.text && !v) throw Error("Embedding unavailable");
        if (v?.length) axes.push(...bands(v).map((k) => [k, -1, 0]));
        const ack = await internal(db.mail.SEARCH, nameFor(scope, lane), {
          op: "put",
          scope,
          seq,
          axes,
          vector: v?.length ? [...v] : null,
        });
        if (ack.seq !== seq) throw Error("Revision mismatch");
        db.store.transactionSync(() => {
          // If withdrawn meanwhile, the delete trigger already queued a tombstone.
          if (
            !db.one(
              "UPDATE match_doc SET ready=2,dense=NULL WHERE seq=? AND ready<>2 RETURNING seq",
              seq
            )
          )
            return;
          db.sql("DELETE FROM match_axis WHERE doc=?", seq);
          db.searchEpoch = (db.searchEpoch ?? 0) + 1;
        });
      })
    )
  );
}
