import { clientProviders } from "./clientModels";
import { TwinAttribution } from "./resourceTwins";
import { useState } from "react";
import {
  Bot,
  Plus,
  GitMerge,
  MessagesSquare,
  Check,
  ChevronRight,
  LockKeyhole,
} from "lucide-react";
import { Modal, t } from "./workbench";
import { tr } from "./language";
import { label, driverState } from "./drivers";
import {
  roster,
  refTwin,
  currentTwin,
  displayTwin,
  VoicePicker,
} from "./twins";

export function MemorySettings({
  state: space,
  person: p,
  run,
  busy,
  err,
  compact = false,
  go,
}) {
  const [dialog, D] = useState(""),
    [back, B] = useState(false),
    [topic, T] = useState(""),
    [kind, K] = useState("note"),
    [body, A] = useState("");
  const selectedModel = driverState(space, p);
  const s = {
    ...space,
    provider: selectedModel.provider,
    model: selectedModel.model,
  };
  const grant = s.mind?.grants?.[p.id],
    capture = s.mind?.capture?.includes(p.id),
    cloud = clientProviders.includes(s.provider);
  const submit = async (action, fields) => {
    if (
      await run("twin", {
        action,
        ref: refTwin(p),
        provider: s.provider,
        model: s.model,
        ...fields,
      })
    ) {
      D("");
      A("");
      T("");
      K("note");
      B(false);
    }
  };
  const merge = dialog === "merge",
    add = dialog === "add";
  const pause = s.paused && (capture || grant);
  return (
    <section className="mindControls">
      <div className="mindLine">
        <span>
          <MessagesSquare size={16} />
          {t("记录分身对话", "Remember my messages")}
        </span>
        <button
          aria-label={t("记录分身对话", "Remember my messages")}
          role="switch"
          aria-checked={!!capture}
          disabled={!!busy}
          onClick={() =>
            capture ? submit("capture", { enabled: false }) : D("capture")
          }
        />
      </div>
      <div className="mindLine">
        <span>
          <GitMerge size={16} />
          {t("自动合并到空间", "Auto-merge into space")}
        </span>
        <button
          aria-label={t("自动合并到空间", "Auto-merge into space")}
          role="switch"
          aria-checked={!!grant}
          disabled={!!busy}
          onClick={() => D(grant ? "stop" : "merge")}
        />
      </div>
      {pause && (
        <small>
          {t("索引已暂停，恢复后继续。", "Resume indexing to continue.")}{" "}
          <button
            className="ltLink"
            disabled={!!busy}
            onClick={() => run("pause", { paused: false })}
          >
            {tr("恢复索引")}
          </button>
        </small>
      )}
      {grant && (
        <small>
          <button className="ltLink" onClick={() => go(0, "twin:" + p.id)}>
            {label(selectedModel)}
          </button>{" "}
          ·{" "}
          {grant.error ? (
            <>
              {tr(grant.error)}{" "}
              <button className="ltLink" onClick={() => submit("retry")}>
                {tr("重试")}
              </button>
            </>
          ) : grant.busy ? (
            t("正在合并", "Merging")
          ) : grant.waiting ? (
            t(grant.waiting + " 条待提炼", grant.waiting + " pending") +
            (s.mind.next * 1000 > Date.now()
              ? t(" · 下批 ", " · Next ") +
                new Date(s.mind.next * 1000).toLocaleTimeString()
              : "")
          ) : (
            t("等待符合条件的记忆", "Waiting for eligible entries")
          )}
        </small>
      )}
      {compact ? (
        <button className="ltLink" onClick={() => go(1, "twin:" + p.id)}>
          {t("管理分身记忆", "Manage twin memory")}
          <ChevronRight size={14} />
        </button>
      ) : (
        <button className="ltLink mindAdd" onClick={() => D("add")}>
          <Plus size={15} />
          {t("添加分身记忆", "Add memory")}
        </button>
      )}
      {dialog && (
        <Modal
          close={() => D("")}
          busy={busy}
          title={
            add
              ? t("添加分身记忆", "Add memory")
              : merge
                ? t("开启自动合并", "Enable auto-merge")
                : dialog === "stop"
                  ? t("关闭并撤回合并", "Turn off and withdraw")
                  : t("记录分身对话", "Remember messages")
          }
        >
          <strong>{displayTwin(p)}</strong>
          {add ? (
            <>
              <label>
                {t("记忆类型", "Type")}
                <select value={kind} onChange={(e) => K(e.target.value)}>
                  <option value="note">
                    {t("私人笔记 · 不合并", "Private note · never merge")}
                  </option>
                  <option value="preference">
                    {t("已确认偏好", "Confirmed preference")}
                  </option>
                  <option value="decision">
                    {t("已确认决策", "Confirmed decision")}
                  </option>
                  <option value="method">
                    {t("已验证方法", "Verified method")}
                  </option>
                </select>
              </label>
              <label>
                {t("主题", "Topic")}
                <input
                  value={topic}
                  maxLength={60}
                  onChange={(e) => T(e.target.value)}
                  placeholder={t("例如，周报格式", "Weekly report format")}
                />
              </label>
              <label>
                {t("记忆内容", "Details")}
                <textarea
                  rows={4}
                  value={body}
                  maxLength={1000}
                  onChange={(e) => A(e.target.value)}
                />
              </label>
              {kind !== "note" && (
                <p className="ltHint">
                  {grant
                    ? t(
                        "保存即确认内容属实，符合条件的摘要将自动合并。",
                        "Confirm accuracy before saving. Eligible summaries merge automatically.",
                      )
                    : t(
                        "保存即确认内容属实。当前未开启合并。",
                        "Save to confirm accuracy. Auto-merge is off.",
                      )}
                </p>
              )}
            </>
          ) : merge ? (
            <>
              <p>
                {t(
                  "只合并已确认的偏好、决定和已验证方法的摘要。包括分身专属项目中的明确陈述，不合并私人笔记和专属资料。",
                  "Merge summaries of confirmed preferences, decisions and verified methods, including explicit statements in assigned projects. Private notes are excluded.",
                )}
              </p>
              <p>
                {t(
                  "同一空间内允许读取空间记忆的分身可使用这些摘要。不会自动发给同事、群聊或其他空间。",
                  "Twins with access to this space can use summaries. No automatic sharing with others or other spaces.",
                )}
              </p>
              <p className="ltHint">
                <button className="ltLink" onClick={() => go(0, "twin:" + p.id)}>
                  {label(selectedModel)}
                </button>{" "}
                ·{" "}
                {s.provider === "api"
                  ? t(
                      "筛选后的摘录会发送到所选 API，每 15 分钟最多一批，可能产生费用。",
                      "Filtered excerpts go to your API at most once per 15 minutes. Charges may apply.",
                    )
                  : cloud
                    ? t(
                        "筛选后的摘录会发送给所选客户端，消耗账号额度。每 15 分钟最多一批。",
                        "Filtered excerpts go to the selected client and use your quota. One batch per 15 minutes.",
                      )
                    : t(
                        "本机提炼，每分钟最多一批。",
                        "Local processing, up to one batch per minute.",
                      )}
              </p>
              <label className="wbConsent">
                <input
                  type="checkbox"
                  checked={back}
                  onChange={(e) => B(e.target.checked)}
                />
                {t(
                  "同时处理已有记忆（默认只处理新增）",
                  "Include existing entries (new entries only by default)",
                )}
              </label>
            </>
          ) : (
            <p>
              {dialog === "stop"
                ? t(
                    "将从空间撤回这个分身贡献的全部摘要，分身自己的记忆不变。",
                    "Withdraw this twin’s summaries from the space. Its own memory stays intact.",
                  )
                : t(
                    "只记录之后你向该分身的提问和你以它的身份实际发出的消息。其他人的发言和后台自动回复不记录。关闭后保留已有记录。",
                    "Remember future questions you ask this twin and messages you send as this twin. Excludes others and automatic replies. Turning this off keeps existing entries.",
                  )}
            </p>
          )}
          {err && (
            <p role="alert" className="ltWarn">
              {err}
            </p>
          )}
          <footer>
            <button className="btn" disabled={!!busy} onClick={() => D("")}>
              {tr("取消")}
            </button>
            <button
              className="btn primary"
              disabled={!!busy || (add && (!body.trim() || !topic.trim()))}
              onClick={() =>
                add
                  ? submit("add", { topic, body, kind, confirmed: true })
                  : submit(dialog === "capture" ? "capture" : "merge", {
                      enabled: dialog !== "stop",
                      confirmed: true,
                      history: back,
                    })
              }
            >
              {add
                ? t("保存", "Save")
                : dialog === "stop"
                  ? t("关闭并撤回", "Withdraw")
                  : t("确认开启", "Enable")}
            </button>
          </footer>
        </Modal>
      )}
    </section>
  );
}

