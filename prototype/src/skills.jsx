import { t } from "./workbench";
import { ResourceRow, ResourceTable } from "./resourceList";
import { SkillAttribution, useSharedTwins } from "./resourceTwins";
import { SelectAll } from "./selectAll";
import { useSetupSave } from "./setupSave";
import { ReviewContent, exportDisplayName, resourceRead } from "./exports";
import { tr, locale } from "./language";
import { useState, useEffect, useLayoutEffect } from "react";
import {
  Check,
  ArrowLeft,
  RefreshCw,
  FileText,
  ShieldCheck,
  ArrowRight,
  FolderSync,
} from "lucide-react";
import { Dependencies, readLibrary } from "./mcp-library";
import { api } from "./drivers";

import { catalog as allTools } from "./tools";
const size = (n) =>
  n < 1024
    ? n + " B"
    : n < 1048576
      ? (n / 1024).toFixed(1) + " KiB"
      : (n / 1048576).toFixed(2) + " MiB";
function PackageFiles({ x, kind, admin, send, run, busy }) {
  const [file, F] = useState("SKILL.md"),
    [content, C] = useState({ text: x.body }),
    [offset, O] = useState(0),
    [saved, S] = useState("");
  const source = kind === "requests" ? "review" : kind;
  function load(path, start = 0) {
    run(async () => {
      const result =
        path === "SKILL.md"
          ? { text: x.body }
          : await send("file", {
              ...ref(x),
              file: path,
              source,
              offset: start,
            });
      F(path);
      C(result);
      O(start);
      S("");
    });
  }
  const selected = x.files.find((f) => f.path === file);
  return (
    <div className="pack">
      <div className="packTop">
        <strong>
          {tr("文件清单 · ")}
          {x.files.length}
          {tr(" 个文件")}
        </strong>
        <small>
          {size(x.files.reduce((n, f) => n + f.size, 0))}
          {tr(" · 含子目录")}
        </small>
      </div>
      <div className="packBody">
        <div className="packNav">
          {x.files.map((f) => (
            <button
              key={f.path}
              aria-pressed={file === f.path}
              disabled={busy}
              onClick={() => load(f.path)}
            >
              <span>{f.path}</span>
              <small>
                {f.executable ? tr("可执行 · ") : f.binary ? tr("附件 · ") : ""}
                {size(f.size)}
              </small>
            </button>
          ))}
        </div>
        <div className="packPreview">
          <strong>{file}</strong>
          {content.text !== undefined ? (
            <pre>{content.text || tr("空文件")}</pre>
          ) : content.image ? (
            <img alt={file} src={content.image} />
          ) : (
            <p>{tr("二进制附件，无法直接预览。")}</p>
          )}
          {(offset > 0 || content.more) && (
            <div className="ltRow">
              <button
                disabled={busy || !offset}
                className="ltLink"
                onClick={() => load(file, offset - 32000)}
              >
                {tr("上页")}
              </button>
              <small>
                {tr("第 ")}
                {1 + offset / 32000}
                {tr(" 页")}
              </small>
              <button
                className="ltLink"
                disabled={busy || !content.more}
                onClick={() => load(file, offset + 32000)}
              >
                {tr("下页")}
              </button>
            </div>
          )}
          {selected?.binary && admin && kind === "requests" && (
            <button
              className="ltLink"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  S(
                    (
                      await send("attachment", {
                        ...ref(x),
                        source,
                        file,
                        confirmed: true,
                      })
                    ).path,
                  );
                })
              }
            >
              {tr("保存审核附件为 .bin")}
            </button>
          )}
          {saved && <p className="packPath">{saved}</p>}
          <small title={selected?.hash}>
            SHA-256 · {selected?.hash.slice(0, 16)}…
          </small>
        </div>
      </div>
    </div>
  );
}
function InstallTargets({ x, targets, send, run, busy }) {
  const [chosen, choose] = useState([]),
    [results, done] = useState([]);
  const [confirm, allow] = useState(false);
  const others = allTools.filter(
    (t) =>
      !targets.some(
        (y) =>
          y.name === t.name ||
          (t.name === "GitHub Copilot" && y.id === "copilot"),
      ),
  );
  function toggle(id) {
    choose((old) =>
      old.includes(id) ? old.filter((k) => k !== id) : [...old, id],
    );
    allow(false);
    done([]);
  }
  return (
    <section className="skInstall">
      <h3>{tr("安装到 AI 软件")}</h3>
      <p>
        {tr(
          "选择要写入的用户目录。列表固定显示，不检测软件是否安装。已存在的同名目录会跳过。",
        )}
      </p>
      <div className="packTargets">
        {targets.map((t) => (
          <label key={t.id} className={chosen.includes(t.id) ? "picked" : ""}>
            <input
              type="checkbox"
              checked={chosen.includes(t.id)}
              disabled={busy}
              aria-label={t.name}
              onChange={() => toggle(t.id)}
            />
            <span>
              <strong>{t.name}</strong>
              <small>{t.path}</small>
            </span>
          </label>
        ))}
      </div>
      <div className="packOther">
        <strong>{tr("尚未适配一键安装")}</strong>
        <p>{others.map((t) => t.name).join(" · ")}</p>
      </div>
      <div className="packAccess">
        <p>
          {tr("文件夹　")}
          <b>{x.folder}</b>
          {tr(
            "　这些是本机用户级目录，同一台电脑上切换 AI 账号后也可能可见。其他兼容工具也可能读取共享目录，尤其是 ~/.agents/skills 和 ~/.claude/skills。",
          )}
        </p>
        <label className="skConsent">
          <input
            type="checkbox"
            checked={confirm}
            onChange={(e) => allow(e.target.checked)}
            disabled={busy || !chosen.length}
          />
          {tr(
            "我信任这个版本，允许所选工具加载它。安装时不会运行脚本，使用时工具可能执行脚本。",
          )}
        </label>
        <button
          className="btn primary"
          disabled={!chosen.length || !confirm || busy}
          onClick={() =>
            run(async () => {
              const r = await send("install", {
                ...ref(x),
                targets: chosen,
                confirmed: true,
              });
              done(r.results);
              allow(false);
            })
          }
        >
          {tr("安装到所选软件（")}
          {chosen.length}）
        </button>
      </div>
      {results.length > 0 && (
        <div className="packPath" role="status">
          {results.map((t) => (
            <p key={t.id}>
              <b>
                {t.name} · {t.ok ? tr("已安装") : t.error}
              </b>
              <br />
              {t.path}
            </p>
          ))}
          <p>
            {tr(
              "请在对应软件中刷新技能或重开会话。脚本依赖和账号权限需在目标环境中具备。",
            )}
          </p>
        </div>
      )}
    </section>
  );
}

