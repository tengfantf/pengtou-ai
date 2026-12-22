import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { CustomMcp } from "./customMcp";
import { ShieldCheck } from "lucide-react";
import { Modal, t } from "./workbench";
import { api } from "./drivers";
import { connectorInfo, groupPlugins } from "./connectorInfo";

const request = (scope, action, data = {}) =>
  api("plugin", { ...scope, action, ...data });
export function permissionScope(identity) {
  return { space: identity.v.space, shared: !!identity.shared };
}
// Codex HTTPS servers require an explicit, separate grant. Never run a local command.
export function directAuthorization(row, current) {
  if (["codex","doubao"].includes(row.client))
    return !row.disabled && !!(row.endpoint || current) &&
      (!current || !row.endpoint || current.endpoint === row.endpoint);
  return !!(
    row.client === "workbuddy" &&
    row.cached &&
    !row.disabled &&
    row.service &&
    row.endpoint &&
    (!current ||
      (current.kind === "oauth" && current.endpoint === row.endpoint))
  );
}

export function AuthorizePlugin(props) {
  const first = props.group.entries[0];
  if (first.client === "custom") {
    return <CustomMcp identity={props.identity} entry={first} current={props.current}
      cancel={props.cancel} done={({ grant }) => props.done(grant)} />;
  }
  return <SourceAuthorization {...props} />;
}
function SourceAuthorization({
  identity,
  group,
  current,
  registered = false,
  progress,
  done,
  cancel,
}) {
  const first = group.entries[0];
  const scope = permissionScope(identity);
  const [url, U] = useState(current?.endpoint || first.endpoint || "");
  const [mode, M] = useState(current?.kind || "oauth");
  const automatic =
    first.service && (!current || current.endpoint === first.endpoint);
  const [advanced, configure] = useState(
    !automatic || (!!current && current.kind !== "oauth"),
  );
  const quick = automatic && !advanced;
  const [meta, D] = useState(null);
  const [error, E] = useState("");
  const [working, B] = useState("");
  const lock = useRef(false);
  const name = identity.shared
    ? t("共享库", "Shared library")
    : identity.current.company || identity.current.name;
  const common = { client: first.client, server: first.server };
  async function submit(event) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    const fields = new FormData(event.currentTarget);
    E("");
    const endpoint = url.trim();
    const discover = !quick && mode === "oauth" && !meta;
    B(
      quick
        ? t(
            "正在连接，请在浏览器完成授权…",
            "Connecting. Continue in your browser…",
          )
        : discover
          ? t("检查登录服务…", "Checking issuer…")
          : mode === "oauth"
            ? t("请在浏览器完成登录…", "Complete sign-in in your browser…")
            : t("正在核验操作…", "Verifying actions…"),
    );
    try {
      if (discover) {
        D(await request(scope, "issuer", { ...common, endpoint }));
        return;
      }
      const grant = await request(scope, "connect", {
        ...common,
        endpoint,
        quick: !!quick,
        mode,
        registered,
        previous: current?.tag,
        confirmed: true,
        ids: group.entries.map((x) => (registered ? x.id : x.key)),
        issuer: meta?.issuer,
        clientId: String(fields.get("clientId") || "").trim(),
        scope: String(fields.get("scope") || "").trim(),
        token: String(fields.get("token") || "").trim(),
      });
      done(grant);
    } catch (e) {
      E(e.message);
    } finally {
      lock.current = false;
      B("");
    }
  }
  return createPortal(
    <Modal
      title={
        t("授权插件", "Authorize plugin") + (progress ? " · " + progress : "")
      }
      close={cancel}
      busy={!!working}
    >
      <form className="pluginAccess" onSubmit={submit} autoComplete="off">
        <h3>
          {group.name} · {name}
        </h3>
        <p>
          {identity.shared
            ? t(
                "授权后，本账号各空间中已关联此共享插件的分身可以调用。",
                "Twins linked to this shared plugin can use it across your spaces.",
              )
            : t(
                "授权后，仅本空间已关联此插件的分身可以调用。",
                "Only linked twins in this space can use this plugin.",
              )}
          {t(
            "开启离线自动回复后，上线补答可自动调用已授权的只读查询。敏感操作仍需确认。",
            " Offline replies allow authorized read-only queries on return. Sensitive actions require confirmation.",
          )}
        </p>
        <details>
          <summary>
            {t("核对本次授权范围", "Review access")} · {group.entries.length}
          </summary>
          {group.entries.map((x) => (
            <p key={x.key ?? x.id}>
              {x.tool
                ? connectorInfo(x)[1] + " · " + x.tool
                : t(
                    "服务级登记，将包含服务当前提供的所有可用操作。",
                    "Service access includes all currently available actions.",
                  )}
            </p>
          ))}
        </details>
        {group.entries.some((x) => !x.tool) && (
          <p className="ltWarn">
            {t(
              "本服务未列出操作。授权范围包含首次核验时返回的全部可用操作，不自动加入后续新增操作。",
              "All currently available actions will be included, excluding future additions.",
            )}
          </p>
        )}
        {current && !registered && (
          <p>
            {t(
              "重新授权将同时更新已授权的操作。",
              "Reauthorization also updates existing actions.",
            )}{" "}
            {current.actions.join("、")}
          </p>
        )}
        {automatic && (
          <>
            {quick && (
              <p className="quickService">
                <b>
                  {first.service} · {new URL(first.endpoint).hostname}
                </b>
                <br />
                {t(
                  "点击授权后，在服务商页面登录并确认。返回这里后会自动核验所选操作。",
                  "Sign in and approve access with the provider. Selected actions are verified on return.",
                )}
              </p>
            )}
            {registered && (
              <button
                className="ltLink"
                type="button"
                disabled={!!working}
                aria-expanded={advanced}
                onClick={() => {
                  if (advanced) {
                    M("oauth");
                    U(first.endpoint);
                    D(null);
                  }
                  configure(!advanced);
                  E("");
                }}
              >
                {advanced
                  ? t("返回快捷授权", "Back to quick sign-in")
                  : t("高级设置", "Advanced settings")}
              </button>
            )}
          </>
        )}
        {(registered || ["codex","doubao"].includes(first.client)) && advanced && (
          <>
            {!first.endpoint && !current && (
              <p className="ltHint">
                {t(
                  "来源未提供可直接连接的地址。请向插件服务商获取 HTTPS MCP 地址，原软件的登录不会自动转移。",
                  "Get an HTTPS MCP endpoint from the provider. Your original app’s sign-in cannot be transferred.",
                )}
              </p>
            )}
            <label>
              {t("MCP 服务地址", "MCP endpoint")}
              <input
                type="url"
                required
                name="endpoint"
                placeholder="https://example.com/mcp"
                value={url}
                disabled={!!working}
                readOnly={!registered || first.client === "doubao"}
                onChange={(e) => {
                  U(e.target.value);
                  D(null);
                  E("");
                }}
              />
            </label>
            <label>
              {t("授权方式", "Authentication")}
              <select
                name="mode"
                value={mode}
                disabled={!!working}
                onChange={(e) => {
                  M(e.target.value);
                  D(null);
                  E("");
                }}
              >
                <option value="oauth">
                  {t("浏览器登录（OAuth）", "Sign in with OAuth")}
                </option>
                <option value="bearer">
                  {t("访问令牌（Bearer）", "Bearer access token")}
                </option>
                <option value="public">
                  {t("公开服务，无需登录", "Public service, no sign-in")}
                </option>
              </select>
            </label>
            {mode === "bearer" && (
              <label>
                {t("服务商签发的访问令牌", "Service access token")}
                <input
                  type="password"
                  name="token"
                  required
                  minLength={8}
                  maxLength={4096}
                  autoComplete="new-password"
                  disabled={!!working}
                />
              </label>
            )}
            {meta && mode === "oauth" && (
              <>
                <p>
                  {t("登录服务", "Issuer")} · {meta.issuer}
                </p>
                <label>
                  {t("公开客户端 ID", "Public client ID")}
                  <input
                    name="clientId"
                    disabled={!!working}
                    required={!meta.registration}
                    placeholder={
                      meta.registration
                        ? t("留空自动注册", "Leave blank to register")
                        : ""
                    }
                  />
                </label>
                <label>
                  {t("服务商要求的权限范围（可选）", "OAuth scopes (optional)")}
                  <input name="scope" disabled={!!working} />
                </label>
              </>
            )}
          </>
        )}
        <p>
          {t(
            "仅连接你信任的服务。凭证由系统保护，不会发送给模型或随插件共享。",
            "Use a trusted server only. Credentials are OS-protected and never shared with the model or exported.",
          )}
        </p>
        {mode === "oauth" && <p className="ltHint">{t("支持的服务会核对登录身份并自动续期。换机时可沿用同一账号的浏览器登录状态，令牌仅保存在本机。","Supported services verify your identity and renew access automatically. A new device can reuse the same browser sign-in. Tokens stay on this device.")}</p>}
        {error && (
          <p className="ltWarn" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button
            type="button"
            className="btn"
            disabled={!!working}
            onClick={cancel}
          >
            {t("返回", "Back")}
          </button>
          {!registered && (
            <button
              type="button"
              className="btn pgSkip"
              disabled={!!working}
              onClick={() => done(null)}
            >
              {t("跳过此插件", "Skip plugin")}
            </button>
          )}
          <button className="btn primary" disabled={!!working || !url.trim()}>
            {working ||
              (quick
                ? t("授权并连接", "Authorize and connect")
                : mode === "oauth" && !meta
                  ? t("检查登录服务", "Check issuer")
                  : t("授权并验证", "Authorize and verify"))}
          </button>
        </footer>
      </form>
    </Modal>,
    document.body,
  );
}

export function PluginApproval({
  pending,
  busy,
  cancelPending,
  chosen,
  title,
  confirm,
}) {
  return (
    <>
      <p className="ltWarn">
        {t(
          "请核对接收方、内容、金额及其他参数。确认仅执行一次，3 分钟内有效。",
          "Review recipients, content, amounts and other arguments. Valid once for 3 minutes.",
        )}
      </p>
      <h3>
        {title} · {connectorInfo({ ...chosen, tool: pending.name })[1]}
      </h3>
      <p>
        {pending.name} · {pending.endpoint}
      </p>
      <pre dir="ltr">
        {JSON.stringify(pending.arguments, null, 2).replace(
          /[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,
          (char) => "\\u" + char.charCodeAt(0).toString(16),
        )}
      </pre>
      <footer>
        <button className="btn" disabled={busy} onClick={cancelPending}>
          {t("取消", "Cancel")}
        </button>
        <button className="btn primary" disabled={busy} onClick={confirm}>
          {busy
            ? t("正在执行…", "Running…")
            : t("确认执行一次", "Confirm once")}
        </button>
      </footer>
    </>
  );
}
