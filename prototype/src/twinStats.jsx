import { useEffect, useState } from "react";
import {
  CircleAlert,
  ArrowRight,
  ArrowUpRight,
  Bot,
  CheckCheck,
  MessagesSquare,
  MessageCircle,
  Pencil,
  RefreshCw,
} from "lucide-react";
import { api } from "./drivers";
import { t, Modal } from "./workbench";
import { locale } from "./language";
import { roomKey } from "./chatCache";
import { displayTwin, refTwin } from "./twins";

export const limitOf = (twin) => twin?.dailyReplyLimit ?? 1000;
export const validLimit = (value) => /^\d{1,9}$/.test(value);
const format = (n) => n.toLocaleString(locale);
const date = (ms, time = false) =>
  new Date(ms).toLocaleString(locale, {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    ...(time && { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  });

export function ReplyLimit({ value, change, disabled }) {
  const label = t("每日回复上限", "Daily reply limit");
  const valid = validLimit(value);
  return (
    <div className="twLimit">
      <label>
        {label}
        <span>
          <input
            type="number"
            min="0"
            max="999999999"
            step="1"
            aria-label={label}
            inputMode="numeric"
            value={value}
            disabled={disabled}
            aria-invalid={!valid}
            onChange={(e) => change(e.target.value.trim())}
          />
          {t("条 / 天", "replies / day")}
        </span>
      </label>
      {valid ? (
        <small>
          {t(
            "问答、任务结果和代发回复共用额度。每天北京时间 0 点重置，剩余不足 20 条时在待办提醒。设为 0 暂停回复。",
            "Includes chats, task results and replies on your behalf. Resets at midnight UTC+8. Tasks alerts you below 20 replies. Set to 0 to pause."
          )}
        </small>
      ) : (
        <small className="ltWarn" role="alert">
          {t("请输入 0 至 999999999 的整数。", "Enter an integer from 0 to 999999999.")}
        </small>
      )}
    </div>
  );
}

const LOW_REPLIES = 20;
export const lowQuota = (twins, usage) =>
  twins.filter((x) => limitOf(x) - (usage?.[x.id] || 0) < LOW_REPLIES);

function LimitEditor({ twin, used, run, busy, err, close }) {
  const [value, change] = useState(String(limitOf(twin)));
  async function save(e) {
    e.preventDefault();
    if (
      !busy &&
      validLimit(value) &&
      (await run("twin", {
        action: "replyLimit",
        ref: refTwin(twin),
        dailyReplyLimit: Number(value),
      }))
    )
      close();
  }
  return (
    <Modal title={t("调整上限", "Edit limit") + " · " + displayTwin(twin)} close={close} busy={!!busy}>
      <form onSubmit={save}>
        <ReplyLimit value={value} change={change} disabled={!!busy} />
        <p className="ltHint">
          {t(
            "今天已用 " + format(used) + " 条。修改后立即生效，已用条数会保留。",
            format(used) + " used today. Changes apply immediately and keep today’s usage."
          )}
        </p>
        {err && (
          <p className="ltWarn" role="alert">
            {err}
          </p>
        )}
        <footer>
          <button type="button" className="btn" disabled={!!busy} onClick={close}>
            {t("取消", "Cancel")}
          </button>
          <button className="btn primary" disabled={!!busy || !validLimit(value)}>
            {t("保存", "Save")}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function ReplyTodos({ twins, usage, run, busy, err }) {
  const [editor, set] = useState(null);
  return (
    <>
      {twins.map((twin) => {
        const limit = limitOf(twin),
          used = usage?.[twin.id] || 0;
        const left = Math.max(0, limit - used);
        return (
          <button className="wbNotice twLowQuota" key={twin.id} disabled={!!busy} onClick={() => set(twin)}>
            <CircleAlert size={18} />
            <span>
              <b>
                {displayTwin(twin)} ·{" "}
                {limit === 0
                  ? t("已暂停回复", "Replies paused")
                  : left
                  ? t("今日仅剩 " + left + " 条回复", left + " replies left today")
                  : t("今日回复已达上限", "Daily reply limit reached")}
              </b>
              <small>
                {t(
                  "今日已用 " + format(used) + " 条，每日上限 " + format(limit) + " 条。建议提高回复上限。",
                  format(used) +
                    " used today · Daily limit " +
                    format(limit) +
                    ". Consider raising this limit."
                )}
              </small>
            </span>
            <strong>{t("提高上限", "Raise limit")}</strong>
            <ArrowRight size={15} />
          </button>
        );
      })}
      {editor && (
        <LimitEditor
          twin={editor}
          used={usage?.[editor.id] || 0}
          close={() => set(null)}
          {...{ run, busy, err }}
        />
      )}
    </>
  );
}

function Usage({ twins, usage, run, busy, err }) {
  const [editor, set] = useState(null);
  return (
    <section className="twUsage">
      <h3>
        {t("今日额度", "Today’s limits")}
        <small>{t("北京时间 0 点重置", "Resets at midnight UTC+8")}</small>
      </h3>
      <div className="twBudgetRows">
        {twins.map((x) => {
          const used = usage[x.id] || 0,
            limit = limitOf(x),
            remaining = Math.max(limit - used, 0);
          const name = displayTwin(x);
          const action = t("调整上限", "Edit limit") + " · " + name;
          return (
            <div key={x.id} className="twBudget" data-low={remaining < LOW_REPLIES}>
              <div>
                <b title={name}>{name}</b>
                <span>
                  {format(used)} / {format(limit)}
                </span>
                <span>
                  {!limit
                    ? t("已暂停", "Paused")
                    : !remaining
                    ? t("已达上限", "Limit reached")
                    : t("剩余 " + format(remaining), format(remaining) + " left")}
                </span>
                <button aria-label={action} title={action} disabled={!!busy} onClick={() => set(x)}>
                  <Pencil size={14} />
                </button>
              </div>
              <div className="twGauge">
                <i style={{ width: (limit ? Math.min(used / limit, 1) : 1) * 100 + "%" }} />
              </div>
            </div>
          );
        })}
      </div>
      {editor && (
        <LimitEditor
          twin={editor}
          used={usage[editor.id] || 0}
          close={() => set(null)}
          {...{ run, busy, err }}
        />
      )}
    </section>
  );
}

function Trend({ trend, since }) {
  const max = Math.max(1, ...trend);
  return (
    <section className="twTrend">
      <h3>
        {t("回复趋势", "Reply trend")}
        <small>
          {t("活跃 " + trend.filter(Boolean).length + " 天", trend.filter(Boolean).length + " active days")}
        </small>
      </h3>
      <div>
        {trend.map((n, i) => {
          const day = date(since + i * 86400000),
            title = day + " · " + format(n);
          return (
            <div key={i} title={title} aria-label={title}>
              <i style={{ height: n ? Math.max((n / max) * 100, 3) + "%" : "2px" }} data-empty={!n}>
                {trend.length <= 7 && <b>{format(n)}</b>}
              </i>
              {(trend.length <= 7 || i % 7 === 0) && <small>{day}</small>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Recent({ recent, twins, messageLists, chatCache, openChat, openTwinChat }) {
  const labels = {
    chat: t("回答我的问题", "Answered me"),
    task: t("完成任务", "Task completed"),
    auto: t("自动回复", "Auto reply"),
    followup: t("上线补答", "Follow-up"),
    offline: t("离线代答", "Offline reply"),
    delegate: t("本人委派", "Delegated"),
  };
  return (
    <section className="twRecent">
      <h3>
        {t("最近动态", "Recent activity")}
        <small>
          {t("最多显示 20 条，点击查看对话", "Up to 20 entries · Open a conversation for details")}
        </small>
      </h3>
      {!recent.length && (
        <p>
          {t(
            "这段时间暂无回复。分身回答问题或完成任务后，记录会显示在这里。",
            "No replies in this period. Answers and completed tasks will appear here."
          )}
        </p>
      )}
      {recent.map(({ twin, kind, cid, seq, sent, question, answer }, i) => {
        const room = cid && messageLists?.rooms?.find((x) => x.id === cid || x.ids?.includes(cid));
        const peer = room && messageLists?.people?.find((x) => x.id === room.peer);
        const target = room?.grouped ? room.title : peer?.name;
        const profile = twins.find((x) => x.id === twin);
        if (!profile) return null;
        const name = displayTwin(profile);
        // Match only the original message in the active workspace's visible cache.
        const line = room && chatCache.rooms.get(roomKey(room))?.lines.find((m) => m.seq === seq && m.agent);
        const preview = line?.body || (room && room.seq === seq ? room.preview : "");
        return (
          <button
            key={i}
            disabled={!!cid && !room}
            onClick={() => (cid ? openChat({ room: room.id }) : openTwinChat(twin))}
          >
            <time>{date(sent, true)}</time>
            <b>{name}</b>
            <span className={"twKind " + kind}>{labels[kind]}</span>
            <span>
              <strong>{cid ? target || t("会话不可用", "Conversation unavailable") : question}</strong>
              {(cid ? preview : answer) && <small>{cid ? preview : answer}</small>}
            </span>
            {(!cid || room) && <ArrowUpRight size={15} />}
          </button>
        );
      })}
    </section>
  );
}

export function TwinStats({ space, twins, close, run, busy, err, offline, ...navigation }) {
  const [id, select] = useState("");
  const [days, range] = useState(7);
  const [retry, reload] = useState(0);
  const [data, set] = useState(null);
  const [problem, fail] = useState("");
  useEffect(() => {
    let live = true;
    async function read() {
      try {
        const result = await api("twin", { space, action: "stats", id, days });
        if (live) {
          set(result);
          fail("");
        }
      } catch (e) {
        if (live) fail(e.message);
      }
    }
    set(null);
    read();
    const timer = setInterval(read, 30000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [space, id, days, retry]);
  const selected = twins.filter((x) => !id || x.id === id);
  const { chat = 0, task = 0, auto = 0, followup = 0, offline: away = 0, delegate = 0 } = data?.counts || {};
  const total = chat + task + auto + followup + away + delegate;
  const metrics = [
    [MessageCircle, t("回复总数", "Total replies"), total, t("其中问答 " + chat, chat + " personal answers")],
    [
      Bot,
      t("自动回复", "Auto replies"),
      auto + away + followup,
      t("离线 " + away + " · 补答 " + followup, away + " offline · " + followup + " follow-ups"),
    ],
    [
      MessagesSquare,
      t("参与会话", "Conversations"),
      data?.rooms,
      t("单聊和群聊 · 委派 " + delegate + " 条", "DMs & groups · " + delegate + " delegated"),
    ],
    [CheckCheck, t("完成任务", "Tasks completed"), task, t("已向我返回结果", "Results returned to me")],
  ];
  return (
    <Modal title={t("分身统计看板", "Twin dashboard")} close={close} busy={!!busy}>
      <div className="twStats">
        {!twins.length ? (
          <p>{t("请先创建分身。", "Create a twin to get started.")}</p>
        ) : (
          <>
            <div className="twFilter">
              <select
                aria-label={t("选择分身", "Choose a twin")}
                value={id}
                onChange={(e) => select(e.target.value)}
              >
                <option value="">{t("全部分身", "All twins")}</option>
                {twins.map((x) => (
                  <option key={x.id} value={x.id}>
                    {displayTwin(x)}
                  </option>
                ))}
              </select>
              <div>
                {[1, 7, 30].map((n) => (
                  <button key={n} aria-pressed={n === days} onClick={() => range(n)}>
                    {n === 1 ? t("今天", "Today") : t("近 " + n + " 天", "Last " + n + " days")}
                  </button>
                ))}
              </div>
              <button aria-label={t("刷新统计", "Refresh stats")} onClick={() => reload((x) => x + 1)}>
                <RefreshCw size={16} />
              </button>
            </div>
            {problem && (
              <p className="ltWarn" role="alert">
                {problem}
              </p>
            )}
            {offline && (
              <p className="ltWarn">
                {t("同步未完成，当前仅显示本机记录。", "Sync incomplete. Showing local records.")}
              </p>
            )}
            {data ? (
              <>
                <div className="twMetrics">
                  {metrics.map(([Icon, label, value, note]) => (
                    <div key={label}>
                      <span>
                        <Icon size={16} />
                        {label}
                      </span>
                      <b>{format(value)}</b>
                      <small>{note}</small>
                    </div>
                  ))}
                </div>
                <div className="twOverview">
                  {days > 1 && <Trend {...data} />}
                  <Usage {...{ twins: selected, usage: data.usage, run, busy, err }} />
                </div>
                <Recent recent={data.recent} twins={twins} {...navigation} />
                <small>
                  {t(
                    "按北京时间统计当前空间的分身。仅计已回复的消息，附件、草稿和失败重试不计入。",
                    "Current workspace · UTC+8. Excludes files, drafts and failed attempts."
                  )}
                </small>
              </>
            ) : (
              !problem && <p role="status">{t("正在读取统计…", "Loading stats…")}</p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
