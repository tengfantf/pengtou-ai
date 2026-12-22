import { clientApps, clientName, clientProviders } from "./clientModels";
import { tr, locale } from "./language";
import { useState, useEffect, useRef } from "react";
import {
  Check,
  RefreshCw,
  Cloud,
  ShieldCheck,
  Monitor,
  ArrowDown,
  LockKeyhole,
  Send,
  PlugZap,
  AlertCircle,
  BookOpen,
  ArrowRight,
} from "lucide-react";
import { t } from "./workbench";
import { Mark } from "./tools";
import { ModelOrder } from "./modelOrder";
import { ApiModel } from "./apiModel";
export function cliName(provider) {
  if (Object.hasOwn(clientApps, provider)) return clientName(provider);
  if (provider === "claude") return "Claude Code";
  return "";
}

let space = "";
export function setSpace(value) {
  space = value;
}
export const api = (op, params = {}) =>
  (window.pengtouDesktop
    ? window.pengtouDesktop.request({ op, space, ...params })
    : window.webkit.messageHandlers.pengtouLocal.postMessage({
        op,
        space,
        ...params,
      })
  ).then(async (result) => {
    if (op === "twin" && ["setup","editSetup","replyLimit","delete","activate","save","assign","readSpace","restore"].includes(params.action)) {
      // A network failure cannot undo a local edit. The next heartbeat retries the identity sync.
      await api("team", {action:"accounts", command:"im_presence", space:params.space || space}).catch(()=>{});
    }
    return result;
  }).catch((error) => {
    throw Error(tr(error.message || String(error)));
  });
