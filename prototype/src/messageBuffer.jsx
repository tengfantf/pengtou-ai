import { useSyncExternalStore } from "react";
import { api } from "./drivers";
import { upload } from "./chatFiles";
import { t } from "./workbench";

// Both stores belong to one signed-in workspace, across room/tab changes.
// Draft keystrokes should not re-render the sidebar and entire transcript.
function store(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    read: () => value,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    update(change) {
      const next = change(value);
      if (next === value) return;
      value = next;
      for (const fn of listeners) fn();
    },
  };
}

export function createDrafts() {
  return store({});
}

export function MessageInput({ drafts, draftKey, editor, ...props }) {
  const text = useSyncExternalStore(drafts.subscribe, () => drafts.read()[draftKey] || "");
  return <textarea {...props} ref={editor} value={text} onChange={event => {
    const value = event.target.value;
    drafts.update(old => ({ ...old, [draftKey]: value }));
  }} />;
}

export function createOutbox(space) {
  const items = store([]);
  const idle = new Set();
  let running = false;
  let closed = false;

  function patch(nonce, fields) {
    items.update(old => old.map(item => item.nonce === nonce ? { ...item, ...fields } : item));
  }

  // Preserve Enter order. Send the next message as soon as the preceding
  // receipt arrives, without a full conversation sync in between.
  async function drain() {
    if (running || closed) return;
    running = true;
    try {
      while (!closed) {
        const item = items.read().find(x => !x.seq && !x.error);
        if (!item) break;
        const { nonce, cid, file, args, onReceipt } = item;
        let seq;
        try {
          if (file) await upload(space, {cid}, file, progress => patch(nonce, { progress }));
          if (closed || !items.read().some(x => x.nonce === nonce)) continue;
          const response = await api("team", { space, action:"accounts", command:"im_send",
            byAccount:true, cid, nonce, ...args });
          seq = response.result?.seq;
          if (!seq) throw Error(t("未收到发送回执", "Missing receipt"));
        } catch (error) {
          patch(nonce, { error: error.message || t("发送失败", "Send failed") });
          continue;
        }
        patch(nonce, { seq, file: null, onReceipt: null });
        if (!closed) onReceipt?.(seq);
      }
    } finally {
      running = false;
      if (!closed) for (const refresh of idle) refresh();
    }
  }

  return {
    read: items.read,
    subscribe: items.subscribe,
    start() {
      closed = false;
      return () => { closed = true; };
    },
    onIdle(refresh) {
      idle.add(refresh);
      return () => idle.delete(refresh);
    },
    send(item) {
      items.update(old => [...old, item]);
      void drain();
    },
    retry(item) {
      if (!item.error || !items.read().includes(item)) return;
      // Reuse the nonce even if the previous response was lost after commit.
      items.update(old => [...old.filter(x => x !== item),
        { ...item, error: "", sent: Date.now(), progress: null }]);
      void drain();
    },
    remove(nonce) {
      items.update(old => old.filter(item => item.nonce !== nonce));
    },
    forget(cid) {
      items.update(old => old.filter(item => item.cid !== cid));
    },
    reconcile(cid, start, lines, uid) {
      if (!items.read().length) return;
      const through = lines.at(-1)?.seq || 0;
      const received = new Set(lines.filter(m => m.sender === uid).map(m => m.nonce));
      items.update(old => {
        const next = old.filter(item => item.cid !== cid ||
          (item.start === start && !received.has(item.nonce) && (!item.seq || item.seq > through)));
        return next.length === old.length ? old : next;
      });
    },
  };
}
