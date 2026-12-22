import { tr } from "./language";

// Existing grants can still be revoked from the chat status banner.
export function StopHosting({ initial, act, busy, close }) {
  return (
    <>
      <p>
        {tr("停止后，自动同步一并关闭，云端立即删除此会话托管的")}{" "}
        {initial.cards.length + (initial.feed?.cards.length || 0)}{" "}
        {tr("条摘要。已发送到聊天里的内容会保留。其他会话不受影响。")}
      </p>
      <footer>
        <button className="imSub" disabled={busy} onClick={close}>
          {tr("取消")}
        </button>
        <button
          className="imRed"
          disabled={busy}
          onClick={() => act("unhost", { revision: initial.rev })}
        >
          {tr("确认停止托管")}
        </button>
      </footer>
    </>
  );
}

export function Reading({ value, run, model, quote }) {
  return (
    <div className="hostReading">
      <div>
        <button
          className="imLink"
          title={tr(
            "将本次提问、相关追问和最多三条已发布摘要交给你的模型，使用你的额度",
          )}
          disabled={!model || value?.pending}
          onClick={() => run(false)}
        >
          {tr("用我的 ")}
          {model || tr("模型")}
          {tr(" 解读")}
        </button>
        <button
          className="imLink"
          disabled={value?.pending}
          title={tr(
            "将问题与相关已发布摘要交给 Cloudflare Workers AI 免费模型，额度用完不调用付费服务",
          )}
          onClick={() => run(true)}
        >
          {tr("免费云模型解读")}
        </button>
      </div>
      {value && (
        <section>
          <small>
            {value.name}
            {tr(" · 仅你可见")}
          </small>
          {value.pending ? tr("正在解读…") : value.error || value.reply}
          {value.reply && (
            <button className="imLink" onClick={() => quote(value)}>
              {tr("放入输入框")}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
