import { twinChatSaved } from "./twinHistory";
import { useTaskCenter, taskKey } from "./taskCenter";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle } from "lucide-react";
import { Modal, t } from "./workbench";
import { api, label } from "./drivers";
import { prepareWorkspace } from "./workspaceServices.mjs";
import { runSteps } from "./taskFlow.mjs";
import { displayTwin, refTwin } from "./twins";
import { PluginApproval } from "./pluginAccess";
import { SkillApproval } from "./skillTask";
import { connectorInfo } from "./connectorInfo";

function target(space, twin, choice) {
  const skill = choice.kind === "skill";
  const fixed = skill
    ? { skill: choice.skill, version: choice.version }
    : { tag: choice.tag, useShared: choice.useShared, name: choice.name };
  return (action, fields = {}) =>
    api(skill ? "skillTask" : "plugin", {
      space,
      twin: refTwin(twin),
      ...fixed,
      action,
      ...fields,
    });
}

function taskName(choice) {
  if (choice.kind === "workspace") return choice.task;
  if (choice.kind === "skill") return choice.label;
  if (choice.kind === "text") return t("整理结果", "Process results");
  const [group, detail] = connectorInfo({ ...choice, tool: choice.name });
  return (
    group + " · " + (choice.server.startsWith("cache-") ? detail : choice.name)
  );
}

function FollowUp({ question, answer }) {
  const [value, edit] = useState("");
  function send() {
    if (value.trim()) answer(value.trim());
  }
  return (
    <form
      className="taskFollowUp"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <label>
        <strong>{question}</strong>
        <textarea
          autoFocus
          rows={2}
          maxLength={1500}
          value={value}
          aria-label={t("补充任务信息", "Reply to your twin")}
          placeholder={t(
            "输入补充信息，按回车继续…",
            "Reply and press Enter to continue…",
          )}
          onChange={(event) => edit(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.keyCode !== 229
            ) {
              event.preventDefault();
              send();
            }
          }}
        />
      </label>
      <div>
        <small>
          {t(
            "回复会交给分身模型，不会作为聊天消息发出。请勿填写密码、验证码或密钥。",
            "For this task only. Your reply goes to the model, not the chat. Never provide passwords, codes or keys.",
          )}
        </small>
        <button className="btn primary" type="submit" disabled={!value.trim()}>
          {t("继续任务", "Continue")}
        </button>
      </div>
    </form>
  );
}

function Answers({ turns }) {
  if (!turns?.length) return null;
  return (
    <details className="taskAnswers">
      <summary>
        {t("已补充的信息", "Your replies")} · {turns.length}
      </summary>
      {turns.map(({ question, answer }, i) => (
        <div key={i}>
          <small>{question}</small>
          <p>{answer}</p>
        </div>
      ))}
    </details>
  );
}

