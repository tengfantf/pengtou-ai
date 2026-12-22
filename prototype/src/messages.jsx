import { Avatar, buildDirectory, ContactNav, ContactPane, FriendRequests } from "./contacts";
import { DayDivider, Message, SendStatus, AttachButton, FileDraft, FileCard } from "./chatFiles";
import { MessageInput } from "./messageBuffer";
import { useTwinTask } from "./twinTasks";
import { ChatHelp } from "./chatHelp";
import { IdentityAvatar, sessionKey } from "./accounts";
import { Team } from "./team";
import { TwinChat } from "./twinChat";
import { ChatMenu } from "./chatMenu";
import { chatKey, messageListSnapshot, removed, useChatPush } from "./chatPreferences";
import { roomKey } from "./chatCache";
import { VoicePicker, roster, currentTwin, refTwin, displayTwin } from "./twins";

import { Modal, t } from "./workbench";
import { tr, locale } from "./language";
import { useState, useEffect, useLayoutEffect, useMemo, useRef, useId, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  BellOff,
  Pin,
  MessagesSquare,
  Network,
  MessageCircle,
  Search,
  Plus,
  Users,
  UserPlus,
  LoaderCircle,
  Send,
  RefreshCw,
  X,
  Copy,
  Check,
  ChevronRight,
  CornerDownLeft,
  Ellipsis,
  ArrowLeft,
  Bot,
  Info,
} from "lucide-react";
import { cliName, api, PreviewSend, driverState, label as modelLabel } from "./drivers";
import { StopHosting, Reading } from "./hosted";

const nonce = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0")
  ).join("");
const match = (s, k) => s?.toLowerCase().includes(k.trim().toLowerCase());
const time = (ts) => {
  const date = new Date(ts);
  return (
    (date.toDateString() === new Date().toDateString()
      ? ""
      : date.getMonth() + 1 + "/" + date.getDate() + " ") +
    date.toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
  );
};
// Refresh previously loaded AI labels with the regular room poll, one page
// at a time. Never read an older page just to resolve its authors.
function trackAuthors(session, lines, reset = false) {
  if (reset || !session.authors) session.authors = new Set();
  for (const line of lines) if (line.agent) session.authors.add(line.seq);
}

function nextAuthors(authors) {
  if (!authors?.size) return;
  const batch = [];
  for (const seq of authors) {
    batch.push(seq);
    if (batch.length === 100) break;
  }
  if (batch.length < authors.size) {
    for (const seq of batch) {
      authors.delete(seq);
      authors.add(seq);
    }
  }
  return batch;
}

// Resolve only display labels. Keep message bodies and attribution intact.
function chatAuthor(row, userName, twinNames, me, peer, refreshed) {
  const saved = row.author || "";
  const offline = row.reply && row.nonce?.startsWith("offline:");
  // Offline inference is sent by the caller on behalf of the other DM member.
  const owner = offline ? (row.sender === me ? peer : me) : row.sender;
  const current = userName(owner);
  if (!current) return saved;
  if (row.agent === 0 || row.agent === false || row.memberEvent) return current;
  // Older room previews lack an agent flag. Preserve the AI and model disclosures.
  const marker = saved.search(/ · AI(?: · |$)/);
  if (marker < 0) return row.agent ? saved : current;
  let suffix = saved.slice(marker);
  let disclosure = "";
  if (offline) {
    const at = suffix.lastIndexOf("（由 ");
    if (at < 0 || !suffix.endsWith(" 的模型生成）")) return saved;
    const caller = userName(row.sender);
    disclosure = caller ? "（由 " + caller + " 的模型生成）" : suffix.slice(at);
    suffix = suffix.slice(0, at);
  }
  const twin = (owner === me && twinNames.get(row.twinId)) || refreshed || row.twinName;
  return current + (twin ? " · AI · " + twin : suffix) + disclosure;
}

function membershipText(row, author) {
  const action = {
    join: t("加入了群聊", " joined the group"),
    exit: t("退出了群聊", " left the group"),
    kick: t("被移出群聊", " was removed from the group"),
    remove: t("离开了群聊", " left the group"),
  }[row.memberEvent];
  return author + (action || row.body || row.preview);
}
function Filter({ value, set, placeholder }) {
  return (
    <label className="imSearch">
      <Search size={15} />
      <input
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder={placeholder}
      />
      {value && (
        <button onClick={() => set("")} aria-label={tr("清除搜索")}>
          <X size={14} />
        </button>
      )}
    </label>
  );
}
function ReplyModelWarning({ twin }) {
  const name = displayTwin(twin);
  return (
    <div className="imModelWarning" role="alert">
      <AlertTriangle size={19} />
      <strong>{t(`「${name}」没有可用模型，请先设置分身模型。`,
        `No model is available for “${name}”. Set up a model first.`)}</strong>
    </div>
  );
}

function DefaultReply({ initial, modelState, busy, act, close, editModels, createTwin }) {
  const twins = roster(modelState);
  // Follow a background refresh until the user makes their own choice.
  const [choice, select] = useState();
  const id = choice ?? (initial
    ? twins.find(x => x.name === initial.name)?.id || ""
    : currentTwin(modelState)?.id || "");
  const twin = twins.find(x => x.id === id);
  const [check, setCheck] = useState(null);
  const [attempt, retry] = useState(0);
  const key = JSON.stringify([id, twin?.rev, modelState.defaultConnection, attempt]);
  useEffect(() => {
    if (!twin) return;
    let live = true;
    api("twin", { action: "replyModel", ref: refTwin(twin) })
      .then(({ driver }) => { if (live) setCheck({ key, driver }); })
      .catch(error => { if (live) setCheck({ key, error: error.message }); });
    return () => { live = false; };
  }, [key, !!twin]);
  const checking = twin && check?.key !== key;
  const failed = twin && !checking && check.error;
  const missing = twin && !checking && !failed && !check.driver?.[1];
  async function save() {
    if (missing) return editModels(twin);
    if (failed) return retry(n => n + 1);
    if (!twins.length && !initial) return createTwin?.();
    const result = await act("default", {
      confirmed: true, groups: true, enable: !!twin,
      ...(twin ? { twin: refTwin(twin), driver: check.driver } : {}),
    });
    if (result === false && twin) retry(n => n + 1);
  }
  return (
    <>
      <label className="twVoiceRow">
        {t("默认回复身份", "Default responder")}
        <VoicePicker
          label={t("默认回复身份", "Default responder")}
          state={modelState}
          value={id}
          set={next => { select(next); retry(n => n + 1); }}
          disabled={busy}
        />
      </label>
      <strong>
        {twin
          ? t(`所有单聊和群聊默认开启「${displayTwin(twin)}」自动回复。`,
            `“${displayTwin(twin)}” will auto-reply by default in all direct and group chats.`)
          : !twins.length && !initial
            ? t("请先创建分身，再为所有单聊和群聊开启自动回复。", "Create a twin to enable default replies in all chats.")
            : t("所有单聊和群聊默认由我本人回复。", "Reply manually by default in all direct and group chats.")}
      </strong>
      {checking ? <small role="status">{t("正在检查分身模型…", "Checking models…")}</small>
        : failed ? <div className="imModelWarning" role="alert">{failed}</div>
        : missing ? <ReplyModelWarning twin={twin} />
        : twin && <small>{t("群聊中仅被指定时回复。已单独设置的会话保持不变。",
          "In groups, replies are only sent when selected. Individual chat settings stay in place.")}</small>}
      <footer>
        <button className="imSub" disabled={busy} onClick={close}>{tr("取消")}</button>
        <button className="btn primary" onClick={save}
          disabled={busy || !!checking || (!!id && !twin) || (!twins.length && !initial && !createTwin)}>
          {missing ? t("去设置分身模型", "Set up twin model")
            : failed ? t("重新检查", "Check again")
            : twin ? t("确认开启", "Enable")
            : !twins.length && !initial ? t("创建分身", "Create twin")
            : t("默认本人回复", "Use manual replies")}
        </button>
      </footer>
    </>
  );
}

function GroupReplies({mode, twin, defaultTwin, modelState, disabled, select, turnOff}) {
  const [pending, choose] = useState("");
  const [tip, setTip] = useState(null);
  const id = useId();
  const selected = pending || mode;
  useEffect(() => { if (mode) choose(""); }, [mode]);
  const options = [
    ["smart", t("智能自动回复", "Smart auto-reply"), t("分身根据问题判断是否回复。", "Your twin decides whether to answer.")],
    ["mention", t("指定自动回复", "Mentions only"), t("仅在群里 @你时回复。", "Replies only when you’re @mentioned.")],
  ];
  function show(e, value, text) {
    const rect = e.currentTarget.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const width = Math.min(208, window.innerWidth - 24);
    const left = Math.max(12, Math.min(center - width / 2, window.innerWidth - width - 12));
    setTip({value, text, style: { left, width, bottom: window.innerHeight - rect.top + 9, "--arrow": center - left + "px" }});
  }
  const hide = () => setTip(null);
  return (
    <div className="imReplyChoice imGroupReplies" role="group" aria-label={t("群聊自动回复", "Group auto-reply")}>
      {options.map(([value, label, text]) => (
        <button type="button" key={value} aria-pressed={selected === value} disabled={disabled}
          aria-describedby={tip?.value === value ? id : undefined}
          onMouseEnter={e => show(e, value, text)} onMouseLeave={hide}
          onFocus={e => show(e, value, text)} onBlur={hide}
          onKeyDown={e => { if (e.key === "Escape") hide(); }}
          onClick={() => {
            hide();
            if (selected === value) {
              choose("");
              if (mode) turnOff();
            } else if (twin || defaultTwin) select(twin || defaultTwin, value);
            else choose(value);
          }}>
          {label}
        </button>
      ))}
      {selected && <span className="imReplyName">
        <VoicePicker state={modelState} allowHuman={false} disabled={disabled}
          label={t("自动回复分身", "Auto-reply twin")} value={twin?.id || ""}
          set={key => {
            const next = roster(modelState).find(x => x.id === key);
            if (next) select(next, selected);
          }} />
      </span>}
      {tip && createPortal(<div role="tooltip" className="imReplyTip" style={tip.style} id={id}>{tip.text}</div>, document.body)}
    </div>
  );
}

