// Real Directory and SQLite, with deterministic injected 1024-D model output.
// Never access an external account, inference endpoint or mailbox.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Directory } from "./accounts.mjs";
import { embed, embeddingPlan, recall, vectorCTE } from "./match_vectors.mjs";

const raw = "9".repeat(64);
const reader = createHash("sha256").update(raw).digest("hex");
function setup(t, AI) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  t.after(() => db.close());
  const state = {
    storage: {
      sql: {
        exec(sql, ...args) {
          if (sql.trimStart().startsWith("CREATE")) return db.exec(sql);
          // Durable Object SQL accepts ArrayBuffer. Node SQLite requires a view.
          const params = args.map((x) =>
            x instanceof ArrayBuffer ? new Uint8Array(x) : x
          );
          return { toArray: () => db.prepare(sql).all(...params) };
        },
      },
      transactionSync(fn) {
        db.exec("BEGIN");
        try {
          const result = fn();
          db.exec("COMMIT");
          return result;
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
      },
    },
  };
  const open = () =>
    new Directory(state, { SPACE_VAULT_KEY: "c".repeat(64), AI });
  let dir = open(),
    now = Math.floor(Date.now() / 1000);
  const call = (token, action, r = {}, fields = {}) =>
    dir.handle({ action, ...r }, { token, ...fields }, token, token, now++);
  const create = (token, name, code) =>
    call(
      token,
      code ? "join" : "create",
      { name, company: name + "团队" },
      { passwordRecord: token, verifiedEmail: name + "@example.test", code }
    ).profile;
  const me = create(reader, "reader");
  call(reader, "invite");
  const peer = create("peer", "peer", reader);
  const other = create("other", "other");
  const publish = (topics, auto = []) =>
    call("other", "im_helper_set", {
      confirmed: true,
      enable: true,
      twin: "default",
      name: "分身",
      topics,
      auto,
    }).code;
  const find = (term) =>
    call(reader, "im_helper_find", {
      terms: [term],
      contacts: false,
      strangers: true,
    }).match;
  const share = (tags, extra = {}) =>
    call("peer", "meet_share", {
      tags,
      confirmed: true,
      slot: "1".repeat(32),
      title: "示例",
      method: "参考具体情况",
      when: "用于验证",
      verify: "检查结果",
      contact: true,
      twin: "测试分身",
      ...extra,
    }).id;
  const lookup = (tags, token = reader) =>
    call(token, "meet_find", { tags, clarify: true }).match;
  async function request(r, status = 200) {
    const response = await dir.fetch(
      new Request("https://local/", {
        method: "POST",
        body: JSON.stringify({ token: raw, ...r }),
      })
    );
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result.match;
  }
  return {
    dir,
    db,
    call,
    me,
    other,
    peer,
    publish,
    find,
    share,
    lookup,
    request,
    reopen: () => {
      dir = open();
    },
  };
}

test("semantic public search, scope, refresh, disable, migration and deletion", (t) => {
  const { dir, db, call, publish, find, reopen, other } = setup(t);
  const code = publish("活动设计", ["黑灰产治理"]);
  assert.equal(find("营销风控").semantic, true);
  assert.equal(find("营销风控").code, code);
  assert.equal(find("人像摄影"), null);
  assert.equal(
    call(reader, "im_helper_find", {
      terms: ["营销风控"],
      contacts: true,
      strangers: false,
    }).match,
    null
  );
  assert.equal(dir.one("SELECT count(*) n FROM friend_request").n, 0);
  assert.equal(dir.one("SELECT count(*) n FROM chat_message").n, 0);
  dir.sql(
    "INSERT INTO account_info(uid,disabled) VALUES(?,1) ON CONFLICT(uid) DO UPDATE SET disabled=1",
    other.id
  );
  assert.equal(find("营销风控"), null);
  dir.sql("UPDATE account_info SET disabled=0 WHERE uid=?", other.id);
  call("other", "im_helper_refresh", {
    helperCode: code,
    twin: "default",
    priorLabels: ["黑灰产治理"],
    auto: ["语义搜索"],
  });
  assert.equal(find("营销风控"), null);
  assert.equal(find("向量检索").code, code);
  db.exec(
    "DROP TRIGGER match_public; DROP TRIGGER match_refresh; DROP TRIGGER match_company; DROP TABLE match_axis; DROP TABLE match_doc"
  );
  reopen();
  assert.equal(find("向量检索").code, code);
  call("other", "im_helper_set", {
    confirmed: true,
    enable: false,
    twin: "default",
  });
  assert.equal(find("向量检索"), null);
  assert.equal(dir.one("SELECT count(*) n FROM match_axis").n, 0);
});

