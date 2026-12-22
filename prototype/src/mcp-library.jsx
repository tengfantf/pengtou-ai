import { flushSync } from "react-dom";
import { CustomMcp } from "./customMcp";
import {
  AuthorizePlugin,
  directAuthorization,
  permissionScope,
} from "./pluginAccess";
import { TwinAttribution, useSharedTwins, linkStatus } from "./resourceTwins";
import { CodexPlugins, codexRows, canSelect } from "./codexPlugins";
import { PluginPicker } from "./pluginPicker";
import { connectorInfo, groupPlugins, pluginKey } from "./connectorInfo";
import { useState, useEffect, useLayoutEffect } from "react";
import {
  Plus,
  Plug,
  Puzzle,
  RefreshCw,
  Link2,
  ShieldCheck,
  Search,
  Trash2,
} from "lucide-react";
import { useSetupSave } from "./setupSave";
import { ResourceRow, ResourceTable } from "./resourceList";
import { ExportToLibrary, SaveCopy, libraryPage } from "./exports";
import { api } from "./drivers";
import { tr, locale } from "./language";
import { Modal, t } from "./workbench";

const call = async (identity, op = "list", params = {}) =>
  (
    await api("team", {
      space: identity.v.space,
      shared: !!identity.shared,
      action: "accounts",
      command: "skill_tools_" + op,
      ...params,
    })
  ).result;
const clients = {
  codex: "Codex",
  claude: "Claude Code",
  workbuddy: "WorkBuddy",
  ...(!window.pengtouDesktop?.windows && {doubao: "豆包工作"}),
  cursor: "Cursor",
  gemini: "Gemini CLI",
  qwen: "Qwen Code",
  codebuddy: "CodeBuddy",
  kiro: "Kiro",
  copilot: "GitHub Copilot",
  antigravity: "Antigravity",
};
const statusLabels = () => ({
  cached: t("仅本机缓存", "Cached only"),
  missing: t("未配置", "Missing"),
  inactive: t("同步已暂停", "Sync paused"),
  invalid: t("配置异常", "Check config"),
  configured: t("已配置", "Configured"),
  disabled: t("已禁用", "Disabled"),
  approve: t("配置免审批", "Pre-approved by config"),
  deny: t("配置拒绝", "Denied by config"),
  prompt: t("需逐次确认", "Approval needed"),
  oauth: t("OAuth 已登录", "OAuth signed in"),
  bearer_token: t("已配置令牌", "Token configured"),
  unknown: t("授权未核验", "Auth unverified"),
  unsupported: t("未提供授权状态", "Auth unavailable"),
  not_logged_in: t("未登录", "Signed out"),
});
const blocked = (x) =>
  ["cached", "missing", "inactive", "invalid", "disabled", "deny"].includes(
    x.policy,
  ) || x.auth === "not_logged_in";
function Status({ x }) {
  const labels = statusLabels();
  return (
    <span className="mcStatus">
      <span className={blocked(x) ? "mcWarn" : "mcGood"}>
        {labels[x.policy]}
      </span>
      {!["disabled", "missing", "inactive", "deny", "invalid"].includes(
        x.policy,
      ) && <small>{labels[x.auth]}</small>}
    </span>
  );
}
const slug = (x) =>
  (x.client === "custom" ? t("自定义", "Custom") : clients[x.client]) +
  " · " +
  (x.policy === "cached"
    ? t("本机缓存", "Cached")
    : x.server + (x.tool ? " / " + x.tool : ""));
function ConnectorType() {
  return (
    <span className="mcPluginType">
      <Plug size={14} aria-hidden="true" />
      {t("插件类型 · 连接器（MCP）", "Plugin type · Connector (MCP)")}
    </span>
  );
}

