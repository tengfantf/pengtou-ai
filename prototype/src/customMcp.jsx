import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, TriangleAlert, X } from "lucide-react";
import { api } from "./drivers";
import { Modal, t } from "./workbench";
import { tr } from "./language";

const emptyMeta = { issuer: "", authorization_endpoint: "", token_endpoint: "", registration_endpoint: "" };

function OAuthSettings({ meta, manual, setManual, change, auto, setAuto, discover, canCheck }) {
  const fields = [
    ["issuer", t("签发方 URL", "Issuer URL")],
    ["authorization_endpoint", t("授权端点", "Authorization endpoint")],
    ["token_endpoint", t("令牌端点", "Token endpoint")],
    ["registration_endpoint", t("注册端点（可选）", "Registration endpoint (optional)")],
  ];
  return (
    <div className="cmOauth">
      <div className="cmModes">
        <button type="button" aria-pressed={!manual} onClick={() => setManual(false)}>{t("自动发现", "Discovery")}</button>
        <button type="button" aria-pressed={manual} onClick={() => setManual(true)}>{t("手动填写", "Manual")}</button>
      </div>
      {!manual && !meta && <p>{t("填写地址并确认风险后，点击「检查 OAuth 设置」读取服务商配置。", "Enter the URL and accept the risks, then check the OAuth settings.")}</p>}
      {(manual || meta) && fields.map(([key, text]) => (
        <label key={key}>{text}
          <input type="url" name={key} value={meta?.[key] || ""} readOnly={!manual}
            maxLength={1024} required={manual && key !== "registration_endpoint"}
            placeholder={manual ? "https://…" : t("未提供", "Not provided")}
            onChange={(e) => change(key, e.target.value)} />
        </label>
      ))}
      {!manual && meta && <button type="button" className="ltLink" disabled={!canCheck} onClick={discover}>
        {t("重新检查", "Check again")}
      </button>}
      <label>{t("客户端配置", "Client configuration")}
        <select name="registration" value={auto ? "auto" : "id"} onChange={e => setAuto(e.target.value === "auto")}>
          <option value="auto" disabled={!!meta && !meta.registration_endpoint}>{t("自动注册", "Dynamic registration")}</option>
          <option value="id">{t("使用已有公开客户端 ID", "Use an existing public client ID")}</option>
        </select>
      </label>
      {!auto && <label>{t("公开客户端 ID", "Public client ID")}
        <input name="clientId" required maxLength={512} placeholder={t("由服务商提供", "Provided by the server")} />
      </label>}
      <label>{t("默认权限范围（可选）", "Default scopes (optional)")}
        <input name="scope" maxLength={512} placeholder={t("多个权限用空格分隔", "Separate scopes with spaces")} />
      </label>
      <p>{t("使用支持 PKCE 的公开客户端。授权端点、令牌端点和注册端点需与签发方同域。", "Use a public PKCE client. All endpoints must share the issuer’s origin.")}</p>
    </div>
  );
}

