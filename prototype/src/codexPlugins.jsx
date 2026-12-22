import { useState } from "react";
import { Plug, Puzzle } from "lucide-react";
import { t } from "./workbench";
import { SelectAll } from "./selectAll";
import { pluginKey } from "./connectorInfo";

export function codexRows(listing, grants) {
  const rows = [];
  const native = [...(listing.native || [])].sort(
    (a, b) => Number(b.enabled === true) - Number(a.enabled === true),
  );
  for (const plugin of native) {
    const state = plugin.enabled === false ? "disabled" : "native";
    rows.push({ ...plugin, native: true, state, key: "native:" + plugin.id });
  }
  for (const row of listing.choices) {
    const grant = grants.get(pluginKey(row));
    const changed = grant && row.endpoint && grant.endpoint !== row.endpoint;
    const base = {
      ...row,
      name: row.server,
      registered: row.existing,
      existing: false,
    };
    if (row.disabled || changed) {
      rows.push({ ...base, state: changed ? "changed" : "disabled" });
      continue;
    }
    if (
      grant &&
      !grant.expired &&
      (!row.tool || grant.actions.includes(row.tool))
    ) {
      // A server-level registration expands to the actual authorized operations.
      for (const tool of row.tool ? [row.tool] : grant.actions)
        rows.push({
          ...base,
          key: row.server + "/" + tool,
          tool,
          state: "authorized",
          authorized: true,
        });
    } else {
      rows.push({
        ...base,
        state: grant?.expired
          ? "expired"
          : row.endpoint || grant
            ? "pending"
            : "local",
      });
    }
  }
  return rows;
}

export function canSelect(row) {
  return ["authorized", "pending", "expired"].includes(row.state);
}

export function CodexPlugins({ app = "Codex", rows, selected, change, query, search, busy }) {
  const [filter, setFilter] = useState("all");
  const labels = {
    authorized: t("已授权", "Authorized"),
    pending: t("待授权", "Needs authorization"),
    expired: t("授权已过期", "Expired"),
    changed: t("服务地址已变更", "Endpoint changed"),
    local: t("需单独接入", "Setup needed"),
    native: t("仅识别", "Inventory only"),
    disabled: t("已禁用", "Disabled"),
  };
  const states = Object.keys(labels).filter((state) =>
    rows.some((x) => x.state === state),
  );
  const active = states.includes(filter) ? filter : "all";
  const shown = rows.filter(
    (row) =>
      (active === "all" || active === row.state) &&
      [
        row.name,
        row.id,
        row.server,
        row.tool,
        labels[row.state],
        row.native ? app : "MCP",
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const nativeCount = rows.filter((r) => r.native).length;
  const servers = new Set(rows.filter((r) => !r.native).map((r) => r.server))
    .size;
  const options = shown.filter(canSelect).map((r) => r.key);
  return (
    <>
      <div className="ltRow cxPluginFilters">
        <b>
          {t("原生插件", "Native plugins")} {nativeCount} · MCP {servers}
        </b>
        <input
          type="search"
          value={query}
          onChange={(e) => search(e.target.value)}
          aria-label={t("搜索插件或操作", "Search plugins or actions")}
          placeholder={t("搜索插件或操作", "Search plugins or actions")}
        />
        <select
          aria-label={t("授权状态", "Authorization status")}
          value={active}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">{t("全部状态", "All statuses")}</option>
          {states.map((s) => (
            <option key={s} value={s}>
              {labels[s]}
            </option>
          ))}
        </select>
      </div>
      {!!options.length && (
        <SelectAll
          candidates={options}
          selected={selected}
          change={change}
          busy={busy}
          scope={t("可选操作或服务", "Selectable actions or services")}
        />
      )}
      <div className="sourceChoices cxPluginList">
        {states.map((state) => {
          const items = shown.filter((row) => row.state === state);
          if (!items.length) return null;
          return (
            <section key={state} data-access={state}>
              <h3>
                {labels[state]} · {items.length}
              </h3>
              {items.map((row) => {
                const status = row.native
                  ? row.enabled === true
                    ? t(app + " 已启用", "Enabled in " + app)
                    : row.enabled === false
                      ? t(app + " 已禁用", "Disabled in " + app)
                      : row.cached
                        ? t("仅发现缓存", "Cache only")
                        : t("启用状态未知", "Enablement unknown")
                  : labels[state];
                const detail = row.native
                  ? row.id
                  : [
                      "MCP",
                      row.tool || t("整个服务", "Entire service"),
                      state === "local"
                        ? t(
                            "未提供可直接授权的 HTTPS 地址",
                            "No supported HTTPS endpoint",
                          )
                        : state === "changed"
                          ? t("请在插件管理中核对", "Review in plugin settings")
                          : row.endpoint,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                const Tag = canSelect(row) ? "label" : "div";
                return (
                  <Tag key={row.key} className="cxPluginItem">
                    {canSelect(row) ? (
                      <input
                        type="checkbox"
                        checked={selected.includes(row.key)}
                        disabled={busy}
                        onChange={(e) =>
                          change(
                            e.target.checked
                              ? [...selected, row.key]
                              : selected.filter((k) => k !== row.key),
                          )
                        }
                      />
                    ) : row.native ? (
                      <Puzzle size={17} />
                    ) : (
                      <Plug size={17} />
                    )}
                    <span>
                      <strong>{row.name}</strong>
                      <small>{detail}</small>
                    </span>
                    <small className="cxPluginBadge">{status}</small>
                  </Tag>
                );
              })}
            </section>
          );
        })}
        {!shown.length && (
          <p className="ltHint">
            {t("没有匹配的插件。", "No matching plugins.")}
          </p>
        )}
      </div>
    </>
  );
}
