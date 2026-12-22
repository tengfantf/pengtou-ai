import { Message, SendStatus, AttachButton, FileDraft, FileCard, upload } from "./chatFiles";
import { Recommendation } from "./chatHelp";
import { twinChatSaved } from "./twinHistory";
import { IdentityAvatar } from "./accounts";
import { useEffect, useState, useLayoutEffect, useRef } from "react";
import { ArrowLeft, Bot, LoaderCircle, Send } from "lucide-react";
import { api, driverState, label } from "./drivers";
import { displayTwin, refTwin, VoicePicker } from "./twins";
import { useTaskCenter } from "./taskCenter";
import { TaskHint, useTwinTask } from "./twinTasks";
import { tr } from "./language";
import { t } from "./workbench";

function pendingLabel({ scopes, file }) {
  if (file) return t("正在发送附件…", "Sending attachment…");
  if (!scopes) return t("正在回复…", "Replying…");
  if (scopes.length === 2) return t("正在查找通讯录和公开分身…", "Searching contacts and public twins…");
  return scopes.includes("contacts") ? t("正在查找通讯录…", "Searching contacts…")
    : t("正在匹配公开分身…", "Matching public twins…");
}

export function TwinChat({
  space, profile, state, twin, back, go, chat = {}, setTwinChats,
  help, setHelp, switchHelp, openPeer, contacts, run, latest, unsynced, offline, pages,
}) {
  const driver = twin.archived ? {} : driverState(state, twin);
  const name = displayTwin(twin);
  const center = useTaskCenter();
  const { draft: ordinary = "", pending, error } = chat;
  const draft = help ? help.draft : ordinary;
  const file = help ? null : chat.file;
  const submitting = useRef(false);
  const [{ lines, older, loaded, cached }, setPage] = useState(() => {
    const saved = pages.get(twin.id);
    return { lines: saved?.lines ?? [], cached: !!saved, loaded: false };
  });
  const [loading, setLoading] = useState(false);
  const [readError, setReadError] = useState("");
  const [retry, reload] = useState(0);
  const anchor = useRef(null);
  const request = useRef(0);
  const thread = useRef(null);
  const input = useRef(null);
  // Only a fresh SQLite read enables sending and supplies the pagination cursor.
  // A late reply must always go to the twin that received the request.
  function update(fields) {
    setTwinChats((all) => {
      const old = all[twin.id] || {};
      return { ...all, [twin.id]: { ...old, ...fields } };
    });
  }
  const task = useTwinTask(space, twin, driver, "detail", () => update({ draft: "" }));
  const busy = !!pending || task.busy;
  const history = lines.filter(line => line.nonce !== task.chatNonce);
  const hasContext = lines.some(x => x.kind === "chat");
  const notice = t("聊天记录保存在本机并同步至当前账号空间，服务端可读。", "Chats are saved locally and synced to this workspace. The server can read them.");
  async function read(before) {
    const ticket = ++request.current;
    setLoading(true);
    setReadError("");
    try {
      const page = await api("twin", { action: "history", space, id: twin.id, before });
      if (request.current !== ticket) return;
      if (!before) pages.put(twin.id, { lines: page.lines });
      if (before) anchor.current = thread.current.scrollHeight - thread.current.scrollTop;
      setPage({ ...page, loaded: true, lines: before ? [...page.lines, ...lines] : page.lines });
    } catch (err) {
      if (request.current === ticket) setReadError(err.message);
    } finally {
      if (request.current === ticket) setLoading(false);
    }
  }
  useEffect(() => {
    read();
    return () => { ++request.current; };
  }, [space, twin.id, latest, retry]);
  useLayoutEffect(() => {
    const box = thread.current;
    if (anchor.current != null) {
      box.scrollTop = box.scrollHeight - anchor.current;
      anchor.current = null;
    } else box.scrollTop = box.scrollHeight;
  }, [lines, pending, task.visible, error]);
  useLayoutEffect(() => {
    if (!busy && !task.asking) input.current?.focus({ preventScroll: true });
  }, [busy, task.asking, !!help]);

  // Show the committed reply without waiting for the thread index and another history read.
  function showSaved(line) {
    if (line) setPage(page => page.lines.some(item => item.nonce === line.nonce)
      ? page : { ...page, lines: [...page.lines, line] });
    twinChatSaved(space);
  }

  async function send() {
    const query = draft.trim() || (file ? t("[附件]", "[Attachment]") : "");
    if (!loaded || !query || busy || task.asking || !driver.model) return;
    if (submitting.current || (help && !help.scopes.length)) return;
    const asked = Date.now();
    submitting.current = true;
    update({ pending: { query, asked, scopes: help?.scopes, file: file?.file.name }, error: "" });
    try {
      if (help) {
        const response = await api("team", {action:"accounts", command:"findHelper",
          space, twin:refTwin(twin), query, asked, scopes:help.scopes});
        setHelp(current => current?.id === twin.id ? null : current);
        showSaved(response.result?.line);
        return;
      }
      if (file) {
        await upload(space, {twinId:twin.id}, file, progress => update({progress}));
        await api("team", { action:"accounts", command:"im_file_private", space,
          twin:refTwin(twin), twinId:twin.id, attachment:file.id, body:query });
        update({draft:"", file:null});
        showSaved({ nonce: file.id, kind: "file", asked, sent: Date.now(), query,
          attachment: { id: file.id, name: file.file.name, size: file.file.size } });
        return;
      }
      if (await task.execute(query)) return;
      const result = await api("ask", {
        space, query, asked, twin: refTwin(twin), provider: driver.provider,
        model: driver.model, chat: true, continueChat: hasContext,
      });
      if (!result.nonce) {
        update({ error: tr(result.reply) });
        return;
      }
      update({ draft: "" });
      showSaved(result.line);
    } catch (err) {
      update({ error: err.message });
    } finally {
      submitting.current = false;
      update({ pending: false, progress:null });
    }
  }

  return (
    <section className="twinChat">
      <header className="imHead">
        <button className="imBack" onClick={back} aria-label={contacts ? tr("通讯录") : tr("消息")}><ArrowLeft size={17} /></button>
        <span className="imAvatar imTwinAvatar"><Bot size={21} /></span>
        <div className="imGrow">
          <h3>{name}</h3>
          <small>{twin.archived ? t("历史分身", "Archived twin") : label(driver)}</small>
        </div>
        <small className="twinSync" title={notice}>
          {offline || unsynced ? <button className="ltLink" onClick={() => twinChatSaved(space)}>
            {offline ? t("重试同步", "Retry sync") : t("待同步", "Sync pending")}
          </button> : offline === null ? t("同步中…", "Syncing…") : t("已同步", "Synced")}
        </small>
        {!twin.archived && <button className="ltLink" onClick={() => go(0, "twin:" + twin.id)}>
          {t("分身设置", "Twin settings")}
        </button>}
      </header>
      <div className="imThread" ref={thread}>
        {readError && <button className="ltLink" onClick={() => reload(n => n + 1)}>{readError} · {t("重试", "Retry")}</button>}
        {older && <button className="ltLink imStamp" disabled={loading} onClick={() => read(lines[0].nonce)}>
          {t("加载更早的消息", "Show earlier messages")}
        </button>}
        {(loaded || cached) && !lines.length && !task.visible && !pending && (
          <div className="twinIntro">
            <Bot size={36} />
            <h3>{t(`和${name}聊聊`, `Chat with ${name}`)}</h3>
            {twin.role && <p>{twin.role}</p>}
            {!!twin.sharedSkills?.length && <p>{t("可用技能", "Available skills")} · {twin.sharedSkills.map(x => x.name).join("、")}</p>}
            <TaskHint />
            <p>{notice}</p>
          </div>
        )}
        {history.map(({ nonce, sent, asked, name:author, query, reply, kind, helper, attachment }, i) => (
          <div key={nonce}>
            <Message mine author={profile.name} sent={asked || sent} previousSent={history[i - 1]?.sent}
              avatar={<IdentityAvatar profile={profile} />}>
              <p>
                {(!attachment || !["[附件]", "[Attachment]"].includes(query)) && query}
                {attachment && <FileCard space={space} twinId={twin.id} file={attachment}/>}
              </p>
            </Message>
            {kind !== "file" && (
              <Message author={name || author} sent={sent} previousSent={asked || sent}
                detail={kind === "task" && t(" · 任务", " · Task")}
                avatar={<span className="imAvatar imTwinAvatar"><Bot size={18} /></span>}>
                <p>{center.results.get(nonce) ?? reply}</p>
                {helper && <Recommendation candidate={helper} space={space} openPeer={openPeer}/>}
              </Message>
            )}
          </div>
        ))}
        {pending && !task.asking && !lines.some(line => line.asked === pending.asked) && (
          <div className="twinPending">
            <Message mine author={profile.name} sent={pending.asked} previousSent={history.at(-1)?.sent}
              avatar={<IdentityAvatar profile={profile} />}>
              <p>{pending.query}{pending.file && <><br/>{pending.file}</>}</p>
            </Message>
            {(!task.busy || pending.scopes) && <SendStatus since={pending.asked}>
              {pendingLabel(pending)}
            </SendStatus>}
          </div>
        )}
        {task.panel}
        {error && <p className="ltWarn" role="alert">{error}</p>}
      </div>
      {twin.archived ? (
        <div className="twinRestore">
          <p>{t("本机没有这个分身。恢复后将保留名称和聊天记录，模型、记忆和插件需在本机设置。", "Restore this twin’s name and history. Configure its model, memory and plugins on this device.")}</p>
          <button className="btn primary" onClick={() => run("twin", { action: "restoreChat", id: twin.id })}>
            {t("在本机恢复分身", "Restore on this device")}
          </button>
        </div>
      ) : !driver.model ? (
        <button className="btn imFoot" onClick={() => go(0, "twin:" + twin.id)}>
          {t("请先为分身连接模型", "Connect a model to chat")}
        </button>
      ) : !task.asking && (
        <form className="imCompose" onSubmit={(event) => { event.preventDefault(); send(); }}>
          <div>
            {help && <div className="findHelp">
              <div className="findRow">
                <strong>{t("自动求助","Find help")}</strong>
                <VoicePicker state={state} value={twin.id} set={switchHelp} allowHuman={false} disabled={!!busy}/>
                <button type="button" className="ltLink" disabled={!!busy} onClick={() => setHelp(null)}>{t("退出求助","Cancel")}</button>
              </div>
              <div className="findRow">
                <span>{t("寻找范围","Search in")}</span>
                {["contacts","strangers"].map(scope =>
                  <label key={scope}><input type="checkbox" disabled={!!busy}
                    checked={help.scopes.includes(scope)}
                    onChange={() => setHelp({...help, scopes:help.scopes.includes(scope)
                      ? help.scopes.filter(s => s !== scope) : [...help.scopes,scope]})}/>
                    {scope === "contacts" ? tr("通讯录") : t("陌生人","Strangers")}
                  </label>)}
              </div>
              <small>{help.scopes.length ? t("先查经验，再推荐一人。查找陌生人时，云端用提炼出的领域词匹配公开分身，确认后才联系。","Check experience first. Search public profiles using extracted topics in the cloud. Contact requires confirmation.") : t("请至少选择一个范围","Choose at least one scope")}</small>
            </div>}
            <FileDraft privateChat item={file} progress={chat.progress} disabled={!!busy}
              remove={() => update({file:null})}/>
            <textarea ref={input} value={pending ? "" : draft} maxLength={400} disabled={!!busy}
              placeholder={help ? t("描述遇到的问题，让分身帮你找人…","Describe your problem…") : t("提问或描述要完成的任务…", "Ask a question or describe a task…")}
              onChange={(event) => help ? setHelp({...help,draft:event.target.value}) : update({ draft: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault();
                  send();
                }
              }} />
            <footer>
              {!help && <AttachButton disabled={!loaded || !!busy} select={file => update({file})} error={error => update({error})}/>}
              <button className="btn primary" aria-busy={busy} disabled={!loaded || busy || (!draft.trim() && !file) || (help && !help.scopes.length)}>
                {busy ? <><LoaderCircle className="ptRotate" size={15} aria-hidden="true" />
                  {pending?.scopes ? t("查找中", "Searching") : pending?.file ? t("发送中", "Sending") : tr("处理中")}</>
                  : <><Send size={14} />{tr("发送")}</>}
              </button>
            </footer>
          </div>
        </form>
      )}
    </section>
  );
}
