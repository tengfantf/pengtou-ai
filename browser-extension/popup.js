const $ = (id) => document.getElementById(id);
let rows = [],
  tab,
  poll;
async function ask(op, args = {}) {
  $("error").textContent = "";
  const result = await chrome.runtime.sendMessage({ op, ...args });
  if (result.error) throw Error(result.error);
  return result;
}
window.onunhandledrejection = (e) => {
  $("error").textContent = e.reason.message;
};
function selected() {
  return rows.filter((_, i) => $("rows").children[i]?.firstChild.checked);
}
function enable() {
  const n = selected().length;
  $("start").disabled = !!poll || n === 0 || n > 30;
  $("start").textContent =
    n > 30 ? "每批最多 30 个对话" : "导入所选对话（" + n + "）";
}
async function refresh() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    rows = (await chrome.tabs.sendMessage(tab.id, { op: "list" })) || [];
  } catch {
    rows = [];
  }
  $("hint").textContent = rows.length
    ? "请核对网页账号和目标空间。历史列表来自当前页，批量导入会逐个打开所选对话。长对话请先上滑加载。"
    : "打开 ChatGPT、豆包、DeepSeek 或 Kimi 的历史对话。安装后请先刷新网页，再试一次。";
  $("rows").replaceChildren();
  $("rows").hidden = $("options").hidden = !rows.length;
  for (const item of rows) {
    const label = document.createElement("label"),
      box = document.createElement("input"),
      text = document.createElement("span");
    box.type = "checkbox";
    box.checked = !!item.current;
    box.onchange = enable;
    text.textContent = text.title = item.title || item.tool;
    label.append(box, text);
    if (item.current) {
      const tag = document.createElement("small");
      tag.textContent = "当前";
      label.append(tag);
    }
    $("rows").append(label);
  }
  enable();
}
async function render(reload = false) {
  const s = await ask("state");
  $("space").textContent = s.space || "网页对话";
  $("pair").hidden = !!s.space;
  $("connected").hidden = $("unlink").hidden = !s.space;
  if (!s.space) return;
  if (reload) await refresh();
  $("last").textContent = s.last || "";
  $("count").textContent = "持续同步中 · " + s.keys.length + " 个对话";
  $("grants").replaceChildren();
  for (const key of s.keys) {
    const line = document.createElement("div"),
      off = document.createElement("button");
    line.className = "grant";
    off.className = "link";
    off.textContent = "停止同步";
    line.textContent =
      rows.find((r) => r.key === key)?.title?.slice(0, 17) ||
      key.split(":")[0] + " · …" + key.slice(-8);
    off.onclick = async () => {
      await ask("stop", { key });
      await render();
    };
    line.append(off);
    $("grants").append(line);
  }
  const r = s.report;
  $("status").hidden = !r;
  if (r) {
    $("progress").textContent =
      (r.running ? "导入中" : r.stopped ? "已停止" : "已处理") +
      " " +
      r.done +
      "/" +
      r.total +
      " · 新增 " +
      r.added +
      " 条问答";
    $("fail").textContent = r.failures.join("\n");
    $("cancel").hidden = !r.running;
  }
  clearTimeout(poll);
  poll = r?.running ? setTimeout(() => render(), 600) : null;
  $("unlink").disabled = !!poll;
  enable();
}
document.querySelector("form").onsubmit = async (e) => {
  e.preventDefault();
  const code = $("code").value.trim().toLowerCase();
  await ask("pair", { code });
  $("code").value = "";
  await render(true);
};
$("refresh").onclick = () => render(true);
$("unlink").onclick = async () => {
  await ask("unlink");
  await render();
};
$("cancel").onclick = () => ask("cancel");
$("start").onclick = async () => {
  $("start").disabled = true;
  try {
    await ask("batch", {
      tab: tab.id,
      rows: selected(),
      continuous: $("continuous").checked,
    });
    await render();
  } finally {
    enable();
  }
};
render(true);
