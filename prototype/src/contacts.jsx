import {
  ArrowLeft,
  Bot,
  ChevronRight,
  ContactRound,
  Network,
  Orbit,
  MessageCircle,
  Plus,
  UserPlus,
  Users,
} from "lucide-react";
import { tr } from "./language";
import { t } from "./workbench";
import { displayTwin } from "./twins";

export function Avatar({ name = "", group = false, big = false }) {
  const colors = ["#008774", "#5c71c5", "#b56840", "#4d85af", "#7764bd", "#368875"];
  return (
    <span
      className={"imAvatar" + (big ? " big" : "")}
      style={{
        background: group
          ? "#13877c"
          : name.includes(" · AI")
            ? "#7361c5"
            : colors[(name.codePointAt(0) || 0) % colors.length],
      }}
    >
      {group ? (
        <Users size={big ? 30 : 20} />
      ) : name.includes(" · AI") ? (
        <Bot size={big ? 30 : 20} />
      ) : (
        Array.from(name).slice(-2).join("")
      )}
    </span>
  );
}

export function FriendRequests({ incoming = [], outgoing = [], busy, reply }) {
  return (
    <>
      {!!incoming.length && (
        <div className="friendRequests">
          <b>
            {t("收到的申请", "Received")} · {incoming.length}
          </b>
          <small>
            {t(
              "邮箱已验证，同意前请确认对方身份。",
              "Email verified. Confirm who sent the request before accepting.",
            )}
          </small>
          {incoming.map((r) => (
            <div className="imRow" key={r.id}>
              <Avatar name={r.name} />
              <div className="imGrow">
                <b>{r.name}</b>
                {r.company && (
                  <small>
                    {r.company} · {t("工作身份", "Work account")}
                  </small>
                )}
                <small>{r.email}</small>
              </div>
              <button disabled={busy} className="imSub" onClick={() => reply(r.id, "decline")}>
                {t("拒绝", "Decline")}
              </button>
              <button disabled={busy} className="btn primary" onClick={() => reply(r.id, "accept")}>
                {t("同意", "Accept")}
              </button>
            </div>
          ))}
        </div>
      )}
      {!!outgoing.length && (
        <div className="friendRequests">
          <b>
            {t("等待对方同意", "Sent requests")} · {outgoing.length}
          </b>
          {outgoing.map((r) => (
            <div className="imRow" key={r.id}>
              <div className="imGrow">{r.email}</div>
              <button className="imSub" disabled={busy} onClick={() => reply(r.id, "cancel")}>
                {t("撤回", "Withdraw")}
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function TwinRows({ twins, current, openTwin, twinList, defaultId }) {
  if (!twins.length) return null;
  return (
    <div className="imTwinRows" ref={twinList}>
      {twins.map((x) => (
        <button key={x.id} aria-pressed={current === x.id} onClick={() => openTwin(x.id)}>
          <span className="imAvatar imTwinAvatar">
            <Bot size={19} />
          </span>
          <b className="imGrow">{displayTwin(x)}</b>
          {defaultId === x.id && <small>{t("默认", "Default")}</small>}
        </button>
      ))}
    </div>
  );
}

export function buildDirectory({
  work,
  people,
  rooms,
  twins,
  listReady,
  pending,
  category,
  query,
  match,
}) {
  const groups = work ? rooms.filter((x) => x.grouped) : [];
  const categories = [];

  const outside = people.filter((x) => x.external).length;
  categories.push({
    id: "people",
    icon: work ? Network : ContactRound,
    title: !work ? t("个人好友", "Friends") : t("企业同事", "Colleagues"),
    count: listReady ? people.length - (work ? outside : 0) : null,
    empty: work ? t("暂无企业同事", "No colleagues yet") : t("暂无个人好友", "No friends yet"),
  });
  if (work)
    categories.push({
      id: "external",
      icon: Orbit,
      title: t("外部好友", "External friends"),
      count: listReady ? outside : null,
      empty: t("暂无外部好友", "No external friends yet"),
    });
  categories.push({
    id: "requests",
    icon: UserPlus,
    title: t("新的联系人", "New contacts"),
    pending,
    empty: t("暂无好友申请", "No pending requests"),
  });
  if (work)
    categories.push({
      id: "groups",
      icon: Users,
      title: t("我的群组", "My groups"),
      count: listReady ? groups.length : null,
      empty: tr("暂无群聊"),
    });
  if (twins)
    categories.push({
      id: "twins",
      icon: Bot,
      title: tr("我的分身"),
      count: twins.length,
      empty: t("暂无分身", "No twins yet"),
    });

  const selected = query.trim()
    ? { id: "search", title: t("搜索结果", "Search results"), empty: tr("没有搜索结果") }
    : categories.find((x) => x.id === category) || categories[0];
  const searching = selected.id === "search";
  return {
    categories,
    selected,
    searching,
    people: searching
      ? people.filter(
          (x) => match(x.name, query) || match(x.email, query) || match(x.company, query),
        )
      : people.filter((x) => !work || !!x.external === (selected.id === "external")),
    groups: searching ? groups.filter((x) => match(x.title, query)) : groups,
    twins: searching ? (twins || []).filter((x) => match(displayTwin(x), query)) : twins || [],
  };
}

export function ContactNav({ categories, active, showCategory, me, canManage, go, switcher }) {
  return (
    <nav className="imContactTabs" aria-label={tr("通讯录")}>
      {me.company && (
        <div className="imCompany">
          <Avatar name={Array.from(me.company)[0]} />
          <b className="imGrow" title={me.company}>
            {me.company}
          </b>
          {canManage && (
            <button title={t("成员与邀请", "Members & invites")} onClick={() => go(14)}>
              {tr("管理")}
            </button>
          )}
        </div>
      )}
      {categories.map(({ id, title, icon: Icon, count, pending }) => (
        <button
          key={id}
          className="imCategory"
          data-category={id}
          aria-pressed={active === id}
          onClick={() => showCategory(id)}
        >
          <Icon size={19} />
          <span className="imGrow">{title}</span>
          {count != null && <small>{count}</small>}
          {!!pending && <strong>{pending}</strong>}
        </button>
      ))}
      {switcher && <TwinRows {...switcher} />}
    </nav>
  );
}

function details(person, me) {
  const internal = me.tenant && !person.external;
  const role = internal
    ? person.role === "owner"
      ? tr("管理员")
      : tr("成员")
    : person.external
      ? t("外部好友", "External friend")
      : tr("个人联系人");
  return [
    [t("所属企业", "Organization"), internal ? me.company : person.company],
    [t("身份", "Role"), role],
    [t("邮箱", "Email"), person.email],
  ].filter(([, value]) => value);
}

function ContactProfile({ contact, me, make, busy }) {
  return (
    <section className="imProfile">
      <div className="imRow">
        <Avatar name={contact.name} big />
        <h2>{contact.name}</h2>
      </div>
      <dl>
        {details(contact, me).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <button className="btn primary" disabled={busy} onClick={() => make([contact.id], "")}>
        <MessageCircle size={16} />
        {tr("发消息")}
      </button>
    </section>
  );
}

export function ContactPane({
  directory,
  contact,
  listReady,
  me,
  busy,
  addFriend,
  addFriendLabel,
  requests,
  reply,
  dialogOpen,
  defaultId,
  createTwin,
  openTwin,
  openGroup,
  make,
  select,
  back,
}) {
  const { selected, searching, people, groups, twins } = directory;
  const { id, title } = selected;
  const showPeople = searching || id === "people" || id === "external";
  const showTwins = searching || id === "twins";
  const showGroups = searching || id === "groups";
  const inbox = id === "requests";
  const ready = inbox ? requests.loaded : listReady || id === "twins";
  const empty = !(
    (showPeople && people.length) ||
    (showTwins && twins.length) ||
    (showGroups && groups.length) ||
    (inbox && (requests.incoming?.length || requests.outgoing?.length))
  );
  return (
    <>
      <header className="imContactHeader">
        <button
          className={contact ? "imIcon" : "imIcon imBack"}
          aria-label={tr("返回")}
          onClick={() => (contact ? select("") : back())}
        >
          <ArrowLeft size={17} />
        </button>
        <h3 className="imGrow">{contact ? t("联系人详情", "Contact details") : title}</h3>
        {!contact && (showPeople || inbox) && (
          <button className="imDirectoryAction friendEntry" onClick={addFriend} disabled={busy}>
            <UserPlus size={16} />
            {addFriendLabel}
          </button>
        )}
        {!contact && id === "twins" && (
          <button className="imDirectoryAction" onClick={createTwin} disabled={busy || !createTwin}>
            <Plus size={16} />
            {t("添加分身", "Add twin")}
          </button>
        )}
      </header>
      {contact && <ContactProfile {...{ contact, me, make, busy }} />}
      <div key={id} hidden={!!contact} className="imDirectoryBody">
        {inbox && !dialogOpen && (
          <FriendRequests
            incoming={requests.incoming}
            outgoing={requests.outgoing}
            busy={busy}
            reply={reply}
          />
        )}
        {showPeople && (
          <div className="imRows">
            {people.map((x) => (
              <div className="imContactRow" key={x.id}>
                <button className="imContactChat" title={tr("发消息")} onClick={() => make([x.id], "")}>
                  <Avatar name={x.name} />
                  <div className="imGrow">
                    <div className="imRow">
                      <b>{x.name}</b>
                    </div>
                    <div className="imContactMeta">
                      {details(x, me).map(([key, value]) => (
                        <span key={key}>{value}</span>
                      ))}
                    </div>
                  </div>
                  <MessageCircle size={16} />
                </button>
                <button className="imContactInfo" onClick={() => select(x.id)}
                  title={t("查看资料", "View profile")}
                  aria-label={t("查看" + x.name + "的资料", "View profile for " + x.name)}>
                  <ContactRound size={17} />
                </button>
              </div>
            ))}
          </div>
        )}
        {showGroups && groups.length > 0 && (
          <div className="imRows">
            {groups.map((x) => (
              <button key={x.id} onClick={() => openGroup(x.id)}>
                <Avatar group />
                <div className="imGrow">
                  <div className="imRow">
                    <b>{x.title}</b>
                  </div>
                  {x.size != null && <small>{t(x.size + " 人", x.size + " members")}</small>}
                </div>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        )}
        {showTwins && <TwinRows {...{ twins, openTwin, defaultId }} />}
        {empty && (
          <div className="imDirectoryEmpty">
            <p>{!ready ? tr("正在同步…") : selected.empty}</p>
          </div>
        )}
      </div>
    </>
  );
}