function StepList({
  steps,
  done,
  index,
  stopped,
  error,
  followUp,
  waiting = false,
}) {
  const [showAll, expand] = useState(false);
  const start = showAll || steps.length <= 5 ? 0 : steps.length - 4;
  return (
    <>
      {steps.length > 5 && (
        <button
          type="button"
          className="ltLink"
          aria-expanded={showAll}
          onClick={() => expand(!showAll)}
        >
          {showAll
            ? t("收起较早步骤", "Collapse earlier steps")
            : t("查看前 ", "Show earlier steps · ") + start + t(" 步", "")}
        </button>
      )}
      <ol className="taskSteps" start={start + 1}>
        {steps.slice(start).map((step, offset) => {
          const i = start + offset;
          const result = done[i];
          const status = result
            ? "done"
            : i === index && error
              ? "failed"
              : stopped || error
                ? "skip"
                : i === index
                  ? "active"
                  : "next";
          const title = (
            <>
              <span>{i + 1}</span>
              <b>{step.task}</b>
              <small>
                {status === "done"
                  ? t("已完成", "Done")
                  : status === "failed"
                    ? t("未完成", "Failed")
                    : status === "skip"
                      ? t("未执行", "Skipped")
                      : status === "active"
                        ? followUp
                          ? t("待补充", "Waiting for reply")
                          : waiting
                            ? t("待确认", "Review")
                            : t("执行中", "Running")
                        : t("等待中", "Waiting")}
              </small>
            </>
          );
          return (
            <li key={i} data-status={status}>
              <div>{title}</div>
              <p>
                {taskName(step)}
                {step.inputs.length > 0 &&
                  t(" · 使用结果 ", " · Uses ") + step.inputs.join("、")}
              </p>
              {result && (
                <details
                  open={
                    i === steps.length - 1 ||
                    ((stopped || !!error) && i === done.length - 1)
                  }
                >
                  <summary>{t("查看结果", "Result")}</summary>
                  <pre>
                    {result.output || t("没有返回文本。", "No text returned.")}
                  </pre>
                </details>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

// Waiting for an old view's in-flight request avoids showing a stale
// checkpoint when a room is closed and immediately reopened.
const settling = new Map();

function SavedTask({ saved, resume, discard, error, output }) {
  const [verified, edit] = useState("");
  const [checking, check] = useState(false);
  const {
    blocked,
    query,
    done = [],
    choice,
    question,
    running,
    clarifications,
  } = saved;
  return (
    <section className="twinTaskReply taskSaved" ref={output}>
      <header>
        <b>
          {t("未完成的任务", "Unfinished task")}
          {!blocked &&
            t(" · 已完成 ", " · Completed ") + done.length + t(" 步", " steps")}
        </b>
        <button type="button" className="ltLink" onClick={discard}>
          {t("取消任务", "Cancel task")}
        </button>
      </header>
      {error && <p className="ltWarn">{error}</p>}
      {blocked ? (
        <p>
          {t(
            "分身配置或模型已变更，无法按原设置继续。可恢复原模型或取消任务。",
            "The twin or model has changed. Restore the model or cancel this task.",
          )}
        </p>
      ) : (
        <>
          <p>{query}</p>
          <Answers turns={clarifications} />
          {done.length > 0 && (
            <details className="taskAnswers">
              <summary>{t("查看已完成步骤", "Review completed steps")}</summary>
              <StepList steps={saved.steps} done={done} index={done.length} />
            </details>
          )}
          {choice && (
            <p>
              {t("当前步骤 · ", "Current step · ")}
              {choice.task} · {taskName(choice)}
            </p>
          )}
          {question ? (
            <FollowUp
              question={question}
              answer={(answer) => resume({ answer })}
            />
          ) : running ? (
            <>
              <p className="ltWarn">
                {t(
                  "上次请求的执行结果未知。请先到原服务或文件夹核对，避免重复操作。",
                  "The previous request may have run. Check the original service or folder before continuing.",
                )}
              </p>
              {checking ? (
                <form
                  className="taskFollowUp"
                  onSubmit={(e) => {
                    e.preventDefault();
                    resume({ verified: verified.trim() });
                  }}
                >
                  <label>
                    {t(
                      "填写你核实的结果，分身会跳过这一步。",
                      "Describe the verified outcome to skip this step.",
                    )}
                    <textarea
                      maxLength={1500}
                      value={verified}
                      onChange={(e) => edit(e.target.value)}
                    />
                  </label>
                  <button className="btn primary" disabled={!verified.trim()}>
                    {t("保存结果并继续", "Continue with result")}
                  </button>
                </form>
              ) : (
                <div className="taskRecovery">
                  <button
                    className="btn"
                    onClick={() => resume({ retry: true })}
                  >
                    {t("已核实未执行，重新处理", "Verified not run · Retry")}
                  </button>
                  <button className="btn primary" onClick={() => check(true)}>
                    {t("已执行，补充结果", "Already ran · Add result")}
                  </button>
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              className="btn primary"
              onClick={() => resume({})}
            >
              {t("继续任务", "Resume task")}
            </button>
          )}
        </>
      )}
    </section>
  );
}

// This controller belongs to one owner submission. Never start it from
// received messages, automatic replies or previously generated results.
function connectTask(center, session, space, twin, driver, context) {
  const { key } = session;
  const runKey = JSON.stringify([space, key]);
  const set = (next) => {
    if (!session.alive) return;
    session.view = next;
    session.listener?.(next);
    center.update(session, true);
  };
  session.clear = () => set({});
  session.acknowledge = () => {
    if (!session.unread || !session.visible()) return;
    session.unread = false;
    session.ready = checkpoint({ type: "remove" }, session.token)
      .then(({ token }) => {
        session.token = token;
      })
      .catch(() =>
        restore(
          session,
          t(
            "未能清除已读进度，请重新查看。",
            "Could not mark this task as read.",
          ),
        ),
      );
  };
  const base = twin && {
    space,
    twin: refTwin(twin),
    provider: driver?.provider,
    model: driver?.model,
  };
  const checkpoint = (event, token) =>
    api("skillTask", {
      ...base,
      action: "checkpoint",
      channel: context,
      event,
      token: token ?? null,
    });
  async function restore(session, error) {
    if (!base || !context || !base.model) return;
    try {
      if (settling.has(runKey)) await settling.get(runKey);
      if (!session.alive) return;
      const { saved, token } = await checkpoint({ type: "load" });
      if (!session.alive) return;
      session.token = token;
      if (saved?.complete) {
        session.saved = null;
        session.unread = true;
        set({
          ...saved,
          key,
          busy: false,
          index: saved.steps.length - 1,
          error,
        });
        return;
      }
      session.saved = saved;
      if (saved) set({ key, saved, error });
      else if (error) set({ key, error });
      else set({});
    } catch (exception) {
      if (session.alive) set({ key, error: exception.message });
    }
  }
  session.execute = async function execute(query, recovery) {
    if (session.busy || !session.alive) return true;
    const live = () => session.alive;
    // Own the submission even if its view goes away during the initial read.
    session.busy = true;
    await session.ready;
    if (!live() || !!session.saved !== !!recovery) {
      session.busy = false;
      if (live()) center.update(session);
      return true;
    }
    session.stop = false;
    let resolveRun;
    const settled = new Promise((resolve) => {
      resolveRun = resolve;
    });
    settling.set(runKey, settled);
    const save = async (event) => {
      const response = await checkpoint(event, session.token);
      session.token = response.token;
      if (response.chatNonce) {
        view.chatNonce = response.chatNonce;
        if (view.steps.some(step => step.kind === "workspace") && view.done.length)
          center.rememberResult(response.chatNonce, view.done.at(-1).output);
        twinChatSaved(space);
      }
    };
    let resume = session.saved;
    let view = {
      key,
      query,
      busy: true,
      done: resume?.done || [],
      steps: resume?.steps || [],
      index: resume?.done?.length || 0,
      clarifications: resume?.clarifications,
    };
    function update(patch) {
      view = { ...view, ...patch, stopping: session.stop };
      if (live()) set(view);
    }
    function waitForOwner(field, details) {
      return new Promise((resolve, reject) => {
        if (!live() || session.stop) return resolve(false);
        // Native operation tickets last three minutes. Never confirm an old ticket.
        const timer = details.pending
          ? setTimeout(() => {
              if (session.answer !== answer) return;
              session.answer = null;
              update({ [field]: null });
              const { pending } = details;
              target(
                space,
                twin,
                view.steps[view.index],
              )("cancel", { nonce: pending.nonce }).catch(() => {});
              reject(
                Error(
                  t(
                    "确认已过期，请继续任务并重新核对操作。",
                    "Approval expired. Resume to review the action again.",
                  ),
                ),
              );
            }, 165000)
          : null;
        const answer = (value) => {
          if (session.answer !== answer) return;
          clearTimeout(timer);
          session.answer = null;
          update({ [field]: null });
          resolve(value);
        };
        session.answer = answer;
        update({ [field]: { ...details, answer } });
      });
    }
    update({});
    try {
      let route, after;
      const decide = (progress, clarifications) =>
        api("skillTask", {
          ...base, action: "route", query, channel: context, token: session.token,
          ...(progress ? { progress } : {}), clarifications,
        });
      if (recovery) {
        if (recovery.discard) {
          await save({ type: "remove" });
          session.saved = null;
          if (live()) set({});
          return true;
        }
        if (recovery.answer) {
          await save({ type: "reply", answer: recovery.answer });
          resume = {
            ...resume,
            clarifications: [
              ...resume.clarifications,
              { question: resume.question, answer: recovery.answer },
            ],
          };
          update({ clarifications: resume.clarifications });
        } else if (recovery.verified) {
          const result = {
            output: recovery.verified,
            sensitive: true,
            state: "available",
            privateGoal: !!resume.privateGoal,
          };
          await save({ type: "result", result });
          resume = {
            ...resume,
            choice: null,
            steps: [...resume.steps, resume.choice],
            done: [
              ...resume.done,
              { ...result, fingerprint: resume.fingerprint },
            ],
          };
          update({ steps: resume.steps, done: resume.done });
        } else if (recovery.retry) {
          await save({ type: "ready" });
        }
        session.saved = null;
      } else {
        // A slow first decision can outlive this view. Persist the submitted
        // request first and release it as soon as we know it is ordinary chat.
        await save({ type: "start", query });
      }
      if (!live() && !session.stop) return true;
      if (
        !session.stop &&
        !resume?.choice &&
        !resume?.done.length &&
        !resume?.clarifications.length
      ) {
        route = await decide();
      }
      if (session.stop || route?.kind === "chat") {
        await save({ type: "remove" });
        if (!live()) return true;
        if (recovery && !session.stop) {
          set({
            key,
            query,
            error: t(
              "没有匹配的技能或插件，请重新提问。",
              "No matching skill or plugin. Please ask again.",
            ),
          });
          return true;
        }
        set({});
        return !!session.stop || !session.listener;
      }
      if (!live() && !route) return true;
      const result = await runSteps({
        save,
        resume,
        first: route,
        decide,
        ask: (question) => waitForOwner("followUp", { question }),
        query,
        cloud: driver.provider !== "ollama" || !!twin.fallbacks?.length,
        current: () => live() && !session.stop,
        progress: update,
        request: (choice, action, fields) => {
          if (action === "workspace") {
            if (context !== "detail") throw Error("只能在与本人分身的对话中使用。");
            return prepareWorkspace({ api, center, twin, space }, choice).then(plan => {
              after = plan.after;
              return plan;
            });
          }
          if (action === "folder") {
            if (session.visible()) return api("skillFolder", { space });
            return waitForOwner("folder", {}).then((ok) =>
              ok && live() && session.listener
                ? api("skillFolder", { space })
                : null,
            );
          }
          if (action === "transform")
            return api("skillTask", { ...base, action, ...fields });
          return target(space, twin, choice)(action, { ...base, ...fields });
        },
        review: (details) => waitForOwner("review", details),
        message: {
          repeat: t(
            "检测到重复操作或没有新进展，已停止。请核对已完成的结果。",
            "Repeated action or no new progress. Stopped to avoid duplicate work.",
          ),
          empty: t(
            "所需步骤没有返回内容，已停止后续操作。",
            "A required step returned no text. Remaining steps stopped.",
          ),
          large: t(
            "前一步结果过长或不完整，已停止。请缩小任务范围。",
            "A required result is too long or incomplete. Narrow the request.",
          ),
          invalid: t(
            "操作没有返回有效结果，已停止。",
            "Invalid result. Stopped.",
          ),
          failed: t(
            "脚本执行失败。重试前请先核对已执行的操作。",
            "Script failed. Check completed actions before retrying.",
          ),
        },
      });
      if (result && !session.visible()) {
        await save({ type: "complete" });
        session.unread = true;
      } else if (live() || session.stop || result)
        await save({ type: result && context === "detail" ? "finish" : "remove" });
      if (live()) {
        if (!result && !view.done.length) {
          set({});
          return true;
        }
        update({ busy: false, stopped: !result, deciding: false });
        if (result) {
          session.finished?.(query);
          session.acknowledge();
          if (after && !session.stop && session.visible()) await after();
        }
      }
    } catch (error) {
      if (session.stop && session.token) {
        try {
          await save({ type: "remove" });
          session.saved = null;
          if (live()) update({ busy: false, stopped: true, deciding: false });
          return true;
        } catch {
          // Read back the latest checkpoint on conflict.
        }
      }
      const message = error.message || t("任务未完成", "Task incomplete");
      if (live()) {
        // A CAS conflict or ambiguous result must be read back from disk.
        if (settling.get(runKey) === settled) settling.delete(runKey);
        resolveRun();
        await restore(session, message);
      }
    } finally {
      session.busy = false;
      if (session.alive) center.update(session);
      if (settling.get(runKey) === settled) settling.delete(runKey);
      resolveRun();
    }
    return true;
  };
  session.ready = restore(session);
  session.ready.then(() => session.acknowledge());
}

export function useTwinTask(
  space,
  twin,
  driver,
  context = "detail",
  finished = null,
  room = "",
) {
  const center = useTaskCenter();
  const [state, set] = useState({});
  const [deferred, defer] = useState(null);
  useEffect(() => {
    if (!state.review) defer(null);
  }, [state.review]);
  const active = useRef(null);
  const output = useRef(null);
  const key = taskKey(context, twin, driver);
  useLayoutEffect(() => {
    if (!context || !twin || !driver?.model) {
      set({});
      return;
    }
    defer(null);
    const job = center.open(context, twin.id, key, (session) =>
      connectTask(center, session, space, twin, driver, context),
    );
    active.current = job;
    job.listener = set;
    job.finished = finished;
    job.room = room;
    set(job.view);
    center.update(job);
    job.acknowledge();
    window.addEventListener("focus", job.acknowledge);
    document.addEventListener("visibilitychange", job.acknowledge);
    return () => {
      window.removeEventListener("focus", job.acknowledge);
      document.removeEventListener("visibilitychange", job.acknowledge);
      active.current = null;
      if (job.listener === set) {
        job.listener = null;
        job.finished = context === "detail" ? null : finished;
        if (!job.busy && !job.unread && !job.saved) job.view = {};
        center.update(job);
      }
    };
  }, [key, center, space]);
  useEffect(() => {
    if (state.review?.workspace || ((!state.busy || state.followUp || state.folder) && !state.review))
      output.current?.scrollIntoView({ block: "nearest" });
  }, [
    state.busy,
    state.review,
    state.followUp,
    state.saved,
    state.folder,
    key,
  ]);
  const execute = (query, recovery) =>
    active.current?.execute(query, recovery) ?? true;
  const view = state.key === key ? state : {};
  const {
    busy,
    review,
    followUp,
    query,
    steps = [],
    done = [],
    index,
    error,
    stopped,
  } = view;
  const choice = steps[index];
  const multi = steps.length > 1 || !!view.deciding;
  const skill = choice?.kind === "skill";
  const { pending, inputs } = review || {};
  const cancel = () => review?.answer(false);
  const confirm = () => review?.answer(true);
  const stop = () => {
    active.current.stop = true;
    active.current.answer?.(false);
    active.current.view = { ...active.current.view, stopping: true };
    set(active.current.view);
  };
  const panel = view.saved ? (
    <SavedTask
      key={key}
      saved={view.saved}
      output={output}
      error={error}
      discard={() => execute(view.saved.query, { discard: true })}
      resume={(options) => execute(view.saved.query, options)}
    />
  ) : view.folder ? (
    <section ref={output} className="twinTaskReply">
      <header>
        <b>
          {t("需要选择本次技能的工作目录", "Choose a folder for this task")}
        </b>
        <button type="button" className="ltLink" onClick={stop}>
          {t("取消任务", "Cancel task")}
        </button>
      </header>
      <p>{query}</p>
      <button className="btn primary" onClick={() => view.folder.answer(true)}>
        {t("选择文件夹", "Choose folder")}
      </button>
    </section>
  ) : review?.workspace ? (
    <section ref={output} className="twinTaskReply workspaceApproval" aria-label={t("确认本次操作", "Confirm this action")}>
      <header><b>{choice.task}</b><span>{displayTwin(twin)} · {review.workspace.owner}</span></header>
      <small>{query}</small>
      <pre className="workspaceReview">{review.workspace.details}</pre>
      <footer>
        <button type="button" className="btn" onClick={cancel}>{t("取消", "Cancel")}</button>
        <button type="button" className="btn primary" onClick={confirm}>{t("确认执行", "Confirm action")}</button>
      </footer>
    </section>
  ) : review && deferred === review ? (
    <section className="twinTaskReply">
      <header>
        <b>{t("等待你确认", "Waiting for approval")}</b>
        <button type="button" className="ltLink" onClick={() => defer(null)}>
          {t("查看操作", "Review action")}
        </button>
      </header>
      <p>{query}</p>
    </section>
  ) : review ? (
    createPortal(
      <Modal
        title={
          inputs
            ? t("确认使用步骤结果", "Confirm result sharing")
            : skill
              ? t("确认本次技能权限", "Confirm skill permissions")
              : t("确认本次操作", "Confirm this action")
        }
        close={cancel}
      >
        <div className="pluginAccess skillDialog">
          <button className="ltLink taskLater" onClick={() => defer(review)}>
            {t("稍后处理", "Review later")}
          </button>
          <strong>
            {displayTwin(twin)}
            {multi
              ? " · " +
                (review.inspecting
                  ? t("判断下一步", "Deciding next step")
                  : t("第 ", "Step ") + (index + 1) + t(" 步", ""))
              : ""}
            {!inputs &&
              " · " +
                (skill || choice.useShared
                  ? t("共享库", "Shared library")
                  : t("当前空间", "Current space"))}
          </strong>
          {(multi || review.inspecting) && (
            <>
              <h3>
                {review.inspecting
                  ? t(
                      "需要查看结果才能判断下一步",
                      "Review results to decide how to proceed",
                    )
                  : choice.task}
              </h3>
              <details>
                <summary>
                  {t("查看任务和步骤", "Review task and steps")}
                </summary>
                <p>{query}</p>
                <StepList {...view} waiting />
              </details>
            </>
          )}
          {inputs ? (
            <>
              <p className="ltWarn">
                {t(
                  review.inspecting
                    ? "以下内容可能包含私人信息。允许模型用它判断并执行下一步（含追问）吗？敏感操作仍需单独确认。"
                    : "此步骤需将下列结果交给分身模型处理，可能包含私人信息。请确认允许本步使用（含追问）。",
                  review.inspecting
                    ? "Share these results to decide and process the next step, including follow-ups. Sensitive actions still require approval."
                    : "This step sends these potentially private results to your twin’s model. Review before continuing, including follow-ups.",
                )}
              </p>
              <b>
                {label(driver)}
                {twin.fallbacks?.length
                  ? t(
                      "（含已配置的备用模型）",
                      " (including configured fallbacks)",
                    )
                  : ""}
              </b>
              {inputs.map((x) => (
                <div key={x.number}>
                  <p>
                    {x.number} · {steps[x.number - 1].task}
                  </p>
                  <pre dir="auto">{x.output}</pre>
                </div>
              ))}
              <footer>
                <button className="btn" onClick={cancel}>
                  {t("取消", "Cancel")}
                </button>
                <button className="btn primary" onClick={confirm}>
                  {t("允许本次使用", "Allow once")}
                </button>
              </footer>
            </>
          ) : skill ? (
            <SkillApproval
              {...{ pending, cancel }}
              name={choice.label}
              windows={choice.platform === "win32"}
              run={confirm}
            />
          ) : (
            <PluginApproval
              {...{ pending, confirm }}
              chosen={choice}
              title={connectorInfo({ ...choice, tool: choice.name })[0]}
              cancelPending={cancel}
            />
          )}
        </div>
      </Modal>,
      document.body,
    )
  ) : busy || done.length || error || stopped ? (
    <section
      ref={output}
      className="twinTaskReply"
      role={error ? "alert" : "status"}
    >
      <header>
        <b>
          {busy && !followUp && <LoaderCircle className="ptRotate" size={14} aria-hidden="true" />}
          {followUp
            ? t("分身等你补充", "Your twin has a question")
            : error
              ? t("执行未完成", "Task incomplete")
              : stopped
                ? t("已停止", "Stopped")
                : busy
                  ? view.deciding
                    ? t("正在判断下一步…", "Deciding next step…")
                    : choice
                      ? t("正在处理", "Working")
                      : t("正在拆解任务…", "Planning…")
                  : t("执行完成", "Completed")}{" "}
          {followUp
            ? done.length
              ? t(" · 已完成 ", " · Completed ") +
                done.length +
                t(" 步", " steps")
              : ""
            : steps.length > 1 || view.deciding
              ? busy && !view.deciding
                ? t("第 ", "Step ") + (index + 1) + t(" 步", "")
                : (busy || error || stopped
                    ? t(" · 已完成 ", " · Completed ")
                    : t(" · 共 ", " · ")) +
                  done.length +
                  t(" 步", " steps")
              : choice && taskName(choice)}
        </b>
        {!busy ? (
          <button
            type="button"
            className="ltLink"
            onClick={() => active.current?.clear()}
          >
            {t("关闭", "Close")}
          </button>
        ) : (
          <button
            type="button"
            className="ltLink"
            disabled={view.stopping}
            onClick={stop}
          >
            {followUp
              ? t("取消任务", "Cancel task")
              : view.stopping
                ? t("等待当前请求结束", "Finishing current request")
                : choice
                  ? t("停止后续步骤", "Stop after this step")
                  : t("停止任务", "Stop task")}
          </button>
        )}
      </header>
      {(multi || followUp || error || done.length > 0) && (
        <small>{query}</small>
      )}
      <Answers turns={view.clarifications} />
      {followUp ? <FollowUp {...followUp} /> : null}
      {followUp && steps.length ? (
        <details className="taskAnswers">
          <summary>{t("查看任务进度", "View progress")}</summary>
          <StepList {...view} />
        </details>
      ) : multi ? (
        <StepList {...view} />
      ) : (
        done.length > 0 && (
          <pre>
            {done[0].output || t("没有返回文本。", "No text returned.")}
          </pre>
        )
      )}
      {error && <pre className="ltWarn">{error}</pre>}
      {(error || stopped) && done.length > 0 && (
        <small>
          {t(
            "已完成的操作不会撤销。请先核对结果，避免重复执行。",
            "Completed steps were not undone. Check before retrying.",
          )}
        </small>
      )}
    </section>
  ) : null;
  return {
    execute,
    busy: !!busy,
    panel,
    visible: !!panel,
    chatNonce: view.chatNonce,
    asking: !!followUp || !!view.saved || !!view.folder || !!review,
    paused: !!review || !!view.folder || (!!view.saved && !view.saved.question),
  };
}

export function TaskHint() {
  return (
    <p className="ltHint twinTaskHint">
      {t(
        "可以说“把刚才的做法存成技能”“看看今天的待办”或“把字号调到 16”。发送消息和修改内容前会请你确认。",
        "Try “Save our approach as a skill”, “Show my tasks” or “Set text to 16 px”. You’ll review changes and outgoing messages first.",
      )}
    </p>
  );
}
