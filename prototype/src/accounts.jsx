import { SettingsBanner } from "./settingsBanner";
import { tr, locale } from "./language";
import { useState, useEffect, useLayoutEffect, useRef } from "react";
import {
  UserRound,
  Building2,
  LockKeyhole,
  Eye,
  EyeOff,
  UserPlus,
  ArrowRight,
  LoaderCircle,
  Check,
  Copy,
  RefreshCw,
  ShieldCheck,
  LogOut,
  ArrowLeft,
  ChevronDown,
  Mail,
} from "lucide-react";
import { api, setSpace } from "./drivers";
import { Modal, t } from "./workbench";
import { Logo } from "./art";
import { robotArt } from "../../cloud/site/art.mjs";
import mint from "../../cloud/site/mint.webp";
import blue from "../../cloud/site/blue.webp";
import { Updater } from "./updater";
import { changeLanguage, languageSetting } from "./language";

// Static website SVG with both images bundled for offline sign-in.
const loginArt = { __html: robotArt(mint, blue) };

const modes = () => [
  ["register", tr("注册个人账号")],
  ["create", tr("创建企业")],
  ["join", tr("加入企业")],
];
const roleName = (role) =>
  ({
    owner: tr("管理员"),
    member: tr("成员"),
    personal: tr("个人账号"),
  })[role];
