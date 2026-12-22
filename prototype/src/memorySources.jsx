import { useState, useEffect } from "react";
import { locale, tr } from "./language";
const t = (zh, en) => (locale === "en-US" ? en : zh);
export const sourceName = (tool) =>
  ({
    豆包工作: t("豆包工作", "Doubao Work"),
    华为云码道: t("华为云码道", "Huawei CodeArts"),
    有道龙虾: t("有道龙虾", "LobsterAI"),
    扣子: t("扣子", "Coze China"),
    "WPS 灵犀": t("WPS 灵犀", "WPS Lingxi"),
    "GitHub Copilot": "GitHub Copilot CLI",
    CodeBuddy: "CodeBuddy Code",
    TRAE: "TRAE IDE",
  })[tool] || tool;
export const group = (s) =>
  s.mode === "snapshot" ? "snapshot" : s.mode === "web"
    ? "web"
    : s.mode === "api"
      ? "api"
      : s.tool === "TRAE"
        ? "future"
        : s.mode === "compat" || s.tool === "有道龙虾"
          ? "compat"
          : "history";
const categories = () => ({
  history: t("历史＋增量", "History & new"),
  snapshot: t("历史对话", "Chat snapshots"),
  web: t("网页版 AI", "Web AI"),
  future: t("仅新增", "New only"),
  api: t("应用授权", "App API"),
  compat: t("本地兼容 · 实验", "Experimental"),
  selected: t("已勾选", "Selected"),
});
export function SourceFilter({ sources, ids, filter, setFilter }) {
  return (
    <div className="msFilters">
      {Object.entries(categories())
        .filter(([k]) => !["snapshot","web"].includes(k) || sources.some((s) => s.mode === k))
        .map(([k, label]) => (
          <button
            key={k}
            aria-pressed={filter === k}
            onClick={() => setFilter(k)}
          >
            {label}{" "}
            <b>
              {
                sources.filter((s) =>
                  k === "selected"
                    ? s.projects.some((p) => ids.includes(p.id))
                    : group(s) === k,
                ).length
              }
            </b>
          </button>
        ))}
    </div>
  );
}
const tips = () => ({
  华为云码道: t(
    "选择工作项目，保存后调用本机 CodeArts CLI 的 session list 和 export。仅支持带项目路径及问答正文的导出。",
    "Choose a project. The installed CodeArts CLI must support session list and export with project paths and message text.",
  ),
  TRAE: t(
    "仅限 TRAE 国内版 IDE。勾选项目并保存将合并用户级 ~/.trae-cn/hooks.json。该钩子在所有项目触发，仅保留所选目录的新问答。重启 IDE 后生效，取消勾选并保存可移除。",
    "TRAE China IDE only. Saving a selected project adds user hooks to ~/.trae-cn/hooks.json. They run for all projects and keep new exchanges only in selected folders. Restart the IDE. Deselect and save to remove.",
  ),
  Cursor: t(
    "读取 agent-transcripts 下的 JSONL 或带角色标签的 TXT。",
    "Reads JSONL or role-labelled TXT files in agent-transcripts.",
  ),
  有道龙虾: t(
    "选择含 lobsterai.sqlite 的数据目录，按项目只读同步。",
    "Select a folder containing lobsterai.sqlite. Access is read-only and scoped to a project.",
  ),
  "Kimi Code": t(
    "支持新版和旧版 sessions 下的主会话 wire.jsonl。",
    "Reads main-session wire.jsonl files in current and legacy sessions folders.",
  ),
  "GitHub Copilot": t(
    "读取 CLI 的 session-state 目录，不含 IDE 插件。",
    "Reads CLI session-state only. IDE extensions are excluded.",
  ),
  "Qwen Code": t(
    "读取 Qwen Code CLI 项目记录，不含千问 App。",
    "Reads Qwen Code CLI project logs. Qwen app chats are excluded.",
  ),
  CodeBuddy: t(
    "读取 CodeBuddy Code 的本地项目 JSONL。",
    "Reads local CodeBuddy Code project JSONL files.",
  ),
  "Qoder CN": t(
    "读取 Qoder 国内版 projects 下的项目 JSONL。",
    "Reads project JSONL in Qoder China's projects folder.",
  ),
  "WPS 灵犀": t(
    "仅尝试 memory 子目录的 messages、conversation 或 transcript.jsonl。",
    "Only tries messages.jsonl, conversation.jsonl or transcript.jsonl in memory subfolders.",
  ),
  WorkBuddy: t(
    "仅尝试 projects 下的项目 JSONL。",
    "Only tries project JSONL in projects.",
  ),
});
export function SourceHelp({ s, run, busy }) {
  const [id, I] = useState(""),
    [token, T] = useState("");
  if (s.mode === "api")
    return (
      <form
        className="msApi"
        autoComplete="off"
        onSubmit={async (e) => {
          e.preventDefault();
          T("");
          if (
            await run("connectSource", {
              tool: s.tool,
              conversation: id.trim(),
              access: token.trim(),
            })
          )
            I("");
        }}
      >
        <p className="ltHint">
          {t(
            "仅限有读取权限的应用会话。验证会访问该平台并将密钥保存到本机安全存储。勾选会话并保存后开始同步，移除会话会删除密钥。",
            "For an authorized app conversation only. Verification contacts the provider and saves the key in local secure storage. Select and save to sync. Removing the conversation deletes its key.",
          )}
        </p>
        <div>
          <input
            required
            value={id}
            onChange={(e) => I(e.target.value)}
            placeholder={s.tool === "扣子" ? "conversation_id" : "session_id"}
            aria-label="Session ID"
            maxLength={128}
          />
          <input
            required
            type="password"
            autoComplete="new-password"
            value={token}
            onChange={(e) => T(e.target.value)}
            placeholder={s.tool === "扣子" ? "Access Token" : "API Key"}
            aria-label="API key"
            maxLength={4096}
          />
          <button
            className="btn"
            disabled={!!busy || !token.trim() || !id.trim()}
          >
            {t("验证并添加", "Verify & add")}
          </button>
        </div>
      </form>
    );
  const compat = group(s) === "compat";
  const tip =
    tips()[s.tool] ||
    (compat
      ? t(
          "仅尝试 OpenClaw 格式的本地 sessions JSONL。",
          "Only tries local OpenClaw-compatible sessions JSONL.",
        )
      : "");
  return tip ? (
    <p className="ltHint msTip">
      {compat &&
        t(
          "实验性适配，版本兼容性待验证。",
          "Experimental. Compatibility may vary. ",
        )}
      {tip}
    </p>
  ) : null;
}
export function SourceDetail({ p, selected, busy, run }) {
  if (p.count != null)
    return (
      <small>
        {p.count}
        {tr(" 个会话")}
      </small>
    );
  if (!selected)
    return (
      <button
        type="button"
        className="ltLink"
        disabled={!!busy}
        onClick={(e) => {
          e.preventDefault();
          run("disconnectSource", { id: p.id });
        }}
      >
        {t("移除", "Remove")}
      </button>
    );
  return (
    <small>
      {p.status ? tr(p.status) : t("等待新问答", "Waiting for messages")}
    </small>
  );
}

