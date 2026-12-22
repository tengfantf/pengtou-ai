import { locale } from "./language";

export function SelectAll({
  candidates,
  selected,
  change,
  busy,
  scope,
  summary,
  extraChecks = [],
}) {
  const keys = new Set(candidates);
  const checked = selected.filter((id) => keys.has(id)).length;
  const total = keys.size + extraChecks.length;
  const selectedCount = checked + extraChecks.filter(Boolean).length;
  const all = total > 0 && selectedCount === total;
  const en = locale === "en-US";
  return (
    <div className="bulkSelect">
      <label>
        <input
          type="checkbox"
          checked={all}
          ref={(node) => {
            if (node) node.indeterminate = selectedCount > 0 && !all;
          }}
          disabled={!!busy || !total}
          onChange={() => {
            const next = all
              ? selected.filter((id) => !keys.has(id))
              : [...new Set([...selected, ...keys])];
            if (extraChecks.length) change(next, !all);
            else change(next);
          }}
        />
        {all ? (en ? "Deselect all" : "取消全选") : en ? "Select all" : "全选"}
      </label>
      <span>
        {summary ? (
          summary(checked, keys.size)
        ) : (
          <>
            {scope} · {en ? "Selected" : "已选"} {checked} / {keys.size}
          </>
        )}
      </span>
    </div>
  );
}
