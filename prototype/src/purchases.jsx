import React, { useState, useEffect } from "react";
// Group by the vendor's parent company or the project's governing organization.
// Keep the original IDs and ordering for procurement rules and source verification.
export const vendorCountry = {
  "Codex": "US",
  "Claude Code": "US",
  "Cursor": "US",
  "Grok Build CLI": "US",
  "TRAE": "CN",
  "GitHub Copilot": "US",
  "Kimi Code": "CN",
  "Gemini CLI": "US",
  "Qwen Code": "CN",
  "CodeBuddy": "CN",
  "Qoder CN": "CN",
  "WorkBuddy": "CN",
  "豆包工作": "CN",
  "有道龙虾": "CN",
  "WPS 灵犀": "CN",
  "华为云码道": "CN",
  "扣子": "CN",
  "DuMate": "CN",
  "Kimi Claw": "CN",
  "AutoClaw": "CN",
  "QoderWork": "CN",
  "Qoder": "CN",
  "OpenCode": "US",
  "Kiro": "US",
  "Antigravity": "US",
  "OpenClaw": "US",
  "Devin": "US",
};
export const tools = Object.keys(vendorCountry).filter(
  name => !["豆包工作", "Grok Build CLI"].includes(name) || !window.pengtouDesktop?.windows,
);
export const webTools = ["ChatGPT", "豆包", "DeepSeek", "Kimi"];
export const isWeb = (tool) => webTools.includes(tool);
async function digest(tool, value) {
  const raw =
    "pengtou/import/v1\n" +
    tool +
    "\n" +
    value.trim().normalize("NFKC").toLowerCase();
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)),
    ),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
}
export function Procurement({ send, en = false }) {
  const t = (a, b) => (en ? b : a);
  const [tool, T] = useState("Codex"),
    [text, S] = useState(""),
    [list, L] = useState([]),
    [busy, B] = useState(false),
    [error, E] = useState(""),
    [remove, R] = useState(""),
    [msg, M] = useState("");
  const entries = Array.from(
    new Set(
      text
        .split(/[\n,，;；]+/g)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  );
  async function run(mode, item) {
    B(true);
    E("");
    M("");
    try {
      if (
        mode === "add" &&
        entries.some((x) => x.length > 180 || /[\x00-\x1f]/.test(x))
      )
        throw Error(t("账号名称过长或格式有误", "Invalid account name"));
      const hashes = item
        ? [item.digest]
        : mode === "add"
          ? await Promise.all(entries.map((x) => digest(tool, x)))
          : [];
      const x = await send({ mode, tool: item?.tool || tool, hashes });
      L(x.rules || []);
      R("");
      if (mode === "add") {
        S("");
        M(t("已保存，重复账号自动合并。", "Saved. Duplicates merged."));
      }
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  useEffect(() => {
    run("list");
  }, []);
  return (
    <section className="ptPurchase ltCard">
      <h3>
        {t("企业采购的 AI 账号", "Company AI accounts")} · {list.length}
      </h3>
      <p>
        {t(
          "按软件填写登录邮箱或账号 ID，每行一个，单次最多 100 个。只保存摘要。命中后只能导入本企业，带出需审批。无法核验账号时，已关联员工的该软件按企业来源处理。",
          "One email or account ID per line, up to 100 per batch. Only digests are stored. Matches require this organization and export approval. Unverified accounts for managed apps are restricted for linked employees.",
        )}
      </p>
      <div>
        <select
          aria-label={t("AI 软件", "AI software")}
          value={tool}
          disabled={busy}
          onChange={(e) => {
            T(e.target.value);
            S("");
            M("");
          }}
        >
          {[...tools, ...webTools].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <button
          className="btn primary"
          disabled={busy || !entries.length || entries.length > 100}
          onClick={() => run("add")}
        >
          {t("批量添加", "Add accounts")} · {entries.length}
        </button>
      </div>
      <textarea
        rows={3}
        aria-label={t("采购账号名单", "Purchased accounts")}
        disabled={busy}
        value={text}
        onChange={(e) => S(e.target.value)}
        placeholder={"name@example.com\nteam@example.com"}
      />
      <p>
        {t(
          "以软件可核验的登录信息为准。无法识别账号且企业配置了该软件时，限制导入个人空间及共享库。旧版客户端需升级。",
          "Uses verifiable sign-in information. When the account is unknown, configured tools are restricted to organizational import. Older clients must upgrade.",
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      {msg && <p role="status">{msg}</p>}
      {list.length > 0 && (
        <details>
          <summary>
            {t("已登记的账号摘要", "Account digests")} · {list.length}
          </summary>
          {list.map((x) => (
            <div key={x.digest}>
              <b>{x.tool}</b>
              <code>{x.digest.slice(0, 12)}</code>
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  remove === x.digest ? run("remove", x) : R(x.digest)
                }
              >
                {remove === x.digest
                  ? t("确认移除", "Confirm")
                  : t("移除", "Remove")}
              </button>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
