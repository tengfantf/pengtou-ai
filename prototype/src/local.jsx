import { ResourceSync, useResourceSync } from "./resourceSync";
import { CodexLibraryChoice, CodexPreview } from "./codexMemory";
import { TaskScope, TaskInbox, useTaskCenter } from "./taskCenter";
import { MemoryLibrary } from "./memoryLibrary";
import { MemoryAttribution } from "./resourceTwins";
import { SettingsBanner } from "./settingsBanner";
import { ReceiveCopies } from "./exports";
import {Procurement, isWeb} from "./purchases";
import { Setup } from "./setup";
import { SelectAll } from "./selectAll";
import { sourceScope, useSetupSave } from "./setupSave";
import { Compass } from "lucide-react";
import { tr, locale, changeLanguage, languageSetting, subscribeLanguage } from "./language";
import { useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import {
  Cloud,
  Languages,
  Type,
  Users,
  RefreshCw,
  Pause,
  Plus,
  Play,
  ChevronRight,
  ArrowLeft,
  BookOpen,
  FolderOpen,
  Check,
  PlugZap,
  Trash2,
  Search,
  MessageCircle,
  ShieldCheck,
  Settings,
  Building2,
  ListTodo,
  BookMarked,
  Puzzle,
  Layers,
  ChevronDown,
  AlertCircle,
} from "lucide-react";
import { Logo, Bot, Lake } from "./art";
import {
  BrowserPair,
  SourceFilter,
  SourceHelp,
  SourceDetail,
  sourceName,
  group,
} from "./memorySources";
import { Mark } from "./tools";
import { api, ModelChoice } from "./drivers";
import { Team } from "./team";
const nice = (p) =>
  p.replace(/^(?:\/Users\/[^/]+|[a-z]:\\users\\[^\\]+)/i, "~");
const stamp = (n) =>
  n
    ? new Date(n * 1000).toLocaleString(locale, {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : tr("等待首次检查");
import { Identity, AccountCenter, SpaceSwitcher, LoginPage, sessionKey } from "./accounts";
import { Workbench, Notebook, NoteEditor, t } from "./workbench";
import { Updater } from "./updater";
import { SkillCenter } from "./skills";
import { TwinMemory, MemoryActions } from "./mind";
import { lowQuota } from "./twinStats";
import { TwinPanel, refTwin, displayTwin, roster } from "./twins";
import { ToolLibrary, ToolImport } from "./mcp-library";
import { Messages } from "./messages";
import { createDrafts, createOutbox } from "./messageBuffer";
import { useChatPreferences, useChatPush, messageListSnapshot } from "./chatPreferences";
import { useTwinHistory } from "./twinHistory";
import { createChatCache, initialChats } from "./chatCache";
import { UserRound, MessagesSquare, ContactRound, Share2 } from "lucide-react";
const resourcePages = [1, 10, 12, 11];
const navigationTabs = () => ({
  0: [tr("我的分身"), MessageCircle],
  1: [tr("记忆库"), BookOpen],
  5: [tr("账号与空间"), UserRound],
  6: [tr("消息"), MessagesSquare],
  7: [tr("通讯录"), ContactRound],
  9: [t("待办", "Tasks"), ListTodo],
  10: [t("经验库", "Experience library"), BookMarked],
  11: [t("插件", "Plugins"), Puzzle],
  13: [t("企业概况", "Overview"), Building2],
  14: [t("成员与邀请", "Members & invites"), Users],
  15: [t("数据与审核", "Data & reviews"), ShieldCheck],
  16: [t("设备偏好", "Device preferences"), Settings],
  21: [t("云端同步", "Cloud sync"), Cloud],
  pair: [t("专用连接", "Dedicated connection"), MessagesSquare],
  12: [t("技能库", "Skills"), Layers],
});

function SpaceTabs({ v, shared, page, ...controls }) {
  const personal = v.profiles.find((p) => p.id === v.loginId && !p.tenant)
    || v.profiles.find((p) => !p.tenant);
  const teams = v.profiles.filter((p) => p.tenant);
  const companies = teams.map((p) => {
    const name = p.company || p.name;
    const duplicate = teams.some((other) =>
      other.id !== p.id && (other.company || other.name) === name);
    return [p.id, duplicate ? name + " · " + p.id.slice(-5) : name, Building2];
  });
  const selected = controls.pending || (shared ? null : v.active);
  const [personalLabel, teamLabel, sharedLabel] = {
    1: [t("个人空间记忆", "Personal memories"), t("企业空间记忆", "Company memories"), t("共享记忆", "Shared memories")],
    10: [t("个人空间经验", "Personal notes"), t("企业空间经验", "Company notes"), t("共享经验", "Shared notes")],
    12: [t("个人空间技能", "Personal skills"), t("企业空间技能", "Company skills"), t("共享技能", "Shared skills")],
    11: [t("个人空间插件", "Personal plugins"), t("企业空间插件", "Company plugins"), t("共享插件", "Shared plugins")],
  }[page];
  const team = teams.find((p) => p.id === (selected || v.active)) || teams[0];
  const atWork = !!team && team.id === selected;
  const groups = [[personal?.id, personalLabel, UserRound]];
  if (team) groups.push([team.id, teamLabel, Building2]);
  groups.push([null, sharedLabel, Share2]);
  return (
    <>
      <TabStrip {...controls} spaces={groups} selected={selected}
        pending={teams.some(p => p.id === controls.pending) ? team.id : controls.pending}
        focusOnMount={controls.focusOnMount && !(atWork && teams.length > 1)} />
      {atWork && teams.length > 1 && (
        <TabStrip {...controls} nested spaces={companies}
          selected={selected} />
      )}
      {atWork && teams.length === 1 && <h3 className="memoryCompany">{team.company || team.name}</h3>}
    </>
  );
}

function TabStrip({ spaces, selected, select, disabled, pending, focusOnMount, nested }) {
  const active = useRef(null);
  useLayoutEffect(() => {
    if (focusOnMount) active.current?.focus({ preventScroll: true });
  }, []);
  function navigate(e) {
    const tabs = [...e.currentTarget.querySelectorAll('[role="tab"]:enabled')];
    const index = tabs.indexOf(e.target);
    const next = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: tabs.length - 1,
    }[e.key];
    if (typeof next !== "number") return;
    e.preventDefault();
    tabs[(next + tabs.length) % tabs.length].focus();
  }
  return (
    <div className={nested ? "memoryCompanies" : "resourceSpaces"} role="tablist"
      aria-label={nested ? t("企业", "Companies") : t("空间", "Spaces")} onKeyDown={navigate}>
      {spaces.map(([id, name, Icon]) => (
        <button
          key={id ?? "shared"}
          role="tab"
          id={selected === id ? (nested ? "selectedCompany" : "selectedSpace") : undefined}
          aria-selected={selected === id}
          aria-controls="spaceResources"
          ref={selected === id ? active : null}
          tabIndex={selected === id ? 0 : -1}
          title={name}
          disabled={disabled || id === undefined}
          onClick={() => selected !== id && select(id)}
        >
          {!nested && <Icon size={16} />}
          <span>{name}</span>
          {pending && pending === id && <small role="status">{tr("切换中…")}</small>}
        </button>
      ))}
    </div>
  );
}
function Entry({ item, index, forget, children, attribution }) {
  const [confirm, C] = useState(false);
  return (
    <details className="ltEntry">
      <summary>
        <span>
          {index != null && "[" + (index + 1) + "] "}
          {item.source} ·{" "}
          {item.merged
            ? t("空间记忆", "Space memory")
            : item.private && item.id < 0
              ? {
                  chat: t("已发消息", "Sent message"),
                  manual: t("手动添加", "Added by me"),
                  ask: t("分身问答", "Twin conversation"),
                }[item.project] || item.project
              : item.project}
          {" · "}{item.stamp.slice(0, 10)} {item.id > 0 ? "#" + item.session : ""}
        </span>
        {attribution}
        <b>
          {item.merged
            ? t("合并摘要 · ", "Merged · ")
            : item.private
              ? t("分身 · ", "Twin · ")
              : ""}
          {item.q}
        </b>
        <ChevronDown size={16} />
      </summary>
      <p>{item.a}</p>
      {children}
      {forget && (
        <div className="ltRow">
          {confirm ? (
            <>
              <button onClick={() => C(false)}>{tr("取消")}</button>
              <button className="ltDanger" onClick={() => forget(item.id)}>
                {t(
                  "移除问答和关联的提炼结果",
                  "Remove exchange and derived entries",
                )}
              </button>
            </>
          ) : (
            <button onClick={() => C(true)}>
              <Trash2 size={13} />
              {tr("移除记忆")}
            </button>
          )}
        </div>
      )}
    </details>
  );
}
function Scope({ state, run, busy, identity, compact = false, setupDraft, selection }) {
  // Restore only this app's edits. A different app in the same space may
  // have saved projects since we left this screen.
  const restore = setupDraft?.initial;
  const [history, setHistory] = useState(setupDraft?.list.doubao ?? []);
  const [historyEmpty, setHistoryEmpty] = useState(false);
  const [refreshChats, setRefreshChats] = useState(restore?.refreshChats ?? []);
  const sources = state.sources.map(s => {
    if (s.tool !== "豆包工作") return s;
    const saved = new Set(s.projects.map(p => p.id));
    return {...s, projects:[...history.filter(p => !saved.has(p.id)), ...s.projects]};
  });
  const projectIds = new Set(sources.find(x => x.tool === selection?.tool)?.projects.map(p => p.id));
  function mergeProjects(saved, edited) {
    if (!edited) return saved;
    return [...saved.filter(id => !projectIds.has(id)), ...edited.filter(id => projectIds.has(id))];
  }
  const [tool, pick] = useState(selection?.tool||"");
  const [filter, setFilter] = useState("history");
  const [ownership, assign] = useState(() => {
    const owners = {...state.mind?.owners};
    if (restore) for (const id of projectIds) owners[id] = restore.ownership[id];
    return owners;
  });

  const [origins, setOrigins] = useState(state.mind?.origins || {});
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    assign(state.mind?.owners || {});
    setOrigins(state.mind?.origins || {});
    I(state.selected);
    N(state.notes || []);
  }, [state.selected.join(), JSON.stringify(state.mind?.owners), JSON.stringify(state.mind?.origins)]);
  const [notes, N] = useState(() => mergeProjects(state.notes || [], restore?.notes));
  const [ids, I] = useState(() => mergeProjects(state.selected, restore?.ids)),
    [confirm, C] = useState(false);
  const [profile, setProfile] = useState(setupDraft?.list.profile ?? null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");
  const space = (identity.current.company || tr("个人空间")) + " · " + identity.current.name;
  useEffect(() => {
    if (selection?.tool === "Codex" && !profile) verify();
  }, [selection?.stamp]);
  const mismatch = profile && state.cxOwner && profile.id !== state.cxOwner;
  const accountError = problem || (mismatch && tr("当前登录与已绑定的来源不同。请切回原账号，或切换碰头 AI 空间。不能用另一账号处理这里的记忆。"));
  const source = state.cxOwner || profile?.id;
  const grouped = selection ? sources.filter(x=>x.tool===selection.tool) : sources.filter((s) =>
    filter === "selected"
      ? s.projects.some(
          (p) => ids.includes(p.id) || state.selected.includes(p.id),
        )
      : group(s) === filter,
  );
  const visible = compact ? grouped.filter((x) => x.tool === tool) : grouped;
  const active = (s, p) => !p.library && (s.tool !== "Codex" || (source && p.owner === source));
  const library = state.sources.find(s => s.tool === "Codex")?.projects.find(p => p.library);
  const librarySelected = library && ids.includes(library.id);
  const preview = {owner: !checking && !mismatch && profile?.id, shared: identity.shared, busy: !!busy};
  const lockedProject = (s,p) => s.tool === "Codex" &&
    (checking || ((!profile || mismatch) && !ids.includes(p.id)));
  // Only preselect the current app's projects, after account filtering.
  // Remember even an empty manual selection when the panel is revisited.
  useLayoutEffect(() => {
    if (!setupDraft || setupDraft.existing || setupDraft.list.initialized || restore) return;
    const app = grouped[0];
    if (!app || app.mode === "snapshot" || (app.tool === "Codex" && (!profile || mismatch || checking))) return;
    const eligible = app.projects.filter((p) => active(app, p));
    if (!eligible.length) return;
    setupDraft.list.initialized = true;
    if (!app.projects.some((p) => state.selected.includes(p.id))) {
      const defaults = eligible.filter((p) => app.tool === "Codex" || !p.needsConsent).map((p) => p.id);
      if (defaults.length) I((old) => [...new Set([...old, ...defaults])]);
    }
  }, [setupDraft, state, profile, checking]);
  async function verify() {
    if (setupDraft) delete setupDraft.list.profile;
    setChecking(true);
    setProblem("");
    setProfile(null);
    try {
      const linked = await api("codexIdentity", {forImport: true, shared: !!identity?.shared});
      if (setupDraft) setupDraft.list.profile = { id: linked.id, label: linked.label };
      setProfile(linked);
      I((old) =>
        old.filter(
          (id) =>
            !state.sources.some(
              (s) =>
                s.tool === "Codex" &&
                s.projects.some(
                  (p) =>
                    p.id === id &&
                    (p.library ? profile?.id !== linked.id : p.owner !== linked.id) &&
                    !state.selected.includes(id),
                ),
            ),
        ),
      );
    } catch (e) {
      setProblem(e.message);
    } finally {
      setChecking(false);
    }
  }
  async function listChats() {
    const result = await run("doubaoList");
    if (!result) return;
    const rows = result.projects.map(p => ({...p, needsConsent:true}));
    setHistoryEmpty(!rows.length);
    // A refresh after scrolling the sidebar must not drop earlier selections.
    const merged = [...rows, ...history.filter(p => ids.includes(p.id) && !rows.some(x => x.id === p.id))];
    setHistory(merged);
    if (setupDraft) setupDraft.list.doubao = merged;
  }
  function toggle(id) {
    I(old => old.includes(id) ? old.filter(x => x !== id) : [...old, id]);
    C(false);
  }
  function renderOwner(p) {
    return !identity.shared && !compact && roster(state).length > 0 && ids.includes(p.id) && (
      <label className="mindAssign">
        {t("记忆归属", "Memory owner")}
        <select
          disabled={!!busy}
          value={ownership[p.id] ? "only:" + ownership[p.id] :
            origins[p.id] || (state.selected.includes(p.id) ? "" : state.twins?.active || "default")}
          onChange={(e) => {
            const value = e.target.value;
            const exclusive = value.startsWith("only:");
            const id = exclusive ? value.slice(5) : value;
            setOrigins({ ...origins, [p.id]: id });
            assign({ ...ownership, [p.id]: exclusive ? id : "" });
          }}
        >
          {state.selected.includes(p.id) && !origins[p.id] &&
            <option value="" disabled>{t("待绑定", "Unassigned")}</option>}
          {roster(state).map((x) => (
            <option key={x.id} value={x.id}>
              {displayTwin(x) + t(" · 空间可读", " · Space access")}
            </option>
          ))}
          {roster(state).map((x) => (
            <option key={x.id} value={"only:" + x.id}>
              {displayTwin(x) + t(" · 仅该分身", " · Private")}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const traeSelected = state.sources.some(
    (s) =>
      s.tool === "TRAE" &&
      s.projects.some(
        (p) => ids.includes(p.id) || state.selected.includes(p.id),
      ),
  );
  const diff = state.selected.some((x) => !ids.includes(x));
  const moved = ids.some(
    (id) => (ownership[id] || "") !== (state.mind?.owners?.[id] || ""),
  );
  const doubaoIDs = history.filter(p => ids.includes(p.id) &&
    (!state.selected.includes(p.id) || refreshChats.includes(p.id))).map(p => p.id);
  const changed =
    doubaoIDs.length > 0 || moved || ids.some(id => origins[id] !== state.mind?.origins?.[id]) ||
    notes.join() !== (state.notes || []).join() ||
    diff ||
    ids.some((x) => !state.selected.includes(x));
  async function saveSelection() {
    const saved = await run("select", {
      ...(doubaoIDs.length ? {doubaoIDs} : {}),
      ids,
      previous: state.selected,
      wizard: compact,
      origins: Object.fromEntries(ids.filter(id => origins[id]).map(id => [id, origins[id]])),
      ownership: Object.fromEntries(
        ids.filter((i) => ownership[i]).map((i) => [i, ownership[i]]),
      ),
      notes: notes.filter((x) => ids.includes(x)),
      cxOwner: profile?.id || state.cxOwner,
    });
    if (saved) setRefreshChats([]);
    return saved;
  }
  useSetupSave(
    setupDraft,
    checking ? "busy" : !changed ? "" : diff ? "remove" : "pending",
    saveSelection,
    changed ? {ids, notes, ownership, refreshChats} : null,
  );
  const codexSetup = setupDraft && selection?.tool === "Codex";
  const doubaoSetup = selection?.tool === "豆包工作";
  const rescan = <button className="btn" disabled={!!busy} onClick={() => run("sync")}>
    <RefreshCw size={15} />{tr("重新检测")}
  </button>;
  return (
    <>
      {!codexSetup && <>
      <div className="ltTitle">
        <h2>{t("选择记忆来源", "Choose memory sources")}</h2>
          {!doubaoSetup && rescan}
      </div>
      <p className="ltHint">
        {doubaoSetup ? t("导入到 ", "Import to ") : tr("同步到 ")}
        <b>{space}</b>
        {!doubaoSetup && tr("。同一个项目可以同步到多个账号，各自管理记忆和权限。")}
      </p>
      {!doubaoSetup && <p className="ltHint msTip">
        {setupDraft
          ? t("同一目录可能混有多个账号的对话。已在其他位置接入的项目需手动勾选。分享需另行授权。", "Folders can include multiple accounts. Select projects already connected elsewhere manually. Sharing requires separate permission.")
          : locale === "en-US"
          ? "Use Rescan to discover local projects. New sources are off by default. Folder access can include multiple accounts. Only enable separate projects you trust. Sharing requires separate permission."
          : "点「重新检测」查找本地项目。新增来源默认关闭。同一目录可能混有多个账号的对话，请只勾选已分开的项目。分享需另行授权。"}
      </p>}
      </>}
      {!selection && <SourceFilter {...{ sources: state.sources, filter, setFilter, ids }} />}
      {filter === "web" && !selection && !identity.shared && (
        <BrowserPair {...{state, run, busy, space}} />
      )}
      {compact && !selection && (
        <div className="setupApps">
          {grouped.map((x) => (
            <button
              key={x.tool}
              aria-pressed={x.tool === tool}
              onClick={() => pick(x.tool)}
            >
              <Mark name={x.tool} />
              <span>
                {sourceName(x.tool)}
                <small>
                  {x.projects.filter((p) => ids.includes(p.id)).length
                    ? t("已选 ", "Selected ") +
                      x.projects.filter((p) => ids.includes(p.id)).length
                    : tr(x.state)}
                </small>
              </span>
            </button>
          ))}
        </div>
      )}
      {!grouped.length && (
        <p className="ltHint">
          {locale === "en-US" ? "No projects selected." : "尚未勾选项目。"}
        </p>
      )}
      {visible.map((s) => (
        <div className={codexSetup ? "ltCard cxSetup" : "ltCard"} key={s.tool}>
          <div className="ltRow">
            {!codexSetup && <Mark name={s.tool} />}
            <div style={{ flex: 1 }}>
              <h3>
                {codexSetup ? t("选择记忆来源", "Choose memory sources") : sourceName(s.tool)} <small>{tr(s.state)}</small>
              </h3>
              <span className="ltHint">{nice(s.root)}</span>
            </div>
            {s.mode !== "snapshot" && s.mode !== "web" && s.mode !== "api" &&
              (s.mode === "project" ||
                !s.projects.some((p) => state.selected.includes(p.id))) && (
                <button
                  className="ltLink"
                  disabled={!!busy}
                  onClick={() => run("choose", { tool: s.tool })}
                >
                  <FolderOpen size={15} />
                  {tr("指定目录")}
                </button>
              )}
            {codexSetup && rescan}
          </div>
          {s.mode === "snapshot" && <>
            <p className="ltHint">{t(
              "打开豆包工作并展开历史侧栏。首次读取需在 macOS 辅助功能中允许碰头 AI。列表只读取标题，滚动侧栏后可刷新。",
              "Open the Doubao Work sidebar. Allow Pengtou AI in macOS Accessibility. Only titles are listed. Scroll the sidebar and refresh to see older chats."
            )}</p>
            <p className="ltHint">{t(
              "保存时会逐个打开所选对话，仅导入已加载的文字摘录。无原问题时标注会话标题。每次最多 50 条。请等待完成再切换窗口，后续不会自动同步。",
              "Saving opens selected chats one at a time. Only loaded text excerpts are imported. Missing prompts are labeled with the chat title. Up to 50 chats at a time. Wait before switching windows. No automatic sync."
            )}</p>
            <div className="ltRow">
              <button className="btn" disabled={!!busy} onClick={listChats}>
                <RefreshCw size={15} />
                {history.length ? t("刷新对话列表","Refresh chats") : t("读取历史对话列表","List past chats")}
              </button>
              {historyEmpty && <span role="status">{t("侧栏中没有可读取的历史对话。","No chats found in the sidebar.")}</span>}
              {busy === "select" && doubaoIDs.length > 0 && <span role="status">{t("正在读取所选对话…","Reading selected chats…")}</span>}
            </div>
          </>}
          <SourceHelp {...{ s, run, busy }} />
          {s.mode === "web" && !s.projects.length && <p className="ltHint">{t("在浏览器中打开对话，点击碰头 AI 插件选择导入。","Open a conversation and import it from the extension.")}</p>}
          {s.tool === "Codex" && setupDraft && accountError && (
            <div className="ltRow">
              <p className="ltWarn" role="alert">{accountError}</p>
              <button className="btn" disabled={checking || !!busy} onClick={verify}>
                {tr("重新核验")}
              </button>
            </div>
          )}
          {s.tool === "Codex" && setupDraft && profile && !mismatch &&
            s.projects.some(p => !p.library) && !s.projects.some((p) => active(s, p)) && (
              <p className="ltHint ltEmpty">
                {tr("没有可选项目。请用此账号新建一轮对话，再点「重新检测」。")}
              </p>
            )}
          {s.tool === "Codex" && !setupDraft && (
            <>
              <div className="cxPanel">
                <div className="ltRow">
                  <ShieldCheck size={18} />
                  <strong>
                    {state.cxOwner
                      ? tr("已绑定 · ") + state.cxLabel
                      : tr("选择 Codex 账号与工作区")}
                  </strong>
                  <button
                    className="btn"
                    disabled={checking || !!busy}
                    onClick={verify}
                  >
                    {checking
                      ? tr("核验中…")
                      : profile
                        ? tr("重新核验")
                        : tr("核验当前账号")}
                  </button>
                </div>
                {profile && (
                  <p className="cxLogin">
                    {tr("当前登录　")}
                    {profile.label}
                  </p>
                )}
                {accountError ? (
                  <p role="alert">{accountError}</p>
                ) : (
                  <p>
                    {profile
                      ? tr(
                          "只显示这个账号和工作区创建的本地会话。勾选项目后保存，后续新增会自动同步。",
                        )
                      : tr(
                          "先在官方 Codex 登录目标账号，选好工作区，再点核验。碰头 AI 不接收密码。",
                        )}
                  </p>
                )}
                {state.cxUnknown > 0 && (
                  <p>
                    {tr("跳过 ")}
                    {state.cxUnknown}
                    {tr(" 个无法确认归属的会话。")}
                  </p>
                )}
                {state.cxLegacy > 0 && (
                  <p>
                    {tr("旧版 ")}
                    {state.cxLegacy}{" "}
                    {tr("条索引已单独保留，不参与问答或分享。请重新选择项目。")}
                  </p>
                )}
                {profile &&
                  !mismatch &&
                  !s.projects.some((p) => active(s, p)) && (
                    <p>
                      {tr(
                        "没有可选项目。请用此账号新建一轮对话，再点「重新检测」。",
                      )}
                    </p>
                  )}
              </div>
            </>
          )}
          {s.tool === "Codex" && <>
            <CodexLibraryChoice key={(profile?.id || "-") + library?.id}
              p={library} checked={!!librarySelected} saved={library && state.selected.includes(library.id)}
              paused={state.paused} locked={!library || !!busy || lockedProject(s,library)}
              onChange={() => toggle(library.id)} {...preview}>
              {library && renderOwner(library)}
            </CodexLibraryChoice>
            <h4 className="cxProjects">{t("项目对话", "Project chats")}
              {codexSetup && <small>{t("首次接入默认全选，后续按项目同步新增问答。", "Initially all selected. New exchanges sync by project.")}</small>}
            </h4>
          </>}
          {s.projects.some(p => active(s,p)) && (
            <SelectAll scope={s.mode === "snapshot" ? t("历史对话","Chats") : t("当前项目","Projects")}
              candidates={s.projects.filter(p => active(s,p) && !lockedProject(s,p)).map(p=>p.id)}
              selected={ids} busy={!!busy || (s.tool === "Codex" && (checking || mismatch || !profile))}
              change={next=>{I(next);C(false);}} />
          )}
          <div className="projectChoices sourceChoices">
            {s.projects
              .filter((p) => active(s, p))
              .map((p) => (
                <div key={p.id}>
                  <div className={s.tool === "Codex" ? "cxSourceRow" : "otherSourceRow"}>
                  <label className="ltChoice">
                    <input
                      type="checkbox"
                      disabled={!!busy || lockedProject(s,p)}
                      checked={ids.includes(p.id)}
                      onChange={() => toggle(p.id)}
                    />
                    <span>{nice(p.cwd)}</span>
                    {s.mode === "snapshot" ? <small>{p.pairs == null
                      ? t("待导入", "New")
                      : t("已导入 " + p.pairs + " 条", p.pairs + " imported")}</small> : <SourceDetail
                      p={p}
                      selected={
                        state.selected.includes(p.id) || ids.includes(p.id)
                      }
                      run={run}
                      busy={busy}
                    />}
                  </label>
                  {s.mode === "snapshot" && p.pairs != null && ids.includes(p.id) && history.some(x => x.id === p.id) && (
                    <label className="ltChoice">
                      <input type="checkbox" disabled={!!busy} checked={refreshChats.includes(p.id)}
                        onChange={() => setRefreshChats(old => old.includes(p.id) ? old.filter(x => x !== p.id) : [...old, p.id])} />
                      {t("补充新回复", "Read new replies")}
                    </label>
                  )}
                  {s.tool === "Codex" && <CodexPreview key={profile?.id || "-"} p={p} {...preview} />}
                  </div>
                  {renderOwner(p)}
                  {s.tool === "Claude Code" && ids.includes(p.id) && (
                    <label className="ltChoice ltNote">
                      <input
                        type="checkbox"
                        checked={notes.includes(p.id)}
                        disabled={!!busy}
                        onChange={() =>
                          N(
                            notes.includes(p.id)
                              ? notes.filter((x) => x !== p.id)
                              : [...notes, p.id],
                          )
                        }
                      />
                      <span>
                        {tr("另选同步此项目 memory/ 中的 Markdown 记忆（可选）")}
                      </span>
                    </label>
                  )}
                </div>
              ))}
          </div>
          {!s.projects.some(p => !p.library) && ["Codex", "Claude Code"].includes(s.tool) && (
            <p className="ltHint ltEmpty">
              {s.tool === "Claude Code"
                ? tr(
                    "未发现 Claude Code 本地会话。使用 Claude Code 完成一轮对话，或指定已有的 projects 目录，然后勾选对应项目。Claude 网页聊天不在此范围。",
                  )
                : tr(
                    "没有发现本地项目。可指定自定义 CODEX_HOME 下的 sessions 目录。",
                  )}
            </p>
          )}
        </div>
      ))}
      {!compact && !identity.shared && (
        <>
          <div className="ltCard ltSmall">
            <h3>{tr("本机数据")}</h3>
            <p>
              {tr(
                "全局 Skill 和系统 Skill 不进入记忆库。本地文件每 20 秒检查，应用接口及码道 CLI 通常每 2 分钟检查。退出客户端后暂停。问答摘录、文件位置和分身简介以本地 SQLite 明文保存，协作项目仅发送主动提问和授权回复。选择 Codex 时，分身推理会将相关摘录发送给 OpenAI。凭证过滤有局限，请勿在共享电脑上接入敏感项目。",
              )}
            </p>
            {confirm ? (
              <div className="ltRow">
                <button className="btn" onClick={() => C(false)}>
                  {tr("取消")}
                </button>
                <button
                  className="btn ltDanger"
                  onClick={async () => {
                    await run("clear");
                    I([]);
                    N([]);
                    C(false);
                  }}
                >
                  {tr("确认清空索引、自动提炼的经验、简介及授权")}
                </button>
              </div>
            ) : (
              <button className="ltDanger" onClick={() => C(true)}>
                <Trash2 size={14} />
                {tr("清空本机记忆与模型设置")}
              </button>
            )}
          </div>
        </>
      )}
      {(!compact || changed) && (
        <div className="ltApply">
          <div>
            <b>
              {tr("已选 ")}
              {selection ? visible.reduce((n, s) => n + s.projects.filter(p => !p.library && ids.includes(p.id)).length, 0) : ids.length - (librarySelected ? 1 : 0)}
              {doubaoSetup ? t(" 条对话", " chats") : tr(" 个项目")}
              {librarySelected && (!selection || selection.tool === "Codex") && t(" + Codex 记忆库", " + Codex memory library")}
            </b>
            <p className="ltHint">
              {moved && (
                <span className="ltWarn">
                  {t(
                    "更改归属会清理相关自动经验和授权。改回空间后，空间分身可读取该项目。",
                    "Changing ownership clears affected automatic notes and permissions. Moving to space allows shared twins to read it.",
                  )}
                </span>
              )}
              {diff
                ? tr(
                    "取消来源会移除对应索引和提炼的经验，保留原文件。变更来源后需重新开启自动提炼。",
                  )
                : !traeSelected && tr("原始文件只读，不修改工具设置。")}
              {traeSelected &&
                (locale === "en-US"
                  ? " Saving updates TRAE China user hooks. Only selected projects contribute new exchanges."
                  : " 保存会更新 TRAE 国内版用户级钩子，仅收录勾选项目的新问答。")}
            </p>
          </div>
          {!setupDraft && (
            <button
              className="btn primary"
              disabled={!!busy || checking || !changed}
              onClick={saveSelection}
            >
              <Check size={16} />
              {ids.length ? tr("保存并同步") : t("移除全部来源", "Remove all sources")}
            </button>
          )}
        </div>
      )}
    </>
  );
}
function MemoryHub({ state, run, busy, identity, mode, go, err }) {
  if (mode === "sources") return <Scope {...{ identity, state, run, busy }} />;
  if (mode.startsWith("twin") && !identity.shared)
    return <TwinMemory key={mode} {...{ state, go, run, busy, err, Library }} initial={mode.split(":")[1]} />;
  return <MemoryLibrary {...{ identity, state, run, go, busy }} />;
}

function Library({ state, run, go, person, view }) {
  const [q, Q] = useState(""),
    [search, S] = useState(""),
    [start, O] = useState(0),
    [list, L] = useState(null),
    [err, E] = useState("");
  useEffect(() => {
    let ignore = false;
    api("list", {
      query: search,
      offset: start,
      twin: refTwin(person), view,
    })
      .then((x) => {
        if (!ignore) {
          E("");
          L(x);
          if (start && !x.items.length) O(0);
        }
      })
      .catch((e) => E(e.message));
    return () => {
      ignore = true;
    };
  }, [
    state.total,
    search,
    start,
    state.changed,
    person?.rev,
    state.mind?.version,
    state.mind?.counts?.[person?.id],
    state.mind?.shared,
  ]);
  return (
    <>
      <form
        className="ltQuery"
        onSubmit={(e) => {
          e.preventDefault();
          S(q);
          O(0);
        }}
      >
        <Search size={17} />
        <input
          placeholder={tr("搜索项目记忆，例如「知识分享」")}
          value={q}
          onChange={(e) => Q(e.target.value)}
        />
        <button className="btn">{tr("搜索")}</button>
      </form>
      {err}
      {list && (
        <>
          <div className="ltCard ltList">
            {!list.items.length && (
              <p className="ltHint">
                {search
                  ? tr("尚无匹配的问答")
                  : t("暂无分身记忆。", "No memories yet. ")}
                {!search && (
                  <button className="ltLink" onClick={() => go(2)}>
                    {t("选择记忆来源", "Choose memory sources")} →
                  </button>
                )}
              </p>
            )}
            {list.items.map((x) => (
              <Entry
                key={x.id}
                item={x}
                attribution={<MemoryAttribution item={x} state={state} person={person} />}
                forget={
                  x.id > 0 && x.private
                    ? async (id) => {
                        await run("hide", { id });
                        O(0);
                      }
                    : null
                }
              >
                <MemoryActions {...{ item: x, person, run, go, state }} />
              </Entry>
            ))}
          </div>
          <div className="ltRow">
            <button
              className="btn"
              disabled={start === 0}
              onClick={() => O(start - 20)}
            >
              {tr("上一页")}
            </button>
            {tr("共 ")}
            {list.count}
            {tr(" 组")}
            <button
              className="btn"
              disabled={start + 20 >= list.count}
              onClick={() => O(start + 20)}
            >
              {tr("下一页")}
            </button>
          </div>
        </>
      )}
    </>
  );
}
const languageChoices = () => [
  ["auto", t("跟随系统", "System default")],
  ["zh-CN", "简体中文"],
  ["en-US", "English"],
];

const textSize = { min: 12, max: 20, normal: 14, key: "pt-text-size" };

function readTextSize() {
  try {
    const saved = Number(localStorage.getItem(textSize.key));
    if (Number.isInteger(saved) && saved >= textSize.min && saved <= textSize.max)
      return saved;
    if (localStorage.getItem("pt-large") === "1") return 16;
  } catch {
    // Storage may be unavailable in a restricted web view.
  }
  return textSize.normal;
}

function DevicePreferences({ size, onSizeChange }) {
  return (
    <section className="devicePrefs">
      <h2>{t("语言与显示", "Language & display")}</h2>
      <p>
        {t(
          "更改会自动保存，适用于本机的所有空间。",
          "Settings save automatically for all spaces on this device.",
        )}
      </p>
      <div className="devicePanel">
        <div className="devicePreview">
          <Lake />
          <div className="deviceWindow">
            <div className="deviceTitle">
              {t("工作区预览", "Workspace preview")}
            </div>
            <div className="imMsg">
              <Bot size={42} />
              <div>
                <strong>{t("我的分身", "My AI twin")}</strong>
                <p>{t("你好，今天想聊点什么？", "Hi! How can I help today?")}</p>
              </div>
            </div>
          </div>
        </div>
        <div className="deviceRow">
          <Languages size={21} aria-hidden="true" />
          <div>
            <label htmlFor="deviceLocale">{t("界面语言", "Language")}</label>
            <small id="deviceLocaleHint">
              {t("切换后立即生效。", "Changes take effect immediately.")}
            </small>
          </div>
          <div className="deviceSelect">
            <select
              id="deviceLocale"
              aria-describedby="deviceLocaleHint"
              value={languageSetting}
              onChange={(e) => changeLanguage(e.target.value)}
            >
              {languageChoices().map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </div>
        </div>
        <div className="deviceRow">
          <Type size={21} aria-hidden="true" />
          <div>
            <label htmlFor="deviceSize">{t("文字大小", "Text size")}</label>
            <output htmlFor="deviceSize">{size} px</output>
            <small id="deviceSizeHint">{t("调整侧边栏和工作区的字号。", "For the sidebar and workspace.")}</small>
          </div>
          <div className="deviceSize">
            <b aria-hidden="true">A</b>
            <input
              id="deviceSize"
              type="range"
              min={textSize.min}
              max={textSize.max}
              step={1}
              value={size}
              aria-describedby="deviceSizeHint"
              aria-valuetext={t(`${size} 像素`, `${size} pixels`)}
              onChange={(e) => onSizeChange(e.target.valueAsNumber)}
            />
            <b aria-hidden="true">A</b>
          </div>
        </div>
      </div>
    </section>
  );
}

export function LocalDesk() {
  useSyncExternalStore(subscribeLanguage, () => languageSetting);
  const selections = useRef(new Map());
  return (
    <Identity>
      {(identity) => (
        <DesktopSession
          key={sessionKey(identity.v)}
          identity={identity}
          selections={selections.current}
        />
      )}
    </Identity>
  );
}
function DesktopSession({ identity, selections }) {
  const [login, showLogin] = useState(false);
  const {v} = identity;
  useLayoutEffect(() => {
    if (!v.guide || v.locked || v.signedOut || login) selections.clear();
  }, [!!v.guide, v.locked, v.signedOut, login]);
  if (identity.v.signedOut || !identity.current || login)
    return (
      <LoginPage
        identity={identity}
        back={login && identity.current ? () => showLogin(false) : null}
      />
    );
  return <TaskScope space={v.space}><Desk identity={identity} selections={selections} login={() => showLogin(true)} /></TaskScope>;
}
function Desk({ identity, login, selections }) {
  const { v, current } = identity;
  const resourceSync = useResourceSync(v);
  // DesktopSession remounts on login, space or lock changes.
  const seed = initialChats(v, current);
  const [chatCache] = useState(() => createChatCache(seed));
  const [messageLists, setMessageLists] = useState(seed?.lists ?? null);
  const [pairInfo, setPairInfo] = useState(() => seed?.pair
    ? { active: true, room: seed.pair.room, peer: seed.pair.peer, project: seed.pair.project } : null);
  const [initialPeer, setPeer] = useState(null);
  const [matchTarget, setMatchTarget] = useState(null);
  const [pendingMatch, queueMatch] = useState(null);
  const [s, S] = useState(null),
    [page, setPage] = useState(v.locked ? 5 : v.destination?.page ?? (v.openFriends ? 7 : 6)),
    [err, E] = useState(""),
    [busy, B] = useState(""),
    [twinChats, setTwinChats] = useState({}),
    [savedTwin, setSavedTwin] = useState(null),
    [draft, saveNote] = useState(null),
    [revision, revisionUp] = useState(0),
    [initialMode, setMode] = useState(v.openFriends ? "friend" : ""),
    [voices, Voices] = useState({}),
    [drafts] = useState(createDrafts),
    [outbox] = useState(() => createOutbox(v.space));
  useLayoutEffect(() => outbox.start(), [outbox]);
  const work = !!current?.tenant;
  const previous = useRef(v.destination?.previous ?? 6);
  const settings = [5, 16, 21];
  const isResource = resourcePages.includes(page);
  // The desktop bridge serializes account calls. Don't queue a chat download
  // ahead of the next space switch when opening a library.
  const history = useTwinHistory(v.space, v.locked || isResource, seed?.index);
  useChatPush(!v.locked && page !== 6 && page !== 7 && v.space, async current => {
    const response = await api("team", {
      action:"accounts", command:"im_sync", byAccount:true, cid:"", space:v.space,
    });
    if (!current() || sessionKey(response) !== sessionKey(v)) return;
    setMessageLists(messageListSnapshot(response.result));
    if (response.unread !== v.unread || response.friendPending !== v.friendPending)
      identity.update(response);
  });
  useEffect(() => {
    if (!isResource || v.locked) return;
    api("team", { action: "accounts", command: "resource_prepare", space: v.space }).catch(() => {});
  }, [isResource, v.space, v.locked]);
  const [shared, setShared] = useState(false);
  const [pendingSpace, setPendingSpace] = useState("");
  const [switchError, setSwitchError] = useState("");
  const [common, C] = useState(null),
    [moving, move] = useState(false);
  // Visiting a new space from a library leaves its onboarding intact for the workspace.
  const [deferGuide, setDeferGuide] = useState(!!v.destination && !!v.guide);
  const guide = !v.locked && !deferGuide ? v.guide : null;
  // Older installations may reopen on the former post-save screen.
  const legacyTwin = guide?.stage === 4 ? s?.twins.active : null;
  useEffect(() => {
    if (legacyTwin) complete(legacyTwin);
  }, [legacyTwin]);
  function complete(id) {
    setSavedTwin({ id });
    return progress(5, {}, id);
  }
  function createTwin() {
    return progress(0, { createTwin: true, shared: false });
  }
  const needsShared = guide?.shared || (shared && (page === 1 || !!initialMode));
  // Browser pairing and imports happen outside this window. Observe them even in the wizard.
  const reviewingSources = (guide?.stage === 1 && !isWeb(guide.source?.tool)) || guide?.stage === 2;
  const sharedIdentity = {
    ...identity,
    shared: true,
    current: {
      ...v.profiles.find((x) => x.id === v.loginId),
      company: t("共享空间", "Shared space"),
      role: "personal",
      name: v.profiles.find((x) => x.id === v.loginId)?.name || current?.name,
    },
  };
  async function progress(stage, fields = {}, chatId = null) {
    if (moving || busy) return;
    E("");
    move(true);
    try {
      const x = await api("team", {
        action: "accounts",
        space: v.space,
        command: "guide",
        stage,
        shared: !!guide?.shared,
        ...fields,
      });
      if (x.result?.savedImports && x.guide?.editingTwin) {
        selections.set(
          JSON.stringify(["savedImports", x.space, x.guide.editingTwin.id]),
          x.result.savedImports,
        );
      }
      const ready = x.result?.prepared;
      if (ready && x.guide?.stage === 1) {
        const scope = sourceScope(x, x.guide.source, x.guide.shared);
        selections.set(scope + "/prepared", ready);
        const memoryKey = scope + "/memory/list";
        const memory = selections.get(memoryKey) || {};
        if (ready.profile) memory.profile = ready.profile;
        if (ready.memory) {
          memory.scanned = true;
          // For an unchanged space, merge only this app into the just-saved index.
          if (v.space === x.space) {
            const setIndex = x.guide.shared ? C : S;
            setIndex((old) => old && ({
              ...old,
              sources: old.sources.map((row) => row.tool === ready.memory.tool ? ready.memory : row),
            }));
          }
        }
        selections.set(memoryKey, memory);
      }
      identity.update(x);
      if (stage === 5) {
        setSavedTwin(null);
        if (chatId) openTwinChat(chatId, !!guide?.shared);
        else if (guide?.creatingTwin) P(page === 7 ? 7 : 0);
        else P(current ? 6 : 9);
      }
      return true;
    } catch (e) {
      // Show the setup error and retry action in the twin manager.
      if (fields.createTwin && page === 7) P(0);
      E(e.message);
    } finally {
      move(false);
    }
  }
  const admin = [13, 14, 15];
  const canManage = work && current.role === "owner" && !v.locked;
  const isSettings = (id) => settings.includes(id) || resourcePages.includes(id);
  const inSettings = isSettings(page);
  const inAdmin = canManage && admin.includes(page);
  const [size, setSize] = useState(readTextSize);
  const tasks = useTaskCenter();
  useLayoutEffect(() => {
    // The task center lives for exactly one logged-in space.
    tasks.workspace = { identity, size, changeTextSize, go: P, createTwin,
      language: languageSetting, changeLanguage, refresh: S, chatPreferences, openChat };
    return () => { delete tasks.workspace; };
  });
  function changeTextSize(value) {
    setSize(value);
    try {
      localStorage.setItem(textSize.key, String(value));
    } catch {
      // Keep the live setting for this session.
    }
  }
  async function selectSpace(id) {
    if (pendingSpace || busy || moving) return;
    setSwitchError("");
    if (id === null || id === v.active) {
      setShared(id === null);
      setMode("");
      setMatchTarget(null);
      E("");
      return;
    }
    setPendingSpace(id);
    try {
      await identity.switchSpace(id, { page, previous: previous.current });
    } catch (error) {
      setSwitchError(error.message);
      setPendingSpace("");
    }
  }
  function P(next, mode = "", target = null) {
    if (next === 2) {
      next = 1;
      mode = "sources";
    }
    if (v.locked && next !== 5) return;
    if (next === 7 && mode === "members" && canManage) next = 14;
    if (admin.includes(next) && !canManage) return;
    if (!resourcePages.includes(next)) setShared(false);
    if (!isSettings(next)) setDeferGuide(false);
    setSwitchError("");
    setMatchTarget(target?.space === v.space ? target : null);
    if (
      !inSettings &&
      !inAdmin &&
      (isSettings(next) || admin.includes(next))
    )
      previous.current = page;
    setMode(typeof mode === "string" ? mode : "");

    if (next === 0 && typeof mode === "string" && /^(twin|models):/.test(mode)) {
      const targetTwin = roster(s).find((x) => x.id === mode.split(":")[1]);
      if (targetTwin) progress(0, { editTwin: refTwin(targetTwin), shared: false });
    }
    setPage(next);
  }
  function openChat(target) {
    setPeer(target);
    P(6);
  }
  function openTwinChat(id, shared = false) {
    E("");
    if (shared) setTwinChats((old) => ({ ...old, [id]: { ...old[id], shared: true } }));
    setPeer({ twin: id });
    P(7);
  }
  function openTask({channel,id}) {
    if (v.locked || guide || draft || pendingSpace || !roster(s).some(x=>x.id===id)) return;
    if (channel==="detail") {
      openTwinChat(id);
    } else if (channel.startsWith("im:")) {
      const room=channel.slice(3);
      Voices(old=>({...old,[room]:id}));
      openChat({room,task:true});
    }
  }
  const tabs = navigationTabs();
  const tabTitle = (i) => tabs[i][0];
  const [notice, setNotice] = useState(0);
  const chatPreferences = useChatPreferences(
    v, messageLists, setMessageLists, page === 6 || page === 7, history.threads, pairInfo,
    s?.twins ? roster(s) : []
  );
  const replyTodos = lowQuota(s?.twins?.items || [], s?.replyUsage);
  const badges = {
    6: chatPreferences.badge,
    7: v.friendPending,
    9:
      notice + replyTodos.length + (s?.todos?.length || 0) +
      (s?.mind?.conflicts || 0) +
      (s?.mind?.followups?.length || 0) +
      (current?.role === "owner" ? v.skillPending || 0 : 0),
    12: work && !shared ? v.skillPending : 0,
  };
  function link(i) {
    const active = page === i || (page === "pair" && i === 6);
    const Icon = tabs[i][1],
      badge = badges[i] || 0;
    return (
      <button
        key={i}
        data-tab={i}
        disabled={v.locked && i !== 5}
        className={active ? "on" : ""}
        aria-current={active ? "page" : undefined}
        onClick={() => P(i)}
      >
        <Icon size={18} />
        {tabTitle(i)}
        {badge > 0 && <span className="ptBadge">{badge}</span>}
      </button>
    );
  }
  useEffect(() => {
    function open() {
      if (!draft && !guide) P(5);
    }
    window.addEventListener("pengtou-settings", open);
    return () => window.removeEventListener("pengtou-settings", open);
  }, [page, draft]);
  useEffect(() => {
    function receive({ detail }) {
      if (!work || v.locked || detail?.space !== v.space ||
          !/^[a-f0-9]{32}$/.test(detail?.cardId) ||
          !Array.isArray(detail.matchedTags)) return;
      queueMatch({ ...detail });
    }
    window.addEventListener("pengtou-match", receive);
    return () => window.removeEventListener("pengtou-match", receive);
  }, [v.space, work, v.locked]);
  useEffect(() => {
    if (!pendingMatch) return;
    if (v.locked || !work || pendingMatch.space !== v.space) {
      queueMatch(null);
      return;
    }
    if (draft || guide) return;
    // Do not unmount an editor while the user is working in it.
    const navigate = () => {
      if (document.querySelector("dialog[open]")) return;
      P(9, "", pendingMatch);
      queueMatch(null);
    };
    if (!document.querySelector("dialog[open]")) return navigate();
    const observer = new MutationObserver(navigate);
    observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ["open"] });
    return () => observer.disconnect();
  }, [pendingMatch, draft, guide, v.space, work, v.locked]);
  useEffect(() => {
    if (v.locked) return;
    let alive = true,
      pending = false;
    const read = async () => {
      if (pending) return;
      pending = true;
      try {
        const response = await api("team", { action: "notice" });
        if (alive) setNotice(response.count);
      } catch {
      } finally {
        pending = false;
      }
    };
    read();
    const timer = setInterval(read, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  const seq = useRef(0),
    waiting = useRef(false);
  useEffect(() => {
    if (v.locked || pendingSpace) return;
    let active = true;
    async function refresh() {
      if (waiting.current) return;
      const n = ++seq.current;
      try {
        // Shared lists do not depend on the active workspace's index.
        if (shared && !guide) {
          if (needsShared) {
            const lib = await api("status", { shared: true, space: v.space });
            if (active && n === seq.current) C(lib);
          }
          return;
        }
        const state = await api("status");
        if (active && n === seq.current) {
          S(state);
          if (needsShared) {
            const lib = await api("status", { shared: true, space: v.space });
            if (active && n === seq.current) C(lib);
          }
          if (
            !v.guide &&
            !needsShared &&
            !state.checked &&
            state.paused === false &&
            !state.total
          )
            await api("sync");
        }
      } catch (e) {
        if (active && n === seq.current) E(String(e.message || e));
      }
    }
    function connect() {
      if (!v.guide && !pendingSpace) {
        setShared(false);
        P(2);
      }
    }
    refresh();
    const t = reviewingSources ? null : setInterval(refresh, 5000);
    window.addEventListener("pengtou-connect", connect);
    return () => {
      active = false;
      clearInterval(t);
      window.removeEventListener("pengtou-connect", connect);
    };
  }, [page, shared, needsShared, !!v.guide, reviewingSources, v.locked, pendingSpace]);
  async function run(op, p = {}) {
    if (waiting.current) return;
    waiting.current = true;
    seq.current++;
    E("");
    B(op);
    try {
      const target = p.shared ? common : s;
      const result = await api(op, {
        space: v.space,
        provider: target?.provider,
        model: target?.model,
        ...p,
      });
      if (op === "doubaoList" || (op === "twin" && p.action === "suggest")) return result;
      if (["ask", "preview", "probe", "relay"].includes(op)) {
        if (result?.usage && op !== "probe")
          S((prev) => ({ ...prev, usage: result.usage }));
        return result;
      }
      if (result) {
        if (p.shared) C(result);
        else S(result);
        if (op === "configure" && p.shared)
          S((old) => ({ ...old, connections: result.connections }));
        if (op === "select" && !guide) P(1);
      }
      return result;
    } catch (e) {
      E(String(e.message || e));
    } finally {
      waiting.current = false;
      B("");
    }
  }
  const sharedRun = (op, p = {}) => run(op, { ...p, shared: true });
  function libraryProps(useShared) {
    return {
      state: useShared ? common : s,
      identity: useShared ? sharedIdentity : identity,
      run: useShared ? sharedRun : run,
      busy,
      err,
    };
  }
  function libraries(id, useShared, go, mode, setupDraft, selection) {
    const props = { ...libraryProps(useShared), go, setupDraft, selection };
    if (id === 17)
      return props.state ? <Scope {...props} compact /> : <p>{tr("正在连接本地索引…")}</p>;
    if (id === 19)
      return <SkillCenter {...props} refresh={props.run} initialSection={mode || "sources"} onlySkill={selection?.skill} />;
    return <ToolImport {...props} />;
  }
  const managing = !!initialMode || !!matchTarget;
  const selectedSpace = pendingSpace || (!shared && v.active);
  const companyTabs = v.profiles.some(p => p.tenant && p.id === selectedSpace)
    && v.profiles.filter(p => p.tenant).length > 1;
  function resourceContent() {
    const props = { ...libraryProps(shared), go: P };
    if (page === 1) {
      const state = props.state;
      if (!state && initialMode) return !err && <p>{tr("正在连接本地索引…")}</p>;
      if (initialMode !== "sources") return <MemoryHub {...props} mode={initialMode} />;
      return (
        <>
          {state.remaining > 0 && (
            <p className="ltHint">
              {tr("剩余 ")}
              {(state.remaining / 1048576).toFixed(2)}
              {tr(" MB 待读取，未写完的记录将在下轮检查。")}
            </p>
          )}
          {state.skipped > 0 && (
            <p className="ltWarn">
              {tr("已跳过 ")}{state.skipped}{tr(" 条损坏或过大的记录")}
            </p>
          )}
          <MemoryHub {...props} mode={initialMode} />
          <div className="ltFoot">
            <ShieldCheck size={15} />
            {state.changed
              ? tr("最近读取 ") + stamp(state.changed) + tr(" · 新增 ") + state.added + t(" 条记忆", " memories")
              : tr("仅在应用运行时同步")}
            {tr("·　模型回答请结合来源核实")}
          </div>
        </>
      );
    }
    if (page === 10)
      return (
        <Notebook
          {...props}
          managing={managing}
          modelState={props.state}
          matchTarget={matchTarget}
          saveNote={(n) => saveNote({ ...n, shared })}
          revision={revision}
        />
      );
    if (page === 12)
      return (
        <SkillCenter
          {...props}
          refresh={props.run}
          overview={!managing}
          initialSection={shared ? "sources" : !work ? "vault" : initialMode === "requests" ? "requests" : "catalog"}
        />
      );
    return <ToolLibrary key={String(managing)} {...props} overview={!managing} />;
  }
  const editor = draft && (
    <NoteEditor
      draft={draft}
      close={() => saveNote(null)}
      saved={() => {
        saveNote(null);
        revisionUp((x) => x + 1);
      }}
    />
  );
  if (guide && (savedTwin || guide.stage === 4))
    return <div className="ltApp welcome setupPage"><header className="wtop">
      {err || tr("正在加载…")}
      {err && <button className="wskip" disabled={moving} onClick={() => complete(savedTwin ? savedTwin.id : legacyTwin)}>{t("重试", "Retry")}</button>}
    </header></div>;
  if (guide?.editingTwin && !roster(s).some(x=>x.id===guide.editingTwin.id && s))
    return <div className="ltApp welcome setupPage"><header className="wtop">
      {err || (s ? t("分身已被移除。","This twin was removed.") : tr("正在加载…"))}
      <button className="wskip" onClick={()=>progress(5)}>{t("返回分身列表","Back to twins")}</button>
    </header></div>;
  if (guide)
    return (
      <>
        <Setup
          key={guide.editingTwin?.id}
          openModels={!!guide.editingTwin && initialMode === "models:" + guide.editingTwin.id}
          complete={complete}
          {...{
            identity,
            guide,
            moving,
            selections,
            progress,
            common,
            s,
            run,
            sharedRun,
            libraries,
            err,
          }}
          busy={busy || moving}
        />
        {editor}
      </>
    );
  return (
    <div
      inert={!!pendingSpace}
      className={
        "ltApp" +
        (inSettings ? " wbSettings" : inAdmin ? " wbAdminPage" : "") +
        (size !== textSize.normal ? " wbCustomSize" : "")
      }
      style={{ "--workspace-size": `${size}px` }}
    >
      <aside className="wbSidebar">
        <div className="ltNav">
          {inSettings || inAdmin ? (
            <>
              <button
                className="wbReturn"
                disabled={v.locked}
                onClick={() => P(previous.current)}
              >
                <ArrowLeft size={17} />
                {t("返回工作台", "Back to workspace")}
              </button>
              <h2 className="wbCaption">
                {inAdmin
                  ? t("企业管理", "Organization admin")
                  : t("全局设置", "Global settings")}
              </h2>
              {inAdmin && <div className="wbSection">{current.company}</div>}
              {inAdmin ? (
                admin.map(link)
              ) : (
                <>
                  {settings.map(link)}
                  {current && !v.locked && (
                    <>
                      <div className="wbSection">
                        {t("资源管理", "Resources")}
                      </div>
                      {resourcePages.map(link)}
                      <button
                        className="ptReplay"
                        disabled={moving || !!busy}
                        onClick={() => deferGuide ? setDeferGuide(false) : progress(0)}
                      >
                        <Compass size={18} />
                        {t("新手引导", "Getting started")}
                      </button>
                    </>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              <div className="ltBrand">
                <Logo />
                {tr("碰头 AI")}
              </div>
              <SpaceSwitcher
                onAdmin={() => P(13)}
                login={login}
                identity={identity}
              />
              {[6, 7, 9, 0].map(link)}
            </>
          )}
        </div>
        {!v.locked && <TaskInbox state={s} open={openTask} disabled={!!(pendingSpace || moving || draft)} />}
        {resourceSync.migration && !v.locked && !guide && page!==21 && (
          <button className="ltLink" onClick={()=>P(21,"focus")}>{t("换机恢复插件","Restore plugins")}</button>
        )}
        <div className="wbFooter">
          <div className="wbToolsRow">
            <Updater />
            <button
              className="wbCog wbTool"
              aria-pressed={inSettings}
              title={t("设置", "Settings")}
              aria-label={t("设置", "Settings")}
              disabled={v.locked}
              onClick={() => P(inSettings ? previous.current : 5)}
            >
              <Settings size={18} />
            </button>
          </div>
        </div>
      </aside>
      {page === 6 || page === 7 ? (
        <Messages
          key={page}
          identity={identity}
          go={P}
          contacts={page === 7}
          {...{ messageLists, setMessageLists, pairInfo, setPairInfo, chatCache, chatPreferences }}
          createTwin={busy || moving ? null : createTwin}
          initialPeer={initialPeer}
          initialMode={initialMode}
          resetPeer={setPeer}
          modelState={s}
          {...{ drafts, outbox, voices, Voices, twinChats, setTwinChats, history, run }}
        />
      ) : (
        <div
          className={"ltMain" + ([9, 10].includes(page) ? " wbMain" : "")}
          key={page}
        >
          <div className="ltBar">
            <strong>{tabTitle(page)}</strong>
            {page === "pair" && (
              <button onClick={() => P(initialMode === "tasks" ? 9 : 6)}>
                <ArrowLeft size={15} />
                {initialMode === "tasks" ? t("返回待办", "Back to tasks") : t("返回消息", "Back to messages")}
              </button>
            )}
            {page === 9 && (
              <button onClick={() => P(5)}>
                <Building2 size={15} />
                {current.company || current.name}
              </button>
            )}
            {isResource && page !== 1 && (
              <div className="memoryTools">
                {page === 10 && (
                  <button className="noteAdd" disabled={!!busy} onClick={() => saveNote({ shared })}>
                    <Plus size={15}/>{t("手动补充", "Add a note")}
                  </button>
                )}
                <button className="resourceManage" disabled={!!busy}
                  onClick={() => P(page, managing ? "" : "manage")}>
                  {managing ? <><ArrowLeft size={15}/>{tr("返回列表")}</> :
                    <><Settings size={15}/>{{10:t("经验管理","Manage notes"),12:t("技能管理","Manage skills"),11:t("插件管理","Manage plugins")}[page]}</>}
                </button>
              </div>
            )}
            {page === 1 && (
              <div className="memoryTools">
                {initialMode && <button onClick={() => P(1)} disabled={!!busy}>
                  <ArrowLeft size={15}/>{t("返回记忆列表", "Back to memories")}
                </button>}
                {!shared && initialMode === "sources" && (
                  <button className="memoryManage" disabled={!!busy} onClick={() => P(1, "twin")}>
                    <Settings size={15}/>{t("分身设置", "Twin settings")}
                  </button>
                )}
                {initialMode !== "sources" && (
                  <button className="memorySources" onClick={() => P(2)} disabled={!!busy}>
                    {initialMode ? <><PlugZap size={15}/>{tr("记忆来源")}</> : <><Settings size={15}/>{t("记忆设置", "Memory settings")}</>}
                  </button>
                )}
              </div>
            )}
            {s && page === 1 && initialMode === "sources" && !shared && (
              <div className="ltRow">
                <small>
                  {busy
                    ? busy === "ask"
                      ? tr("正在回答…")
                      : busy === "portrait"
                        ? tr("正在生成…")
                        : tr("处理中…")
                    : s.paused
                      ? tr("索引已暂停")
                      : s.remaining
                        ? tr("正在索引")
                        : tr("检查于 ") + stamp(s.checked)}
                </small>
                <button
                  title={tr("立即检查新增")}
                  aria-label={tr("立即检查新增")}
                  disabled={!!busy || s.paused}
                  onClick={() => run("sync")}
                >
                  <RefreshCw size={16} />
                </button>
                <button
                  disabled={!!busy}
                  onClick={() => run("pause", { paused: !s.paused })}
                >
                  {s.paused ? <Play size={15} /> : <Pause size={15} />}
                  {s.paused ? tr("恢复索引") : tr("暂停索引")}
                </button>
              </div>
            )}
          </div>
          <div className="ltBody">
            {page === 9 ? (
              <Workbench replyTodos={replyTodos}
                {...{
                  matchTarget,
                  identity,
                  state: s,
                  go: P,
                  openChat,
                  saveNote,
                  run,
                  busy,
                  err,
                  setNotice,
                }}
              />
            ) : isResource ? (
              <>
                <SpaceTabs
                  page={page}
                  v={v}
                  shared={shared}
                  select={selectSpace}
                  disabled={!!busy || moving || !!pendingSpace}
                  pending={pendingSpace}
                  focusOnMount={!!v.destination}
                />
                {switchError && <div className="ltWarn" role="alert">{switchError}</div>}
                <section
                  key={shared ? "shared" : v.space}
                  id="spaceResources"
                  role="tabpanel"
                  aria-busy={!!pendingSpace}
                  aria-labelledby={companyTabs ? "selectedSpace selectedCompany" : "selectedSpace"}
                >
                  {!pendingSpace && shared && managing && (page !== 1 || initialMode === "sources") && (
                    <>
                      <SettingsBanner scene={{1: "memory", 10: "notes", 12: "skills", 11: "tools"}[page]}>
                        <h2>{t("共享空间", "Shared space")}</h2>
                        <p className="libNotice">
                          <ShieldCheck size={16} />
                          {t(
                            "仅本人可跨空间使用。带出企业资料需管理员审批。",
                            "Only you can use this across spaces. Organization exports require admin approval.",
                          )}
                        </p>
                      </SettingsBanner>
                      {page !== 12 && (
                        <div className="libraryControls">
                          {page === 11 && <ReceiveCopies
                            kind="tool"
                            refresh={() => {
                              revisionUp((x) => x + 1);
                              sharedRun("status");
                            }}
                          />}
                          {common && (page === 1 || page === 10) && (
                            <div className="ltRow libSync">
                              <span>
                                {common.paused
                                  ? tr("索引已暂停")
                                  : common.total + t(" 组共享问答", " shared exchanges")}
                              </span>
                              <button
                                className="ltLink"
                                disabled={!!busy}
                                onClick={() =>
                                  sharedRun("pause", { paused: !common.paused })
                                }
                              >
                                {common.paused ? tr("恢复索引") : tr("暂停索引")}
                              </button>
                            </div>
                          )}
                          {page === 10 && common && (
                            <details className="ptSpaceModel">
                              <summary>
                                {t("共享经验提炼模型", "Shared extraction model")} ·{" "}
                                {common.model}
                              </summary>
                              <ModelChoice
                                key={common.defaultConnection}
                                state={common}
                                run={sharedRun}
                                busy={busy}
                                library
                              />
                            </details>
                          )}
                        </div>
                      )}
                    </>
                  )}
                  {!pendingSpace && err && <div className="ltWarn">{err}</div>}
                  {pendingSpace ? <p role="status">{tr("正在加载…")}</p> :
                  <div className="libraryContent" key={revision + "/" + (page === 12 ? initialMode : "")}>
                    {resourceContent()}
                  </div>}
                </section>
              </>
            ) : inAdmin ? (
              <div className="ptAdmin">
                {page === 13 ? (
                  <>
                    <div className="acHero">
                      <Building2 size={28} />
                      <div>
                        <small>{t("当前企业", "Current organization")}</small>
                        <h2>{current.company}</h2>
                        <p>
                          {current.name} · {t("管理员", "Administrator")}
                        </p>
                      </div>
                    </div>
                    <section className="ltCard">
                      <h3>{t("成员与权限", "Membership & access")}</h3>
                      <p className="ltHint">
                        {t(
                          "管理员可以邀请或移除成员、撤销邀请及审核技能带出申请。普通成员可查看通讯录，在技能库提交申请。",
                          "Admins manage invitations, remove members and review skill exports. Members can browse contacts and request skill exports.",
                        )}
                      </p>
                      <button className="btn" onClick={() => P(14)}>
                        {t("管理成员", "Manage members")}
                        <ChevronRight size={14} />
                      </button>
                    </section>
                    <section className="ltCard">
                      <h3>
                        {t("技能带出申请", "Skill export requests")} ·{" "}
                        {v.skillPending || 0}
                      </h3>
                      <p className="ltHint">
                        {t(
                          "审批通过后，申请人可将该版本复制到个人空间。",
                          "After approval, the applicant can copy that version to their personal space.",
                        )}
                      </p>
                      <button className="btn" onClick={() => P(12, "requests")}>
                        {t("前往审核", "Review requests")}
                        <ChevronRight size={14} />
                      </button>
                    </section>
                  </>
                ) : page === 14 ? (
                  <AccountCenter identity={identity} membersOnly />
                ) : (
                  <>
                    <section className="ltCard">
                      <Procurement en={locale==="en-US"} send={async params=>(await api("team",{action:"accounts",command:"purchaseRules",space:v.space,...params})).result}/>
                      <h3>{t("空间数据边界", "Space boundaries")}</h3>
                      <p className="ltHint">
                        {t(
                          "成员的分身和记忆按空间独立保存。模型连接可由本人在本机跨空间使用，连接不会授予其他成员访问记忆的权限。",
                          "Twins and memories belong to one space. Reusing a model connection on this device does not grant anyone access to memories.",
                        )}
                      </p>
                    </section>
                    <section className="ltCard">
                      <h3>{t("企业资料带出审批", "Enterprise export reviews")}</h3>
                      <p className="ltHint">
                        {t(
                          "将记忆、经验、技能或插件带到本人共享库需管理员审核。请核对接收账号和全部内容，包括技能脚本、引用资料与附件。",
                          "Exports of memories, notes, skills or plugins require review. Check the recipient and all content, including scripts, references and attachments.",
                        )}
                      </p>
                      <button
                        className="btn primary"
                        onClick={() => P(12, "requests")}
                      >
                        {t("查看企业审核", "Open team review")}
                      </button>
                    </section>
                  </>
                )}
              </div>
            ) : page === 21 ? (
              <ResourceSync sync={resourceSync} focus={initialMode === "focus"} space={v.space} current={current} />
            ) : page === 16 ? (
              <DevicePreferences size={size} onSizeChange={changeTextSize} />
            ) : page === 5 ? (
              <AccountCenter
                key={initialMode}
                initialMode={initialMode}
                identity={identity}
              />
            ) : (
              <>
                {err && (
                  <div className="ltWarn">
                    <AlertCircle size={16} />
                    {err}
                  </div>
                )}
                {!s && !err && <p>{tr("正在连接本地索引…")}</p>}
                {s && (
                  <>
                    {page === 0 ? (
                      <TwinPanel dashboard={initialMode === "dashboard"} space={v.space} offline={history.offline}
                        {...{messageLists,chatCache,openChat,openTwinChat}}
                        create={createTwin}
                        edit={(editTwin) => progress(0, { editTwin, shared: false })}
                        state={s}
                        busy={busy || moving}
                        {...{ run, err }}
                        tab={P}
                      />
                    ) : page === "pair" && (
                      <>
                        <SettingsBanner scene="pair">
                          <h2>{t("专用连接", "Dedicated connection")}</h2>
                          <p>{t(
                            "仅用于当前空间的双人专用中继、局域网或 Tailscale 连接。日常协作可直接使用单聊或群聊。",
                            "Use a dedicated relay, LAN or Tailscale for two devices in this space. Regular chats need no pairing.",
                          )}</p>
                        </SettingsBanner>
                        <Team openPair={()=>openChat({paired:true})} profile={current} state={s}
                          pairPages={chatCache.pairs} {...{ run, busy }} />
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
      {draft && (
        <NoteEditor
          state={s}
          draft={draft}
          close={() => saveNote(null)}
          saved={async () => {
            if (draft.finish) {
              try {
                await api("team", { action: "done", ...draft.finish });
              } catch (e) {
                E(
                  t(
                    "经验已保存，项目尚未结束。",
                    "Note saved, project still pending.",
                  ) + e.message,
                );
                saveNote(null);
                return;
              }
            }
            saveNote(null);
            revisionUp((x) => x + 1);
            if (page !== 10) P(10);
          }}
        />
      )}
    </div>
  );
}