function ReplySwitch({ label, twin, enabled, disabled, modelState, select, turnOff, hint, editHint, blocked, openSync }) {
  const [choosing, setChoosing] = useState(false);
  const shown = enabled || (!blocked && choosing);
  const leave = useRef(null);
  const anchor = useRef(null);
  const link = useRef(null);
  useEffect(() => () => clearTimeout(leave.current), []);
  useEffect(() => { if (blocked) setChoosing(false); }, [blocked]);
  useEffect(() => { if (enabled) setChoosing(false); }, [enabled]);
  const id = useId();
  const [tip, setTip] = useState(null);
  function show(event) {
    clearTimeout(leave.current);
    const button = event.currentTarget;
    const rect = button.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const width = Math.min(254, window.innerWidth - 24);
    const left = Math.max(12, Math.min(center - width / 2, window.innerWidth - width - 12));
    setTip({
      edit: button.classList.contains("imReplyName"),
      style: { left, width, bottom: window.innerHeight - rect.top + 9, "--arrow": center - left + "px" },
    });
  }
  function hide() { clearTimeout(leave.current); setTip(null); }
  function later() {
    if (!openSync || tip?.edit) return hide();
    clearTimeout(leave.current);
    leave.current = setTimeout(hide, 220);
  }
  useEffect(() => {
    if (!tip) return;
    window.addEventListener("resize", hide);
    window.addEventListener("scroll", hide, true);
    return () => {
      window.removeEventListener("resize", hide);
      window.removeEventListener("scroll", hide, true);
    };
  }, [tip]);
  const events = {
    onMouseEnter: show,
    onMouseLeave: later,
    onFocus: show,
    onBlur: later,
    onKeyDown: (e) => {
      if (e.key === "Escape") hide();
      if (e.key === "Tab" && !e.shiftKey && link.current) {
        e.preventDefault();
        link.current.focus({ preventScroll: true });
      }
    },
  };
  return (
    <div className="imReplyChoice">
      <button
        {...events}
        type="button"
        role="switch"
        ref={anchor}
        aria-disabled={blocked || undefined}
        aria-checked={shown}
        aria-describedby={tip && !tip.edit ? id : undefined}
        disabled={disabled}
        onClick={(e) => {
          if (blocked) return show(e);
          hide();
          enabled ? turnOff() : setChoosing(!choosing);
        }}
      >
        <span className="imReplyTrack" />
        {label}
      </button>
      {shown && (
        <span className="imReplyName" {...events} onMouseDown={hide}>
          <VoicePicker
            state={modelState}
            label={label + t("分身", " twin")}
            allowHuman={false}
            disabled={disabled}
            value={enabled ? twin?.id || "" : ""}
            set={(id) => {
              hide();
              const next = roster(modelState).find(x => x.id === id);
              if (next) select(next);
            }}
          />
        </span>
      )}
      {tip && !disabled && createPortal(
        <div id={id} className={"imReplyTip" + (openSync && !tip.edit ? " imSyncTip" : "")}
          role="tooltip" style={tip.style}
          onMouseEnter={() => clearTimeout(leave.current)} onMouseLeave={later}
          onFocus={() => clearTimeout(leave.current)} onBlur={later}>
          {tip.edit ? editHint : hint}
          {openSync && !tip.edit && <button ref={link} type="button" onClick={openSync}
            onKeyDown={e => {
              if (e.key === "Escape" || (e.key === "Tab" && e.shiftKey)) {
                e.preventDefault();
                anchor.current?.focus({ preventScroll: true });
                hide();
              }
            }}>
            {t("前往云端同步设置", "Open cloud sync settings")} →
          </button>}
        </div>,
        document.body
      )}
    </div>
  );
}

function FriendForm({
  email,
  company,
  incoming = [],
  outgoing = [],
  busy,
  act,
}) {
  const [address, setAddress] = useState("");
  const [sent, setSent] = useState("");
  const ready = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.trim());
  async function submit(e) {
    e.preventDefault();
    if (!ready || busy) return;
    if (await act("friend_request", { email: address.trim() })) {
      setSent(address.trim());
      setAddress("");
    }
  }
  function reply(requestId, decision) {
    setSent("");
    return act("friend_reply", { requestId, decision });
  }
  return (
    <>
      <form className="friendForm" onSubmit={submit}>
        <label htmlFor="friendEmail">{t("对方的邮箱", "Friend’s email")}</label>
        <div className="imRow">
          <input
            autoFocus
            required
            type="email"
            className="imInput"
            id="friendEmail"
            placeholder="name@example.com"
            maxLength={254}
            disabled={busy}
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              setSent("");
            }}
          />
          <button className="btn primary" disabled={busy || !ready}>
            <UserPlus size={16} />
            {t("发送申请", "Send request")}
          </button>
        </div>
        {sent && outgoing.some((r) => r.email === sent.toLowerCase()) ? (
          <p role="status">
            {t(
              "好友申请已发送，等待对方同意。",
              "Request sent. Waiting for approval."
            )}
          </p>
        ) : (
          <small>
            {company
              ? t(
                  "以「" +
                    company +
                    "」的工作身份添加。对方会看到你的姓名、企业和邮箱，同意后仅与你成为好友，不会加入企业。",
                  "Add as a member of " +
                    company +
                    ". They’ll see your name, company and email. This does not invite them to the company."
                )
              : t(
                  "对方会看到你的名字和联系邮箱",
                  "They’ll see your name and email"
                )}{" "}
            · {email}
          </small>
        )}
      </form>
      <FriendRequests {...{ incoming, outgoing, busy, reply }} />
    </>
  );
}

function Picker({
  friends,
  mode,
  people,
  initial,
  act,
  busy,
  close,
  make,
  code,
  personal,
  go,
  modelState,
  editModels,
  createTwin,
}) {
  const [q, Q] = useState(""),
    [title, T] = useState(mode === "title" ? initial.title : ""),
    [ids, I] = useState(initial ? [initial] : []),
    [entry, E] = useState(""),
    [copied, C] = useState(false);
  const multi = ["group", "add"].includes(mode),
    list = people.filter(
      (x) => match(x.name, q) || match(x.email, q) || match(x.company, q)
    );
  const selected = people.filter((x) => ids.includes(x.id));
  const titles = {
    unhost: tr("停止托管"),
    helpTwin: t("你还没有分身", "You don’t have a twin yet"),
    default: t("默认回复", "Default replies"),
    dm: tr("新建单聊"),
    group: tr("发起群聊"),
    add: tr("添加群成员"),
    friend: personal
      ? t("加好友", "Add friend")
      : t("添加外部好友", "Add external friend"),
    title: tr("修改群名"),
    exit: tr("退出群聊"),
    disband: t("解散群聊", "Disband group"),
    groupAdmin: initial?.groupAdmin ? t("取消管理员", "Remove admin role") : t("设为管理员", "Make admin"),
    kick: tr("移出群聊"),
  };
  const groupName =
    title.trim() ||
    selected
      .slice(0, 3)
      .map((x) => x.name)
      .join("、")
      .slice(0, 34) + tr("的群聊");
  return (
    <div
      className="imShade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <section
        className={mode === "default" ? "imDialog imGrant" : "imDialog"}
        role="dialog"
        aria-label={titles[mode]}
      >
        <header className={mode === "helpTwin" ? "imHelpHeader" : undefined}>
          <h3>{titles[mode]}</h3>
          <button
            className="imIcon"
            aria-label={tr("关闭")}
            disabled={busy}
            onClick={close}
          >
            <X size={19} />
          </button>
        </header>
        {mode === "helpTwin" ? (
          <>
            <p>
              {t("先创建一个分身，让它帮你寻找能解决问题的人。", "Create a twin to find someone who can help with your question.")}
              <br />
              {t("是否联系对方，由你决定。", "You decide whether to contact them.")}
            </p>
            <footer>
              <button className="btn" onClick={close}>{t("暂不创建", "Not now")}</button>
              <button className="btn primary" autoFocus disabled={busy || !createTwin}
                title={t("按回车键进入创建向导", "Press Enter to open the setup wizard")}
                onClick={() => { close(); createTwin(); }}>
                {t("去创建分身", "Create twin")} <CornerDownLeft size={14} aria-hidden="true" />
              </button>
            </footer>
          </>
        ) : mode === "default" ? (
          <DefaultReply {...{ initial, modelState, act, close, busy, editModels, createTwin }} />
        ) : mode === "unhost" ? (
          <StopHosting {...{ initial, act, busy, close }} />
        ) : mode === "friend" ? (
          <>
            <FriendForm {...friends} busy={busy} act={act} />
            <details className="friendCodes">
              <summary>
                {t("使用一次性联系码", "Use a one-time contact code")}
              </summary>
              <div>
                <p>
                  {t(
                    "请私下分享。使用联系码会直接互加好友，双方可见姓名和邮箱，工作身份还会显示企业名称。",
                    "Share privately. Redeeming a code adds both contacts and reveals names, emails and company names for work accounts."
                  )}
                </p>
                {code ? (
                  <>
                    <div className="imRow">
                      <input
                        className="imInput"
                        aria-label={tr("我的联系码")}
                        readOnly
                        value={code}
                        onFocus={(e) => e.target.select()}
                      />
                      <button
                        className="imSub"
                        onClick={async () => {
                          await api("copyAccount", { text: code });
                          C(true);
                        }}
                      >
                        {copied ? <Check size={15} /> : <Copy size={15} />}
                        {copied ? tr("已复制") : tr("复制")}
                      </button>
                    </div>
                    <small>
                      {tr(
                        "24 小时内有效，仅可使用一次。重新生成会使旧码失效。"
                      )}
                    </small>
                  </>
                ) : null}
                <button
                  className="imLink"
                  disabled={busy}
                  onClick={() => {
                    C(false);
                    act("ticket");
                  }}
                >
                  {code ? tr("重新生成") : tr("生成我的联系码")}
                </button>
                <div className="imDivider" />
                <b>{tr("我有对方的联系码")}</b>
                <input
                  className="imInput"
                  placeholder={tr("粘贴 PTC- 联系码")}
                  value={entry}
                  onChange={(e) => E(e.target.value)}
                />
                <footer>
                  <button
                    className="btn primary"
                    disabled={busy || !entry.trim()}
                    onClick={() => act("redeem", { code: entry })}
                  >
                    {tr("添加并聊天")}
                  </button>
                </footer>
              </div>
            </details>
          </>
        ) : mode === "title" ? (
          <form className="imRename" onSubmit={e => {
            e.preventDefault();
            if (!busy && title.trim() && title.trim() !== initial.title)
              act("title", { cid: initial.id, title: title.trim() });
          }}>
            <input
              autoFocus
              className="imInput"
              aria-label={t("群名称", "Group name")}
              onFocus={e => e.target.select()}
              value={title}
              maxLength={40}
              onChange={(e) => T(e.target.value)}
            />
            <footer>
              <button type="button" className="btn" disabled={busy} onClick={close}>
                {tr("取消")}
              </button>
              <button
                type="submit"
                className="btn primary"
                disabled={busy || !title.trim() || title.trim() === initial.title}
              >
                {tr("保存")}
              </button>
            </footer>
          </form>
        ) : mode === "groupAdmin" ? (
          <>
            <p>{initial.groupAdmin
              ? t(`取消「${initial.name}」的管理员身份后，对方将不能解散群聊。`, `Remove ${initial.name}’s permission to disband this group?`)
              : t(`将「${initial.name}」设为管理员后，对方也可以解散群聊。`, `${initial.name} will be able to disband this group.`)}</p>
            <footer>
              <button className="imSub" autoFocus disabled={busy} onClick={close}>{tr("取消")}</button>
              <button className="btn primary" disabled={busy}
                onClick={() => act("group_admin", { cid: initial.cid, peer: initial.id, enabled: !initial.groupAdmin })}>
                {t("确认", "Confirm")}
              </button>
            </footer>
          </>
        ) : mode === "disband" ? (
          <>
            <p className="imDisbandPrompt">
              {t("确定解散「", "Disband “")}<b>{initial.title}</b>{t("」吗？", "”?")}
              <br />
              {t("解散后，所有成员将无法再进入此群或查看群消息。服务端保留历史记录。此操作无法撤销。",
                "All members will lose access to this group and its messages. History remains on the server. This cannot be undone.")}
            </p>
            <footer>
              <button className="imSub" autoFocus disabled={busy} onClick={close}>{tr("取消")}</button>
              <button className="imRed" disabled={busy}
                onClick={() => act("disband", { cid: initial.id, title: initial.title, confirmed: true })}>
                {t("确认解散", "Confirm disband")}
              </button>
            </footer>
          </>
        ) : mode === "exit" || mode === "kick" ? (
          <>
            <p>
              {mode === "exit"
                ? initial?.size === 1
                  ? t("你是最后一位成员。退出后群聊将关闭，聊天记录保留在云端，你将无法再查看。", "You are the last member. Leaving will close the group. History stays in the cloud and you will lose access.")
                  : tr("退出后将无法再查看本群消息。如果你是群主，群主身份会转给下一位成员。")
                : tr("确认将 ") + initial.name + tr(" 移出此群？")}
            </p>
            <footer>
              <button className="imSub" onClick={close}>
                {tr("取消")}
              </button>
              <button
                className="imRed"
                disabled={busy}
                onClick={() =>
                  act(mode, mode === "kick" ? { peer: initial.id } : {})
                }
              >
                {tr("确认")}
                {mode === "exit" ? tr("退出") : tr("移出")}
              </button>
            </footer>
          </>
        ) : (
          <>
            {mode === "group" && (
              <input
                className="imInput"
                value={title}
                onChange={(e) => T(e.target.value)}
                placeholder={tr("群名称（选填）")}
                maxLength={40}
              />
            )}
            <Filter value={q} set={Q} placeholder={tr("搜索姓名")} />
            {multi && (
              <small>
                {mode === "add"
                  ? tr("新成员只能看到加入后的消息。")
                  : t("建群至少需要 3 人（含你），请选择至少 2 位联系人。", "Groups need 3 people including you. Select at least 2 contacts.")}
                {initial && tr("不会带入原来的私聊记录。")}
              </small>
            )}
            <div className="imPeople">
              {list.map((x) => (
                <button
                  key={x.id}
                  disabled={busy}
                  aria-pressed={ids.includes(x.id)}
                  onClick={() =>
                    multi
                      ? I(
                          ids.includes(x.id)
                            ? ids.filter((y) => y !== x.id)
                            : [...ids, x.id]
                        )
                      : make([x.id], "")
                  }
                >
                  <Avatar name={x.name} />
                  <b>{x.name}</b>
                  {x.external && (
                    <span className="imExternal">{t("外部", "External")}</span>
                  )}
                  <span className="imGrow" />
                  {multi ? (
                    <span
                      className={
                        "imCheck " + (ids.includes(x.id) ? "marked" : "")
                      }
                    >
                      {ids.includes(x.id) && <Check size={14} />}
                    </span>
                  ) : (
                    <ChevronRight size={16} />
                  )}
                </button>
              ))}
              {!list.length && (
                <p className="imNo">
                  {q
                    ? tr("未找到联系人")
                    : mode === "add"
                    ? tr("没有可添加的联系人")
                    : personal
                    ? tr("先添加一位联系人")
                    : tr("暂无其他同事")}
                </p>
              )}
            </div>
            {!people.length && mode !== "add" && (
              <button className="imLink" onClick={go}>
                {personal
                  ? t("加好友", "Add friend")
                  : t("添加外部好友", "Add external friend")}
              </button>
            )}
            {multi && (
              <footer>
                <small>
                  {mode === "group"
                    ? t(`共 ${ids.length + 1} 人（含你）`, `${ids.length + 1} including you`)
                    : t(`已选 ${ids.length} 人`, `${ids.length} selected`)}
                </small>
                <span className="imGrow" />
                <button className="imSub" onClick={close}>
                  {tr("取消")}
                </button>
                <button
                  className="btn primary"
                  disabled={busy || ids.length < (mode === "group" ? 2 : 1)}
                  onClick={() =>
                    mode === "group"
                      ? make(ids, groupName)
                      : act("add", { ids })
                  }
                >
                  {mode === "group" ? tr("创建群聊") : tr("确认添加")}
                </button>
              </footer>
            )}
          </>
        )}
      </section>
    </div>
  );
}