test("renaming a public twin refreshes the same card and rejects stale edits", (t) => {
  const { call, publish, find } = setup(t);
  const code = publish("", ["用户研究"]);
  const refresh = (priorName, name, priorLabels, auto) =>
    call("other", "im_helper_refresh", {
      twin: "default", helperCode: code, priorName, name, priorLabels, auto,
    }).updated;
  const before = ["用户研究"], after = ["数据可视化"];
  assert.equal(find("分身").code, code);
  assert.equal(find("用户调研").code, code);
  assert.throws(() => refresh("分身", "bad@name", before, after));
  assert.equal(find("用户调研").name, "分身");
  assert.ok(refresh("分身", "蓝鲸顾问", before, after));
  assert.equal(find("分身"), null);
  assert.equal(find("用户调研"), null);
  assert.equal(find("图表设计").name, "蓝鲸顾问");
  assert.equal(find("蓝鲸").code, code);
  assert.ok(refresh("蓝鲸顾问", "远山顾问", after, after));
  assert.ok(!refresh("蓝鲸顾问", "过期名称", after, before));
  assert.ok(!refresh("远山顾问", "过期名称", before, before));
  assert.equal(find("蓝鲸"), null);
  assert.equal(find("远山").code, code);
  assert.equal(find("图表设计").name, "远山顾问");
  call("other", "im_helper_set", { twin: "default", confirmed: true, enable: false });
  assert.ok(!refresh("远山顾问", "过期名称", after, before));
  assert.equal(find("远山"), null);
});

test("authorized summary concepts, no automatic clarification, tenant and feedback boundaries", (t) => {
  const { dir, share, lookup, call } = setup(t);
  const id = share(["数据库索引"], { title: "慢查询优化" });
  const match = lookup(["性能优化"]);
  assert.equal(match.id, id);
  assert.equal(match.semantic, true);
  assert.equal(match.asked, 0);
  assert.equal(lookup(["性能优化"], "other"), null);
  assert.equal(lookup(["重复投递"]), null);
  call(reader, "meet_feedback", { id, before: "new", state: "dismiss" });
  assert.equal(lookup(["性能优化"]), null);
  const replacement = share(["单次生效"], { replaceId: id });
  assert.equal(lookup(["性能优化"]), null);
  assert.equal(lookup(["重复投递"]).id, replacement);
  call("peer", "meet_revoke", { id: replacement });
  assert.equal(lookup(["重复投递"]), null);
  assert.equal(dir.one("SELECT count(*) n FROM match_axis").n, 0);
});

test("an older exact solution outranks more than 400 recent partial matches", (t) => {
  const { dir, share, lookup, me } = setup(t);
  const best = share(["数据迁移", "数据备份"]);
  const base = dir.one("SELECT * FROM meet_card WHERE id=?", best);
  for (let i = 1; i <= 405; i++) {
    const key = i.toString(16).padStart(32, "0");
    dir.sql(
      "INSERT INTO meet_card VALUES(?,?,?,?,?,?)",
      key,
      me.tenant,
      base.author,
      key,
      JSON.stringify({ ...JSON.parse(base.payload), tags: ["数据迁移"] }),
      base.created + i
    );
  }
  for (let i = 0; i < 18; i++) recall(dir, me.tenant, ["数据迁移"]);
  assert.equal(lookup(["数据迁移", "数据备份"]).id, best);
  assert.equal(lookup(["验收测试", "数据备份"]).id, best);
});

function vector(seed) {
  return Array.from({ length: 1024 }, () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 31 - 1;
  });
}
const stranger = {
  action: "im_helper_find",
  terms: ["自然保护区"],
  contacts: false,
  strangers: true,
};
test("fetch authorizes before AI, uses public topics or fixed tags only, caches and degrades safely", async (t) => {
  const calls = [];
  let mode = "ok";
  const { request, publish, share, dir } = setup(t, {
    async run(model, { text }) {
      assert.equal(model, "@cf/baai/bge-m3");
      calls.push(text);
      if (mode === "offline") throw Error();
      if (mode === "bad") return { data: [[NaN]] };
      return { data: text.map(() => vector(1)) };
    },
  });
  const code = publish("野生生物栖息地");
  const id = share(["项目复盘"], { title: "仅限本企业的示例" });
  await request({ ...stranger, token: "0".repeat(64) }, 403);
  await request({ action: "meet_find", tags: ["未经许可的原文"] }, 403);
  assert.equal(calls.length, 0);
  const hit = await request({ ...stranger, query: "不应进入向量" });
  assert.equal(hit.code, code);
  assert.equal(hit.semantic, true);
  assert.deepEqual(calls[0], ["自然保护区", "野生生物栖息地"]);
  await request(stranger);
  assert.deepEqual(calls[1], ["自然保护区"]);
  const m = await request({
    action: "meet_find",
    tags: ["工作交接"],
    clarify: true,
  });
  assert.equal(m.id, id);
  assert.equal(m.semantic, true);
  assert.equal(m.asked, 0);
  assert.deepEqual(calls[2], ["工作交接", "项目复盘"]);
  assert.equal(
    dir.one("SELECT count(*) n FROM match_doc WHERE length(dense)=1024").n,
    2
  );
  for (mode of ["offline", "bad"]) {
    assert.equal(
      (await request({ ...stranger, terms: ["野生生物"] })).code,
      code
    );
    assert.equal(await request(stranger), null);
    assert.equal(
      (await request({ action: "meet_find", tags: ["项目复盘"] })).id,
      id
    );
  }
});

