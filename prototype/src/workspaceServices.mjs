// Only owner tasks get this adapter. No model-provided object is spread into
// a bridge request. Resolve names in the active space before showing approval.
const ref = ({ id, rev }) => ({ id, rev });
const normal = s => String(s || "").trim().normalize("NFC").toLowerCase();
const unique = (rows, name, label = x => x.name) => {
  const hits = rows.filter(x => normal(label(x)) === normal(name));
  if (hits.length !== 1) throw Error(hits.length
    ? `有多个「${name}」，请先核对身份或改用对应页面。`
    : `当前空间未找到「${name}」，请核对完整名称。`);
  return hits[0];
};
const nonce = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
  n => n.toString(16).padStart(2, "0")).join("");
const on = x => x ? "已开启" : "已关闭";
const lines = (items, q) => {
  const rows = items.filter(x => x && (!q || normal(x).includes(normal(q))));
  if (!rows.length) return "没有匹配的记录。";
  const text = rows.slice(0, 40).join("\n");
  return text.slice(0, 10000) + (rows.length > 40 || text.length > 10000 ? "\n…（已截断）" : "");
};
const person = p => [p.name, p.company].filter(Boolean).join(" · ");
const language = { auto: "跟随系统", "zh-CN": "简体中文", "en-US": "English" };
const role = { owner: "管理员", member: "成员", personal: "个人空间" };

