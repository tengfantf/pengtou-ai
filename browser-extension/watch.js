// No page-world bridge. The page never receives the pairing token or sync grants.
(() => {
  const send = (msg) => chrome.runtime.sendMessage(msg);
  let key,
    known = new Set(),
    armed = false,
    last = "",
    candidate = "",
    since = 0,
    busy = false,
    retry = 0;
  let dirty = true;
  // URL changes in single-page apps do not always cause a page load.
  const observer = new MutationObserver(() => {
    dirty = true;
  });
  function read(expected) {
    const row = WebAI.identify(location.href);
    if (!row || expected !== row.key || WebAI.streaming()) return;
    return { key: row.key, pairs: WebAI.extract(row.tool) };
  }
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg.op === "list") reply(WebAI.history());
    if (msg.op === "read") reply(read(msg.key) || null);
    if (msg.op === "reload") {
      key = null;
      reply(true);
    }
  });
  async function check() {
    if (busy || !chrome.runtime?.id) return;
    busy = true;
    try {
      const row = WebAI.identify(location.href);
      if (row?.key !== key) {
        observer.disconnect();
        dirty = true;
        armed = false;
        last = candidate = "";
        known.clear();
        retry = 0;
        key = row?.key;
        if (row) {
          const answer = await send({ op: "watch", key });
          if (row.key !== key) return;
          armed = answer.watch;
          if (armed)
            observer.observe(document.documentElement, {
              subtree: true,
              childList: true,
              characterData: true,
              attributes: true,
              attributeFilter: [
                "class",
                "hidden",
                "aria-hidden",
                "data-testid",
              ],
            });
        }
      }
      if (!armed || Date.now() < retry || (!dirty && !candidate && !retry))
        return;
      dirty = false;
      retry = 0;
      const data = read(key);
      if (!data?.pairs.length) {
        candidate = "";
        return;
      }
      const value = JSON.stringify(data.pairs);
      if (value === last) {
        candidate = "";
        return;
      }
      if (value !== candidate) {
        since = Date.now();
        candidate = value;
        return;
      }
      if (Date.now() - since < 3500) return;
      const pairs = data.pairs.filter(
        (pair) => !known.has(JSON.stringify(pair)),
      );
      if (!pairs.length) {
        last = value;
        return;
      }
      const current = key;
      const result = await send({ op: "sync", key: current, pairs });
      if (current !== key) return;
      if (result.revoked) {
        armed = false;
        observer.disconnect();
      } else if (result.error) retry = Date.now() + 30000;
      else {
        last = value;
        known = new Set(data.pairs.map((pair) => JSON.stringify(pair)));
      }
    } catch {
      if (!armed) key = null;
      retry = Date.now() + 30000;
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(() => {
    if (!chrome.runtime?.id) {
      clearInterval(timer);
      observer.disconnect();
    } else check();
  }, 2100);
  check();
})();