const blank = { client: "codex", server: "", tool: "", label: "" };
function Register({ identity, dismiss, connected, ...props }) {
  const [legacy, showLegacy] = useState(false);
  if (legacy) return <SourceRegistration {...props} dismiss={dismiss} />;
  return <CustomMcp identity={identity} cancel={dismiss} done={connected} legacy={() => showLegacy(true)}>
    {props.children}
  </CustomMcp>;
}
function SourceRegistration({ dismiss, busy, error, save, children }) {
  const [draft, set] = useState(blank);
  const field = (k) => ({
    value: draft[k],
    onChange: (e) => set({ ...draft, [k]: e.target.value }),
  });
  return (
    <Modal title={t("登记插件", "Register plugin")} close={dismiss} busy={busy}>
      <form
        className="mcForm"
        onSubmit={(e) => {
          e.preventDefault();
          save({
            ...draft,
            server: draft.server.trim(),
            tool: draft.tool.trim(),
            label:
              draft.label.trim() || draft.tool.trim() || draft.server.trim(),
          });
        }}
      >
        <ConnectorType />
        {children}
        <p>
          {t(
            "只检查本机用户级配置。请勿填写密钥、网址或启动命令。",
            "Checks user-level settings only. Leave out keys, URLs and commands.",
          )}
        </p>
        <label>
          {t("来源软件", "Source")}
          <select {...field("client")}>
            {Object.entries(clients).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("MCP 服务标识", "MCP server ID")}
          <input
            required
            maxLength={128}
            autoFocus
            placeholder="github"
            {...field("server")}
          />
        </label>
        <label>
          {t(
            "操作标识 · 留空表示整个服务",
            "Action ID · leave empty for the server",
          )}
          <input maxLength={128} placeholder="list_issues" {...field("tool")} />
        </label>
        <label>
          {t("显示名称（可选）", "Display name (optional)")}
          <input
            maxLength={80}
            placeholder={t("查看项目问题", "List project issues")}
            {...field("label")}
          />
        </label>
        {error}
        <footer>
          <button
            type="button"
            className="btn"
            onClick={dismiss}
            disabled={busy}
          >
            {tr("取消")}
          </button>
          <button className="btn primary" disabled={busy}>
            {t("登记并检查", "Save and check")}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
export function ToolImport({ identity, selection, setupDraft, busy }) {
  const [rows, setRows] = useState(setupDraft.list.rows ?? null);
  const [auth, authorize] = useState(null);
  const [ids, choose] = useState(setupDraft?.initial ?? []);
  const [query, search] = useState("");
  const [error, report] = useState("");
  const [revision, refresh] = useState(0);
  const app = selection.tool;
  const doubao = app === "豆包工作";
  const withNative = app === "Codex" || doubao;
  const excluded = setupDraft.disabledActions;
  const scope = !!identity.shared;
  const isExcluded = (x) =>
    excluded?.current.some(
      ([shared, client, server, action]) =>
        shared === scope &&
        client === x.client &&
        server === x.server &&
        action === x.tool,
    );
  function updateAccess(next) {
    if (excluded) {
      const granted = rows.filter((x) => x.authorized);
      excluded.current = excluded.current.filter(
        ([shared, client, server, action]) =>
          shared !== scope ||
          !granted.some(
            (x) =>
              client === x.client && server === x.server && action === x.tool,
          ),
      );
      for (const row of granted)
        if (!next.includes(row.key))
          excluded.current.push([scope, row.client, row.server, row.tool]);
    }
    choose(next);
  }
  useLayoutEffect(() => {
    if (rows && !error) setupDraft.list.rows = rows;
  }, [rows, error, setupDraft]);
  useEffect(() => {
    if (!revision && setupDraft.list.rows) return;
    let live = true;
    setRows(null);
    report("");
    Promise.all([
      !revision && setupDraft.preload
        ? setupDraft.preload("plugins")
        : call(identity, "discover", { app }),
      !revision && setupDraft.grants
        ? setupDraft.grants
        : api("plugin", { ...permissionScope(identity), action: "available" }),
    ])
      .then(([listing, { grants }]) => {
        if (!live) return;
        const byPlugin = new Map(grants.map((g) => [pluginKey(g), g]));
        const choices = withNative ? codexRows(listing, byPlugin) : listing.choices
          .filter((row) =>
            directAuthorization(row, byPlugin.get(pluginKey(row))),
          )
          .map((row) => {
            const grant = byPlugin.get(pluginKey(row));
            const authorized =
              !!grant && !grant.expired && grant.actions.includes(row.tool);
            return {
              ...row,
              registered: row.existing,
              existing: authorized && !excluded,
              authorized,
            };
          });
        setRows(choices);
        const available = choices.filter((x) => !x.existing).map((x) => x.key);
        const first = !setupDraft.list.rows && !setupDraft.initial;
        if (withNative) {
          choose((old) => choices.filter((x) =>
            x.authorized ? !isExcluded(x) : canSelect(x) && old.includes(x.key)
          ).map((x) => x.key));
          return;
        }
        choose((old) =>
          first
            ? setupDraft.existing
              ? choices
                  .filter((x) => x.authorized && !isExcluded(x))
                  .map((x) => x.key)
              : available
            : old.filter((id) => available.includes(id)),
        );
      })
      .catch((e) => {
        if (live) {
          report(e.message);
          setRows([]);
        }
      });
    return () => {
      live = false;
    };
  }, [app, identity.v.space, selection.stamp, revision]);

  async function save() {
    try {
      const { grants } = await api("plugin", {
        ...permissionScope(identity),
        action: "available",
      });
      const groups = groupPlugins(
        rows.filter((x) => !x.authorized && ids.includes(x.key)),
      );
      for (const [i, group] of groups.entries()) {
        const current = grants.find(
          (g) => pluginKey(g) === pluginKey(group.entries[0]),
        );
        if (!directAuthorization(group.entries[0], current)) {
          report(
            t(
              "插件授权已变化，请重新检测。",
              "Plugin access changed. Scan again.",
            ),
          );
          return false;
        }
        const answer = await new Promise((resolve) =>
          authorize({
            group,
            current,
            resolve,
            progress: i + 1 + " / " + groups.length,
          }),
        );
        authorize(null);
        if (answer === false) return false;
        const keys = new Set(group.entries.map((x) => x.key));
        // Persist the grant and remove this draft before the wizard can unmount the editor.
        flushSync(() => {
          if (answer)
            setRows((old) =>
              old.flatMap((x) => {
                if (withNative && keys.has(x.key)) {
                  return codexRows({ choices: [x] }, new Map([[pluginKey(x), answer]]));
                }
                return keys.has(x.key)
                  ? { ...x, existing: !excluded, authorized: true }
                  : x;
              }),
            );
          if (answer && withNative) {
            const service = group.entries.find((x) => !x.tool);
            if (service) choose((old) => [...old.filter((id) => id !== service.key),
              ...answer.actions.map((tool) => service.server + "/" + tool)]);
          }
          if (!answer || !excluded)
            choose((old) => old.filter((id) => !keys.has(id)));
          if (answer && excluded)
            excluded.current = excluded.current.filter(
              ([shared, client, server, operation]) =>
                shared !== scope ||
                !group.entries.some(
                  (x) =>
                    x.client === client &&
                    x.server === server &&
                    (x.tool === operation || (withNative && !x.tool && answer.actions.includes(operation))),
                ),
            );
        });
      }
      report("");
      return true;
    } catch (e) {
      report(e.message);
      return false;
    }
  }
  useSetupSave(
    setupDraft,
    rows === null
      ? "busy"
      : rows.some((x) => !x.authorized && ids.includes(x.key))
        ? "pending"
        : "",
    save,
    excluded && rows ? ids : ids.length ? ids : null,
  );
  return (
    <>
      <div className="ltTitle">
        {auth && (
          <AuthorizePlugin
            key={auth.group.key}
            identity={identity}
            {...auth}
            done={auth.resolve}
            cancel={() => auth.resolve(false)}
          />
        )}
        <div className="mcPluginHeading">
          <h2>{t("选择插件", "Choose plugins")}</h2>
          {!withNative && <ConnectorType />}
        </div>
        <button
          className="btn"
          disabled={!!busy || !rows}
          onClick={() => refresh(revision + 1)}
        >
          <RefreshCw size={15} />
          {tr("重新检测")}
        </button>
      </div>
      <p className="ltHint">
        {app} ·{" "}
        {doubao ? t(
          "原生插件仅展示。带有兼容 HTTPS MCP 服务的插件可单独授权，豆包登录和密钥不会转移。也可以将含 plugin.json 和 mcp.json 的插件文件夹放入 ~/Doubao/plugins/ 后重新检测。",
          "Native plugins are listed only. Authorize compatible HTTPS MCP services separately. Sign-ins and keys do not transfer. You can also place a plugin folder containing plugin.json and mcp.json in ~/Doubao/plugins/ and scan again."
        ) : withNative ? t(
          "原生插件仅展示，不继承 Codex 登录。MCP 按导入位置单独授权，继续时逐项确认。取消勾选只影响当前分身。",
          "Access applies to this destination. Native plugins are listed only. Codex sign-ins do not transfer. Confirm selected MCP services individually. Deselection affects this twin only.",
        ) : t(
          "同一插件可接入多个账号。展开选择操作，继续后为当前账号单独授权。",
          "Each account can connect the same plugin. Expand to choose actions, then authorize this account separately.",
        )}
      </p>
      {error ? (
        <div className="ltWarn" role="alert">
          {error}
        </div>
      ) : !rows ? (
        <p className="ltHint">
          {t("正在读取本机配置…", "Reading local settings…")}
        </p>
      ) : !rows.length ? (
        <p className="ltHint">
          {doubao ? t("未发现已安装的豆包工作插件或兼容的 MCP 服务。", "No installed Doubao Work plugins or compatible MCP services found.") : withNative ? t("未发现 Codex 原生插件或 MCP 服务。", "No Codex plugins or MCP services found.") : t(
            "未检测到可直接授权的插件。",
            "No plugins with direct sign-in found.",
          )}
        </p>
      ) : (
        <section className="ltCard setupTools">
          {!withNative && <div className="ltRow">
            <b>
              {t(
                "共 " + groupPlugins(rows).length + " 个插件",
                groupPlugins(rows).length + " plugins",
              )}
            </b>
            <input
              type="search"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder={t(
                "搜索插件、用途或标识",
                "Search plugins, actions or IDs",
              )}
            />
          </div>}
          {excluded && !withNative && (
            <p className="ltHint">
              {t(
                "已授权的操作无需重复授权。取消勾选只影响当前分身，保存修改后生效。",
                "Authorized actions need no new sign-in. Deselecting applies only to this twin after saving.",
              )}
            </p>
          )}
          {withNative ? <CodexPlugins app={app} rows={rows} selected={ids} change={updateAccess} busy={busy} query={query} search={search} /> :
          <PluginPicker
            rows={rows}
            selected={ids}
            change={updateAccess}
            busy={busy}
            query={query}
          />}
        </section>
      )}
    </>
  );
}

export function ToolLibrary({ identity, go, state, overview }) {
  const linked = useSharedTwins(identity);
  const [data, set] = useState(null),
    [busy, B] = useState(false),
    [err, E] = useState(""),
    [modal, M] = useState(null),
    [query, Q] = useState(""),
    [filter, F] = useState("all");
  async function run(op, params = {}) {
    if (busy) return;
    B(true);
    E("");
    try {
      if (op === "verify") {
        M({
          type: "consent",
          profile: await api("codexIdentity", {
            forImport: true,
            shared: !!identity?.shared,
          }),
        });
        return;
      }
      let result = await call(identity, op, params);
      // Opening an overview never needs a fresh external plugin inventory.
      if (op === "list" && result.enabled && !overview) {
        set(result);
        result = await call(identity, "sync");
      }
      set(result);
      M(null);
    } catch (e) {
      if (op === "sync" || op === "list") {
        try {
          set(await call(identity));
        } catch {
          set(null);
        }
      }
      E(e.message);
    } finally {
      B(false);
    }
  }
  useEffect(() => {
    run("list");
  }, []);
  const dismiss = () => {
    E("");
    M(null);
  };
  const error = err && (
    <div className="ltWarn" role="alert">
      {tr(err)}
    </div>
  );
  const [grants, setGrants] = useState([]);
  useEffect(() => {
    if (!data) return;
    let live = true;
    let timer;
    const refresh = () => api("plugin", { ...permissionScope(identity), action: "available" })
      .then((result) => {
        if (!live) return;
        setGrants(result.grants || []);
        if (result.grants?.some(g => g.retrying)) timer=setTimeout(refresh, 46000);
      })
      .catch((e) => {
        if (live) E(e.message);
      });
    refresh();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [identity.v.space, identity.shared, data]);
  const entries = data?.entries || [],
    enabled = data?.enabled;
  const filters = [
    ["all", t("全部", "All")],
    ["issue", t("待处理", "Needs attention")],
    ["linked", t("已关联 Skill", "Linked")],
  ];
  const authorized = (x) =>
    grants.some(
      (g) =>
        pluginKey(g) === pluginKey(x) &&
        !g.expired &&
        (!x.tool || g.actions.includes(x.tool)),
    );
  // Mirror twin_tasks.catalog: an authorized operation can be excluded for
  // individual twins. Manual one-off invocations do not establish ownership.
  function attribution(rows, compact = false) {
    const shared = !!identity.shared;
    const twins = shared ? linked : state?.twins?.items;
    const grant = grants.find((g) => !g.expired && pluginKey(g) === pluginKey(rows[0]));
    const actions = grant?.actions.filter((name) => rows.some((r) => !r.tool || r.tool === name)) || [];
    const { client, server } = rows[0];
    const people = (twins || []).filter((p) => {
      const app = clients[client];
      const included = client !== "custom" && (shared ? p.apps.includes(app)
        : !p.imports || p.imports.some((x) => !x.shared && x.tool === app));
      return (app || client === "custom") && actions.some((name) =>
        (included || (!shared && p.manualPlugins?.some(x =>
          rows.some(row => row.id === x.id) && (!x.tool || x.tool === name)))) &&
        !p.disabledActions?.some(([scope, c, s, op]) =>
          scope === shared && c === client && s === server && op === name));
    });
    return <TwinAttribution label={!compact && t("可自动调用的分身", "Twins with automatic access")}
      people={people} fallback={linkStatus(twins)} />;
  }
  const items = entries.filter(
    (x) =>
      (filter === "all" ||
        (filter === "issue" ? !authorized(x) : x.skills.length)) &&
      [x.label, slug(x), x.tool, ...connectorInfo(x), ...x.skills]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const [approved, setApproved] = useState(null);
  const [refreshInbox, refreshApprovals] = useState(false);
  const [approvalError, setApprovalError] = useState("");
  useEffect(() => {
    if (!overview || !identity.shared || !data) return;
    let live = true;
    libraryPage({ kind: "tool", fresh: refreshInbox, shared: true, space: identity.v.space, offset: 0,
      live: () => live, size: Infinity, load: () => ({ total: 0, items: [] }) }).then(result => {
      if (!live) return;
      setApproved(result.items);
      setApprovalError(result.warning);
    });
    return () => { live = false; };
  }, [overview, identity.shared, identity.v.space, data]);
  if (overview) {
    const groups = groupPlugins([...entries, ...(approved || [])]);
    return <>
      {error}
      {approvalError && <p className="ltWarn" role="alert">{approvalError}</p>}
      {busy && !data ? <p role="status">{tr("正在加载…")}</p> :
        <ResourceTable total={groups.length} pending={identity.shared && data && !approved} heading={t("插件内容", "Plugin")}
          count={t(`共 ${groups.length} 个插件`, `${groups.length} ${groups.length === 1 ? "plugin" : "plugins"}`)}
          owner={t("关联分身", "Linked twins")} empty={t("暂无插件", "No plugins yet")}
          refresh={identity.shared ? () => { refreshApprovals(true); run("list"); } : undefined}>
          {groups.map(group => {
            const saved = group.entries.filter(row => !row.approval);
            const labels = [...new Set(group.entries.map(row => row.label || row.tool)
              .filter(label => label && label !== group.name))];
            const summary = group.cached || !labels.length ? group.summary
              : labels.slice(0, 3).join(t("、", ", ")) + (labels.length > 3 ? "…" : "");
            return <ResourceRow key={group.key} title={group.name} body={summary}
              attribution={saved.length ? attribution(saved, true) : null}
              missing={t("未授权", "Not authorized")}>
              {group.entries.map(row => <div className="memoryActions" key={row.id}>
                <span>{row.label || row.tool || row.server}</span>
                {row.approval
                  ? <SaveCopy kind="tool" copy={row.approval} reload={() => run("list")} />
                  : <>
                    {attribution([row])}
                    {row.client !== "custom" && <ExportToLibrary identity={identity} go={go} kind="tool" item={row} />}
                  </>}
              </div>)}
            </ResourceRow>;
          })}
        </ResourceTable>}
    </>;
  }
  const company = identity.current.company || tr("个人空间");
  return (
    <div className="mc">
      <div className="ltTitle">
        <div>
          <small>
            {company} · {identity.current.name}
          </small>
          <div className="mcPluginHeading">
            <h2>
              {identity.shared
                ? t("插件管理", "Manage plugins")
                : t("插件", "Plugins")}
            </h2>
            <ConnectorType />
          </div>
        </div>
        <div className="mcButtons">
          <button className="btn" disabled={busy} onClick={() => run("list")}>
            <RefreshCw size={15} />
            {busy ? t("检查中…", "Checking…") : tr("刷新")}
          </button>
          <button
            className="btn primary mcAdd"
            disabled={busy}
            onClick={() => {
              E("");
              M({ type: "add" });
            }}
          >
            <Plus size={16} />
            {t("添加插件", "Add plugin")}
          </button>
        </div>
      </div>
      <section className="ltCard mcSync">
        <span className="mcGlyph">
          <Plug size={23} />
        </span>
        <div className="mcGrow">
          <strong>{t("Codex 插件同步", "Codex plugin sync")}</strong>
          <p>
            {enabled
              ? data.synced
                ? t("最近读取", "Last read") +
                  " · " +
                  new Date(data.stamp * 1000).toLocaleString(locale)
                : t(
                    "等待重新核验账号和配置",
                    "Waiting for account and config checks",
                  )
              : t(
                  "从当前 Codex 账号读取 MCP 服务、授权状态和已声明的操作。",
                  "Read MCP servers, sign-in status and declared actions from Codex.",
                )}
          </p>
        </div>
        <button
          disabled={busy}
          className="btn mcConnect"
          onClick={() => (enabled ? M({ type: "disable" }) : run("verify"))}
        >
          {enabled
            ? t("停止同步", "Stop sync")
            : t("连接 Codex", "Connect Codex")}
        </button>
      </section>
      {!modal && error}
      <div className="mcNav">
        <div className="imTabs">
          {filters.map(([k, label]) => (
            <button key={k} aria-pressed={filter === k} onClick={() => F(k)}>
              {label}
            </button>
          ))}
        </div>
        <label className="mcSearch">
          <Search size={15} />
          <input
            placeholder={t(
              "搜索插件、服务或 Skill",
              "Search plugins, servers or skills",
            )}
            value={query}
            onChange={(e) => Q(e.target.value)}
          />
        </label>
      </div>
      <section className="ltCard mcRows">
        {!!items.length && (
          <PluginPicker
            rows={items}
            attribution={attribution}
            clients={clients}
            access={(group) => {
              const g = grants.find((x) => pluginKey(x) === group.key);
              const full = groupPlugins(
                entries.filter((x) => pluginKey(x) === group.key),
              )[0];
              const enabled = g && !g.expired;
              return (
                <div className="pgGrant">
                  {g && (
                    <small title={g.endpoint}>
                      {enabled
                        ? t("已授权", "Authorized")
                        : g.retrying ? t("等待续期", "Renewal pending") : t("已过期", "Expired")}{" "}
                      · {g.actions.length}
                    </small>
                  )}
                  <button
                    className="ltLink"
                    disabled={busy}
                    onClick={() =>
                      M({ type: "authorize", group: full, current: g })
                    }
                  >
                    {enabled || g?.retrying ? t("管理授权", "Manage access") : g ? t("重新授权", "Reauthorize") : t("授权", "Authorize")}
                  </button>
                  {g && (
                    <button
                      className="ltLink"
                      disabled={busy}
                      onClick={() => M({ type: "revoke", group, current: g })}
                    >
                      {t("解除授权", "Revoke")}
                    </button>
                  )}
                </div>
              );
            }}
            renderEntry={(x) => (
              <div key={x.id} className="mcLine">
                <span className="mcGlyph">
                  {x.tool ? <Puzzle size={18} /> : <Plug size={18} />}
                </span>
                <div className="mcGrow">
                  <strong>{x.label}</strong>
                  {attribution([x])}
                  <p>{connectorInfo(x).join(" · ")}</p>
                  <p>
                    {slug(x)} ·{" "}
                    {x.origin === "manual"
                      ? t("手动登记", "Manual")
                      : x.origin === "import"
                        ? t("导入", "Imported")
                        : t("同步", "Synced")}
                  </p>
                  {x.skills.length > 0 && (
                    <small>
                      {t("依赖此插件的 Skill", "Used by")} ·{" "}
                      {x.skills.join("、")}
                    </small>
                  )}
                </div>
                {authorized(x) ? (
                  <span className="mcGood">{t("已授权", "Authorized")}</span>
                ) : (
                  <span className="mcStatus">
                    {grants.some(g=>g.retrying && pluginKey(g)===pluginKey(x)) ? t("等待续期","Renewal pending") : t("待授权", "Authorization needed")}
                    <small>
                      {x.client === "custom" ? x.endpoint : t("原软件", "Source") + " · " + statusLabels()[x.policy]}
                    </small>
                  </span>
                )}
                {x.client !== "custom" && <ExportToLibrary
                  identity={identity}
                  go={go}
                  kind="tool"
                  item={x}
                />}
                {x.origin !== "codex" && (
                  <button
                    className="mcRemove"
                    disabled={busy}
                    aria-label={t("移除登记", "Remove entry") + " " + x.label}
                    onClick={() => M({ type: "delete", item: x })}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            )}
          />
        )}
        {!items.length && (
          <div className="mcEmpty">
            <Puzzle size={32} />
            <h3>
              {busy
                ? t("正在读取插件…", "Reading plugins…")
                : entries.length
                  ? t("没有符合条件的插件", "No matching plugins")
                  : enabled
                    ? t("未发现可同步的插件", "No plugins found to sync")
                    : t("还没有登记插件", "No plugins yet")}
            </h3>
            <p>
              {entries.length
                ? t(
                    "可以更换筛选条件或搜索词。",
                    "Try another filter or search.",
                  )
                : t(
                    "登记插件后，在技能库的「插件依赖」中选择它。",
                    "Register a plugin, then select it under Plugin dependencies in Skills.",
                  )}
            </p>
            <button className="ltLink" onClick={() => go(12)}>
              {t("前往技能库", "Open skills")} →
            </button>
          </div>
        )}
      </section>
      <p className="mcTip">
        <ShieldCheck size={16} />
        {t(
          "同一插件可由多个账号分别同步和授权。原软件的登录状态仅供参考。此处的更改只影响当前导入位置。",
          "Accounts can sync and authorize the same plugin independently. Source sign-in is separate. Changes apply only to this destination.",
        )}
      </p>
      {modal?.type === "authorize" && (
        <AuthorizePlugin
          identity={identity}
          group={modal.group}
          current={modal.current}
          registered
          done={() => {
            dismiss();
            run("list");
          }}
          cancel={dismiss}
        />
      )}
      {modal?.type === "revoke" && (
        <Modal
          title={t("解除插件授权", "Revoke plugin access")}
          close={dismiss}
          busy={busy}
        >
          <p>
            {modal.group.name} · {modal.current.endpoint}
          </p>
          <p>
            {t(
              "仅移除当前导入位置的调用权限和本机凭证，其他账号不受影响。服务商侧的授权请在原服务管理。",
              "Only this destination loses access and local credentials. Other accounts are unaffected. Manage provider permissions at the service.",
            )}
          </p>
          {error}
          <footer>
            <button className="btn" disabled={busy} onClick={dismiss}>
              {tr("取消")}
            </button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                const { tag, client, server } = modal.current;
                B(true);
                try {
                  await api("plugin", {
                    ...permissionScope(identity),
                    action: "revoke",
                    tag,
                    client,
                    server,
                    confirmed: true,
                  });
                  setGrants((old) => old.filter((x) => x.tag !== tag));
                  dismiss();
                } catch (e) {
                  E(e.message);
                } finally {
                  B(false);
                }
              }}
            >
              {t("解除授权", "Revoke")}
            </button>
          </footer>
        </Modal>
      )}
      {modal?.type === "add" && (
        <Register {...{ identity, dismiss, busy, error }} save={(x) => run("save", x)}
          connected={() => { dismiss(); Q(""); F("all"); run("list"); }} />
      )}
      {modal?.type === "consent" && (
        <Modal
          title={t("同步 Codex 插件", "Sync Codex plugins")}
          close={dismiss}
          busy={busy}
        >
          <div className="mcForm">
            <strong>{modal.profile.label}</strong>
            <p>
              {company} · {identity.current.name}
            </p>
            <p>
              {t(
                "开启后，每次打开或刷新插件时核验此账号，读取本机 Codex 用户配置和 MCP 登录状态。Codex 可能联网检查授权。",
                "Opening or refreshing Plugins will check this account and read local Codex settings and MCP sign-in status. Codex may check authorization online.",
              )}
            </p>
            <p>
              {t(
                "MCP 配置可能由本机不同 Codex 账号共用。仅保存服务与操作标识，未列出具体操作时仅登记服务。",
                "Codex accounts may share device settings. Only server and action IDs are imported. Servers without named actions appear as one entry.",
              )}
            </p>
            {error}
            <footer>
              <button className="btn" disabled={busy} onClick={dismiss}>
                {tr("取消")}
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run("sync", { owner: modal.profile.id, confirmed: true })
                }
              >
                {t("开启同步", "Enable sync")}
              </button>
            </footer>
          </div>
        </Modal>
      )}
      {modal?.type === "disable" && (
        <Modal
          title={t("停止 Codex 插件同步？", "Stop Codex sync?")}
          close={dismiss}
          busy={busy}
        >
          <p>
            {t(
              "移除未被引用的同步条目。已关联的条目将标记为暂停，保留 Skill 依赖和手动登记。",
              "Unlinked imports will be removed. Linked imports will be paused. Manual entries stay.",
            )}
          </p>
          {error}
          <footer>
            <button className="btn" onClick={dismiss}>
              {tr("取消")}
            </button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => run("disable")}
            >
              {t("停止同步", "Stop sync")}
            </button>
          </footer>
        </Modal>
      )}
      {modal?.type === "delete" && (
        <Modal
          title={t("移除插件登记", "Remove entry")}
          close={dismiss}
          busy={busy}
        >
          <strong>{modal.item.label}</strong>
          <p>
            {modal.item.skills.length
              ? t("请先解除 Skill 依赖", "Unlink these skills first") +
                " · " +
                modal.item.skills.join("、")
              : t(
                  "移除后将解除此插件在碰头 AI 的本机授权，保留原软件的 MCP 配置。",
                  "Removing this entry revokes local access to this plugin and keeps your source configuration.",
                )}
          </p>
          {error}
          <footer>
            <button className="btn" onClick={dismiss}>
              {tr("取消")}
            </button>
            {!modal.item.skills.length && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => run("delete", { id: modal.item.id })}
              >
                {t("确认移除", "Remove")}
              </button>
            )}
          </footer>
        </Modal>
      )}
    </div>
  );
}
export const skillKey = (section, x) =>
  JSON.stringify([section, x.id || x.sid, x.name]);
