import { BookOpen, ChevronDown, RefreshCw } from "lucide-react";
import { t } from "./workbench";

export function ResourceTable({ total, count, heading, owner, empty, refresh, pending, children }) {
  const checking = t("正在检查云端更新…", "Checking for updates…");
  return <>
    <div className="memoryCount">
      {pending ? <span role="status">{checking}</span> : <span>{count}</span>}
      {refresh && <button aria-label={t("刷新", "Refresh")} disabled={pending} onClick={refresh}>
        <RefreshCw size={15} />
      </button>}
    </div>
    <div className={"ltCard ltList memoryTable" + (owner ? " linkedCatalog" : "")}>
      {total ? <>
        <div className="memoryColumns">
          <span>{heading}</span>
          <span>{owner || t("所属分身", "Twin")}</span>
        </div>
        {children}
      </> : <div className="memoryEmpty"><BookOpen size={24} />{pending ? t("本机暂无内容", "No local items") : empty}</div>}
    </div>
  </>;
}

export function ResourceRow({ title, body, names, missing, attribution, className = "", children }) {
  const label = names?.join(t("、", ", "));
  return (
    <details className={"memoryRow " + className}>
      <summary>
        <div className="memoryText">
          <strong>{title}</strong>
          {body && body !== title && <span> · {body}</span>}
        </div>
        <div className="memoryOwners">
          {attribution || <span title={label || missing} className={"twinAttribution" + (label ? "" : " unassigned")}>
            {label || missing || t("待绑定", "Unassigned")}
          </span>}
        </div>
        <ChevronDown size={15} />
      </summary>
      {children}
    </details>
  );
}