export function CustomMcp({ identity, entry, current, done, cancel, legacy, children }) {
  const initial = entry?.endpoint || "";
  const [name, rename] = useState(entry?.server || "");
  const [description, describe] = useState(entry?.description || "");
  const [icon, setIcon] = useState(entry?.icon || "");
  const [tunnel, setTunnel] = useState(entry?.connection === "tunnel");
  const [url, setUrl] = useState(initial);
  const [host, setHost] = useState(initial ? new URL(initial).origin : "");
  const [path, setPath] = useState(initial ? new URL(initial).pathname : "/mcp");
  const [mode, setMode] = useState(entry?.mode || "oauth");
  const [consent, agree] = useState(false);
  const [advanced, expand] = useState(false);
  const [meta, setMeta] = useState(null);
  const [manual, setManual] = useState(false);
  const [auto, setAuto] = useState(true);
  const [error, report] = useState("");
  const [working, work] = useState("");
  const [risk, explain] = useState(false);
  const upload = useRef(null), lock = useRef(false), panel = useRef(null);
  const endpoint = entry ? initial : tunnel ? host.trim().replace(/\/$/, "") + path.trim() : url.trim();
  const validUrl = /^https:\/\/[a-z0-9.-]+\.[a-z0-9-]+(:\d+)?(\/[a-zA-Z0-9._~/-]*)?$/.test(endpoint)
    && (!tunnel || (/^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/.test(host.trim()) && path.trim().startsWith("/")));
  const needsCheck = mode === "oauth" && !manual && !meta;
  const canCheck = validUrl && consent && !working;
  function reset() {
    setManual(false);
    setMeta(null);
    setAuto(true);
    agree(false);
    report("");
  }
  async function readIcon(event) {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = "";
    report("");
    if (file.size > 10240 || !/\.png$/i.test(file.name))
      return report(t("请选择不超过 10 KB 的 PNG 图标。", "Choose a PNG up to 10 KB."));
    work(t("读取图标…", "Loading icon…"));
    try {
      const data = btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));
      if (!data.startsWith("iVBORw0KGgo")) throw Error();
      const img = new Image();
      img.src = "data:image/png;base64," + data;
      await img.decode();
      setIcon(data);
    } catch {
      report(t("无法读取图标，请选择有效的 PNG 文件。", "Choose a valid PNG file."));
    } finally {
      work("");
    }
  }
  async function submit(checkOnly, fields) {
    if (lock.current || !canCheck) return;
    lock.current = true;
    report("");
    work(checkOnly ? t("正在检查…", "Checking…") : mode === "oauth"
      ? t("请在浏览器完成授权…", "Continue in browser…") : t("正在连接…", "Connecting…"));
    const common = { space: identity.v.space, shared: !!identity.shared, client: "custom",
      server: name.trim(), endpoint, confirmed: true };
    try {
      if (checkOnly) {
        const data = await api("plugin", { ...common, action: "issuer" });
        setMeta(data);
        if (!data.registration) setAuto(false);
        expand(true);
        requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "start" }));
        return;
      }
      const value = key => String(fields.get(key) || "").trim();
      const result = await api("plugin", { ...common, action: "custom",
        icon, description: description.trim(), connection: tunnel ? "tunnel" : "url",
        registered: true, ids: entry ? [entry.id] : [], previous: current?.tag, mode,
        ...(mode === "bearer" && { token: value("token") }),
        ...(mode === "oauth" && { issuer: meta.issuer.trim(), scope: value("scope"),
          clientId: auto ? "" : value("clientId"),
          ...(manual && { manual: { authorization_endpoint: meta.authorization_endpoint.trim(),
            token_endpoint: meta.token_endpoint.trim(), registration_endpoint: meta.registration_endpoint.trim() } }) }),
      });
      done(result);
    } catch (e) {
      report(e.message);
      if (checkOnly) expand(true);
    } finally {
      lock.current = false;
      work("");
    }
  }
  return createPortal(
    <Modal title={entry ? t("重新授权 MCP 服务器", "Reauthorize MCP server") : t("添加自定义 MCP 服务器", "Add custom MCP server")}
      close={cancel} busy={!!working}>
      <form className="customMcp" autoComplete="off" onSubmit={e => {
        e.preventDefault();
        e.stopPropagation();
        submit(needsCheck, new FormData(e.currentTarget));
      }} onInvalid={() => mode === "oauth" && expand(true)}>
        <div className="cmBody">
          <fieldset disabled={!!working}>
            {children}
            <div className="cmIcon">
              <input ref={upload} type="file" hidden accept="image/png,.png" onChange={readIcon} />
              {icon && <img alt="" src={"data:image/png;base64," + icon} />}
              <button type="button" onClick={() => upload.current.click()}>{icon ? t("更换图标", "Change icon") : t("选择图标", "Choose icon")}</button>
              <small>{t("可选 PNG 格式，大小不超过 10 KB", "Optional PNG, up to 10 KB")}</small>
              {icon && <button type="button" aria-label={t("移除图标", "Remove icon")} onClick={() => setIcon("")}><X size={15}/></button>}
            </div>
            <label>{t("名称", "Name")}
              <input name="name" maxLength={80} required value={name} readOnly={!!entry} autoFocus={!entry}
                placeholder={t("自定义工具", "Custom tool")} onChange={e => rename(e.target.value)} />
            </label>
            <label>{t("描述（可选）", "Description (optional)")}
              <input name="description" maxLength={500} value={description}
                placeholder={t("用几句话说明它的功能", "Describe what it does")} onChange={e => describe(e.target.value)} />
            </label>
            <div className="cmConnect">
              <span>{t("连接", "Connection")}</span>
              <div className="cmModes">
                {[false, true].map(x => <button type="button" key={String(x)} disabled={!!entry} aria-pressed={tunnel === x}
                  onClick={() => { if (x !== tunnel) { setTunnel(x); reset(); } }}>
                  {x ? t("隧道", "Tunnel") : t("服务器 URL", "Server URL")}
                </button>)}
              </div>
              {!tunnel ? <input type="url" name="endpoint" aria-label={t("服务器 URL", "Server URL")}
                readOnly={!!entry} required maxLength={1024} value={url} placeholder="https://example.com/mcp"
                onChange={e => { setUrl(e.target.value); reset(); }} /> : <>
                <div className="cmTunnel">
                  <label>{t("已有隧道的公网地址", "Existing public tunnel URL")}
                    <input name="host" type="url" readOnly={!!entry} required value={host} placeholder="https://tunnel.example.com"
                      onChange={e => { setHost(e.target.value); reset(); }} />
                  </label>
                  <label>{t("MCP 路径", "MCP path")}
                    <input name="path" readOnly={!!entry} required value={path} placeholder="/mcp" onChange={e => { setPath(e.target.value); reset(); }} />
                  </label>
                </div>
                <p>{validUrl ? endpoint : t("请先启动自己的 HTTPS 隧道，再填写公网地址和服务路径。", "Start your own HTTPS tunnel and enter its public URL and path.")}</p>
              </>}
              {(tunnel ? host : url) && !validUrl && <p className="cmError">{t("请填写公网 HTTPS 地址，不含密钥、参数或锚点。", "Use public HTTPS without credentials, query or fragment.")}</p>}
            </div>
            <label>{t("身份验证", "Authentication")}
              <select name="mode" value={mode} onChange={e => { setMode(e.target.value); reset(); expand(false); }}>
                <option value="oauth">OAuth</option>
                <option value="bearer">{t("访问令牌（Bearer）", "Bearer token")}</option>
                <option value="public">{t("无需身份验证", "No authentication")}</option>
              </select>
            </label>
            {mode === "bearer" && <label>{t("访问令牌", "Access token")}
              <input key={endpoint} name="token" type="password" autoComplete="new-password" minLength={8} maxLength={4096} required />
            </label>}
            {mode === "oauth" && <section className="cmAdvanced" ref={panel}>
              <button type="button" aria-expanded={advanced} disabled={!validUrl && !advanced} onClick={() => expand(!advanced)}>
                <span>{t("高级 OAuth 设置", "Advanced OAuth settings")}
                  <small>{meta?.issuer || t("查看自动发现的 OAuth 设置，或手动填写端点、客户端 ID 和默认权限范围。", "Review discovered settings or enter endpoints, client ID and scopes manually.")}</small>
                </span>
                <ChevronRight size={18} />
              </button>
              <div hidden={!advanced}>
                <OAuthSettings {...{meta, manual, auto, setAuto, canCheck}} discover={() => submit(true)}
                  setManual={v => { if (manual !== v) { reset(); setManual(v); setMeta(v ? {...emptyMeta} : null); if (v) setAuto(false); } }}
                  change={(k,v) => { setMeta({ ...emptyMeta, ...meta, [k]:v }); agree(false); if (k === "registration_endpoint" && !v) setAuto(false); }} />
              </div>
            </section>}
            <div className="cmRisk">
              <TriangleAlert size={16} />
              <div>{t("自定义 MCP 服务器会引入风险。", "Custom MCP servers can introduce risks.")}{" "}
                <button type="button" aria-expanded={risk} onClick={() => explain(!risk)}>{risk ? t("收起", "Less") : t("了解更多", "Learn more")}</button>
                {risk && <p>{t("服务可能返回误导性内容，或请求读取和修改数据。请核对服务商、地址和授权范围。令牌只存放在本机系统凭证库，请勿写入网址或描述。", "Servers can return misleading content or request data access. Verify the provider, URL and permissions. Keep secrets out of URLs and descriptions.")}</p>}
              </div>
            </div>
            <label className="wbConsent cmConsent">
              <input type="checkbox" required checked={consent} onChange={e => agree(e.target.checked)} />
              <span>{t("我已了解，并希望继续", "I understand and want to continue")}
                <small>{identity.shared
                  ? t("授权当前提供的全部可用操作。本账号各空间可手动选用，执行前仍需确认。", "Authorize all current tools for manual use across your spaces. Each call requires confirmation.")
                  : t("授权当前空间使用该服务现有的全部可用操作，执行前仍需确认。", "Authorize all current tools for this workspace. Each call requires confirmation.")}</small>
              </span>
            </label>
          </fieldset>
        </div>
        {mode === "oauth" && <p className="ltHint">{t("支持的服务会核对登录身份并自动续期。换机时可沿用同一账号的浏览器登录状态，令牌仅保存在本机。","Supported services verify your identity and renew access automatically. A new device can reuse the same browser sign-in. Tokens stay on this device.")}</p>}
        <footer>
          {error && <div role="alert" className="cmError">{tr(error)}</div>}
          {legacy && <button className="ltLink cmLegacy" type="button" disabled={!!working} onClick={legacy}>{t("按来源软件登记", "Register from app")}</button>}
          <button className="btn" type="button" disabled={!!working} onClick={cancel}>{tr("取消")}</button>
          <button className="btn primary" disabled={!name.trim() || !canCheck} formNoValidate={needsCheck} type="submit">
            {working || (needsCheck ? t("检查 OAuth 设置", "Check OAuth settings") : entry ? t("重新授权", "Reauthorize") : t("添加并连接", "Add and connect"))}
          </button>
        </footer>
      </form>
    </Modal>, document.body);
}