export function Dependencies({ identity, section, x, go, library, update }) {
  const key = skillKey(section, x),
    linked = library?.links?.[key] || [];
  const [selection, S] = useState(null),
    [busy, B] = useState(false),
    [err, E] = useState("");
  const rows = library?.entries || [];
  const used = rows.filter((row) => linked.includes(row.id));
  const usedPlugins = new Set(used.map(pluginKey)).size;
  async function save() {
    B(true);
    try {
      update(
        await call(identity, "link", {
          skill: key,
          name: x.name,
          ids: selection,
        }),
      );
      S(null);
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  return (
    <div className="mcDeps">
      <button
        className="ltLink"
        onClick={() => {
          S(linked);
          E("");
        }}
      >
        <Link2 size={14} />
        {t("插件依赖", "Plugin dependencies")}
        {usedPlugins ? " · " + usedPlugins : ""}
      </button>
      {used.some(blocked) && (
        <small className="mcWarn">{t("待处理", "Needs attention")}</small>
      )}
      {selection && (
        <Modal
          title={t("插件依赖", "Plugin dependencies")}
          close={() => S(null)}
          busy={busy}
        >
          <div className="mcForm">
            <div className="mcPluginHeading">
              <strong>{x.name}</strong>
              <ConnectorType />
            </div>
            <p>
              {t(
                "勾选插件会选中已登记的全部操作，展开可单独调整。依赖关系随当前空间加密备份，不授予调用权限。",
                "Select a plugin for all registered actions, or expand to choose individual actions. These links are included in this space’s encrypted backups and grant no access.",
              )}
            </p>
            {!library ? (
              <p>
                {t("插件不可用，请重试。", "Plugins unavailable. Try again.")}
              </p>
            ) : (
              !rows.length && (
                <p>
                  {t(
                    "请先在「插件」中连接 Codex 或手动登记插件。",
                    "Connect Codex or register a plugin first.",
                  )}
                </p>
              )
            )}
            {!!rows.length && (
              <PluginPicker
                rows={rows}
                selected={selection}
                change={S}
                busy={busy}
                clients={clients}
                renderEntry={(row) => (
                  <label key={row.id} className="mcChoice">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={selection.includes(row.id)}
                      onChange={(e) =>
                        S(
                          e.target.checked
                            ? [...selection, row.id]
                            : selection.filter((i) => i !== row.id),
                        )
                      }
                    />
                    <span className="mcGrow">
                      {row.label}
                      <small>{connectorInfo(row)[1]}</small>
                      <small>{slug(row)}</small>
                    </span>
                    <Status x={row} />
                  </label>
                )}
              />
            )}
            {err && <div className="ltWarn">{tr(err)}</div>}
            <footer>
              <button className="ltLink" disabled={busy} onClick={() => go(11)}>
                {t("管理插件", "Manage plugins")}
              </button>
              {rows.length > 0 && (
                <button className="btn primary" disabled={busy} onClick={save}>
                  {t("保存依赖", "Save dependencies")}
                </button>
              )}
            </footer>
          </div>
        </Modal>
      )}
    </div>
  );
}
export const readLibrary = (identity) => call(identity);

// Custom servers connect with consent. Source registrations still require
// separate authorization. Only selected entry IDs are attached to the twin.
export function ManualPlugin({
  identity,
  plugins,
  setPlugins,
  busy,
  adding,
  close,
}) {
  const [entries, list] = useState([]);
  const [grants, update] = useState([]);
  const [auth, authorize] = useState(null);
  const [saving, save] = useState(false);
  const [error, report] = useState("");
  const active = adding || !!plugins.length;
  useEffect(() => {
    if (!active) return;
    let alive = true;
    report("");
    call(identity)
      .then((data) => {
        if (alive) list(data.entries);
      })
      .catch((e) => {
        if (alive) report(e.message);
      });
    api("plugin", { ...permissionScope(identity), action: "available" })
      .then((data) => {
        if (alive) update(data.grants);
      })
      .catch((e) => {
        if (alive) report(e.message);
      });
    return () => {
      alive = false;
    };
  }, [active, identity.v.space]);
  function choose(row) {
    if (!plugins.some((x) => x.id === row.id)) {
      const { id, client, server, tool, label } = row;
      setPlugins([...plugins, { id, client, server, tool, label }]);
    }
    report("");
    close();
  }
  async function register(fields) {
    if (saving) return;
    save(true);
    report("");
    try {
      const same = (x) =>
        x.client === fields.client &&
        x.server === fields.server &&
        x.tool === fields.tool;
      const found = entries.find(same);
      if (found) return choose(found);
      const data = await call(identity, "save", fields);
      list(data.entries);
      choose(data.entries.find(same));
    } catch (e) {
      report(e.message);
    } finally {
      save(false);
    }
  }
  const warning = error && (
    <p className="ltWarn" role="alert">
      {tr(error)}
    </p>
  );
  const available = entries.filter(
    (row) => !plugins.some((x) => x.id === row.id),
  );
  return (
    <>
      {adding && (
        <Register identity={identity} busy={saving} dismiss={close} error={warning} save={register}
          connected={({ grant, entry }) => {
            list(old => [...old, entry]);
            update(old => [...old, grant]);
            choose(entry);
          }}>
          {!!available.length && (
            <label>
              {t("选择已登记的插件", "Choose a registered plugin")}
              <select
                disabled={saving}
                value=""
                onChange={(e) =>
                  choose(available.find((x) => String(x.id) === e.target.value))
                }
              >
                <option value="" disabled>
                  {t(
                    "选择已有插件，或在下方新增",
                    "Select a plugin or register one below",
                  )}
                </option>
                {available.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.client === "custom" ? slug(x) : x.label + " · " + slug(x)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </Register>
      )}
      {!adding && warning}
      {plugins.map((row) => {
        const key = pluginKey(row);
        const grant = grants.find((x) => pluginKey(x) === key);
        const ok =
          grant &&
          !grant.expired &&
          (!row.tool || grant.actions.includes(row.tool));
        const group = groupPlugins(
          entries.filter((x) => pluginKey(x) === key),
        )[0];
        return (
          <div className="manualItem" key={row.id}>
            <span>
              {row.client === "custom" ? slug(row) : row.label + " · " + slug(row)}
            </span>
            {ok ? (
              <small>{t("已授权", "Authorized")}</small>
            ) : (
              <button
                type="button"
                className="ltLink"
                disabled={busy || !group}
                onClick={() => authorize({ group, current: grant })}
              >
                {t("授权", "Authorize")}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              aria-label={t("移除关联 ", "Unlink ") + row.label}
              onClick={() => setPlugins(plugins.filter((x) => x.id !== row.id))}
            >
              {t("移除", "Remove")}
            </button>
          </div>
        );
      })}
      {auth && (
        <AuthorizePlugin
          identity={identity}
          {...auth}
          registered
          cancel={() => authorize(null)}
          done={(grant) => {
            update((old) => [
              ...old.filter((x) => pluginKey(x) !== pluginKey(grant)),
              grant,
            ]);
            authorize(null);
          }}
        />
      )}
    </>
  );
}