const statusLabels = () => ({
  pending: tr("待审核"),
  approved: tr("已复制"),
  rejected: tr("已驳回"),
  cancelled: tr("已撤销"),
});
const when = (t) =>
  new Date(t * 1000).toLocaleString(locale, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const tExport = () =>
  locale === "en-US" ? "Shared library export" : "共享库带出审批";
const short = (v) => v?.slice(0, 10);
function ref(x) {
  return x.id
    ? { id: x.id, version: x.version }
    : { sid: x.sid, name: x.name, version: x.version };
}
const sectionText = () => ({
  local: [
    tr("本机同步"),
    tr(
      "来自所选软件和授权项目的 Skill。相同的完整包合并展示，发布和申请需要另行确认。",
    ),
  ],
  sources: [
    tr("选择同步来源"),
    tr(
      "只读取勾选的用户目录，不检测软件安装状态。同步来源与安装目标分别设置。",
    ),
  ],
  catalog: [
    tr("技能库"),
    tr("管理员发布的固定版本。新版本需要重新申请，不会改动已批准的副本。"),
  ],
  vault: [
    tr("个人副本"),
    tr("企业批准后，副本自动存入这个个人账号。离开企业后仍可使用。"),
  ],
});
const projectLabel = (cwd) =>
  cwd.replace(/^(?:\/Users\/[^/]+|[a-z]:\\users\\[^\\]+)/i, "~");

function LibraryChoices({ source, setupDraft, busy }) {
  const items = source.librarySkills || [];
  const selected = setupDraft.links
    .filter((x) => x.tool === source.id)
    .map((x) => x.id);
  const [query, search] = useState("");
  const shown = items.filter((x) =>
    x.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  function change(ids) {
    setupDraft.updateLinks([
      ...setupDraft.links.filter((x) => x.tool !== source.id),
      ...items.filter((x) => ids.includes(x.id)),
    ]);
  }
  return (
    <section className="guideLibrarySkills">
      <div className="ltTitle">
        <b>
          {source.name} · {t("共享库技能", "Shared library skills")}
        </b>
        {items.length > 6 && (
          <input
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            aria-label={t("搜索共享技能", "Search shared skills")}
            placeholder={t("搜索共享技能", "Search shared skills")}
          />
        )}
      </div>
      {items.length ? (
        <>
          <p className="ltHint">
            {t(
              "勾选后供当前分身使用。脚本访问工作目录前需确认。不会更改共享库的同步范围，也不影响记忆和插件的导入位置。",
              "Save selected skills with this twin. Library sync and destinations for memory and plugins stay unchanged.",
            )}
          </p>
          <SelectAll
            scope={
              query
                ? t("搜索结果", "Results")
                : t("给当前分身使用", "Use with this twin")
            }
            candidates={shown.map((x) => x.id)}
            selected={selected}
            change={change}
            busy={busy}
          />
          <div className="guideLibraryGrid sourceChoices">
            {shown.map((x) => (
              <label className="ltChoice" key={x.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(x.id)}
                  disabled={busy}
                  onChange={(e) =>
                    change(
                      e.target.checked
                        ? [...selected, x.id]
                        : selected.filter((id) => id !== x.id),
                    )
                  }
                />
                <span>{x.name}{x.cwd && <small> · {projectLabel(x.cwd)}</small>}</span>
              </label>
            ))}
          </div>
          {!shown.length && (
            <p className="ltHint">
              {t("未找到匹配的技能。", "No matching skills.")}
            </p>
          )}
        </>
      ) : (
        <p className="ltHint">
          {t(
            "此目录已接入共享库，暂时没有已同步的技能。同步完成后可点击刷新。",
            "This folder is linked to the shared library. Refresh once skills finish syncing.",
          )}
        </p>
      )}
    </section>
  );
}

function LocalSyncOptions({ source, children }) {
  if (!source?.inSharedLibrary) return children;
  return (
    <details className="skLocalSync" open={source.selected || !!source.projects?.length || !!source.personal?.choices.length}>
      <summary>{t("单独同步到当前空间", "Sync separately to this space")}</summary>
      {children}
    </details>
  );
}

const doubaoLabels = {
  "activity-router": "活动导航", "browser-operator": "浏览器操作",
  "byted-mediakit-image": "图片处理", "byted-mediakit-shared": "媒体通用工具",
  "byted-mediakit-video": "视频处理", "computer-operator": "电脑操作",
  "doubao-creative-design": "创意设计", "doubao-creative-video": "创意视频",
  "doubao-cron-scheduler": "定时任务", "doubao-enterprise-search": "企业搜索",
  "doubao-finance-sector": "金融分析", "doubao-interpretation": "口译",
  "doubao-pc-optimizer": "电脑优化", "doubao-record": "录制",
  "doubao-rta-visualization": "实时可视化", "doubao-visualization": "数据可视化",
  "dreamina-canvas-cli": "即梦画布", "gift-card-redemption": "礼品卡兑换",
  html: "网页制作", "jianying-create": "剪映创作", "jimeng-drama": "即梦短剧",
  "lark-approval": "飞书审批", "lark-attendance": "飞书考勤", "lark-base": "飞书多维表格",
  "lark-calendar": "飞书日历", "lark-contact": "飞书通讯录", "lark-doc": "飞书文档",
  "lark-drive": "飞书云盘", "lark-im": "飞书消息", "lark-mail": "飞书邮件",
  "lark-markdown": "飞书 Markdown", "lark-meeting": "飞书会议",
  "lark-meeting-realtime": "飞书实时会议", "lark-okr": "飞书目标管理",
  "lark-openapi-explorer": "飞书开放接口", "lark-task": "飞书任务",
  "lark-whiteboard": "飞书画板", "lark-wiki": "飞书知识库",
  "lark-workflow-standup-report": "飞书站会报告", pdf: "PDF 文档",
  "plugin-creator": "插件创建", ppt: "演示文稿", "record-operations-to-skill": "录制操作生成技能",
  "seed-music-doubao": "音乐创作", "seedance-25": "视频生成", sheet: "电子表格",
  "skill-creator-for-work": "工作技能创建", word: "文字文档", "workbench-creator": "工作台创建",
};

function SkillChoices({ source, save, busy, setupDraft }) {
  const doubao = source.id === "doubao";
  const personal = source.personal;
  const personalNames = personal?.choices ?? [];
  const globalNames = source.choices;
  const groups = source.projects || [];
  // Folder names cannot contain a slash. Keep same-named skills distinct across roots.
  const projectItems = groups.flatMap((p) => p.choices.map((name) => ({
    key: p.id + "/" + name, name, sid: p.id, selected: p.picks.includes(name),
  })));
  const names = [...personalNames, ...globalNames, ...projectItems.map((item) => item.key)];
  const whole = source.selected && source.picks === null;
  const wholePersonal = source.selected && personal?.picks === null;
  const initial = [
    ...(wholePersonal ? personalNames : (personal?.picks || []).filter((x) => personalNames.includes(x))),
    ...(whole ? globalNames : (source.picks || []).filter((x) => globalNames.includes(x))),
    ...projectItems.filter((x) => x.selected).map((x) => x.key),
  ];
  const [draft, edit] = useState(() =>
    setupDraft.initial?.picks ??
    (doubao || source.selected || initial.length || source.inSharedLibrary ||
     setupDraft.existing || setupDraft.list.initialized
      ? null
      : { chosen: names.filter((name) => !source.needsConsent?.includes(name)), future: false }),
  );
  useLayoutEffect(() => {
    setupDraft.list.initialized = true;
  }, []);
  const chosen = draft ? draft.chosen.filter((x) => names.includes(x)) : initial;
  const future = draft ? draft.future : whole;
  const personalFuture = draft ? !!draft.personalFuture : wholePersonal;
  const personalPicks = chosen.filter((x) => personalNames.includes(x));
  const globalPicks = chosen.filter((x) => globalNames.includes(x));
  const projectChanges = projectItems
    .filter((x) => x.selected !== chosen.includes(x.key))
    .map(({ sid, name, selected }) => ({ sid, name, enable: !selected, full: true }));
  const changed =
    future !== whole || personalFuture !== wholePersonal ||
    chosen.length !== initial.length ||
    chosen.some((x) => !initial.includes(x));
  const removed = initial.some((x) => !chosen.includes(x));
  useSetupSave(
    setupDraft,
    !changed ? "" : busy ? "busy" : removed ? "remove" : "pending",
    () =>
      save(
        globalPicks.length || future || personalPicks.length || personalFuture ? [source.id] : [],
        () => edit(null),
        future ? null : globalPicks,
        projectChanges,
        personal ? (personalFuture ? null : personalPicks) : undefined,
      ),
    changed ? { picks: { chosen, future, personalFuture } } : null,
  );
  const change = (next) =>
    edit({
      chosen: next,
      personalFuture: personalFuture && personalNames.every((x) => next.includes(x)),
      future: future && globalNames.every((x) => next.includes(x)),
    });
  function choices(items, prefix = "") {
    return (
      <div className={groups.length || personal ? "skSources" : "skSources sourceChoices"}>
        {items.map((name) => {
          const key = prefix + name;
          const label = doubao && locale !== "en-US" && Object.hasOwn(doubaoLabels,key)
            ? doubaoLabels[key] : source.displayNames?.[key];
          return (
            <label key={key} className="ltChoice">
              <input type="checkbox" checked={chosen.includes(key)} disabled={busy}
                onChange={(e) => change(e.target.checked
                  ? [...chosen, key] : chosen.filter((x) => x !== key))} />
              <span>{!prefix && typeof label === "string" && <>{label} · </>}{name.replace(/^personal\//, "")}{source.guidanceOnly?.includes(key) && t(" · 仅正文", " · Instructions only")}</span>
            </label>
          );
        })}
      </div>
    );
  }
  return (
    <div className="guideSkills">
      {source.librarySkills && !source.inSharedLibrary && (
        <b>{t("同步到共享库", "Sync to shared library")}</b>
      )}
      <p className="ltHint">
        {groups.length > 0 && t(
          "项目技能来自当前 Codex 账号和工作区的所有项目，与记忆勾选无关。项目目录可能由多人共用。",
          "Skills come from all projects in this Codex account and workspace, regardless of memory selection. Project folders may be shared.",
        )}
        {doubao ? t(
          "勾选需要的系统、商店或个人技能。确认后在本机同步，每包最多 32 MiB、1,024 项。超限或附件不兼容时仅保留完整技能说明。脚本不会自动运行，豆包内置工具权限不会转移。",
          "Select system, store or personal skills to sync locally (up to 32 MiB and 1,024 entries per package). Only the complete instructions are kept for oversized or incompatible packages. Scripts never run automatically. Doubao permissions do not transfer."
        ) : t(
          "继续后会在本机同步所选技能包，含脚本、隐藏文件和附件。不会自动执行或上传。",
          "Continue to sync selected packages locally, including scripts, hidden files and attachments. Nothing runs or uploads automatically.",
        )}
      </p>
      {!!source.needsConsent?.length && (
        <p className="ltHint">
          {t(
            "旧版标记过的技能默认不勾选。请核对文件归属后再选择。",
            "Skills marked by an earlier version start unchecked. Check ownership before selecting them.",
          )}
        </p>
      )}
      <SelectAll
        scope={t("当前技能", "Current skills")}
        candidates={names}
        selected={chosen}
        extraChecks={personal && !doubao ? [personalFuture, future] : []}
        summary={personal && !doubao ? (n, total) => {
          const folders = Number(personalFuture) + Number(future);
          return t(
            `当前技能 ${n} / ${total} · 同步整个目录 ${folders} / 2`,
            `Skills ${n} / ${total} · Entire folders ${folders} / 2`,
          );
        } : undefined}
        change={personal && !doubao
          ? (next, all) => edit({ chosen: next, future: all, personalFuture: all })
          : change}
        busy={busy}
      />
      {/* A single scroll area also bounds lists with many small project folders. */}
      <div className={groups.length || personal ? "sourceChoices" : undefined}>
        {(doubao ? [source, personal] : [personal, source]).filter(Boolean).map((root) => (
          <section key={root.path}>
            <div className="skGroupTitle">
              {doubao ? (root === personal ? t("个人技能", "Personal skills") : t("已安装技能", "Installed skills")) + " · " + root.choices.length :
                <>{source.name}{root === personal && t(" 个人技能", " personal skills")} · {root.path}</>}
            </div>
            {doubao && !root.choices.length
              ? <p className="ltHint">{t("此目录暂无技能。", "No skills in this folder.")}</p>
              : doubao && root === source && source.storeSkills?.length
                ? <>
                    <div className="ltHint">{t("商店技能", "Store skills")} · {source.storeSkills.length}</div>
                    {choices(source.storeSkills)}
                    <div className="ltHint">{t("系统技能", "System skills")} · {root.choices.length - source.storeSkills.length}</div>
                    {choices(root.choices.filter(key => !source.storeSkills.includes(key)))}
                  </>
                : choices(root.choices)}
            <label className="ltChoice skFuture">
              <input
                type="checkbox"
                disabled={busy || !root.choices.every((name) => chosen.includes(name))}
                checked={root === personal ? personalFuture : future}
                onChange={(e) => edit({ chosen, future, personalFuture,
                  [root === personal ? "personalFuture" : "future"]: e.target.checked })}
              />
              <span>{t(
                "同步整个目录，包括以后新增的技能",
                "Sync the entire folder, including future skills",
              )}</span>
            </label>
          </section>
        ))}
        {groups.map((p) => (
          <section className="skProject" key={p.id}>
            <div className="skGroupTitle">{projectLabel(p.cwd)}</div>
            {choices(p.choices, p.id + "/")}
          </section>
        ))}
      </div>
      {removed && (
        <p className="ltWarn">
          {t(
            "取消勾选会移除本机同步副本，原文件保留。",
            "Deselection removes local copies and keeps original files.",
          )}
        </p>
      )}
    </div>
  );
}

function SourcePicker({
  sources,
  busy,
  save,
  paused,
  space,
  viewLocal,
  setupDraft,
}) {
  const [draft, edit] = useState(setupDraft?.initial?.sources ?? null);
  const selected = sources.filter((t) => t.selected).map((t) => t.id);
  const chosen = draft ?? selected;
  const changed = sources.some((t) => chosen.includes(t.id) !== t.selected);
  const saveSelection = () => save(chosen, () => edit(null));
  useSetupSave(
    setupDraft,
    !changed ? "" : busy ? "busy" : chosen.length ? "pending" : "remove",
    saveSelection,
    changed ? { sources: chosen } : null,
  );
  return (
    <>
      <div className="skTip skSourceBar">
        <FolderSync size={20} />
        <span>
          <strong>
            {tr("已选 ")}
            {chosen.length} / {sources.length}
            {tr(" 款")}
          </strong>
          {" · "}
          {changed
            ? tr("尚未保存")
            : paused
              ? tr("索引已暂停")
              : selected.length
                ? tr("自动同步中")
                : tr("尚未开启")}
          <br />
          {tr("本机空间「")}
          {space}
          {tr("」 · 每 20 秒检查一次")}
        </span>
        {changed ? (
          <button className="ltLink" disabled={busy} onClick={() => edit(null)}>
            {tr("撤销更改")}
          </button>
        ) : (
          !setupDraft && (
            <button className="ltLink" disabled={busy} onClick={viewLocal}>
              {tr("查看本机同步")}
            </button>
          )
        )}
        {!setupDraft && (
          <button
            className="btn primary"
            disabled={busy || !changed}
            onClick={saveSelection}
          >
            {chosen.length ? tr("保存并同步") : tr("停止全部软件同步")}
          </button>
        )}
      </div>
      <p className="skSourceNote">
        {tr(
          "同一技能目录可由多个账号和空间分别同步。请选择适合当前空间的目录。脚本、附件、隐藏文件和后续新增文件在云端同步开启时会自动加密备份，不会自动执行。",
        )}
      </p>
      <SelectAll
        scope={t("同步目录", "Source folders")}
        busy={busy}
        candidates={sources.map((x) => x.id)}
        selected={chosen}
        change={edit}
      />
      <div className="packTargets skSources">
        {sources.map((t) => {
          const checked = chosen.includes(t.id);
          return (
            <label
              key={t.id}
              className={checked ? "picked" : ""}
            >
              <input
                type="checkbox"
                aria-label={t.name}
                disabled={busy}
                checked={checked}
                onChange={() =>
                  edit(
                    checked
                      ? chosen.filter((x) => x !== t.id)
                      : [...chosen, t.id],
                  )
                }
              />
              <span>
                <strong>{t.name}</strong>
                <small>{[t.personalPath, t.path].filter(Boolean).join(" · ")}</small>
                {t.partial && <small>{tr("仅同步已选技能")}</small>}
                {(t.note || checked) && (
                  <small className="skSourceState">
                    {checked !== t.selected
                      ? checked
                        ? tr("保存后开启")
                        : tr("保存后移除缓存")
                      : t.note}
                  </small>
                )}
              </span>
            </label>
          );
        })}
      </div>
      <p>
        {sources.some((source) => source.id === "doubao") ? t(
          "取消勾选并保存会清除该来源的本机缓存，保留原文件、已提交的申请和已批准的副本。豆包工作本机同步每包最多 32 MiB、1,024 项，其他来源最多 8 MiB、256 项。链接和部分凭据文件无法同步。",
          "Deselect and save to clear this source’s local cache. Originals, requests and approved copies remain. Local sync supports up to 32 MiB and 1,024 entries per Doubao Work package, or 8 MiB and 256 entries for other sources. Links and certain credential files are excluded.",
        ) : tr(
          "取消勾选并保存会删除该来源的本机缓存，保留原文件、已提交的申请和已批准的副本。缺失的目录会在后续自动检查。单包上限 8 MiB、256 项，链接、部分凭据文件和异常包会跳过。",
        )}
      </p>
    </>
  );
}
export function SkillCenter({
  identity,
  state,
  go,
  refresh,
  initialSection,
  overview = false,
  onlySkill,
  setupDraft,
}) {
  const { current, v } = identity;
  const linked = useSharedTwins(identity, !setupDraft);
  const attribution = (row) => <SkillAttribution row={row} state={state} shared={identity.shared} linked={linked} />;
  const work = !!current?.tenant,
    admin = current?.role === "owner";
  const targets = v.profiles.filter((p) => p.role === "personal");
  const [library, setLibrary] = useState(null);
  useEffect(() => {
    if (!setupDraft && current && !v.locked)
      readLibrary(identity)
        .then(setLibrary)
        .catch(() => setLibrary(null));
  }, [v.space]);
  const [section, tab] = useState(
    initialSection || (work ? (admin ? "requests" : "catalog") : "vault"),
  );
  const [data, set] = useState(setupDraft?.list.data ?? {}),
    [view, show] = useState(null),
    [busy, B] = useState(false),
    [err, E] = useState(""),
    [msg, M] = useState("");
  const [reason, R] = useState(""),
    [target, T] = useState(""),
    [agree, A] = useState(false);
  const send = async (op, params = {}) =>
    (
      await api("team", {
        action: "accounts",
        command: "skill_" + op,
        shared: !!identity.shared,
        space: v.space,
        ...params,
      })
    ).result;
  function open(x) {
    show(x);
    R("");
    T("");
    A(false);
    E("");
    M("");
    document.querySelector(".ltMain")?.scrollTo(0, 0);
  }
  async function run(fn) {
    if (busy) return;
    B(true);
    E("");
    M("");
    try {
      await fn();
      return true;
    } catch (e) {
      E(e.message || String(e));
    } finally {
      B(false);
    }
  }
  async function load() {
    const info = await send(
      setupDraft ? "sources" : "list",
      setupDraft ? { previewTool: onlySkill } : {},
    );
    if (!setupDraft && data.projects) {
      const preview = await send("sources", { projectPreview: true });
      info.projects = preview.projects;
    }
    set(info);
  }
  // A save in another app can change the selected folders in this space.
  // Keep the latest selection separate from each app's cached list of skills.
  const selectedKey = JSON.stringify([
    "skillSources",
    v.loginId,
    identity.shared ? "shared" : v.active,
  ]);
  useLayoutEffect(() => {
    if (!setupDraft || !data.sources || setupDraft.list.data === data) return;
    setupDraft.list.data = data;
    setupDraft.cache.set(
      selectedKey,
      data.sources.filter((x) => x.selected).map((x) => x.id),
    );
  }, [data, setupDraft]);
  const loading = !data.sources && !err;
  const [reload, requestReload] = useState(0);
  const [fetching, setFetching] = useState(false);
  const notify = setupDraft?.setStatus;
  useLayoutEffect(() => {
    if (!notify || !loading) return;
    notify("busy");
    return () => notify("");
  }, [notify, loading]);
  useEffect(() => {
    if (!current || v.locked || setupDraft?.list.data) return;
    if (overview) {
      let live = true;
      const remote = work || identity.shared;
      setFetching(true);
      E("");
      async function read() {
        const local = await send("sources");
        if (!live) return;
        set(old => ({ ...old, ...local }));
        // Personal overview only contains synchronized local skills.
        if (!remote) return;
        const full = await resourceRead({
          command: "skill_list", space: v.space, shared: !!identity.shared, fresh: reload > 0,
        }, () => live);
        if (live) set(full);
      }
      read().catch(e => { if (live) E(e.message); })
        .finally(() => { if (live) setFetching(false); });
      return () => { live = false; };
    }
    if (setupDraft?.preload)
      run(async () => set(await setupDraft.preload("skills")));
    else run(load);
  }, [reload, overview]);
  useEffect(() => {
    if (
      setupDraft ||
      !current ||
      v.locked ||
      busy ||
      view ||
      !["local", "sources"].includes(section)
    )
      return;
    let disposed = false;
    const update = () =>
      send("sources")
        .then((info) => {
          if (!disposed) set((prev) => ({ ...prev, ...info }));
        })
        .catch((e) => {
          if (!disposed) E(e.message);
        });
    if (!overview) update();
    const timer = setInterval(update, 10000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [section, busy, view, v.space, v.locked]);
  if (!current || v.locked)
    return (
      <div className="ltCard skEmpty">
        <FolderSync size={28} />
        <h2>{tr("登录后使用技能库")}</h2>
        <p>{tr("在企业空间申请或审核，在个人空间接收副本。")}</p>
        <button className="btn primary" onClick={() => go(5)}>
          {tr("账号与空间 ")}
          <ArrowRight size={15} />
        </button>
      </div>
    );
  const projects = data.projects || [];
  async function findProjects() {
    await run(async () => {
      const info = await send("sources", { projectPreview: true });
      set((prev) => ({ ...prev, ...info }));
      tab("local");
      if (!info.projects.length) M(t("当前工作区未发现项目技能。", "No project skills found in this workspace."));
    });
  }
  const local = [...(data.local || [])];
  for (const p of projects)
    for (const name of p.choices)
      if (!local.some((x) => x.sid === p.id && x.name === name))
        local.push({ sid: p.id, name, cwd: p.cwd });
  const queue = data.requests || [],
    count = queue.filter((r) => r.state === "pending").length;
  const items =
    section === "sources"
      ? []
      : section === "local"
        ? local
        : data[section] || [];
  const selectedCount = data.sources?.filter((x) => x.selected).length || 0;
  const switchTo = (id) => {
    tab(id);
    open(null);
  };
  async function saveSources(tools, done, picks, projectChanges, personalPicks) {
    const saved = await run(async () => {
      const info = await send("set_sources", {
        tools,
        confirmed: true,
        ...(["codex","doubao"].includes(onlySkill) ? { personalPicks: personalPicks ?? null } : {}),
        ...(setupDraft ? { previewTool: onlySkill, picks } : {}),
        ...(projectChanges?.length ? { projectChanges, projectOwner: appSource.projectOwner } : {}),
      });
      set((prev) => ({ ...prev, ...info }));
      done();
      if (setupDraft) return;
      const n = info.local.filter((x) => x.apps).length;
      M(
        !tools.length
          ? tr("已停止软件同步，原始文件已保留。")
          : info.syncPaused
            ? tr("选择已保存，恢复索引后开始同步。")
            : tr("已保存 ") +
              tools.length +
              tr(" 个来源，合并后共 ") +
              n +
              tr(" 个 Skill。"),
      );
    });
    if (!saved && setupDraft) {
      tab("sources");
      show(null);
    }
    return saved;
  }
  const appSource = setupDraft && data.sources?.find((x) => x.id === onlySkill);
  const saveForApp = (ids, done, picks, projectChanges, personalPicks) =>
    saveSources(
      [
        ...setupDraft.cache.get(selectedKey).filter((id) => id !== onlySkill),
        ...ids,
      ],
      done,
      picks,
      projectChanges,
      personalPicks,
    );
  const tabs = work
    ? [
        ["local", tr("本机同步")],
        ["sources", tr("同步来源")],
        ["catalog", tr("技能库")],
        ["requests", admin ? tr("企业审核") : tr("我的申请")],
      ]
    : [
        ["vault", tr("个人副本")],
        ["local", tr("本机同步")],
        ["sources", tr("同步来源")],
      ];
  const labels = statusLabels();
  const [title, desc] = sectionText()[section] || [
    admin ? tr("企业审核") : tr("我的申请"),
    admin
      ? tr(
          "请核对申请人、接收账号和每个文件。批准后立即生成独立副本，企业无法追回。",
        )
      : locale === "en-US"
        ? "Approved exports appear on the Shared tab of each library."
        : "审批通过后，可在对应页面的「共享记忆」「共享经验」「共享技能」或「共享插件」中查看。",
  ];
  const { kind, item: x } = view || {};
  function preview(row, source = section) {
    tab(source);
    if (source === "local" && !row.changed) {
      open({ kind: "watch", item: row });
      return;
    }
    if (source === "local" && row.error) {
      open({ kind: "stop", item: row });
      return;
    }
    if (source === "requests" && row.state !== "pending") {
      open({ kind: "record", item: row });
      return;
    }
    run(async () => {
      const detail = await send(
        source === "requests" ? "review" : source,
        ref(row),
      );
      open({ kind: source, item: { ...row, ...detail } });
    });
  }
  function commit(op, args, done, next = section) {
    run(async () => {
      await send(op, { ...ref(x), ...args, confirmed: true });
      open(null);
      tab(next);
      M(done);
      await load();
    });
  }
  const rowTitle = (row) => exportDisplayName(["app:codex","app:doubao"].includes(row.sid) ? row.name.replace(/^personal\//, "") : row.name);
  const form = kind === "local" || kind === "catalog";
  const consent = (label) => (
    <label className="skConsent">
      <input
        type="checkbox"
        checked={agree}
        onChange={(e) => A(e.target.checked)}
      />
      {label}
    </label>
  );
  const note = (placeholder) => (
    <textarea
      maxLength={200}
      value={reason}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(e) => R(e.target.value)}
    />
  );
  if (overview && !view) {
    // Only synchronized entries belong in the list. Unsynced discoveries stay in management.
    const list = local.filter(row => row.changed && !row.error).map(row => [row, "local"]);
    if (work) for (const row of data.catalog || []) list.push([row, "catalog"]);
    if (identity.shared) for (const row of data.vault || []) list.push([row, "vault"]);
    return <>
      {err && <p className="ltWarn" role="alert">{err}</p>}
      {msg && <p role="status">{msg}</p>}
      {(loading || fetching) && !list.length ? <p role="status">{tr("正在加载…")}</p> :
        <ResourceTable total={list.length} pending={fetching} heading={t("技能内容", "Skill")}
          count={t(`共 ${list.length} 项技能`, `${list.length} ${list.length === 1 ? "skill" : "skills"}`)}
          empty={t("暂无技能", "No skills yet")} owner={t("关联分身", "Linked twins")}
          refresh={identity.shared ? () => requestReload(n => n + 1) : undefined}>
          {list.map(([row, source]) => (
            <ResourceRow key={source + ":" + (row.id || row.sid + "/" + row.name)}
              title={rowTitle(row)} body={row.description || row.summary || row.cwd}
              attribution={<SkillAttribution compact row={row} state={state} shared={identity.shared} linked={linked} />}>
              <div className="memoryActions">
                <button className="ltLink" disabled={busy} onClick={() => preview(row, source)}>{tr("查看文件")}</button>
                <Dependencies identity={identity} section={source} x={row} go={go} library={library} update={setLibrary} />
              </div>
            </ResourceRow>
          ))}
        </ResourceTable>}
    </>;
  }
  return (
    <div className="sk">
      <div className="ltTitle">
        <div>
          <small>
            {current.company || tr("个人空间")} · {current.name}
          </small>
          <h2>
            {view
              ? rowTitle(x)
              : appSource?.inSharedLibrary || appSource?.choices?.length || appSource?.personal?.choices.length || appSource?.projects?.length
                ? t("选择技能", "Choose skills")
                : title}
          </h2>
        </div>
        {view ? (
          <button className="btn" disabled={busy} onClick={() => open(null)}>
            <ArrowLeft size={15} />
            {tr("返回列表")}
          </button>
        ) : (
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await refresh("sync");
                await load();
              })
            }
          >
            <RefreshCw size={15} />
            {busy ? tr("刷新中…") : tr("刷新")}
          </button>
        )}
      </div>
      {!view && !setupDraft && (
        <nav>
          {tabs.map(([id, t]) => (
            <button
              key={id}
              disabled={busy}
              className={id === section ? "chosen" : ""}
              aria-current={id === section ? "page" : undefined}
              onClick={() => switchTo(id)}
            >
              {t}
              {id === "requests" && count > 0 && <b>{count}</b>}
            </button>
          ))}
        </nav>
      )}
      {msg && (
        <div role="status" className="skToast">
          {msg}
        </div>
      )}
      {!view && (
        <>
          {!setupDraft && <p>{desc}</p>}
          {!setupDraft &&
            ["sources", "local"].includes(section) &&
            data.syncPaused && (
              <div className="skTip">
                <span>
                  {t(
                    "自动同步已暂停。恢复后会更新已授权的记忆和技能。",
                    "Automatic sync is paused for authorized memories and skills.",
                  )}
                </span>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await refresh("pause", { paused: false });
                    })
                  }
                >
                  {tr("恢复索引")}
                </button>
              </div>
            )}
        </>
      )}
      {data.sources &&
        ((!view && section === "sources") || setupDraft?.status) && (
          <div hidden={!!view || section !== "sources"}>
            {appSource?.inSharedLibrary && (
              <LibraryChoices source={appSource} setupDraft={setupDraft} busy={busy} />
            )}
            {!setupDraft && (
              <button className="ltLink" disabled={busy} onClick={findProjects}>
                {t("查找 Codex 项目技能", "Find Codex project skills")}
              </button>
            )}
            {appSource?.projectError && <p className="ltWarn">{appSource.projectError}</p>}
            <LocalSyncOptions source={appSource}>
              {appSource?.choices?.length || appSource?.personal?.choices.length || appSource?.projects?.length ? (
                <SkillChoices
                  source={appSource}
                  save={saveForApp}
                  busy={busy}
                  setupDraft={setupDraft}
                />
              ) : (
                <SourcePicker
                  setupDraft={setupDraft}
                  sources={
                    onlySkill
                      ? data.sources.filter((x) => x.id === onlySkill)
                      : data.sources
                  }
                  busy={busy}
                  save={onlySkill ? saveForApp : saveSources}
                  paused={!setupDraft && data.syncPaused}
                  space={current.company || current.name}
                  viewLocal={() => switchTo("local")}
                />
              )}
            </LocalSyncOptions>
            {identity.shared && !!appSource?.librarySkills?.length && (
              <LibraryChoices
                source={appSource}
                setupDraft={setupDraft}
                busy={busy}
              />
            )}
          </div>
        )}
      {!view ? (
        <>
          {section === "local" && (
            <div className="skTip">
              <FolderSync size={18} />
              <span>
                {selectedCount
                  ? tr("已选 ") + selectedCount + tr(" 款软件")
                  : tr("可从 16 款 AI 软件自动同步 Skill")}{" "}

              </span>
              <button className="ltLink" onClick={() => switchTo("sources")}>
                {tr("管理同步来源")}
              </button>
              <button className="ltLink" disabled={busy} onClick={findProjects}>
                {t("查找 Codex 项目技能", "Find Codex project skills")}
                <ArrowRight size={14} />
              </button>
            </div>
          )}
          {section !== "sources" && !items.length && !busy && !err && (
            <div className="ltCard skEmpty">
              <FileText size={26} />
              <h3>
                {
                  {
                    local: tr("暂无本机 Skill"),
                    catalog: tr("企业还没有发布 Skill"),
                    vault: tr("暂无已批准的副本"),
                    requests: tr("暂无申请"),
                  }[section]
                }
              </h3>
              <p>
                {section === "local"
                  ? selectedCount
                    ? tr("请在「同步来源」查看各目录的状态。")
                    : t("选择同步来源，或查找 Codex 项目技能。", "Choose sync sources or find Codex project skills.")
                  : section === "catalog"
                    ? admin
                      ? tr("可从本机同步列表发布第一个版本。")
                      : tr("也可以从本机同步列表直接申请带走。")
                    : section === "requests" && admin
                      ? tr("员工提交后，在这里查看完整内容并作出决定。")
                      : tr("可在企业空间选择 Skill 提交申请。")}
              </p>
              {section === "catalog" && (
                <button className="btn" onClick={() => tab("local")}>
                  {tr("前往本机同步")}
                </button>
              )}
            </div>
          )}
          {items.map((row) => (
            <div className="ltCard skRow" key={row.id || row.sid + row.name}>
              <div className="skIcon">
                <FileText size={20} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>{rowTitle(row)}</strong>
                {attribution(row)}
                {row.state && (
                  <span className={"skState " + row.state}>
                    {labels[row.state]}
                  </span>
                )}
                <p>
                  {section === "local"
                    ? row.apps?.join(" · ") ||
                      row.cwd
                    : row.company ||
                      (row.employee &&
                        [
                          row.employee,
                          " → ",
                          row.recipient,
                          " · ",
                          row.target.slice(-6),
                        ].join("")) ||
                      tr("企业发布")}{" "}
                </p>
                <small>
                  {row.error ||
                    [
                      section === "local" &&
                        row.changed &&
                        (row.full ? tr("完整同步") : tr("仅正文")),
                      row.version && tr("版本 ") + short(row.version),
                      (row.changed || row.created) &&
                        when(row.changed || row.created),
                      row.feedback,
                    ]
                      .filter(Boolean)
                      .join("　")}
                </small>
                {section !== "requests" &&
                  (section !== "local" || row.changed) && (
                    <Dependencies
                      identity={identity}
                      section={section}
                      x={row}
                      go={go}
                      library={library}
                      update={setLibrary}
                    />
                  )}
              </div>
              <button
                className="btn"
                disabled={busy}
                onClick={() => preview(row)}
              >
                {section === "local" && !row.changed
                  ? tr("选择同步范围")
                  : row.error
                    ? tr("管理")
                    : row.state === "pending" && admin
                      ? tr("查看并审核")
                      : row.state
                        ? tr("查看申请")
                        : tr("查看文件")}
              </button>
            </div>
          ))}
        </>
      ) : (
        <div className="ltCard skDetail">
          {attribution(x)}
          {["local", "catalog", "vault"].includes(kind) && (
            <Dependencies
              identity={identity}
              section={kind}
              x={x}
              go={go}
              library={library}
              update={setLibrary}
            />
          )}
          {x.manualTwin && <p>{t("手动上传 · 可在分身详情中移除", "Uploaded manually · remove in Twin details")}</p>}
          {x.cwd && <p>{x.cwd}</p>}
          {x.apps && (
            <p>
              {tr("来自 ")}
              {x.apps.join(" · ")}
            </p>
          )}
          {x.employee && (
            <>
              <h3>
                {x.employee} → {x.recipient} · {x.target.slice(-6)}
              </h3>
              <p>
                {tr("申请理由　")}
                {x.reason}
              </p>
              <p>
                {labels[x.state]}　{when(x.created)}
                {tr(" 提交")}
                {x.decided && when(x.decided) + tr(" 处理")}　{x.reviewer}
              </p>
              {x.feedback && (
                <p>
                  {tr("审核意见　")}
                  {x.feedback}
                </p>
              )}
            </>
          )}
          {x.version && (
            <small title={x.version}>
              {tr("版本 ")}
              {short(x.version)}　{x.company || ""}　
              {x.name.startsWith("碰头共享库 · ")
                ? tExport()
                : x.packed
                  ? tr("完整 Skill")
                  : tr("仅 SKILL.md")}
            </small>
          )}
          {x.packed ? (
            <PackageFiles {...{ x, kind, admin, send, run, busy }} />
          ) : (
            x.body && <ReviewContent body={x.body} />
          )}
          {x.error && <p role="alert">{x.error}</p>}
          {kind === "watch" && (
            <>
              <h3>{tr("持续同步这个 Skill？")}</h3>
              <p>
                {tr(
                  "每 20 秒检查一次。完整同步会读取技能目录的脚本、引用资料、附件和以后新增的文件，包括隐藏文件。开启云端同步后会自动加密备份，不会自动执行。请先移除无关的敏感文件。",
                )}
              </p>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  commit(
                    "watch",
                    { enable: true, full: true },
                    tr("已开启完整同步"),
                  )
                }
              >
                {tr("确认完整同步")}
              </button>{" "}
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  commit("watch", { enable: true }, tr("已开启正文同步"))
                }
              >
                {tr("仅同步 SKILL.md")}
              </button>
            </>
          )}
          {kind === "stop" && (
            <>
              <p>
                {tr(
                  "停止后删除这个空间的本机文件缓存。原始文件、已发布版本和已提交申请不受影响。",
                )}
              </p>
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  commit(
                    "watch",
                    { enable: false },
                    tr("已停止同步并移除本机缓存"),
                  )
                }
              >
                {tr("确认停止同步")}
              </button>
            </>
          )}
          {form && work && !admin && (
            <>
              <h3>{tr("申请复制到个人账号")}</h3>
              <p>
                {tr(
                  "提交后，申请理由、接收账号及本页列出的全部文件会发给企业管理员。获批后系统立即复制到选定的个人账号。",
                )}
              </p>
              {targets.length ? (
                <>
                  <select
                    aria-label={tr("接收副本的个人账号")}
                    value={target}
                    onChange={(e) => T(e.target.value)}
                  >
                    <option value="">{tr("选择接收的个人账号")}</option>
                    {targets.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.name} · {p.id.slice(-6)}
                      </option>
                    ))}
                  </select>
                  {note(tr("说明用途和可带走的理由"))}
                  <button
                    className="btn primary"
                    disabled={busy || !target || !reason.trim()}
                    onClick={() =>
                      commit(
                        "apply",
                        { target, reason: reason.trim() },
                        tr("已提交企业审核，个人账号尚未收到文件。"),
                        "requests",
                      )
                    }
                  >
                    {tr("提交企业审核")}
                  </button>
                </>
              ) : (
                <button className="btn" onClick={() => go(5)}>
                  {tr("先登录或注册个人账号")}
                </button>
              )}
            </>
          )}
          {kind === "local" && admin && (
            <>
              {consent(
                tr("确认将此版本上传到企业库，全部在职成员都能查看全部文件。"),
              )}
              <button
                className="btn primary"
                disabled={!agree || busy}
                onClick={() =>
                  commit("publish", {}, tr("已发布此版本"), "catalog")
                }
              >
                {tr("发布到企业库")}
              </button>
            </>
          )}
          {kind === "catalog" && admin && (
            <>
              {consent(tr("下架后不再接受新申请，已有申请仍需审核。"))}
              <button
                className="btn"
                disabled={!agree || busy}
                onClick={() => commit("retire", {}, tr("已下架此版本"))}
              >
                {tr("下架版本")}
              </button>
            </>
          )}
          {kind === "local" && x.apps && (
            <div className="skFoot">
              <button
                className="ltLink"
                disabled={busy}
                onClick={() => switchTo("sources")}
              >
                {tr("管理同步来源 ")}
                <ArrowRight size={14} />
              </button>
            </div>
          )}
          {kind === "local" && !x.apps && !x.manualTwin && (
            <div className="skFoot ltRow">
              {!x.packed && (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => open({ kind: "watch", item: x })}
                >
                  {tr("改为完整同步")}
                </button>
              )}
              <button
                className="ltDanger"
                disabled={busy}
                onClick={() => open({ kind: "stop", item: x })}
              >
                {tr("停止同步")}
              </button>
            </div>
          )}
          {kind === "requests" &&
            (admin ? (
              <>
                <h3>{tr("审核决定")}</h3>
                {note(tr("填写审核意见，驳回时必填"))}
                {consent(
                  tr("我已核对文件和接收账号，同意将此版本永久复制到 ") +
                    x.recipient +
                    " · " +
                    x.target.slice(-6) +
                    "。",
                )}
                <div className="ltRow">
                  <button
                    disabled={busy || !agree}
                    className="btn primary"
                    onClick={() =>
                      commit(
                        "decide",
                        {
                          approve: true,
                          applicant: x.applicant,
                          target: x.target,
                          feedback: reason.trim(),
                        },
                        tr("已批准，个人副本已生成。"),
                      )
                    }
                  >
                    <Check size={16} />
                    {tr("批准并复制")}
                  </button>
                  <button
                    className="btn"
                    disabled={busy || !reason.trim()}
                    onClick={() =>
                      commit(
                        "decide",
                        {
                          approve: false,
                          applicant: x.applicant,
                          target: x.target,
                          feedback: reason.trim(),
                        },
                        tr("已驳回，未复制正文。"),
                      )
                    }
                  >
                    {tr("驳回申请")}
                  </button>
                </div>
              </>
            ) : (
              <button
                className="btn"
                disabled={busy}
                onClick={() => commit("cancel", {}, tr("已撤销申请"))}
              >
                {tr("撤销申请")}
              </button>
            ))}
          {kind === "vault" && (
            <>
              {x.packed ? (
                <InstallTargets
                  x={x}
                  targets={data.targets || []}
                  {...{ send, run, busy }}
                />
              ) : (
                <p>
                  {tr(
                    "旧版仅批准了 SKILL.md。如需脚本和附件，请从企业空间重新申请完整版本。",
                  )}
                </p>
              )}
              <div className="skFoot">
                <h3>{tr("另存到个人空间")}</h3>
                <p>{tr("只保存文件，不写入 AI 软件目录。")}</p>
              </div>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const res = await send("save", {
                      ...ref(x),
                      confirmed: true,
                    });
                    M(tr("已保存到 ") + res.path);
                    document.querySelector(".ltMain")?.scrollTo(0, 0);
                  })
                }
              >
                {x.packed ? tr("保存完整文件夹") : tr("保存 SKILL.md 到本机")}
              </button>
            </>
          )}
        </div>
      )}
      {err && (
        <div className="ltWarn" role="alert">
          {err}
        </div>
      )}
      {!setupDraft && (
        <div className="ltFoot">
          <ShieldCheck size={16} />
          {tr("已提交的文件保存在云端，服务端可读。请先移除密钥和客户信息。")}
        </div>
      )}
    </div>
  );
}