const expires = (t) =>
  new Date(t * 1000).toLocaleString(locale, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const account = (command, params = {}) =>
  api("team", { action: "accounts", command, ...params });

// A new activation gets a fresh space token, even when returning to the same tenant.
export function sessionKey(v) {
  const profile = v.profiles.find((p) => p.id === v.active);
  return JSON.stringify([v.loginId, v.active, profile?.tenant, v.space, !!v.locked, !!v.signedOut]);
}

export function Identity({ children }) {
  const [v, V] = useState(null),
    [err, E] = useState("");
  const [welcome, setWelcome] = useState(null);
  const seq = useRef(0);
  const switching = useRef(false);
  function update(x, destination) {
    seq.current++;
    setWelcome((last) =>
      x.result?.initialPassword
        ? { space: x.space, value: x.result.initialPassword }
        : last?.space === x.space && !x.locked
          ? last
          : null,
    );
    setSpace(x.space);
    V({ ...x, result: undefined, destination });
    E("");
  }
  async function switchSpace(uid, destination) {
    // A status poll must not mount the new session before its destination arrives.
    if (switching.current) return;
    switching.current = true;
    seq.current++;
    try {
      const result = await account("switch", {
        uid, space: v.space, resource: !!destination, restoreChats: !destination,
      });
      update(result, result.active === uid ? destination : undefined);
    } finally {
      switching.current = false;
    }
  }
  useEffect(() => {
    let live = true,
      restoreChats = true,
      loading = false;
    async function refresh() {
      if (loading || switching.current) return;
      loading = true;
      const i = seq.current;
      try {
        const x = await account("status", { restoreChats });
        if (live && i === seq.current) {
          restoreChats = !!x.locked;
          update(x);
        }
      } catch (e) {
        if (live && i === seq.current) E(e.message);
      } finally {
        loading = false;
      }
    }
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  if (!v || err)
    return (
      <div className="acWait">
        {err || tr("正在打开本机空间…")}
        {err && tr("　正在重新连接")}
      </div>
    );
  const current = v.profiles.find((x) => x.id === v.active);
  const login = v.profiles.find((x) => x.id === v.loginId) || current;
  if (welcome && welcome.space === v.space && !v.locked && login)
    return (
      <div className="acWait acBind">
        <section className="ltCard acForm ptForm acWelcome">
          <ShieldCheck size={32} />
          <h2>{t("邮箱已验证", "Email verified")}</h2>
          <p>{login.email}</p>
          <div className="acPasswordBox">
            <strong>{t("初始密码", "Initial password")}</strong>
            <Code value={welcome.value} password />
            <small>
              {t(
                "密码只在这里显示一次。请妥善保存，或到「账号与空间」修改密码。",
                "Shown only once. Save it or change it under Account & spaces.",
              )}
            </small>
          </div>
          <button className="btn primary" onClick={() => setWelcome(null)}>
            {t("继续", "Continue")}
            <ArrowRight size={16} />
          </button>
        </section>
      </div>
    );
  if (current && !v.locked && login.email === null)
    return <BindEmail key={v.space} {...{ login, v, update }} />;
  return children({ v, current, update, switchSpace });
}
function useEmailCode(purpose, busy, fixed = "", hideCode = false, login = {}) {
  const [typed, setEmail] = useState(login.initialEmail || "");
  const email = fixed || typed;
  const label =
    purpose === "newEmail"
      ? t("新邮箱", "New email")
      : purpose === "oldEmail"
        ? t("原邮箱", "Current email")
        : t("登录邮箱", "Email");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [until, setUntil] = useState(0);
  const [seconds, countdown] = useState(0);
  useEffect(() => {
    if (!until) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      countdown(left);
      if (!left) setUntil(0);
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [until]);
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const canSend = valid && !busy && !sending && !until;
  async function send() {
    if (!canSend) return;
    setSending(true);
    setError("");
    try {
      const x = await account("emailCode", {
        email: email.trim(),
        purpose,
      });
      setChallenge(x.result.emailChallenge);
      setCode("");
      setUntil(Date.now() + 60000);
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  }
  const field = (
    <div className="acEmail">
      <label>
        {label}
        <input
          type="email"
          readOnly={!!fixed}
          autoComplete="email"
          placeholder="name@example.com"
          value={email}
          maxLength={254}
          required
          disabled={busy || sending}
          onChange={(e) => {
            setEmail(e.target.value);
            login.onEdit?.(e.target.value);
            setChallenge("");
            setCode("");
            setUntil(0);
            setError("");
          }}
        />
      </label>
      {!hideCode && (
        <>
          <div className="acOtp">
            <input
              type="text"
              aria-label={label + t("验证码", " verification code")}
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              value={code}
              disabled={busy || sending || !challenge}
              placeholder={t("6 位验证码", "6-digit code")}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
            />
            <button
              type="button"
              className="btn"
              disabled={!canSend}
              onClick={send}
            >
              {sending
                ? t("发送中…", "Sending…")
                : until
                  ? seconds + "s"
                  : challenge
                    ? t("重新发送", "Resend")
                    : t("获取验证码", "Send code")}
            </button>
          </div>
          {error ? (
            <small role="alert">{error}</small>
          ) : (
            <small role="status">
              {challenge
                ? t(
                    "验证码已发送，5 分钟内有效。请勿转发。",
                    "Code sent. It expires in 5 minutes. Do not share it.",
                  )
                : purpose === "login"
                  ? t(
                      "输入已注册的邮箱获取登录验证码。",
                      "Use your registered email.",
                    )
                  : fixed
                    ? t(
                        "验证码将发送至该邮箱。",
                        "A code will be sent to this address.",
                      )
                    : t(
                        "每个邮箱只能绑定一个账号。好友可以看到你的邮箱。",
                        "One account per email. Friends can see your address.",
                      )}
            </small>
          )}
        </>
      )}
    </div>
  );
  return {
    field,
    valid,
    sending,
    ready: !sending && valid && challenge && code.length === 6,
    params: { email: email.trim(), emailCode: code, emailChallenge: challenge },
  };
}

function BindEmail({ login, v, update }) {
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const verification = useEmailCode("bind", busy);
  async function submit(op) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      update(
        await account(op, {
          space: v.space,
          ...(op === "bindEmail" ? verification.params : {}),
        }),
      );
    } catch (e) {
      fail(e.message);
      wait(false);
    }
  }
  return (
    <div className="acWait acBind">
      <form
        className="ltCard acForm ptForm"
        onSubmit={(e) => {
          e.preventDefault();
          if (verification.ready) submit("bindEmail");
        }}
      >
        <Mail size={28} />
        <h2>{t("验证联系邮箱", "Verify your contact email")}</h2>
        <p>
          {login.name} ·{" "}
          {t(
            "验证后可通过邮箱登录所有空间。",
            "Verify your email to sign in to all spaces.",
          )}
        </p>
        {verification.field}
        {error && (
          <div role="alert" className="ltWarn">
            {error}
          </div>
        )}
        <button className="btn primary" disabled={busy || !verification.ready}>
          {t("绑定并继续", "Save and continue")}
        </button>
        <button
          type="button"
          className="ltLink"
          disabled={busy}
          onClick={() => submit("logout")}
        >
          {tr("退出登录")}
        </button>
      </form>
    </div>
  );
}
function Code({ value, password = false }) {
  const [copied, C] = useState(false);
  const ref = useRef(null);
  return (
    <div className="acCode">
      <input
        aria-label={
          password ? t("初始密码", "Initial password") : tr("企业邀请码")
        }
        ref={ref}
        readOnly
        value={value}
        onFocus={(e) => e.target.select()}
      />
      <button
        type="button"
        className="ltLink"
        onClick={async () => {
          ref.current.select();
          try {
            await api("copyAccount", { text: value });
            C(true);
          } catch {
            C(false);
          }
        }}
      >
        {copied ? <Check size={15} /> : <Copy size={15} />}
        {copied ? tr("已复制") : tr("复制")}
      </button>
    </div>
  );
}
function Form({ mode, run, busy, back, fromLogin = false, accountName }) {
  const useAccount = !!accountName && (mode === "create" || mode === "join");
  const [name, N] = useState(useAccount ? accountName : ""),
    [company, T] = useState(""),
    [invite, I] = useState("");
  const title = modes().find((x) => x[0] === mode)?.[1] || tr("修改显示名");
  const adding = mode !== "rename" && !useAccount;
  const verification = useEmailCode("register", busy);
  const ok =
    (mode === "register" || name.trim()) &&
    (!adding || verification.ready) &&
    (mode !== "create" || company.trim()) &&
    (mode !== "join" || invite.trim());
  return (
    <div className="ltCard acForm ptForm">
      <button className="ltLink" disabled={busy} onClick={back}>
        <ArrowLeft size={15} />
        {tr(fromLogin ? "返回登录" : "返回账号与空间")}
      </button>
      <h2>{title}</h2>
      {useAccount && (
        <p>
          {tr("使用当前账号加入，共用登录邮箱。")} · {accountName}
        </p>
      )}
      {(mode === "join" || mode === "create") && !useAccount && (
        <p>
          {tr(
            "将同时创建个人空间和企业空间。已有账号请先登录，再到「账号与空间」加入企业。",
          )}
        </p>
      )}
      {mode === "create" && (
        <label>
          {tr("企业名称")}
          <input
            value={company}
            maxLength={40}
            placeholder={tr("团队或公司名称")}
            onChange={(e) => T(e.target.value)}
          />
        </label>
      )}
      {mode === "join" && (
        <label>
          {tr("企业邀请码")}
          <input
            value={invite}
            placeholder={tr("粘贴管理员提供的 ORG1- 邀请码")}
            onChange={(e) => I(e.target.value)}
          />
          <small>
            {tr(
              "加入后可在左上角切换空间。W-PT 开头的双人配对邀请请到「消息 → ＋ → 专用连接」使用。",
            )}
          </small>
        </label>
      )}
      <label>
        {tr("显示名")}
        {mode === "register" ? t("（选填）", " (optional)") : ""}
        <input
          value={name}
          onChange={(e) => N(e.target.value)}
          maxLength={20}
          placeholder={tr("让协作者认出你的名字")}
        />
      </label>
      {adding && verification.field}
      {adding && (
        <small>
          {t(
            "验证成功后会生成 8 位随机初始密码。",
            "An 8-character password will be generated after verification.",
          )}
        </small>
      )}
      {mode === "rename" && (
        <small>{tr("已建立的双人项目保留配对时的显示名。")}</small>
      )}
      <div>
        <button
          className="btn primary"
          disabled={busy || !ok}
          onClick={() =>
            run(mode, {
              ...(useAccount
                ? { useAccount: true }
                : adding
                  ? verification.params
                  : {}),
              name,
              company,
              code: invite,
            })
          }
        >
          {busy ? tr("正在处理…") : title}
          <ArrowRight size={16} />
        </button>
      </div>
      <small>
        {tr(
          "账号服务保存在 Cloudflare，记录显示名、联系邮箱、登录验证信息和企业成员关系。此操作不上传你的记忆或聊天记录。",
        )}
      </small>
    </div>
  );
}
function LogoutDialog({ identity: { v, current, update }, close }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      update(await account("logout", { uid: current.id, space: v.space }));
    } catch (e) {
      setBusy(false);
      setError(e.message || String(e));
    }
  }

  return (
    <Modal title={tr("退出当前账号？")} busy={busy} close={close}>
      <div className="wbLogoutBody">
        <strong>
          {current.company || tr("个人空间")} · {current.name} · {roleName(current.role)}
        </strong>
        <p>
          {tr(
            "此设备将退出该账号的所有空间，保留本机记忆和企业成员关系。再次登录请使用邮箱。",
          )}
        </p>
        <small>{tr("重新登录后需重新选择技能来源。云端同步开关保留原设置。")}</small>
        {error && (
          <div role="alert" className="ltWarn">
            {error}
          </div>
        )}
      </div>
      <footer>
        <button className="btn" disabled={busy} onClick={close}>
          {tr("取消")}
        </button>
        <button className="btn wbConfirmLogout" disabled={busy} onClick={signOut}>
          {tr(busy ? "正在处理…" : "退出登录")}
        </button>
      </footer>
    </Modal>
  );
}

export function AccountCenter({
  identity,
  membersOnly = false,
  initialMode = "",
}) {
  const { v, current, update } = identity;
  const [mode, M] = useState(["join", "create"].includes(initialMode) ? initialMode : ""),
    [busy, B] = useState(false),
    [error, E] = useState(""),
    [team, T] = useState(null),
    [invite, I] = useState(null),
    [confirm, F] = useState(initialMode === "logout" ? { op: "logout" } : null);
  const isWork = !!current?.tenant,
    admin = current?.role === "owner";
  async function run(op, params = {}) {
    if (busy) return;
    B(true);
    E("");
    F(null);
    try {
      let x = await account(op, params);
      if (op === "invite") {
        I(x.result);
        T((previous) => ({
          ...previous,
          pending: [x.result, ...(previous?.pending || [])],
        }));
      }
      if (op === "cancel" && invite?.id === params.id) I(null);
      if (op === "rename") {
        M("");
        update(x);
      }
      if (["remove", "cancel"].includes(op)) x = await account("members");
      if (x.result?.members) T(x.result);
      if (op !== "members") M("");
      update(x);
    } catch (e) {
      E(e.message || String(e));
    } finally {
      B(false);
    }
  }
  useEffect(() => {
    if (membersOnly && admin && !v.locked) run("members");
  }, [v.space, membersOnly, admin, v.locked]);
  useEffect(() => {
    if (confirm && confirm.op !== "logout")
      document
        .querySelector(".acConfirm")
        ?.scrollIntoView({ block: "nearest" });
  }, [confirm]);
  function choose(m) {
    E("");
    document.querySelector(".ltMain")?.scrollTo(0, 0);
    M(m);
    F(null);
  }
  useEffect(() => {
    if (error)
      document
        .querySelector(".ac [role=alert]")
        ?.scrollIntoView({ block: "center" });
  }, [error]);
  const err = error && (
    <div role="alert" className="ltWarn">
      {error}
    </div>
  );
  if (mode)
    return (
      <div className="ac">
        {err}
        <Form
          {...{ mode, run, busy }}
          accountName={
            !v.locked &&
            v.profiles.find((p) => p.id === v.loginId && p.role === "personal")
              ?.name
          }
          back={() => choose("")}
        />
      </div>
    );
  return (
    <div className="ac">
      {!membersOnly && (
        <SettingsBanner className="acHero" scene="account">
          <div className="acFace">
            {current?.name?.slice(0, 1) || <UserRound size={26} />}
          </div>
          <div>
            <small>
              {v.locked ? tr("当前空间已锁定") : roleName(current.role)}
            </small>
            <h2>{current.company || current.name}</h2>
            <p>
              {isWork && current.name + " · "}
              {v.profiles.find((p) => p.id === (v.loginId || v.active))
                ?.email || tr("切换账号会暂停当前分身。")}
            </p>
            <button
              type="button"
              className="btn acLogout"
              disabled={busy}
              onClick={() => F({ op: "logout" })}
            >
              <LogOut size={15} />
              {tr("退出账号")}
            </button>
          </div>
        </SettingsBanner>
      )}
      {!membersOnly && !v.locked && (
        <SecuritySettings initialMode={initialMode}
          key={v.loginId || v.active}
          email={
            v.profiles.find((p) => p.id === (v.loginId || v.active))?.email
          }
          update={update}
        />
      )}
      {v.problem && <div className="ltWarn">{v.problem}</div>}
      {err}
      {confirm?.op === "logout" ? (
        <LogoutDialog identity={identity} close={() => F(null)} />
      ) : confirm && (
        <div className="ltCard acConfirm">
          <strong>{confirm.label}</strong>
          <p>{confirm.detail}</p>
          <div className="ltRow">
            <button className="btn" onClick={() => F(null)}>
              {tr("取消")}
            </button>
            <button
              className="ltDanger"
              disabled={busy}
              onClick={() => run(confirm.op, confirm.args)}
            >
              {tr("确认")}
              {confirm.verb}
            </button>
          </div>
        </div>
      )}
      {membersOnly && admin && !v.locked && (
        <section className="ltCard">
          <div className="acLine">
            <h3>
              {tr("企业成员 ")}
              {team?.members?.length || ""}
            </h3>
            <span className="acGrow" />
            <button
              className="ltLink"
              disabled={busy}
              onClick={() => run("members")}
            >
              <RefreshCw size={14} />
              {tr("刷新")}
            </button>
            {admin && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => run("invite")}
              >
                <UserPlus size={15} />
                {tr("邀请员工")}
              </button>
            )}
          </div>
          {invite && team?.pending?.some((x) => x.id === invite.id) && (
            <div className="acKey">
              <strong>{tr("将企业邀请码私下发给一位同事")}</strong>
              <Code key={invite.id} value={invite.code} />
              <small>
                {tr("有效至 ")}
                {expires(invite.expires)}
                {tr("，仅可使用一次。关闭此页后不再显示完整邀请码。")}
              </small>
            </div>
          )}
          {team?.pending?.map((x) => (
            <div className="acLine acItem" key={x.id}>
              <small>
                {tr("待使用 · ")}
                {x.id.slice(-6)} · {expires(x.expires)}
                {tr(" 到期")}
              </small>
              <span className="acGrow" />
              <button
                className="ltLink"
                disabled={busy}
                onClick={() => run("cancel", { id: x.id })}
              >
                {tr("撤销邀请")}
              </button>
            </div>
          ))}
          {team?.members?.map((m) => (
            <div className="acLine acItem" key={m.id}>
              <span className="acDot">{m.name.slice(0, 1)}</span>
              <b>{m.name}</b>
              <small>
                {roleName(m.role)}
                {m.id === v.active ? tr(" · 我") : ""}
              </small>
              <span className="acGrow" />
              {admin && m.id !== v.active && (
                <button
                  className="ltDanger"
                  disabled={busy}
                  onClick={() =>
                    F({
                      label: tr("移除 ") + m.name + tr(" 的企业账号？"),
                      detail: tr(
                        "其工作账号和所有设备会话将失效，个人账号不受影响。不会远程擦除设备上的文件。",
                      ),
                      op: "remove",
                      args: { id: m.id },
                      verb: tr("移除"),
                    })
                  }
                >
                  {tr("移除")}
                </button>
              )}
            </div>
          ))}
        </section>
      )}
      {!membersOnly && (
        <>
          <section className="ltCard">
            <div className="acLine">
              <h3 className="acGrow">{tr("本机空间")}</h3>
            </div>
            {v.profiles.map((x) => (
              <div className="acLine acItem" key={x.id}>
                <span className="acDot">
                  {x.tenant ? <Building2 size={16} /> : <UserRound size={16} />}
                </span>
                <div className="acSpaceName">
                  <b>{x.company || x.name}</b>
                  <small>
                    {x.tenant ? x.name + " · " : ""}
                    {roleName(x.role)}
                  </small>
                </div>
                {x.id === v.active ? (
                  <>
                    <small className="acCurrent">
                      {v.locked ? tr("已锁定") : tr("当前")}
                    </small>
                    {current && !v.locked && (
                      <button
                        className="ltLink"
                        onClick={() => choose("rename")}
                      >
                        {tr("改名")}
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    className="ltLink"
                    disabled={busy}
                    onClick={() => run("switch", { uid: x.id })}
                  >
                    {tr("切换")}
                  </button>
                )}
              </div>
            ))}
            {current?.role === "member" && !v.locked && (
              <button
                className="ltDanger acLeave"
                onClick={() =>
                  F({
                    label: tr("退出 ") + current.company + "？",
                    detail: tr(
                      "退出后将失去该企业访问权限。个人空间和登录邮箱保留，重新加入需要新的邀请。",
                    ),
                    op: "leave",
                    verb: tr("退出企业"),
                  })
                }
              >
                {tr("退出企业")}
              </button>
            )}
          </section>
          {!v.locked && (
            <button
              className="acAdd"
              disabled={busy}
              onClick={() => choose("join")}
            >
              <span className="acDot">
                <UserPlus size={19} />
              </span>
              <div>
                <b>{tr("加入企业")}</b>
                <small>{tr("使用企业邀请码")}</small>
              </div>
              <ArrowRight size={16} />
            </button>
          )}
          <div className="ltFoot">
            <ShieldCheck size={16} />
            {tr("云端按会话保留全部文字消息，服务端可读。")}
          </div>
        </>
      )}
    </div>
  );
}

export function IdentityAvatar({ profile }) {
  const { name, role } = profile;
  return (
    <span className="wbIdentityAvatar" aria-hidden="true" data-kind={role}>
      {/^[a-z0-9]{1,3}$/i.test(name) ? name.toUpperCase() : Array.from(name)[0]}
    </span>
  );
}

// Keep the session change on the same account bridge as Settings. Identity
// replaces the whole workspace (including drafts and pollers) on a new epoch.
export function SpaceSwitcher({
  onAdmin,
  identity,
  login,
}) {
  const { v, current, switchSpace } = identity;
  const trigger = useRef(null),
    menu = useRef(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const personal = v.profiles.filter((p) => !p.tenant);
  const teams = v.profiles.filter((p) => p.tenant);
  const title = current.company || tr("个人空间");
  const label = current.name + " · " + roleName(current.role);
  const [confirm, setConfirm] = useState(false);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = trigger.current,
      panel = menu.current;
    function place() {
      const rect = anchor.getBoundingClientRect();
      panel.style.left = rect.left + "px";
      panel.style.top = rect.bottom + 6 + "px";
      panel.style.maxHeight =
        Math.max(96, window.innerHeight - rect.bottom - 18) + "px";
    }
    function outside(e) {
      if (!anchor.contains(e.target) && !panel.contains(e.target))
        setOpen(false);
    }
    place();
    const selected = panel.querySelector('[aria-checked="true"]');
    selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: "nearest" });
    const nav = anchor.parentElement;
    nav.addEventListener("scroll", place);
    window.addEventListener("resize", place);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      nav.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [open]);

  function navigate(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    const choices = [...menu.current.querySelectorAll("button")];
    const i = choices.indexOf(document.activeElement);
    const next = {
      ArrowUp: i - 1,
      ArrowDown: i + 1,
      Home: 0,
      End: choices.length - 1,
    }[e.key];
    if (typeof next !== "number") return;
    e.preventDefault();
    choices[(next + choices.length) % choices.length].focus();
  }
  async function select(uid) {
    if (pending) return;
    if (uid === v.active) return close();
    setError("");
    setPending(uid);
    try {
      await switchSpace(uid);
    } catch (e) {
      setError(e.message || String(e));
      setPending("");
    }
  }
  function option(p) {
    const active = p.id === v.active;
    const SpaceIcon = p.tenant ? Building2 : UserRound;
    const group = p.tenant ? teams : personal;
    const duplicate = group.some(
      (other) =>
        other.id !== p.id &&
        other.company === p.company &&
        other.name === p.name &&
        other.role === p.role,
    );
    const name = p.company || p.name;
    const detail = [
      p.tenant && p.name,
      p.tenant && roleName(p.role),
      duplicate && p.id.slice(-5),
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <button
        key={p.id}
        role="menuitemradio"
        aria-checked={active}
        aria-disabled={!!pending}
        tabIndex={-1}
        onClick={() => select(p.id)}
        title={[name, detail].filter(Boolean).join(" · ")}
      >
        <span
          className={"wbSpaceIcon " + (p.tenant ? "wbOrgIcon" : "wbPersonIcon")}
        >
          <SpaceIcon size={17} />
        </span>
        <span className="wbSpaceText">
          <b>{name}</b>
          {detail && <small>{detail}</small>}
        </span>
        {pending === p.id ? (
          <small role="status">{tr("切换中…")}</small>
        ) : (
          active && <Check size={17} strokeWidth={2.5} />
        )}
      </button>
    );
  }
  return (
    <>
      <button
        className="wbWorkspace"
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? "space-selector" : undefined}
        aria-label={[tr("切换空间"), title, label].join(" · ")}
        title={tr("切换空间")}
        onClick={() => {
          setError("");
          setOpen(!open);
        }}
        onKeyDown={(e) => {
          if (["ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <IdentityAvatar profile={current} />
        <span className="wbAccount">
          <b>{title}</b>
          <small>{label}</small>
        </span>
        <ChevronDown size={15} />
      </button>
      {open && (
        <div
          className="wbSpaceMenu"
          role="menu"
          id="space-selector"
          ref={menu}
          aria-label={tr("切换空间")}
          onKeyDown={navigate}
        >
          {personal.length > 0 && (
            <div role="group" aria-label={tr("个人空间")}>
              <div className="wbSpaceHeading">{tr("个人空间")}</div>
              {personal.map(option)}
            </div>
          )}
          {teams.length > 0 && (
            <div role="group" aria-label={tr("企业空间")}>
              <div className="wbSpaceHeading">{tr("企业空间")}</div>
              {teams.map(option)}
            </div>
          )}
          <div className="wbSpaceFooter">
            {current?.tenant &&
              current.role === "owner" &&
              !v.locked &&
              onAdmin && (
                <button
                  type="button"
                  className="wbAdmin"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={!!pending}
                  onClick={() => {
                    close();
                    onAdmin();
                  }}
                >
                  <span className="wbSpaceIcon">
                    <ShieldCheck size={16} />
                  </span>
                  {t("企业管理", "Organization admin")}
                </button>
              )}
            <button
              role="menuitem"
              tabIndex={-1}
              className="wbOtherLogin"
              disabled={!!pending}
              onClick={login}
            >
              <span className="wbSpaceIcon">
                <Mail size={16} />
              </span>
              {tr("登录其他账号")}
            </button>
            {current && (
              <button
                role="menuitem"
                tabIndex={-1}
                className="wbLogout"
                disabled={!!pending}
                onClick={() => {
                  close();
                  setError("");
                  setConfirm(true);
                }}
              >
                <span className="wbSpaceIcon">
                  <LogOut size={16} />
                </span>
                {tr("退出当前账号")}
              </button>
            )}
          </div>
          {error ? (
            <div role="alert">{error}</div>
          ) : (
            current && (
              <div className="wbSpaceHint">
                {tr("切换后，当前分身将暂停。")}
              </div>
            )
          )}
        </div>
      )}
      {confirm && current && (
        <LogoutDialog
          identity={identity}
          close={() => {
            setConfirm(false);
            close();
          }}
        />
      )}
    </>
  );
}

export function LoginPage({ identity: { v, update }, back }) {
  const [mode, setMode] = useState("login"),
    [method, methodSet] = useState(v.savedEmail ? "password" : "login"),
    [remember, setRemember] = useState(!!v.savedEmail),
    [useSaved, setUseSaved] = useState(!!v.savedEmail),
    [password, typePassword] = useState(""),
    [pending, setPending] = useState(null),
    [error, setError] = useState("");
  const busy = pending !== null;
  const loggingIn = pending === "login";
  const codeMode = method === "login";
  const verification = useEmailCode("login", busy, "", !codeMode, {
    initialEmail: v.savedEmail,
    onEdit(value) {
      const match = !!v.savedEmail && value.trim() === v.savedEmail;
      if (v.savedEmail) setRemember(match);
      setUseSaved(match);
      typePassword("");
    },
  });
  const saved = useSaved && !!v.savedEmail && verification.params.email === v.savedEmail;
  const ready =
    !busy && (codeMode ? verification.ready : verification.valid && (saved || password));
  async function rememberChanged(checked) {
    setRemember(checked);
    if (checked || !v.savedEmail || verification.params.email !== v.savedEmail) return;
    setUseSaved(false);
    setPending("forgetLogin");
    setError("");
    try {
      update(await account("forgetLogin", { space: v.space }));
    } catch (e) {
      setRemember(true);
      setError(e.message);
    } finally {
      setPending(null);
    }
  }
  function choose(next) {
    setError("");
    typePassword("");
    setMode(next);
  }
  async function run(op, params) {
    if (busy) return;
    setPending(op);
    setError("");
    try {
      update(await account(op, { ...params, space: v.space }));
    } catch (e) {
      if (params.useSaved) setUseSaved(false);
      setError(e.message || String(e));
      setPending(null);
    }
  }
  return (
    <div className="ptLoginPage">
      <div className="ptLoginBrand">
        <div className="ptLoginLogo">
          <Logo />
          {tr("碰头 AI")}
        </div>
        <div className="ptLoginIntro">
          <div className="ptLoginArt" aria-hidden="true" dangerouslySetInnerHTML={loginArt} />
          <h2>{tr("让你的 AI 和我的 AI 先聊聊。")}</h2>
        </div>
        <div className="ptLoginOptions">
          <select
            aria-label="语言 / Language"
            value={languageSetting}
            onChange={(e) => changeLanguage(e.target.value)}
          >
            <option value="auto">{t("跟随系统", "System")}</option>
            <option value="zh-CN">简体中文</option>
            <option value="en-US">English</option>
          </select>
          <Updater />
        </div>
      </div>
      <main key={mode}>
        <div className="ptLoginPanel">
          {back && mode === "login" && (
            <button disabled={busy} className="ltLink ptBack" onClick={back}>
              <ArrowLeft size={16} />
              {t("返回工作台", "Back to workspace")}
            </button>
          )}
          {v.problem && (
            <div className="ltWarn" role="status">
              {tr(v.problem)}
            </div>
          )}
          {error && (
            <div role="alert" className="ltWarn">
              {error}
            </div>
          )}
          {mode === "login" ? (
            <>
              <h1>{tr("登录碰头 AI")}</h1>
              <p>
                {t(
                  "一个邮箱，登录个人和企业空间。",
                  "One email for your personal and work spaces.",
                )}
              </p>
              <div className="authMethods">
                {["login", "password"].map((id) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={method === id}
                    disabled={busy || verification.sending}
                    onClick={() => {
                      methodSet(id);
                      setError("");
                      typePassword("");
                    }}
                  >
                    {id === "login" ? (
                      <Mail size={16} />
                    ) : (
                      <LockKeyhole size={16} />
                    )}
                    {id === "login"
                      ? t("验证码登录", "Email code")
                      : t("密码登录", "Password")}
                  </button>
                ))}
              </div>
              <form
                className="ptForm acAuthForm"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (ready)
                    run(
                      "login",
                      codeMode
                        ? verification.params
                        : {
                            email: verification.params.email,
                            ...(saved ? { useSaved: true } : { password, rememberPassword: remember }),
                          },
                    );
                }}
              >
                {verification.field}
                {!codeMode && (
                  <>
                    <PasswordField
                      label={t("登录密码", "Password")}
                      value={password}
                      change={(value) => {
                        setUseSaved(false);
                        typePassword(value);
                      }}
                      busy={busy}
                      saved={saved}
                      current
                    />
                    <div className="acLoginOptions">
                      <label className="ptAuto" title={t("仅在个人设备上勾选。取消勾选会清除本机保存的登录信息。", "Use on a private device. Uncheck to forget the saved login.")}>
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={remember}
                          onChange={(e) => rememberChanged(e.target.checked)}
                        />
                        {t("记住账号密码", "Remember login")}
                      </label>
                      <button
                        type="button"
                        disabled={busy}
                        className="ltLink acForgot"
                        onClick={() => {
                          methodSet("login");
                          setError("");
                          typePassword("");
                        }}
                      >
                        {t("忘记密码？用验证码登录", "Forgot password? Use a code")}
                      </button>
                    </div>
                  </>
                )}
                <button className="btn primary" disabled={!ready} aria-busy={loggingIn}>
                  {loggingIn ? t("正在登录…", "Signing in…") : tr("登录")}
                  {loggingIn ? (
                    <LoaderCircle className="ptRotate" size={17} aria-hidden="true" />
                  ) : (
                    <ArrowRight size={17} />
                  )}
                </button>
              </form>
              <div className="ptLoginActions">
                {modes().map(([id, title]) => (
                  <button
                    key={id}
                    disabled={busy}
                    className="ltLink"
                    onClick={() => choose(id)}
                  >
                    {title}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <Form
              mode={mode}
              run={run}
              busy={busy}
              back={() => choose("login")}
              fromLogin
            />
          )}
        </div>
      </main>
    </div>
  );
}

function PasswordField({ label, value, change, busy, current = false, saved = false }) {
  const [show, toggle] = useState(false);
  return (
    <label>
      {label}
      <span className="acSecretField">
        <input
          type={show && !saved ? "text" : "password"}
          autoComplete={current ? "current-password" : "new-password"}
          disabled={busy}
          value={value}
          required={!saved}
          maxLength={128}
          onChange={(e) => change(e.target.value)}
          placeholder={
            saved ? "••••••••" : current
              ? t("请输入密码", "Enter password")
              : t("至少 8 个字符", "At least 8 characters")
          }
        />
        {saved ? (
          <button
            type="button"
            aria-label={t("重新输入密码", "Re-enter password")}
            disabled={busy}
            onClick={() => { toggle(false); change(""); }}
          >
            <LockKeyhole size={17} />
          </button>
        ) : <button
          type="button"
          aria-label={
            show
              ? t("隐藏密码", "Hide password")
              : t("显示密码", "Show password")
          }
          onClick={() => toggle(!show)}
        >
          {show ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>}
      </span>
    </label>
  );
}

function SecuritySettings({ email, update, initialMode }) {
  const [mode, setMode] = useState(["changeEmail", "changePassword"].includes(initialMode) ? initialMode : "");
  const [notice, setNotice] = useState("");
  const [busy, wait] = useState(false);
  if (!email) return null;
  return (
    <section className="ltCard acSecurity">
      <div className="acLine">
        <ShieldCheck size={19} />
        <h3 className="acGrow">{t("账号安全", "Account security")}</h3>
      </div>
      {["changeEmail", "changePassword"].map((item) => {
        const pass = item === "changePassword";
        const title = pass
          ? t("修改密码", "Change password")
          : t("修改邮箱", "Change email");
        if (mode && mode !== item) return null;
        return (
          <div key={item}>
            <div className="acLine">
              <span className="acGrow">
                {pass ? t("登录密码", "Password") : email}
              </span>
              <button
                className="ltLink"
                disabled={busy}
                onClick={() => {
                  setMode(mode ? "" : item);
                  setNotice("");
                }}
              >
                {mode ? t("取消", "Cancel") : title}
              </button>
            </div>
            {mode && (
              <SecurityForm
                {...{ mode, pass, title, email, busy, wait }}
                done={(x) => {
                  setMode("");
                  setNotice(
                    pass
                      ? t(
                          "密码已修改，其他设备需重新登录。",
                          "Password changed. Sign in again on other devices.",
                        )
                      : t(
                          "邮箱已更换，请使用新邮箱登录。",
                          "Email updated. Use the new email to sign in.",
                        ),
                  );
                  update(x);
                }}
              />
            )}
          </div>
        );
      })}
      {notice && <small role="status">{notice}</small>}
    </section>
  );
}
function SecurityForm({ mode, pass, title, email, busy, wait, done }) {
  const [password, type] = useState(""),
    [confirm, retype] = useState(""),
    [error, fail] = useState("");
  const current = useEmailCode(pass ? "password" : "oldEmail", busy, email);
  const next = useEmailCode("newEmail", busy);
  const ready =
    current.ready &&
    (pass
      ? password.length >= 8 && password.trim() && password === confirm
      : next.ready && next.params.email.toLowerCase() !== email.toLowerCase());
  async function save(e) {
    e.preventDefault();
    if (busy || !ready) return;
    wait(true);
    fail("");
    try {
      const change = pass
        ? { password }
        : {
            newEmail: next.params.email,
            newEmailCode: next.params.emailCode,
            newEmailChallenge: next.params.emailChallenge,
          };
      done(await account(mode, { ...current.params, ...change }));
    } catch (e) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <form className="acAuthForm ptForm" onSubmit={save}>
      <small>
        {pass
          ? t(
              "请先验证登录邮箱。修改后，其他设备需重新登录。",
              "Verify your email. Other devices will need to sign in again.",
            )
          : t(
              "请分别验证原邮箱和新邮箱。密码不变，其他设备需重新登录。",
              "Verify both addresses. Your password stays the same. Sign in again on other devices.",
            )}
      </small>
      {current.field}
      {pass ? (
        <>
          <PasswordField
            label={t("新密码", "New password")}
            value={password}
            change={type}
            busy={busy}
          />
          <PasswordField
            label={t("确认新密码", "Confirm password")}
            value={confirm}
            change={retype}
            busy={busy}
          />
          {confirm && password !== confirm && (
            <small role="alert">
              {t("两次输入的密码不一致", "Passwords don’t match")}
            </small>
          )}
        </>
      ) : (
        next.field
      )}
      {error && <small role="alert">{error}</small>}
      <button className="btn primary" disabled={busy || !ready}>
        {busy ? tr("正在处理…") : title}
      </button>
    </form>
  );
}
