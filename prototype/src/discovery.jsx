import { useState, useEffect, useRef } from "react";
import {
  Sparkles,
  Search,
  RefreshCw,
  ArrowRight,
  CheckCircle2,
  Users,
  ShieldCheck,
} from "lucide-react";
import { api } from "./drivers";
import { Modal, t } from "./workbench";
import { VoicePicker, currentTwin, roster, refTwin } from "./twins";

const call = (cmd, fields = {}) =>
  api("team", { action: "discovery", cmd, ...fields });
const hook = (action, fields = {}) =>
  api("team", { action, cid: "discovery", ...fields });
const sample = "帮我写支付回调的验收测试，如何避免重复入账？";
const draftOf = (x) => ({
  reuse: true,
  id: x.id,
  title: x.title,
  body: [
    "## 适用条件",
    x.when,
    "",
    "## 操作方法",
    x.method,
    "",
    "## 验证步骤",
    x.verify,
  ].join("\n"),
});

export function Publish({ note, state, close, done, company }) {
  const [data, set] = useState({
      title: note.title,
      method: note.body,
      when: "",
      verify: "",
      contact: false,
    }),
    [who, pick] = useState(currentTwin(state)?.id || ""),
    [ok, confirm] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const twin = roster(state).find((x) => x.id === who);
  const fields = [
    ["title", t("标题", "Title"), 80],
    ["when", t("适用条件", "When it applies"), 100],
    ["method", t("方法摘要", "Method summary"), 200],
    ["verify", t("验证步骤", "How to verify"), 120],
  ];
  async function publish() {
    wait(true);
    try {
      await call("share", {
        ...data,
        noteId: note.id,
        revision: note.revision,
        twin: refTwin(twin),
        confirmed: true,
      });
      done();
    } catch (e) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      title={t("授权企业匹配", "Approve for team matching")}
      close={close}
      busy={busy}
    >
      <p className="ltHint">
        {company} ·{" "}
        {t(
          "仅本企业成员可匹配以下内容和分身署名。请去除敏感细节。发布的是独立副本，修改或删除笔记后仍需在「我的贡献」撤回。",
          "Only members of this organization can match this signed summary. Remove sensitive details. Revoke the independent copy under Contributions even if you edit or delete the note.",
        )}
      </p>
      <div onChange={() => confirm(false)}>
        <VoicePicker state={state} value={who} set={pick} allowHuman={false} />
        {fields.map(([key, label, n]) => (
          <label key={key}>
            {label} · {data[key].length}/{n}
            <textarea
              rows={key === "method" ? 3 : 2}
              value={data[key]}
              maxLength={n}
              onChange={(e) => set({ ...data, [key]: e.target.value })}
            />
          </label>
        ))}
        <label className="meetCheck">
          <input
            type="checkbox"
            checked={data.contact}
            onChange={(e) => set({ ...data, contact: e.target.checked })}
          />
          {t(
            "允许使用者请求我补充适用条件",
            "Allow requests for clarification",
          )}
        </label>
      </div>
      <label className="meetCheck">
        <input
          type="checkbox"
          checked={ok}
          onChange={(e) => confirm(e.target.checked)}
        />
        {t(
          "已核对，允许共享这一版摘要和匹配标签",
          "I approve this summary and matching tags",
        )}
      </label>
      {error && <p className="ltWarn">{error}</p>}
      <footer>
        <button
          className="btn primary"
          disabled={
            busy ||
            !ok ||
            !twin ||
            !fields.every(([k, , n]) => data[k].trim() && data[k].length <= n)
          }
          onClick={publish}
        >
          {t("发布至企业", "Publish to team")}
        </button>
      </footer>
    </Modal>
  );
}
function Automatic({ state, close, changed }) {
  const [cfg, set] = useState(null),
    [error, fail] = useState(""),
    [ids, select] = useState([]),
    [clarify, allow] = useState(false),
    [who, pick] = useState(currentTwin(state)?.id || ""),
    [busy, wait] = useState(false);
  useEffect(() => {
    hook("chatAskState")
      .then(set)
      .catch((e) => fail(e.message));
  }, []);
  const twin = roster(state).find((x) => x.id === who);
  const choices = (state.sources || [])
    .filter((x) => ["Claude Code", "Codex"].includes(x.tool))
    .flatMap((x) =>
      (x.projects || [])
        .filter(
          (p) =>
            state.selected.includes(p.id) &&
            !state.mind?.owners?.[p.id] &&
            (twin?.mode !== "private" || twin.sources.includes(p.id)),
        )
        .map((p) => ({ ...p, tool: x.tool })),
    );
  async function toggle() {
    wait(true);
    try {
      await hook(
        cfg.enabled ? "chatAskOff" : "chatAskOn",
        cfg.enabled
          ? {}
          : { ids, twin: refTwin(twin), confirmed: true, clarify },
      );
      changed(!cfg.enabled);
      close();
    } catch (e) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      title={t("自动找企业经验", "Automatic team matching")}
      close={close}
      busy={busy}
    >
      <p className="ltHint">
        {t(
          "在所选项目安装 Codex 或 Claude Code 提问钩子。仅将识别出的工作标签发到本企业检索。命中时在原对话提供核对提示，完整摘要留在经验库。默认只查询。",
          "Installs prompt hooks for selected projects. Only work tags go to your organization. The original chat receives checklist cues and the library shows the summary. Read-only by default.",
        )}
      </p>
      {cfg?.enabled ? (
        <p>
          {cfg.live ? (
            t(
              "仅监听已授权对话的新问题。钩子未送达时，由本机匹配并在桌面提示。",
              "Only new questions in the approved chat. If the hook is unavailable, matches appear on your desktop.",
            )
          ) : cfg.threadOnly ? (
            t(
              "仅授权一个 Codex 对话，不导入历史。请在 Codex 核对钩子信任状态",
              "One Codex chat only. No history imported. Check hook trust in Codex.",
            )
          ) : (
            <>
              {t("已授权项目", "Approved projects")} · {cfg.ids.length}
            </>
          )}{" "}
          ·{" "}
          {{
            ready: "等待提问",
            returned:
              cfg.receipt?.source === "desktop"
                ? t("本机匹配成功", "Desktop match")
                : t("钩子已返回提示", "Hook returned a hint"),
            sending: "匹配中",
            paused: "已暂停，请重新授权",
            miss: "本次未命中",
            error: "连接失败",
          }[cfg.status] || cfg.status}{" "}
          {cfg.receipt && (
            <span>
              {" "}
              · {new Date(cfg.receipt.at * 1000).toLocaleTimeString()}{" "}
              {cfg.receipt.ref && "#" + cfg.receipt.ref}
            </span>
          )}
          {cfg.clarify && t(" · 已开启匿名追问", " · Automatic clarification")}
        </p>
      ) : (
        <>
          <VoicePicker
            state={state}
            value={who}
            set={(v) => {
              pick(v);
              select([]);
            }}
            allowHuman={false}
          />
          {choices.map((p) => (
            <label className="meetCheck" key={p.id}>
              <input
                type="checkbox"
                disabled={cfg?.blocked?.includes(p.id)}
                checked={ids.includes(p.id)}
                onChange={(e) =>
                  select(
                    e.target.checked
                      ? [...ids, p.id]
                      : ids.filter((id) => id !== p.id),
                  )
                }
              />
              {p.tool} · {p.cwd}
            </label>
          ))}
          <label className="meetCheck">
            <input
              type="checkbox"
              checked={clarify}
              onChange={(e) => allow(e.target.checked)}
            />
            {t(
              "缺少关键条件时，请一位允许追问的贡献者补充说明（匿名，每版一次）",
              "Request missing conditions from one opted-in author, anonymously once per version",
            )}
          </label>
          <p className="ltHint">
            {t(
              "仅可选择当前空间已授权、未绑定其他聊天的项目。若无可选项目，请先在记忆库接入工作来源。持续有效，随时可在此关闭。",
              "Choose a connected project without another chat binding. Connect sources in Memory first. Revoke here at any time.",
            )}
          </p>
        </>
      )}
      {error && <p className="ltWarn">{error}</p>}
      <footer>
        <button
          className="btn primary"
          disabled={busy || !cfg || (!cfg.enabled && (!ids.length || !twin))}
          onClick={toggle}
        >
          {cfg?.enabled
            ? t("关闭自动匹配", "Turn off")
            : t("授权并开启", "Enable matching")}
        </button>
      </footer>
    </Modal>
  );
}
function Evidence({ x, matchedTags }) {
  const query = matchedTags?.length ? matchedTags : x.matchedTags;
  const hits = query?.filter((tag) => x.tags.includes(tag));
  return (
    <>
      <div className="meetBy">
        <Users size={14} />
        {x.author} · {x.twin}{" "}
        <span>
          {x.created
            ? new Date(x.created * 1000).toLocaleDateString() +
              " · #" +
              x.id.slice(0, 8)
            : t("模拟同事", "Simulated")}
        </span>
      </div>
      <h4>{x.title}</h4>
      <div className="meetTags">
        {x.tags.map((k) => (
          <span key={k}>{k}</span>
        ))}
      </div>
      <dl>
        {!!query?.length && (
          <>
            <dt>{t("匹配原因", "Why matched")}</dt>
            <dd>
              {hits.length
                ? t("问题和经验都涉及", "Shared topics · ") + hits.join("、")
                : t("语义相近，请核对适用条件 · ", "Related meaning, check applicability · ") + query.join("、")}
            </dd>
          </>
        )}
        <dt>{t("适用条件", "Applies")}</dt>
        <dd>{x.when}</dd>
        <dt>{t("建议方法", "Method")}</dt>
        <dd>{x.method}</dd>
        <dt>{t("如何验证", "Verify")}</dt>
        <dd>{x.verify}</dd>
        {x.answer && (
          <>
            <dt>{t("本人补充", "Author")}</dt>
            <dd>{x.answer}</dd>
          </>
        )}
      </dl>
    </>
  );
}
function Result({ x, act, draft, busy, matchedTags }) {
  const { state: s } = x;
  return (
    <article className="meetResult">
      <Evidence x={x} matchedTags={matchedTags} />
      <div className="meetActions">
        {s === "new" && (
          <button
            className="btn primary"
            disabled={busy}
            onClick={() => act("adopt")}
          >
            {t("采纳方法", "Adopt")}
          </button>
        )}
        {s === "adopt" && (
          <>
            <b>{t("已采纳 · 待验证", "Adopted · pending")}</b>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => act("verified")}
            >
              {t("已实际验证有效", "Verified in practice")}
            </button>
          </>
        )}
        {s === "verified" && (
          <>
            <b>
              <CheckCircle2 size={14} /> {t("已验证", "Verified")}
            </b>
            <button className="btn primary" disabled={busy} onClick={draft}>
              {t("生成 Skill 草稿", "Draft Skill")}
            </button>
          </>
        )}
        {s === "wrong" && <b>{t("已反馈有误", "Flagged incorrect")}</b>}
        {s === "dismiss" && <b>{t("已忽略", "Ignored")}</b>}
        {s !== "new" && (
          <button className="btn" disabled={busy} onClick={() => act("new")}>
            {s === "dismiss"
              ? t("恢复到待办", "Restore to tasks")
              : t("撤销反馈", "Undo feedback")}
          </button>
        )}
        {!x.asked && !["wrong", "dismiss"].includes(s) && (
          <button
            className="btn"
            disabled={busy || !x.contact}
            title={
              x.contact
                ? t("请本人补充适用条件", "Ask for conditions")
                : t("贡献者未开放追问", "Author has not enabled follow-up")
            }
            onClick={() => act("ask")}
          >
            {x.contact
              ? t("追问适用条件", "Ask for conditions")
              : t("未开放追问", "Follow-up unavailable")}
          </button>
        )}
        {x.asked === 1 && (
          <span>{t("已请求补充", "Clarification requested")}</span>
        )}
        {s !== "wrong" && s !== "dismiss" && (
          <button className="btn" disabled={busy} onClick={() => act("wrong")}>
            {t("反馈有误", "Incorrect")}
          </button>
        )}
        {s === "new" && (
          <button
            className="btn"
            disabled={busy}
            onClick={() => act("dismiss")}
          >
            {t("忽略", "Ignore")}
          </button>
        )}
      </div>
    </article>
  );
}
function Demo({ close }) {
  const [q, input] = useState(sample),
    [data, show] = useState(null),
    [error, fail] = useState(""),
    [step, next] = useState(0);
  const x = data?.match;
  const run = () =>
    call("demo", { query: q })
      .then((v) => {
        show(v);
        next(0);
      })
      .catch((e) => fail(e.message));
  useEffect(() => {
    run();
  }, []);
  return (
    <Modal title={t("体验跨人复用", "Try team matching")} close={close}>
      <div className="meetBox meetDemo">
        <p>
          {t(
            "离线演练 · 3 位模拟同事。不会发送消息、写入经验或提交审批。",
            "Offline simulation with 3 sample colleagues. No messages, saved data or real reviews.",
          )}
        </p>
        <div className="meetSearch">
          <input
            value={q}
            onChange={(e) => {
              input(e.target.value);
              show(null);
              next(0);
            }}
            onKeyDown={(e) => e.key === "Enter" && run()}
          />
          <button className="btn primary" onClick={run}>
            {t("匹配", "Match")}
          </button>
        </div>
        {data && (
          <p>
            {t("识别条件", "Detected")} ·{" "}
            {data.tags.join(" / ") || t("未触发", "No trigger")}
          </p>
        )}
        {x ? (
          <Result
            x={x}
            act={(s) => {
              next(0);
              show({
                ...data,
                match:
                  s === "dismiss"
                    ? null
                    : s === "ask"
                      ? { ...x, asked: 2, answer: x.when }
                      : { ...x, state: s },
              });
            }}
            draft={() => next(1)}
          />
        ) : (
          data && (
            <p>
              {t(
                "没有合适的授权经验，试试「灰度上线有哪些注意事项？」",
                "No match. Try ‘canary deployment’.",
              )}
            </p>
          )
        )}
        {step > 0 && (
          <div className="meetResult">
            <h4>SKILL.md · {t("模拟草稿", "Sample draft")}</h4>
            <pre>{draftOf(x).body}</pre>
            {step === 1 ? (
              <button className="btn primary" onClick={() => next(2)}>
                {t("模拟提交独立审核", "Simulate review")}
              </button>
            ) : step === 2 ? (
              <button className="btn" onClick={() => next(3)}>
                {t("查看模拟审核结果", "View sample review")}
              </button>
            ) : (
              <b>
                {t(
                  "演练完成 · 模拟审核通过，真实申请通过后可在个人技能库查看。",
                  "Simulation complete. Approved skills appear in your personal library.",
                )}
              </b>
            )}
          </div>
        )}
        {error && <p className="ltWarn">{error}</p>}
      </div>
    </Modal>
  );
}
export function Discovery({
  target,
  showLibrary,
  identity,
  state,
  refresh = 0,
  openDraft,
  onCount,
  tasks = false,
}) {
  const org = !!identity.current?.tenant && !identity.shared;
  const [data, set] = useState({ mine: [], inbox: [] }),
    [q, input] = useState(""),
    [notice, tell] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [modal, open] = useState(""),
    [enabled, enable] = useState(false),
    [selected, select] = useState(null),
    [answer, write] = useState(""),
    [link, focus] = useState(target),
    [offset, page] = useState(0),
    [done, complete] = useState(null);
  const seq = useRef(0),
    entry = useRef(null),
    handled = useRef(null),
    space = identity.v?.space;
  const active = link?.space === space ? link?.cardId : "";
  useEffect(() => {
    focus(target);
    page(0);
    complete(null);
    tell("");
  }, [target]);
  const pending = data.mine.filter((x) => x.pending);
  const ready = data.link === link && data.offset === offset;
  const focused =
    ready &&
    active &&
    (data.focused || data.inbox.find((x) => x.id === active));
  const matches = focused
    ? [focused, ...data.inbox.filter((x) => x.id !== active)]
    : data.inbox;
  const inbox = tasks ? matches.filter((x) => x.state === "new") : matches;
  const count = pending.length + (data.total ?? inbox.length);
  async function load() {
    if (!org) return;
    const id = ++seq.current;
    try {
      const v = await call("status", {
        view: tasks ? "tasks" : "library",
        focus: active || "",
        offset,
      });
      if (seq.current === id && v?.mine && v?.inbox) {
        if (offset && !v.inbox.length) {
          page(0);
          return;
        }
        set({ ...v, link, offset });
        fail("");
      }
    } catch (e) {
      if (seq.current === id) {
        set({ mine: [], inbox: [] });
        fail(e.message);
      }
    }
  }
  useEffect(() => {
    load();
    if (org && !tasks)
      hook("chatAskState")
        .then((v) => enable(!!v?.enabled))
        .catch(() => {});
    const tick = () => {
      if (!document.hidden) load();
    };
    const timer = org ? setInterval(tick, 120000) : null;
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      seq.current++;
      window.removeEventListener("focus", tick);
    };
  }, [space, refresh, org, link, offset]);
  useEffect(() => {
    if (!ready || !active || handled.current === link) return;
    handled.current = link;
    if (tasks && focused && focused.state !== "new") {
      showLibrary(link);
      return;
    }
    const el = entry.current;
    if (el) {
      if (el.tagName === "DETAILS") el.open = true;
      (el.querySelector("summary") || el).focus({ preventScroll: true });
      el.scrollIntoView({
        block: el.offsetHeight > window.innerHeight * 0.7 ? "start" : "center",
      });
    }
  }, [ready, link, focused]);
  useEffect(() => {
    onCount?.(count);
  }, [count]);
  async function mutate(cmd, fields) {
    wait(true);
    fail("");
    tell("");
    try {
      const v = await call(cmd, fields);
      if (cmd === "find") {
        page(0);
        focus(
          v.match ? { cardId: v.match.id, matchedTags: v.tags, space } : null,
        );
        tell(
          v.match
            ? (v.match.semantic ? t("语义相近", "Related meaning") : t("本次命中", "Matched")) + " · " + v.tags.join(" / ")
            : t(
                "暂无匹配的授权经验，未联系任何人。",
                "No match. Nobody was contacted.",
              ),
        );
      }
      if (cmd === "draft") {
        if (identity.current.role === "member") openDraft(draftOf(v));
        else {
          select(v);
          open("preview");
        }
        return;
      }
      open("");
      write("");
      if (tasks && cmd === "feedback" && fields.state !== "ask") {
        complete({
          space,
          cardId: fields.id,
          matchedTags: fields.id === active ? link.matchedTags : [],
          state: fields.state,
        });
        if (fields.id === active) {
          focus(null);
          return;
        }
      }
      if (cmd === "find") {
        if (v.match || link || offset) return;
      }
      await load();
    } catch (e) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  if (tasks && (!org || (!count && !error && !active && !done))) return null;
  const list = ready ? inbox : [];
  return (
    <section className="meetBox">
      <div className="meetTop">
        <strong>
          <Sparkles size={17} />
          {tasks
            ? t("待跟进的企业经验", "Team follow-up")
            : org
              ? t("找同事的经验", "Find team experience")
              : t("跨人复用", "Team matching")}
        </strong>
        <div className="meetActions">
          {!tasks && (
            <button onClick={() => open("demo")}>
              {t("离线演练", "Try offline")}
            </button>
          )}
          {org && !tasks && (
            <button onClick={() => open("auto")}>
              {t("自动匹配", "Auto-match")} ·{" "}
              {enabled ? t("已开启", "On") : t("未开启", "Off")}
            </button>
          )}
          {org && (
            <button
              title={t("刷新经验", "Refresh matches")}
              disabled={busy}
              onClick={load}
            >
              <RefreshCw size={15} />
            </button>
          )}
        </div>
      </div>
      {!tasks && org && (
        <>
          <form
            className="meetSearch"
            onSubmit={(e) => {
              e.preventDefault();
              mutate("find", { query: q });
            }}
          >
            <input
              value={q}
              placeholder={t(
                "不知道问谁？输入问题，如支付回调重复入账怎么验收",
                "Describe a problem, e.g. duplicate payment callbacks",
              )}
              maxLength={500}
              onChange={(e) => input(e.target.value)}
            />
            <button className="btn primary" disabled={!q.trim() || busy}>
              <Search size={15} />
              {t("找方法", "Find")}
            </button>
          </form>
          <p>
            {t(
              "仅发送工作标签，按关键词和语义查找本企业授权经验。贡献者只看汇总反馈。",
              "Only work tags are sent for keyword and semantic search within your organization. Authors see aggregate feedback.",
            )}
          </p>
        </>
      )}
      {!tasks && !org && (
        <p>
          {t(
            "切换至企业空间后，可查找同事授权的经验。",
            "Switch to a team to find approved summaries.",
          )}
        </p>
      )}
      {notice && <b>{notice}</b>}
      {done && (
        <div role="status" className="meetActions meetDone">
          <b>
            {done.state === "adopt"
              ? t(
                  "已采纳，验证后可在经验库确认效果",
                  "Adopted. Verify in the library after testing.",
                )
              : done.state === "dismiss"
                ? t("已忽略，记录保留在经验库", "Ignored. Saved in library.")
                : t(
                    "已反馈有误，记录保留在经验库",
                    "Flagged. Saved in library.",
                  )}
          </b>
          <button className="btn" onClick={() => showLibrary(done)}>
            {t("去经验库查看", "View in library")}{" "}
            <span aria-hidden="true">→</span>
          </button>
        </div>
      )}
      {active && !error && !ready && (
        <p role="status">{t("正在定位匹配经验…", "Finding the match…")}</p>
      )}
      {active && ready && !focused && (
        <p ref={entry} tabIndex={-1} role="status">
          {t(
            "该经验已撤回或当前空间无权查看。",
            "This match was withdrawn or is no longer available.",
          )}
        </p>
      )}
      {error && (
        <p className="ltWarn" role="alert">
          {error}
        </p>
      )}
      {list.map((x, i) => (
        <details
          key={x.id}
          ref={x.id === active ? entry : null}
          open={active ? x.id === active : i === 0}
          className={"meetEntry" + (x.id === active ? " isTarget" : "")}
        >
          <summary>
            {x.title} · {x.author}
          </summary>
          <Result
            x={x}
            matchedTags={x.id === active ? link.matchedTags : null}
            busy={busy}
            act={(s) =>
              mutate("feedback", { id: x.id, before: x.state, state: s })
            }
            draft={() => mutate("draft", { id: x.id })}
          />
        </details>
      ))}
      {ready && (offset > 0 || data.more) && (
        <div className="meetActions meetDone">
          <button
            className="btn"
            disabled={busy || !offset}
            onClick={() => {
              focus(null);
              page(offset - 10);
            }}
          >
            {t("上一页", "Previous")}
          </button>
          {offset / 10 + 1}
          <button
            className="btn"
            disabled={busy || !data.more}
            onClick={() => {
              focus(null);
              page(offset + 10);
            }}
          >
            {t("下一页", "Next")}
          </button>
        </div>
      )}
      {org && !tasks && (
        <div className="meetBy">
          <ShieldCheck size={14} />
          {t("我的贡献", "Contributions")} · {data.mine.length}/10
        </div>
      )}
      {(tasks ? pending : data.mine).map((x) => (
        <details key={x.id} className="meetEntry" open={!!x.pending}>
          <summary>
            {x.title} · {t("采纳", "Adopted")} {x.adopted} ·{" "}
            {t("验证", "Verified")} {x.verified}{" "}
            {x.pending ? " · " + t("待补充", "Needs details") : ""}
          </summary>
          <article className="meetResult">
            <Evidence x={x} />
            <p>
              {t("匹配人数", "Unique matches")} {x.shown} ·{" "}
              {t("反馈有误", "Flagged")} {x.wrong}
            </p>
            <div className="meetActions">
              {!!x.pending && (
                <button
                  className="btn primary"
                  onClick={() => {
                    select(x);
                    open("answer");
                  }}
                >
                  {t("补充适用条件", "Clarify conditions")} · {x.pending}
                </button>
              )}
              <button
                className="btn"
                onClick={() => {
                  select(x);
                  open("revoke");
                }}
              >
                {t("撤回授权", "Revoke")}
              </button>
            </div>
          </article>
        </details>
      ))}
      {modal === "demo" && <Demo close={() => open("")} />}
      {modal === "auto" && (
        <Automatic state={state} close={() => open("")} changed={enable} />
      )}
      {["answer", "revoke", "preview"].includes(modal) && (
        <Modal title={selected.title} busy={busy} close={() => open("")}>
          {modal === "preview" ? (
            <>
              <p>
                {t(
                  "管理员可预览草稿。带出企业需由员工提交、独立管理员审核。",
                  "Preview only. Employees submit for independent approval.",
                )}
              </p>
              <pre>{draftOf(selected).body}</pre>
            </>
          ) : (
            <>
              {modal === "answer" ? (
                <label>
                  {t(
                    "回复当前所有待补充请求，仅填写可共享的通用条件。",
                    "Reply to all pending requests with general conditions only.",
                  )}
                  <textarea
                    maxLength={120}
                    rows={3}
                    value={answer}
                    onChange={(e) => write(e.target.value)}
                  />
                </label>
              ) : (
                <p>
                  {t(
                    "撤回会清除该版匹配及反馈。已读内容和已提交审核的独立副本无法收回。",
                    "Revocation removes this version and its feedback. Already viewed content and independent review submissions are unaffected.",
                  )}
                </p>
              )}
              {error && <p className="ltWarn">{error}</p>}
              <footer>
                <button
                  className="btn primary"
                  disabled={busy || (modal === "answer" && !answer.trim())}
                  onClick={() => mutate(modal, { id: selected.id, answer })}
                >
                  {modal === "answer"
                    ? t("确认回复", "Reply")
                    : t("确认撤回", "Revoke")}
                </button>
              </footer>
            </>
          )}
        </Modal>
      )}
    </section>
  );
}
