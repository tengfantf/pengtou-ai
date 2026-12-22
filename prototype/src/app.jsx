import { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  PanelLeft,
  Search,
  Inbox,
  Library,
  Layers,
  UserRound,
  Bot as BotIcon,
  ShieldCheck,
  Settings,
  ChevronRight,
  ChevronsUpDown,
  ChevronDown,
  Plus,
  Check,
  CheckCheck,
  MessageCircle,
  MessagesSquare,
  Ellipsis,
  Bookmark,
  SlidersHorizontal,
  FolderClosed,
  Sparkles,
  FileText,
  GitPullRequest,
  FlaskConical,
  X,
  ArrowUpRight,
  Send,
  BookOpen,
  LockKeyhole,
  ArrowLeft,
  Compass,
  Bell,
  RotateCcw,
  Play,
  Building2,
  BriefcaseBusiness,
  CloudDownload,
  Info,
  FileCheck2,
  Shield,
  Terminal,
  LogOut,
  Trash2,
} from "lucide-react";
import { Face, Bot, Logo, Pair } from "./art";
import {
  bank,
  initial,
  status,
  skillStatus,
  projects,
  sample,
  match,
} from "./data";
import { Experience, Portrait, suggestions } from "./welcome";
import { officeCase, officeTask, coding, picked } from "./tools";
import { ConnectionManager } from "./connect";
import { pathOf, capability, modes } from "./capabilities";
import { UserRoundPlus, Users, PlugZap } from "lucide-react";
const labels = {
  inbox: "收件箱",
  library: "经验库",
  avatar: "我的分身",
  connect: "工具接入",
  review: "Skill 审核",
  personal: "个人空间",
  apply: "技能库",
};
const empty = { title: "", steps: "" };
function I({ icon: Icon, ...props }) {
  return <Icon size={17} strokeWidth={1.85} {...props} />;
}
function Btn({ icon, children, c = "", ...props }) {
  return (
    <button type="button" className={"btn " + c} {...props}>
      {icon && <I icon={icon} />}
      {children}
    </button>
  );
}
function IconBtn({ icon, title, onClick, children, c = "" }) {
  return (
    <button
      className={"iconbtn " + c}
      title={title}
      aria-label={title}
      onClick={onClick}
    >
      <I icon={icon} size={19} />
      {children}
    </button>
  );
}
function Toggle({ value, onClick, label }) {
  return (
    <button
      role="switch"
      aria-checked={value}
      aria-label={label}
      className={"toggle " + (value ? "on" : "")}
      onClick={onClick}
    >
      <i />
    </button>
  );
}
function Empty({ children, icon = Inbox }) {
  return (
    <div className="empty">
      <I icon={icon} size={30} />
      {children}
    </div>
  );
}
function Dialog({ title, close, children, wide }) {
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={"modal " + (wide ? "wide" : "")}
      >
        <div className="modalhead">
          <h2>{title}</h2>
          <IconBtn icon={X} title="关闭" onClick={close} />
        </div>
        {children}
      </section>
    </div>
  );
}
function Section({ title, sub, children, action }) {
  return (
    <div className="page">
      <div className="pagein">
        <div className="row topheading">
          <div>
            <h1>{title}</h1>
            <p className="muted">{sub}</p>
          </div>
          {action}
        </div>
        {children}
      </div>
    </div>
  );
}
function App({ storageKey: key, first, seed, welcome, original, defaultAuto }) {
  const baseline = () =>
    seed
      ? {
          ...initial(),
          items: [],
          selected: null,
          member: seed,
          auto: defaultAuto,
          read: true,
        }
      : initial();
  const [d, set] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(key)) || baseline();
    } catch {
      return baseline();
    }
  });
  const member = d.member,
    employee = member?.name || d.former || "周屿",
    activeProjects = member ? [member.project] : projects;
  const [chosenTool, chooseTool] = useState(null);
  const tool = member?.tool || "Codex",
    acting =
      chosenTool && member && picked(member).includes(chosenTool)
        ? chosenTool
        : tool;
  const jobTask = member?.task || sample;
  const available = [
    ...suggestions.filter((s) => activeProjects.includes(s.project)),
    { label: "项目周报", text: officeTask(activeProjects[0]) },
  ];
  const live = pathOf(member, acting),
    mode = live?.mode || (member ? "manual" : capability(acting).mode),
    isLocal = mode === "auto";
  const update = (x) => set((prev) => ({ ...prev, ...x }));
  const [page, setPage] = useState(d.left ? "personal" : "inbox"),
    [tab, T] = useState("全部"),
    [filter, F] = useState("全部项目"),
    [menu, M] = useState(""),
    [modal, H] = useState(first ? "simulate" : ""),
    [mobile, B] = useState(true),
    [collapsed, C] = useState(false),
    [drawer, D] = useState(false),
    [opened, O] = useState(false),
    [notice, N] = useState(""),
    [query, Q] = useState(first ? jobTask : ""),
    [draft, V] = useState(empty),
    [sid, S] = useState(null),
    [busy, W] = useState(0),
    [source, E] = useState(0),
    [assist, A] = useState(false);
  const timer = useRef(),
    job = useRef(),
    detail = useRef();
  const cur = d.items.find((a) => a.id === d.selected) || d.items[0] || {},
    skill = d.skills.find((s) => s.id === sid),
    mine = d.skills.find((s) => s.item === cur.id),
    count = d.items.filter((x) => x.state === "pending").length,
    reviews = d.skills.filter((s) => s.status === "review"),
    ready = d.skills.filter((s) => s.status === "ready"),
    owned = d.skills.filter((s) => s.status === "claimed"),
    personal = page === "personal",
    admin = page === "review";
  const patch = (x, id = cur.id) =>
    update({ items: d.items.map((a) => (a.id === id ? { ...a, ...x } : a)) });
  const patchS = (x, id = sid) =>
    update({ skills: d.skills.map((a) => (a.id === id ? { ...a, ...x } : a)) });
  const flash = (t) => {
    clearTimeout(timer.current);
    N(t);
    timer.current = setTimeout(() => N(""), 2850);
  };
  function close() {
    H("");
    M("");
    W(0);
    clearInterval(job.current);
  }
  function show(name, q = "") {
    if (name === "new") chooseTool(null);
    close();
    N("");
    Q(q);
    H(name);
    D(false);
  }
  function go(p) {
    if (d.left && p !== "personal") return;
    close();
    D(false);
    setPage(p);
    B(p === "inbox" ? false : true);
    if (p === "inbox") {
      T("全部");
      F("全部项目");
    }
  }
  useEffect(() => {
    function showTools() {
      if (d.left) {
        flash("已经离开企业，请先加入新的工作空间");
      } else if (!busy) {
        go("connect");
      }
    }
    window.addEventListener("pengtou-connect", showTools);
    return () => window.removeEventListener("pengtou-connect", showTools);
  }, [d.left, busy]);
  function select(id) {
    go("inbox");
    B(true);
    update({ selected: id });
    O(false);
  }
  function openMenu(e, name) {
    e.stopPropagation();
    M(menu === name ? "" : name);
  }
  function reset() {
    close();
    set(baseline());
    setPage("inbox");
    T("全部");
    F("全部项目");
    O(false);
    B(true);
    C(false);
    D(false);
    flash("已还原初始演示");
  }
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(d));
    } catch {}
  }, [d]);
  useEffect(() => {
    if (detail.current) detail.current.scrollTop = 0;
  }, [d.selected, page]);
  useEffect(() => {
    function keypress(e) {
      if (e.key === "Escape") {
        close();
        D(false);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show("search");
      }
    }
    window.addEventListener("keydown", keypress);
    return () => window.removeEventListener("keydown", keypress);
  }, []);
  const filtered = (t, p) =>
    d.items.filter(
      (a) =>
        (t === "全部" || (t === "已收藏" ? a.star : status[a.state] === t)) &&
        (p === "全部项目" || p === a.project),
    );
  let results = filtered(tab, filter);
  function choose(t, p) {
    M("");
    T(t);
    F(p);
    let a = filtered(t, p)[0];
    if (a) {
      update({ selected: a.id });
      O(false);
    }
    B(false);
  }
  function respond(state) {
    patch({ state });
    close();
    flash(
      {
        adopted: "已采纳，可在经验库中继续使用",
        pending: "已移回待处理",
        ignored: "已标记为不相关，可从全部记录恢复",
      }[state],
    );
    if (tab !== "全部") T("全部");
  }
  function submitQuestion() {
    if (!query.trim()) return;
    patch({
      question: query,
      state: cur.state === "adopted" ? "adopted" : "asked",
    });
    T("全部");
    close();
    flash("提问已进入演示发件箱");
  }
  function start(auto) {
    if (auto && live?.paused) {
      show("sourcePaused");
      return;
    }
    if (!query.trim()) return;
    let item = /周报|汇报|会议|纪要|进度|项目总结|复盘|待办|文档/.test(query)
      ? officeCase(activeProjects[0])
      : match(query);
    if (item && !activeProjects.includes(item.project)) {
      show("outOfScope");
      return;
    }
    if (auto && (!d.auto || (item && d.disabled.includes(item.project)))) {
      show("paused");
      return;
    }
    if (!item) {
      show("nomatch", query);
      return;
    }
    W(1);
    let n = 1;
    job.current = setInterval(() => {
      if (++n < 4) {
        W(n);
        return;
      }
      const id = Date.now();
      let fresh = {
        ...item,
        id,
        myTool: acting,
        task: item.ask,
        localTask: query,
        time: "刚刚",
        state: "pending",
        star: false,
        manual: !auto,
      };
      close();
      update({ items: [fresh, ...d.items], selected: id, read: false });
      go("inbox");
      B(true);
      O(!auto);
      if (auto) show("inline");
      else flash("碰头完成 · 收到 1 条新建议");
    }, 800);
  }
  function startSkill(s) {
    V(
      s
        ? { title: s.title, steps: s.steps }
        : { title: cur.skill, steps: cur.steps },
    );
    S(s?.id || null);
    show("draft");
  }
  function submitSkill() {
    if (!draft.title.trim() || !draft.steps.trim()) return;
    if (
      [
        /https?:|@|\d{7,}|PR #|内部|密钥|密码|客户名|脚本/i,
        ...bank.map((a) => new RegExp(a.name)),
      ].some((re) => re.test(draft.title + " " + draft.steps))
    ) {
      flash("包含可能敏感的内容，请先移除姓名、链接或内部编号");
      return;
    }
    const id = Date.now();
    const s = {
      ...draft,
      id,
      item: skill?.item || cur.id,
      status: "review",
      v: (skill?.v || 0) + 1,
    };
    update({ skills: [s, ...d.skills] });
    S(id);
    show("submitted");
  }
  function viewSkill(s) {
    S(s.id);
    show("view");
  }
  function decide(state) {
    patchS({ status: state, reason: query.trim() });
    if (state === "ready") show("approved");
    else {
      close();
      flash(
        state === "returned" ? "已退回给" + employee + "修改" : "申请已拒绝",
      );
    }
  }
  function claim() {
    if (skill.status !== "ready" || d.left) return;
    patchS({ status: "claimed" });
    show("stored");
  }
  function leave() {
    update({
      left: true,
      former: employee,
      member: null,
      auto: false,
      items: [],
      selected: null,
      cards: [],
      skills: owned.map(({ id, title, steps, v, status }) => ({
        id,
        title,
        steps,
        v,
        status,
      })),
    });
    go("personal");
    flash("已退出企业，个人 Skill 已保留");
  }
  const nav = (id, icon, number) => (
    <button
      key={id}
      className={"nav " + (page === id ? "active" : "")}
      onClick={() => go(id)}
    >
      <I icon={icon} size={18} />
      {labels[id]}
      {number > 0 && <b>{number}</b>}
    </button>
  );
  const room = (person, icon, t, s) => (
    <button className="line" onClick={() => go(person ? "personal" : "inbox")}>
      <I icon={icon} size={22} />
      <div>
        <strong>{t}</strong>
        <small>{s}</small>
      </div>
      {person === personal ? <I icon={Check} /> : <I icon={ChevronRight} />}
    </button>
  );
  const link = (icon, title, handler, sub = "", extra = null) => (
    <button className="line" onClick={handler}>
      <I icon={icon} size={19} />
      <div>
        <strong>{title}</strong>
        {sub && <small>{sub}</small>}
      </div>
      {extra || <I icon={ChevronRight} />}
    </button>
  );
  const toggleRow = (name, desc, v, fn) => (
    <div className="line">
      <div>
        <strong>{name}</strong>
        <small>{desc}</small>
      </div>
      <Toggle value={v} label={name} onClick={fn} />
    </div>
  );
  const shortcut = (p) => () => go(p);
  const name = admin ? "唐川" : employee;
  const group = (title, children) => (
    <div className="group">
      <h3>{title}</h3>
      {children}
    </div>
  );
  const itemTitle = (x) => (
    <>
      <Face id={x.face} size={32} />
      <b>{x.name}的 AI</b>
      <time>{x.time}</time>
    </>
  );
  const record = (s, work = false) => (
    <button key={s.id} className="line skillrow" onClick={() => viewSkill(s)}>
      <div className="sicon">
        <I icon={FileCheck2} size={21} />
      </div>
      <div>
        <strong>{s.title}</strong>
        <small>
          {personal
            ? "本人自用 · 永久保留"
            : (work ? employee + " · " : "") + "v" + s.v + " · 本人自用"}
        </small>
      </div>
      <span className={"pill " + s.status}>{skillStatus[s.status]}</span>
      <I icon={ChevronRight} />
    </button>
  );
  const showEntry = (s) => {
    if (
      s.status === "returned" &&
      d.skills.find((a) => a.item === s.item)?.id === s.id
    )
      startSkill(s);
    else viewSkill(s);
  };
  const activeItem = skill ? d.items.find((x) => x.id === skill.item) : cur;
  const toggleAuto = () => {
    update({ auto: !d.auto });
    flash(d.auto ? "自动碰头已暂停，仍可手动发起" : "自动碰头已开启");
  };
  const showTask = () => {
    chooseTool(null);
    show("simulate", jobTask);
  };
  const me = (
    <>
      <Face id={admin ? 6 : 0} size={35} />
      <div>
        <strong>{name}</strong>
        <small>
          {personal
            ? "个人账号"
            : admin
              ? "企业审核人 · 模拟"
              : member && !coding(tool)
                ? "项目成员"
                : "研发工程师"}
        </small>
      </div>
    </>
  );
  const guide = () => show("guide");
  return (
    <div
      className={
        "app " +
        (collapsed ? "collapsed " : "") +
        (drawer ? "drawer " : "") +
        (mobile ? "detailMode" : "")
      }
      onClick={() => M("")}
    >
      {drawer && <div className="scrim" onClick={() => D(false)} />}
      <aside inert={!!modal}>
        <div className="brand">
          <Logo />
          碰头 <em>AI</em>
        </div>
        <button className="workspace" onClick={() => show("workspace")}>
          <span className={"org " + (personal ? "mine" : "")}>
            <I icon={personal ? UserRound : Building2} />
          </span>
          {personal ? "个人空间" : "星河科技"}
          <I icon={ChevronsUpDown} size={15} />
        </button>
        {!personal && (
          <Btn icon={Plus} c="primary create" onClick={() => show("new")}>
            发起碰头
          </Btn>
        )}
        <div className="navigation">
          {!personal && (
            <>
              <small>工作台</small>
              {nav("inbox", Inbox, count)}
              {nav("library", Library)}
              {nav("avatar", BotIcon)}
              {nav("connect", PlugZap)}
              <button className="nav" onClick={() => show("invites")}>
                <UserRoundPlus size={18} />
                成员邀请
              </button>
              <small>技能管理</small>
              {nav("apply", Layers, ready.length)}
              {nav("review", ShieldCheck, reviews.length)}
            </>
          )}
          <small>我的空间</small>
          {nav("personal", UserRound, personal ? 0 : ready.length)}
          {personal && !d.left && (
            <button className="nav" onClick={shortcut("inbox")}>
              <I icon={BriefcaseBusiness} />
              返回企业工作台
            </button>
          )}
        </div>
        <div className="asidefoot">
          {!personal && (
            <div className="auto">
              <div>
                <span className={"dot " + (!d.auto ? "off" : "")} />
                自动碰头
                <Toggle label="自动碰头" value={d.auto} onClick={toggleAuto} />
              </div>
              <button onClick={shortcut("avatar")}>
                {d.auto ? tool + " · 模拟" : "已暂停匹配"}
                <I icon={ChevronRight} size={13} />
              </button>
            </div>
          )}
          <button className="person" onClick={() => show("settings")}>
            {me}
            <I icon={Settings} />
          </button>
        </div>
      </aside>
      <main inert={!!modal || drawer}>
        <header>
          <IconBtn
            icon={PanelLeft}
            title="切换侧栏"
            onClick={() => (window.innerWidth <= 960 ? D(true) : C(!collapsed))}
          />
          <span className="sep" />
          <strong>{labels[page]}</strong>
          <div className="headend">
            <button className="search" onClick={() => show("search")}>
              <I icon={Search} size={16} />
              <span>搜索{personal ? "个人 Skill" : "碰头、经验"}</span>
              <kbd>⌘ K</kbd>
            </button>
            {!personal && (
              <Btn c="quiet demo" icon={Play} onClick={showTask}>
                模拟工作
              </Btn>
            )}
            <IconBtn icon={Compass} title="体验指引" onClick={guide} />
            <IconBtn
              icon={Bell}
              title="通知"
              onClick={() => {
                show("news");
                update({ read: true });
              }}
            >
              {((!d.read && !personal) || ready.length > 0) && (
                <i className="redpoint" />
              )}
            </IconBtn>
          </div>
        </header>
        {page === "inbox" && (
          <div className="inbox">
            <section className="list">
              <div className="tabs">
                {["全部", "待处理", "已采纳"].map((t) => (
                  <button
                    className={tab === t ? "chosen" : ""}
                    key={t}
                    onClick={() => choose(t, filter)}
                  >
                    {t}
                  </button>
                ))}
                <IconBtn
                  icon={SlidersHorizontal}
                  title="筛选"
                  c={
                    filter !== "全部项目" ||
                    !["全部", "待处理", "已采纳"].includes(tab)
                      ? "teal"
                      : ""
                  }
                  onClick={(e) => openMenu(e, "filter")}
                />
              </div>
              {menu === "filter" && (
                <div className="menu filters">
                  <small>按项目</small>
                  {["全部项目", ...activeProjects].map((p) => (
                    <button key={p} onClick={() => choose(tab, p)}>
                      {p}
                      {filter === p && <I icon={Check} />}
                    </button>
                  ))}
                  <small>更多状态</small>
                  {["已收藏", "已提问", "已忽略"].map((t) => (
                    <button key={t} onClick={() => choose(t, filter)}>
                      {t}
                    </button>
                  ))}
                </div>
              )}
              {(filter !== "全部项目" ||
                !["全部", "待处理", "已采纳"].includes(tab)) && (
                <button
                  className="filtertag"
                  onClick={() => choose("全部", "全部项目")}
                >
                  {filter} · {tab}
                  <I icon={X} size={14} />
                </button>
              )}
              <div className="items">
                {results.map((a) => (
                  <button
                    key={a.id}
                    className={"item " + (a.id === cur.id ? "selected" : "")}
                    onClick={() => {
                      update({ selected: a.id });
                      B(true);
                      O(false);
                    }}
                  >
                    <div className="sender">{itemTitle(a)}</div>
                    <strong>{a.title}</strong>
                    <div className="meta">
                      <I icon={FolderClosed} size={14} />
                      {a.project}
                      {a.star && <Bookmark fill="currentColor" size={13} />}
                      <span className={"itemstatus " + a.state}>
                        {a.state === "pending" ? (
                          <i />
                        ) : (
                          <I
                            icon={
                              a.state === "adopted"
                                ? CheckCheck
                                : a.state === "asked"
                                  ? MessageCircle
                                  : X
                            }
                            size={15}
                          />
                        )}{" "}
                        {status[a.state]}
                      </span>
                    </div>
                  </button>
                ))}
                {!results.length && (
                  <Empty>
                    {!d.items.length
                      ? "工作分身已就绪，开始第一个任务吧"
                      : "没有符合筛选条件的碰头"}
                    {!d.items.length ? (
                      <Btn
                        c="primary"
                        onClick={d.auto ? showTask : () => show("new", jobTask)}
                      >
                        {d.auto ? "模拟工作" : "发起碰头"}
                      </Btn>
                    ) : (
                      <>
                        <Btn onClick={() => choose("全部", "全部项目")}>
                          查看全部
                        </Btn>
                      </>
                    )}
                  </Empty>
                )}
              </div>
            </section>
            {!results.length && (
              <div className="deskempty">
                <Bot size={116} warm={tool === "Claude Code"} />
                <h2>
                  {employee}的 {tool}
                </h2>
                <p>
                  {!d.items.length
                    ? "你的工作分身已就绪"
                    : "没有符合当前筛选条件的建议"}
                </p>
                <Btn
                  c="primary"
                  onClick={d.auto ? showTask : () => show("new", jobTask)}
                >
                  {d.auto ? "模拟工作" : "发起碰头"}
                </Btn>
              </div>
            )}
            {results.length > 0 && (
              <section className="detail" key={cur.id}>
                <div className="detailbody" ref={detail}>
                  <article>
                    <div className="row topline">
                      <IconBtn
                        icon={ArrowLeft}
                        c="back"
                        title="返回收件箱"
                        onClick={() => B(false)}
                      />
                      <span className={"pill " + cur.state}>
                        <i />
                        {status[cur.state]}
                      </span>
                      <span className="folder">
                        <I icon={FolderClosed} size={15} />
                        {cur.project}
                      </span>
                      <div className="spacer" />
                      <IconBtn
                        icon={Bookmark}
                        title={cur.star ? "取消收藏" : "收藏"}
                        c={cur.star ? "filled" : ""}
                        onClick={() => {
                          patch({ star: !cur.star });
                          if (tab === "已收藏") T("全部");
                          flash(
                            cur.star ? "已取消收藏" : "已收藏，可在筛选中查看",
                          );
                        }}
                      />
                      <IconBtn
                        icon={Ellipsis}
                        title="更多操作"
                        onClick={(e) => openMenu(e, "more")}
                      />
                      {menu === "more" && (
                        <div className="menu more">
                          <button onClick={() => show("privacy")}>
                            查看共享范围
                          </button>
                          <button
                            onClick={() => {
                              update({
                                disabled: d.disabled.includes(cur.project)
                                  ? d.disabled.filter((p) => p !== cur.project)
                                  : [...d.disabled, cur.project],
                              });
                              flash("已更新项目匹配设置");
                            }}
                          >
                            {d.disabled.includes(cur.project) ? "恢复" : "暂停"}
                            此项目自动碰头
                          </button>
                          {cur.state !== "pending" && (
                            <button onClick={() => respond("pending")}>
                              移回待处理
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <h1>{cur.title}</h1>
                    <p className="reason">
                      {cur.manual ? "手动发起" : "自动匹配"}
                      <span>·</span>
                      {cur.time}
                      {cur.time.includes(":") ? "" : " "}
                      <span>·</span>来自{cur.name}的项目经验
                    </p>
                    <Pair item={cur} tool={cur.myTool || "Codex"} />
                    <button
                      className={"transcript " + (opened ? "opened" : "")}
                      onClick={() => O(!opened)}
                    >
                      <I icon={MessagesSquare} />
                      {opened ? "收起" : "查看"}碰头过程 <span>3 条消息</span>
                      <I icon={ChevronDown} size={16} />
                    </button>
                    {opened && (
                      <div className="talk">
                        {[cur.task || cur.ask, cur.reply, cur.plan].map(
                          (v, i) => (
                            <div key={i}>
                              <Bot size={34} warm={i === 1} />
                              <div>
                                <b>
                                  {i === 1
                                    ? cur.name + "的 " + cur.model
                                    : "我的 " + (cur.myTool || "Codex")}
                                </b>
                                <p>{v}</p>
                              </div>
                            </div>
                          ),
                        )}
                      </div>
                    )}
                    <div className="summary">
                      <h2>
                        <I icon={Sparkles} size={20} />
                        碰头建议
                      </h2>
                      <p>
                        {cur.lead}
                        <mark>{cur.focus}</mark>
                        {cur.tail}
                      </p>
                    </div>
                    <h3 className="evidencetitle">
                      参考依据 <span>2</span>
                    </h3>
                    <div className="refs">
                      {[cur.source, cur.test].map((v, i) => (
                        <button
                          key={v}
                          onClick={() => {
                            E(i);
                            show("source");
                          }}
                        >
                          <I
                            icon={i ? FlaskConical : GitPullRequest}
                            size={17}
                          />
                          <span>{v}</span>
                          <I icon={ArrowUpRight} size={16} />
                        </button>
                      ))}
                    </div>
                    {cur.question && (
                      <p className="hint">
                        已向{cur.name}提问（模拟） · {cur.question}
                      </p>
                    )}
                    {cur.state === "adopted" && (
                      <div className="hint success">
                        <I icon={CheckCheck} />
                        已加入我的经验库，可继续整理成个人 Skill。
                      </div>
                    )}
                  </article>
                </div>
                <div className="actions">
                  <div>
                    {cur.state === "adopted" ? (
                      <>
                        <Btn
                          c="primary"
                          icon={Layers}
                          onClick={() =>
                            mine ? showEntry(mine) : startSkill()
                          }
                        >
                          {mine
                            ? skillStatus[mine.status] + " · 查看 Skill"
                            : "提炼为 Skill"}
                        </Btn>
                        <Btn onClick={shortcut("library")} icon={Library}>
                          经验库
                        </Btn>
                      </>
                    ) : cur.state === "ignored" ? (
                      <Btn icon={RotateCcw} onClick={() => respond("pending")}>
                        恢复建议
                      </Btn>
                    ) : (
                      <>
                        <Btn
                          c="primary"
                          icon={Check}
                          onClick={() => respond("adopted")}
                        >
                          采纳建议
                        </Btn>
                        <Btn
                          icon={MessageCircle}
                          onClick={() =>
                            show(
                              "ask",
                              cur.question || "这个方法还有哪些适用条件？",
                            )
                          }
                        >
                          问问{cur.name}
                        </Btn>
                        <Btn c="quiet" onClick={() => respond("ignored")}>
                          不相关
                        </Btn>
                      </>
                    )}
                    <div className="spacer" />
                    <button className="privacy" onClick={() => show("privacy")}>
                      <I icon={ShieldCheck} size={15} />
                      仅项目可见
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}

        {page === "library" && (
          <Section
            title="经验库"
            sub="把采纳过的建议和自己总结的方法留给下次使用。"
            action={
              <Btn
                icon={Plus}
                c="primary"
                onClick={() => {
                  V(empty);
                  show("card");
                }}
              >
                添加经验
              </Btn>
            }
          >
            {group(
              "我采纳的建议",
              !d.items.some((x) => x.state === "adopted") ? (
                <Empty>采纳建议后，会在这里保存一条经验。</Empty>
              ) : (
                d.items
                  .filter((x) => x.state === "adopted")
                  .map((a) => (
                    <div className="line reuse" key={a.id}>
                      <Face id={a.face} />
                      <button onClick={() => select(a.id)}>
                        <strong>{a.title}</strong>
                        <small>
                          {a.project} · {a.name} · {a.time}
                        </small>
                      </button>
                      <Btn
                        onClick={() => {
                          let s = d.skills.find((s) => s.item === a.id);
                          if (s) showEntry(s);
                          else {
                            update({ selected: a.id });
                            V({ title: a.skill, steps: a.steps });
                            S(null);
                            show("draft");
                          }
                        }}
                      >
                        {d.skills.some((s) => s.item === a.id)
                          ? "查看 Skill"
                          : "提炼为 Skill"}
                      </Btn>
                    </div>
                  ))
              ),
            )}
            {group(
              "我的工作笔记",
              d.cards.length ? (
                d.cards.map((a) => (
                  <div className="line" key={a.id}>
                    <I icon={FileText} />
                    <div>
                      <strong>{a.title}</strong>
                      <small className="pre">{a.steps}</small>
                    </div>
                    <IconBtn
                      icon={Trash2}
                      title="删除笔记"
                      onClick={() => {
                        S(a.id);
                        show("delete");
                      }}
                    />
                  </div>
                ))
              ) : (
                <Empty icon={BookOpen}>
                  可以先记下一条解决过的问题
                  <Btn
                    onClick={() => {
                      V(empty);
                      show("card");
                    }}
                  >
                    添加经验
                  </Btn>
                </Empty>
              ),
            )}
          </Section>
        )}
        {page === "connect" && (
          <Section
            title="工具接入"
            sub="分开管理每款工具的授权范围与更新方式。所有同步均为本地模拟。"
          >
            {member ? (
              <ConnectionManager
                member={member}
                update={(p) => {
                  chooseTool(null);
                  update({ member: p });
                }}
              />
            ) : (
              <div className="group">
                <p>选择工作工具，创建自己的示例分身。</p>
                <Btn c="primary" onClick={() => welcome(true)}>
                  直接选工具
                </Btn>
              </div>
            )}
          </Section>
        )}
        {page === "avatar" && (
          <Section
            title="我的分身"
            sub="管理我的工作 AI 能使用哪些经验，什么时候主动碰头。"
          >
            <div className="profile">
              <Bot size={94} warm={tool === "Claude Code"} />
              <div>
                <h2>
                  {employee}的 {tool}
                </h2>
                <p>星河科技 · 工作分身{member ? " · " + member.project : ""}</p>
                <span className="pill adopted">已配置 · 演示</span>
              </div>
            </div>
            {member ? (
              <Portrait d={d} update={update} manage={() => go("connect")} />
            ) : (
              <div className="group">
                {link(
                  UserRoundPlus,
                  "体验首次接入",
                  welcome,
                  "从邀请开始，选择工作工具与记忆来源",
                )}
              </div>
            )}
            {group(
              "自动化",
              <>
                {toggleRow(
                  "自动碰头",
                  "在工作中寻找相关的项目经验。手动发起不受影响。",
                  d.auto,
                  toggleAuto,
                )}
                {link(
                  ShieldCheck,
                  "记忆与隐私",
                  () => show("privacy"),
                  "仅从授权项目提取经验，不上传原始对话",
                )}
              </>,
            )}
            {group(
              "允许自动匹配的项目",
              activeProjects.map((p) => (
                <div key={p}>
                  {toggleRow(p, "项目内可见", !d.disabled.includes(p), () =>
                    update({
                      disabled: d.disabled.includes(p)
                        ? d.disabled.filter((x) => x !== p)
                        : [...d.disabled, p],
                    }),
                  )}
                </div>
              )),
            )}
            <Btn icon={Play} c="primary" onClick={showTask}>
              模拟一次 {tool} 工作
            </Btn>
          </Section>
        )}
        {page === "apply" && (
          <Section
            title="技能库"
            sub="先在企业内提炼通用方法，经过人工审核后再领取到个人空间。"
            action={
              <Btn icon={Plus} c="primary" onClick={shortcut("library")}>
                从经验提炼
              </Btn>
            }
          >
            {group(
              "申请记录",
              d.skills.length ? (
                d.skills.map((s) => record(s))
              ) : (
                <Empty icon={Layers}>
                  还没有申请。先从一条已采纳的经验开始。
                  <Btn onClick={shortcut("library")}>选择经验</Btn>
                </Empty>
              ),
            )}
            {reviews.length > 0 && (
              <Btn onClick={shortcut("review")} icon={ShieldCheck}>
                切换为审核人
              </Btn>
            )}
          </Section>
        )}
        {admin && (
          <Section
            title="Skill 审核"
            sub="正在模拟唐川的审核视角。每次批准仅对当前接收人、正文和版本有效。"
            action={
              <Btn icon={UserRound} onClick={shortcut("apply")}>
                切回{employee}
              </Btn>
            }
          >
            <div className="hint">
              <I icon={Shield} />
              企业审核人 · 唐川　/　星河科技
            </div>
            {group(
              "待审核 · " + reviews.length,
              reviews.length ? (
                reviews.map((s) => record(s, true))
              ) : (
                <Empty icon={ShieldCheck}>
                  暂无待审申请
                  <Btn
                    onClick={shortcut(d.skills.length ? "apply" : "library")}
                  >
                    {d.skills.length
                      ? "查看我的申请"
                      : "切回员工，体验提炼 Skill"}
                  </Btn>
                </Empty>
              ),
            )}
            {d.skills.length > reviews.length &&
              group(
                "审核历史",
                d.skills
                  .filter((s) => s.status !== "review")
                  .map((s) => record(s, true)),
              )}
          </Section>
        )}
        {personal && (
          <Section
            title="个人空间"
            sub={
              d.left
                ? "已模拟离职。这里保留你领取过的个人方法。"
                : "与工作身份独立。这里仅接收企业已经审核通过的方法。"
            }
            action={
              <Btn onClick={() => show("settings")} icon={Settings}>
                账号设置
              </Btn>
            }
          >
            <div className="profile private">
              <Face id={0} size={66} />
              <div>
                <h2>{employee}</h2>
                <p>个人分身 · {owned.length} 个 Skill</p>
              </div>
              <div className="spacer" />
              <I icon={LockKeyhole} size={23} />
            </div>
            {ready.length > 0 &&
              group(
                "待领取",
                ready.map((s) => record(s)),
              )}
            {group(
              "我的个人 Skill",
              owned.length ? (
                owned.map((s) =>
                  link(
                    Layers,
                    s.title,
                    () => viewSkill(s),
                    "本人自用 · " +
                      (d.enabled.includes(s.id) ? "已启用" : "未启用"),
                  ),
                )
              ) : (
                <Empty icon={CloudDownload}>
                  尚未领取 Skill
                  {!d.left && (
                    <Btn onClick={shortcut("apply")}>返回企业查看申请</Btn>
                  )}
                </Empty>
              ),
            )}
            {!d.left ? (
              <Btn icon={LogOut} onClick={() => show("leave")}>
                模拟离职
              </Btn>
            ) : (
              <Btn icon={RotateCcw} onClick={() => show("reset")}>
                重置演示
              </Btn>
            )}
          </Section>
        )}
      </main>
      {modal === "workspace" && (
        <Dialog title="切换空间" close={close}>
          {!d.left && room(false, Building2, "星河科技", "工作分身 · " + tool)}
          {room(true, UserRound, "个人空间", employee + " · 独立账号")}
          {d.left && <Btn onClick={() => show("reset")}>重置演示</Btn>}
        </Dialog>
      )}
      {modal === "settings" && (
        <Dialog title="账号与演示设置" close={close}>
          <div className="person">{me}</div>
          {link(Layers, "切换空间", () => show("workspace"))}
          {!d.left && link(Settings, "管理工作分身", shortcut("avatar"))}
          {link(UserRoundPlus, "首次接入演示", welcome)}
          {link(Compass, "体验指引", guide)}
          {!d.left && link(LogOut, "模拟离职", () => show("leave"))}
          {link(RotateCcw, "重置演示", () => show("reset"))}
          <p className="muted">
            原型使用虚构账号和本地演示数据，不会连接真实工具，也不会向他人发消息。
          </p>
        </Dialog>
      )}
      {modal === "invites" && (
        <Dialog title="成员邀请 · 管理员视角" close={close}>
          <p className="muted">星河科技 · 唐川正在管理项目成员</p>
          {member && (
            <div className="line">
              <Face />
              <div>
                <strong>{employee}</strong>
                <small>
                  {member.email} · {member.project}
                </small>
              </div>
              <span className="pill adopted">已加入</span>
            </div>
          )}
          {link(
            UserRoundPlus,
            "邀请新员工",
            welcome,
            "从模拟邀请邮件开始，体验员工接入和分身生成",
          )}
          {member &&
            link(Users, "查看原版工作台", original, "保留最初的多项目演示数据")}
        </Dialog>
      )}
      {modal === "guide" && (
        <Dialog title="体验碰头 AI" close={close}>
          <p className="muted">
            你是星河科技的{employee}。用一条建议走完从企业协作到个人积累的过程。
          </p>
          {!d.left && (
            <>
              {link(
                UserRoundPlus,
                "首次使用 · 邀请员工并连接工具",
                welcome,
                "从管理员邀请到生成工作分身",
              )}
              {link(
                Terminal,
                "1　模拟工作",
                showTask,
                "在 " + tool + " 里开始一个任务，等待分身匹配",
              )}
              {link(
                Inbox,
                "2　处理建议",
                () => select(cur.id),
                "查看依据，采纳建议，再提炼为 Skill",
              )}
              {link(
                ShieldCheck,
                "3　切换为企业审核人",
                shortcut("review"),
                "由唐川核对内容并决定是否批准",
              )}
            </>
          )}
          {link(
            UserRound,
            "4　到个人空间领取",
            shortcut("personal"),
            "领取后可以模拟离职，查看保留了什么",
          )}
          {link(RotateCcw, "重置演示", () => show("reset"))}
          <p className="muted">
            所有角色和 AI 回复均为本地模拟。请使用虚构信息。
          </p>
        </Dialog>
      )}
      {modal === "news" && (
        <Dialog title="通知" close={close}>
          {ready.map((s) =>
            link(
              CloudDownload,
              "Skill 已批准，前往领取",
              shortcut("personal"),
              s.title,
            ),
          )}
          {!personal &&
            reviews.length > 0 &&
            link(
              ShieldCheck,
              "有 " + reviews.length + " 份申请需要审核",
              shortcut("review"),
            )}
          {!personal &&
            d.items
              .filter((x) => x.state === "pending")
              .map((a) =>
                link(
                  MessagesSquare,
                  a.title,
                  () => select(a.id),
                  a.name + "的 AI · " + a.time,
                ),
              )}
          {!ready.length && (personal || (!count && !reviews.length)) && (
            <Empty icon={Bell}>暂无新通知</Empty>
          )}
        </Dialog>
      )}
      {modal === "search" && (
        <Dialog
          title={personal ? "搜索个人 Skill" : "搜索碰头和经验"}
          close={close}
        >
          <input
            autoFocus
            placeholder={
              personal ? "输入 Skill 名称" : "标题、项目、姓名或关键词"
            }
            value={query}
            onChange={(e) => Q(e.target.value)}
          />
          <div className="matches">
            {personal
              ? owned
                  .filter((a) => (a.title + a.steps).includes(query))
                  .map((s) => record(s))
              : d.items
                  .filter((a) =>
                    (
                      a.title +
                      a.project +
                      a.name +
                      a.tags +
                      a.focus +
                      (a.localTask || "")
                    )
                      .toLowerCase()
                      .includes(query.trim().toLowerCase()),
                  )
                  .map((a) =>
                    link(
                      Search,
                      a.title,
                      () => select(a.id),
                      a.name + " · " + a.project,
                    ),
                  )
                  .concat(
                    d.cards
                      .filter((a) => (a.title + a.steps).includes(query))
                      .map((a) =>
                        link(
                          FileText,
                          a.title,
                          shortcut("library"),
                          "工作笔记",
                        ),
                      ),
                  )}
          </div>
        </Dialog>
      )}
      {modal === "sourcePaused" && (
        <Dialog title="此来源已暂停" close={close}>
          <p>需要恢复 {acting} 的同步才能模拟新增。也可以手动发起碰头。</p>
          <footer>
            <Btn onClick={close}>取消</Btn>
            <Btn c="primary" onClick={() => go("connect")}>
              管理接入
            </Btn>
          </footer>
        </Dialog>
      )}
      {["simulate", "new"].includes(modal) && (
        <Dialog
          title={modal === "new" ? "发起碰头" : "模拟在 " + acting + " 中工作"}
          close={close}
        >
          {busy ? (
            <div className="loading">
              <div className="row">
                <Bot size={80} />
                <Sparkles color="#059788" />
                <Bot size={80} warm />
              </div>
              <h2>
                {
                  ["", "识别当前任务…", "匹配项目经验…", "两位 AI 正在碰头…"][
                    busy
                  ]
                }
              </h2>
              <progress max="3" value={busy} />
            </div>
          ) : (
            <>
              <div className="toolstrip">
                <I icon={Terminal} />{" "}
                {modal === "new"
                  ? "工作分身 · " + employee
                  : acting +
                    " · " +
                    modes[mode] +
                    (live?.paused ? " · 已暂停" : "")}
                <span>本地演示</span>
              </div>
              {modal === "simulate" && member && picked(member).length > 1 && (
                <div className="tooltabs">
                  {picked(member).map((x) => (
                    <button
                      key={x}
                      aria-pressed={x === acting}
                      onClick={() => {
                        chooseTool(x);
                        Q(
                          coding(x)
                            ? available[0].text
                            : officeTask(member.project),
                        );
                      }}
                    >
                      {x}
                    </button>
                  ))}
                </div>
              )}
              <textarea
                autoFocus
                value={query}
                maxLength={300}
                placeholder={jobTask}
                rows="4"
                onChange={(e) => Q(e.target.value)}
              />
              <p className="muted">试试这些示例任务</p>
              <div className="chips">
                {available.map((a) => (
                  <Btn key={a.label} onClick={() => Q(a.text)}>
                    {a.label}
                  </Btn>
                ))}
              </div>
              <p className="muted">
                {modal === "new"
                  ? "从已授权的项目资料里寻找匹配。"
                  : isLocal
                    ? "模拟提交任务后，分身会自动匹配相关经验。"
                    : mode === "work"
                      ? "模拟来自「" +
                        live.scopes[0] +
                        "」的更新，仅在已授权范围内匹配。"
                      : "只将你主动提交的示例材料用于匹配，不会读取原应用。"}
                原型按关键词匹配内置示例，请勿填写真实业务信息。
              </p>
              <footer>
                <Btn onClick={close}>取消</Btn>
                <Btn
                  c="primary"
                  disabled={!query.trim()}
                  icon={Send}
                  onClick={() => start(modal === "simulate")}
                >
                  {modal === "new"
                    ? "开始碰头"
                    : isLocal
                      ? "发送给 " + acting
                      : mode === "work"
                        ? "模拟资料更新"
                        : "提交任务摘要"}
                </Btn>
              </footer>
            </>
          )}
        </Dialog>
      )}
      {modal === "inline" && (
        <Dialog
          title={acting + (isLocal ? " 工作窗口" : " · 碰头工作端") + " · 模拟"}
          close={close}
        >
          <div className="terminal">
            <div>
              <I icon={Terminal} size={16} /> {acting}　/　{cur.project}
            </div>
            <p>{cur.localTask}</p>
            <small>正在整理任务步骤…</small>
          </div>
          <div className="tip">
            <h3>
              <Logo />
              碰头 AI <small>已自动匹配</small>
            </h3>
            <p>
              {cur.name}的 AI 提醒你，{cur.lead}
              {cur.focus}
              {cur.tail}
            </p>
            <button
              className="inlinelink"
              onClick={() => {
                close();
                O(true);
              }}
            >
              查看 3 条碰头消息和参考依据 <I icon={ChevronRight} size={15} />
            </button>
          </div>
          <footer>
            <Btn onClick={close}>去收件箱</Btn>
            <Btn
              c="primary"
              icon={Check}
              onClick={() => {
                patch({ state: "adopted" });
                show("applied");
              }}
            >
              采纳到当前任务
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "applied" && (
        <Dialog
          title={acting + (isLocal ? " 工作窗口" : " · 碰头工作端") + " · 模拟"}
          close={close}
        >
          <div className="terminal">
            <div>
              <I icon={Terminal} size={16} /> {acting}　/　{cur.project}
            </div>
            <p>{cur.localTask}</p>
            <p>已加入参考经验。{cur.plan}</p>
          </div>
          <div className="note">
            <h3>更新后的任务清单</h3>
            <p className="pre">
              {cur.steps
                .split("\n")
                .map((x, i) => i + 1 + ". " + x)
                .join("\n")}
            </p>
          </div>
          <p className="muted">这是任务预览，未修改代码或执行测试。</p>
          <footer>
            <Btn onClick={close}>返回碰头</Btn>
            <Btn c="primary" icon={Layers} onClick={() => startSkill()}>
              提炼为 Skill
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "outOfScope" && (
        <Dialog title="超出项目授权范围" close={close}>
          <p>你只加入了「{member?.project}」，本次未查询其他项目。</p>
          <footer>
            <Btn c="primary" onClick={() => show("new", jobTask)}>
              试试已授权项目
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "nomatch" && (
        <Dialog title="没有找到匹配的经验" close={close}>
          <p>请尝试授权项目里的示例任务，或试试「项目周报」。</p>
          <footer>
            <Btn onClick={() => show("new", query)}>修改问题</Btn>
            <Btn c="primary" onClick={showTask}>
              使用示例任务
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "paused" && (
        <Dialog title="自动碰头已暂停" close={close}>
          <p>工作分身或当前项目已关闭自动匹配。本次没有产生新建议。</p>
          <footer>
            <Btn onClick={close}>知道了</Btn>
            <Btn c="primary" onClick={shortcut("avatar")}>
              检查设置
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "ask" && (
        <Dialog title={"问问" + cur.name + "本人"} close={close}>
          <div className="line">
            <Face id={cur.face} />
            <div>
              <strong>{cur.name}</strong>
              <small>
                {cur.project} · {cur.title}
              </small>
            </div>
          </div>
          <textarea
            autoFocus
            rows="4"
            maxLength={300}
            value={query}
            onChange={(e) => Q(e.target.value)}
          />
          <p className="muted">仅在原型里记录问题，不向真实同事发消息。</p>
          <footer>
            <Btn onClick={close}>取消</Btn>
            <Btn
              c="primary"
              disabled={!query.trim()}
              onClick={submitQuestion}
              icon={Send}
            >
              模拟发送
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "source" && (
        <Dialog title="查看参考依据" close={close}>
          <p className="muted">
            {cur.project} / {cur.name} · 合成示例
          </p>
          <h2>{source ? cur.test : cur.source}</h2>
          <div className="note">
            <h3>{cur.check}</h3>
            <p className="pre">
              {source ? cur.steps : cur.reply + " " + cur.plan}
            </p>
          </div>
          <p className="muted">
            只展示项目已授权的记录摘录。没有读取同事的私人对话。
          </p>
          <footer>
            <Btn onClick={() => E(1 - source)}>
              {source ? "查看来源" : "查看验证记录"}
            </Btn>
            <Btn onClick={close} c="primary">
              返回建议
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "privacy" && (
        <Dialog title="记忆与共享范围" close={close}>
          <div className="hint">
            <I icon={ShieldCheck} />
            仅向拥有相同来源权限的项目成员展示
          </div>
          {[
            ["允许共享", "已发布的项目经验、验证步骤和引用。"],
            ["不自动共享", "原始对话、个人想法、密钥和来源不明的记录。"],
            ["离开企业前", "只有独立审核人批准的通用 Skill 才能领取到个人端。"],
          ].map(([a, b]) => (
            <div className="line" key={a}>
              <div>
                <strong>{a}</strong>
                <small>{b}</small>
              </div>
            </div>
          ))}
          <footer>
            <Btn c="primary" onClick={close}>
              知道了
            </Btn>
          </footer>
        </Dialog>
      )}

      {["draft", "card"].includes(modal) && (
        <Dialog
          title={modal === "card" ? "添加工作经验" : "提炼为个人 Skill"}
          close={close}
        >
          {modal === "draft" && (
            <>
              <div className="hint">
                <I icon={Sparkles} />
                已按照通用方法整理，请核对下方将交付的全部正文。
              </div>
              {skill?.reason && <p>退回原因 · {skill.reason}</p>}
            </>
          )}
          {modal === "draft" && (
            <details className="learn">
              <summary>查看提炼过程 · 仅企业内可见</summary>
              <b>我的学习分身</b>
              <p>{activeItem.ask}</p>
              <b>项目 AI</b>
              <p>{activeItem.reply}</p>
              <b>我的学习分身</b>
              <p>这次最重要的判断标准是什么？</p>
              <b>项目 AI</b>
              <p>{activeItem.check}。可以把验证方法整理成下面的通用步骤。</p>
              <small>这段对话、来源和同事身份不会复制到个人空间。</small>
            </details>
          )}
          <label>
            名称
            <input
              maxLength={50}
              value={draft.title}
              placeholder="例如，重复事件的幂等性验证"
              onChange={(e) => V({ ...draft, title: e.target.value })}
            />
          </label>
          <label>
            {modal === "card" ? "经验与验证方法" : "操作步骤"}
            <textarea
              rows="5"
              maxLength={800}
              placeholder="记录问题、解决步骤和验收条件"
              value={draft.steps}
              onChange={(e) => V({ ...draft, steps: e.target.value })}
            />
          </label>
          <p className="muted">
            {modal === "card"
              ? "仅保存到工作笔记。"
              : "接收人　" + employee + "　·　永久自用　·　不可跨组织共享"}
            <br />
            {modal === "card"
              ? ""
              : "每个版本都需企业人工审核。请勿包含姓名、内部链接或业务机密。"}
          </p>
          <footer>
            <Btn onClick={close}>取消</Btn>
            <Btn
              c="primary"
              disabled={!draft.title.trim() || !draft.steps.trim()}
              onClick={
                modal === "card"
                  ? () => {
                      update({
                        cards: [{ ...draft, id: Date.now() }, ...d.cards],
                      });
                      close();
                      flash("已保存工作笔记");
                    }
                  : submitSkill
              }
            >
              {modal === "card" ? "保存笔记" : "提交企业审核"}
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "submitted" && (
        <Dialog title="已提交企业审核" close={close}>
          <div className="hint success">
            <I icon={FileCheck2} />
            {skill.title} · v{skill.v}
          </div>
          <p>正文已冻结。审核通过之前，个人空间看不到这份 Skill。</p>
          <footer>
            <Btn onClick={shortcut("apply")}>查看申请</Btn>
            <Btn
              c="primary"
              onClick={() => {
                go("review");
                viewSkill(skill);
              }}
            >
              模拟审核人查看
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "view" && skill && (
        <Dialog
          title={admin ? "审核 Skill" : personal ? "个人 Skill" : "申请详情"}
          close={close}
        >
          <div className="row">
            <span className={"pill " + skill.status}>
              {skillStatus[skill.status]}
            </span>
            <span className="muted">
              v{skill.v} · {employee} · 永久自用
            </span>
          </div>
          <div className="note">
            <h2>{skill.title}</h2>
            <p className="pre">{skill.steps}</p>
          </div>
          {!personal && (
            <div className="metaInfo">
              企业内部依据（不随 Skill 交付）
              <p>{d.items.find((a) => a.id === skill.item)?.source}</p>
              <p>{d.items.find((a) => a.id === skill.item)?.test}</p>
            </div>
          )}
          {skill.reason && <p>审核意见 · {skill.reason}</p>}
          {admin && skill.status === "review" ? (
            <>
              <p className="muted">
                仅允许{employee}
                本人在个人空间使用。批准前请检查正文中是否存在业务细节、敏感信息或可识别的客户资料。
              </p>
              <footer>
                <Btn onClick={() => show("reject")}>拒绝</Btn>
                <Btn onClick={() => show("return")}>退回修改</Btn>
                <Btn
                  c="primary"
                  icon={ShieldCheck}
                  onClick={() => {
                    A(false);
                    show("verify");
                  }}
                >
                  批准此版本
                </Btn>
              </footer>
            </>
          ) : (
            <footer>
              {!personal &&
                (skill.status === "ready" || skill.status === "claimed") && (
                  <Btn c="primary" onClick={shortcut("personal")}>
                    前往个人空间
                  </Btn>
                )}
              {!personal && !admin && skill.status === "review" && (
                <Btn
                  c="primary"
                  onClick={() => {
                    go("review");
                    viewSkill(skill);
                  }}
                >
                  模拟审核人查看
                </Btn>
              )}
              {!admin &&
                skill.status === "returned" &&
                d.skills.find((a) => a.item === skill.item)?.id ===
                  skill.id && (
                  <Btn c="primary" onClick={() => startSkill(skill)}>
                    修改后重新提交
                  </Btn>
                )}
              {personal && skill.status === "ready" && (
                <Btn c="primary" icon={CloudDownload} onClick={claim}>
                  领取到个人库
                </Btn>
              )}
              {personal && skill.status === "claimed" && (
                <>
                  <Btn
                    icon={Play}
                    onClick={() => show("use")}
                    disabled={!d.enabled.includes(skill.id)}
                  >
                    试用 Skill
                  </Btn>
                  <Btn
                    c="primary"
                    onClick={() => {
                      update({
                        enabled: d.enabled.includes(skill.id)
                          ? d.enabled.filter((x) => x !== skill.id)
                          : [...d.enabled, skill.id],
                      });
                      flash(
                        d.enabled.includes(skill.id)
                          ? "已停用"
                          : "已启用，可点击试用 Skill",
                      );
                    }}
                  >
                    {d.enabled.includes(skill.id) ? "停用" : "启用 Skill"}
                  </Btn>
                </>
              )}
            </footer>
          )}
        </Dialog>
      )}
      {modal === "verify" && (
        <Dialog title="确认审核身份" close={close}>
          <div className="person">{me}</div>
          <p>
            批准后，{employee}可以领取「{skill.title}」v{skill.v}{" "}
            的固定版本，离职后仍可保留。
          </p>
          <label className="check">
            <input
              type="checkbox"
              checked={assist}
              onChange={(e) => A(e.target.checked)}
            />
            模拟已完成二次认证，并确认本版可交付
          </label>
          <footer>
            <Btn onClick={() => viewSkill(skill)}>返回</Btn>
            <Btn c="primary" disabled={!assist} onClick={() => decide("ready")}>
              确认批准
            </Btn>
          </footer>
        </Dialog>
      )}
      {["reject", "return"].includes(modal) && (
        <Dialog
          title={modal === "return" ? "退回修改" : "拒绝此次申请"}
          close={close}
        >
          <textarea
            autoFocus
            rows="4"
            value={query}
            placeholder="请填写审核意见"
            maxLength={250}
            onChange={(e) => Q(e.target.value)}
          />
          <footer>
            <Btn onClick={() => viewSkill(skill)}>返回</Btn>
            <Btn
              c="primary"
              disabled={!query.trim()}
              onClick={() => decide(modal === "return" ? "returned" : "denied")}
            >
              确认提交
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "approved" && (
        <Dialog title="审核已通过，等待本人领取" close={close}>
          <p>
            企业已批准这份申请。切回{employee}
            的个人空间，完成领取后才会保存副本。
          </p>
          <footer>
            <Btn onClick={close}>留在审核台</Btn>
            <Btn
              c="primary"
              onClick={() => {
                go("personal");
                viewSkill(skill);
              }}
            >
              切换到个人空间
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "stored" && (
        <Dialog title="已存入个人库" close={close}>
          <p>「{skill.title}」已保存。默认未启用，开启后可以在个人空间试用。</p>
          <footer>
            <Btn onClick={close}>查看个人空间</Btn>
            <Btn c="primary" onClick={() => viewSkill(skill)}>
              查看 Skill
            </Btn>
          </footer>
        </Dialog>
      )}
      {modal === "use" && (
        <Dialog title="个人分身 · 试用 Skill" close={close}>
          <p className="muted">
            在一个新任务中使用「{skill.title}」。这里按步骤生成本地检查清单。
          </p>
          <input
            value={query}
            placeholder="输入一个新任务"
            onChange={(e) => Q(e.target.value)}
            maxLength={80}
          />
          <div className="note">
            <h3>{query || "新任务"} · 检查清单</h3>
            {skill.steps
              .split("\n")
              .filter(Boolean)
              .map((v, i) => (
                <label key={i} className="check">
                  <input type="checkbox" />
                  {v}
                </label>
              ))}
          </div>
          <footer>
            <Btn c="primary" onClick={close}>
              完成试用
            </Btn>
          </footer>
        </Dialog>
      )}
      {["leave", "reset", "delete"].includes(modal) && (
        <Dialog
          title={
            {
              leave: "模拟离开星河科技？",
              reset: "重置演示数据？",
              delete: "删除这条工作笔记？",
            }[modal]
          }
          close={close}
        >
          <p>
            {
              {
                leave:
                  "企业工作台将不可访问，待审和未领取的申请失效。已领取的个人 Skill 仍然可用。可重置演示重新开始。",
                reset: "将清空本次在此浏览器中的演示记录，恢复初始样例。",
                delete: "删除后无法恢复。",
              }[modal]
            }
          </p>
          <footer>
            <Btn onClick={close}>取消</Btn>
            <Btn
              c="primary"
              onClick={
                modal === "leave"
                  ? leave
                  : modal === "reset"
                    ? reset
                    : () => {
                        update({ cards: d.cards.filter((x) => x.id !== sid) });
                        close();
                      }
              }
            >
              确认
              {modal === "leave" ? "离职" : modal === "reset" ? "重置" : "删除"}
            </Btn>
          </footer>
        </Dialog>
      )}
      {notice && (
        <div className="toast" role="status">
          <I icon={Info} />
          {notice}
        </div>
      )}
    </div>
  );
}
import { LocalDesk } from "./local";
const demo = <Experience App={App} />;
createRoot(document.getElementById("root")).render(
  window.pengtouDesktop || window.webkit?.messageHandlers?.pengtouLocal ? (
    <LocalDesk />
  ) : (
    demo
  ),
);
