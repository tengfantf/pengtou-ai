import { useEffect, useState } from "react";
import { api } from "./drivers";
import { displayTwin } from "./twins";
import { t } from "./workbench";
import { tr } from "./language";

// The shared store has no twins of its own. Only request the relationships
// recorded by profiles that still belong to this login.
export function useSharedTwins(identity, enabled = true) {
  const { v } = identity;
  const shared = enabled && identity.shared;
  const [rows, setRows] = useState(null);
  const members = JSON.stringify(v.profiles.map((p) => p.id));
  useEffect(() => {
    if (!shared) return;
    let live = true;
    api("team", {
      action: "accounts",
      command: "library_twins",
      space: v.space,
    })
      .then((x) => {
        if (live) setRows(x.result?.items ?? []);
      })
      .catch(() => {
        if (live) setRows(false);
      });
    return () => {
      live = false;
    };
  }, [v.space, shared, members]);
  if (!rows) return rows;
  return rows.flatMap((row) => {
    const p = v.profiles.find((p) => p.id === row.uid);
    if (!p) return [];
    const duplicate =
      p.tenant &&
      v.profiles.some((x) => x.id !== p.id && x.company === p.company);
    const space = p.tenant
      ? (p.company || p.name) + (duplicate ? " · " + p.id.slice(-5) : "")
      : tr("个人空间");
    const twinName = displayTwin(row);
    return [{ ...row, name: space + " / " + twinName, spaceLabel: space, twinName }];
  });
}

export function TwinAttribution({ people, label, fallback, shared = false }) {
  const names = people?.map((p) => (p.uid ? p.name : displayTwin(p)));
  if (label === false && names?.length) {
    return (
      <span className="linkedTwins" title={names.join(t("、", ", "))}>
        {names.map((name, i) => (
          <small className="twinAttribution" key={i} title={name} aria-label={name}>
            {people[i].spaceLabel && <span className="twinSpace">{people[i].spaceLabel} / </span>}
            {people[i].twinName || name}
          </small>
        ))}
        {names.length > 2 && <small className="moreTwins">+{names.length - 2}</small>}
      </span>
    );
  }
  const empty =
    fallback ||
    (shared
      ? t("跨空间共用", "Shared across spaces")
      : t("未关联", "Unassigned"));
  return (
    <small title={names?.join(t("、", ", ")) || empty}
      className={"twinAttribution" + (names?.length ? "" : " unassigned")}>
      {label !== false && <>{label || t("所属分身", "Twin")} ·{" "}</>}
      {names?.length ? names.join(t("、", ", ")) : empty}
    </small>
  );
}

export function MemoryAttribution({ item, state, person }) {
  const twins = state.twins?.items || [];
  if (item.private && person) return <TwinAttribution people={[person]} />;
  const ids = item.merged ? item.contributors : [state.mind?.origins?.[item.sid]];
  return (
    <TwinAttribution
      people={twins.filter((p) => ids?.includes(p.id))}
      fallback={t("待绑定", "Unassigned")}
    />
  );
}

export function SkillAttribution({ row, state, shared, linked, compact }) {
  if (!shared && !state) {
    return <TwinAttribution label={compact ? false : undefined} fallback={tr("正在加载…")} />;
  }
  if (shared && row.libraryIds?.length) {
    return (
      <TwinAttribution
        label={compact ? false : undefined}
        people={
          linked
            ? linked.filter((p) =>
                p.skills.some((id) => row.libraryIds.includes(id)),
              )
            : []
        }
        fallback={linkStatus(linked)}
      />
    );
  }
  if (!shared && row.sourceApps?.length) {
    // A source link is not proof of an individual skill grant.
    const people = state?.twins?.items.filter((p) =>
      p.imports?.some((x) => !x.shared && row.sourceApps.includes(x.tool)),
    );
    if (people?.length)
      return (
        <TwinAttribution
          label={!compact && t("接入该来源的分身", "Twins linked to this source")}
          people={people}
        />
      );
  }
  const owner = !shared && (row.manualTwin || state?.mind?.owners?.[row.sid] || state?.mind?.origins?.[row.sid]);
  return (
    <TwinAttribution
      label={compact ? false : owner ? t("来源项目所属分身", "Source project twin") : undefined}
      people={owner ? state.twins?.items.filter((p) => p.id === owner) : []}
    />
  );
}

export function linkStatus(links) {
  if (links === false) return t("关联信息暂不可用", "Links unavailable");
  if (!links) return tr("正在加载…");
}
