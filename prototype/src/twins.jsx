import { useEffect, useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  Plus,
  ChartColumn,
  Pencil,
  Ellipsis,
  Bot,
  Cpu,
  MessageCircle,
  Trash2,
  Database,
  BookOpen,
  Check,
} from "lucide-react";
import { api, driverState, label } from "./drivers";
import { appName } from "./clientModels";
import { t, Modal } from "./workbench";
import { tr } from "./language";
import { limitOf, TwinStats } from "./twinStats";

const base = {
  id: "default",
  rev: "initial",
  name: "工作分身",
  role: "",
  style: "",
  mode: "shared",
  sources: [],
  notes: "",
};
export const roster = (s) => s?.twins?.items || [base];
export const currentTwin = (s) =>
  roster(s).find((p) => p.id === s?.twins?.active) || roster(s)[0];
export const refTwin = (x) => ({ id: x.id, rev: x.rev });
export const displayTwin = (x) =>
  x.name === "工作分身" ? t("工作分身", "Work twin") : x.name;
const modeName = (x) =>
  x.mode === "private"
    ? t("独立记忆", "Private memory")
    : t("共享空间记忆", "Shared memory");
export function VoicePicker({
  state,
  value,
  set,
  allowHuman = true,
  disabled,
  label = tr("发言身份"),
}) {
  const active = currentTwin(state);
  const choices = active ? [active, ...roster(state).filter(x => x.id !== active.id)] : [];
  return (
    <select
      className="twVoice"
      disabled={disabled || !choices.length}
      value={value}
      aria-label={label}
      onChange={(e) => set(e.target.value)}
    >
      {allowHuman && <option value="">{tr("我本人")}</option>}
      {!allowHuman && !value && choices.length > 0 && (
        <option value="" disabled>{t("请选择分身", "Choose a twin")}</option>
      )}
      {!allowHuman && !choices.length && <option value="">{t("请先创建分身", "Create a twin first")}</option>}
      {choices.map((x) => (
        <option key={x.id} value={x.id}>
          AI · {displayTwin(x)}
        </option>
      ))}
    </select>
  );
}

export function DiscoverSwitch({enabled, disabled, change}) {
  const title = t("允许陌生人找到我","Let strangers find me");
  return <button type="button" className="helperSwitch" role="switch" aria-checked={!!enabled}
    aria-label={title} title={t("分身模型根据职责和已授权的资料提炼领域，可能消耗模型额度。仅公开名称和领域，关闭后停止新的陌生人匹配。","The twin’s model derives expertise from its role and authorized resources. Model usage may apply. Only name and expertise are public. Turn off to stop new matches.")}
    disabled={disabled} onClick={() => change(!enabled)}><span/>{title}</button>;
}

export function PublicTopics({name, auto}) {
  return <div className="publicTopics">
    <small>{t("陌生人可按「"+name+"」和公开领域找到此分身。",
      "Strangers can find this twin by its name “"+name+"” and public expertise.")}</small>
    {auto && <small>{t("自动提炼","Detected expertise")} · {auto.join("、") || t("暂无标签，提炼需要一些时间","No fields detected")}</small>}
  </div>;
}

export function publishTwin(space,twin,enable) {
  return api("team",{action:"accounts",command:"im_helper_set",space,
    confirmed:true,twin:refTwin(twin),enable});
}