export function BrowserPair({ state, run, busy, space, tool }) {
  const [code, show] = useState("");
  const [manage, setManage] = useState(false);
  const paired = state.browserPaired;
  const windows = !!window.pengtouDesktop?.windows;
  const items = state.sources.find((row) => row.tool === tool)?.projects || [];
  const installing = !paired || manage;
  useEffect(() => {
    if (!state.browserCodePending) {
      show("");
      if (paired) setManage(false);
    }
  }, [state.browserCodePending, paired]);
  async function pair(action) {
    const result = await run("browserPair", { action });
    if (result) show(result.code || "");
  }
  return (
    <section className="ltCard webPair">
      <div className="ltRow">
        <h3>
          {tool
            ? tool + t(" 网页版", " Web")
            : t("连接浏览器", "Browser connection")}
        </h3>
        <span className="pairState" data-on={!!paired}>
          {paired
            ? t("本空间已配对", "Space paired")
            : t("待配对", "Not paired")}
        </span>
        {paired && (
          <button
            className="ltLink"
            disabled={!!busy}
            onClick={() => setManage(!manage)}
          >
            {manage
              ? t("收起设置", "Hide settings")
              : t("安装或更换浏览器", "Install or change browser")}
          </button>
        )}
      </div>
      {installing && (
        <>
          <div className="webStep">
            <b>{t("在 Chrome 加载插件", "Load the extension in Chrome")}</b>
            <p>
              {t(
                "客户端已包含插件文件。点击「定位插件文件夹」，找到「碰头 AI 网页插件」。",
                "The extension is included. Click Show extension folder to locate the Pengtou extension.",
              )}
            </p>
            <p>
              {t(
                "打开 Chrome 扩展程序页，开启右上角的「开发者模式」，点击「加载未打包的扩展程序」，选择整个插件文件夹。",
                "Open Chrome Extensions, enable Developer mode at the top right, then click Load unpacked and select the entire extension folder.",
              )}
            </p>
            <div className="webActions">
              <button
                type="button"
                className="btn"
                disabled={!!busy}
                onClick={() => run("browserPair", { action: "show" })}
              >
                {t("定位插件文件夹", "Show extension folder")}
              </button>
              <button
                type="button"
                className="btn"
                disabled={!!busy}
                onClick={() => run("browserPair", { action: "extensions" })}
              >
                {t("打开 Chrome 扩展程序页", "Open Chrome Extensions")}
              </button>
            </div>
            <p>
              {windows ? (
                t(
                  "如需选择个人资料，请选好后重试。也可点击 Chrome 右上角 ⋮ → 扩展程序 → 管理扩展程序。",
                  "If prompted, choose a Chrome profile and retry. You can also use Chrome’s ⋮ menu → Extensions → Manage extensions.",
                )
              ) : (
                <>
                  {t("如未打开，可在 Chrome 地址栏输入 ", "If it doesn’t open, enter this in Chrome’s address bar ")}
                  <code>chrome://extensions/</code>
                </>
              )}
            </p>
          </div>
          <div className="webStep">
            <b>{t("配对当前空间", "Pair this space")}</b>
            <p>
              {t(
                "生成配对码，点击 Chrome 工具栏的扩展程序图标，打开「碰头 AI · 网页对话」，输入配对码并点「配对」。",
                "Generate a code. In Chrome’s Extensions menu open Pengtou AI, enter the code and click Pair.",
              )}
            </p>
            {paired && (
              <p>
                {t(
                  "重新配对会替换本空间原有的浏览器连接。",
                  "Pairing again replaces the previous browser for this space.",
                )}
              </p>
            )}
            <div className="webActions">
              <button
                className="btn"
                disabled={!!busy}
                onClick={() => pair("issue")}
              >
                {code
                  ? t("重新生成", "Generate again")
                  : t("生成配对码", "Get pairing code")}
              </button>
              {code && (
                <div className="webCode">
                  <strong>{code}</strong>
                  {t("10 分钟内有效 · 仅用一次", "One use · 10 minutes")}
                </div>
              )}
              {(paired || code) && (
                <button
                  className="ltLink"
                  disabled={!!busy}
                  onClick={() => pair("revoke")}
                >
                  {paired
                    ? t("断开连接", "Disconnect")
                    : t("作废配对码", "Cancel code")}
                </button>
              )}
            </div>
          </div>
        </>
      )}
      <div className="webStep">
        <b>
          {t("选择对话，导入到 ", "Import conversations to ")}
          {space}
        </b>
        <p>
          {t("刷新已打开的 ", "Refresh the ")}
          {tool || "AI"}
          {t(
            " 网页，核对登录账号。打开历史对话，在插件中确认目标空间，勾选对话后点击「导入所选对话」。",
            " page and verify your account. Open a chat, check the destination in the extension, select chats and click Import.",
          )}
        </p>
        <p>
          {t(
            "勾选「持续同步所选对话」后，停留在对话页或重新打开时会同步新增问答。仅导入已加载的文字摘录。",
            "Enable continuous sync for selected chats to collect new answers when open or revisited. Only loaded text excerpts are imported.",
          )}
        </p>
        {state.paused && (
          <div className="webActions">
            <span className="ltWarn">
              {t(
                "索引已暂停，请先恢复再导入。",
                "Resume indexing before importing.",
              )}
            </span>
            <button
              className="btn"
              disabled={!!busy}
              onClick={() => run("pause", { paused: false })}
            >
              {tr("恢复索引")}
            </button>
          </div>
        )}
      </div>
      {tool && (
        <div className="webReceipt" role="status">
          <div className="ltRow">
            <b>
              {items.length
                ? t("已导入对话", "Imported conversations")
                : t("等待从插件导入", "Waiting for import")}
            </b>
            <button
              className="ltLink"
              disabled={!!busy}
              onClick={() => run("status")}
            >
              {tr("刷新")}
            </button>
          </div>
          {items.map((p) => (
            <div key={p.id}>
              <span>{p.cwd}</span>
              <small>{p.status}</small>
            </div>
          ))}
        </div>
      )}
      {!tool && (
        <p className="ltHint">
          {t(
            "断开连接保留记忆。取消勾选并保存可移除对应对话及同步授权。",
            "Disconnecting keeps memories. Deselect and save to remove a chat and revoke sync.",
          )}
        </p>
      )}
    </section>
  );
}
