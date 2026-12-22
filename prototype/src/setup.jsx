import { appName, cliTool } from "./clientModels";
import { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { sourceScope, useSetupDraft } from "./setupSave";
import {
  Check,
  ArrowRight,
  ArrowLeft,
  Building2,
  UserRound,
  Layers,
  ShieldCheck,
  Monitor,
  Globe,
  Sparkles,
  UserPlus,
  MessageCircle,
} from "lucide-react";
import { ReplyLimit, limitOf, validLimit } from "./twinStats";
import { api, label } from "./drivers";
import { tools, vendorCountry, webTools, isWeb } from "./purchases";
import { BrowserPair } from "./memorySources";
import { ManualImports } from "./manualImports";
import { Mark } from "./tools";
import { Logo, Bot, Lake } from "./art";
import { Modal, t } from "./workbench";
import { tr, locale } from "./language";
import { AccountCenter } from "./accounts";
import { SetupModels, ModelOrder } from "./modelOrder";
import {
  DiscoverSwitch, PublicTopics, publishTwin,
  currentTwin,
  refTwin,
  roster,
} from "./twins";

// Onboarding only. The first row follows the usage references in 企业工作台.md.
// Preserve the catalog order for other tools, including future additions.
const preferred = {
  CN: ["WorkBuddy", "TRAE", "CodeBuddy", "Qoder", "DuMate"],
  US: ["Claude Code", "GitHub Copilot", "Codex", "Cursor", "Antigravity"],
};
const sourceGroups = Object.fromEntries(
  Object.entries(preferred).map(([country, first]) => [
    country,
    [...new Set([...first, ...tools])].filter(
      (tool) => vendorCountry[tool] === country,
    ),
  ]),
);

function SourceCard({ name, selected, row, disabled, onClick }) {
  const error = row?.error;
  const blocked = row?.restricted && !row.space;
  const state = !selected
    ? ""
    : error
      ? "error"
      : !row?.stamp
        ? "checking"
        : blocked
          ? "blocked"
          : row.restricted
            ? "managed"
            : row.label
              ? "verified"
              : "source";
  const status = {
    checking: t("核验中…", "Checking…"),
    error:
      row?.restricted && row.space
        ? t("仅限 ", "Only ") + row.company
        : t("核验失败", "Check failed"),
    blocked: t("企业归属待确认", "Confirm organization"),
    managed:
      t("仅限 ", "Only ") + (row?.company || t("企业空间", "organization")),
    verified: t("已核验", "Verified"),
    source: cliTool(name)
      ? t("可选模型", "Model selection")
      : isWeb(name)
      ? t("通过插件导入", "Via extension")
      : t("仅按来源接入", "Source only"),
  }[state];
  const detail =
    error ||
    (blocked
      ? t(
          "请联系管理员确认所属企业。",
          "Contact your administrator to confirm your organization.",
        )
      : isWeb(name)
        ? t(
            "仅检查企业归属，登录账号请在网页核对。",
            "Only organization policy is checked. Verify your account in the browser.",
          )
        : name === "Grok Build CLI"
          ? t("仅用于选模和调用，登录时请使用 grok login --oauth。", "Models only. Sign in with grok login --oauth.")
        : cliTool(name)
          ? t(
              "选择模型时核验命令行登录。导入资料时请单独核对来源目录。",
              "The model step checks CLI sign-in. Verify the import directory separately.",
            )
        : row?.stamp && !row.label
          ? t(
              "未识别登录身份，仅可接入单一账号的来源目录或授权会话。",
              "No verified login. Use folders or authorized sessions from one account only.",
            )
          : "");
  const description = selected
    ? [status, row?.label, detail].filter(Boolean).join(" · ")
    : "";
  return (
    <button
      data-app={name}
      data-state={state || undefined}
      type="button"
      disabled={disabled}
      aria-label={appName(name)}
      aria-description={description || undefined}
      title={description || undefined}
      aria-pressed={selected}
      onClick={onClick}
    >
      <Mark name={name} />
      <span className="sourceName">{appName(name)}</span>
      {selected && (
        <>
          <span className="sourceResult">{status}</span>
          {row?.label && <span className="sourceAccount">{row.label}</span>}
          <Check
            className="chosenApp"
            size={13}
            strokeWidth={3}
            aria-hidden="true"
          />
        </>
      )}
    </button>
  );
}

// The saved view never mounts a live editor or seeds the per-app drafts.
function SavedImports({ twin, imports, saved, state, refreshing, problem, retry }) {
  const selected = new Set(state.selected);
  const groups = imports.map(({ tool, shared }) => {
    const row = saved?.[tool];
    const projects = row?.projects ?? (shared ? [] : state.sources
      .find((x) => x.tool === tool)?.projects
      .filter((p) => selected.has(p.id) && (!state.mind?.owners?.[p.id] || state.mind.owners[p.id] === twin.id))
      .map((p) => p.cwd) || []);
    return {
      tool, shared, projects,
      skills: row?.skills || [],
      plugins: row?.plugins || [],
    };
  });
  const uploads = state.mind?.uploaded?.[twin.id];
  const manual = {
    projects: uploads ? [t("已上传 " + uploads + " 条记忆", uploads + " uploaded memories")] : [],
    skills: (twin.sharedSkills || []).filter((x) => x.tool === "manual").map((x) => x.name),
    plugins: (twin.manualPlugins || []).map((x) => x.tool ? x.server + " · " + x.tool : x.server),
  };
  if (manual.projects.length || manual.skills.length || manual.plugins.length)
    groups.push(manual);
  return (
    <section className="savedImports">
      <div className="savedImportsHead">
        <h2>{t("已保存的接入资料", "Saved sources")}</h2>
        {refreshing && (
          <span role="status" className="setupLoading">
            <span className="setupSpinner" aria-hidden="true" />
            {t("正在后台核验并刷新…", "Verifying and refreshing…")}
          </span>
        )}
      </div>
      {!refreshing && (
        <div role="alert" className="ltWarn">
          <span>{t("刷新失败，仍显示已保存的资料。", "Refresh failed. Showing saved sources. ")}{problem}</span>
          <button className="btn" onClick={retry}>{t("重试", "Retry")}</button>
        </div>
      )}
      {groups.map(({ tool, shared, projects, skills, plugins }) => {
        const sections = [
          [t("记忆", "Memory"), projects],
          [t("技能", "Skills"), skills],
          [t("插件", "Plugins"), plugins],
        ].filter(([, items]) => items.length);
        return (
          <article key={tool || "manual"}>
            <h3>
              {tool && <Mark name={tool} />}
              {tool ? appName(tool) : t("手动接入", "Manual imports")}
              <small>{shared ? t("共享库", "Shared library") : t("当前空间", "Current space")}</small>
            </h3>
            {sections.map(([title, items]) => (
              <div className="savedImportRow" key={title}>
                <b>{title} · {items.length}</b>
                <div>{items.map((name, i) => (
                  <div key={i}>{name.replace(/^(?:\/Users\/[^/]+|[a-z]:\\users\\[^\\]+)/i, "~")}</div>
                ))}</div>
              </div>
            ))}
          </article>
        );
      })}
    </section>
  );
}

export function Setup({
  complete,
  openModels,
  identity,
  guide,
  progress,
  common,
  s,
  run,
  sharedRun,
  libraries,
  err,
  busy: running,
  moving,
  selections,
}) {
  const { current, v } = identity;
  const { shared, editingTwin: editing } = guide;
  const adding = !!guide.creatingTwin;
  // Only the import editor needs a verified desktop route. The other detail
  // tabs can open locally without advancing or saving the creation guide.
  const creating = adding && !editing;
  const [detailTab, setDetailTab] = useState(openModels ? 3 : null);
  const [correction, setCorrection] = useState(null);
  const i = detailTab == null ? guide.stage : detailTab < 3 ? 0 : detailTab - 1;
  const details = !!editing;
  const original = editing && roster(s).find((x) => x.id === editing.id);
  const previous = editing?.imports || [];
  const [manualOnly, setManualOnly] = useState(false);
  const manualPage = !editing && i === 0 && manualOnly;
  // A route can visit multiple spaces. Keep pending files and MCP IDs local
  // to the owning space, and discard all drafts when the guide closes.
  const manualKey = JSON.stringify(["manual", v.active, editing?.id]);
  const [uploads, setUploads] = useState(
    () => selections.get(manualKey)?.uploads ?? [],
  );
  const [plugins, setPlugins] = useState(
    () => selections.get(manualKey)?.plugins ?? original?.manualPlugins ?? [],
  );
  useLayoutEffect(() => {
    selections.set(manualKey, { uploads, plugins });
  }, [manualKey, uploads, plugins]);
  const linkKey = JSON.stringify(["twinSkills", v.loginId, editing?.id]);
  const [links, setLinks] = useState(
    () =>
      selections.get(linkKey) ??
      (guide.route?.some((row) => row.sharedSkills)
        ? [
            ...guide.route.flatMap((row) => row.sharedSkills || []),
            ...(original?.sharedSkills || []).filter(
              (x) => x.tool === "manual",
            ),
          ]
        : (original?.sharedSkills ?? [])),
  );
  function updateLinks(next) {
    selections.set(linkKey, next);
    setLinks(next);
  }
  const disabledActions = useRef(original?.disabledActions || []);
  const spaceName = current.company || t("个人空间", "Personal space");
  const selection = guide.source;
  const webStep = i === 1 && isWeb(selection?.tool);
  const route = guide.route || [];
  // Viewing a source must never replace the previously saved imports.
  const [confirmedRoute, confirmRoute] = useState(() =>
    adding && guide.stage >= 2 && !editing?.keepImports ? route : null,
  );
  const [changedRoute, markRoute] = useState(false);
  const [unsavedApps, setUnsavedApps] = useState([]);
  // A new twin must never inherit a route the user later deselected.
  const importRoute = creating && !confirmedRoute ? [] : adding ? confirmedRoute : route;
  const twinLinks = !importRoute
    ? links
    : links.filter(
        (x) =>
          x.tool === "manual" ||
          importRoute.some(
            (row) =>
              row.skill === x.tool &&
              (row.shared || row.destination === v.active),
          ),
      );
  const index = route.findIndex((row) => row.tool === selection?.tool);
  const legacy = guide.pending || [];
  const pending = index >= 0 ? route.slice(index + 1) : legacy;
  const scope = sourceScope(v, selection, shared);
  const upcoming = pending[0];
  useEffect(() => {
    if (i !== 1 || index < 0 || !upcoming) return;
    const nextScope = sourceScope(
      v,
      upcoming,
      upcoming.shared,
      upcoming.destination,
    );
    if (selections.get(nextScope + "/visited")) return;
    // The worker resolves the immediate successor from the verified route.
    // This request only schedules work. A miss falls back to normal loading.
    api("team", {
      action: "accounts",
      command: "guidePrefetch",
      space: v.space,
      sourceIndex: index + 1,
      stamp: upcoming.stamp,
    }).catch(() => {});
  }, [
    i,
    scope,
    v.space,
    index,
    upcoming?.stamp,
    upcoming?.destination,
    upcoming?.shared,
  ]);
  const prepared = selections.get(scope + "/prepared");
  const memoryDraft = useSetupDraft(selections, scope + "/memory");
  const skillsDraft = useSetupDraft(selections, scope + "/skills");
  const hasSavedSkills = skillsDraft.list.data?.sources?.some(
    (x) => x.id === selection?.skill && (x.selected || x.projects?.some((p) => p.picks.length)),
  );
  const toolsDraft = useSetupDraft(selections, scope + "/plugins");
  const modelDraft = useSetupDraft(
    selections,
    "models/" +
      JSON.stringify([v.active, editing?.id ?? (creating ? "new" : route.map((row) => row.stamp))]),
  );
  // Team requests are serialized on desktop. Share one read on first entry,
  // then let each panel refresh independently when the user asks.
  const preload = useMemo(() => {
    if (
      i !== 1 ||
      !selection?.skill ||
      !selection?.mcp ||
      skillsDraft.list.data ||
      toolsDraft.list.rows
    )
      return null;
    let request;
    return async (key) => {
      request ??= api("team", {
        action: "accounts",
        command: "guideImports",
        space: v.space,
        tool: selection.tool,
        stamp: selection.stamp,
        shared,
      });
      const preview = (await request).result[key];
      if (preview.error) throw Error(preview.error);
      return preview;
    };
  }, [i, scope, v.space]);
  const existing = previous.some(
    (row) =>
      row.tool === selection?.tool &&
      row.shared === shared &&
      (!row.stamp || row.stamp === selection?.stamp),
  );
  const drafts = {
    17: { ...memoryDraft, existing },
    19: {
      ...skillsDraft,
      links,
      updateLinks,
      existing,
      preload: prepared?.skills ? async () => prepared.skills : preload,
    },
    20: {
      ...toolsDraft,
      existing,
      disabledActions: editing || ["Codex", "豆包工作"].includes(selection?.tool) ? disabledActions : null,
      preload: prepared?.plugins ? async () => prepared.plugins : preload,
      grants: prepared?.grants,
    },
  };
  const dirty = Object.values(drafts).some((draft) => draft.status);
  const preparing = Object.values(drafts).some(
    (draft) => draft.status === "busy",
  );
  useEffect(() => {
    if (i === 1 && !preparing && !running && (shared ? common : s)) {
      selections.set(scope + "/visited", true);
      selections.delete(scope + "/prepared");
    }
  }, [i, scope, preparing, running, common, s]);
  const [saving, setSaving] = useState(false);
  const advancing = useRef(false);
  const twin = original || currentTwin(s);
  const busy = running || saving;
  const [backing, setBacking] = useState(false);
  const [locations, setLocations] = useState(() =>
      Object.fromEntries(
        (guide.route || []).map((x) => [
          x.stamp,
          x.shared ? "shared" : x.destination,
        ]),
      ),
    ),
    [dialog, M] = useState(""),
    [openTab, setOpenTab] = useState(null);
  const tab =
    openTab?.scope === scope
      ? openTab.id
      : (selections.get(scope + "/tab") ?? 17);
  function selectTab(id) {
    selections.set(scope + "/tab", id);
    setOpenTab({ scope, id });
  }
  const modelRows = adding ? modelDraft.initial : null;
  const pendingModel = modelRows?.some((x) => x.draft || x.client);
  const needsModel = creating
    ? modelRows ? !modelRows.length || modelDraft.status !== "ready" : !guide.order?.length
    : modelRows && (!modelRows.length || pendingModel);
  const order =
    modelRows && !needsModel && !pendingModel
      ? modelRows.map((x) => x.id)
      : guide.order?.length
        ? guide.order
        : original?.connection
          ? [original.connection, ...(original.fallbacks || [])]
          : [];
  const key = order[0] === "space" ? "" : order[0] || guide.connection || "";
  const fallbacks = order.slice(1);
  const [limit, setLimit] = useState(() => String(limitOf(original)));
  const [discoverable, allowDiscovery] = useState(true);
  const [publishIssue,setIssue] = useState(null);
  const [publishing,setPublishing] = useState(false);
  const [name, N] = useState(() => {
      if (original) return original.name;
      const base = (current.name + t("的分身", "’s twin")).slice(0, 20);
      if (!adding) return base;
      const names = new Set(roster(s).map((x) => x.name));
      let next = base;
      for (let i = 2; names.has(next); i++)
        next = base.slice(0, 19 - String(i).length) + " " + i;
      return next;
    }),
    [role, R] = useState(original?.role || ""),
    [style, H] = useState(original?.style || "");
  const owner = current.role === "owner",
    work = !!current.tenant,
    personal = v.profiles.find((x) => x.role === "personal"),
    teams = v.profiles.filter((x) => x.tenant);
  const defaultOrg = work ? v.active : teams[0]?.id || "";
  const resumed = i === 0 || adding ? (route.length ? route : legacy) : [];
  const [accounts, setAccounts] = useState(() =>
      resumed.length
        ? resumed
        : previous
            .filter((x) => tools.includes(x.tool) || isWeb(x.tool))
            .map(({ tool, stamp }) => ({ tool, expected: stamp })),
    ),
    [wizardPosition, showPosition] = useState(!!resumed.length);
  const position = adding ? detailTab === 1 || (detailTab == null && i === 0 && wizardPosition) : wizardPosition;
  const [showWeb, setShowWeb] = useState(() => isWeb(accounts[0]?.tool));
  const webCount = accounts.filter((row) => isWeb(row.tool)).length;
  const inFlight = useRef(new WeakSet());
  const verified = useRef(new Map());
  const apps = accounts.map((row) => row.tool);
  const account = accounts[0];
  const app = account?.tool;
  const multi = apps.length > 1;
  const denied = accounts.some((x) => x.restricted && !x.space);
  const failed = accounts.some((x) => x.error);
  const step = manualPage ? 2 : (detailTab ?? (i ? i + 1 : Number(position)));
  // A space change can remount the wizard. Restore all apps, including those
  // already visited, from the same verified route on either side of a remount.
  useLayoutEffect(() => {
    if (i !== 0 || adding) return;
    if (!resumed.length) {
      showPosition(false);
      return;
    }
    setAccounts(resumed);
    showPosition(!!resumed.length);
    setLocations(
      Object.fromEntries(
        resumed.map((x) => [x.stamp, x.shared ? "shared" : x.destination]),
      ),
    );
  }, [i]);
  const destinationFor = (row) => {
    if (!row) return "";
    const prior = previous.find(
      (x) => x.tool === row.tool && (!x.stamp || x.stamp === row.stamp),
    );
    const value = row.restricted
      ? row.space
      : (locations[row.stamp] ?? (prior?.shared ? "shared" : v.active));
    if (isWeb(row.tool) && value === "shared") return adding ? v.active : "";
    if (adding) return value === "shared" && personal ? "shared" : v.active;
    return (value === "shared" && personal) ||
      v.profiles.some((x) => x.id === value)
      ? value
      : "";
  };
  function locate(row, value) {
    if (editing) markRoute(true);
    setLocations((old) => ({ ...old, [row.stamp]: value }));
  }
  const destination = destinationFor(account);
  const dest = !destination
    ? ""
    : destination === "shared"
      ? "shared"
      : destination === personal?.id
        ? "me"
        : "org";
  const org = dest === "org" ? destination : defaultOrg;
  const selecting = step === 0;
  const pendingCheck = (row) => !row.stamp && !row.error;
  const checking =
    (selecting || adding) && accounts.some(pendingCheck);
  useLayoutEffect(() => {
    if (!selecting) {
      verified.current.clear();
      return;
    }
    for (const row of accounts) {
      if (row.stamp && !row.error && (!row.restricted || row.space))
        verified.current.set(row.tool, row);
    }
  }, [selecting, accounts]);
  function toggleAccount(tool) {
    if (editing) markRoute(true);
    const added = verified.current.get(tool) || { tool };
    setAccounts((rows) =>
      rows.some((row) => row.tool === tool)
        ? rows.filter((row) => row.tool !== tool)
        : [...rows, added],
    );
  }
  // Each pending row identifies one selection. Late replies can only replace
  // that exact row, even if the app was deselected and selected again.
  useEffect(() => {
    if (!checking) return;
    const batch = accounts.filter(
      (row) => pendingCheck(row) && !inFlight.current.has(row),
    );
    if (!batch.length) return;
    // Debounce new picks only while the user is still on the account grid.
    const delay = selecting && !batch.every((row) => row.expected) ? 300 : 0;
    const timer = setTimeout(async () => {
      batch.forEach((row) => inFlight.current.add(row));
      const tools = batch.map((row) => row.tool);
      let results;
      try {
        const { result } = await api("team", {
          action: "accounts",
          command: "guideSource",
          space: v.space,
          tools,
        });
        if (
          !Array.isArray(result) ||
          result.length !== tools.length ||
          result.some(
            (row, j) => row?.tool !== tools[j] || (!row.stamp && !row.error),
          )
        )
          throw Error(
            t("核验失败，请重试。", "Verification failed. Please retry."),
          );
        results = adding
          ? result.map((row) =>
              row.restricted && row.space && row.space !== v.active
                ? {
                    ...row,
                    error: t(
                      "仅可在「" +
                        row.company +
                        "」创建分身时导入，请取消勾选。",
                      "Only available in " +
                        row.company +
                        ". Deselect this app.",
                    ),
                  }
                : row,
            )
          : result;
      } catch (e) {
        const error =
          e.message ||
          t("核验失败，请重试。", "Verification failed. Please retry.");
        results = tools.map((tool) => ({ tool, error }));
      }
      const checked = new Map(
        batch.map((row, j) => {
          const result = results[j];
          if (
            row.expected &&
            result.stamp &&
            result.stamp !== row.expected &&
            !result.error
          )
            return [
              row,
              {
                ...result,
                expected: row.expected,
                error: t(
                  "账号或企业规则已变化。请切回原账号，或取消勾选后重新选择。",
                  "Account or policy changed. Restore the account or deselect and select it again.",
                ),
              },
            ];
          return [row, { ...result, expected: row.expected }];
        }),
      );
      setAccounts((rows) => rows.map((row) => checked.get(row) ?? row));
    }, delay);
    return () => clearTimeout(timer);
  }, [checking, accounts, v.space, selecting]);
  useEffect(() => {
    if (!selecting) return;
    // The user may have switched accounts in the original app.
    const refresh = () => {
      verified.current.clear();
      setAccounts((rows) =>
        rows.map(({ tool, expected }) => ({ tool, expected })),
      );
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [selecting]);
  const steps = [
    t("AI 账号", "AI account"),
    t("导入位置", "Destination"),
    t("接入资料", "Sources"),
    t("选择模型", "Model"),
    editing ? t("编辑分身", "Edit twin") : t("创建分身", "Twin"),
  ];
  const source = shared ? common : s,
    operate = shared ? sharedRun : run;
  const target = shared
    ? t("共享库", "Shared library")
    : current.company || t("个人空间", "Personal space");
  const connection = key ? s?.connections?.find((x) => x.id === key) : s;
  const ordered = order.map(
    (id) => s?.connections?.find((x) => x.id === id) || { id },
  );
  const blocked =
    !!key &&
    (!connection ||
      (connection.provider === "codex" &&
        connection.owner &&
        [s?.cxOwner, source?.cxOwner].some(
          (x) => x && x !== connection.owner,
        )));
  const appScope = row => sourceScope(v, row, row.shared, row.destination);
  const pendingSources = unsavedApps.some(key =>
    accounts.some(row => sourceScope(v, row, destinationFor(row) === "shared") === key),
  );
  const otherDrafts = route.filter(row => appScope(row) !== scope && unsavedApps.includes(appScope(row)));
  function rememberSource() {
    if (!adding || i !== 1 || preparing) return;
    setUnsavedApps(otherDrafts.map(appScope).concat(dirty ? [scope] : []));
  }
  function switchApp(j) {
    if (busy || moving || preparing || index === j) return;
    rememberSource();
    return progress(1, {
      sourceIndex: j,
      prepareImports: !selections.has(appScope(route[j]) + "/visited"),
    });
  }
  const fixingSources = correction?.step === 3;
  const returnLabel = t("完成并返回创建分身", "Done and return to twin");
  async function finishSources() {
    if (creating) {
      setDetailTab(4);
    } else {
      // The first-run guide clears its saved model order when revisiting imports.
      const [connection, ...fallbacks] = correction.order;
      if (connection) await progress(3, { connection, fallbacks });
      else setDetailTab(4);
    }
  }
  async function advance() {
    if (busy || preparing || advancing.current) return;
    advancing.current = true;
    setSaving(dirty);
    try {
      for (const id of [17, 19, 20]) {
        const draft = drafts[id];
        if (!draft.status) continue;
        if (!(await draft.save.current?.())) {
          selectTab(id);
          return;
        }
      }
      // Resume only after Continue, for this destination and an enabled source.
      if (
        !webStep &&
        source?.paused &&
        ((selectedProjects && !memoryDraft.status) ||
          (hasSavedSkills && !skillsDraft.status))
      ) {
        if (!(await operate("pause", { paused: false }))) return;
      }
      const sharedSkillIds = links.map((x) => x.id);
      if (legacy.length && index < 0) {
        // Existing installations can resume an older, partially assigned queue.
        await progress(0, { locations: true });
      } else if (adding && otherDrafts.length) {
        // A tab switch never commits a different app's draft or authorizations.
        setUnsavedApps(otherDrafts.map(appScope));
        if (creating) await progress(1, { sourceIndex: route.indexOf(otherDrafts[0]), sharedSkillIds });
      } else if (!adding && pending.length) {
        await progress(1, { sourceIndex: index + 1, sharedSkillIds });
      } else {
        const ok = await progress(2, { sharedSkillIds });
        if (ok && adding) {
          confirmRoute(route);
          markRoute(false);
          setUnsavedApps([]);
        }
        if (ok && fixingSources) await finishSources();
      }
    } finally {
      advancing.current = false;
      setSaving(false);
    }
  }
  async function saveModel() {
    if (busy || advancing.current || modelDraft.status !== "ready") return;
    advancing.current = true;
    setSaving(true);
    try {
      const order = await modelDraft.save.current?.();
      if (editing && order?.length) {
        setDetailTab(4);
      } else if (order?.length) {
        const ok = await progress(3, {
          connection: order[0] === "space" ? "" : order[0],
          followSpace: order[0] === "space",
          fallbacks: order.slice(1),
        });
        if (ok) setDetailTab(null);
      }
    } finally {
      advancing.current = false;
      setSaving(false);
    }
  }
  async function back() {
    if (creating) return selectDetail(step - 1);
    if (manualPage) return setManualOnly(false);
    if (i === 0) return showPosition(false);
    setBacking(true);
    try {
      if (i === 1) {
        if (index > 0) await progress(1, { sourceIndex: index - 1 });
        else await progress(0, { locations: true });
      } else {
        await progress(i - 1);
      }
    } finally {
      setBacking(false);
    }
  }
  function next() {
    if (manualPage) {
      if (fixingSources) return finishSources();
      return progress(2, { shared: false, skipImport: true });
    }
    if (i === 1) return advance();
    if (i === 2) return saveModel();
    if (i !== 0) return progress(i + 1, { connection: key });
    if (adding) return selectDetail(position ? 2 : 1);
    if (!position) return showPosition(true);
    return progress(1, { route: accountRoute() });
  }
  function accountRoute() {
    return accounts.map((row) => {
      const value = destinationFor(row);
      return {
        tool: row.tool,
        stamp: row.stamp,
        destination: value === "shared" ? v.active : value,
        shared: value === "shared",
      };
    });
  }
  const enteringSources = useRef(detailTab === 2);
  const [refreshingSources, setRefreshingSources] = useState(false);
  const blockTabs = busy && !refreshingSources;
  function currentRoute(submitted) {
    return guide.stage === 1 && route.length === submitted.length &&
      submitted.every((row, j) =>
        Object.keys(row).every((k) => route[j][k] === row[k]),
      );
  }
  function selectDetail(j) {
    if (blockTabs || step === j || (i === 1 && preparing)) return;
    rememberSource();
    // Reopen the existing draft directly without flashing the older saved list.
    if (j === 2 && !unavailable && currentRoute(accountRoute())) {
      setDetailTab(null);
      return;
    }
    enteringSources.current = j === 2;
    setDetailTab(j);
  }
  const unavailable = !account || failed || denied || checking;
  const savedAccounts = confirmedRoute ?? previous;
  const needsSources = adding &&
    (pendingSources || (creating && !!account && unavailable) ||
      ((creating || changedRoute) &&
        (accounts.length !== savedAccounts.length ||
          accounts.some(
            (row) =>
              !savedAccounts.some(
                (x) =>
                  x.tool === row.tool &&
                  (!x.stamp || x.stamp === (row.stamp || row.expected)) &&
                  !!x.shared === (destinationFor(row) === "shared"),
              ),
          ))));
  const sourcePlaceholder =
    adding && (detailTab === 2 || (position && unavailable));
  const openingSources = detailTab === 2 && !!account && (checking || moving || (!unavailable && !err));
  const showSaved = editing && previous.length > 0 && detailTab === 2 && !!account;
  function retrySources() {
    enteringSources.current = true;
    setAccounts((rows) => rows.map(({ tool, expected }) => ({ tool, expected })));
  }
  useEffect(() => {
    if (detailTab !== 2 || !enteringSources.current || unavailable || busy)
      return;
    enteringSources.current = false;
    const submitted = accountRoute();
    if (currentRoute(submitted)) setDetailTab(null);
    else {
      if (showSaved) setRefreshingSources(true);
      progress(1, {
        route: submitted,
        prepareImports: !selections.has(appScope(submitted[0]) + "/visited"),
      }).then((ok) => {
        setRefreshingSources(false);
        if (ok) setDetailTab((tab) => tab === 2 ? null : tab);
      });
    }
  }, [detailTab, unavailable, busy]);
  const [section, L] = useState("");
  function navigate(id, mode = "") {
    if (id === 0 || id === 3) return advance();
    selectTab({ 11: 20, 12: 19 }[id] || 17);
    L(mode);
  }
  useEffect(() => {
    document.querySelector(".setupScroll")?.scrollTo(0, 0);
  }, [step, tab, selection?.tool]);
  useLayoutEffect(() => {
    L("");
  }, [i, scope]);
  useEffect(() => {
    if (
      i === 1 &&
      !webStep &&
      source &&
      !source.checked &&
      !busy &&
      !memoryDraft.list.scanned
    ) {
      memoryDraft.list.scanned = true;
      operate("sync").then((result) => {
        if (!result) memoryDraft.list.scanned = false;
      });
    }
  }, [i, scope, !!source, busy]);
  const hasMemory = source?.sources?.some((x) => x.tool === selection?.tool);
  const hasPlugins = selection?.mcp && (["Codex", "豆包工作"].includes(selection.tool) || toolsDraft.list.rows?.length !== 0);
  const imports = [
    [17, t("记忆", "Memory"), hasMemory],
    [19, t("技能", "Skills"), selection?.skill],
    [20, t("插件", "Plugins"), hasPlugins],
  ].filter(([, , supported]) => supported);
  const activeTab = imports.some(([id]) => id === tab) ? tab : imports[0]?.[0];
  // A tab click only changes visibility. Reuse the rendered lists, especially
  // when a client has hundreds of local projects or plugin actions.
  const panels = useMemo(
    () =>
      i === 1 && !webStep
        ? imports.map(([id]) => [
            id,
            libraries(id, shared, navigate, section, drafts[id], selection),
          ])
        : [],
    [
      i,
      scope,
      libraries,
      section,
      preload,
      memoryDraft.status,
      skillsDraft.status,
      links,
      toolsDraft.status,
      hasPlugins,
    ],
  );
  const savedSources = source?.sources?.find(x => x.tool === selection?.tool)
    ?.projects.filter(p => source.selected.includes(p.id)) || [];
  const selectedProjects = savedSources.length;
  const savedLibrary = savedSources.some(p => p.library);
  const draftSources = {
      imports: !importRoute
        ? previous
        : importRoute
            .filter((x) => x.shared || x.destination === v.active)
            .map(({ tool, stamp, shared }) => ({
              tool,
              stamp,
              shared: !!shared,
            })),
      ...(editing || disabledActions.current.length ? { disabledActions: disabledActions.current } : {}),
      sharedSkillIds: twinLinks.map((x) => x.id),
      uploads,
      manualPluginIds: plugins.map((x) => x.id),
  };
  const hasMaterial = draftSources.imports.length || uploads.length || plugins.length ||
    twinLinks.length || (original && (original.notes || s?.mind?.uploaded?.[original.id]));
  const canGenerate = !!hasMaterial && !blocked && !needsModel && !pendingModel &&
    !needsSources && !!connection?.model && !publishIssue;
  const editedRole = useRef(false);
  const attempted = useRef(false);
  const roleRevision = useRef(0);
  const [generating, setGenerating] = useState(false);
  async function generate() {
    if (busy || generating || !canGenerate) return;
    const revision = roleRevision.current;
    setGenerating(true);
    try {
      const result = await run("twin", {
        action: "suggest",
        ...draftSources,
        ref: editing ? refTwin(original) : null,
        connection: key,
        fallbacks,
        confirmed: true,
        english: locale === "en-US",
        model: connection.model,
        provider: connection.provider,
      });
      if (result?.role && roleRevision.current === revision) R(result.role);
    } finally {
      setGenerating(false);
    }
  }
  useEffect(() => {
    if (i !== 3) {
      attempted.current = false;
      return;
    }
    if (correction) {
      if (moving || busy) return;
      setCorrection(null);
      if (role) attempted.current = true;
      // Reuse the save checks without creating the twin or publishing its profile.
      validateSetup();
      return;
    }
    if (editing || editedRole.current || attempted.current || busy || moving ||
        generating || !canGenerate) return;
    attempted.current = true;
    generate();
  }, [i, editing, busy, moving, generating, canGenerate]);
  const [missingSteps, setMissingSteps] = useState([]);
  const [validationError, setValidationError] = useState("");
  const nameInput = useRef(null);
  const correctingName = useRef(false);
  function finishName(e) {
    if (!correctingName.current || !e.target.value.trim()) return;
    correctingName.current = false;
    if (!e.relatedTarget?.closest(".setupNext")) validateSetup();
  }
  function fixStep(n) {
    setMissingSteps([]);
    if (n !== 5) setCorrection({ step: n, order });
    if (n === 5) {
      correctingName.current = missingSteps.length > 1;
      requestAnimationFrame(() => nameInput.current?.focus());
    } else if (adding) {
      selectDetail(n - 1);
    } else if (n === 4) {
      progress(2);
    } else if (route.length) {
      progress(2).then(ok => { if (ok) progress(1); });
    } else {
      setManualOnly(true);
      progress(0);
    }
  }
  async function validateSetup() {
    setSaving(true);
    setValidationError("");
    try {
      const check = await api("twin", {
        action: "setupRequirements", space: v.space, ...draftSources,
        name: name.trim(), connection: key, fallbacks,
      });
      // A complete model draft is resolved below, only after all other fields pass.
      const absent = new Set(check.missing);
      if (pendingModel && !needsModel) absent.delete(4);
      if (needsSources && (pendingSources || (!uploads.length && !plugins.length))) absent.add(3);
      if (needsModel || blocked) absent.add(4);
      if (absent.size) {
        setMissingSteps([...absent].sort());
        return false;
      }
      return true;
    } catch (error) {
      setValidationError(error.message);
      return false;
    } finally {
      setSaving(false);
    }
  }
  async function create() {
    if (busy || publishing || !validLimit(limit)) return;
    if (editing && (needsModel || needsSources || blocked)) return;
    const savePendingModel = modelDraft.save.current;
    if (!publishIssue && !editing) {
      if (!(await validateSetup())) return;
    } else if (!name.trim()) {
      setMissingSteps([5]);
      return;
    }
    if (publishIssue) return finalize(publishIssue.twin);
    // A direct jump to the profile may leave a local model or API draft unsaved.
    // Resolve it only when the user explicitly saves the twin.
    let selected = [key, ...fallbacks];
    if (creating && pendingModel) {
      setSaving(true);
      try {
        selected = await savePendingModel?.();
        if (!selected?.length) { setMissingSteps([4]); return; }
      } finally {
        setSaving(false);
      }
    }
    const x = await run("twin", {
      action: editing ? "editSetup" : "setup",
      ref: editing
        ? { id: editing.id, rev: editing.rev }
        : !adding && s.freshTwin
          ? refTwin(twin)
          : null,
      ...draftSources,
      name: name.trim(),
      role: role.trim(),
      style: style.trim(),
      dailyReplyLimit: Number(limit),
      // The import screens own memory selection. Preserve any legacy private scope.
      mode: original?.mode || "shared",
      sources: (original?.sources || []).filter(
        (id) => s.selected.includes(id) && !s.mind?.owners?.[id],
      ),
      notes: original?.notes || "",
      connection: selected[0],
      fallbacks: selected.slice(1),
    });
    if (!x) return;
    if (editing) return complete(null);
    return finalize(currentTwin(x));
  }
  async function finalize(saved) {
    setPublishing(true);
    try {
      if (discoverable || publishIssue) await publishTwin(v.space,saved,discoverable);
      return complete(saved.id);
    } catch(e) {
      setIssue({twin:saved,message:e.message});
    } finally {setPublishing(false);}
  }
  const choices = adding
    ? [
        [
          work ? "org" : "me",
          work ? Building2 : UserRound,
          spaceName,
          t("当前空间", "Current space"),
          false,
        ],
        ...(personal
          ? [
              [
                "shared",
                Layers,
                t("共享库", "Shared library"),
                t(
                  "本人在各空间共用，同事不可见",
                  "Across my spaces, only for me",
                ),
                false,
              ],
            ]
          : []),
      ]
    : [
        [
          "me",
          UserRound,
          t("个人空间", "Personal space"),
          t("只在我的个人空间使用", "Only in my personal space"),
          !personal,
        ],
        [
          "org",
          Building2,
          t("企业空间", "Organization"),
          teams.length
            ? t("工作资料留在所选企业，带出需审批", "Exports require approval")
            : t("加入企业后可选", "Join an organization first"),
          !teams.length,
        ],
        [
          "shared",
          Layers,
          t("共享库", "Shared library"),
          t("本人在各空间共用，同事不可见", "Across my spaces, only for me"),
          !personal,
        ],
      ];
  function accountHint() {
    if (checking)
      return t(
        "核验通过后按钮会自动亮起，期间可以继续选择软件。",
        "You can select more apps. This button will become available automatically.",
      );
    if (busy) return t("正在处理，请稍候。", "Please wait.");
    if (!app && showWeb)
      return t(
        "请选择要导入对话的 AI 网页，稍后在 Chrome 中核对账号。",
        "Choose a web app, then check the account in Chrome.",
      );
    if (!app)
      return t(
        "请选择一款或多款 AI 软件，系统会自动核验账号。",
        "Select one or more apps. Accounts are checked automatically.",
      );
    if (
      adding &&
      accounts.some((row) => row.restricted && row.space !== v.active)
    )
      return t(
        "请取消勾选不属于当前空间的受限账号。",
        "Deselect accounts restricted to other spaces.",
      );
    if (accounts.some((row) => isWeb(row.tool) && row.error))
      return t(
        "网页版导入权限检查失败，请检查网络后点击「重试」。",
        "Could not check web import permissions. Check your connection and click Retry.",
      );
    if (failed)
      return t(
        "请检查网络并在原软件登录，返回后会自动核验，也可点击「重试」。",
        "Check your network and sign in to the app. Return here for an automatic check or click Retry.",
      );
    if (denied)
      return t(
        "请取消选择受限软件，或联系管理员确认企业归属。",
        "Deselect the restricted apps or contact your administrator.",
      );
    return "";
  }
  const modelHint =
    i !== 2
      ? ""
      : {
          incomplete: t(
            "请点击铅笔图标，补全模型 ID、服务地址和 API Key。",
            "Edit the connection to complete the model ID, URL and API key.",
          ),
          key: t(
            "请点击「添加模型」接入 API Key。",
            "Click Add model to connect an API key.",
          ),
          choose: t(
            "请至少选择一个模型，或点击「添加模型」接入 API Key。",
            "Choose at least one model or enter an API key.",
          ),
        }[modelDraft.status] || "";
  const missing = accounts.filter((row) => !destinationFor(row)).length;
  const hint = selecting
    ? accountHint()
    : i === 0 && missing
      ? t("请先为每款软件选择导入位置。", "Choose a destination for every app.")
      : modelHint;
  const loading = i > 0 && (!source || !s);
  const waiting =
    !backing &&
    (checking || saving || moving || preparing || loading || !!running);
  const canNext =
    manualPage ||
    (i === 0
      ? !checking && !!account && !failed && !denied && (!position || !missing)
      : i === 1
        ? !!source && !preparing && (!editing || !otherDrafts.length || dirty)
        : i === 2
          ? !!s && !!source && modelDraft.status === "ready"
          : !!s && (!editing || (!blocked && !needsModel && !needsSources)));
  return (
    <div
      className="ltApp welcome setupPage"
      data-creating={adding || undefined}
      data-editing={!!editing || undefined}
      data-stage={manualPage ? 1 : i}
      data-step={step}
      data-source={i === 1 ? selection?.tool : undefined}
    >
      <header className="wtop">
        <div className="ltBrand">
          <Logo />
          {tr("碰头 AI")}
        </div>
        <span className="wsep" />
        <span>
          {editing
              ? t("编辑分身", "Edit twin") + " · " + original.name
              : adding
                ? t("创建分身", "Create twin")
                : t("新手引导", "Getting started")}
        </span>
        <div className="spacer" />
        {(adding || i !== 2) && (
          <button
            className="wskip"
            disabled={!!busy}
            onClick={() => progress(5)}
          >
            {editing
              ? t("取消编辑", "Cancel edit")
              : adding
                ? t("取消创建", "Cancel creation")
                : t("跳过，进入工作台", "Skip to workspace")}
            <ArrowRight size={15} />
          </button>
        )}
      </header>
      <div className="setupScroll">
        <div className="wcontent">
          {details ? (
            <div
              className="twinDetailTabs"
              role="tablist"
              aria-label={t("编辑分身", "Edit twin")}
            >
              {steps.map((title, j) => (
                <button
                  key={title}
                  id={"detail-tab-" + j}
                  role="tab"
                  type="button"
                  aria-selected={j === step}
                  aria-controls="detail-panel"
                  tabIndex={j === step ? 0 : -1}
                  disabled={!!blockTabs}
                  onClick={() => selectDetail(j)}
                  onKeyDown={(e) => {
                    const target = {
                      ArrowLeft: (j + 4) % 5,
                      ArrowRight: (j + 1) % 5,
                      Home: 0,
                      End: 4,
                    }[e.key];
                    if (target == null) return;
                    e.preventDefault();
                    e.currentTarget.parentElement.children[target].focus();
                    selectDetail(target);
                  }}
                >
                  {title}
                </button>
              ))}
            </div>
          ) : (
            !editing && (
              <div className={"wsteps" + (creating ? " createSteps" : "")}
                role={creating ? "navigation" : undefined}
                aria-label={creating ? t("创建分身步骤", "Create twin steps") : undefined}>
                {steps.map((x, j) => creating ? (
                  <div key={x} className={j === step ? "here" : ""}>
                    <button type="button" aria-current={j === step ? "step" : undefined}
                      disabled={!!busy || (i === 1 && preparing)} onClick={() => selectDetail(j)}>
                      <b aria-hidden="true">{j + 1}</b><span className={j === 2 || j === 3 ? "setupRequired" : undefined}>{x}</span>
                    </button>
                    {j < steps.length - 1 && <i />}
                  </div>
                ) : (
                  <div
                    key={x}
                    className={j === step ? "here" : j < step ? "past" : ""}
                    aria-current={j === step ? "step" : undefined}
                  >
                    <b>{j < step ? <Check size={15} /> : j + 1}</b>
                    <span className={j === 2 || j === 3 ? "setupRequired" : undefined}>{x}</span>
                    {j < steps.length - 1 && <i />}
                  </div>
                ))}
              </div>
            )
          )}
          <div
            className="wsheet"
            role={details ? "tabpanel" : undefined}
            id={details ? "detail-panel" : undefined}
            aria-labelledby={details ? "detail-tab-" + step : undefined}
          >
            <div className="worg">
              <span className="org">
                {work ? <Building2 size={18} /> : <UserRound size={18} />}
              </span>
              <b>{current.company || t("个人空间", "Personal space")}</b>
              <span className="wlabel">
                {current.name} ·{" "}
                {owner ? tr("管理员") : work ? tr("成员") : tr("个人账号")}
              </span>
              <div className="spacer" />
              {manualPage || (adding && i !== 1) ? (
                <small>{t("分身所在空间", "Twin’s space")}</small>
              ) : i === 0 ? (
                owner ? (
                  <button
                    className="ltLink setupInvite"
                    onClick={() => M("members")}
                  >
                    <UserPlus size={16} />
                    {tr("邀请员工")}
                  </button>
                ) : !work ? (
                  <button
                    className="ltLink setupJoin"
                    onClick={() => M("join")}
                  >
                    <UserPlus size={16} />
                    {tr("加入企业")}
                  </button>
                ) : null
              ) : (
                <small>
                  {t("导入到", "Import to")} · {target}
                </small>
              )}
            </div>
            {/* Keep unfinished API credentials inside their original form, never in the draft cache. */}
            {s && source && (i === 2 || (adding && modelRows)) && (
              <section className="setupBody" hidden={i !== 2}>
                <SetupModels
                  accounts={adding ? accounts : route}
                  active={i === 2}
                  checking={checking}
                  space={v.space}
                  state={s}
                  source={source}
                  guide={guide}
                  original={original}
                  busy={busy}
                  run={run}
                  draft={modelDraft}
                  error={err}
                />
              </section>
            )}
            <section className="setupBody" key={i} hidden={i === 2 && !loading}>
              {manualPage ? null : showSaved ? (
                <SavedImports
                  twin={original}
                  imports={previous}
                  saved={selections.get(JSON.stringify(["savedImports", v.space, editing.id]))}
                  state={s}
                  refreshing={openingSources}
                  problem={err || accounts.find((row) => row.error)?.error || accountHint()}
                  retry={retrySources}
                />
              ) : sourcePlaceholder ? (
                <div className="detailEmpty">
                  {position && <h2>{steps[step]}</h2>}
                  <p role="status" className={openingSources ? "setupLoading ltHint" : "ltHint"}>
                    {openingSources && <span className="setupSpinner" />}
                    {openingSources && !checking
                      ? t("正在读取 ", "Loading ") + appName(app) + t(" 的接入资料…", " sources…")
                      : checking || moving
                      ? t("正在核验账号…", "Checking accounts…")
                      : !account
                        ? position
                          ? t(
                              "未选择 AI 账号，可在「接入资料」中手动上传。",
                              "You can upload materials manually in Sources.",
                            )
                          : t(
                              "也可以选择 AI 账号，从软件中导入资料。",
                              "You can also import from an AI account.",
                            )
                        : err ||
                          accountHint() ||
                          t(
                            "请返回 AI 账号重新核验。",
                            "Recheck your AI accounts.",
                          )}
                  </p>
                  {!openingSources && !checking && !moving && (
                    <button className="btn" onClick={() => selectDetail(0)}>
                      {t("选择 AI 账号", "Choose AI accounts")}
                    </button>
                  )}
                </div>
              ) : i === 0 ? (
                <>
                  {!position ? (
                    <>
                      <div className="setupWelcome">
                        <div className="settingsLandscape" aria-hidden="true">
                          <Lake />
                        </div>
                        <div>
                          <h1>
                            {editing
                              ? t("编辑分身", "Edit twin") +
                                " · " +
                                original.name
                              : adding
                                ? t("创建新分身", "Create a new twin")
                                : t("欢迎使用碰头 AI", "Welcome to Pengtou AI")}
                          </h1>
                          <p>
                            {editing
                              ? t(
                                  "已选账号会自动核验，可直接调整。",
                                  "Selected accounts will be rechecked. Adjust them below.",
                                )
                              : t(
                                  adding
                                    ? "选择要接入的资料和模型，再设置分身的职责和擅长领域。"
                                    : "让你的 AI 和我的 AI 先聊聊",
                                  adding
                                    ? "Choose sources and models, then set your twin’s role."
                                    : "Let our AI twins meet first",
                                )}
                          </p>
                        </div>
                        <div className="setupBots">
                          <Bot size={94} />
                          <MessageCircle size={23} />
                          <Bot size={94} warm />
                        </div>
                      </div>
                      <h2>
                        {t(
                          "选择要导入的 AI 软件账号",
                          "Choose source accounts",
                        )}
                        <small className="sourceCount">
                          {apps.length
                            ? t(
                                `已选 ${apps.length} 款`,
                                `${apps.length} selected`,
                              )
                            : t("可多选", "Select one or more")}
                        </small>
                      </h2>
                      <div
                        className="sourceKinds"
                        role="group"
                        aria-label={t("来源类型", "Source type")}
                      >
                        {[
                          [
                            false,
                            Monitor,
                            t("客户端", "Desktop apps"),
                            tools.length,
                            apps.length - webCount,
                          ],
                          [
                            true,
                            Globe,
                            t("网页版", "Web apps"),
                            webTools.length,
                            webCount,
                          ],
                        ].map(([web, Icon, label, total, count]) => (
                          <button
                            type="button"
                            key={label}
                            data-kind={web ? "web" : "desktop"}
                            aria-pressed={showWeb === web}
                            onClick={() => setShowWeb(web)}
                          >
                            <Icon size={16} />
                            {label}
                            <small>
                              {count ? t("已选 ", "Selected ") + count : total}
                            </small>
                          </button>
                        ))}
                        <span>
                          {t("可跨类型多选", "Select across both types")}
                        </span>
                      </div>
                      {showWeb ? (
                        <>
                          <div className="sourceFirst webCatalog">
                            <div className="sourceGrid">
                              {webTools.map((x) => (
                                <SourceCard
                                  key={x}
                                  name={x}
                                  selected={apps.includes(x)}
                                  row={accounts.find((r) => r.tool === x)}
                                  disabled={!!busy}
                                  onClick={() => toggleAccount(x)}
                                />
                              ))}
                            </div>
                          </div>
                          <section className="webIntro">
                            <strong>
                              {t(
                                "首次使用，需在 Chrome 手动加载插件",
                                "First use requires loading the extension in Chrome",
                              )}
                            </strong>
                            <p>
                              {t(
                                "安装包已包含插件。选好导入位置后，按「接入资料」里的步骤加载并配对。已配对的浏览器可直接选择对话。",
                                "The extension is included. Choose a destination, then follow the setup steps in Sources. A paired browser can import chats directly.",
                              )}
                            </p>
                            <p>
                              {t(
                                "只检查企业归属，请在网页核对登录账号。仅导入你选中的对话。",
                                "Only organization rules are checked. Verify your web account and choose which chats to import.",
                              )}
                            </p>
                          </section>
                        </>
                      ) : (
                        <>
                          <div className="sourceFirst">
                            {[
                              ["CN", t("中国", "China")],
                              ["US", t("美国", "United States")],
                            ].map(([country, title]) => {
                              const groupApps = sourceGroups[country];
                              return (
                                <section
                                  key={country}
                                  data-country={country}
                                  aria-label={title}
                                >
                                  <h3>
                                    {title}
                                    <small>{groupApps.length}</small>
                                  </h3>
                                  <div className="sourceGrid">
                                    {groupApps.map((x) => (
                                      <SourceCard
                                        key={x}
                                        name={x}
                                        selected={apps.includes(x)}
                                        row={accounts.find(
                                          (row) => row.tool === x,
                                        )}
                                        disabled={!!busy}
                                        onClick={() => toggleAccount(x)}
                                      />
                                    ))}
                                  </div>
                                </section>
                              );
                            })}
                          </div>
                          <p className="setupInfo">
                            <ShieldCheck size={16} />
                            {t(
                              "选择后自动核验账号，只发送软件名称与账号标识摘要，不会导入对话或文件。",
                              "Accounts are checked automatically using app names and account digests. No chats or files are imported.",
                            )}
                          </p>
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      {multi ? (
                        <section className="setupDestinations">
                          <h2>
                            {t(
                              "为每款软件选择导入位置",
                              "Choose a destination for each app",
                            )}
                          </h2>
                          <p className="ltHint">
                            {editing
                              ? t(
                                  "在「接入资料」中可按软件切换，分别选择资料。",
                                  "Switch between apps in Sources to choose what to import.",
                                )
                              : t(
                                  "下一步将按以下顺序逐款选择资料。",
                                  "Next, choose what to import from each app in this order.",
                                )}
                          </p>
                          {accounts.map((row, j) => (
                            <div
                              key={row.tool}
                              className="setupDestination"
                              data-destination={row.tool}
                            >
                              <span className="setupNumber">{j + 1}</span>
                              <Mark name={row.tool} />
                              <div>
                                <b>{appName(row.tool)}</b>
                                <small>
                                  {isWeb(row.tool)
                                    ? t(
                                        "网页版 · Chrome 插件",
                                        "Web · Chrome extension",
                                      )
                                    : row.label ||
                                      t("仅按来源接入", "Source only")}
                                </small>
                              </div>
                              {row.restricted ? (
                                <span data-locked="true">
                                  <ShieldCheck size={16} />
                                  {t("仅可导入", "Only")} · {row.company}
                                </span>
                              ) : (
                                <select
                                  aria-label={
                                    appName(row.tool) + t(" 导入位置", " destination")
                                  }
                                  disabled={!!busy}
                                  value={destinationFor(row)}
                                  onChange={(e) => locate(row, e.target.value)}
                                >
                                  {adding ? (
                                    <option value={v.active}>
                                      {spaceName} ·{" "}
                                      {t("当前空间", "Current space")}
                                    </option>
                                  ) : (
                                    <>
                                      <option value="" disabled>
                                        {t(
                                          "请选择导入位置",
                                          "Choose a destination",
                                        )}
                                      </option>
                                      {personal && (
                                        <option value={personal.id}>
                                          {t("个人空间", "Personal space")}
                                        </option>
                                      )}
                                      {teams.map((x) => (
                                        <option value={x.id} key={x.id}>
                                          {x.company} · {x.name}
                                        </option>
                                      ))}
                                    </>
                                  )}
                                  {personal && !isWeb(row.tool) && (
                                    <option value="shared">
                                      {t("共享库", "Shared library")}
                                    </option>
                                  )}
                                </select>
                              )}
                            </div>
                          ))}
                        </section>
                      ) : (
                        <>
                          <div className="accountCheck">
                            <Mark name={app} />
                            <div>
                              <b>{appName(app)}</b>
                              <p>
                                {isWeb(app)
                                  ? t(
                                      "网页版 · 请在 Chrome 核对登录账号",
                                      "Web · Verify your sign-in in Chrome",
                                    )
                                  : account?.label ||
                                    t(
                                      "未核验登录身份 · 按来源接入",
                                      "Unverified login · source only",
                                    )}
                              </p>
                            </div>
                            <button
                              className="ltLink"
                              disabled={!!busy}
                              onClick={back}
                            >
                              {t("更换账号", "Change account")}
                            </button>
                          </div>
                          {account.restricted ? (
                            <div
                              className="lockedDestination"
                              data-locked="true"
                            >
                              <ShieldCheck size={23} />
                              <div>
                                <b>
                                  {t("仅可导入", "Import only to")} ·{" "}
                                  {account.company}
                                </b>
                                <p>
                                  {account.unknown
                                    ? t(
                                        "无法识别登录身份，该软件由企业管理。",
                                        "Login unverified. This app is managed by your organization.",
                                      )
                                    : t(
                                        "该账号在企业采购名单中，导出到共享库需要审批。",
                                        "This account is managed. Exports to the shared library require approval.",
                                      )}
                                </p>
                              </div>
                            </div>
                          ) : (
                            <>
                              <h2>
                                {t(
                                  "资料要导入哪里？",
                                  "Where should your data go?",
                                )}
                              </h2>
                              <div className="setupOptions">
                                {choices
                                  .filter(
                                    ([id]) => id !== "shared" || !isWeb(app),
                                  )
                                  .map(([id, Icon, title, sub, off]) => (
                                    <button
                                      key={id}
                                      data-to={id}
                                      disabled={off || !!busy}
                                      aria-pressed={dest === id}
                                      onClick={() =>
                                        locate(
                                          account,
                                          id === "me"
                                            ? personal.id
                                            : id === "org"
                                              ? org
                                              : "shared",
                                        )
                                      }
                                    >
                                      <div>
                                        <Icon size={23} />
                                        {dest === id && <Check size={18} />}
                                      </div>
                                      <b>{title}</b>
                                      <small>{sub}</small>
                                    </button>
                                  ))}
                              </div>
                              {!adding && dest === "org" && (
                                <label className="setupRow">
                                  {t("目标企业", "Organization")}
                                  <select
                                    value={org}
                                    onChange={(e) =>
                                      locate(account, e.target.value)
                                    }
                                  >
                                    {teams.map((x) => (
                                      <option key={x.id} value={x.id}>
                                        {x.company} · {x.name}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                            </>
                          )}
                        </>
                      )}
                      {webCount > 0 && (
                        <p className="setupInfo">
                          {t(
                            "网页对话可导入个人或企业空间。插件每次连接一个空间，切换目标后请重新配对。",
                            "Web chats go to a personal or company space. Pair again when changing the destination.",
                          )}
                        </p>
                      )}
                      <p className="setupInfo">
                        <ShieldCheck size={16} />
                        {t(
                          "只导入你授权的内容。企业采购账号只能导入对应企业空间，已有资料不移动。",
                          "Company accounts can only import into the purchasing organization. Existing data stays in place.",
                        )}
                      </p>
                    </>
                  )}
                </>
              ) : i !== 1 && (!source || !s) ? (
                <p role="status" className="setupLoading">
                  <span className="setupSpinner" />
                  {tr("正在连接本地索引…")}
                </p>
              ) : i === 1 ? (
                <>
                  {index >= 0 && (adding || route.length === 1) && (
                    <div className="detailAppTabs" role="tablist" aria-label={t("AI 软件", "AI apps")}>
                      {route.map((row, j) => (
                        <button type="button" role="tab" key={row.tool}
                          aria-selected={index === j} tabIndex={index === j ? 0 : -1}
                          title={(index === j ? dirty && !preparing : unsavedApps.includes(appScope(row)))
                            ? t("未保存", "Unsaved") : undefined}
                          disabled={!!(busy || moving || preparing)}
                          onClick={() => switchApp(j)}
                          onKeyDown={e => {
                            const n = route.length;
                            const target = {ArrowLeft:(j+n-1)%n, ArrowRight:(j+1)%n, Home:0, End:n-1}[e.key];
                            if (target == null) return;
                            e.preventDefault();
                            e.currentTarget.parentElement.children[target].focus();
                            switchApp(target);
                          }}>
                          <Mark name={row.tool} />{appName(row.tool)}
                        </button>
                      ))}
                    </div>
                  )}
                  {!adding && route.length > 1 && (
                    <div className="setupImportProgress" role="status">
                      <Mark name={selection.tool} />
                      <b>
                        {t("第 ", "App ")}
                        {index + 1} / {route.length}
                        {t(" 款", "")} · {appName(selection.tool)}
                      </b>
                      <progress max={route.length} value={index + 1} />
                      {pending.length > 0 && (
                        <small>
                          {t("下一款", "Next")} · {appName(pending[0].tool)}
                        </small>
                      )}
                    </div>
                  )}
                  {webStep && !loading ? (
                    <BrowserPair
                      key={scope}
                      state={s}
                      run={run}
                      busy={busy || moving}
                      space={spaceName + " · " + current.name}
                      tool={selection.tool}
                    />
                  ) : (
                    <>
                      {!loading && !imports.length && (
                        <p className="ltHint">
                          {t(
                            "此软件暂无可导入的资料，可直接继续。",
                            "No supported imports for this app. Continue to the next step.",
                          )}
                        </p>
                      )}
                      {selection?.tool !== "豆包工作" && source?.paused &&
                        (selectedProjects > 0 ||
                          memoryDraft.status === "pending" ||
                          skillsDraft.status === "pending" ||
                          hasSavedSkills) && (
                          <p className="ltHint">
                            {t(
                              "继续后，已授权的记忆和技能会自动同步。",
                              "Continuing resumes automatic sync for authorized memories and skills.",
                            )}
                          </p>
                        )}
                      <nav className="memNav">
                        {imports.map(([id, title]) => (
                          <button
                            key={id}
                            disabled={loading || saving || moving}
                            aria-current={activeTab === id ? "page" : undefined}
                            onClick={() => {
                              L("");
                              selectTab(id);
                            }}
                          >
                            {title}
                            {drafts[id].status === "busy" && !saving && (
                              <span
                                className="setupSpinner"
                                aria-label={t("正在加载", "Loading")}
                              />
                            )}
                            {drafts[id].status &&
                              drafts[id].status !== "busy" && (
                                <small>{t("待保存", "Pending")}</small>
                              )}
                          </button>
                        ))}
                      </nav>
                      {loading && (
                        <p className="setupLoading" role="status">
                          <span className="setupSpinner" />
                          {tr("正在连接本地索引…")}
                        </p>
                      )}
                      {/* Start all supported panels together and retain their DOM on tab changes. */}
                      {panels.map(([id, panel]) => (
                        <div
                          key={scope + id}
                          className="setupLibrary"
                          hidden={loading || id !== activeTab}
                          inert={saving}
                        >
                          {panel}
                        </div>
                      ))}
                    </>
                  )}
                </>
              ) : i === 2 ? null : i === 3 ? (
                <>
                  <h2>
                    {editing
                      ? t("编辑分身", "Edit twin")
                      : t("设置你的 AI 分身", "Set up your AI twin")}
                  </h2>
                  <p className="ltHint">
                    {t("分身所在空间", "Twin’s space")} ·{" "}
                    {current.company || tr("个人空间")}
                    {!editing && !fallbacks.length &&
                      !needsModel && !pendingModel &&
                      " · " + label(connection)}
                  </p>
                  {creating && pendingModel && <ModelOrder rows={modelRows} />}
                  {!editing && !needsModel && !pendingModel && fallbacks.length > 0 && (
                    <ModelOrder rows={ordered} />
                  )}
                  <div className="setupForm">
                    <label>
                      <span className="setupRequired">{t("分身名称", "Twin name")}</span>
                      <input ref={nameInput} required
                        onBlur={finishName}
                        onKeyDown={e => {
                          if (correctingName.current && e.key === "Enter" && !e.nativeEvent.isComposing)
                            e.currentTarget.blur();
                        }}
                        maxLength={20}
                        value={name}
                        onChange={(e) => N(e.target.value)}
                      />
                    </label>
                    <label>
                      {t("职责/擅长领域", "Role / Expertise")}
                      <textarea
                        rows={2}
                        maxLength={120}
                        value={role}
                        placeholder={t(
                          "例如，负责整理用户反馈，擅长用户研究和产品设计",
                          "Summarize feedback and specialize in user research and product design",
                        )}
                        onChange={(e) => {
                          editedRole.current = true;
                          roleRevision.current++;
                          R(e.target.value);
                        }}
                      />
                    </label>
                    <div className="setupInfo">
                      <button
                        className="ltLink"
                        disabled={!!busy || generating || !canGenerate}
                        title={t("使用分身所选模型和已接入的资料生成，可手动修改。","Use the selected model and sources to draft an editable role.")}
                        onClick={generate}
                      >
                        <Sparkles size={15} />
                        {generating ? tr("正在生成…") : t("根据记忆生成", "Draft from memory")}
                      </button>
                    </div>
                    <label>
                      {t("表达风格", "Style")}
                      <input
                        value={style}
                        maxLength={80}
                        placeholder={t(
                          "例如，先说结论，再给出依据",
                          "Lead with the conclusion, then give evidence",
                        )}
                        onChange={(e) => H(e.target.value)}
                      />
                    </label>
                    <ReplyLimit value={limit} change={setLimit} disabled={!!busy || publishing || !!publishIssue}/>
                    {!editing && <div className="setupDiscovery">
                      <DiscoverSwitch enabled={discoverable} disabled={!!busy || publishing} change={allowDiscovery}/>
                      {discoverable && <PublicTopics name={publishIssue?.twin.name || name}/>}
                      {publishIssue && <p className="ltWarn">{t("分身已保存，公开状态尚未确认。再次保存可重试，或关闭开关后继续。","Twin saved. Retry or turn off discovery to continue.")} {publishIssue.message}</p>}
                    </div>}
                  </div>
                  {(uploads.length > 0 || plugins.length > 0) && (
                    <section className="guideSkillSummary">
                      <b>{t("手动接入", "Added manually")}</b>
                      <div>
                        {uploads.map((x, j) => (
                          <button
                            type="button"
                            key={j}
                            disabled={!!busy}
                            onClick={() =>
                              setUploads(uploads.filter((y) => y !== x))
                            }
                          >
                            {x.kind === "skill"
                              ? t("技能", "Skill")
                              : t("记忆", "Memory")}{" "}
                            · {x.name} ×
                          </button>
                        ))}
                        {plugins.map((x) => (
                          <button
                            key={x.id}
                            type="button"
                            disabled={!!busy}
                            onClick={() =>
                              setPlugins(plugins.filter((y) => y.id !== x.id))
                            }
                          >
                            MCP · {x.label} ×
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  {!!twinLinks.length && (
                    <section className="guideSkillSummary">
                      <b>
                        {t("分身可用的技能", "Skills for this twin")} ·{" "}
                        {twinLinks.length}
                      </b>
                      <div>
                        {twinLinks.map((x) => (
                          <button
                            type="button"
                            key={x.id}
                            disabled={!!busy}
                            title={t("移除", "Remove") + " " + x.name}
                            onClick={() =>
                              updateLinks(links.filter((y) => y.id !== x.id))
                            }
                          >
                            {x.name} ×
                          </button>
                        ))}
                      </div>
                      <small>
                        {twinLinks.some((x) => x.tool === "manual")
                          ? t(
                              "移除手动上传的技能并保存后，会删除该技能的本机副本。",
                              "Removing an uploaded skill deletes its local copy when you save.",
                            )
                          : t(
                              "在对话中直接描述任务，分身会自动匹配技能。",
                              "Describe the task in chat to automatically match a skill.",
                            )}
                      </small>
                    </section>
                  )}
                  {editing && <p className="setupInfo">
                    <ShieldCheck size={16} />
                    {t("保存会更新当前分身，保留默认分身设置。修改职责/擅长领域、记忆或模型后，自动合并和自动回复需重新授权。",
                       "Updates this twin without changing your default. Reauthorize merging and auto-replies after profile, memory or model changes.")}
                  </p>}
                  {validationError && <p className="ltWarn" role="alert">{validationError}</p>}
                  {shared && (
                    <p className="ltHint">
                      {t(
                        "共享库可供本人提问。职责和擅长领域会保存在当前分身，请核对内容。",
                        "Shared data can be used for your questions. Review the role before saving it to this twin.",
                      )}
                    </p>
                  )}
                </>
              ) : null}
              {editing && needsSources && i === 3 && (
                <button
                  type="button"
                  className="ltLink"
                  disabled={!!busy}
                  onClick={() => selectDetail(account ? 2 : 0)}
                >
                  {account
                    ? t(
                        "请先在「接入资料」中确认导入变更",
                        "Review changes in Sources before saving",
                      )
                    : t(
                        "请在「AI 账号」中确认移除接入",
                        "Confirm removal in AI account",
                      )}
                </button>
              )}
              {blocked && i === 3 && (
                <p className="ltWarn">
                  {t(
                    "该连接不可用或账号不匹配，请重新选择。",
                    "Unavailable or mismatched connection. Choose another model.",
                  )}
                </p>
              )}
              {step === 2 && !showSaved &&
                (!sourcePlaceholder ||
                  (!checking && !moving && (unavailable || err))) && (
                  <ManualImports
                    {...{ identity, uploads, setUploads, plugins, setPlugins }}
                    skills={links}
                    savedCount={s?.mind?.uploaded?.[editing?.id] || 0}
                    busy={!!busy}
                  />
                )}
            </section>
          </div>
        </div>
      </div>
      <footer
        className="setupFooter"
        hidden={
          showSaved || (sourcePlaceholder && (position || openingSources)) ||
          (details &&
            selecting &&
            !account &&
            !savedAccounts.length &&
            !pendingSources)
        }
      >
        <div>
          <small role="status">
            {selecting
              ? err || null
              : err ||
                (i === 2
                  ? modelHint ||
                    (editing
                      ? t(
                          "模型顺序在「编辑分身」中保存后生效。",
                          "Save changes in Edit twin to apply the model order.",
                        )
                      : t(
                          "点击「下一步」自动保存模型和使用顺序",
                          "Continue to save your models and priority",
                        ))
                  : dirty
                    ? memoryDraft.status === "remove" ||
                      skillsDraft.status === "remove"
                      ? t(
                          "继续将移除已取消的来源及其本机索引，原文件保留。",
                          "Continuing removes deselected sources and their local index. Original files stay intact.",
                        )
                      : t(
                          !adding && pending.length
                            ? "点击「下一款」自动保存当前选择"
                            : adding
                              ? otherDrafts.length ? "仅保存当前软件，其他软件的选择会保留" : "点击「确认接入」保存当前选择"
                              : "点击「下一步」自动保存当前选择",
                          !adding && pending.length
                            ? "Next app saves your selections"
                            : "Continue saves your selections",
                        )
                    : adding && i === 1 && otherDrafts.length
                      ? creating ? t("还有未保存的选择，请继续核对。", "Review the remaining changes.")
                        : t("请切换到未保存的软件确认修改", "Open each unsaved app to confirm its changes")
                    : webStep
                      ? selectedProjects
                        ? t(
                            `已导入 ${selectedProjects} 个对话`,
                            `${selectedProjects} conversations imported`,
                          )
                        : t(
                            "可稍后在「记忆库 → 记忆设置」继续导入。",
                            "Resume later in Memory → Memory settings.",
                          )
                      : i === 1 && hasMemory && activeTab === 17
                        ? appName(selection.tool) +
                          t(" 已保存 ", " · Saved ") +
                          (savedLibrary
                            ? t(`${selectedProjects - 1} 个项目 + Codex 记忆库`, `${selectedProjects - 1} projects + Codex memory library`)
                            : selectedProjects + t(" 个记忆项目", " projects"))
                        : i === 0 && position && multi
                          ? t(
                              `已设置 ${accounts.length - missing} / ${accounts.length} 款软件`,
                              `${accounts.length - missing} of ${accounts.length} destinations set`,
                            )
                          : i === 0
                            ? editing
                              ? t("仅编辑当前分身", "Editing the selected twin")
                              : t(
                                  adding
                                    ? "新分身将创建在当前空间"
                                    : "可随时从全局设置重新打开",
                                  adding
                                    ? "Your twin will be created in this space"
                                    : "Reopen anytime from Global settings",
                                )
                            : "")}
          </small>
          {selecting && !editing && (
            <button
              type="button"
              className="btn setupManual"
              disabled={!!busy}
              onClick={() => {
                setAccounts([]);
                confirmRoute([]);
                setUnsavedApps([]);
                if (creating) selectDetail(2);
                else setManualOnly(true);
              }}
            >
              {t("手动接入资料", "Add manually")}
            </button>
          )}
          {!editing && (manualPage || position || i > 0 || (creating && step === 2)) && (
              <button
                className="btn setupBack"
                disabled={!!busy}
                onClick={back}
                aria-busy={backing || undefined}
              >
                {backing ? (
                  <span className="setupSpinner" />
                ) : (
                  <ArrowLeft size={16} />
                )}
                {t("上一步", "Back")}
              </button>
            )}
          {selecting && editing && !accounts.length && (savedAccounts.length || pendingSources) && (
            <button type="button" className="btn setupSkipImport" disabled={!!busy}
              onClick={() => {
                confirmRoute([]);
                markRoute(false);
                setUnsavedApps([]);
                setDetailTab(4);
              }}>
              {t("移除接入并核对分身", "Remove imports and review twin")}
            </button>
          )}
          {selecting && (failed || denied) && (
            <button
              className="btn setupRetry"
              disabled={!!busy}
              onClick={() =>
                setAccounts((rows) =>
                  rows.map((row) =>
                    row.error || (row.restricted && !row.space)
                      ? { tool: row.tool, expected: row.expected }
                      : row,
                  ),
                )
              }
            >
              {t("重试", "Retry")}
            </button>
          )}
          {sourcePlaceholder && step === 2 && (
            <button type="button" className="btn primary setupNext" disabled={!!busy} onClick={() => fixingSources ? finishSources() : selectDetail(creating ? 3 : 4)}>
              {fixingSources ? returnLabel : creating ? steps[3] : t("核对分身资料", "Review twin")}
              <ArrowRight size={16} />
            </button>
          )}
          {!sourcePlaceholder && !(details && selecting && !account) && (
            <span
              className="setupAction"
              tabIndex={hint ? 0 : undefined}
              aria-describedby={hint ? "verifyHint" : undefined}
            >
              <button
                aria-describedby={hint ? "verifyHint" : undefined}
                className="btn primary setupNext"
                aria-busy={waiting || undefined}
                aria-live="polite"
                disabled={!!busy || publishing || waiting || !canNext || (i === 3 && !validLimit(limit))}
                onClick={i === 3 ? create : next}
              >
                {waiting && (
                  <span className="setupSpinner" aria-hidden="true" />
                )}
                {saving
                  ? t("正在保存…", "Saving…")
                  : checking
                    ? webCount
                      ? t("正在检查导入权限…", "Checking import permissions…")
                      : t("正在自动核验账号…", "Checking accounts…")
                    : waiting
                      ? t("正在加载…", "Loading…")
                      : (fixingSources && step === 2 && !otherDrafts.length && (adding || !pending.length)) ||
                        (correction?.step === 4 && i === 2)
                        ? returnLabel
                      : manualPage
                        ? t("选择模型", "Choose model")
                        : details && i === 0
                          ? position
                            ? t("查看接入资料", "Review sources")
                            : t("设置导入位置", "Set destination")
                          : adding && i === 1
                            ? otherDrafts.length ? creating && !dirty ? t("查看未保存项", "Review pending") : t("保存当前软件", "Save this app") : t("确认接入", "Confirm sources")
                            : details && i === 2
                              ? t("确认模型", "Confirm models")
                              : i === 0 && !position
                                ? webCount
                                  ? t("选择导入位置", "Choose destination")
                                  : multi
                                    ? t("使用所选账号", "Use selected accounts")
                                    : t("使用此账号", "Use this account")
                                : webStep && !selectedProjects
                                  ? pending.length
                                    ? t("暂跳过，下一款", "Skip to next app")
                                    : t(
                                        "选择模型",
                                        "Choose model",
                                      )
                                  : !adding && i === 1 && pending.length
                                    ? t("下一款", "Next app") +
                                      " · " +
                                      appName(pending[0].tool)
                                      : i === 3
                                        ? editing
                                          ? t("保存修改", "Save changes")
                                          : t("保存分身", "Save twin")
                                        : t("下一步", "Continue")}
                {!waiting && <ArrowRight size={16} />}
              </button>
              {hint && (
                <span role="tooltip" id="verifyHint">
                  {hint}
                </span>
              )}
            </span>
          )}
        </div>
      </footer>
      {missingSteps.length > 0 && (
        <Modal title={t("请补全必填项", "Complete the required fields")} close={() => setMissingSteps([])}>
          <div className="setupMissing">
            {missingSteps.map(n => (
              <button key={n} type="button" onClick={() => fixStep(n)}>
                <strong>{t("第 " + n + " 步", "Step " + n)} · {steps[n-1]}</strong>
                <span>{n === 3
                  ? (needsSources ? t("确认已选择的资料", "Confirm the selected sources")
                                  : t("手动上传资料或从 AI 账号导入", "Upload materials or import from an AI account"))
                  : n === 4 ? t("选择至少一个模型", "Choose at least one model")
                            : t("填写分身名称", "Enter a twin name")}</span>
                <ArrowRight size={16}/>
              </button>
            ))}
          </div>
        </Modal>
      )}
      {dialog && (
        <Modal
          title={
            dialog === "members"
              ? t("成员与邀请", "Members & invites")
              : tr("加入企业")
          }
          close={() => M("")}
        >
          <AccountCenter
            identity={identity}
            membersOnly={dialog === "members"}
            initialMode={dialog === "join" ? "join" : ""}
          />
        </Modal>
      )}
    </div>
  );
}