function DeleteTwin({ value, busy, run, err, close, withdraw }) {
  const [error,fail] = useState("");
  const [waiting,wait] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (busy || waiting) return;
    wait(true);
    try {
      await withdraw(value);
      if (await run("twin", {action:"delete",ref:refTwin(value)})) close();
    } catch(e) { fail(e.message); }
    finally { wait(false); }
  }
  return (
    <Modal
      title={t("删除分身", "Delete twin")}
      close={() => close()}
      busy={!!busy}
    >
      <form className="twEdit" onSubmit={submit}>
        {error && <p className="ltWarn">{error}</p>}
        <strong>{t(`确定删除「${displayTwin(value)}」吗？`, `Delete “${displayTwin(value)}”?`)}</strong>
        <p>{t(
          "删除后会移除该分身的独立记忆和手动上传的技能，并撤回合并摘要。如有专属项目，请先解除关联。",
          "This removes the twin’s private memories and uploaded skills and withdraws merged summaries. Detach any exclusive projects first.",
        )}</p>
        <p className="twKeepHistory">
          <MessageCircle size={16} aria-hidden="true" />
          {t(
            "你和该分身的聊天记录会保留，仍可在「消息」中查看。",
            "Your chat history with this twin will remain available in Messages.",
          )}
        </p>
        {err && (
          <p role="alert" className="ltWarn">
            {tr(err)}
          </p>
        )}
        <footer>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            disabled={!!busy}
            className="btn"
            onClick={() => close()}
          >
            {tr("取消")}
          </button>
          <button className="btn primary" disabled={!!busy}>
            {t("确认删除", "Confirm deletion")}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function TwinHeading({ twin, index, primary }) {
  return (
    <span className="twCardHead">
      <span className={"twIcon twIcon" + (index % 4)}>
        <Bot size={22} />
      </span>
      <b>{displayTwin(twin)}</b>
      {twin.id === primary.id && (
        <span className="twBadge">
          <Check size={13} />
          {t("默认", "Default")}
        </span>
      )}
    </span>
  );
}

function TwinDetails({ state, twin, primary, busy, edit, close, err }) {
  const empty = t("未设置", "Not set");
  const uploaded = state.mind?.uploaded?.[twin.id];
  return (
    <Modal title={t("分身详情", "Twin details")} close={close} busy={!!busy}>
      <div className="twDetails">
        <div className="twDetailHead">
          <TwinHeading twin={twin} index={roster(state).indexOf(twin)} primary={primary} />
          <button className="btn primary twStartEdit" disabled={!!busy}
            onClick={() => edit(refTwin(twin))}>
            <Pencil size={15} />{t("编辑", "Edit")}
          </button>
        </div>
        {err && <p className="ltWarn" role="alert">{tr(err)}</p>}
        <dl>
          <dt>{t("职责/擅长领域", "Role / Expertise")}</dt>
          <dd>{twin.role || empty}</dd>
          <dt>{t("表达风格", "Style")}</dt>
          <dd>{twin.style || empty}</dd>
          <dt>{t("每日回复上限","Daily reply limit")}</dt>
          <dd>{limitOf(twin) ? t(limitOf(twin)+" 条",limitOf(twin)+" replies") : t("已暂停","Paused")}</dd>
        </dl>
        <dl>
          <dt>{t("首选模型", "Primary model")}</dt>
          <dd>
            {!twin.connection && t("跟随空间 · ", "Space default · ")}
            {label(driverState(state, twin))}
          </dd>
          {!!twin.fallbacks?.length && <>
            <dt>{t("备用模型", "Backup models")}</dt>
            <dd>{twin.fallbacks.map((connection) => (
              <div key={connection}>{label(driverState(state, { connection }))}</div>
            ))}</dd>
          </>}
          <dt>{t("记忆范围", "Memory")}</dt>
          <dd>{modeName(twin)}</dd>
          <dt>{t("导入来源", "Import sources")}</dt>
          <dd>{twin.imports?.length ? twin.imports.map(({ tool, shared }) => (
            <div key={tool}>
              {appName(tool)} · {shared ? t("共享库", "Shared library") : t("当前空间", "Current space")}
            </div>
          )) : t("暂无导入记录", "No imports recorded")}</dd>
          {!!uploaded && <>
            <dt>{t("上传记忆", "Uploaded memories")}</dt>
            <dd>{uploaded}</dd>
          </>}
          {!!twin.sharedSkills?.length && <>
            <dt>{t("已选技能", "Selected skills")}</dt>
            <dd>{twin.sharedSkills.map((skill) => skill.name).join(t("、", ", "))}</dd>
          </>}
          {!!twin.manualPlugins?.length && <>
            <dt>{t("手动添加的插件", "Added plugins")}</dt>
            <dd>{twin.manualPlugins.map((plugin) => (
              <div key={plugin.id}>{plugin.server}{plugin.tool && " · " + plugin.tool}</div>
            ))}</dd>
          </>}
        </dl>
      </div>
    </Modal>
  );
}

function TwinMenu({ anchor, close, children }) {
  const panel = useRef(null);
  useLayoutEffect(() => {
    const menu = panel.current;
    function position() {
      const rect = anchor.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) return close();
      const below = window.innerHeight - rect.bottom - 14;
      const above = rect.top - 14;
      const up = below < menu.scrollHeight && above > below;
      menu.style.maxHeight = Math.max(0, up ? above : below) + "px";
      menu.style.top = (up ? rect.top - menu.offsetHeight - 6 : rect.bottom + 6) + "px";
      menu.style.left = Math.max(8, rect.right - menu.offsetWidth) + "px";
    }
    function outside(e) {
      if (!menu.contains(e.target) && !anchor.contains(e.target)) close();
    }
    position();
    menu.querySelector("button")?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    document.addEventListener("scroll", position, true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", position, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [anchor, close]);
  function navigate(event) {
    const items = [...panel.current.querySelectorAll("button")];
    const index = items.indexOf(event.target);
    const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: items.length - 1 }[event.key];
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      anchor.focus({ preventScroll: true });
      close();
    } else if (typeof next === "number") {
      event.preventDefault();
      items[(next + items.length) % items.length].focus();
    }
  }
  return (
    <div className="wbSpaceMenu twManageActions" ref={panel} role="menu" id="twin-actions"
      aria-label={anchor.getAttribute("aria-label")} onKeyDown={navigate}>
      {children}
    </div>
  );
}

export function TwinPanel({ dashboard, space, state: s, run, busy, err, create, edit, messageLists, chatCache, openChat, openTwinChat, offline }) {
  const [stats, showStats] = useState(!!dashboard);
  const [cards,setCards] = useState(null);
  const [profile,setProfile] = useState(null);
  const [pending,setPending] = useState(null);
  const [loading,setLoading] = useState(true);
  const [problem,fail] = useState("");
  const [retry,reload] = useState(0);
  useEffect(() => {
    let live=true;
    setLoading(true);
    api("team",{action:"accounts",command:"im_helper_list",space})
      .then(({result}) => { if(live) setCards(Object.fromEntries(result.items.map(c=>[c.twin,c]))); })
      .catch(e=>{ if(live) fail(e.message); })
      .finally(()=>{ if(live) setLoading(false); });
    return ()=>{live=false;};
  },[space,retry]);
  async function change(twin,enabled) {
    setPending({id:twin.id,enabled});
    fail("");
    try {
      const {result}=await publishTwin(space,twin,enabled);
      setCards(prev=>({...prev,[twin.id]:enabled ? {name:twin.name,auto:result.auto} : null}));
    } catch(e) { fail(e.message); }
    finally {setPending(null);}
  }
  function closeProfile() {
    fail("");
    setProfile(null);
  }
  async function withdraw(twin) {
    if (!cards || cards[twin.id]) await publishTwin(space,twin,false);
    setCards(prev=>({...prev,[twin.id]:null}));
  }
  const [menu, setMenu] = useState(null);
  const primary = currentTwin(s);
  const active = roster(s).find((x) => x.id === menu?.id);
  const close = useCallback(() => setMenu(null), []);
  return (
    <>
      <div className="twHeader">
        <h2>
          {t("我的分身", "My twins")} <small>{roster(s).length}</small>
        </h2>
        <button className="btn twDashboard" disabled={!!busy} aria-haspopup="dialog" onClick={()=>showStats(true)}>
          <ChartColumn size={16} />{t("统计看板","Dashboard")}
        </button>
        <button className="btn primary twCreate" disabled={!!busy} onClick={create}>
          <Plus size={16} />
          {t("创建分身", "Create twin")}
        </button>
      </div>
      {stats && <TwinStats key={space} twins={roster(s)} close={()=>showStats(false)}
        {...{space,run,busy,err,messageLists,chatCache,openChat,openTwinChat,offline}}/>}
      {!primary ? (
        <div className="wbEmpty twEmpty">
          <Bot size={36} />
          <h3>{t("当前空间还没有分身", "No twins in this space yet")}</h3>
          <p>{t("需要时，点击「创建分身」即可添加。", "Select Create twin whenever you need one.")}</p>
        </div>
      ) : (
        <p className="ltHint">{t(
          "点击卡片查看详情，点击「…」可编辑或删除分身。在通讯录中选择分身即可聊天。",
          "Click a card for details or use the … menu to edit or delete a twin. Select a twin in Contacts to chat.",
        )}</p>
      )}
      {problem && !profile && <button className="ltLink" onClick={()=>{fail("");reload(n=>n+1)}}>{problem} · {t("刷新状态","Refresh status")}</button>}
      {profile && <Modal title={displayTwin(profile)+" · "+t("公开资料","Profile")} close={closeProfile}>
        {cards?.[profile.id]
          ? <PublicTopics auto={cards[profile.id].auto} name={cards[profile.id].name}/>
          : <p>{t("该分身已关闭陌生人匹配。","Discovery is off for this twin.")}</p>}
        {problem && <p className="ltWarn">{problem}</p>}
        <footer><button className="btn" onClick={closeProfile}>{t("关闭","Close")}</button></footer>
      </Modal>}
      <div className="twRoster">
        {roster(s).map((x, i) => {
          const model = driverState(s, x);
          const expanded = menu?.id === x.id && !!menu.anchor;
          return (
            <article className="twCard" key={x.id}>
              <button className="twOpen" aria-haspopup="dialog" disabled={!!busy}
                onClick={() => setMenu({ id: x.id, details: true })}>
                <TwinHeading twin={x} index={i} primary={primary} />
                <span className="twRole">
                  {x.role || t("尚未设置职责/擅长领域", "No role or expertise set")}
                </span>
                <span className="twMeta">
                  <Cpu size={15} />
                  {model.model || t("连接不可用", "Connection unavailable")}
                </span>
                <span className="twMeta">
                  {x.mode === "private" ? <BookOpen size={15} /> : <Database size={15} />}
                  {modeName(x)}
                </span>
              </button>
              <div className="twDiscovery">
                <DiscoverSwitch enabled={pending?.id === x.id ? pending.enabled : !!cards?.[x.id]}
                  disabled={!cards || loading || !!busy || !!pending} change={on=>change(x,on)} />
                {cards?.[x.id] && <button className="ltLink" disabled={!!pending || !!busy || loading}
                  onClick={()=>{fail("");setProfile(x);reload(n=>n+1)}}>{t("公开资料","Profile")}</button>}
              </div>
              <footer>
                <button
                  className="twManage"
                  aria-label={t("管理分身", "Manage twin") + " · " + displayTwin(x)}
                  aria-haspopup="menu"
                  aria-expanded={expanded}
                  aria-controls={expanded ? "twin-actions" : undefined}
                  disabled={!!busy || pending?.id === x.id}
                  onClick={(event) => setMenu(expanded ? null : { id: x.id, anchor: event.currentTarget })}
                >
                  <Ellipsis size={19} />
                </button>
              </footer>
            </article>
          );
        })}
      </div>
      {active && (menu.details ? (
        <TwinDetails state={s} twin={active} {...{ primary, busy, edit, close, err }} />
      ) : menu.remove ? (
        <DeleteTwin withdraw={withdraw} value={active} {...{ busy, run, err, close }} />
      ) : (
        <TwinMenu anchor={menu.anchor} close={close}>
          <button role="menuitem" tabIndex={-1} disabled={!!busy}
            onClick={() => { close(); edit(refTwin(active)); }}>
            <Pencil size={16} />{t("编辑", "Edit")}
          </button>
          {primary.id !== active.id && (
            <button role="menuitem" tabIndex={-1} className="twActivate" disabled={!!busy} onClick={() => {
              close();
              run("twin", { action: "activate", ref: refTwin(active) });
            }}>
              <Check size={16} />{t("设为默认", "Set as default")}
            </button>
          )}
          <button role="menuitem" tabIndex={-1} className="twRemove" disabled={!!busy}
            aria-haspopup="dialog" onClick={() => setMenu({ id: active.id, remove: true })}>
            <Trash2 size={16} />{t("删除", "Delete")}
          </button>
        </TwinMenu>
      ))}
    </>
  );
}