export function driverState(s, p) {
  if (!p?.connection) return s || {};
  const found = s?.connections?.find((c) => c.id === p.connection);
  if (
    !found ||
    (found.provider === "codex" &&
      found.owner &&
      s.cxOwner &&
      s.cxOwner !== found.owner)
  )
    return { provider: "unavailable", model: "" };
  return found;
}
export function label(s) {
  if (s?.provider === "api") {
    const c = s.endpoint
      ? s
      : s.connections?.find((x) => x.id === s.defaultConnection);
    return (
      "API · " +
      s.model +
      (c?.endpoint
        ? " · " + c.endpoint.split("/")[2] + " · " + c.id.slice(-5)
        : "")
    );
  }
  if (!s?.model) return t("连接不可用", "Connection unavailable");
  if (Object.hasOwn(clientApps, s.provider)) return clientName(s.provider) + " · " + s.model;
  if (s.provider === "claude")
    return "Claude Code · " + s.model[0].toUpperCase() + s.model.slice(1);
  return (
    (s.provider === "codex" ? "Codex" : tr("本机 Ollama")) + " · " + s.model
  );
}
export function Usage({ info }) {
  if (!info) return null;
  const fmt = (n) =>
    n == null ? tr("未返回") : Number(n).toLocaleString(locale);
  return (
    <div className="drvUsage">
      <b>{label(info)}{info.priority && t(" · 第 " + info.priority + " 顺位", " · Priority " + info.priority)}</b>
      <span>
        {info.kind} · {new Date(info.time * 1000).toLocaleTimeString(locale)}
      </span>
      <span>
        {tr("输入 ")}
        {fmt(info.input)}
        {info.cached != null ? tr("（含缓存 ") + fmt(info.cached) + "）" : ""}
        {tr(" · 输出 ")}
        {fmt(info.output)} Token
      </span>
    </div>
  );
}
function ClientModelHint({ catalog, loading, busy, onScan }) {
  const { signedIn, codexDetected } = catalog;
  const title = signedIn
    ? t(
        "Codex 已登录，暂未读取到模型",
        "Signed in to Codex, but no models found"
      )
    : codexDetected === false
    ? t(
        "安装并登录支持选择模型的客户端",
        "Install and sign in to a supported client"
      )
    : t("登录支持选择模型的客户端", "Sign in to a supported client");
  const detail = signedIn
    ? t(
        "请打开 Codex，确认能看到可用模型后再扫描。",
        "Open Codex and scan again once you can see your available models."
      )
    : t(
        "用对应账号登录客户端的官方命令行后，重新扫描本机客户端。",
        "Sign in to the corresponding official CLI and rescan this device."
      );
  return (
    <div className="drvClientHint">
      <Cloud size={24} aria-hidden="true" />
      <div id="client-model-guide" role="status">
        <strong>{title}</strong>
        <div>{detail}</div>
      </div>
      <button
        type="button"
        className="btn"
        onClick={onScan}
        disabled={loading || !!busy}
      >
        <RefreshCw size={15} aria-hidden="true" />
        {loading
          ? tr("检测中…")
          : signedIn
          ? t("再次检测", "Check again")
          : t("登录后扫描", "Scan after sign-in")}
      </button>
    </div>
  );
}
export function ModelSettings({ state: s, busy, run, err }) {
  const panel = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [remove, R] = useState("");
  const [tested, setTested] = useState("");
  const [extra, setExtra] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const target = extra
      ? panel.current?.querySelector(".drvHeading")
      : panel.current;
    target?.scrollIntoView({ block: "start" });
  }, [expanded, extra]);
  return (
    <details
      ref={panel}
      className="modelSettings"
      onToggle={(e) => {
        const open = e.currentTarget.open;
        setExpanded(open);
        if (!open) {
          R("");
          setTested("");
          setExtra(false);
        }
      }}
    >
      <summary>
        {t("已保存的连接与空间默认模型", "Saved connections and space default")}
      </summary>
      {expanded && (
        <>
          <ModelChoice
            key={JSON.stringify([s.defaultConnection, s.model, s.autoBio])}
            state={s}
            run={run}
            busy={busy}
          />
          <p className="ltHint">
            {t(
              "本机同一账号的各空间共用连接。移除连接会影响所有使用它的分身和任务。",
              "Connections are shared across your spaces on this device. Removing one affects every twin and task that uses it."
            )}
          </p>
          {err && (
            <div className="ltWarn" role="alert">
              {err}
            </div>
          )}
          <section className="ltCard ptConnections">
            <h3>
              {t("已保存的连接", "Saved connections")} ·{" "}
              {s.connections?.length || 0}
            </h3>
            {!s.connections?.length && (
              <p className="ltHint">
                {t(
                  "还没有添加连接。现有空间仍沿用原来的默认模型。",
                  "No connections added. Existing space defaults remain in effect."
                )}
              </p>
            )}
            {s.connections?.map((c) => (
              <div key={c.id} className="ptConnection">
                <span>
                  <b>{label(c)}</b>
                  <small>
                    {c.provider === "api"
                      ? c.endpoint
                      : c.owner
                      ? t("账号指纹尾号 ", "Account ending ") +
                        c.owner.slice(-8)
                      : t("仅本机", "Local only")}
                  </small>
                  {tested === c.id && (
                    <small role="status">{t("测试通过", "Test passed")}</small>
                  )}
                </span>
                {c.provider === "api" && remove !== c.id && (
                  <button
                    className="ltLink"
                    disabled={!!busy}
                    onClick={async () => {
                      setTested("");
                      const info = await run("probe", {
                        provider: "api",
                        model: c.model,
                        connection: c.id,
                      });
                      if (info) setTested(c.id);
                    }}
                  >
                    {t("测试", "Test")}
                  </button>
                )}
                {remove === c.id ? (
                  <>
                    <small>
                      {t(
                        "所有空间中使用此连接的分身和任务将停用，已自动合并的摘要会撤回。原始记忆保留。",
                        "Stops connected tasks across spaces and withdraws merged summaries. Source memories are kept."
                      )}
                    </small>
                    <button className="btn" onClick={() => R("")}>
                      {tr("取消")}
                    </button>
                    <button
                      className="ltDanger"
                      disabled={!!busy}
                      onClick={async () => {
                        if (
                          await run("configure", {
                            action: "disconnect",
                            connection: c.id,
                          })
                        ) {
                          R("");
                          setTested("");
                        }
                      }}
                    >
                      {t("确认移除", "Confirm removal")}
                    </button>
                  </>
                ) : (
                  <button
                    className="ltLink"
                    disabled={!!busy}
                    onClick={() => R(c.id)}
                  >
                    {t("移除", "Remove")}
                  </button>
                )}
              </div>
            ))}
          </section>
          <button
            type="button"
            className="ltLink otherConnections"
            aria-expanded={extra}
            disabled={!!busy}
            onClick={() => setExtra(!extra)}
          >
            {extra
              ? t("收起其他连接方式", "Hide other options")
              : t("其他连接方式", "Other connection options")}
          </button>
          {extra && <Drivers state={s} run={run} busy={busy} />}
        </>
      )}
    </details>
  );
}

