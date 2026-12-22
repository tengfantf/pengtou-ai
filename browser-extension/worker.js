importScripts("sites.js");
const local = chrome.storage.local;
const locked = local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let running = false,
  cancel = false;
async function native(data) {
  let response;
  try {
    response = await chrome.runtime.sendNativeMessage(
      "ai.pengtou.memory",
      data,
    );
  } catch {
    throw Error(
      "连接失败。请在新版碰头 AI 的「记忆来源 → 网页版 AI」生成配对码并保持登录。",
    );
  }
  if (response.error) throw Error(response.error);
  return response;
}
async function wake() {
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(
    tabs.map((t) => chrome.tabs.sendMessage(t.id, { op: "reload" })),
  );
}
async function upload(cfg, row, pairs, initial) {
  const { key, tool, chat, title } = row;
  const slot = "watch:" + key;
  let added = 0,
    grant = cfg[slot]?.grant;
  if (!initial && !grant) return { revoked: true };
  if (!pairs.length) throw Error("没有识别出完整问答，请在原网页加载后重试。");
  // Keep each native frame below 4 MiB even with multi-byte or escaped text.
  for (let i = 0; i < pairs.length; i += 60) {
    const now = await local.get(["token", slot]);
    if (cancel && initial) throw Error("已停止");
    if (now.token !== cfg.token || (!initial && grant !== now[slot]?.grant))
      return { revoked: true };
    const res = await native({
      op: initial && !i ? "import" : "sync",
      token: cfg.token,
      grant,
      tool,
      chat,
      title,
      pairs: pairs.slice(i, i + 60),
    });
    if (res.revoked) {
      if ((await local.get(slot))[slot]?.grant === grant)
        await local.remove(slot);
      return { revoked: true };
    }
    added += res.added;
    grant = res.grant;
  }
  return { added, grant };
}
async function snapshot(tabId, row) {
  let previous = "",
    stable = 0,
    ready = false;
  for (let i = 0; i < 35 && !cancel; i++) {
    let data;
    try {
      data = await chrome.tabs.sendMessage(tabId, { op: "read", key: row.key });
    } catch {
      /* Still loading */
    }
    if (data?.key === row.key && data.pairs?.length) {
      ready = true;
      const value = JSON.stringify(data.pairs);
      stable = value === previous ? stable + 1 : 0;
      if (stable >= 5) return data.pairs;
      previous = value;
    } else {
      previous = "";
      stable = 0;
    }
    await wait(650);
  }
  throw Error(
    ready
      ? "回复尚未稳定，请稍后重试。"
      : "未找到完整问答，请打开原对话、确认登录并加载后重试。",
  );
}
async function readRow(tab, row) {
  if (row.current) return snapshot(tab, row);
  const temp = await chrome.tabs.create({ url: row.url, active: false });
  let touched = false;
  const onActive = (info) => {
    if (info.tabId === temp.id) touched = true;
  };
  chrome.tabs.onActivated.addListener(onActive);
  try {
    return await snapshot(temp.id, row);
  } finally {
    chrome.tabs.onActivated.removeListener(onActive);
    try {
      const info = await chrome.tabs.get(temp.id);
      const rows = await chrome.tabs.sendMessage(temp.id, { op: "list" });
      if (
        !touched &&
        !info.active &&
        rows?.some((r) => r.current && r.key === row.key)
      )
        await chrome.tabs.remove(temp.id);
    } catch {}
  }
}
async function batch(cfg, msg) {
  const report = {
    done: 0,
    total: msg.rows.length,
    added: 0,
    failures: [],
    running: true,
  };
  const save = () => chrome.storage.session.set({ report });
  running = true;
  cancel = false;
  try {
    await save();
    for (const item of msg.rows) {
      if (cancel) break;
      try {
        const row = WebAI.identify(item.url);
        if (!row || item.key !== row.key) throw Error("对话地址已变化。");
        row.title = item.title;
        row.current = item.current;
        const data = await readRow(msg.tab, row);
        if (cancel) break;
        const res = await upload(cfg, row, data, true);
        if (res.revoked) throw Error("已撤销授权。");
        report.added += res.added;
        const slot = "watch:" + row.key;
        if (msg.continuous)
          await local.set({ [slot]: { grant: res.grant, url: row.url } });
        else await local.remove(slot);
      } catch (e) {
        report.failures.push(item.title.slice(0, 22) + " · " + e.message);
      }
      report.done++;
      await save();
    }
  } finally {
    report.running = false;
    report.stopped = cancel;
    running = false;
    await save();
    await wake();
  }
}
async function handle(msg, sender) {
  await locked;
  const cfg = await local.get(null);
  if (sender.url === chrome.runtime.getURL("popup.html")) {
    if (msg.op === "state") {
      const stored = await chrome.storage.session.get(["report", "last"]);
      if (stored.report?.running && !running)
        Object.assign(stored.report, { running: false, stopped: true });
      return {
        space: cfg.space,
        keys: Object.keys(cfg)
          .filter((k) => k.startsWith("watch:"))
          .map((k) => k.slice(6)),
        ...stored,
      };
    }
    if (msg.op === "cancel") {
      cancel = true;
      return {};
    }
    if (running) throw Error("请等待本批完成。");
    if (msg.op === "pair" || msg.op === "unlink") {
      const next =
        msg.op === "pair" ? await native({ op: "pair", code: msg.code }) : {};
      await local.clear();
      await chrome.storage.session.clear();
      if (next.token) await local.set({ token: next.token, space: next.space });
      await wake();
      return {};
    }
    if (msg.op === "stop") {
      await local.remove("watch:" + msg.key);
      await wake();
      return {};
    }
    if (
      msg.op === "batch" &&
      cfg.token &&
      msg.rows.length > 0 &&
      msg.rows.length <= 30
    ) {
      batch(cfg, msg).catch(() => {
        running = false;
      });
      return {};
    }
    throw Error("请选择 1 至 30 个对话并完成配对。");
  }
  if (
    sender.id !== chrome.runtime.id ||
    sender.frameId !== 0 ||
    !sender.tab ||
    !cfg.token
  )
    return { watch: false, revoked: true };
  const entry = cfg["watch:" + msg.key],
    row = WebAI.identify(entry?.url);
  if (!row || row.key !== msg.key || new URL(row.url).origin !== sender.origin)
    return { watch: false, revoked: true };
  if (msg.op === "watch") return { watch: true };
  if (msg.op !== "sync") return { revoked: true };
  try {
    const result = await upload(cfg, row, msg.pairs, false);
    const text = result.revoked
      ? "同步授权已撤销"
      : "同步成功 · 新增 " + result.added + " 条";
    await chrome.storage.session.set({ last: row.tool + " · " + text });
    return { revoked: !!result.revoked };
  } catch (e) {
    await chrome.storage.session.set({ last: row.tool + " · " + e.message });
    throw e;
  }
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  handle(msg, sender).then(reply, (e) => reply({ error: e.message }));
  return true;
});
