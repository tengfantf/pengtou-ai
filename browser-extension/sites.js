// Shared URL allowlist. Only stable conversation paths, never share/search/home pages.
globalThis.WebAI = (() => {
  const sites = {
    "chatgpt.com": ["ChatGPT", /^\/(?:g\/[\w-]+\/)?c\/([\w-]{4,160})\/?$/],
    "www.doubao.com": ["豆包", /^\/chat\/([0-9]{4,64})\/?$/],
    "chat.deepseek.com": ["DeepSeek", /^\/a\/chat\/s\/([\w-]{4,160})\/?$/],
    "www.kimi.com": ["Kimi", /^\/(?:chat|c)\/([\w-]{4,160})\/?$/],
  };
  sites["kimi.com"] = sites["kimi.moonshot.cn"] = sites["www.kimi.com"];
  function identify(href) {
    try {
      const u = new URL(href),
        site = sites[u.hostname];
      if (
        !site ||
        u.protocol !== "https:" ||
        u.port ||
        u.username ||
        u.password
      )
        return;
      const chat = u.pathname.match(site[1])?.[1];
      if (!chat || ["new-chat", "newchat", "history", "search"].includes(chat))
        return;
      return {
        tool: site[0],
        chat,
        url: u.origin + u.pathname,
        key: site[0] + ":" + chat,
      };
    } catch {}
  }
  const selectors = {
    ChatGPT: [
      '[data-message-author-role="user"], [data-user-message-bubble]',
      '[data-message-author-role="assistant"], [data-chatgpt-assistant-response][data-final-response]',
      ".whitespace-pre-wrap",
      "[data-response-body], .markdown",
    ],
    豆包: [
      '[data-testid="send_message"], [data-testid="user_message"], [data-message-role="user"]',
      '[data-testid="receive_message"], [data-testid="assistant_message"], [data-message-role="assistant"]',
      '[data-testid="message_text_content"], [class*="message-content"]',
      '[data-testid="message_text_content"], [class*="markdown-body"], [class*="flow-markdown"]',
    ],
    Kimi: [
      '.segment-user, .chat-content-item-user, .chat-content-item.user, [data-role="user"]',
      '.segment-assistant, .chat-content-item-assistant, .chat-content-item.assistant, [data-role="assistant"]',
      ".user-content, .segment-content, .bubble-content",
      ".markdown, .markdown-content, .segment-content",
    ],
    DeepSeek: [
      '._9663006, .ds-message--user, [data-role="user"]',
      '.ds-message, [data-role="assistant"]',
      ".ds-message-content",
      ".ds-markdown",
    ],
  };
  function body(node, selector, strict) {
    const preferred = [...node.querySelectorAll(selector)].filter(
      (n) =>
        !n.closest(
          '[hidden],[aria-hidden=true],.ds-think-content, [data-testid*="thinking"]',
        ),
    );
    const target = preferred.at(-1) || (!strict && node);
    if (!target) return "";
    const copy = target.cloneNode(true);
    copy
      .querySelectorAll(
        'button,nav,form,textarea,input,script,style,svg,aside,[contenteditable],[hidden],[aria-hidden=true],[role=button],.ds-think-content,[data-testid*="thinking"],[class*="thinking-content"],[class*="reasoning-content"]',
      )
      .forEach((n) => n.remove());
    copy.querySelectorAll("pre").forEach((n) => n.replaceWith(" [代码略] "));
    copy
      .querySelectorAll("br,p,li,div,tr,h1,h2,h3")
      .forEach((n) => n.append(" "));
    return copy.textContent.trim().replace(/\s+/g, " ").slice(0, 4500);
  }
  function extract(tool) {
    const [user, ai, qsel, asel] = selectors[tool],
      query = user + "," + ai;
    const pairs = [];
    let q = "";
    for (const n of document.querySelectorAll(query)) {
      if (
        n.closest(
          "nav,aside,form,[hidden],[aria-hidden=true],[contenteditable],.ds-think-content",
        ) ||
        !n.getClientRects().length ||
        getComputedStyle(n).visibility === "hidden"
      )
        continue;
      const isUser = n.matches(user);
      if (n.parentElement.closest(query) && !(tool === "DeepSeek" && isUser))
        continue;
      if (isUser) q = body(n, qsel, false);
      else if (q) {
        const finalBody = n.matches("[data-chatgpt-assistant-response]");
        const a = body(n, finalBody ? "[data-response-body]" : asel, finalBody || tool === "DeepSeek");
        if (a) {
          pairs.push([q, a]);
          q = "";
        }
      }
    }
    return pairs;
  }
  function history() {
    const rows = new Map(),
      current = identify(location.href);
    if (current)
      rows.set(current.key, {
        ...current,
        current: true,
        title: document.title.slice(0, 100),
      });
    for (const a of document.querySelectorAll("a[href]")) {
      const row = identify(a.href);
      if (
        !row ||
        new URL(row.url).origin !== location.origin ||
        rows.has(row.key) ||
        a.closest(
          'article,[data-message-author-role],[data-chatgpt-assistant-response],[data-user-message-bubble],.ds-message,.markdown,[data-testid$="_message"],.segment-assistant, .segment-user',
        ) ||
        !a.getClientRects().length
      )
        continue;
      const title = (a.innerText || a.title || "").trim().slice(0, 100);
      if (title) rows.set(row.key, { ...row, title });
      if (rows.size >= 200) break;
    }
    return Array.from(rows.values());
  }
  function streaming() {
    return [
      ...document.querySelectorAll(
        '[data-testid="stop-button"], [data-testid="stop_response"], [data-testid="stop_generation"], [aria-label*="停止生成"], [aria-label*="停止回答"], [aria-label^="Stop generating"], .result-streaming, .ds-markdown--typing, .stop-button',
      ),
    ].some((n) => n.getClientRects().length);
  }
  return { identify, history, extract, streaming };
})();