// Keep the full client scan opt-in, independent of the local model scan.
function Drivers({ state: s, busy, run }) {
  const [list, L] = useState(null),
    [kind, K] = useState(""),
    [id, I] = useState(""),
    [msg, M] = useState(""),
    [probe, T] = useState(null),
    [loading, B] = useState(true),
    [scanError, fail] = useState("");
  const cloud = clientProviders.includes(kind);
  const localCount = list?.ollama?.length || 0;
  const hasCodex = list?.signedIn && list.codex?.length > 0;
  const clients = clientProviders.filter((key) =>
    key === "codex" ? hasCodex : list?.[key + "Owner"] && list[key]?.length
  );
  const found = clients.length > 0;
  const showClientHint = !!list && !found;
  function preferred(catalog, provider) {
    const models = catalog?.[provider] || [];
    return (
      (s.provider === provider && models.find((m) => m.id === s.model)?.id) ||
      models[0]?.id ||
      ""
    );
  }
  async function load() {
    B(true);
    fail("");
    T(null);
    M("");
    try {
      const x = await api("catalog");
      L(x);
      // Keep any API draft entered while the scan was running.
      const next =
        cloud &&
        (kind === "codex" ? x.signedIn : x[kind + "Owner"]) &&
        x[kind]?.length
          ? kind
          : x.ollama?.length
          ? "ollama"
          : "api";
      K((current) => (current === "api" ? current : next));
      I(
        next === kind && x[next]?.some((m) => m.id === id)
          ? id
          : preferred(x, next)
      );
    } catch (e) {
      fail(e.message);
      L(null);
      K("api");
      I("");
    } finally {
      B(false);
    }
  }
  useEffect(() => {
    load();
  }, []);
  const options = list?.[kind] || [];
  const usable =
    !!list && (!cloud || found) && options.some((a) => a.id === id);
  function choose(provider) {
    K(provider);
    I(preferred(list, provider));
    M("");
    T(null);
  }
  const modelCount = (count) =>
    count + t(" 个模型", count === 1 ? " model" : " models");
  const scanStatus = loading
    ? tr("正在检查…")
    : scanError && t("扫描失败", "Scan failed");
  const methods = [
    {
      provider: "ollama",
      icon: Monitor,
      title: t("本机模型", "Local models"),
      detail:
        "Ollama · " +
        (scanStatus ||
          (localCount ? modelCount(localCount) : t("未发现模型", "No models"))),
      disabled: loading || !localCount,
    },
    {
      provider: "codex",
      icon: Cloud,
      title: t("客户端模型", "Client models"),
      detail:
        found && !scanStatus
          ? clients.length === 1
            ? clientName(clients[0]) + " · " + modelCount(list[clients[0]].length)
            : clients.map(clientName).join(" · ")
          : (hasCodex || list?.signedIn ? "Codex · " : "") +
            (scanStatus ||
              (hasCodex
                ? modelCount(list.codex.length)
                : list?.signedIn
                ? t("未发现模型", "No models")
                : list?.codexDetected === false
                ? t("未检测到客户端", "Not detected")
                : t("未检测到登录", "Sign-in not detected"))),
      disabled: loading || !found,
    },
    {
      provider: "api",
      icon: PlugZap,
      title: t("API Key", "API key"),
      detail: t("千问 · 豆包 · Kimi 等", "Qwen · Doubao · Kimi"),
    },
  ];
  const config = {
    provider: kind,
    model: id,
    globalProbe: true,
    expectedOwner: cloud && kind !== "codex" ? list?.[kind + "Owner"] : undefined,
  };
  const selected = (provider) =>
    provider === "codex" ? cloud : kind === provider;
  return (
    <>
      <div className="ltTitle drvHeading">
        <h3>{t("添加模型连接", "Add a model connection")}</h3>
        <button className="btn" onClick={load} disabled={loading || !!busy}>
          <RefreshCw size={15} />
          {loading ? tr("检测中…") : t("重新扫描", "Scan again")}
        </button>
      </div>
      <div
        className="drvGrid"
        role="group"
        aria-label={t("选择连接方式", "Connection type")}
      >
        {methods.map(({ provider, icon: Icon, title, detail, disabled }) => (
          <button
            key={provider}
            type="button"
            data-driver={provider}
            aria-describedby={
              provider === "codex" && showClientHint
                ? "client-model-guide"
                : undefined
            }
            aria-pressed={selected(provider)}
            disabled={!!busy || disabled}
            onClick={() =>
              choose(provider === "codex" ? clients[0] : provider)
            }
          >
            <Icon size={21} aria-hidden="true" />
            <span>
              <b>{title}</b>
              <small aria-live={provider === "api" ? undefined : "polite"}>
                {detail}
              </small>
            </span>
            {selected(provider) && <Check size={16} aria-hidden="true" />}
          </button>
        ))}
      </div>
      {scanError && (
        <div className="ltWarn" role="alert">
          {scanError}
        </div>
      )}
      {showClientHint && (
        <ClientModelHint
          catalog={list}
          loading={loading}
          busy={busy}
          onScan={load}
        />
      )}
      {kind === "" ? null : kind === "api" ? (
        <ApiModel
          busy={busy}
          run={run}
          onSaved={() => M("")}
        />
      ) : (
        <div className="ltCard drvCard">
          <div className="ltTitle">
            <h3>{tr("选择模型")}</h3>
            <small>
              {Object.hasOwn(clientApps, kind)
                ? list[kind + "Label"]
                : kind === "claude"
                ? "Claude Code · " + list.claudeLabel
                : cloud
                ? t("Codex · ChatGPT 已登录", "Codex · Signed in to ChatGPT")
                : tr("从本机 Ollama 服务读取")}
            </small>
          </div>
          {cloud && clients.length > 1 && (
            <div className="drvSelect">
              <select
                aria-label={t("选择客户端", "Choose client")}
                value={kind}
                disabled={!!busy || loading}
                onChange={(e) => choose(e.target.value)}
              >
                {clients.map(key => (
                  <option key={key} value={key}>
                    {key === "codex" ? "Codex · ChatGPT" :
                      key === "claude" ? "Claude Code · " + list.claudeLabel :
                        list[key + "Label"]}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="drvSelect">
            <select
              aria-label={tr("选择分身驱动模型")}
              disabled={!!busy || !options.length}
              value={id}
              onChange={(e) => {
                I(e.target.value);
                M("");
                T(null);
              }}
            >
              {!options.some((x) => x.id === id) && (
                <option value={id}>
                  {id ? id + tr(" · 暂不可用") : tr("未找到模型")}
                </option>
              )}
              {options.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
            <button
              className="btn"
              disabled={!usable || !!busy || loading}
              onClick={async () => {
                M("");
                T(null);
                const info = await run("probe", config);
                if (info) T(info);
              }}
            >
              <PlugZap size={15} />
              {busy === "probe" ? tr("正在测试…") : tr("测试连接")}
            </button>
          </div>
          <p className="ltHint">
            {cliName(kind)
              ? t(
                  `通过本机 ${cliName(kind)} 调用，模型权限以账号为准。测试会发送一条固定短句并消耗额度。`,
                  `Uses ${cliName(kind)} on this device. Model access depends on your account. Testing sends a short prompt and uses quota.`
                )
              : cloud
              ? tr(
                  "使用这台电脑上 Codex CLI 的 ChatGPT 登录。列表仅供选择，实际权限以请求结果为准。测试会发送一条固定短句并消耗额度。"
                )
              : tr(
                  "仅通过本机服务推理。请先用 Ollama 安装支持对话的模型，再刷新列表。"
                )}
          </p>
          {probe && (
            <div className="drvOK">
              <b>{tr("已收到模型回复")}</b>
              <Usage info={probe} />
            </div>
          )}
          <div className="ltApply">
            <span role="status">{msg}</span>
            <button
              className="btn primary ptAddConnection"
              disabled={!usable || !!busy || loading}
              onClick={async () => {
                M("");
                const result = await run("configure", { ...config, action: "connect" });
                if (result) {
                  M(t("已保存连接 · ", "Connection saved · ") + label(config));
                }
              }}
            >
              <Check size={16} />
              {t("添加连接", "Add connection")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function ModelChoice({ state: s, run, busy, library = false }) {
  const saved = s.defaultConnection;
  const [value, V] = useState(saved || ""),
    [auto, A] = useState(s.autoBio);
  const choice = value ? s.connections?.find((c) => c.id === value) : s;
  const conflict =
    choice?.provider === "codex" &&
    choice.owner &&
    s.cxOwner &&
    choice.owner !== s.cxOwner;
  const dirty = value !== (saved || "") || auto !== s.autoBio;
  const options = s.connections || [];
  const valid = choice?.model && !conflict;
  const title = library
    ? t("共享库模型", "Library model")
    : t("空间默认模型", "Space default");
  return (
    <section className="ptDriver ptDefault">
      <div className="ptChoice">
        <b>{title}</b>
        <select
          aria-label={title}
          value={value}
          disabled={!!busy}
          onChange={(e) => {
            A(false);
            V(e.target.value);
          }}
        >
          {!saved && (
            <option value="">
              {t("原有设置", "Previous setting")} · {label(s)}
            </option>
          )}
          {value && !choice && (
            <option disabled value={value}>
              {t("连接已移除", "Connection removed")}
            </option>
          )}
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {label(c)}
              {c.owner ? " · " + c.owner.slice(-8) : ""}
            </option>
          ))}
        </select>
        <button
          className="btn primary ptSaveDriver"
          disabled={!!busy || !dirty || !valid}
          onClick={() => run("configure", {
            connection: value,
            provider: choice.provider,
            model: choice.model,
            autoBio: auto,
          })}
        >
          {t("保存", "Save")}
        </button>
      </div>
      {!valid && (
        <div className="ltWarn">
          {conflict
            ? t(
                "与当前空间绑定的 Codex 账号不同。",
                "Codex account does not match this space."
              )
            : t(
                "连接不可用，请重新选择。",
                "Choose another connection to resume."
              )}
        </div>
      )}
      {dirty && value !== (saved || "") && (
        <p className="ltHint">
          {library
            ? t(
                "更换模型需重新授权共享经验提炼。",
                "Re-enable shared extraction after changing the model."
              )
            : t(
                "影响空间任务及跟随默认模型的分身，相关自动任务需重新授权。",
                "Affects space tasks and inheriting twins. Reauthorize their automations."
              )}
        </p>
      )}
      {choice?.provider === "api" && (
        <p className="ltHint">
          {t(
            "所需上下文会直接发送到所选 API，按服务商规则计费。",
            "Necessary context is sent to this API. Provider charges may apply."
          )}
        </p>
      )}
      {dirty && cliName(choice?.provider) && (
        <p className="ltHint">
          {t(
            `调用会通过 ${cliName(choice?.provider)} 发送必要上下文并消耗账号额度。`,
            `Requests send context through ${cliName(choice?.provider)} and use your quota.`
          )}
        </p>
      )}
      {dirty && choice?.provider === "codex" && (
        <p className="ltHint">
          {t(
            "调用时必要上下文将发给 OpenAI，并使用已登录的 ChatGPT 账号额度。",
            "Requests send necessary context to OpenAI and use the signed-in ChatGPT account’s quota."
          )}
        </p>
      )}
      {!library && (
        <>
          <p className="ltHint">
            {t(
              "用于空间简介和选择「跟随空间」的分身。",
              "Used for the space profile and twins that inherit this model."
            )}
          </p>
          <label className="drvCheck">
            <input
              type="checkbox"
              checked={!!auto}
              disabled={!!busy || !valid}
              onChange={(e) => A(e.target.checked)}
            />
            <div>
              <b>{tr("有新增记忆时自动更新简介")}</b>
              {choice?.provider === "api" && (
                <small>
                  {t(
                    "每天最多一次，向 API 发送简介及最多 32 条已选来源的片段。",
                    "Sends the profile and up to 32 excerpts to the API once per day."
                  )}
                </small>
              )}
              {cliName(choice?.provider) && (
                <small>
                  {t(
                    `每天最多一次，通过 ${cliName(choice?.provider)} 发送简介及最多 32 条摘录。`,
                    `Sends your profile and up to 32 excerpts through ${cliName(choice?.provider)} once a day.`
                  )}
                </small>
              )}
              {choice?.provider === "codex" && (
                <small>
                  {tr(
                    "最多每 24 小时自动发起一次，将简介与最多 32 条提问或项目记忆片段交给 Codex。更改项目后自动关闭。"
                  )}
                </small>
              )}
            </div>
          </label>
          {s.usage && <Usage info={s.usage} />}
        </>
      )}
    </section>
  );
}
export function PreviewSend({
  data,
  onCancel,
  onSend,
  busy,
  provider = "codex",
}) {
  const [chosen, C] = useState(()=>{
    let remaining=4800;
    return data.refs.filter(x=>{
      if(!x.skill) return true;
      const length=Array.from(x.a).length;
      if(length>remaining)return false;
      remaining-=length;return true;
    }).map(x=>x.id);
  }),
    [bio, B] = useState(!!data.bio);
  const skillRows=data.refs.filter(x=>x.skill);
  const skillChars=skillRows.reduce((n,x)=>n+(chosen.includes(x.id)?Array.from(x.a).length:0),0);
  return (
    <div className="ltCard drvPreview">
      <div className="ltTitle">
        <h3>
          {data.priority?.length ? t("发给所选模型的材料","Context for selected models") : provider === "api"
            ? t("发给模型 API 的材料", "Context sent to the API")
            : cliName(provider)
            ? t(`发给 ${cliName(provider)} 的材料`, `Context sent to ${cliName(provider)}`)
            : provider === "codex"
            ? tr("发给 Codex 的材料")
            : tr("发给本地模型的材料")}
        </h3>
        <button className="ltLink" disabled={!!busy} onClick={onCancel}>
          {tr("返回修改")}
        </button>
      </div>
      {data.priority?.length>0 && <ModelOrder rows={data.priority}/>}
      <b>{data.query}</b>
      {data.recent && <details>
        <summary>{t("本次也将发送的最近对话", "Recent chat included with this question")}</summary>
        {data.recent.map((turn, i) => <p key={i}>{turn.提问}<br />{turn.回答}</p>)}
      </details>}
      <p className="ltHint">
        {data.recent ? t("请核对上文与下方勾选的材料。", "Review the chat and selected sources.") : tr(
          "仅发送下方勾选的内容，以及分身回答指令和你的问题。请检查摘录中的敏感信息。"
        )}
      </p>
      {data.bio && (
        <label className="drvCheck">
          <input
            type="checkbox"
            disabled={!!busy}
            checked={bio}
            onChange={() => B(!bio)}
          />
          <div>
            <b>{tr("分身简介")}</b>
            <small>{data.bio}</small>
          </div>
        </label>
      )}
      {!!skillRows.length && <p className={skillChars>4800?"ltWarn":"ltHint"}>{t("本次问答仅引用勾选的说明。","Select guidance for this request.")} {skillChars} / 4800 {t("字","characters")}</p>}
      {data.refs.map((x) => (
        <label key={x.id} className={"drvCheck"+(x.skill?" drvSkill":"")}>
          <input
            type="checkbox"
            disabled={!!busy}
            checked={chosen.includes(x.id)}
            onChange={() =>
              C(
                chosen.includes(x.id)
                  ? chosen.filter((i) => i !== x.id)
                  : [...chosen, x.id]
              )
            }
          />
          <div>
            <small>
              {x.source} · {x.project} · {x.stamp.slice(0, 10)}
            </small>
            <b>{x.q}</b>
            <small>{x.a}</small>
            {x.truncated && <small>{t("仅引用以上 2400 字。","Only the first 2,400 characters above are included.")}</small>}
          </div>
        </label>
      ))}
      <div className="ltApply">
        <small>
          {chosen.length}
          {tr(" 组摘录")}
          {bio ? tr(" · 含简介") : ""}
        </small>
        <button
          className="btn primary"
          disabled={!!busy || !chosen.length || skillChars>4800}
          onClick={() =>
            onSend({
              query: data.query,
              only: chosen,
              includeBio: bio,
              digest: data.digest,
            })
          }
        >
          <Send size={15} />
          {data.priority?.length ? t("按顺序调用","Send in priority order") : provider === "api"
            ? t("发送给 API", "Send to API")
            : cliName(provider)
            ? t(`发送给 ${cliName(provider)}`, `Send to ${cliName(provider)}`)
            : provider === "codex"
            ? tr("发送给 Codex")
            : tr("发送给本地模型")}
        </button>
      </div>
    </div>
  );
}
export function Relay({ state: s, run, busy }) {
  const [selected, C] = useState("payment"),
    [packet, P] = useState(null);
  const cases = [
    ["payment", tr("支付重试")],
    ["release", tr("灰度上线")],
    ["other", tr("跨项目请求")],
    ["private", tr("私密内容")],
  ];
  useEffect(() => {
    let active = true;
    P(null);
    api("relay", { case: selected })
      .then((p) => {
        if (active) P(p);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selected]);
  return (
    <>
      <div className="ltTitle">
        <h2>{tr("分身如何碰头？")}</h2>
        <span className="drvTag">{tr("本机演练 · 虚构同事")}</span>
      </div>
      <p className="ltHint">
        {tr(
          "选择一个场景，观察两名员工之间传递的内容。这里没有连接真实同事，不读取你的记忆库。",
        )}
      </p>
      <div className="drvCases">
        {cases.map(([id, name]) => (
          <button
            key={id}
            disabled={!!busy}
            aria-pressed={selected === id}
            onClick={() => C(id)}
          >
            {name}
          </button>
        ))}
      </div>
      {packet && (
        <>
          <div className="ltCard drvExchange">
            <div className="drvWho">
              <div>
                <Mark name={tr("我")} />
                <div>
                  <b>{tr("我 · 提问方")}</b>
                  <small>{label(s)}</small>
                </div>
              </div>
              <ArrowRight size={20} />
              <div>
                <Mark name={packet.who} />
                <div>
                  <b>
                    {packet.who}
                    {tr(" · 经验提供方")}
                  </b>
                  <small>
                    {packet.agent}
                    {tr(" · 示例账号")}
                  </small>
                </div>
              </div>
            </div>
            <div className="drvStep">
              <span>1</span>
              <div>
                <b>{tr("我的分身发出问题")}</b>
                <p>{packet.q}</p>
                <small>
                  {tr(
                    "只附带项目「结算升级」和身份范围，不交出聊天记录或账号凭证。",
                  )}
                </small>
              </div>
            </div>
            <div className="drvStep">
              <span>2</span>
              <div>
                <b>
                  {tr("对方分身检查权限 · ")}
                  {packet.state}
                </b>
                {packet.cards.length ? (
                  packet.cards.map((x) => (
                    <div key={x.title} className="drvReply">
                      <b>{x.title}</b>
                      <p>{x.body}</p>
                    </div>
                  ))
                ) : (
                  <p>{tr("未返回任何材料，流程在此结束，未调用模型。")}</p>
                )}
                <small>
                  {packet.cards.length
                    ? tr("仅返回双方可见的项目经验。对方无需调用模型。")
                    : tr("未将被拒内容送入模型。")}
                </small>
              </div>
            </div>
            {packet.cards.length > 0 && (
              <div className="drvStep">
                <span>3</span>
                <div>
                  <b>{tr("我的分身整理答案")}</b>
                  <p>
                    {s.provider === "api"
                      ? t(
                          "将示例问题和获准卡片交给所选 API，可能产生费用。",
                          "Send examples and approved cards to the selected API. Charges may apply.",
                        )
                      : cliName(s.provider) ? t(`通过 ${cliName(s.provider)} 发送示例问题与获准卡片，消耗账号额度。`, `Send the example and approved cards through ${cliName(s.provider)} using your quota.`)
                      : s.provider === "codex"
                        ? tr(
                            "点击后仅将示例问题和获准的卡片发给 Codex，使用你的 ChatGPT 账号额度。",
                          )
                        : tr("由你的本机模型处理示例问题与获准卡片。")}
                  </p>
                  {packet.reply ? (
                    <>
                      <div className="drvReply">{packet.reply}</div>
                      <Usage info={packet.usage} />
                    </>
                  ) : (
                    <button
                      className="btn primary"
                      disabled={!!busy}
                      onClick={async () => {
                        const x = await run("relay", {
                          case: selected,
                          generate: true,
                        });
                        if (x) P(x);
                      }}
                    >
                      {busy === "relay"
                        ? tr("正在整理…")
                        : tr("用当前模型整理答案")}
                      <ArrowRight size={15} />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}
      <div className="drvPolicy">
        <LockKeyhole size={17} />
        <div>
          {tr(
            "跨设备版需要企业中继服务验证成员、项目权限和有效期，转发请求并记录授权结果。当前演练只在这台 电脑上模拟双方。",
          )}
        </div>
      </div>
    </>
  );
}
