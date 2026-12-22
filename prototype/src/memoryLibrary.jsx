import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "./drivers";
import { ResourceRow, ResourceTable } from "./resourceList";
import { ExportToLibrary, SaveCopy, libraryPage } from "./exports";
import { useSharedTwins } from "./resourceTwins";
import { displayTwin, roster } from "./twins";
import { tr } from "./language";
import { t } from "./workbench";

const pageSize = 20;

function MemoryRow({ item, state, identity, linked, go, run, busy, reload }) {
  const [confirm, setConfirm] = useState(false);
  const copy = item.approval;
  const imported = String(item.id).startsWith("import-");
  const names = item.twinNames || (identity.shared
    ? (linked || []).filter(p => p.memoryIds?.includes(item.sid)).map(p => p.name)
    : state && roster(state).filter(p => item.twinIds?.includes(p.id)).map(displayTwin));
  return (
    <ResourceRow title={item.q} body={item.a} names={names}
      missing={!names ? tr("正在加载…") : identity.shared ? t("未记录", "Unknown") : t("待绑定", "Unassigned")}>
      <div className="memoryActions">
        {copy ? (
          <SaveCopy kind="memory" {...{ copy, reload }} />
        ) : (
          <>
            <ExportToLibrary kind="memory" {...{ item, identity, go }} />
            {!identity.shared && item.sid && names?.length === 0 && (
              <button className="ltLink" onClick={() => go(2)}>{t("绑定分身", "Assign twin")}</button>
            )}
            {item.private && (
              <button className="ltLink" onClick={() => go(1, "twin:" + item.twinIds[0])}>
                {t("管理分身记忆", "Manage twin memory")}
              </button>
            )}
            {(item.id > 0 || imported) && (confirm ? <>
              <button onClick={() => setConfirm(false)}>{tr("取消")}</button>
              <button className="ltDanger" disabled={!!busy} onClick={async () => {
                if (await run("hide", { id: item.id })) reload();
              }}>
                {imported ? t("确认移除本机副本", "Remove local copy") :
                  t("移除问答和关联的提炼结果", "Remove exchange and derived entries")}
              </button>
            </> : (
              <button className="ltLink" onClick={() => setConfirm(true)}>
                <Trash2 size={14} />{tr("移除记忆")}
              </button>
            ))}
          </>
        )}
      </div>
    </ResourceRow>
  );
}

export function MemoryLibrary(props) {
  const { state, identity } = props;
  const shared = !!identity.shared;
  const linked = useSharedTwins(identity);
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(null);
  const [error, setError] = useState("");
  const reload = () => setRevision(n => n + 1);
  // Fetch the list in parallel with the first status, then track index changes.
  const signature = state && JSON.stringify([state.total, state.changed,
    state.mind?.version, state.mind?.shared, state.mind?.counts]);
  const previous = useRef(null);
  useEffect(() => {
    if (!signature) return;
    if (previous.current && previous.current !== signature) reload();
    previous.current = signature;
  }, [signature]);
  useEffect(() => {
    let live = true;
    const space = identity.v.space;
    async function load() {
      const result = await libraryPage({
        kind: "memory", shared, space, offset, size: pageSize, fresh: revision > 0,
        live: () => live,
        preview: local => setPage(old => old ?? local),
        load: start => api("list", { view: "library", shared, space, offset: start }),
      });
      if (!live) return;
      if (offset && offset >= result.total) return setOffset(0);
      setPage(result);
      setError(result.warning);
    }
    load().catch(e => {
      if (live) {
        setPage(null);
        setError(e.message);
      }
    });
    return () => { live = false; };
  }, [identity.v.space, shared, offset, revision]);
  return (
    <>
      {error && <div className="ltWarn" role="alert">
        {error} <button className="ltLink" onClick={reload}>{t("重试", "Retry")}</button>
      </div>}
      {!page ? !error && <p role="status">{tr("正在加载…")}</p> : <>
        <ResourceTable total={page.total} pending={page.partial}
          count={t(`共 ${page.total} 条记忆`, `${page.total} ${page.total === 1 ? "memory" : "memories"}`)}
          heading={t("记忆内容", "Memory")}
          refresh={shared ? reload : undefined}
          empty={shared ? t("暂无共享记忆", "No shared memories yet") : t("暂无记忆", "No memories yet")}>
          {page.items.map(item => <MemoryRow key={item.id} {...props} {...{ item, linked, reload }} />)}
        </ResourceTable>
        {page.total > pageSize && <div className="memoryPages">
          <button className="btn" disabled={!offset} onClick={() => setOffset(offset - pageSize)}>{tr("上一页")}</button>
          {1 + offset / pageSize} / {Math.ceil(page.total / pageSize)}
          <button className="btn" disabled={offset + pageSize >= page.total} onClick={() => setOffset(offset + pageSize)}>{tr("下一页")}</button>
        </div>}
      </>}
    </>
  );
}
