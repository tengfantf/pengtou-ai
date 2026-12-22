import { useState, useEffect, useRef } from "react";
import { Eye } from "lucide-react";
import { api } from "./drivers";
import { tr } from "./language";
import { t } from "./workbench";

const categoryName = name => ({
  "记忆摘要": t("记忆摘要", "Overview"),
  "长期记忆": t("长期记忆", "Long-term memory"),
  "用户笔记": t("用户笔记", "User notes"),
  "任务摘要": t("任务摘要", "Task summaries"),
})[name] || name;

export function CodexPreview({ p, owner, shared, busy }) {
  const [preview, show] = useState(null);
  const [loading, wait] = useState(false);
  const panel = useRef(null);
  useEffect(() => {
    if (preview) panel.current?.scrollIntoView({block: "nearest"});
  }, [preview]);
  async function open() {
    if (preview) return show(null);
    wait(true);
    try {
      show(await api("codexPreview", { id: p.id, cxOwner: owner, shared: !!shared }));
    } catch (err) {
      show({error: err.message});
    } finally {
      wait(false);
    }
  }
  return <>
    <button type="button" className="ltLink cxPreviewToggle" disabled={!owner || busy || loading}
      aria-expanded={!!preview} onClick={open}>
      <Eye size={14} />
      {loading ? t("读取中…", "Loading…") : preview ? t("收起", "Close") : t("预览", "Preview")}
    </button>
    {owner && preview && <section className="cxPreview" ref={panel}>
      {preview.error ? <p role="alert">{preview.error}</p> : <>
        <small>{p.library
          ? t("每类最多展示两条摘录。预览不会保存。", "Up to two excerpts per category. Preview is not saved.")
          : t("从近期会话中抽取最多三组问答。预览不会保存。", "Up to three exchanges from recent sessions. Preview is not saved.")}</small>
        {preview.items.map(({q,a}, i) => <article key={i}><strong>{q}</strong><p>{a}</p></article>)}
        {!preview.items.length && <p>{t("暂无可预览的内容。", "No excerpts available.")}</p>}
        {!!preview.skipped && <p role="alert">{t("部分文件无法读取或过大。", "Some files are unreadable or too large.")}</p>}
      </>}
    </section>}
  </>;
}

export function CodexLibraryChoice({ p, checked, onChange, locked, saved, paused, children, ...preview }) {
  return <section className="cxLibraryChoice">
    <div className="cxSourceRow">
      <label className="cxLibraryLabel">
        <input type="checkbox" checked={checked} onChange={onChange}
          disabled={locked || (!p?.count && !checked)} />
        <strong>{t("Codex 记忆库", "Codex memory library")}</strong>
        {!!p?.count && <small>{p.count} {t("个文件", "files")}</small>}
      </label>
      {!!p?.count && <CodexPreview p={p} {...preview} />}
    </div>
    <div className="cxLibraryInfo">
      {p?.count ? <>
        <div>{Object.entries(p.categories).map(([name, count]) => <span key={name}>{categoryName(name)} {count}</span>)}</div>
        <p>{t("可能包含未勾选项目和其他账号的内容。保存后持续同步整个本机记忆库。", "Can include unselected projects and other accounts. Saving syncs the entire local memory library, including future changes.")}</p>
      </> : <p>{t("未发现记忆文件。请检查 Codex 的 memories_v2 或 memories 目录后重新检测。", "No memory files found. Check the Codex memories_v2 or memories folder and rescan.")}</p>}
      {saved && <p>{t("已索引 ", "Indexed ")}{p.indexed}{t(" 条", " excerpts")} · {paused || p.warning ? t("同步已暂停或受限", "Sync paused or limited") : t("增量同步中", "Sync enabled")}</p>}
      {p?.warning && <p role="alert">{tr(p.warning)}</p>}
    </div>
    {children}
  </section>;
}
