import { clientProviders } from "./clientModels";
import { displayTwin } from "./twins";
import { ResourceTable, ResourceRow } from "./resourceList";
import { Discovery, Publish } from "./discovery";
import { ExportToLibrary, libraryPage, SaveCopy } from "./exports";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  PenLine,
  Trash2,
  X,
} from "lucide-react";
import { api } from "./drivers";
import { ReplyTodos } from "./twinStats";
import { locale, tr } from "./language";
export const t = (cn, en) => (locale === "en-US" ? en : cn);
const when = (x) =>
  new Date(x).toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const notes = (action, args = {}) => api("experience", { ...args, action });
const directory = (command, args = {}) =>
  api("team", { action: "accounts", command, ...args }).then((x) => x.result);
export function Modal({ title, close, busy, children, open = true }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!open) return;
    el.showModal();
    return () => el.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="wbDialog"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      aria-label={title}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label={tr("关闭")} disabled={busy} onClick={close}>
          <X size={19} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
function Empty({ title, desc, children }) {
  return (
    <div className="wbEmpty">
      <svg viewBox="0 0 124 88" width="122" aria-hidden="true">
        <ellipse cx="62" cy="78" rx="48" ry="5" fill="#e5f4ef" />
        <path
          d="M17 50 31 20h60l15 30v18H17z"
          fill="#b1e1d5"
          stroke="#58a999"
          strokeWidth="1.5"
        />
        <g transform="rotate(-9 60 34)">
          <rect
            x="34"
            y="8"
            width="53"
            height="57"
            rx="6"
            fill="white"
            stroke="#60ad9a"
            strokeWidth="1.6"
          />
          <path
            d="M46 21h18m-18 9h29m-29 9h24"
            stroke="#a7d9ce"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
        <path
          d="M17 50h27l6 9h24l6-9h26v18a6 6 0 0 1-6 6H23a6 6 0 0 1-6-6z"
          fill="#e4f8f2"
          stroke="#58a999"
          strokeWidth="1.6"
        />
        <path
          d="m100 5 2.4 7.4L110 15l-7.6 2.6L100 25l-2.6-7.4L90 15l7.4-2.6z"
          fill="#0e9f85"
        />
      </svg>
      <h3>{title}</h3>
      <p>{desc}</p>
      {children}
    </div>
  );
}
export function Workbench({
  replyTodos = [],
  matchTarget,
  identity,
  state,
  go,
  openChat,
  saveNote,
  run,
  busy,
  err,
  setNotice,
}) {
  const [team, Team] = useState(null),
    [issues, Issues] = useState([]),
    [fail, E] = useState(""),
    [editor, Edit] = useState(null),
    [title, T] = useState(""),
    [body, B] = useState(""),
    [sending, W] = useState(false);
  const seq = useRef(0);
  async function load() {
    const id = ++seq.current;
    try {
      const [p, m] = await Promise.all([
        api("team", { action: "todos" }),
        api("twin", { action: "review" }),
      ]);
      if (id !== seq.current) return;
      setNotice(p.count || 0);
      Team(p);
      Issues(m.items || []);
      E("");
    } catch (e) {
      if (id === seq.current) E(e.message);
    }
  }
  useEffect(() => {
    load();
    const timer = setInterval(load, 8000);
    return () => {
      seq.current++;
      clearInterval(timer);
    };
  }, [state?.mind?.version]);
  async function send(action, id) {
    if (sending) return;
    W(true);
    try {
      await api("team", {
        action,
        room: team.room,
        id,
        ...(action === "answer" ? { title, body } : {}),
      });
      Edit(null);
      await load();
    } catch (e) {
      E(e.message);
    } finally {
      W(false);
    }
  }
  const pending =
    identity.current?.role === "owner" ? identity.v.skillPending || 0 : 0;
  const follow = state?.mind?.followups || [];
  const [meetRefresh, reloadMeet] = useState(0),
    [meetCount, countMeet] = useState(0),
    [reuse, draftReuse] = useState(null);
  const count =
    (state?.todos?.length || 0) + replyTodos.length + meetCount + pending + follow.length + issues.length + (team?.count || 0);
  const blocked = !!busy || sending;
  return (
    <div className="wb wbTasks">
      <header className="wbHead">
        <div>
          <h2>
            {t("待办", "Tasks")}
            {count > 0 ? " · " + count : ""}
          </h2>
          <p>
            {t(
              "通过分身添加的本机待办，以及需要你确认、补充或审核的事项。",
              "Local tasks created with your twin and items that need your attention.",
            )}
          </p>
        </div>
        <button
          className="wbIcon"
          disabled={blocked}
          title={tr("刷新")}
          onClick={() => {
            load();
            reloadMeet((i) => i + 1);
          }}
        >
          <RefreshCw size={16} />
        </button>
      </header>
      {identity.current?.tenant && (
        <Discovery
          key={identity.v.space}
          tasks
          target={matchTarget}
          showLibrary={(match) => go(10, "", match)}
          identity={identity}
          state={state}
          refresh={meetRefresh}
          onCount={countMeet}
          openDraft={draftReuse}
        />
      )}
      {reuse && (
        <DraftSkill
          note={reuse}
          {...{ identity, go }}
          close={() => draftReuse(null)}
        />
      )}
      {(fail || err) && (
        <p className="ltWarn" role="alert">
          {fail || err}
        </p>
      )}
      <section className="wbPanel">
        {!team && !fail && <p className="wbLoading">{tr("同步中…")}</p>}
        {team && !count && !fail && !matchTarget && (
          <Empty
            title={t("暂无待办", "All caught up")}
            desc={t(
              "新消息和群聊未读请在「消息」查看。",
              "Unread chats are in Messages.",
            )}
          />
        )}
        {state?.todos?.map(item => {
          const owner = state.twins.items.find(x => x.id === item.twin);
          const actor = owner || state.twins.items[0];
          return <article className="wbItem" key={"own:" + item.id}>
            <div className="wbMeta"><b className="wbPending">{t("本机待办", "Local task")}</b>{owner?.name}</div>
            <h3>{item.title}</h3>
            <div className="wbActions">
              {owner && <button onClick={() => openChat({ twin: owner.id })}>{t("和分身继续聊", "Continue with twin")}</button>}
              <button disabled={blocked || !actor} onClick={() => run("twin", {
                action: "finishTodo", confirmed: true, id: item.id, title: item.title,
                ref: { id: actor.id, rev: actor.rev },
              })}>{t("标为完成", "Mark done")}</button>
            </div>
          </article>;
        })}
        <ReplyTodos twins={replyTodos} usage={state?.replyUsage} run={run} busy={blocked} err={err}/>
        {!!team?.verify && (
          <button className="wbNotice" onClick={() => go("pair", "tasks")}>
            {t("确认双人配对", "Confirm pairing")} · {team.project} ·{" "}
            {team.peer}
            <ArrowRight size={15} />
          </button>
        )}
        {pending > 0 && (
          <button
            className="wbNotice taskSkills"
            onClick={() => go(12, "requests")}
          >
            <ShieldCheck size={16} />
            {t("企业技能审核", "Team skill review")} · {pending}
            <ArrowRight size={15} />
          </button>
        )}
        {issues.map((x) => {
          const p = state?.twins?.items.find((v) => v.id === x.twin);
          const resolve = (action) =>
            run("twin", {
              action,
              ref: { id: p.id, rev: p.rev },
              id: x.id,
              summary: x.summary,
              prior: x.prior,
            });
          return (
            <article className="wbItem" key={x.id}>
              <div className="wbMeta">
                <b className="wbPending">{t("记忆冲突", "Memory conflict")}</b>
                <span>{p?.name}</span>
              </div>
              <h3>{x.topic}</h3>
              <p>
                {t("空间已有", "Existing")} · {x.prior}
              </p>
              <p>
                {t("分身提议", "Proposed")} · {x.summary}
              </p>
              <div className="wbActions">
                <button
                  disabled={blocked || !p}
                  onClick={() => resolve("withdraw")}
                >
                  {t("保留原结论", "Keep existing")}
                </button>
                <button
                  disabled={blocked || !p}
                  onClick={() => resolve("accept")}
                >
                  {t("改用新结论", "Use proposal")}
                </button>
                <button onClick={() => go(1, "twin:" + x.twin)}>
                  {t("查看分身记忆", "View twin memory")}
                </button>
              </div>
            </article>
          );
        })}
        {follow.map((x) => (
          <article className="wbItem" key={x.cid}>
            <div className="wbMeta">
              <b className="wbPending">{t("需要补充", "Reply needed")}</b>
              <time>{when(x.stamp * 1000)}</time>
            </div>
            <h3>
              {t(
                "分身没有找到适合分享的经验",
                "Your twin could not answer from approved experience",
              )}
            </h3>
            <div className="wbActions">
              <button onClick={() => openChat({ room: x.cid })}>
                {t("进入会话", "Open chat")}
              </button>
              <button
                disabled={blocked}
                onClick={() => run("twin", { action: "dismiss", ...x })}
              >
                {t("标为完成", "Mark done")}
              </button>
            </div>
          </article>
        ))}
        {(team?.tasks || []).map((x) => (
          <article className="wbItem" key={x.id}>
            <div className="wbMeta">
              <b className="wbPending">
                {x.mine
                  ? t("收到答复", "Answer received")
                  : t("聊天求助", "Chat request")}
              </b>
              <span>
                {team.project} · {team.peer}
              </span>
              <time>{when(x.at * 1000)}</time>
            </div>
            <button
              className="ltLink"
              onClick={() => openChat({ paired: true })}
            >
              {t("打开配对聊天", "Open paired chat")}
            </button>
            <h3>{x.q}</h3>
            {x.card && (
              <div className="wbAnswer">
                <b>{x.card.title}</b>
                <p>{x.card.body}</p>
              </div>
            )}
            <div className="wbActions">
              {x.mine ? (
                <>
                  {x.card && (
                    <button
                      disabled={blocked}
                      onClick={() =>
                        saveNote({
                          source: "task:" + team.room + ":" + x.id,
                          origin: team.peer + " · " + team.project,
                          title: x.card.title,
                          body: x.card.body,
                          finish: { room: team.room, id: x.id },
                        })
                      }
                    >
                      {t("采纳到经验库", "Save to library")}
                    </button>
                  )}
                  <button disabled={blocked} onClick={() => send("done", x.id)}>
                    {tr("结束问题")}
                  </button>
                </>
              ) : (
                <button
                  disabled={blocked}
                  onClick={() => {
                    T("");
                    B("");
                    Edit(x);
                  }}
                >
                  {tr("我来补充")}
                </button>
              )}
            </div>
          </article>
        ))}
      </section>
      {editor && (
        <Modal title={tr("我来补充")} close={() => Edit(null)} busy={sending}>
          <p>{editor.q}</p>
          <label>
            {t("标题", "Title")}
            <input
              maxLength={48}
              value={title}
              onChange={(e) => T(e.target.value)}
            />
          </label>
          <label>
            {t("回复内容", "Reply")}
            <textarea
              rows={5}
              maxLength={600}
              value={body}
              onChange={(e) => B(e.target.value)}
            />
          </label>
          {fail && <p className="ltWarn">{fail}</p>}
          <footer>
            <button
              className="btn primary"
              disabled={blocked || !body.trim() || !title.trim()}
              onClick={() => send("answer", editor.id)}
            >
              {t("发送给提问人", "Send to requester")}
            </button>
          </footer>
        </Modal>
      )}
    </div>
  );
}

