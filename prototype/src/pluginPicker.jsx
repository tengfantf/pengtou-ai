import { useId, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  Cloud,
  Folder,
  Mail,
  Megaphone,
  Plug,
  Table2,
  Wallet,
} from "lucide-react";
import { connectorInfo, groupPlugins } from "./connectorInfo";
import { SelectAll } from "./selectAll";
import { t } from "./workbench";

const icons = {
  Email: Mail,
  "Cloud drive": Folder,
  "Cloud services": Cloud,
  "Knowledge base": BookOpen,
  Community: Megaphone,
  Spreadsheets: Table2,
  "Weixin Pay": Wallet,
};
const idOf = (row) => row.key ?? row.id;
const available = (row) => !row.existing && !row.disabled;

function PluginRow({
  group,
  entries,
  selected,
  change,
  busy,
  renderEntry,
  access,
  attribution,
  source,
  searching,
}) {
  const { name, summary, icon, cached } = group;
  const Glyph = icons[icon] || Plug;
  const [expanded, expand] = useState(searching);
  const region = useId();
  const managing = !change;
  const canExpand = managing || entries.some((x) => x.tool);
  const keys = entries.filter(available).map(idOf);
  const isChosen = (row) => row.existing || selected.includes(idOf(row));
  const enabled = entries.filter((x) => !x.disabled || x.existing);
  const count = enabled.filter(isChosen).length;
  const all = count > 0 && count === enabled.length;
  const some = count > 0 && !all;
  const imported = entries.filter((x) => x.existing).length;
  function toggle(ids, checked) {
    change(
      checked
        ? [...new Set([...selected, ...ids])]
        : selected.filter((id) => !ids.includes(id)),
    );
  }
  const title = (
    <>
      <span className="mcGlyph">
        {entries[0]?.icon ? <img width={23} height={23} alt="" src={"data:image/png;base64," + entries[0].icon} />
          : <Glyph size={19} aria-hidden="true" />}
      </span>
      <span className="mcPluginText">
        <strong>{name}</strong>
        <small>
          {source && source + " · "}
          {summary}
        </small>
        {attribution?.(entries)}
        {!managing && entries[0]?.service && (
          <small className="mcGood">
            {entries[0].service} · {t("已识别服务商", "Provider detected")}
          </small>
        )}
      </span>
    </>
  );
  const stats =
    !managing && !keys.length
      ? imported
        ? t("已授权", "Authorized")
        : t("已禁用", "Disabled")
      : !canExpand
        ? t("服务", "Service")
        : managing
          ? t(entries.length + " 项", entries.length + " entries")
          : entries.length < group.entries.length
            ? t(
                "匹配 " + count + " / " + enabled.length,
                "Matches " + count + " / " + enabled.length,
              )
            : t(
                "已选 " + count + " / " + enabled.length,
                "Selected " + count + " / " + enabled.length,
              );
  return (
    <section
      className="mcGroup"
      data-selection={all ? "all" : some ? "partial" : "none"}
    >
      <div className="mcPluginBar">
        {managing ? (
          <div className="mcPluginLabel">{title}</div>
        ) : (
          <label className="mcPluginLabel">
            <input
              type="checkbox"
              aria-label={name}
              checked={all}
              ref={(el) => {
                if (el) el.indeterminate = some;
              }}
              disabled={!!busy || !keys.length}
              onChange={(e) => toggle(keys, e.target.checked)}
            />
            {title}
          </label>
        )}
        {access?.(group)}
        <span className="mcPluginStats">
          {stats}
          {!!imported && !!keys.length && (
            <small>{t("含已授权 ", "Incl. authorized ") + imported}</small>
          )}
        </span>
        {canExpand && (
          <button
            type="button"
            className="mcExpand"
            aria-expanded={expanded}
            aria-label={
              (expanded ? t("收起", "Collapse") : t("展开", "Expand")) +
              " " +
              name
            }
            aria-controls={region}
            onClick={() => expand(!expanded)}
          >
            {expanded ? t("收起", "Collapse") : t("展开", "Expand")}
            <ChevronDown size={15} />
          </button>
        )}
      </div>
      {canExpand && (
        <div id={region} hidden={!expanded} className="mcActions">
          {expanded &&
            entries.map((x) =>
              renderEntry ? (
                renderEntry(x)
              ) : (
                <label className="ltChoice" key={idOf(x)}>
                  <input
                    type="checkbox"
                    disabled={!!busy || !available(x)}
                    checked={isChosen(x)}
                    onChange={(e) => toggle([idOf(x)], e.target.checked)}
                  />
                  <span className="mcGrow mcExplanation">
                    <b>{connectorInfo(x)[1]}</b>
                    <small>{x.tool || x.server}</small>
                  </span>
                  <small>
                    {x.authorized || x.existing
                      ? t("已授权", "Authorized")
                      : x.disabled
                        ? t("已禁用", "Disabled")
                        : x.registered
                          ? t("待授权", "Authorization needed")
                          : cached
                            ? t("本机缓存", "Cached")
                            : t("操作", "Action")}
                  </small>
                </label>
              ),
            )}
        </div>
      )}
    </section>
  );
}

// A search narrows both the list and the scope of the two bulk controls.
export function PluginPicker({
  rows,
  selected = [],
  change,
  busy,
  query = "",
  clients,
  renderEntry,
  access,
  attribution,
}) {
  const search = query.trim().toLowerCase();
  const groups = groupPlugins(rows);
  const shown = [];
  const candidates = [];
  for (const group of groups) {
    const entries =
      !search || group.name.toLowerCase().includes(search)
        ? group.entries
        : group.entries.filter((row) =>
            [row.tool, connectorInfo(row)[1]]
              .join(" ")
              .toLowerCase()
              .includes(search),
          );
    if (!entries.length) continue;
    shown.push({ group, entries });
    for (const row of entries) if (available(row)) candidates.push(idOf(row));
  }
  const chosen = groups.filter((g) =>
    g.entries.some((x) => selected.includes(idOf(x))),
  ).length;
  return (
    <>
      {change && (
        <SelectAll
          candidates={candidates}
          selected={selected}
          change={change}
          busy={busy}
          summary={(n, total) =>
            search
              ? t(
                  "搜索结果 · 已选 " + n + " / " + total + " 项",
                  "Matches · " + n + " / " + total + " selected",
                )
              : t(
                  "本次已选 " +
                    chosen +
                    " 个插件 · " +
                    n +
                    " 项" +
                    (rows.every((x) => x.tool) ? "操作" : ""),
                  chosen + " plugins · " + n + " entries selected",
                )
          }
        />
      )}
      <div className="pluginChoices sourceChoices">
        {shown.map(({ group, entries }) => (
          <PluginRow
            key={group.key + search}
            group={group}
            entries={entries}
            selected={selected}
            change={change}
            busy={busy}
            renderEntry={renderEntry}
            access={access}
            attribution={attribution}
            source={clients?.[entries[0].client]}
            searching={!!search}
          />
        ))}
      </div>
      {!shown.length && (
        <p className="ltHint">{t("未找到匹配项", "No matches")}</p>
      )}
    </>
  );
}