export function Messages({
  identity,
  go,
  contacts,
  messageLists,
  setMessageLists,
  chatCache,
  chatPreferences,
  pairInfo: link,
  setPairInfo,
  createTwin,
  initialPeer,
  initialMode,
  resetPeer,
  drafts,
  voices,
  Voices,
  outbox,
  modelState,
  twinChats,
  setTwinChats,
  history,
  run,
}) {
  const { current: me, v } = identity;
  const personal = !me?.tenant;
  const [paired, showPair] = useState(!!initialPeer?.paired);
  useEffect(() => {
    if (contacts) return;
    let live = true;
    const refresh = () =>
      api("team", { action: "pairInfo", space: v.space })
        .then((x) => {
          if (!live) return;
          chatCache.pairs.retain(new Set(x.active && x.room ? [x.room] : []));
          setPairInfo(x);
        })
        .catch(() => {});
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [contacts, v.space]);
  const pairView = modelState && (
    <div className="pairedChat">
      <button className="ltLink" onClick={() => go("pair")}>
        {t("管理专用连接", "Manage connection")}
      </button>
      <Team
        profile={me}
        pairPages={chatCache.pairs}
        pairRoom={link?.room}
        chat
        state={modelState}
        openPair={() => go("pair")}
      />
    </div>
  );
  const [target, Target] = useState(""),
    [drafting, W] = useState(false);

  // A cached list must never mark an opened chat as ready to send or read.
  const listReady = messageLists !== null;
  const { rooms = [], people = [] } = messageLists ?? {};
  const [data, D] = useState({ members: [], lines: [], loaded: false }),
    [cid, Select] = useState(""),
    [openingPeer, setOpeningPeer] = useState(!!initialPeer?.peer),
    [person, Person] = useState(initialPeer?.twin ? "twin:" + initialPeer.twin : ""),
    [category, setCategory] = useState(null),
    [mode, M] = useState(contacts && initialMode === "friend" ? "friend" : ""),
    [seed, Seed] = useState(null),
    [details, Side] = useState(false),
    [menu, Menu] = useState(false),
    [anchor, setAnchor] = useState(null),
    [filter, F] = useState(tr("全部")),
    [q, Q] = useState(""),
    [busy, B] = useState(false),
    [loadingOlder, setLoadingOlder] = useState(false),
    [err, E] = useState(""),
    [code, C] = useState("");
  const box = useRef(null),
    editor = useRef(null),
    focusOnEntry = useRef(!!(initialPeer?.room || initialPeer?.peer)),
    state = useRef({ id: "", after: 0, read: 0, gen: 0 }),
    sending = useRef(false),
    live = useRef(true);
  const { lines, members } = data;

  const canManage = me?.role === "owner";
  const [readings, Readings] = useState({}),
    [autoRead, AutoRead] = useState("");
  const running = useRef(false);

  const [help, setHelp] = useState(() => initialPeer?.findHelp && initialPeer.twin
    ? { id: initialPeer.twin, draft: "", scopes: ["contacts"] }
    : null);
  const myTwins = modelState?.twins ? roster(modelState) : [];
  const twinNames = useMemo(() => new Map(myTwins.map(x => [x.id, displayTwin(x)])), [myTwins]);
  const directoryNames = useMemo(() => new Map(people.map(p => [p.id, p.name])), [people]);
  const memberNames = useMemo(() => new Map(members.map(m => [m.id, m.name])), [members]);
  const userName = id => id === me?.id ? me?.name
    : memberNames.get(id) || directoryNames.get(id) || data.targetNames?.get(id);
  const editModels = twin => go(0, "models:" + twin.id);
  const [dismissedIssue, dismissIssue] = useState(null);
  const issue = data.replyModelIssue;
  const unavailableTwin = issue && myTwins.find(x => x.id === issue.id && x.rev === issue.rev);
  const ownThreads = chatPreferences.twinThreads.map((row) => {
    const profile = myTwins.find((x) => x.id === row.twin);
    return { ...row, id: "twin:" + row.twin, profile,
      title: profile ? displayTwin(profile) : row.name };
  });
  const activeThread = ownThreads.find((row) => row.id === person);
  const chatTwin = myTwins.find((x) => person === "twin:" + x.id)
    || (activeThread && { id: activeThread.twin, name: activeThread.name, archived: true });
  function switchHelp(id) {
    if (!myTwins.some(x => x.id === id)) return;
    chatPreferences.startTwin(id);
    Q("");
    F(tr("全部"));
    Person("twin:" + id);
    setHelp(prev => prev && { ...prev, id });
  }
  useEffect(() => {
    if (help && person !== "twin:" + help.id) setHelp(null);
  }, [person, help?.id]);
  const twinList = useRef(null);
  useLayoutEffect(() => {
    if (!initialPeer?.twin) return;
    Q("");
    if (contacts) setCategory("twins");
    Person("twin:" + initialPeer.twin);
    resetPeer(null);
  }, [contacts, initialPeer]);
  useLayoutEffect(() => {
    twinList.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }, [chatTwin?.id, q]);
  const room = rooms.find((x) => x.id === cid),
    contact = people.find((x) => x.id === person),
    owner = room?.creator === me?.id;

  // Clear a reminder on entry, including deep links that precede the list.
  // Polls and new messages in the already open chat must leave it intact.
  const activeLocal = paired && link?.active ? { paired: true, id: "pair:" + link.room }
    : chatTwin ? { twin: chatTwin.id, id: person } : null;
  useEffect(() => {
    chatPreferences.opened(activeLocal || room);
  }, [activeLocal?.id, room?.id]);

  // Room identities live in memory. On a fresh launch, recover the twin
  // that owns this room's task without overriding a manual voice selection.
  const channel =
    room && data.loaded && !contacts && !paired ? "im:" + cid : null;
  const [checkedRoom, checked] = useState("");
  const findingVoice =
    channel && voices[cid] === undefined && checkedRoom !== channel;
  useEffect(() => {
    if (!findingVoice || !modelState) return;
    let live = true;
    api("skillTask", {
      space: v.space,
      action: "checkpoint",
      channel,
      event: { type: "voices" },
    })
      .then((result) => {
        if (!live) return;
        const id = result.voices?.find((id) =>
          roster(modelState).some((x) => x.id === id)
        );
        if (id)
          Voices((old) =>
            old[cid] === undefined ? { ...old, [cid]: id } : old
          );
      })
      .catch((error) => {
        if (live) E(error.message);
      })
      .finally(() => {
        if (live) checked(channel);
      });
    return () => {
      live = false;
    };
  }, [channel, !!findingVoice, !!modelState, v.space]);
  const myAgent = members.find((m) => m.id === me?.id);
  const enabled = !!myAgent?.enabled;
  const onlineTwin = enabled && roster(modelState).find(x => x.name === myAgent.replyName);
  const followup = data.loaded && data.followup?.cid === cid ? data.followup : null;
  const reviewTwin = followup && roster(modelState).find(x => x.id === followup.twin && x.rev === followup.rev);
  const speaker = !followup && onlineTwin && voices[cid] === onlineTwin.id ? onlineTwin : null;
  const isAgent = !!speaker;
  const actor = driverState(modelState, speaker);
  const draftKey = cid + (speaker ? ":" + speaker.id + ":" + speaker.rev : "");
  // Pending bubbles never enter the cache, read cursor or pagination history.
  const queued = useSyncExternalStore(outbox.subscribe, outbox.read);
  const outgoing = queued.filter(item => item.cid === cid);
  const sendingHere = outgoing.some(item => !item.seq && !item.error);
  const A = drafts.update;
  useEffect(() => outbox.onIdle(() => {
    if (live.current) void sync();
  }), [outbox, v.space]);
  const [files, setFiles] = useState({});
  const file = files[draftKey];
  const selectFile = item => setFiles(old => ({ ...old, [draftKey]: item }));
  const name = (x) =>
    x.twin || x.grouped || x.paired
      ? x.title
      : directoryNames.get(x.peer) || tr("联系人");
  const task = useTwinTask(
    v.space,
    reviewTwin || speaker,
    reviewTwin ? driverState(modelState, reviewTwin) : actor,
    findingVoice ? null : channel,
    reviewTwin ? null : (query) => {
      A((old) =>
        old[draftKey]?.trim() === query ? { ...old, [draftKey]: "" } : old
      );
    },
    room ? name(room) : ""
  );
  const writing = drafting || task.busy || !!findingVoice;
  const text = useSyncExternalStore(drafts.subscribe, () => speaker ? drafts.read()[draftKey] || "" : "");
  const hasText = useSyncExternalStore(drafts.subscribe, () => !!drafts.read()[draftKey]?.trim());
  const waitingForSend = sendingHere && !hasText && !file;
  const count = useSyncExternalStore(drafts.subscribe, () => {
    const length = drafts.read()[draftKey]?.length || 0;
    return length > 900 ? length : 0;
  });
  const work = me?.tenant;
  const bots = members.filter(
    (m) => (m.enabled || m.hosted) && m.id !== me?.id
  );
  const directed = room?.grouped
    ? bots.find((m) => m.id === target)
    : bots.find((m) => m.id !== me?.id);
  const readKey = JSON.stringify([
    cid,
    directed?.id,
    actor.provider,
    actor.model,
    draftKey,
  ]);
  const canSetReply = myAgent && data.byAccount && modelState && data.loaded;
  // Only the reply toolbar can use the list snapshot. Sending, tasks and
  // the details drawer still require the opened room's own sync.
  const direct = !!room?.peer && !room.grouped && !room.legacy;
  const preview = direct && !data.loaded && (room.replyControls || room.replyPreview);
  const showReplies = canSetReply || (preview && modelState);
  const replyEnabled = preview ? preview.enabled : enabled;
  const replyTwin = preview
    ? replyEnabled && roster(modelState).find(x => x.name === preview.replyName)
    : onlineTwin;
  const offline = !room?.grouped && (preview ? preview.offline : data.offlineShare);
  // Allow at most three polling intervals. Merged chats must first show
  // any legacy permissions that changing the reply mode would revoke.
  const verifying = !!preview && (!room.replyControls || room.ids?.length > 1 ||
    Date.now() - (messageLists.syncedAt || 0) >= 15000);
  function setReply(twin, groupMode) {
    const chosen = driverState(modelState, twin);
    if (!groupMode && !chosen.model) return E(t("请先为该分身配置模型", "Configure this twin’s model first"));
    return act("enable", {
      twin: refTwin(twin),
      driver: [chosen.provider, chosen.model],
      include: 0,
      persistent: true,
      memory: false,
      sources: [],
      // Canonical account DMs have two human members. The server verifies
      // the exact audience again before issuing a persistent grant.
      audience: preview ? [me.id + "10", room.peer + "10"].sort()
        : members.map(x => x.id + Number(x.human) + Number(x.bot)).sort(),
      group: !!room.grouped,
      ...(room.grouped && {groupMode}),
    });
  }
  const remoteMember = members.find((m) => m.id === room?.peer);
  const status = (member) =>
    member?.offlineName
      ? t("离线 · ", "Offline · ") + member.offlineName + t(" · 使用我的模型", " · Using my model")
      : member?.noOfflineTwin
      ? t("离线 · 本人回复", "Offline · Manual replies")
      : member?.replyName
      ? t("AI · ", "AI · ") + member.replyName + t(" 接管", " responding")
      : t("本人回复", "Human replies");
  const request = (op, args) =>
    api("team", {
      space: v.space,
      action: "accounts",
      command: "im_" + op,
      byAccount: true,
      ...args,
    });
  const call = async (op, args) => (await request(op, args)).result;
  function dialog(m = "", initial = null) {
    setAnchor(null);
    M(m);
    Seed(initial);
    Menu(false);
    E("");
  }
  function choose(id) {
    setOpeningPeer(false);
    if (id && id === state.current.id) chatPreferences.opened(room);
    if (id && id === state.current.id && state.current.syncing) return;
    if (id && id === state.current.id && data.loaded) {
      sync(0, true);
      return;
    }
    Person("");
    showPair(false);
    const selected = id && rooms.find((x) => x.id === id);
    // A background membership update may have revoked a group or changed
    // its history boundary. Check the latest local copy before rendering it.
    const channel = selected && (v.localChatHistory || (v.localDM && !selected.grouped))
      ? roomKey(selected) : null;
    const cached = selected && !(channel && selected.grouped) && chatCache.rooms.get(roomKey(selected));
    state.current = { id, after: 0, read: 0, gen: 0, cached: !!cached, channel, opening: !!channel };
    AutoRead("");
    Readings({});
    Target("");
    Select(id);
    Side(false);
    F(tr("全部"));
    Q("");
    dialog();
    D({
      lines: cached?.lines ?? [], targetNames: cached?.targetNames,
      members: [], loaded: false, cached: !!cached,
    });
    sync(0, !!cached || (!id && listReady));
  }
  async function localPage(s, before) {
    const response = await request("local", {
      cid: s.id, ...(before ? { before, start: s.start } : {}),
    }).catch(() => null);
    const page = response?.result;
    if (!page || sessionKey(response) !== sessionKey(v) ||
        JSON.stringify(page.channel) !== s.channel) return null;
    return page;
  }
  async function older(before) {
    const s = state.current;
    if (!s.channel) return sync(before);
    if (s.paging) return;
    s.paging = true;
    setLoadingOlder(true);
    try {
      const page = await localPage(s, before);
      if (!live.current || state.current !== s) return;
      if (!page) return await sync(before);
      if (page.start !== s.start || !page.lines.length) return;
      trackAuthors(s, page.lines);
      if (box.current) s.anchor = box.current.scrollHeight - box.current.scrollTop;
      D(old => old.lines[0]?.seq !== before ? old : {
        ...old, lines: [...page.lines, ...old.lines], hasOlder: page.hasOlder,
      });
    } finally {
      s.paging = false;
      if (live.current && state.current === s) setLoadingOlder(false);
    }
  }
  async function cloudPage(args, current) {
    if (!v.localChatHistory && !v.localDM) return request("sync", args);
    // Network work runs outside the serialized desktop bridge. A click on
    // another room can still read SQLite while this request is in flight.
    let ticket;
    while (current()) {
      const response = await request("sync", { ...args, background: true, ticket });
      ticket = response.result?.pendingChat;
      if (!ticket) return response;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    if (ticket) request("sync", { ...args, background: true, ticket, discard: true }).catch(() => {});
  }
  async function sync(before = 0, background = false) {
    const s = state.current;
    if (!me || !live.current) return;
    const g = ++s.gen;
    s.syncing = true;
    const current = () => live.current && state.current === s && s.gen === g;
    setLoadingOlder(!!before);
    try {
      if (s.opening && !before) {
        const page = await localPage(s);
        if (!current()) return;
        s.opening = false;
        if (page) {
          trackAuthors(s, page.lines, true);
          s.start = page.start;
          s.after = page.lines.at(-1)?.seq ?? 0;
          s.cached = background = true;
          D(old => ({ ...old, lines: page.lines, targetNames: new Map(page.targetNames),
            hasOlder: page.hasOlder, cached: true }));
        }
      }
      const authorSeqs = !before && s.id && nextAuthors(s.authors);
      const response = await cloudPage({
        cid: s.id,
        ...(authorSeqs ? { authorSeqs } : {}),
        ...(before ? { before } : { after: s.after }),
        read:
          !before &&
          !s.cached && document.visibilityState === "visible" &&
          document.hasFocus()
            ? s.read
            : 0,
      }, current);
      if (!current()) return;
      if (sessionKey(response) !== sessionKey(v)) return;
      const { rooms, people, ...result } = response.result ?? {};
      if (result.cid != null && result.cid !== s.id) return;
      if (!Array.isArray(people)) throw Error(tr("通讯录数据异常"));
      if (!Array.isArray(rooms)) throw Error(tr("会话列表数据异常"));
      chatCache.rooms.retain(new Set(rooms.map(roomKey)));
      setMessageLists(messageListSnapshot(response.result));
      if (response.friendPending !== v.friendPending || response.unread !== v.unread)
        identity.update(response);
      // Old task links may still point to a pre-unification agent channel.
      const merged = rooms.find((x) => x.ids?.includes(s.id));
      if (merged && (merged.legacy || merged.id !== s.id)) {
        const canonical = merged.legacy
          ? (await call("create", { ids: [merged.peer] })).cid
          : merged.id;
        if (live.current && state.current === s && s.gen === g)
          choose(canonical);
        return;
      }
      if (result.gone || (s.id && !rooms.some((x) => x.id === s.id))) {
        outbox.forget(s.id);
        const removed = rooms.find((x) => x.id === s.id);
        if (removed) chatCache.rooms.remove(roomKey(removed));
        s.id = "";
        s.after = 0;
        s.read = 0;
        Select("");
        D({ lines: [], members: [], loaded: false });
        Side(false);
        dialog();
        E(tr("你已离开该会话。"));
        return;
      }
      const entry = rooms.find(x => x.id === s.id);
      if (s.channel && s.after && (s.start !== result.start || roomKey(entry) !== s.channel ||
          (entry.seq !== undefined && (entry.seq ?? 0) < s.after))) {
        s.after = s.read = 0;
        s.cached = false;
        chatCache.rooms.remove(s.channel);
        s.channel = roomKey(entry);
        D({ lines: [], members: [], loaded: false });
        return await sync();
      }
      const extra = result.lines || [];
      if (s.cached && box.current) {
        const el = box.current;
        if (el.scrollHeight - el.scrollTop - el.clientHeight > 32)
          s.keepPosition = true;
      }
      const sameHistory = s.after > result.start && s.start === result.start;
      s.start = result.start;
      s.cached = false;
      if (before && sameHistory && box.current && extra.length) {
        const el = box.current;
        s.anchor = el.scrollHeight - el.scrollTop;
      }
      // A burst larger than one page starts a fresh tail. Its earlier
      // messages remain reachable via "before", without a gap in the list.
      const append = sameHistory && !before && !result.hasOlder;
      const retain = append || (before && sameHistory);
      trackAuthors(s, extra, !retain);
      if (!sameHistory) s.after = s.read = 0;
      if (!before && extra.length) s.after = extra.at(-1).seq;
      D((old) => ({
        ...result,
        authorNames: retain && result.authorNames
          ? { ...old.authorNames, ...result.authorNames } : retain ? old.authorNames : undefined,
        members: result.members || [],
        hasOlder: append ? old.hasOlder : result.hasOlder,
        lines:
          before && sameHistory
            ? [...extra, ...old.lines]
            : append
            ? extra.length
              ? [...old.lines, ...extra]
              : old.lines
            : extra,
        loaded: true,
      }));
      E((x) => (x.startsWith(tr("同步失败")) ? "" : x));
    } catch (e) {
      if (!background && live.current && s === state.current && s.gen === g)
        E(tr("同步失败 · ") + e.message);
      return false;
    } finally {
      if (live.current && state.current === s && g === s.gen) {
        s.syncing = false;
        setLoadingOlder(false);
      }
    }
  }
  useChatPush(!v.locked && v.space, () => sync(0, true),
    () => sending.current || state.current.syncing || state.current.paging);
  useEffect(() => {
    // A connected socket drives delivery. Reconcile occasionally for non-chat
    // changes and fall back to the legacy interval on unsupported servers.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !sending.current &&
          !state.current.syncing && !state.current.paging)
        sync(0, !state.current.id || state.current.cached);
    }, v.chatPush ? 60000 : 5000);
    return () => clearInterval(timer);
  }, [v.chatPush]);
  useEffect(() => {
    live.current = true;
    if (initialPeer && !initialPeer.task && !initialPeer.twin) {
      resetPeer(null);
      if (initialPeer.paired) sync(0, listReady);
      else if (initialPeer.room) choose(initialPeer.room);
      else if (initialPeer.mode) {
        sync(0, listReady);
        dialog(initialPeer.mode);
      } else if (initialPeer.peer) make([initialPeer.peer], "");
      else make([initialPeer]);
    } else sync(0, listReady);
    const wake = () => {
      if (
        document.visibilityState === "visible" &&
        !sending.current &&
        !state.current.syncing && !state.current.paging
      )
        sync(0, !state.current.id || state.current.cached);
    };
    const key = (e) => {
      if (e.key === "Escape" && !sending.current) {
        dialog();
        Side(false);
      }
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("keydown", key);
    return () => {
      live.current = false;
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    if (!initialPeer?.task) return;
    resetPeer(null);
    choose(initialPeer.room);
  }, [initialPeer]);
  useLayoutEffect(() => {
    if (!room || !data.loaded) return;
    chatCache.rooms.put(roomKey(room), {
      lines: lines.slice(-100).map(m => data.authorNames?.[m.seq]
        ? { ...m, twinName: data.authorNames[m.seq] } : m),
      targetNames: memberNames,
    });
  }, [chatCache, room, data.loaded, lines, memberNames, data.authorNames]);
  // Replace the local echo only once the canonical row has rendered.
  useLayoutEffect(() => {
    if (cid && data.loaded) outbox.reconcile(cid, data.start, lines, me.id);
  }, [cid, data.loaded, data.start, lines, me?.id, outbox]);
  useLayoutEffect(() => {
    if (!cid || (!data.loaded && !data.cached)) return;
    const el = box.current;
    if (el) {
      const s = state.current;
      if (s.keepPosition) {
        delete s.keepPosition;
      } else if (s.anchor != null) {
        el.scrollTop = el.scrollHeight - s.anchor;
        delete s.anchor;
      } else {
        el.scrollTop = el.scrollHeight;
        if (data.loaded) s.read = s.after;
      }
    }
  }, [cid, lines[0]?.seq, lines.at(-1)?.seq, data.loaded, data.cached, outgoing.at(-1)?.nonce]);
  // Report the visible tail after rendering, even if no more pushes arrive.
  useEffect(() => {
    if (!v.chatPush || !cid || !data.loaded || !room?.unread) return;
    const view = state.current;
    let timer;
    const acknowledge = () => {
      if (view !== state.current || !view.read || document.visibilityState !== "visible" ||
          !document.hasFocus()) return;
      if (view.syncing || view.paging || sending.current) {
        timer = setTimeout(acknowledge, 250);
        return;
      }
      sync(0, true);
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(acknowledge, 300);
    };
    schedule();
    window.addEventListener("focus", schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", schedule);
    };
  }, [v.chatPush, cid, data.loaded, room?.unread, lines.at(-1)?.seq]);
  function make(ids, title) {
    if (contacts) {
      const direct = rooms.find((x) => !x.grouped && !x.legacy && x.peer === ids[0]);
      resetPeer(direct ? { room: direct.id } : { peer: ids[0] });
      go(6);
      return;
    }
    return act("create", { ids, title: title || "" });
  }
  async function act(op, args = {}) {
    if (sending.current) return;
    const target = state.current;
    sending.current = true;
    B(true);
    E("");
    try {
      let res = await call(op, { cid: target.id, ...args });
      if (op === "default") {
        // A tab switch can cancel the follow-up sync after a successful save.
        const twin = roster(modelState).find(x => x.id === args.twin?.id);
        const defaultReply = twin ? { name: twin.name, local: true } : null;
        setMessageLists(old => old && { ...old, defaultReply });
      }
      if (op === "sync") {
        // An explicit read acknowledges only the last sequence shown in the
        // list. Never load the other room's messages into the selected pane.
        if (!live.current) return;
        if (res.gone) throw Error(tr("你已离开该会话。"));
        chatPreferences.opened(rooms.find(x => x.id === args.cid));
        await sync(0, true);
        return;
      }
      if (op === "enable" || op === "disable")
        Voices(old => ({ ...old, [target.id]: "" }));
      if (op === "disband" || op === "exit") {
        const id = args.cid || target.id;
        outbox.forget(id);
        const departed = rooms.find(x => x.id === id);
        if (departed) {
          chatCache.rooms.remove(roomKey(departed));
          chatPreferences.forget(departed);
        }
        if (!live.current) return;
        setMessageLists(old => old && { ...old, rooms: old.rooms.filter(x => x.id !== id) });
        if (state.current.id === id) choose("");
        else {
          dialog();
          await sync();
        }
        return;
      }
      if (!live.current) return;
      if (op === "friend_request" || op === "friend_reply") {
        if (op === "friend_request" && contacts) {
          Q("");
          setCategory("requests");
          Person("");
        }
        if (op === "friend_reply" && args.decision === "accept") {
          dialog();
          Q("");
          if (contacts) {
            Person(res.peer);
            setCategory(personal ? "people" : "external");
          }
        }
        await sync();
        return true;
      }
      if (op === "ticket") {
        C(res.code);
        return;
      }
      if (op === "redeem") {
        if (contacts) {
          resetPeer(res.peer);
          go(6);
          return;
        }
        res = await call("create", { ids: [res.peer] });
      }
      if (state.current !== target) return;
      if (res.cid) {
        choose(res.cid || "");
        return;
      }
      dialog();
      await sync();
    } catch (e) {
      if (live.current) E(e.message);
      return false;
    } finally {
      sending.current = false;
      if (live.current) {
        B(false);
        if (op === "create") setOpeningPeer(false);
      }
    }
  }
  const [evidence, setEvidence] = useState(null);
  async function fromMemory(confirmed = null) {
    if (!speaker || busy || writing || !text.trim()) return;
    const key = draftKey;
    const view = state.current;
    W(true);
    E("");
    try {
      const result = await api(confirmed ? "ask" : "preview", {
        provider: actor.provider,
        model: actor.model,
        space: v.space,
        query: text,
        compose: true,
        twin: refTwin(speaker),
        ...confirmed,
      });
      if (!live.current || view !== state.current) return;
      if (!result.refs?.length) {
        E(tr(result.reply));
        return;
      }
      if (!confirmed) {
        setEvidence({ ...result, key });
        return;
      }
      A((old) => ({ ...old, [key]: result.reply.slice(0, 1000) }));
    } catch (e) {
      E(e.message);
    } finally {
      if (confirmed) setEvidence(null);
      W(false);
    }
  }
  async function askTwin() {
    if (!speaker || !modelState || busy || writing || !text.trim()) return;
    if (!actor.model) {
      E(t("请先选择模型", "Choose a model first"));
      return;
    }
    const id = draftKey;
    const original = state.current;
    E("");
    // The long-running task owns only its own composer. Do not lock other rooms.
    if (await task.execute(text.trim())) return;
    if (!live.current || state.current !== original) return;
    W(true);
    try {
      const out = await api("imDraft", {
        twin: refTwin(speaker),
        space: v.space,
        body: text,
        provider: actor.provider,
        model: actor.model,
      });
      if (live.current) A((d) => ({ ...d, [id]: out.reply }));
    } catch (e) {
      E(e.message);
    } finally {
      W(false);
    }
  }
  async function interpret(seq, free, view = state.current) {
    if (running.current) {
      E(tr("上一个问题还在解读中，请稍后点击解读。"));
      return;
    }
    running.current = true;
    const name = free ? tr("Cloudflare 免费模型") : modelLabel(actor);
    const active = () => live.current && view === state.current;
    function show(value) {
      if (active()) Readings((old) => ({ ...old, [seq]: { ...value, name } }));
    }
    show({ pending: true });
    try {
      const payload = { cid: view.id, seq };
      const data = await call(free ? "free" : "sources", payload);
      if (!active()) return;
      if (free) show({ reply: data.reply });
      else {
        const result = await api("imInterpret", {
          space: v.space,
          bundle: data,
          ...(speaker ? { twin: refTwin(speaker) } : {}),
          provider: actor.provider,
          model: actor.model,
        });
        if (!active()) return;
        const fresh = await call("sources", payload);
        if (fresh.revision !== data.revision)
          throw new Error(tr("授权已变更，解读已取消。"));
        show({ reply: result.reply });
      }
    } catch (e) {
      show({ error: e.message || tr("解读未完成，请参考原摘要。") });
    } finally {
      running.current = false;
    }
  }
  function send() {
    const body = drafts.read()[draftKey]?.trim() || (file ? t("[附件]", "[Attachment]") : "");
    if (!body || busy || writing || !room || !data.loaded || task.asking) return;
    const view = state.current;
    const args = {
      body, agent: false, target: directed?.id || "",
      ...(file && {attachment:file.id}),
      ...(followup && {followupSeq:followup.seq}),
      ...(speaker && {twin:refTwin(speaker), delegate:true}),
    };
    E("");
    A(old => ({...old, [draftKey]:""}));
    if (file) selectFile(null);
    outbox.send({
      nonce: nonce(), cid, start:data.start, sent: Date.now(), args, file, filename:file?.file.name,
      speaker: speaker?.name,
      onReceipt: !file && directed?.hosted && autoRead === readKey ? seq => {
        if (live.current && state.current === view) void interpret(seq, false, view);
      } : null,
    });
    editor.current?.focus({preventScroll:true});
  }
  function markRead(row) {
    if (row.unread && row.seq)
      return act("sync", { cid: row.id, after: row.seq, read: row.seq });
    chatPreferences.opened(row);
  }
  function removeChat(row) {
    chatPreferences.remove(row);
    if (row.id === (activeLocal?.id || cid)) choose("");
  }
  function openMenu(e, row) {
    e.preventDefault();
    const source = e.currentTarget;
    const bounds = source.getBoundingClientRect();
    const keyboard = !e.clientX && !e.clientY;
    Menu(false);
    setAnchor({ id: row.id, source,
      x: keyboard ? bounds.left + 24 : e.clientX,
      y: keyboard ? bounds.top + bounds.height / 2 : e.clientY });
  }
  // Pair and twin IDs never go through the cloud room reader.
  const pairRows = link?.active ? [{
    paired: true, id: "pair:" + link.room, title: link.peer || link.project,
    preview: t("配对聊天", "Paired chat") + " · " + link.project,
  }] : [];
  const previews = new Map(queued.map(item => [item.cid, item]));
  const filtered = [...pairRows, ...rooms, ...ownThreads]
    .map(row => {
      const item = chatPreferences.flags[chatKey(row)];
      const { pinned, muted, marked } = item || {};
      const latest = previews.get(row.id);
      const preview = latest && (!latest.seq || latest.seq > (row.seq || 0)) ? {
        author: me.name, sent:latest.sent, memberEvent:null,
        preview:(latest.error ? t("[发送失败] ", "[Failed] ") : "") + latest.args.body,
      } : null;
      const author = row.grouped && row.sender && !preview
        ? chatAuthor(row, userName, twinNames, me.id) : row.author;
      return { ...row, author, ...preview, pinned, muted, marked, removed: removed(row, item),
        showUnread: marked || (row.unread > 0 && row.id !== cid) };
    })
    .filter(x =>
      (!x.removed || q.trim()) &&
      (filter === tr("全部") ||
        (filter === tr("未读") ? x.marked || x.unread : x.grouped)) &&
      (match(name(x), q) || match(x.preview, q))
    ).sort((a, b) =>
      Number(!!b.pinned) - Number(!!a.pinned) ||
      Number(!!b.paired) - Number(!!a.paired) ||
      (b.sent || b.created) - (a.sent || a.created)
    );
  const menuRow = anchor && filtered.find(x => x.id === anchor.id);
  const addFriend = () => dialog("friend");
  const addFriendLabel = personal
    ? t("加好友", "Add friend")
    : t("添加外部好友", "Add external friend");
  function showCategory(id) {
    Q("");
    Person("");
    setCategory(id);
  }
  const directory = contacts && buildDirectory({
    work, people, rooms, listReady, category, query: q, match,
    pending: data.incoming?.length ?? v.friendPending,
    twins: modelState?.twins ? myTwins : null,
  });
  const directoryOpen = category || contact || chatTwin;
  const openTwin = (id, findHelp = false) => {
    chatPreferences.startTwin(id);
    resetPeer({ twin: id, findHelp });
    go(6);
  };
  function startHelp() {
    if (!myTwins.length) return dialog("helpTwin");
    const twin = chatTwin && !chatTwin.archived ? chatTwin : currentTwin(modelState);
    openTwin(twin.id, true);
  }
  const messageList = useRef(null);
  const selectedRow = activeLocal?.id || room?.id;
  const visibleSelection = selectedRow && filtered.some(x => x.id === selectedRow);
  useLayoutEffect(() => {
    if (visibleSelection)
      messageList.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selectedRow, visibleSelection]);
  useEffect(() => {
    if (focusOnEntry.current && room && data.loaded && !busy && !writing) {
      focusOnEntry.current = false;
      if (document.activeElement === document.body) editor.current?.focus();
    }
  }, [room?.id, data.loaded, busy, writing]);
  const selector =
    mode === "dm"
      ? people
      : people.filter(
          (x) =>
            !x.external &&
            (mode !== "add" || !members.some((m) => m.id === x.id))
        );
  const groups = () => dialog("group");
  const plus = () => Menu(!menu);
  if (!me && paired) return <div className="ltMain">{pairView}</div>;
  if (!me)
    return (
      <div className="im imTrial">
        <div className="imEmpty">
          <MessagesSquare size={44} />
          <h2>{tr("先选择聊天身份")}</h2>
          <p>
            {t(
              "加入企业后可以找同事，个人和企业空间都可通过邮箱加好友。",
              "Find colleagues or add friends by email in either space."
            )}
          </p>
          <button className="btn primary" onClick={() => go(5)}>
            {tr("登录或加入企业 ")}
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
    );
  return (
    <div
      className={"im " + (contacts ? "imDirectory " : "") +
        ((contacts ? directoryOpen : chatTwin || paired || cid || openingPeer) ? "imOpen " : "") +
        (directory.searching && !contact && !chatTwin ? "imSearching" : "")}
    >
      <aside className="imList">
        <header>
          <h3>{contacts ? tr("通讯录") : tr("消息")}</h3>
          <span className="imGrow" />
          <button
            className="imIcon"
            onClick={() => sync()}
            title={tr("刷新列表")}
          >
            <RefreshCw size={15} />
          </button>
          {contacts && modelState && (
            <ChatHelp key={v.space} space={v.space}
              state={modelState} people={people} go={go} run={run}
              start={startHelp} disabled={!myTwins.length && !createTwin} />
          )}
          {!contacts && messageLists?.byAccount !== false && (
            <button
              className="imIcon imDefault"
              title={t("默认回复", "Default replies")}
              aria-label={t("默认回复", "Default replies")}
              disabled={busy || !modelState || !messageLists?.byAccount}
              onClick={() => dialog("default")}
            >
              <Bot size={16} />
              {t("默认回复", "Defaults")}
            </button>
          )}
          {!contacts && (
            <button
              className="imPlus"
              disabled={busy}
              aria-label={tr("新建会话")}
              onClick={plus}
            >
              <Plus size={19} />
            </button>
          )}
        </header>
        {menu && (
          <>
            <button
              className="imCover"
              aria-label={tr("关闭菜单")}
              onClick={() => Menu(false)}
            />
            <div className="imMenu">
              <button onClick={() => dialog("dm")}>
                <MessageCircle size={16} />
                {tr("新建单聊")}
              </button>
              <button onClick={groups}>
                <Users size={16} />
                {tr("发起群聊")}
              </button>
              <button onClick={addFriend}>
                <UserPlus size={16} />
                {addFriendLabel}
              </button>
              <button onClick={() => go("pair")}>
                <Network size={16} />
                {t("专用连接", "Dedicated connection")}
              </button>
            </div>
          </>
        )}
        <Filter
          value={q}
          set={contacts ? value => {
            Person("");
            Q(value);
          } : Q}
          placeholder={
            contacts
              ? work
                ? t("搜索联系人、分身或群组", "Search directory")
                : t("搜索分身、姓名或邮箱", "Search contacts and twins")
              : tr("搜索会话或最近消息")
          }
        />
        {contacts ? (
          <ContactNav {...{ showCategory, me, canManage, go }}
            categories={directory.categories}
            active={chatTwin ? "twins" : directory.selected.id}
            switcher={chatTwin && { twins: directory.twins,
              current: chatTwin.id, openTwin, twinList, defaultId: modelState?.twins?.active }} />
        ) : (
          <>
            <div className="imTabs">
              {[tr("全部"), tr("未读"), tr("群聊")].map((x) => (
                <button key={x} aria-pressed={x === filter} onClick={() => F(x)}>
                  {x}
                </button>
              ))}
            </div>
            <div className="imRows" ref={messageList}>
              {filtered.map((x) => (
                <button
                  key={x.id}
                  className={x.pinned ? "imPinned" : undefined}
                  aria-pressed={x.paired ? paired : x.twin ? person === x.id : x.id === cid}
                  aria-haspopup="menu"
                  aria-expanded={menuRow?.id === x.id}
                  onContextMenu={e => openMenu(e, x)}
                  onKeyDown={e => {
                    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))
                      openMenu(e, x);
                  }}
                  onClick={() => {
                    if (!x.twin && !x.paired) return choose(x.id);
                    if (activeLocal?.id === x.id) chatPreferences.opened(x);
                    choose("");
                    if (x.paired) showPair(true);
                    else Person(x.id);
                  }}
                >
                  {x.twin ? <span className="imAvatar imTwinAvatar"><Bot size={20} /></span>
                    : <Avatar name={name(x)} group={x.grouped} />}
                  <div className="imGrow">
                    <div className="imRow">
                      <b>{name(x)}</b>
                      {x.removed && <small className="imTwinTag">{t("已移除", "Removed")}</small>}
                      {x.followupReview && <small className="imTwinTag">{t("待补答", "Review")}</small>}
                      {x.twin && <small className="imTwinTag">{t("分身", "Twin")}</small>}
                      {x.external && (
                        <span className="imExternal">
                          {t("外部", "External")}
                        </span>
                      )}
                      {x.pinned && <Pin size={12} className="imPin" aria-label={t("已置顶", "Pinned")} />}
                      {!x.paired && <small>{time(x.sent || x.created)}</small>}
                    </div>
                    <div className="imRow">
                      <span>
                        {x.memberEvent ? membershipText(x, x.author) : x.preview
                          ? (x.grouped ? x.author + "：" : "") + x.preview
                          : x.grouped
                          ? tr("群聊已创建")
                          : tr("点击开始聊天")}
                      </span>
                      {x.muted && <BellOff className="imMuted" size={13} aria-label={t("消息免打扰", "Muted")} />}
                      {x.showUnread && (
                        <i className={x.muted ? "imQuiet" : ""} aria-label={tr("未读")}>
                          {x.unread > 0 ? x.unread : null}
                        </i>
                      )}
                    </div>
                  </div>
                </button>
              ))}
              {(!listReady || !filtered.length) && (
                <p className="imNo">
                  {!listReady ? tr("正在同步…")
                    : q ? tr("没有搜索结果")
                    : filter === tr("未读") ? tr("没有未读消息")
                    : filter === tr("群聊") ? tr("暂无群聊") : tr("暂无会话")}
                </p>
              )}
            </div>
            <button className="imFoot" disabled={busy} onClick={groups}>
              <Users size={16} />
              {tr("发起群聊")}
            </button>
          </>
        )}
      </aside>
      <main className="imPane">
        {paired ? (
          <>
            <button className="imBack" onClick={() => choose("")}>
              <ArrowLeft size={16} />
              {tr("消息")}
            </button>
            {pairView}
          </>
        ) : chatTwin ? (
          <TwinChat key={chatTwin.id} space={v.space} profile={me} state={modelState} twin={chatTwin}
            help={help?.id === chatTwin.id ? help : null} setHelp={setHelp}
            switchHelp={switchHelp} openPeer={id => make([id], "")}
            pages={chatCache.twins}
            go={go} back={() => Person("")} chat={twinChats[chatTwin.id]} setTwinChats={setTwinChats}
            contacts={contacts} run={run} latest={activeThread?.nonce}
            unsynced={history.pending.includes(chatTwin.id)} offline={history.offline} />
        ) : contacts ? (
          <ContactPane
            dialogOpen={mode === "friend"}
            directory={directory}
            {...{ contact, listReady, me, busy, addFriend, addFriendLabel,
              createTwin, openTwin, make }}
            defaultId={modelState?.twins?.active}
            requests={data}
            reply={(requestId, decision) => act("friend_reply", { requestId, decision })}
            select={Person}
            back={() => showCategory(null)}
            openGroup={room => {
              resetPeer({ room });
              go(6);
            }}
          />
        ) : !room && (openingPeer || cid) ? (
          <div className="imEmpty">
            <button className="imBack" onClick={() => choose("")}>
              <ArrowLeft size={16} />
              {tr("消息")}
            </button>
            {tr("正在打开会话…")}
          </div>
        ) : !room && ownThreads.length ? (
          <div className="imEmpty">
            <div className="imArt"><MessagesSquare size={40} /></div>
            <h2>{t("选择会话继续聊天", "Select a conversation")}</h2>
          </div>
        ) : !room ? (
          <div className="imEmpty">
            <div className="imArt">
              <MessagesSquare size={40} />
            </div>
            <h2>{people.length ? tr("找人聊聊") : tr("从第一位联系人开始")}</h2>
            <p>
              {people.length
                ? t(
                    "选择联系人开始聊天。每个人都可以自己决定由本人还是分身回复。",
                    "Choose a contact. Each person controls who replies for them."
                  )
                : work
                ? t(
                    "同事会自动出现在通讯录，也可以添加企业以外的好友。",
                    "Colleagues appear automatically. You can also add external friends."
                  )
                : t(
                    "通过邮箱添加好友，同意后即可聊天。",
                    "Add a friend by email to start chatting."
                  )}
            </p>
            <div className="imRow">
              {people.length ? (
                <>
                  <button className="btn primary" onClick={() => dialog("dm")}>
                    <MessageCircle size={16} />
                    {tr("新建单聊")}
                  </button>
                  <button className="imSub" onClick={groups}>
                    <Users size={16} />
                    {tr("发起群聊")}
                  </button>
                </>
              ) : (
                <button className="btn primary" onClick={addFriend}>
                  <UserPlus size={16} />
                  {work
                    ? t("添加外部好友", "Add external friend")
                    : t("加好友", "Add friend")}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <header className="imHead">
              <button className="imBack" onClick={() => choose("")}>
                <ArrowLeft size={17} />
              </button>
              <Avatar name={name(room)} group={room.grouped} />
              <div className="imGrow">
                <div className="imRow">
                  <h3>
                    {name(room)}
                    {room.grouped ? " (" + room.size + ")" : ""}
                  </h3>
                  {room.external && (
                    <span className="imExternal">{t("外部", "External")}</span>
                  )}
                </div>
                <small>
                  {room.external
                    ? [
                        t("外部好友", "External friend"),
                        people.find((x) => x.id === room.peer)?.company,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : work
                    ? me.company
                    : tr("个人空间")}{" "}
                  ·{" "}
                  {room.grouped
                    ? tr("群聊")
                    : data.loaded
                    ? status(remoteMember)
                    : data.cached
                    ? tr("单聊")
                    : tr("同步中…")}
                </small>
              </div>
              {data.loaded && !room.external && !!room.grouped && owner && (
                <button
                  className="imIcon"
                  title={tr("添加群成员")}
                  onClick={() => dialog("add")}
                >
                  <UserPlus size={18} />
                </button>
              )}
              <button
                className="imIcon"
                title={tr("会话详情")}
                onClick={() => Side(!details)}
              >
                <Ellipsis size={21} />
              </button>
            </header>
            {myAgent && data.legacyReplies && (
              <small className="memState">
                {t(
                  "旧版分身会话仍有授权。重新设置本会话将同时停用旧版自动回复和托管。",
                  "Legacy chats still have reply permissions. Changing this chat’s policy also stops legacy replies and hosting."
                )}
                <button
                  className="imLink"
                  disabled={busy}
                  onClick={() => act("disable")}
                >
                  {t("停用并由本人回复", "Stop and reply myself")}
                </button>
              </small>
            )}
            {myAgent && data.host && (
              <small className="memState">
                {tr("我的分身 · 云端托管")}
                {data.host.cards.length +
                  (data.host.feed?.cards.length || 0)}{" "}
                {tr("条已发布摘要 ·")}{" "}
                {data.host.feed?.marker
                  ? tr("自动同步 · ") + data.host.feed.status
                  : tr("自动同步已关闭")}{" "}
                <button className="imLink" disabled={busy} onClick={() => dialog("unhost", data.host)}>
                  {tr("停止托管")}
                </button>
              </small>
            )}
            {myAgent && data.memory && enabled && data.grant?.local !== 0 && (
              <small className="memState">
                {data.memory.blocked ||
                  tr("经验自动回复 · ") +
                    data.memory.count +
                    tr(" 个授权目录 · ") +
                    data.memory.last +
                    tr("（仅自己可见）")}
              </small>
            )}
            {data.loaded && data.offlineStatus && (
              <small className={data.offlineStatus==="pending"?"memState":"imFailure"}>
                {data.offlineStatus==="pending" ? t("正在用你的模型生成离线分身回复…","Generating an offline reply with your model…") : data.offlineStatus}
              </small>
            )}
            {myAgent && data.agentError && (
              <small className="imFailure">{data.agentError}</small>
            )}
            <div className="imThread" ref={box}>
              {data.hasOlder && lines.length > 0 && (
                <div className="imStamp">
                  <button
                    className="imLink"
                    disabled={loadingOlder || busy}
                    onClick={() => older(lines[0].seq)}
                  >
                    {loadingOlder
                      ? tr("同步中…")
                      : t("加载更早消息", "Load earlier messages")}
                  </button>
                </div>
              )}
              {!lines.length && !outgoing.length && (
                <p className="imNo">
                  {data.loaded || data.cached ? tr("还没有消息，发句问候吧") : tr("同步中…")}
                </p>
              )}
              {lines.map((m, i) => {
                const author = chatAuthor(m, userName, twinNames, me.id, room.peer, data.authorNames?.[m.seq]);
                if (m.memberEvent) return (
                  <div className="imMembership" key={m.seq}>
                    <DayDivider sent={m.sent} previousSent={lines[i - 1]?.sent} />
                    <small title={new Date(m.sent).toLocaleString(locale)}>{membershipText(m, author)}</small>
                  </div>
                );
                const offline = !!m.reply && m.nonce?.startsWith("offline:");
                const mine = offline ? m.sender !== me.id : m.sender === me.id;
                const hosted = !!m.reply && m.nonce?.startsWith("host:");
                const autoCloud =
                  hosted || (!!m.reply && m.nonce?.startsWith("miss:"));
                const asker =
                  hosted &&
                  lines.find((q) => q.seq === m.reply)?.sender === me.id;

                return (
                  <Message
                    key={m.seq}
                    mine={mine}
                    author={author}
                    sent={m.sent}
                    previousSent={lines[i - 1]?.sent}
                    avatar={mine && !m.agent ? <IdentityAvatar profile={me} /> : <Avatar name={author} />}
                    detail={!!m.agent && (
                      !m.reply ? tr(" · 本人委派")
                        : offline ? t(" · 离线分身", " · Offline twin")
                        : m.nonce?.startsWith("followup:") ? t(" · 上线补答", " · Follow-up")
                        : autoCloud ? tr(" · 云端托管")
                        : tr(" · 自动回复")
                    )}
                  >
                    <p>
                      {m.target && !!room.grouped && (
                        <strong>
                          @
                          {userName(m.target) ||
                            tr("已离开的成员")}
                          {tr("的分身")}{" "}
                        </strong>
                      )}
                      {(!m.attachment || !["[附件]", "[Attachment]"].includes(m.body)) && m.body}
                      {m.attachment && <FileCard key={m.attachment.id} space={v.space} file={m.attachment}/>}
                    </p>
                    {asker && data.loaded && (
                      <Reading
                        model={
                          actor.provider === "api"
                            ? "API"
                            : cliName(actor.provider)
                            ? cliName(actor.provider)
                            : actor.provider === "codex"
                            ? "Codex"
                            : actor.provider
                            ? "Ollama"
                            : ""
                        }
                        value={readings[m.reply]}
                        run={(free) => interpret(m.reply, free)}
                        quote={(v) => {
                          Target("");
                          AutoRead("");
                          A((d) => ({
                            ...d,
                            [cid]: [
                              d[cid],
                              tr("【提问方模型解读 · ") +
                                v.name +
                                "】" +
                                v.reply,
                            ]
                              .filter(Boolean)
                              .join("\n")
                              .slice(0, 1000),
                          }));
                          editor.current?.focus();
                        }}
                      />
                    )}
                  </Message>
                );
              })}
              {outgoing.map((item, index) => (
                <div className="imOutgoing" key={item.nonce}>
                  <Message mine sent={item.sent} previousSent={outgoing[index - 1]?.sent || lines.at(-1)?.sent}
                    author={item.speaker ? me.name + " · AI · " + (twinNames.get(item.args.twin?.id) || item.speaker) : me.name}
                    avatar={item.speaker ? <Avatar name={me.name}/> : <IdentityAvatar profile={me}/>}>
                    <p>
                      {item.args.target && !!room.grouped && <strong>@{members.find(m => m.id === item.args.target)?.name}{tr("的分身")} </strong>}
                      {item.args.body}{item.filename && <><br/>{item.filename}</>}
                    </p>
                    {!item.error && !item.seq && <SendStatus since={item.sent}>
                      <span className="imSendingLabel">{t("发送中", "Sending")}</span>
                    </SendStatus>}
                  </Message>
                  {!item.seq && !item.error && item.progress != null && <div className="imStamp">{item.progress}%</div>}
                  {item.error ? <div className="imSendError" role="alert">
                    <span>{item.error}</span>
                    <button className="ltLink" disabled={!data.loaded} onClick={() => outbox.retry(item)}>
                      <RefreshCw size={13}/>{t("重试", "Retry")}
                    </button>
                    <button className="ltLink" onClick={() => outbox.remove(item.nonce)}>{t("移除", "Remove")}</button>
                  </div> : null}
                </div>
              ))}
            </div>
            <div className="imCompose">
              {!file && !!(remoteMember?.offlineName || directed?.hosted) && (
                <small>
                  <Info size={13} />
                  {remoteMember?.offlineName ? (
                    <span>{t("对方离线，使用你的模型和额度回答。根据授权，模型可参考相关记忆和本单聊近期消息。","Your model and quota are used with authorized memories and recent messages from this chat.")}</span>
                  ) : (
                    <label className="hostOpt">
                      <input
                        type="checkbox"
                        disabled={!actor.model || busy}
                        checked={autoRead === readKey}
                        onChange={(e) =>
                          AutoRead(e.target.checked ? readKey : "")
                        }
                      />
                      {tr("每次发送后用我的")}{" "}
                      {actor.provider === "api"
                        ? "API"
                        : cliName(actor.provider)
                        ? cliName(actor.provider)
                        : actor.provider === "codex"
                        ? "Codex"
                        : "Ollama"}
                      {tr(" 解读 · 使用本人额度，仅自己可见")}
                    </label>
                  )}
                </small>
              )}
              <div>
                {followup && (
                  <section className="imFollowup">
                    <div>
                      <strong>{t("上线补答待审核", "Follow-up needs review")} · {followup.name}</strong>
                      <p>{followup.body}</p>
                      <small>{t("审核后由你确认操作并回复对方，结果仅自己可见。", "Review actions and reply yourself. Results are private.")}</small>
                    </div>
                    {reviewTwin && !task.visible && (
                      <button className="imLink" disabled={busy || writing} onClick={async () => {
                        if (!await task.execute(followup.body))
                          E(t("没有匹配的技能或插件，请直接回复。", "No matching tools. Reply manually."));
                      }}>{t("审核处理", "Review")}</button>
                    )}
                    <button className="imLink" disabled={busy || writing}
                      onClick={() => act("followup_dismiss", {seq: followup.seq})}>
                      {t("无需补答", "Dismiss")}
                    </button>
                  </section>
                )}
                {(speaker || reviewTwin) && task.panel}
                {!task.asking && <FileDraft item={file} disabled={busy || writing}
                  remove={() => selectFile(null)}/>}
                {!task.asking && (
                  <MessageInput drafts={drafts} draftKey={draftKey} editor={editor}
                    aria-label={tr("输入消息")}
                    placeholder={
                      isAgent
                        ? t(
                            "回车交给分身，自动匹配技能和插件。结果不会发给对方。",
                            "Enter to match skills and plugins. Results are private."
                          )
                        : tr("发消息给 ") + name(room)
                    }
                    maxLength={1000}
                    disabled={busy || writing}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing &&
                        e.keyCode !== 229
                      ) {
                        e.preventDefault();
                        if (speaker && file) return;
                        if (speaker) askTwin();
                        else send();
                      }
                    }}
                  />
                )}
                {!task.asking && file && speaker && <small>{t("点击委派发送，将附件发到当前会话。","Click Send to share this attachment in the current chat.")}</small>}
                {!task.asking && !file && (count > 900 || speaker) && (
                  <small>
                    {count > 900
                      ? count + "/1000"
                      : t(
                          "Enter 交给分身 · 点击委派发送才会发给对方",
                          "Enter asks the twin · Click Send to share"
                        )}
                  </small>
                )}
                <footer className="imTools">
                  {direct && !data.loaded && !showReplies && (
                    <span className="imReplyPending" role="status">
                      {t("正在同步自动回复和离线自动回复…", "Syncing auto-reply and offline auto-reply…")}
                    </span>
                  )}
                  {showReplies && !!room.grouped && !data.host && (
                    <GroupReplies key={cid}
                      defaultTwin={roster(modelState).find(x => x.name === data.defaultReply?.name)}
                      mode={replyEnabled ? myAgent.groupMode || "mention" : ""}
                      twin={replyTwin} modelState={modelState} disabled={busy || drafting || task.busy}
                      select={setReply} turnOff={() => act("disable")} />
                  )}
                  {showReplies && !room.grouped && !(preview ? preview.hosted : data.host) && (
                    <ReplySwitch
                      label={t("自动回复", "Auto-reply")}
                      enabled={replyEnabled}
                      key={"online:" + cid}
                      modelState={modelState}
                      twin={replyTwin}
                      disabled={busy || drafting || task.busy || verifying}
                      hint={
                        t("你在线时，所选分身会用你的模型和额度回复新消息。", "While online, your twin answers new messages using your model and quota.") +
                        (replyEnabled
                          ? t("关闭后由本人回复，不影响离线设置。", "Turn off to reply yourself. Offline settings stay unchanged.")
                          : t("在右侧选定分身后生效。", "Select a twin on the right to start."))
                      }
                      editHint={t("选择在线回复分身，使用该分身配置的模型。", "Select a twin to reply with its configured model.")}
                      select={setReply}
                      turnOff={() => act("disable")}
                    />
                  )}
                  {showReplies && offline && (
                    <ReplySwitch
                      label={t("离线自动回复", "Offline auto-reply")}
                      enabled={!!offline.enabled && !!offline.syncReady}
                      blocked={!offline.syncReady}
                      openSync={() => { resetPeer({ room: cid }); go(21, "focus"); }}
                      key={"offline:" + cid}
                      modelState={modelState}
                      twin={offline.ref}
                      disabled={busy || verifying || offline.enabled == null}
                      hint={<span>
                        {offline.syncReady
                          ? t("已同步。选择分身后仅对此单聊生效。", "Cloud sync is required and complete. Select a twin for this chat.")
                          : t("请先将本机记忆摘要、技能说明和插件能力说明同步到云端。同步成功前，离线自动回复不可用。", "Sync memory summaries, skill descriptions and plugin capabilities first. Offline replies are unavailable until sync succeeds.")}
                        {offline.history === "summary"
                          ? t("当前仅共享摘要。重新选择分身后可同步授权对话，供对方的模型结合相关片段和本单聊近期消息回答。", "Summaries only. Reselect a twin to enable search and share relevant excerpts and recent messages with the other person’s model.")
                          : offline.history === "pending"
                          ? t("对话同步尚未完成，暂时仅使用摘要和本单聊近期消息。", "Conversation sync is incomplete. Only summaries and recent messages are available.")
                          : t("离线时，服务端检索分身获授权的对话。对方用自己的模型和额度，结合相关片段和本单聊最近 8 条消息回答。上线后可用授权工具补答，敏感操作待审核。关闭会取消待补答。", " Your contact’s model uses relevant excerpts from authorized conversations and up to 8 recent messages in this chat. On return, authorized tools can follow up. Sensitive actions need review. Turning off cancels pending requests.")}
                      </span>}
                      editHint={t("选择分身会同步其获授权的完整对话，供服务端检索。对方可获得相关片段。关闭会删除此单聊的检索副本。", "Selecting a twin syncs authorized conversations for server-side search. Your contact may receive excerpts. Turning off removes this chat’s search copy.")}
                      select={twin => act("offline_set", {
                        peer: room.peer, revision: offline.revision,
                        confirmed: true, enable: true, ref: refTwin(twin),
                      })}
                      turnOff={() => act("offline_set", {
                        peer: room.peer, revision: offline.revision,
                        confirmed: true, enable: false,
                      })}
                    />
                  )}
                  {showReplies && verifying && <span role="status">{tr("同步中…")}</span>}
                  {!!room.grouped && bots.length > 0 && (
                    <select
                      aria-label={tr("提问对象")}
                      value={directed?.id || ""}
                      onChange={(e) => Target(e.target.value)}
                    >
                      <option value="">{tr("@ 分身")}</option>
                      {bots.map((m) => (
                        <option key={m.id} value={m.id}>
                          @{m.name}
                          {" · " + m.replyName}
                          {m.hosted ? tr(" · 云端在线") : ""}
                        </option>
                      ))}
                    </select>
                  )}
                  {speaker && (
                    <small className="ptModelTag" title={modelLabel(actor)}>
                      {actor.model || modelLabel(actor)}
                    </small>
                  )}
                  <span className="imGrow" />
                  {speaker && (
                    <button
                      className="imLink twMemory"
                      disabled={
                        busy ||
                        !actor.model ||
                        writing ||
                        task.asking ||
                        !text.trim() ||
                        text.length > 400
                      }
                      title={t(
                        "预览所选分身的记忆，确认后起草。输入最多 400 字。",
                        "Review this twin’s memory before drafting. Up to 400 characters."
                      )}
                      onClick={() => fromMemory()}
                    >
                      {t("参考记忆", "Use memory")}
                    </button>
                  )}
                  <div className="imSendActions">
                    {speaker && !file && (
                      <button
                        className="imLink"
                        title={t(
                          "自动匹配技能和插件，或起草消息。结果仅本人可见。",
                          "Match a skill or plugin, or draft a message. Results are private."
                        )}
                        disabled={
                          busy ||
                          !actor.model ||
                          !text.trim() ||
                          writing ||
                          task.asking
                        }
                        onClick={askTwin}
                      >
                        <Bot size={15} />
                        {task.paused
                          ? t("待继续", "Paused")
                          : task.asking
                          ? t("待补充", "Awaiting reply")
                          : writing
                          ? tr("处理中")
                          : t("交给分身", "Ask twin")}
                      </button>
                    )}
                    {!task.asking && <AttachButton key={draftKey} disabled={busy || writing || !data.loaded}
                      select={selectFile} error={E}/>}
                    {!task.asking && (
                      <button
                        className="btn primary"
                        disabled={
                          busy || writing || (!hasText && !file) || !data.loaded
                        }
                        onClick={send}
                        aria-busy={waitingForSend}
                      >
                        {waitingForSend ? <LoaderCircle className="ptRotate" size={15} aria-hidden="true" /> : <Send size={15} />}
                        {waitingForSend ? t("发送中", "Sending") : busy
                          ? tr("处理中")
                          : isAgent
                          ? tr("委派发送")
                          : tr("发送")}
                      </button>
                    )}
                  </div>
                </footer>
              </div>
            </div>
            {details && (
              <div className="imDrawer">
                <header>
                  <h3>{room.grouped ? tr("群聊详情") : tr("会话详情")}</h3>
                  <button className="imIcon" onClick={() => Side(false)}>
                    <X size={18} />
                  </button>
                </header>
                {!room.grouped && onlineTwin && (
                  <button className="imRow imLink" disabled={busy || writing} onClick={() => {
                    Voices(old => ({ ...old, [cid]: speaker ? "" : onlineTwin.id }));
                    Side(false);
                  }}>
                    {speaker ? t("返回本人输入", "Write as myself") : t("委派给当前分身", "Delegate to current twin")}
                  </button>
                )}
                {!!room.grouped && owner && (
                  <div className="imRow">
                    <button className="imLink" onClick={() => dialog("title", room)}>
                      {tr("修改群名")}
                    </button>
                    <button className="imLink" onClick={() => dialog("add")}>
                      {tr("添加群成员")}
                    </button>
                  </div>
                )}
                {members
                  .map((m) => ({ ...m, leader: m.id === room.creator }))
                  .map((p) => (
                    <div className="imRow" key={p.id}>
                      {p.id === me.id ? <IdentityAvatar profile={me} /> : <Avatar name={p.name} />}
                      <div className="imMemberInfo">
                        <b>{p.name}</b>
                        {!!room.grouped && (p.leader || !!p.groupAdmin) && (
                          <small className="imRole">{p.leader ? tr("群主") : t("管理员", "Admin")}</small>
                        )}
                        <small>{status(p)}</small>
                      </div>
                      {!!room.grouped && owner && !p.leader && (
                        <div className="imMemberActions">
                          {!!p.human && <button className="imLink" disabled={busy}
                            onClick={() => dialog("groupAdmin", { ...p, cid })}>
                            {p.groupAdmin ? t("取消管理员", "Remove admin role") : t("设为管理员", "Make admin")}
                          </button>}
                          <button className="ltDanger" disabled={busy} onClick={() => dialog("kick", p)}>
                            {tr("移出")}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                {room.grouped ? (
                  <div className="imRow imGroupActions">
                    <button className="ltDanger" onClick={() => dialog("exit", room)}>
                      {tr("退出群聊")}
                    </button>
                    {(owner || !!room.groupAdmin) && <button className="ltDanger" onClick={() => dialog("disband", room)}>
                      {t("解散群聊", "Disband group")}
                    </button>}
                  </div>
                ) : (
                  !room.external && (
                    <button
                      className="imLink"
                      onClick={() => dialog("group", room.peer)}
                    >
                      {tr("另建群聊")}
                    </button>
                  )
                )}
              </div>
            )}
          </>
        )}
      </main>
      {menuRow && (
        <ChatMenu anchor={anchor} row={menuRow} close={() => setAnchor(null)}
          toggle={chatPreferences.toggle} markRead={markRead} busy={busy}
          owner={menuRow.creator === me.id} rename={row => dialog("title", row)}
          remove={removeChat} restore={chatPreferences.opened}
          disband={row => dialog("disband", row)} />
      )}
      {!mode && unavailableTwin && dismissedIssue !== issue.seq && (
        <Modal title={t("分身未能自动回复", "Auto-reply failed")}
          close={() => dismissIssue(issue.seq)}>
          <ReplyModelWarning twin={unavailableTwin} />
          <footer>
            <button className="btn primary" onClick={() => editModels(unavailableTwin)}>
              {t("去设置分身模型", "Set up twin model")}
            </button>
          </footer>
        </Modal>
      )}
      {mode && (mode !== "default" || messageLists?.byAccount) && (
        <Picker
          friends={{
            email:
              me.email || v.profiles.find((x) => x.id === v.loginId)?.email,
            company: me.company,
            incoming: data.incoming,
            outgoing: data.outgoing,
          }}
          key={mode}
          {...{
            mode,
            people: selector,
            initial: mode === "default" ? messageLists?.defaultReply : seed,
            act,
            busy,
            close: () => dialog(),
            make,
            code,
            personal,
            go: addFriend,
            editModels,
            createTwin,
            modelState,
          }}
        />
      )}
      {evidence && evidence.key === draftKey && (
        <Modal
          busy={writing}
          title={t("参考记忆起草", "Draft from memory")}
          close={() => setEvidence(null)}
        >
          <p className="ltHint">
            {t(
              "只生成草稿，检查后再发送。",
              "Review the draft before sending."
            )}
          </p>
          <PreviewSend
            data={evidence}
            provider={actor.provider}
            busy={writing}
            onCancel={() => setEvidence(null)}
            onSend={fromMemory}
          />
        </Modal>
      )}
      {err && (
        <button className="imError" onClick={() => E("")}>
          {err}
          <X size={14} />
        </button>
      )}
    </div>
  );
}