export function NoteEditor({ draft, close, saved, state }) {
  const people = !draft.shared && state?.twins?.items;
  const [owner, setOwner] = useState(draft.ownerTwin || (!draft.id && people && state.twins.active) || "");
  const [title, T] = useState(draft.title || ""),
    [body, B] = useState(draft.body || ""),
    [busy, W] = useState(false),
    [err, E] = useState("");
  async function save() {
    W(true);
    try {
      const { ownerTwin, ...note } = draft;
      const changed = people && owner !== (ownerTwin || "");
      await notes("save", { ...note, title, body, ...(changed ? { ownerTwin: owner } : {}) });
      saved();
    } catch (e) {
      E(e.message);
    } finally {
      W(false);
    }
  }
  return (
    <Modal
      title={
        draft.id
          ? t("编辑经验", "Edit note")
          : t("新增经验", "New note")
      }
      close={close}
      busy={busy}
    >
      <p className="ltHint">
        {t(
          "笔记仅保存在此设备的当前空间，不会自动分享或用于自动回复。",
          "Saved on this device in the current space. Excluded from automatic sharing and replies.",
        )}
      </p>
      {people && (
        <label>
          {t("所属分身", "Twin")}
          <select value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">{t("未关联", "Unassigned")}</option>
            {owner && !people.some((p) => p.id === owner) && (
              <option value={owner} disabled>{t("分身已移除", "Twin removed")}</option>
            )}
            {people.map((p) => <option key={p.id} value={p.id}>{displayTwin(p)}</option>)}
          </select>
          <small>{t("仅标注归属，不改变读取权限。", "This label does not change access.")}</small>
        </label>
      )}
      {draft.source?.startsWith("memory:") && (
        <p className="ltHint">
          {t(
            "这条经验与来源关联，移除原记忆也会移除编辑后的内容。",
            "This note, including edits, is removed with its source memory.",
          )}
        </p>
      )}
      <label>
        {t("标题", "Title")}
        <input
          maxLength={120}
          value={title}
          onChange={(e) => T(e.target.value)}
        />
      </label>
      <label>
        {t("经验内容", "Notes")}
        <textarea
          maxLength={6000}
          rows={8}
          value={body}
          onChange={(e) => B(e.target.value)}
        />
      </label>
      {err && <div className="ltWarn">{err}</div>}
      <footer>
        <button className="btn" disabled={busy} onClick={close}>
          {tr("取消")}
        </button>
        <button
          className="btn primary"
          disabled={!title.trim() || !body.trim() || busy}
          onClick={save}
        >
          <Check size={15} />
          {t("保存笔记", "Save note")}
        </button>
      </footer>
    </Modal>
  );
}
function DraftSkill({ note, identity, go, close }) {
  const { current: me, v } = identity,
    admin = me.role === "owner",
    targets = v.profiles.filter((p) => p.role === "personal");
  const [name, N] = useState("practice-" + String(note.id).slice(0, 12)),
    [description, D] = useState(note.title.replace(/\s+/g, " ")),
    [steps, S] = useState(note.body),
    [target, T] = useState(""),
    [reason, R] = useState(""),
    [ok, A] = useState(false),
    [busy, B] = useState(false),
    [err, E] = useState("");
  const body =
    "---\nname: " +
    name +
    "\ndescription: " +
    JSON.stringify(description.trim()) +
    "\n---\n\n" +
    steps.trim() +
    "\n";
  const valid =
    /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) &&
    description.trim() &&
    steps.trim() &&
    (admin || (target && reason.trim()));
  async function send() {
    B(true);
    try {
      await directory(admin ? "skill_publish" : "skill_apply", {
        source: note.reuse ? "reuse" : "experience",
        noteId: note.id,
        revision: note.revision,
        name,
        body,
        target,
        reason,
        confirmed: true,
        space: v.space,
      });
      go(12, admin ? "catalog" : "requests");
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  return (
    <Modal
      title={t("整理为 Skill", "Create a Skill")}
      close={close}
      busy={busy}
    >
      <p className="ltHint">
        {t(
          "将经验改写为通用步骤，移除姓名、内部链接和敏感细节。请核对将上传的 SKILL.md。",
          "Turn your note into reusable steps. Remove private details and review the SKILL.md before uploading.",
        )}
      </p>
      <div onChange={() => A(false)}>
        <label>
          {t(
            "名称 · 小写英文、数字和短横线",
            "Name · lowercase letters, digits and hyphens",
          )}
          <input
            maxLength={64}
            value={name}
            onChange={(e) => N(e.target.value)}
          />
        </label>
        <label>
          {t("适用场景", "When to use")}
          <input
            maxLength={180}
            value={description}
            onChange={(e) => D(e.target.value)}
          />
        </label>
        <label>
          {t("操作步骤", "Steps")}
          <textarea
            rows={6}
            value={steps}
            maxLength={6000}
            onChange={(e) => S(e.target.value)}
          />
        </label>
        <details>
          <summary>{t("预览提交内容", "Preview submission")}</summary>
          <pre>{body}</pre>
        </details>
        {!admin &&
          (!targets.length ? (
            <button className="ltLink" onClick={() => go(5)}>
              {tr("先登录或注册个人账号")}
            </button>
          ) : (
            <>
              <label>
                {tr("接收副本的个人账号")}
                <select value={target} onChange={(e) => T(e.target.value)}>
                  <option value="">{tr("选择接收的个人账号")}</option>
                  {targets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.id.slice(-6)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("申请理由", "Reason")}
                <input
                  maxLength={200}
                  value={reason}
                  onChange={(e) => R(e.target.value)}
                />
              </label>
            </>
          ))}
      </div>
      <label className="wbConsent">
        <input
          type="checkbox"
          checked={ok}
          onChange={(e) => A(e.target.checked)}
        />
        {admin
          ? t(
              "确认上传至当前企业的技能库，所有在职成员可见。",
              "Upload this version for all current organization members.",
            )
          : t(
              "将文件、申请理由和接收账号提交管理员，审核通过后才复制到个人账号。",
              "Send the file, reason and recipient to the administrator. A personal copy requires approval.",
            )}
      </label>
      {err && <div className="ltWarn">{err}</div>}
      <footer>
        <button
          disabled={!valid || !ok || busy}
          className="btn primary"
          onClick={send}
        >
          {admin ? tr("发布到企业库") : tr("提交企业审核")}
        </button>
      </footer>
    </Modal>
  );
}
function AutoNotes({ a, go, refresh, report, shared }) {
  const [saving, setSaving] = useState(false);
  const unavailable = a.provider === "unavailable";
  const ready = a.count > 0 && !a.paused;
  const running = a.enabled && !a.error;
  const cloud = clientProviders.includes(a.provider);
  async function change(enabled) {
    setSaving(true);
    report("");
    try {
      await notes("auto", { shared, scope: a.scope, enabled, confirmed: true });
      refresh();
    } catch (e) {
      report(e.message);
    } finally {
      setSaving(false);
    }
  }
  const status = !a.count
    ? t("尚未连接记忆来源", "No sources connected")
    : a.paused
      ? t("索引已暂停", "Indexing paused")
      : a.error
        ? t("提炼已暂停", "Extraction paused")
        : !a.enabled
          ? t("未开启", "Off")
          : a.busy
            ? t("正在提炼", "Extracting")
            : a.pending
              ? t("待处理 " + a.pending + " 条", "Pending · " + a.pending) +
                (a.next * 1000 > Date.now()
                  ? t(" · 下批预计 ", " · Next batch around ") +
                    when(a.next * 1000)
                  : "")
              : t("已开启 · 等待新问答", "On · Waiting for new Q&A");
  return (
    <section className="wbPanel wbAuto">
      <div className="wbAutoTop">
        <span>
          <Sparkles size={18} />
          {t("分身自动提炼", "Automatic extraction")}
        </span>
        <small role="status">{status}</small>
      </div>
      <p>
        {t(
          shared
            ? "从共享库已保存的记忆项目中提炼可复用的方法，跳过敏感或依据不足的内容。"
            : "从当前空间已保存的记忆项目中提炼可复用的方法，跳过敏感或依据不足的内容。",
          "Extract reusable methods from past and new Q&A in selected sources. Sensitive or unsupported entries are filtered.",
        )}
      </p>
      <p>
        {unavailable
          ? t(
              "当前分身的模型连接不可用，请在「我的分身」中重新选择。",
              "Choose an available model in My twins.",
            )
          : a.provider === "api"
            ? t(
                "问答摘录会发给所选 API，可能产生费用。每 15 分钟最多 3 条。",
                "Up to three excerpts per 15 minutes go to your API. Charges may apply.",
              )
            : cloud
              ? t(
                  "问答摘录会发送给所选客户端，消耗账号额度。每 15 分钟最多一批，每批最多 3 条。",
                  "Excerpts go to the selected client and use your quota. Up to 3 per 15 minutes.",
                )
              : t(
                  "使用本机模型，每分钟最多处理 3 条，不消耗云端额度。",
                  "Local model only, up to 3 per minute. No cloud quota.",
                )}
      </p>
      {a.error && (
        <p role="alert" className="ltWarn">
          {tr(a.error)}
        </p>
      )}
      <div className="wbAutoFoot">
        {ready && (
          <button className="ltLink" onClick={() => go(2)}>
            {t(
              (shared ? "共享库共 " : "当前空间共 ") + a.count + " 个记忆项目",
              a.count + " saved memory project(s)",
            )}
          </button>
        )}
        {!ready ? (
          <button className="btn primary" onClick={() => go(2)}>
            {!a.count
              ? t("选择记忆来源", "Choose sources")
              : t("前往恢复索引", "Go to indexing")}
          </button>
        ) : (
          !running && (
            <button
              disabled={saving || unavailable}
              className="btn primary"
              onClick={() => change(true)}
            >
              {saving
                ? tr("处理中…")
                : a.error
                  ? t("重新开启", "Restart")
                  : t("开启自动提炼", "Enable extraction")}
            </button>
          )
        )}
        {a.enabled && (
          <button
            disabled={saving}
            className="btn"
            onClick={() => change(false)}
          >
            {t("关闭自动提炼", "Turn off")}
          </button>
        )}
      </div>
    </section>
  );
}
export function Notebook({
  identity,
  go,
  saveNote,
  revision,
  modelState,
  matchTarget,
  managing,
}) {
  const [publish, startPublish] = useState(null),
    [sync, refreshMeet] = useState(0);
  const [result, R] = useState({ items: [], total: 0, loading: true }),
    [q, Q] = useState(""),
    [offset, O] = useState(0),
    [version, V] = useState(0),
    [err, E] = useState(""),
    [source, showSource] = useState(null),
    [failure, report] = useState(""),
    [remove, M] = useState(null),
    [skill, S] = useState(null);
  useEffect(() => {
    let live = true;
    // Only typed searches need debouncing. Start tab reads in this effect.
    const loadPage = () =>
      libraryPage({
        kind: "note", shared: !!identity.shared, space: identity.v.space,
        live: () => live,
        preview: local => R(old => old.items.length ? old : local),
        offset, size: 24, query: q, fresh: version > 0,
        load: start => notes("list", { shared: !!identity.shared, space: identity.v.space, query: q, offset: start }),
      })
        .then((r) => {
          if (live) {
            R(r);
            E(r.warning);
            if (offset && offset >= r.total) O(0);
          }
        })
        .catch((e) => {
          if (live) E(e.message);
        });
    const timer = q ? setTimeout(loadPage, 180) : null;
    if (!q) loadPage();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [revision, version, offset, q, identity.v.space, identity.shared]);
  useEffect(() => {
    Q("");
    O(0);
  }, [revision, managing]);
  const refresh = () => V((v) => v + 1);
  useEffect(() => {
    const a = result.auto;
    if (!a?.enabled || a.paused || a.error) return;
    const timer = setTimeout(
      refresh,
      a.busy || (a.pending && a.next * 1000 <= Date.now()) ? 3000 : 20000,
    );
    return () => clearTimeout(timer);
  }, [result]);
  async function inspect(n) {
    report("");
    try {
      showSource(
        (
          await notes("source", {
            shared: !!identity.shared,
            id: n.id,
            revision: n.revision,
          })
        ).item,
      );
    } catch (e) {
      report(e.message);
    }
  }
  async function del() {
    try {
      await notes("delete", {
        shared: !!identity.shared,
        id: remove.id,
        revision: remove.revision,
        confirmed: true,
      });
      V((v) => v + 1);
    } catch (e) {
      E(e.message);
    } finally {
      M(null);
    }
  }
  return (
    <div className="wb">
      {managing && !identity.shared && (
        <Discovery
          key={identity.v?.space}
          target={matchTarget}
          state={modelState}
          identity={identity}
          refresh={sync}
          openDraft={S}
        />
      )}
      {publish && (
        <Publish
          state={modelState}
          note={publish}
          company={identity.current.company}
          close={() => startPublish(null)}
          done={() => {
            startPublish(null);
            refreshMeet((i) => i + 1);
            if (!managing) go(10, "manage");
          }}
        />
      )}
      {managing && result.auto && (
        <AutoNotes
          shared={!!identity.shared}
          a={result.auto}
          {...{ go, refresh, report }}
        />
      )}
      {failure && (
        <p className="ltWarn" role="alert">
          {failure}
        </p>
      )}
      {managing && <div className="wbTools">
          <label className="wbSearch">
            <Search size={15} />
            <input
              type="search"
              aria-label={tr("搜索")}
              placeholder={identity.shared ? t("搜索本机经验", "Search saved notes") : t("搜索经验", "Search notes")}
              value={q}
              maxLength={160}
              onChange={(e) => {
                Q(e.target.value);
                O(0);
              }}
            />
          </label>
      </div>}
      {err && <p role="alert" className="ltWarn">{err} <button onClick={refresh}>{t("重试","Retry")}</button></p>}
      {result.loading && !err ? <p role="status">{tr("正在加载…")}</p> :
      <ResourceTable total={result.total} pending={result.partial && !err}
        count={t(`共 ${result.total} 条经验`, `${result.total} ${result.total === 1 ? "note" : "notes"}`)}
        heading={t("经验内容", "Note")}
        refresh={identity.shared ? refresh : undefined}
        empty={q ? t("没有符合条件的经验", "No matching notes") : t("暂无经验", "No notes yet")}>
        {result.items.map(n => (
          <ResourceRow className="wbItem" key={n.id} title={n.title} body={n.body}
            names={identity.shared ? n.twinNames :
              modelState?.twins?.items.filter(p => p.id === n.ownerTwin).map(displayTwin)}
            missing={identity.shared ? t("未记录", "Unknown") :
              n.ownerTwin && (modelState ? t("分身已移除", "Twin removed") : tr("正在加载…"))}>
            <div className="wbActions">
              {n.approval ? <SaveCopy kind="note" copy={n.approval} reload={refresh} /> : <>
              {n.source?.startsWith("memory:") && (
                <button onClick={() => inspect(n)}>
                  <BookOpen size={14} />
                  {t("查看来源", "View source")}
                </button>
              )}
              <ExportToLibrary
                identity={identity}
                go={go}
                kind="note"
                item={n}
              />
              {identity.current?.tenant && (
                <button className="ltLink" onClick={() => S(n)}>
                  <Sparkles size={15} />
                  {t("整理为 Skill", "Create a Skill")}
                </button>
              )}
              {!identity.shared && identity.current?.tenant && (
                <button onClick={() => startPublish(n)}>
                  <ShieldCheck size={14} />
                  {t("授权企业匹配", "Approve matching")}
                </button>
              )}
              <button onClick={() => saveNote(n)}>
                <PenLine size={14} />
                {t("编辑", "Edit")}
              </button>
              <button onClick={() => M(n)}>
                <Trash2 size={14} />
                {t("删除", "Delete")}
              </button>
              </>}
            </div>
          </ResourceRow>
        ))}
      </ResourceTable>}
      {result.total > 24 && (
        <div className="memoryPages">
          <button className="btn" disabled={!offset} onClick={() => O(offset - 24)}>{tr("上一页")}</button>
          {1 + offset / 24} / {Math.ceil(result.total / 24)}
          <button className="btn" disabled={offset + 24 >= result.total} onClick={() => O(offset + 24)}>{tr("下一页")}</button>
        </div>
      )}
      {source && (
        <Modal
          title={t("来源问答", "Source Q&A")}
          close={() => showSource(null)}
        >
          <p className="ltHint">
            {source.tool} · {source.cwd} · {source.stamp}
          </p>
          <pre>{source.q}</pre>
          <pre>{source.a}</pre>
          <p className="ltHint">
            {t(
              "AI 提炼可能有误，请对照原问答核实。移除这条记忆也会移除关联经验。",
              "Verify AI output against this Q&A. Removing this memory removes its linked note.",
            )}
          </p>
        </Modal>
      )}
      {remove && (
        <Modal
          title={t("删除这条经验？", "Delete this note?")}
          close={() => M(null)}
        >
          <p>{remove.title}</p>
          <footer>
            <button className="btn" onClick={() => M(null)}>
              {tr("取消")}
            </button>
            <button className="btn ltDanger" onClick={del}>
              {t("确认删除", "Delete")}
            </button>
          </footer>
        </Modal>
      )}
      {skill && (
        <DraftSkill note={skill} {...{ go, identity }} close={() => S(null)} />
      )}
    </div>
  );
}