export function TwinMemory({ state: s, go, run, busy, err, initial, Library }) {
  const [selected, S] = useState(initial),
    [preview, V] = useState(false);
  const person = roster(s).find((p) => p.id === selected) || currentTwin(s);
  if (!person) return (
    <div className="mindPane">
      <p className="ltHint">{t("当前空间还没有分身。", "No twins in this space yet.")}</p>
      <button className="ltLink" onClick={() => go(0)}>
        {t("前往「我的分身」", "Go to My twins")}<ChevronRight size={14} />
      </button>
    </div>
  );
  const n = s.mind?.counts?.[person.id] || 0;
  return (
    <div className="mindPane">
      <div className="mindHeader">
        <VoicePicker
          state={s}
          label={t("选择分身", "Select twin")}
          allowHuman={false}
          value={person.id}
          set={(id) => {
            S(id);
            V(false);
          }}
        />
        <span>
          {n} {t("条独立记忆", "private entries")}
        </span>
        <button className="ltLink" onClick={() => go(0, "twin:" + person.id)}>
          {t("管理分身", "Manage twins")}
          <ChevronRight size={14} />
        </button>
      </div>
      <div className="ltCard mindPanel">
        <div className="mindLine">
          <span>
            <Bot size={16} />
            {t("读取空间记忆", "Read space memory")}
          </span>
          <button
            aria-label={t("读取空间记忆", "Read space memory")}
            role="switch"
            aria-checked={person.mode === "shared"}
            disabled={!!busy}
            onClick={() =>
              run("twin", {
                action: "readSpace",
                ref: refTwin(person),
                enabled: person.mode !== "shared",
              })
            }
          />
        </div>
        <small className="ltHint">
          {person.mode === "shared"
            ? t(
                "可用空间简介和空间记忆。",
                "Includes space profile and memory.",
              )
            : t(
                "只使用自身记忆和单独授权的项目。",
                "Only own memory and individually allowed projects.",
              )}
        </small>
        <MemorySettings
          key={person.id}
          {...{ state: s, person, run, busy, err, go }}
        />
      </div>
      <div className="mindViews">
        <button aria-pressed={!preview} onClick={() => V(false)}>
          {t("自己的记忆", "Own memory")}
        </button>
        <button aria-pressed={preview} onClick={() => V(true)}>
          {t("预览可用记忆", "Preview context")}
        </button>
      </div>
      {preview && (
        <p className="ltHint">
          {person.mode === "shared"
            ? t(
                "可用自己的记忆、空间记忆和空间简介。",
                "Can use its own memory, space memory and space profile.",
              )
            : t(
                "只使用自身记忆、专属资料及单独勾选的项目。",
                "Uses private memories, private notes and explicitly selected projects.",
              )}
        </p>
      )}
      {person.mode === "private" && person.notes && (
        <details className="ltEntry">
          <summary>
            <LockKeyhole size={14} />
            {t("专属资料 · 不合并", "Private notes · never merged")}
            <TwinAttribution people={[person]} />
          </summary>
          <p>{person.notes}</p>
        </details>
      )}
      <Library
        key={person.id + preview}
        {...{ state: s, go, run, person, view: preview ? "preview" : "own" }}
      />
    </div>
  );
}

