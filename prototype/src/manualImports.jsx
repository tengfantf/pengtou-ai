import { useState } from "react";
import { FileUp, Plug, BookOpen, X } from "lucide-react";
import { Modal, t } from "./workbench";
import { ManualPlugin } from "./mcp-library";

const size = (text) => new TextEncoder().encode(text).length;
const typeLabel = (kind) =>
  kind === "skill" ? t("技能", "Skill") : t("记忆", "Memory");

async function readUpload(file, kind, accept) {
  if (!accept.split(",").some((ext) => file.name.toLowerCase().endsWith(ext)))
    throw Error(t("不支持此文件格式。", "Unsupported file type."));
  if (file.size > 32768)
    throw Error(t("文件不能超过 32 KB。", "Maximum file size is 32 KB."));
  const body = new TextDecoder("utf-8", { fatal: true })
    .decode(await file.arrayBuffer())
    .trim();
  if (!body || body.includes("\0"))
    throw Error(t("文件为空或不是文本。", "This file is empty or not text."));
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(body))
    throw Error(t("请移除文本中的控制字符。", "Remove control characters."));

  const title =
    kind === "skill" &&
    (body.match(/^name:[ \t]*['"]?([^\r\n'"]+)/m)?.[1]?.trim() ||
      body.match(/^#[ \t]+(.+)$/m)?.[1]?.trim());
  const label = title || file.name.replace(/\.[^.]+$/, "").trim() || file.name;
  const name = Array.from(label.replace(/[\p{C}\p{Z}]+/gu, " ").trim())
    .slice(0, 60)
    .join("")
    .trim();
  if (!name) throw Error(t("请修改文件名。", "Rename the file."));
  return { kind, name, body };
}

function Upload({ kind, close, uploads, skills, add }) {
  const skill = kind === "skill";
  const [entries, setEntries] = useState([]);
  const [error, warn] = useState("");
  const [reading, setReading] = useState(false);
  const accept = skill ? ".md,.markdown" : ".txt,.md,.markdown,.json";
  async function read(event) {
    const input = event.currentTarget;
    const files = Array.from(input.files);
    setEntries([]);
    warn("");
    if (!files.length) return;
    setReading(true);
    let filename = "";
    try {
      if (uploads.length + files.length > 16)
        throw Error(
          t(
            "记忆和技能合计最多 16 个文件。",
            "Up to 16 files across memory and skills.",
          ),
        );
      const batch = [];
      const existing = uploads.filter((x) => x.kind === kind);
      const seen = new Set(
        skill
          ? [...skills, ...existing].map((x) => x.name)
          : existing.map((x) => x.body),
      );
      let total = uploads.reduce((n, x) => n + size(x.body), 0);
      for (const file of files) {
        filename = file.name;
        const entry = await readUpload(file, kind, accept);
        total += size(entry.body);
        if (total > 131072)
          throw Error(
            t(
              "记忆和技能合计不能超过 128 KB。",
              "Memory and skills cannot exceed 128 KB in total.",
            ),
          );
        const key = skill ? entry.name : entry.body;
        if (seen.has(key))
          throw Error(
            skill
              ? t(
                  "技能名称重复，请修改文件中的名称或标题。",
                  "Duplicate skill name. Change the name or heading in the file.",
                )
              : t("记忆内容重复。", "Duplicate memory content."),
          );
        seen.add(key);
        batch.push(entry);
      }
      setEntries(batch);
    } catch (e) {
      input.value = "";
      const message =
        e instanceof TypeError
          ? t("请使用 UTF-8 文本文件。", "Use a UTF-8 text file.")
          : e.message;
      warn(filename ? filename + " · " + message : message);
    } finally {
      setReading(false);
    }
  }
  function save(e) {
    e.preventDefault();
    if (reading || !entries.length) return;
    add(entries);
    close();
  }
  return (
    <Modal
      title={
        skill ? t("上传技能", "Upload skill") : t("上传记忆", "Upload memory")
      }
      close={close}
      busy={reading}
    >
      <form className="manualUpload" onSubmit={save}>
        <label>
          <span className="ltHint">
            {skill
              ? t("Markdown（含 SKILL.md）", "Markdown (including SKILL.md)")
              : t("TXT、Markdown 或 JSON", "TXT, Markdown or JSON")}
            {t(
              " · 可多选 · UTF-8 · 每个最多 32 KB",
              " · Multi-select · UTF-8 · 32 KB per file",
            )}
          </span>
          <input
            type="file"
            aria-label={t("选择文件", "Choose files")}
            multiple
            accept={accept}
            disabled={reading}
            onChange={read}
          />
        </label>
        {error && (
          <p className="ltWarn" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button
            type="button"
            className="btn"
            disabled={reading}
            onClick={close}
          >
            {t("取消", "Cancel")}
          </button>
          <button className="btn primary" disabled={reading || !entries.length}>
            {t("添加到分身", "Add to twin")}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function ManualImports({
  identity,
  uploads,
  setUploads,
  plugins,
  setPlugins,
  skills,
  savedCount,
  busy,
}) {
  const [kind, open] = useState("");
  const close = () => open("");
  return (
    <section className="manualImports">
      <div className="manualActions">
        <b>{t("手动接入", "Add manually")}</b>
        <button
          className="btn"
          type="button"
          disabled={busy}
          onClick={() => open("memory")}
        >
          <FileUp size={16} />
          {t("上传记忆", "Upload memory")}
        </button>
        <button
          className="btn"
          type="button"
          disabled={busy}
          onClick={() => open("skill")}
        >
          <BookOpen size={16} />
          {t("上传技能", "Upload skill")}
        </button>
        <button
          className="btn"
          type="button"
          disabled={busy}
          onClick={() => open("plugin")}
        >
          <Plug size={16} />
          {t("添加插件（MCP）", "Add plugin (MCP)")}
        </button>
      </div>
      <p className="ltHint">
        {t(
          "导入记忆和技能时不调用模型。开启云端同步后会自动加密备份。处理时默认使用该分身的模型。",
          "Imports use no model. Cloud sync automatically encrypts and backs up imported memories and skills. Processing uses this twin’s model by default.",
        )}
      </p>
      {savedCount > 0 && (
        <div className="manualItem">
          <span>
            {t(
              `已上传 ${savedCount} 条记忆`,
              `${savedCount} uploaded memory entries`,
            )}
          </span>
          <small>{t("在记忆库中查看", "View in Memory")}</small>
        </div>
      )}
      {skills
        .filter((x) => x.tool === "manual")
        .map((x) => (
          <div className="manualItem" key={x.id}>
            <span>
              {typeLabel("skill")} · {x.name}
            </span>
            <small>{t("已保存", "Saved")}</small>
          </div>
        ))}
      {uploads.map((x, j) => (
        <div className="manualItem" key={j}>
          <span>
            {typeLabel(x.kind)} · {x.name}
          </span>
          <small>{t("待保存", "Pending")}</small>
          <button
            type="button"
            aria-label={t("移除 ", "Remove ") + x.name}
            disabled={busy}
            onClick={() => setUploads(uploads.filter((y) => y !== x))}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      {kind && kind !== "plugin" && (
        <Upload
          {...{ kind, close, uploads, skills }}
          add={(batch) => setUploads((current) => [...current, ...batch])}
        />
      )}
      <ManualPlugin
        {...{ identity, plugins, setPlugins, busy, close }}
        adding={kind === "plugin"}
      />
    </section>
  );
}
