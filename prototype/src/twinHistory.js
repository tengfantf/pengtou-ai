import { useEffect, useState } from "react";
import { api } from "./drivers";

// Publish only a workspace invalidation, never message content.
export function twinChatSaved(space) {
  window.dispatchEvent(new CustomEvent("pengtou-twin-history", { detail: space }));
}

export function useTwinHistory(space, locked, initialIndex) {
  const [index, setIndex] = useState(initialIndex ?? { threads: [], pending: [] });
  const [offline, setOffline] = useState(null);
  useEffect(() => {
    if (locked) return;
    let live = true, syncing = false, queued = false, generation = 0;
    async function local() {
      const ticket = ++generation;
      try {
        const data = await api("twin", { action: "threads", space });
        if (live && generation === ticket && data?.threads) setIndex(data);
      } catch {
        if (live) setOffline(true);
      }
    }
    async function sync() {
      if (syncing) {
        queued = true;
        return;
      }
      syncing = true;
      try {
        do {
          queued = false;
          const ticket = generation;
          const { result } = await api("team", { action: "accounts", command: "twinChatSync", space });
          if (!live) return;
          if (!result?.threads) {
            setOffline(true);
            return;
          }
          if (ticket === generation) {
            ++generation;
            setIndex(result);
          }
          setOffline(false);
          queued ||= result.more;
        } while (live && queued);
      } catch {
        if (live) setOffline(true);
      } finally {
        syncing = false;
      }
    }
    const saved = (event) => {
      if (event.detail !== space) return;
      local();
      sync();
    };
    const wake = () => {
      if (document.visibilityState === "visible") sync();
    };
    local();
    sync();
    const timer = setInterval(wake, 60000);
    window.addEventListener("pengtou-twin-history", saved);
    window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", wake);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("pengtou-twin-history", saved);
      window.removeEventListener("online", sync);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [space, locked]);
  return { ...index, offline };
}