export function MemoryActions({ item: x, person, run, go, state: s }) {
  const [confirm, C] = useState("");
  if (x.merged)
    return (
      <div className="mindActions">
        <span className="mindTag">{t("分身合并摘要", "Merged summary")}</span>
        {roster(s)
          .filter((p) => x.contributors?.includes(p.id))
          .map((p) => (
            <button
              key={p.id}
              className="ltLink"
              onClick={() => go(1, "twin:" + p.id)}
            >
              {displayTwin(p)}
              <ChevronRight size={13} />
            </button>
          ))}
      </div>
    );
  if (!person) return null;
  if (!x.private)
    return (
      <span className="mindTag">{t("来自空间项目", "From space project")}</span>
    );
  const state =
    {
      pending: t("待提炼", "Pending"),
      merged: t("已合并", "Merged"),
      conflict: t("待确认", "Needs review"),
      skip: t("仅分身可见", "Private"),
      withdrawn: t("已撤回", "Withdrawn"),
    }[x.progress] || t("仅分身可见", "Private");
  return (
    <div className="mindActions">
      <span className="mindTag">{state}</span>
      {x.summary && <span>{x.summary}</span>}
      {x.progress === "conflict" && (
        <button className="ltLink" onClick={() => go(9)}>
          {t("查看待办", "Review task")}
        </button>
      )}
      {confirm ? (
        <>
          <button onClick={() => C("")}>{tr("取消")}</button>
          <button
            className="ltDanger"
            onClick={async () => {
              await run("twin", {
                action: confirm,
                ref: refTwin(person),
                id: x.link,
              });
              C("");
            }}
          >
            {confirm === "forget"
              ? t("确认删除并撤回", "Delete and withdraw")
              : t("确认撤回", "Withdraw")}
          </button>
        </>
      ) : (
        <>
          {["merged", "pending"].includes(x.progress) && (
            <button className="ltLink" onClick={() => C("withdraw")}>
              {t("撤回合并", "Withdraw")}
            </button>
          )}
          {x.id < 0 && (
            <button className="ltDanger" onClick={() => C("forget")}>
              {tr("删除")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
