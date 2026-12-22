import { useLayoutEffect, useRef } from "react";
import { ArrowUpToLine, ArrowDownFromLine, MessageCircle, MessageCircleCheck,
  Bell, BellOff, Pencil, MinusCircle, RotateCcw, UsersRound } from "lucide-react";
import { t } from "./workbench";
import { tr } from "./language";

function MessageCircleDot({ size }) {
  return <MessageCircle size={size}><circle cx="19" cy="5" r="4" fill="currentColor" stroke="white" /></MessageCircle>;
}

export function ChatMenu({ anchor, row, close, toggle, markRead, rename, owner, busy, remove, restore, disband }) {
  const menu = useRef(null);
  useLayoutEffect(() => {
    const el = menu.current;
    el.style.left = Math.max(6, Math.min(anchor.x, innerWidth - el.offsetWidth - 6)) + "px";
    el.style.top = Math.max(6, Math.min(anchor.y, innerHeight - el.offsetHeight - 6)) + "px";
    el.querySelector("button").focus({ preventScroll: true });
    function outside(e) {
      if (!el.contains(e.target)) close();
    }
    function dismiss() { close(); }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("blur", dismiss);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("resize", dismiss);
    };
  }, [anchor]);
  function keydown(e) {
    if (e.key === "Escape" || e.key === "Tab") {
      e.stopPropagation();
      close();
      anchor.source.focus({ preventScroll: true });
    } else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      const items = [...menu.current.querySelectorAll("button:enabled")];
      const i = items.indexOf(document.activeElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1
        : (i + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
      items[next].focus();
    }
  }
  const unread = row.showUnread;
  function item(Icon, label, action, disabled, hint, danger = false) {
    return (
      <button role="menuitem" className={danger ? "imDestructive" : undefined} disabled={disabled} title={hint} onClick={() => {
        close();
        anchor.source.focus({ preventScroll: true });
        action();
      }}>
        <Icon size={17} />{label}
      </button>
    );
  }
  return (
    <div ref={menu} role="menu" className="imMenu imChatMenu" onKeyDown={keydown}
      aria-label={t("会话操作", "Chat actions")} onContextMenu={e => e.preventDefault()}>
      {item(row.pinned ? ArrowDownFromLine : ArrowUpToLine,
        row.pinned ? t("取消置顶", "Unpin") : t("置顶", "Pin"),
        () => toggle(row, "pinned"))}
      {item(unread ? MessageCircleCheck : MessageCircleDot,
        unread ? t("标为已读", "Mark as read") : t("标为未读", "Mark as unread"),
        () => unread ? markRead(row) : toggle(row, "marked"), !!unread && !!row.unread && busy)}
      {item(row.muted ? Bell : BellOff,
        row.muted ? t("取消免打扰", "Unmute") : t("消息免打扰", "Mute"),
        () => toggle(row, "muted"))}
      {!!row.grouped && item(Pencil, tr("修改群名"), () => rename(row),
        !owner || busy, !owner ? t("仅群主可修改群名", "Only the group owner can rename this group") : undefined)}
      <div role="separator" />
      {row.removed
        ? item(RotateCcw, t("恢复对话", "Restore chat"), () => restore(row))
        : item(MinusCircle, t("移除对话", "Remove chat"), () => remove(row), busy,
            t("仅从本机列表移除，保留聊天记录", "Hide from this device’s list and keep history"))}
      {!!row.grouped && (owner || !!row.groupAdmin) && item(UsersRound, t("解散群聊", "Disband group"),
        () => disband(row), busy, undefined, true)}
    </div>
  );
}
