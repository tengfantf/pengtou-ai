import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTaskCenter } from "./taskCenter";
import { api } from "./drivers";
import { sessionKey } from "./accounts";

// Shared by the inbox, directory and unread badge. Keep account defaults in
// the current DesktopSession only, separate from room permissions and history.
export function messageListSnapshot({ rooms, people, byAccount, defaultReply }) {
  return { rooms, people, syncedAt: Date.now(), byAccount: byAccount === true, defaultReply };
}

// The activation token changes on every space switch. Only store flags keyed by
// stable identities here, never account tokens, names or message previews.
export function chatKey(row) {
  if (row.twin || row.paired) return row.id;
  return row.grouped ? "group:" + row.id : "dm:" + (row.peer || row.id);
}

// An arrival makes the row visible again, without changing any read cursor.
const latest = row => JSON.stringify([row.id, row.seq ?? row.sent ?? row.created ?? 0]);
export const removed = (row, item) => item?.removedAt === latest(row);

// Combine bursts, but never lose the last notification during a slow sync
// or interrupt a history page. The event carries no account or message data.
export function useChatPush(space, refresh, blocked) {
  const latest = useRef();
  useLayoutEffect(() => { latest.current = {refresh, blocked}; });
  useEffect(() => {
    if (!space) return;
    let queued = false, running = false, disposed = false, timer;
    let retries = 0;
    async function flush() {
      if (disposed || running || !queued) return;
      if (latest.current.blocked?.()) {
        timer = setTimeout(flush, 60);
        return;
      }
      queued = false;
      running = true;
      try {
        if (await latest.current.refresh(() => !disposed) === false) throw Error();
        retries = 0;
      } catch {
        if (!queued && retries < 3) {
          queued = true;
          retries++;
        }
      } finally {
        running = false;
        if (!disposed && queued) timer = setTimeout(flush, retries ? 250 * 2 ** retries : 0);
      }
    }
    function changed() {
      retries = 0;
      if (queued) return;
      queued = true;
      if (!running) timer = setTimeout(flush, 15);
    }
    window.addEventListener("pengtou-chat", changed);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("pengtou-chat", changed);
    };
  }, [space]);
}

export function useChatPreferences(v, lists, setLists, watching, threads, pair, twins) {
  const tenant = v.profiles.find(p => p.id === v.active)?.tenant;
  const key = "pt-chat-flags-v1:" + JSON.stringify([v.loginId, v.active, tenant]);
  const [flags, setFlags] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(key)) || {};
    } catch {
      return {};
    }
  });
  function change(row, patch) {
    const id = chatKey(row);
    setFlags(old => {
      const item = { ...old[id] };
      const changes = typeof patch === "function" ? patch(item) : patch;
      if (Object.entries(changes).every(([k,v]) => item[k] === (v || undefined))) return old;
      for (const [k,v] of Object.entries(changes)) {
        if (v) item[k] = v;
        else delete item[k];
      }
      const next = { ...old };
      if (Object.keys(item).length) next[id] = item;
      else delete next[id];
      return next;
    });
  }
  function toggle(row, field) {
    change(row, item => ({ [field]: !item[field] }));
  }
  function opened(row) {
    if (row) change(row, { marked: false, removedAt: null });
  }
  function startTwin(id) {
    const now = Date.now();
    change({ twin: id, id: "twin:" + id }, item => ({
      startedAt: item.startedAt || now, marked: false, removedAt: null,
    }));
  }
  function remove(row) {
    change(row, { removedAt: latest(row), marked: false, pinned: false });
  }
  function forget(row) {
    change(row, { removedAt: null, marked: false, pinned: false, muted: false });
  }
  useEffect(() => {
    try {
      if (Object.keys(flags).length) localStorage.setItem(key, JSON.stringify(flags));
      else localStorage.removeItem(key);
    } catch { /* Settings are still usable for this session. */ }
  }, [flags, key]);

  const rooms = lists?.rooms ?? [];
  const center = useTaskCenter();
  useLayoutEffect(() => {
    // Keep background tasks in the inbox while silencing their popups.
    center.isMuted = ({ channel, id }) => {
      if (channel === "detail") return flags["twin:" + id]?.muted;
      const room = rooms.find(row => channel === "im:" + row.id);
      return room && flags[chatKey(room)]?.muted;
    };
    return () => { delete center.isMuted; };
  }, [center, lists, flags]);

  const perRoom = Object.keys(flags).some(id =>
    (id.startsWith("group:") || id.startsWith("dm:")) && (flags[id]?.muted || flags[id]?.removedAt));
  const total = rooms.reduce((n, row) => n + (row.unread || 0), 0);
  // Outside the inbox, status only supplies a total. Resolve changes by room
  // before displaying a badge, so a muted arrival never flashes a red count.
  useEffect(() => {
    if (!perRoom || watching || v.locked || v.unread == null || total === v.unread) return;
    let live = true;
    api("team", { action: "accounts", command: "im_sync", byAccount: true, cid: "", space: v.space })
      .then(response => {
        if (!live || sessionKey(response) !== sessionKey(v)) return;
        const { rooms, people } = response.result;
        if (Array.isArray(rooms) && Array.isArray(people))
          setLists(messageListSnapshot(response.result));
      })
      .catch(() => {});
    return () => { live = false; };
  }, [perRoom, watching, v.space, v.locked, v.unread, total]);

  let badge = perRoom ? 0 : (v.unread ?? total);
  for (const row of rooms) {
    const item = flags[chatKey(row)];
    if (item?.muted || removed(row, item)) continue;
    if (perRoom) badge += row.unread || 0;
    if (!row.unread && item?.marked) badge++;
  }
  // Empty conversations stay local. A synced turn takes precedence over the
  // placeholder without creating an extra row or writing to message history.
  const twinThreads = [...threads];
  const localIds = new Set(threads.map(row => "twin:" + row.twin));
  for (const { id } of twins) {
    const key = "twin:" + id;
    if (localIds.has(key) || !flags[key]?.startedAt) continue;
    twinThreads.push({ twin: id, created: flags[key].startedAt });
    localIds.add(key);
  }
  if (pair?.active) localIds.add("pair:" + pair.room);
  for (const id of localIds) if (flags[id]?.marked && !flags[id].muted) badge++;
  return { flags, change, toggle, opened, startTwin, twinThreads, remove, forget, badge };
}