export async function prepareWorkspace({ api, center, twin, space }, choice) {
  const ctx = () => {
    const current = center.workspace;
    const v = current?.identity.v;
    if (!v || v.space !== space || v.locked || v.signedOut)
      throw Error("空间已变更，请重新发起。");
    return current;
  };
  const { identity, size } = ctx();
  const { current: me, v } = identity;
  const { name, args: a, task } = choice;
  const call = (op, params = {}) => {
    ctx();
    return api(op, { ...params, space });
  };
  const account = async (command, fields = {}) =>
    (await call("team", { action: "accounts", command, ...fields })).result;
  const im = (op, fields) => account("im_" + op, { byAccount: true, ...fields });
  const sync = (cid = "") => im("sync", { cid, read: 0, after: 0 });
  const team = (action, fields) => call("team", { action, ...fields });
  const changeTwin = async (action, fields) => {
    const next = await call("twin", { action, ...fields });
    ctx().refresh(next);
  };
  const read = output => ({ output });
  const write = (details, apply) => ({
    details: { owner: person(me), details },
    apply: async () => {
      ctx();
      return (await apply()) || task + "，已完成。";
    },
  });
  const state = await call("status");
  const roster = state.twins.items;
  const actor = roster.find(x => x.id === twin.id && x.rev === twin.rev);
  if (!actor) throw Error("分身已变更，请重新发起。");
  const selected = a.twin ? unique(roster, a.twin) : actor;
  const admin = me.tenant && me.role === "owner";
  const spaceName = p => p.company || p.name;
  const query = a.query || "";
  switch (name) {
    case "features":
    case "plugins":
      return read((await call("skillTask", { action: "workspaceInfo", name, twin: ref(actor) })).output);
    case "open": {
      let [page, mode = ""] = a.destination;
      if ([13, 14, 15].includes(page) && !admin) throw Error("仅当前企业管理员可用。");
      if (mode === "requests" && !me.tenant) throw Error("请先切换到企业空间。");
      if (mode === "twin" || mode === "models") mode += ":" + actor.id;
      return { output: "前往" + a.page, after: () => page === 0 && mode === "create"
        ? ctx().createTwin() : ctx().go(page, mode) };
    }
    case "twins":
      return read(lines(roster.map(x => `${x.name}${state.twins.active === x.id ? "（默认）" : ""} · 今日 ${state.replyUsage[x.id] || 0}/${x.dailyReplyLimit} ${x.role || ""}`)));
    case "createTwin":
      return write([a.name, a.role, a.style, "独立记忆，不授予现有资料或插件权限。"].filter(Boolean).join("\n"), async () => {
        await changeTwin("save", { name: a.name, role: a.role || "", style: a.style || "", mode: "private", sources: [] });
        return "已创建分身「" + a.name + "」，并设为默认。";
      });
    case "activateTwin":
      return write(selected.name, () => changeTwin("activate", { ref: ref(selected) }));
    case "replyLimit":
      if (selected.id === actor.id && a.limit <= (state.replyUsage[actor.id] || 0))
        throw Error("本次回复需要一条额度。可在统计看板中暂停当前分身。");
      return write(selected.name + " · " + a.limit + " 条/天",
        () => changeTwin("replyLimit", { ref: ref(selected), dailyReplyLimit: a.limit }));
    case "dashboard": {
      const days = a.days || 7;
      const data = await call("twin", { action: "stats", days, id: a.twin ? selected.id : "" });
      const total = data.trend.reduce((n, x) => n + x, 0);
      return read(lines([`${a.twin || "全部分身"} · 近 ${days} 天`,
        `共 ${total} 次回复，涉及 ${data.rooms} 个会话`,
        "每日回复量  " + data.trend.join(" · "),
        ...(a.twin ? [selected] : roster).map(x => `${x.name} · 今日 ${data.usage[x.id] || 0}/${x.dailyReplyLimit}`)]));
    }
    case "models":
      return read(lines(state.connections.map(x => [x.provider, x.model, x.id === state.defaultConnection && "默认"].filter(Boolean).join(" · "))));
    case "history": {
      const data = await call("twin", { action: "history", id: actor.id });
      return read(lines(data.lines.filter(x => x.kind === "chat").slice(-8)
        .map(x => "我  " + x.query + "\n" + actor.name + "  " + x.reply), query));
    }
    case "defaultReply": {
      const data = a.enabled ? await call("twin", { action: "replyModel", ref: ref(selected) }) : null;
      if (a.enabled && !data?.driver?.[1]) throw Error("请先配置分身回复模型。");
      const detail = a.enabled ? `使用 ${selected.name} · ${data.driver[1]} 自动回复单聊及指定它的群消息。会将相关消息提交给模型并代表你发送回复。已单独设置的会话保持不变。` : "关闭默认回复，已单独设置的会话保持不变。";
      return write(detail, async () => {
        await im("default", { enable: a.enabled, groups: true, confirmed: true,
          ...(a.enabled ? { twin: ref(selected), driver: data.driver } : {}) });
      });
    }
    case "addFriend":
      return write(a.email, async () => { await im("friend_request", { email: a.email }); });
    case "contacts":
    case "requests":
    case "friendReply":
    case "messages":
    case "markRead":
    case "pin":
    case "mute":
    case "disableReply":
    case "openChat":
    case "leaveGroup":
    case "disbandGroup":
    case "groupAdmin":
    case "groupKick":
    case "createGroup":
    case "renameGroup":
    case "groupAdd":
    case "send": {
      const { people, rooms, incoming = [] } = await sync();
      const roomName = room => room.grouped ? room.title : people.find(x => x.id === room.peer)?.name;
      if (name === "contacts") return read(lines(people.map(person), query));
      if (name === "requests") return read(lines(incoming.map(person)));
      if (name === "friendReply") {
        const req = unique(incoming, a.name);
        return write([person(req), req.email, a.decision === "accept" ? "接受" : "拒绝"].join("\n"),
          async () => { await im("friend_reply", { requestId: req.id, decision: a.decision === "accept" ? "accept" : "decline" }); });
      }
      if (name === "messages" && !a.room)
        return read(lines(rooms.map(r => `${roomName(r) || "会话"} · 未读 ${r.unread || 0}  ${r.preview || ""}`), query));
      const members = (a.members || []).map(n => unique(people, n));
      const ids = members.map(p => p.id);
      if (name === "createGroup") {
        if (ids.length < 2) throw Error("创建群聊需要至少两位联系人。");
        return write([a.title, ...members.map(person)].join("\n"),
          async () => { await im("create", { ids, title: a.title }); });
      }
      const room = unique(rooms, a.room, roomName);
      const cid = room.id;
      const to = room.grouped ? "群聊 · " + room.title + "（" + room.size + " 人）"
        : "单聊 · " + person(people.find(x => x.id === room.peer));
      if (name === "messages") {
        const data = await sync(cid);
        if (data.gone || data.cid && data.cid !== cid) throw Error("会话已变化。");
        return read(lines(data.lines.slice(-40).map(x => (x.author || (x.sender === me.id ? me.name : "对方")) + "  " + x.body), query));
      }
      if (name === "send") {
        const id = nonce();
        return write(to + "\n以本人身份发送\n" + a.body, async () => {
          await im("send", { cid, body: a.body, target: "", agent: false, nonce: id });
          return "已发送给" + to;
        });
      }
      if (name === "openChat")
        return { output: "前往" + to, after: () => ctx().openChat({ room: cid, task: true }) };
      if (name === "disableReply")
        return write(to, async () => { await im("disable", { cid }); });
      if (name === "pin" || name === "mute")
        return write(to + (a.enabled ? " · 开启" : " · 关闭"), async () => {
          ctx().chatPreferences.change(room, { [name === "pin" ? "pinned" : "muted"]: a.enabled });
        });
      if (name === "markRead")
        return write(to, async () => {
          await im("sync", { cid, read: room.seq, after: room.seq });
          ctx().chatPreferences.opened(room);
        });
      if (!room.grouped) throw Error("请指定群聊。");
      if (name === "leaveGroup" || name === "disbandGroup") {
        if (name === "disbandGroup" && room.creator !== me.id) throw Error("仅群主可以解散群聊。");
        return write(to + (name === "disbandGroup" ? " · 所有成员将失去该群聊，无法撤销。" : " · 将失去该群聊的访问权限。"), async () => {
          if (name === "disbandGroup") await im("disband", { cid, confirmed: true, title: room.title });
          else await im("exit", { cid });
          ctx().chatPreferences.forget(room);
        });
      }
      if (name === "groupAdmin" || name === "groupKick") {
        const data = await sync(cid);
        const peer = unique(data.members.filter(p => p.id !== me.id), a.name);
        const change = name === "groupKick" ? "移出群聊" : a.enabled ? "设为管理员" : "取消管理员";
        return write([to, person(peer), change].join("\n"), async () => {
          if (name === "groupKick") await im("kick", { cid, peer: peer.id });
          else await im("group_admin", { cid, peer: peer.id, enabled: a.enabled });
        });
      }
      if (name === "renameGroup")
        return write(to + "\n新群名  " + a.title, async () => { await im("title", { cid, title: a.title }); });
      return write([to, ...members.map(person)].join("\n"), async () => { await im("add", { cid, ids }); });
    }
    case "createTodo":
      return write(a.title, () => changeTwin("addTodo", { ref: ref(actor), confirmed: true, title: a.title }));
    case "todos":
    case "finishTodo":
    case "answerTodo": {
      const pair = await team("todos");
      const todo = [...(state.todos || []).map(local => ({title: local.title, local})),
        ...(pair.tasks || []).map(x => ({ title: x.q, task: x })),
        ...state.mind.followups.map(x => ({ title: "跟进会话 " + x.cid.slice(-6), follow: x }))];
      if (name === "todos") {
        const issues = await call("twin", { action: "review" });
        const meet = me.tenant ? await team("discovery", { cmd: "status", view: "tasks" }) : {};
        return read(lines([
          ...todo.map(x => x.title), pair.verify && "确认配对连接",
          ...issues.items.map(x => "核对记忆 · " + x.topic),
          ...(meet.inbox || []).map(x => "经验匹配 · " + (x.title || x.topic || "待处理")),
          admin && v.skillPending && "待审核技能 " + v.skillPending + " 项",
          ...roster.filter(x => x.dailyReplyLimit - (state.replyUsage[x.id] || 0) < 20).map(x => x.name + " · 今日回复额度不足 20 条"),
        ]));
      }
      const row = unique(todo, a.title, x => x.title);
      if (name === "finishTodo") {
        if (row.local)
          return write(row.title, () => changeTwin("finishTodo", {
            ref: ref(actor), confirmed: true, title: row.title, id: row.local.id,
          }));
        if (row.follow) return write(row.title, () => changeTwin("dismiss", { cid: row.follow.cid, stamp: row.follow.stamp }));
        if (!row.task.mine) throw Error("这条求助需要回复。");
        return write(row.title, async () => { await team("done", { room: pair.room, id: row.task.id }); });
      }
      if (!row.task || row.task.mine) throw Error("请选择收到的配对求助。");
      return write([pair.peer, row.title, a.subject, a.body].join("\n"), async () => {
        await team("answer", { room: pair.room, id: row.task.id, title: a.subject, body: a.body });
      });
    }
    case "memories": {
      const data = await call("list", { twin: ref(actor), query, offset: 0 });
      return read(lines(data.items.map(x => x.q + "\n" + x.a)));
    }
    case "forgetMemory": {
      const data = await call("list", { twin: ref(actor), view: "own", query: a.title, offset: 0 });
      if (data.count > data.items.length) throw Error("匹配过多，请在记忆库核对。");
      const row = unique(data.items.filter(x => x.private && x.id < 0 && x.link), a.title, x => x.q);
      return write([row.q, row.a, "删除后无法恢复。"].join("\n"),
        () => changeTwin("forget", { ref: ref(actor), id: row.link }));
    }
    case "resolveConflict": {
      const data = await call("twin", { action: "review" });
      const row = unique(data.items.filter(x => x.twin === actor.id), a.title, x => x.topic);
      return write([row.topic, "旧结论  " + row.prior, "新结论  " + row.summary,
        a.enabled ? "采纳新结论" : "撤回新结论"].join("\n"), () => changeTwin(a.enabled ? "accept" : "withdraw",
          { ref: ref(actor), id: row.id, summary: row.summary, prior: row.prior }));
    }
    case "addMemory":
      return write(a.title + "\n" + a.body, () => changeTwin("add", { ref: ref(actor), kind: "note", topic: a.title, body: a.body }));
    case "capture":
      return write(actor.name + " · " + (a.enabled ? "开启，后续对话会用于积累分身记忆。" : "关闭"), () => changeTwin("capture", { ref: ref(actor), enabled: a.enabled }));
    case "index":
    case "syncMemory":
      return write(name === "index" ? a.enabled ? "恢复" : "暂停" : "读取已选来源的新增记录", async () => {
        const next = name === "index" ? await call("pause", { paused: !a.enabled }) : await call("sync");
        ctx().refresh(next);
      });
    case "sources":
      return read(lines(["索引" + on(!state.paused) + " · " + state.total + " 条记忆",
        ...state.sources.map(x => [x.tool || x.name, x.state].filter(Boolean).join(" · "))]));
    case "notes":
    case "deleteNote":
    case "editNote":
    case "autoNotes": {
      const data = await call("experience", { action: "list", query: a.title || query });
      if (name === "notes") return read(lines(data.items.map(x => x.title + "\n" + x.body)));
      if (name === "autoNotes")
        return write(a.enabled ? `授权 ${data.auto.model} 处理所选来源的记忆并持续提炼经验` : "关闭自动提炼",
          async () => { await call("experience", { action: "auto", enabled: a.enabled, confirmed: true, scope: data.auto.scope }); });
      if (data.total > data.items.length) throw Error("匹配过多，请在经验库核对。");
      const row = unique(data.items, a.title, x => x.title);
      if (name === "deleteNote")
        return write([row.title, row.body, "删除后无法恢复。"].join("\n"), async () => {
          await call("experience", { action: "delete", confirmed: true, id: row.id, revision: row.revision });
        });
      return write([row.title, "原文", row.body, "修改为", a.body].join("\n"), async () => {
        await call("experience", { action: "save", title: row.title, body: a.body, id: row.id, revision: row.revision });
      });
    }
    case "createNote":
      return write(a.title + "\n" + a.body, async () => {
        await call("experience", { action: "save", title: a.title, body: a.body, ownerTwin: actor.id, origin: "分身对话 · " + actor.name });
        return "已保存到经验库 · " + a.title;
      });
    case "skills": {
      const data = await account(me.tenant ? "skill_list" : "skill_sources");
      return read(lines([...new Set([...(actor.sharedSkills || []).map(x => "本分身 · " + x.name),
        ...(data.local || []).map(x => x.name), ...(data.catalog || []).map(x => x.name)])], query));
    }
    case "createSkill":
      return write(a.name + "\n" + a.body, async () => {
        await changeTwin("appendSkill", { ref: ref(actor), name: a.name, body: a.body, confirmed: true });
        return "已创建技能「" + a.name + "」并绑定到" + actor.name;
      });
    case "account":
      return read(lines(v.profiles.map(p => (p.id === me.id ? "当前 · " : "") + person(p) + " · " + role[p.role])));
    case "rename":
      return write(me.name + " → " + a.name, async () => {
        const result = await team("accounts", { command: "rename", name: a.name });
        ctx().identity.update(result);
      });
    case "switchSpace": {
      const next = unique(v.profiles, a.name, spaceName);
      return { ...write("切换到 " + person(next), async () => "正在切换空间"),
        after: () => ctx().identity.switchSpace(next.id) };
    }
    case "preferences":
      return read("语言 · " + language[ctx().language] + "\n文字大小 · " + size + " px");
    case "setPreferences":
      return write([a.size && `字号 ${size} → ${a.size} px`, a.language && "语言 → " + language[a.language]].filter(Boolean).join("\n"), async () => {
        if (a.size) ctx().changeTextSize(a.size);
        if (a.language) ctx().changeLanguage(a.language);
      });
    case "syncStatus":
    case "syncNow":
    case "cloudSync": {
      const status = await account("resourceSync", { mode: "status" });
      if (name === "syncStatus") return read("云端同步" + on(status.enabled) + (status.ready ? " · 已就绪" : ""));
      if (name === "syncNow" && !status.enabled) throw Error("请先开启云端同步。");
      const mode = name === "syncNow" ? "sync" : a.enabled ? "enable" : "disable";
      return write(mode === "disable" ? "关闭同步并停用相关离线回复" : "上传资源目录到云端。服务端可读取相关数据。", async () => {
        const result = await account("resourceSync", { mode, revision: status.revision });
        return "云端同步" + on(result.enabled);
      });
    }
    case "pair": {
      const pair = await team("pairInfo");
      return read(pair.active ? [pair.peer, pair.project].join(" · ") : "尚未建立专用连接。");
    }
    case "organization":
      if (!me.tenant) throw Error("请先切换到企业空间。");
      return read(person(me) + " · " + role[me.role] + (admin ? "\n待审核 " + (v.skillPending || 0) + " 项" : ""));
    case "removeMember":
    case "cancelInvite":
    case "members": {
      if (!admin) throw Error("仅当前企业管理员可用。");
      const data = await account("members");
      if (name === "removeMember") {
        const p = unique(data.members.filter(x => x.id !== me.id && x.role !== "owner"), a.name);
        return write(person(p) + " · 工作账号和设备会话将失效。", async () => { await account("remove", { id: p.id }); });
      }
      if (name === "cancelInvite") {
        const pending = unique(data.pending, a.suffix, x => x.id.slice(-6));
        return write("撤销尾号 " + a.suffix + " 的邀请", async () => { await account("cancel", { id: pending.id }); });
      }
      return read(lines([...data.members.map(person), ...data.pending.map(x => "待接受邀请 · " + x.id.slice(-6))], query));
    }
    case "reviews": {
      if (!me.tenant) throw Error("请先切换到企业空间。");
      const data = await account("skill_list");
      return read(lines(data.requests.map(x => x.name + " · " + x.state)));
    }
    case "version": {
      const info = await call("updateInfo");
      return read("当前版本 v" + info.current);
    }
    default:
      throw Error("不支持的工作台操作。");
  }
}
