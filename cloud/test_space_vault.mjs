import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Directory } from "./accounts.mjs";
import {
  createVault,
  initializeVault,
  messageText,
  upgradeVault,
} from "./space_vault.mjs";

test("missing keys fail closed and vault contents are bound to their space and usage", () => {
  assert.throws(() => createVault());
  const v = createVault("a".repeat(64));
  const ref = ["catalog", "owner", "rev1"];
  const box = v.seal(ref, "样例");
  assert.equal(v.open(ref, box), "样例");
  assert.notEqual(v.seal(ref, "样例"), box);
  assert.throws(() => v.open(["catalog", "other", "rev1"], box));
  assert.throws(() => v.open(["history", "owner", "rev1"], box));
  assert.throws(() => v.open(ref, "样例"));
});

test("existing messages migrate in batches, including unusual old text, and survive restart", () => {
  const db = new DatabaseSync(":memory:");
  const state = {
    storage: {
      sql: {
        exec(query, ...args) {
          if (query.startsWith("CREATE")) return db.exec(query);
          return { toArray: () => db.prepare(query).all(...args) };
        },
      },
    },
  };
  const env = { SPACE_VAULT_KEY: "b".repeat(64) };
  let d = new Directory(state, env);
  d.sql("DELETE FROM vault_upgrade");
  d.sql(
    "INSERT INTO account(id,name,secret,role) VALUES('owner','我','old','personal')"
  );
  d.sql("INSERT INTO conversation(id,created) VALUES('dm',1)");
  for (let n = 1; n <= 135; n++)
    d.sql(
      "INSERT INTO chat_message(cid,sender,author,body,sent,nonce) VALUES('dm','owner','我',?,?,?)",
      "pt-v1:旧消息" + n,
      n,
      "n" + n
    );
  d.sql(
    "INSERT INTO owner_twin_turn(uid,nonce,twin,name,sent,kind,query,reply) VALUES('owner','n','default','我',1,'chat','旧问题','旧回答')"
  );
  d.sql("INSERT INTO resource_sync VALUES('owner',1,'rev',1,'','','旧目录')");
  initializeVault(d);
  upgradeVault(d);
  const get = (seq) => d.one("SELECT * FROM chat_message WHERE seq=?", seq);
  assert(!get(1).body.includes("旧消息"));
  assert.equal(messageText(d, "dm", get(1)), "pt-v1:旧消息1");
  assert.equal(messageText(d, "dm", get(135)), "pt-v1:旧消息135");
  assert(
    !JSON.stringify(d.one("SELECT query,reply FROM owner_twin_turn")).includes(
      "旧"
    )
  );
  assert(!d.one("SELECT catalog FROM resource_sync").catalog.includes("旧"));
  d = new Directory(state, env);
  upgradeVault(d);
  d = new Directory(state, env);
  assert.equal(d.legacyVault, false);
  assert(!get(135).body.includes("旧消息"));
  assert.equal(messageText(d, "dm", get(135)), "pt-v1:旧消息135");
  assert.throws(
    () => new Directory(state, { SPACE_VAULT_KEY: "c".repeat(64) })
  );
  db.close();
});