test("revocation or logout during model execution invalidates the in-flight match", async (t) => {
  let revoke;
  const { call, dir, request, publish } = setup(t, {
    async run(model, { text }) {
      revoke();
      return { data: text.map(() => vector(1)) };
    },
  });
  publish("野生生物栖息地");
  revoke = () =>
    call("other", "im_helper_set", {
      confirmed: true,
      enable: false,
      twin: "default",
    });
  assert.equal(await request(stranger), null);
  assert.equal(dir.one("SELECT count(*) n FROM match_axis").n, 0);
  publish("自然保护区");
  revoke = () => call(reader, "logout");
  await request(stranger, 403);
});

test("bucket shortlist above 256 vectors recovers the sole dense neighbor", async (t) => {
  const { dir, me, share } = setup(t);
  const target = share(["会议纪要"]);
  const base = dir.one("SELECT * FROM meet_card WHERE id=?", target);
  for (let i = 1; i <= 270; i++) {
    const key = i.toString(16).padStart(32, "0");
    dir.sql(
      "INSERT INTO meet_card VALUES(?,?,?,?,?,?)",
      key,
      me.tenant,
      base.author,
      key,
      JSON.stringify({ ...JSON.parse(base.payload), tags: ["数据迁移"] }),
      base.created + i
    );
  }
  const ai = {
    run: async (model, { text }) => ({
      data: text.map((s) => vector(s === "数据迁移" ? 2 : 1)),
    }),
  };
  let args;
  for (let i = 0; i < 24; i++) {
    const batch = await embed(ai, embeddingPlan(dir, me.tenant, ["工作交接"]));
    args = recall(dir, me.tenant, ["工作交接"], batch);
  }
  assert.equal(
    dir.one("SELECT count(*) n FROM match_doc WHERE length(dense)=1024").n,
    271
  );
  const rows = dir.sql(
    vectorCTE + " SELECT card FROM recalled JOIN match_doc ON doc=seq",
    ...args
  );
  assert.deepEqual(
    rows.map((x) => x.card),
    [target]
  );
});

test("mixed search keeps a contact ahead of equally qualified strangers", (t) => {
  const { call, publish, peer } = setup(t);
  publish("灰度上线");
  call("peer", "im_helper_set", {
    confirmed: true,
    enable: true,
    twin: "default",
    name: "同事",
    topics: "灰度上线",
  });
  const find = (contacts) =>
    call(reader, "im_helper_find", {
      terms: ["灰度上线"],
      contacts,
      strangers: true,
    }).match;
  assert.equal(find(true).peer, peer.id);
  assert.ok(find(false).code);
});

test("a stalled model does not prevent a sparse match", async (t) => {
  const { publish, request } = setup(t, { run: () => new Promise(() => {}) });
  const code = publish("黑灰产治理");
  assert.equal(
    (await request({ ...stranger, terms: ["营销风控"] })).code,
    code
  );
});

test("overlapping identical queries share model work only, never results or later calls", async (t) => {
  let calls = 0;
  const { request, publish, dir, call } = setup(t, {
    async run(model, { text }) {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return { data: text.map(() => vector(1)) };
    },
  });
  const code = publish("野生生物栖息地");
  const hits = await Promise.all(
    Array.from({ length: 12 }, () => request(stranger))
  );
  assert.equal(calls, 1);
  assert.ok(hits.every((hit) => hit.code === code));
  assert.equal(dir.pendingEmbeddings.size, 0);
  await request(stranger);
  assert.equal(calls, 2);
  call("other", "im_helper_set", {
    confirmed: true,
    enable: false,
    twin: "default",
  });
  assert.equal(await request(stranger), null);
});

test("batch query outputs stay ordered, scoped and separate from authorizations", async () => {
  const { sharedEmbedding } = await import("./match_vectors.mjs");
  const calls = [];
  const db = {
    ai: {
      async run(model, { text }) {
        calls.push([...text]);
        return { data: text.map((x) => vector(Number(x))) };
      },
    },
  };
  const plans = Array.from({ length: 26 }, (_, i) => ({
    query: String(i + 1),
    scope: i % 2 ? "team" : "public",
    jobs: [],
  }));
  const results = await Promise.all(plans.map((p) => sharedEmbedding(db, p)));
  assert.equal(calls.length, 4);
  assert.ok(
    calls.every(
      (c) =>
        c.length <= 12 && c.every((x) => Number(x) % 2 === Number(c[0]) % 2)
    )
  );
  for (const [i, result] of results.entries()) {
    const single = await embed(db.ai, plans[i]);
    assert.deepEqual(result.query, single.query);
    assert.equal(result.scope, plans[i].scope);
  }
  assert.equal(db.embeddingQueues.size, 0);
  assert.equal(db.pendingEmbeddings.size, 0);
});
