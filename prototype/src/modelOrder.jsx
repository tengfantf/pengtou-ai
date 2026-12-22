import { appName, cliTool } from "./clientModels";
import { createRef, useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Plus,
  ShieldCheck,
  X,
  Monitor,
  RefreshCw,
  Pencil,
} from "lucide-react";
import { t, Modal } from "./workbench";
import { Mark } from "./tools";
import { ApiModel } from "./apiModel";
import { api as request, label, ModelSettings } from "./drivers";
import { useSetupDraft, useSetupSave } from "./setupSave";

export function ModelOrder({ rows, change, busy, edit }) {
  function move(i, step) {
    const next = [...rows];
    next.splice(i + step, 0, ...next.splice(i, 1));
    change(next);
  }
  if (!rows.length) return null;
  return (
    <section className="modelOrder">
      <h3>{t("使用顺序", "Model priority")}</h3>
      <ol>
        {rows.map((row, i) => {
          const name = row.draft
            ? t("新 API 连接", "New API connection") +
              (row.model ? " · " + row.model : "")
            : row.follow
            ? t("跟随空间", "Space default") + " · " + label(row)
            : label(row);
          return (
            <li key={row.id}>
              <span className="orderNumber">{i + 1}</span>
              <b>{name}</b>
              <small>{i ? t("备用", "Backup") : t("首选", "Primary")}</small>
              {change && (
                <>
                  {row.draft && edit && (
                    <button
                      type="button"
                      title={t("编辑 API Key", "Edit API key")}
                      aria-label={
                        t("编辑 API Key ", "Edit API key ") + row.model
                      }
                      disabled={busy}
                      onClick={() => edit(row.id)}
                    >
                      <Pencil size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    title={t("上移", "Move up")}
                    aria-label={t("上移 ", "Move up ") + name}
                    disabled={busy || !i}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    type="button"
                    title={t("下移", "Move down")}
                    aria-label={t("下移 ", "Move down ") + name}
                    disabled={busy || i === rows.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown size={16} />
                  </button>
                  <button
                    type="button"
                    title={t("移出列表", "Remove from list")}
                    aria-label={t("移出列表 ", "Remove ") + name}
                    disabled={!!busy}
                    onClick={() => change(rows.filter((x) => x.id !== row.id))}
                  >
                    <X size={16} />
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ol>
      {rows.length > 1 && (
        <p className="ltHint">
          {t(
            "每次从首选模型开始。遇到额度不足或限流时，同一请求和所需资料会依次发送给下一个模型，可能消耗其额度或产生费用。默认回复也会跳过不可用或无访问权限的模型。",
            "Each request starts with the first model. On a quota or rate limit, the same request and context go to the next model. Usage or charges may apply. Default replies also skip unavailable models and models that deny access."
          )}
        </p>
      )}
    </section>
  );
}

const supportsModels = (tool) => ["Codex", "Claude Code"].includes(tool) || cliTool(tool);

function signInHint(tool) {
  if (tool === "OpenCode")
    return t("请在 OpenCode 2 中连接一个 Go 订阅账号，再重试。", "Connect one Go subscription in OpenCode 2 and retry.");
  if (tool === "OpenClaw")
    return t("请在 OpenClaw 配置可核验的 OAuth 账号和文本模型，再重试。", "Configure a verifiable OAuth profile and text model in OpenClaw, then retry.");
  if (tool === "Qwen Code")
    return t("请先登录 Qwen Code 命令行的订阅账号，再重试。", "Sign in to your Qwen Code CLI subscription and retry.");
  const login = {
    "Grok Build CLI": "grok login --oauth",
    Cursor: "cursor-agent login", Kiro: "kiro-cli login", Antigravity: "agy login",
    Devin: "devin auth login", TRAE: "traecli login",
  }[tool];
  if (login)
    return t(`未读到模型，请检查命令行安装与登录（${login}）。`,
      `No models found. Check the CLI and sign-in (${login}).`);
  return t(`未读到模型，请检查 ${appName(tool)} 命令行安装和登录状态。`,
    `No models found. Check the ${appName(tool)} CLI installation and sign-in.`);
}

function useAccountModels(guide, accounts, active, checking, space) {
  const [preview, setPreview] = useState(null);
  const [attempt, retry] = useState(0);
  const inTwin = !!guide.creatingTwin;
  const picks = JSON.stringify(
    accounts
      .filter(
        (x) =>
          supportsModels(x.tool) &&
          x.stamp &&
          !x.error &&
          (!x.restricted || x.space)
      )
      .map(({ tool, stamp }) => ({ tool, stamp }))
  );
  const key = JSON.stringify([space, picks, attempt]);
  const submitted =
    guide.stage === 2 &&
    accounts.length === guide.route?.length &&
    accounts.every(
      (row, i) => row.stamp === guide.route[i].stamp && !row.error
    );
  const direct = (inTwin && !submitted) || (guide.stage === 2 && attempt > 0);
  useEffect(() => {
    if (
      !active ||
      !direct ||
      checking ||
      picks === "[]" ||
      preview?.key === key
    )
      return;
    let live = true;
    request("team", {
      action: "accounts",
      command: "guideModelOptions",
      space,
      picks: JSON.parse(picks),
    })
      .then(({ result }) => {
        if (live) setPreview({ key, clients: result || [] });
      })
      .catch((error) => {
        if (live) setPreview({ key, clients: [], error: error.message });
      });
    return () => {
      live = false;
    };
  }, [active, direct, checking, key, picks, space, preview?.key]);
  if (!direct) return { clients: guide.clients || [], retry: () => retry(n => n + 1) };
  const ready = preview?.key === key;
  return {
    clients: ready ? preview.clients : [],
    loading: checking || (picks !== "[]" && !ready),
    error: ready && preview.error,
    retry: () => retry((n) => n + 1),
  };
}

// Never copy a secret to the order, persistent cache or guide state. The
// original input stays mounted until "Next" saves it or the draft is removed.
function ApiDraftDialog({
  entry,
  open,
  row,
  busy,
  run,
  error,
  close,
  accept,
  cancel,
}) {
  const draft = useSetupDraft();
  const [model, setModel] = useState("");
  const [testing, setTesting] = useState(false);
  const ready = draft.status === "ready";
  const commit = () =>
    accept({ id: entry.id, draft: true, model, incomplete: !ready });
  return (
    <Modal
      title={t("接入 API Key", "Connect API key")}
      open={open}
      busy={!!busy}
      close={row ? commit : close}
    >
      <div className="orderApi">
        <ApiModel
          busy={busy}
          active={open}
          setupDraft={{ ...draft, save: entry.save }}
          run={(op, params) => {
            setTesting(op === "probe");
            return run(op, params);
          }}
          onSaved={() => {}}
          onModel={setModel}
        />
        {testing && error && (
          <p className="ltWarn" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer>
        <button
          className="btn"
          type="button"
          disabled={!!busy}
          onClick={cancel}
        >
          {row ? t("移出列表", "Remove") : t("取消", "Cancel")}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!!busy || !ready}
          onClick={commit}
        >
          {row ? t("完成", "Done") : t("加入使用顺序", "Add to priority list")}
        </button>
      </footer>
    </Modal>
  );
}

function useLocalModels(active, space) {
  const [scan, setScan] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setResult(null);
    request("catalog", { space, localOnly: true })
      .then((x) => {
        if (live) setResult({ space, models: x.ollama || [] });
      })
      .catch(() => {
        if (live) setResult({ space, models: [], error: true });
      });
    return () => {
      live = false;
    };
  }, [space, active, scan]);
  return {
    models: result?.space === space ? result.models : [],
    loading: result?.space !== space,
    error: result?.space === space && result.error,
    refresh: () => setScan((n) => n + 1),
  };
}

// Local models are identified by name on this machine. Account models
// also need the verified owner, since two accounts can offer the same model.
function same(row, client, model) {
  return !row.follow && row.provider === client.provider &&
    (client.provider === "ollama" || row.owner === client.owner) &&
    row.model === model;
}

function ModelCard({ client, rows, locked, add }) {
  const { tool, models, provider } = client;
  const selected = rows.filter((row) => same(row, client, row.model));
  const available = models.filter((m) => !selected.some((row) => row.model === m.id));
  const summary = selected.length
    ? t("已选 · ", "Selected · ") + selected
        .map((row) => models.find((m) => m.id === row.model)?.name || row.model)
        .join(t("、", ", "))
    : t("选择模型加入列表", "Add a model");
  return (
    <div data-client={provider} className={"setupClient" + (selected.length ? " active" : "")}>
      <div className="modelClientName">
        <Mark name={tool} />
        <span>
          <b>{appName(tool)}</b>
          <small>{provider === "opencode"
            ? t("Go 订阅 · 注意超额计费", "Go plan · overage fees may apply")
            : provider === "openclaw"
            ? t("OAuth · 使用提供方额度", "OAuth · provider usage applies")
            : cliTool(tool)
            ? t(`已登录 · ${models.length} 个模型`, `Signed in · ${models.length} models`)
            : client.label}</small>
        </span>
      </div>
      <select
        aria-label={appName(tool) + t(" 模型", " model")}
        value=""
        title={summary}
        disabled={locked || !available.length}
        onChange={(e) => add(client, e.target.value)}
      >
        <option value="" disabled>{summary}</option>
        {available.map((m) => (
          <option key={m.id} value={m.id}>{m.name || m.id}</option>
        ))}
      </select>
    </div>
  );
}

export function SetupModels({
  state,
  source,
  guide,
  accounts,
  active,
  checking,
  space,
  original,
  busy,
  run,
  draft,
  error,
}) {
  const [forms, setForms] = useState([]);
  const [open, setOpen] = useState(null);
  const serial = useRef(0);
  const [saving, setSaving] = useState(false);
  const local = useLocalModels(active, space);
  const options = useAccountModels(guide, accounts, active, checking, space);
  const clients = options.clients.filter(
    (c) =>
      c.models.length &&
      !(
        c.provider === "codex" &&
        [state.cxOwner, source.cxOwner].some((x) => x && c.owner !== x)
      )
  );
  const bound = original?.connection
    ? [original.connection, ...(original.fallbacks || [])]
    : ["space"];
  const saved = [...(state.connections || [])];
  if (original)
    saved.unshift({
      id: "space",
      follow: true,
      model: state.model,
      provider: state.provider,
      connections: state.connections,
      defaultConnection: state.defaultConnection,
    });
  const connections = saved.filter(
    (x) =>
      x.provider === "api" || (original && (x.follow || bound.includes(x.id)))
  );
  const savedLabel = guide.creatingTwin
    ? t("已有模型连接", "Saved connections")
    : t("已保存的 API", "Saved APIs");
  const required =
    !clients.length &&
    !connections.length &&
    !local.models.length &&
    !local.loading &&
    !options.loading;
  const clientByTool = new Map(clients.map(client => [client.tool, client]));
  // Sort a display copy only. The guide route and model priority retain their own order.
  const cards = accounts.length
    ? [...accounts].sort((a, b) =>
        Number(clientByTool.has(b.tool)) - Number(clientByTool.has(a.tool)))
    : clients;
  // A completed save may advance before the last draft render. On return
  // from twin creation, the committed connection IDs are authoritative.
  const [list, store] = useState(() =>
    (guide.order?.length
      ? guide.order.map((id) => ({ id }))
      : draft.initial ?? (original ? bound.map((id) => ({ id })) : [])
    )
      .map((row) => (row.client ? row : saved.find((x) => x.id === row.id)))
      .filter(
        (x) =>
          x &&
          (guide.order?.includes(x.id) || x.provider === "ollama" ||
            connections.includes(x) ||
            clients.some((c) => c.models.some((m) => same(x, c, m.id))))
      )
  );
  // Refresh the inherited label and drop disconnected models after settings change.
  const rows = list.filter((x) =>
    x.draft
      ? forms.some((f) => f.id === x.id)
      : x.client
      ? x.provider === "ollama" ||
        options.loading ||
        clients.some((c) => c.models.some((m) => same(x, c, m.id)))
      : saved.some((c) => c.id === x.id)
  ).map((x) => x.follow ? saved.find((c) => c.follow) : x);
  const following = rows.some((x) => x.follow);
  const unavailable = (x) =>
    rows.some((r) => r.id === x.id || (r.client && same(r, x, x.model))) ||
    (x.follow && rows.length > 0 && !following);
  const locked = !!busy || saving;
  function change(next) {
    setForms((old) =>
      old.filter(
        (f) =>
          !rows.some((r) => r.id === f.id) || next.some((r) => r.id === f.id)
      )
    );
    store(next);
  }
  function openApi() {
    const pending = forms.find((f) => !rows.some((x) => x.id === f.id));
    if (pending) return setOpen(pending.id);
    const entry = { id: "draft-" + ++serial.current, save: createRef() };
    setForms((old) => [...old, entry]);
    setOpen(entry.id);
  }
  function add(client, value) {
    if (!value || rows.some((x) => same(x, client, value))) return;
    const existing = client.provider === "ollama"
      ? saved.find((x) => same(x, client, value))
      : null;
    store([
      ...(following ? [] : rows),
      existing || {
        id: client.provider + ":" + value,
        provider: client.provider,
        owner: client.owner,
        model: value,
        client: true,
      },
    ]);
  }
  async function save() {
    if (locked || !rows.length || rows.some((row) => row.incomplete)) return;
    setSaving(true);
    try {
      const resolved = [...rows];
      for (const [i, row] of rows.entries()) {
        if (!row.draft && !row.client) continue;
        const result = row.draft
          ? await forms.find((f) => f.id === row.id)?.save.current?.()
          : await run("configure", {
              action: "connect",
              provider: row.provider,
              expectedOwner: row.owner,
              model: row.model,
            });
        if (!result?.addedConnection) return;
        resolved[i] = result.connections.find(
          (x) => x.id === result.addedConnection
        );
        // Commit each success once so a later failed connection can be retried.
        store([...resolved]);
        if (row.draft) setForms((old) => old.filter((x) => x.id !== row.id));
      }
      return resolved.map((x) => x.id);
    } finally {
      setSaving(false);
    }
  }
  const status =
    saving || (options.loading && rows.some((x) => x.client))
      ? "busy"
      : rows.some((row) => row.incomplete)
      ? "incomplete"
      : rows.length
      ? "ready"
      : required
      ? "key"
      : "choose";
  // Keep model choices and order in memory, never an unsaved API key.
  useSetupSave(
    draft,
    status,
    () => save(),
    guide.creatingTwin ? rows : list.filter((row) => !row.draft)
  );
  return (
    <>
      <button
        type="button"
        className="btn orderAdd"
        aria-haspopup="dialog"
        disabled={locked}
        onClick={openApi}
      >
        <Plus size={16} />
        {t("添加模型", "Add model")}
      </button>
      <h2>{t("选择模型并设置优先级", "Choose models in order")}</h2>
      <p className="ltHint">
        {required
          ? t(
              "暂无可用模型。点击「添加模型」接入 API Key。",
              "No models available. Click Add model to connect an API key."
            )
          : t(
              "可选择多个模型，先选的优先使用。用上下箭头调整顺序。",
              "Select one or more models. The first is preferred. Use the arrows to reorder."
            )}
      </p>
      {!!cards.length && (
        <section className="setupClients">
          <h3>
            <ShieldCheck size={17} />
            {t("已选 AI 账号", "Selected AI accounts")}
          </h3>
          <div className="setupClientGrid">
            {cards.map((account) => {
              const c = clientByTool.get(account.tool);
              if (!c) {
                const supported = supportsModels(account.tool);
                const reason =
                  account.error ||
                  (account.restricted && !account.space
                    ? t(
                        "当前空间无权使用此账号",
                        "Account unavailable in this space"
                      )
                    : account.tool === "WorkBuddy" && cards.some((a) => a.tool === "CodeBuddy")
                    ? t("仅支持接入资料，模型请在 WorkBuddy Code 中选择。", "Import only. Choose a model under WorkBuddy Code.")
                    : account.tool === "WorkBuddy"
                    ? t(
                        "仅支持接入资料。要选择模型，请在 AI 账号中勾选 WorkBuddy Code。",
                        "Import only. Select WorkBuddy Code in AI accounts to choose a model."
                      )
                    : account.tool === "Gemini CLI"
                    ? t("个人 Google 登录已停止服务，请单独勾选 Antigravity。", "Personal Google sign-in was retired. Select Antigravity separately.")
                    : account.tool === "华为云码道"
                    ? t("非交互调用另需华为云 AK/SK，此处仅接入资料。", "Non-interactive use requires separate Huawei Cloud AK/SK. Import only.")
                    : account.tool === "Kimi Code"
                    ? t("个人订阅限交互使用，此处仅接入资料。", "Personal subscriptions are for interactive use only. Import only.")
                    : !supported
                    ? t(
                        "仅支持接入资料，暂不支持直接调用模型",
                        "Import only. Direct model access is unavailable."
                      )
                    : options.loading
                    ? t("正在读取模型…", "Loading models…")
                    : options.clients.some((x) => x.tool === account.tool && x.provider === "copilot" && x.issue === "accessDenied")
                    ? t("GitHub 已登录，但未获 Copilot 模型访问权限。请检查订阅和组织策略后重试。",
                        "Signed in to GitHub, but Copilot denied model access. Check your subscription and organization policies, then retry.")
                    : cliTool(account.tool) && !options.error
                    ? signInHint(account.tool)
                    : options.error ||
                      t(
                        "暂无可用模型，请核对登录账号和工作区",
                        "No models available. Check the login and workspace."
                      ));
                return (
                  <div
                    className="setupClient"
                    key={account.tool}
                    data-source-app={account.tool}
                  >
                    <div className="modelClientName">
                      <Mark name={account.tool} />
                      <span>
                        <b>{appName(account.tool)}</b>
                        <small>{account.label}</small>
                      </span>
                    </div>
                    <div className="modelAvailability" role="status">
                      {reason}
                      {supported && options.retry && !options.loading && !account.error && (!account.restricted || account.space) && (
                        <button type="button" className="ltLink" onClick={options.retry} disabled={locked}>
                          {t("重试", "Retry")}
                        </button>
                      )}
                    </div>
                  </div>
                );
              }
              return (
                <ModelCard key={c.tool} client={c} rows={rows} locked={locked} add={add} />
              );
            })}
          </div>
        </section>
      )}
      <section className="localModels">
        <h3>
          <Monitor size={17} />
          {t("本地模型", "Local models")}
          <button
            type="button"
            className="ltLink"
            disabled={local.loading || locked}
            onClick={local.refresh}
          >
            <RefreshCw size={14} />
            {local.loading
              ? t("正在扫描…", "Scanning…")
              : t("重新扫描", "Rescan")}
          </button>
        </h3>
        {local.models.length > 0 ? (
          <div className="setupClientGrid">
            <ModelCard
              client={{
                tool: "Ollama",
                provider: "ollama",
                label: t(`已检测到 ${local.models.length} 个本地模型`, `${local.models.length} local models detected`),
                models: local.models,
              }}
              rows={rows}
              locked={locked}
              add={add}
            />
          </div>
        ) : (
          !local.loading && (
            <small role="status" className="ltHint">
              {local.error
                ? t("扫描失败，请重新扫描。", "Scan failed. Try again.")
                : t(
                    "未发现本地聊天模型。启动 Ollama 后可重新扫描。",
                    "No local chat models found. Start Ollama and scan again."
                  )}
            </small>
          )
        )}
      </section>
      {connections.some((x) => x.follow || x.provider !== "ollama") && (
        <label className="setupRow">
          {savedLabel}
          <select
            aria-label={savedLabel}
            disabled={
              locked ||
              connections
                .filter((x) => x.follow || x.provider !== "ollama")
                .every(unavailable)
            }
            value=""
            onChange={(e) =>
              store([
                ...(following ? [] : rows),
                connections.find((x) => x.id === e.target.value),
              ])
            }
          >
            <option value="" disabled>
              {t("选择已有连接", "Select a saved connection")}
            </option>
            {connections
              .filter((x) => x.follow || x.provider !== "ollama")
              .map((x) => (
                <option key={x.id} value={x.id} disabled={unavailable(x)}>
                  {x.follow && t("跟随空间 · ", "Space default · ")}
                  {label(x)}
                </option>
              ))}
          </select>
        </label>
      )}
      <ModelOrder rows={rows} change={change} busy={locked} edit={setOpen} />
      {active && <ModelSettings state={state} run={run} busy={locked} err={error} />}
      {forms.map((entry) => {
        const row = rows.find((x) => x.id === entry.id);
        return (
          <ApiDraftDialog
            key={entry.id}
            entry={entry}
            open={active && open === entry.id}
            row={row}
            busy={busy || saving}
            run={run}
            error={error}
            close={() => setOpen(null)}
            cancel={() => {
              setOpen(null);
              setForms((old) => old.filter((x) => x.id !== entry.id));
              if (row) store(rows.filter((x) => x.id !== entry.id));
            }}
            accept={(next) => {
              store(
                row
                  ? rows.map((x) => (x.id === entry.id ? next : x))
                  : [...(following ? [] : rows), next]
              );
              setOpen(null);
            }}
          />
        );
      })}
    </>
  );
}
