import { useEffect, useState } from "react";
import { Send } from "lucide-react";
import { api } from "./drivers";
import { Modal, t } from "./workbench";

export function ChatHelp({ start, space, disabled }) {
  const [previous, setPrevious] = useState(false);
  const [error, fail] = useState("");
  useEffect(() => {
    let live = true;
    api("team",{action:"chatAskState",cid:"contacts",space}).then(r => {
      if (live) setPrevious(!!(r.enabled || r.legacy));
    }).catch(e => { if (live) fail(e.message); });
    return () => { live = false; };
  }, [space]);
  return <>
    {previous && <button className="ltLink" title={t("关闭此前授权的工作对话后台求助","Stop previous automatic requests")}
      onClick={async () => {
        try {
          await api("team",{action:"chatAskOff",cid:"contacts",space});
          setPrevious(false);
        } catch (e) { fail(e.message); }
      }}>{t("停止后台求助","Stop hooks")}</button>}
    <button type="button" className="imHelp" data-chat-help="" disabled={disabled}
      title={t("请我的分身帮忙找人，确认后再联系","Find one person with my twin. Contact only after confirmation.")}
      onClick={start}><Send size={14}/>{t("自动求助","Find help")}</button>
    {error && <Modal title={t("后台求助","Background requests")} close={() => fail("")}>{error}</Modal>}
  </>;
}

export function Recommendation({ candidate, space, openPeer }) {
  const [confirm, show] = useState(false);
  const [busy, wait] = useState(false);
  const [sent, done] = useState(false);
  const [error, fail] = useState("");
  const stranger = !!candidate.code;
  async function contact() {
    if (busy) return;
    if (!stranger) return openPeer(candidate.peer);
    wait(true);
    try {
      await api("team",{action:"accounts",command:"im_helper_request",space,
        code:candidate.code,confirmed:true});
      done(true);
      show(false);
    } catch(e) { fail(e.message); }
    finally { wait(false); }
  }
  return <>
    <button type="button" className="ltLink" disabled={sent} onClick={() => show(true)}>
      {sent ? t("好友申请已发送","Request sent") : t("联系对方","Contact")}
    </button>
    {confirm && <Modal title={t("联系「"+candidate.name+"」","Contact "+candidate.name)} busy={busy} close={() => show(false)}>
      <p>{stranger ? t("将发送好友申请，对方能看到你的姓名、邮箱和所属企业。通过后可私聊。不会发送问题原文。","Send a friend request sharing your name, email and organization. Your question stays private.") :
        t("将打开与这位联系人的单聊，由你决定发送什么。","Open a direct chat and choose what to send.")}</p>
      {error && <p className="ltWarn" role="alert">{error}</p>}
      <footer><button className="btn" disabled={busy} onClick={() => show(false)}>{t("取消","Cancel")}</button>
        <button className="btn primary" disabled={busy} onClick={contact}>{stranger ? t("发送好友申请","Send request") : t("打开单聊","Open chat")}</button></footer>
    </Modal>}
  </>;
}
