import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileText, Film, Image, LoaderCircle, Paperclip, X } from "lucide-react";
import { api } from "./drivers";
import { Modal, t } from "./workbench";

// Group and display timestamps in the viewer's local time, including across midnight.
const pad = n => String(n).padStart(2, "0");

export function DayDivider({ sent, previousSent }) {
  const date = new Date(sent);
  if (!Number.isFinite(date.getTime()) || date.toDateString() === new Date(previousSent).toDateString())
    return null;
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
  return <div className="imDayDivider"><time dateTime={day}>{day}</time></div>;
}

export function MessageInfo({ author, sent, detail }) {
  const date = new Date(sent);
  return (
    <small className="imMessageInfo">
      <span className="imAuthor" data-agent={!!detail}>{author}{detail}</span>
      {Number.isFinite(date.getTime()) && (
        <time dateTime={date.toISOString()}>{pad(date.getHours())}:{pad(date.getMinutes())}</time>
      )}
    </small>
  );
}

export function Message({ author, sent, previousSent, mine, avatar, detail, children }) {
  return (
    <>
      <DayDivider sent={sent} previousSent={previousSent} />
      <div className={"imMsg" + (mine ? " mine" : "")}>
        {avatar}
        <MessageInfo author={author} sent={sent} detail={detail} />
        <div>{children}</div>
      </div>
    </>
  );
}

export function SendStatus({ since, children }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - since) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return (
    <div className="imSendStatus" role="status">
      <LoaderCircle className="ptRotate" size={15} aria-hidden="true" />
      {children}
      {seconds >= 3 && <span aria-hidden="true">{seconds}{t(" 秒", "s")}</span>}
    </div>
  );
}

const chunk = 672 * 1024;
const limit = 32 * 1024 * 1024;
const mediaTypes = new Map(
  Object.entries({
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    avif: "image/avif",
    bmp: "image/bmp",
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
  })
);
const mediaType = (name) => mediaTypes.get(name.split(".").pop().toLowerCase());
function FileInfo({ file }) {
  const type = mediaType(file.name);
  const Icon = !type ? FileText : type.startsWith("image") ? Image : Film;
  const n = file.size;
  return (
    <>
      <Icon size={20} aria-hidden="true" />
      <span className="imFileName">
        <b dir="auto" title={file.name}>
          {file.name}
        </b>
        <small>
          {n < 1024
            ? n + " B"
            : n < 1048576
            ? (n / 1024).toFixed(1) + " KiB"
            : (n / 1048576).toFixed(1) + " MiB"}
        </small>
      </span>
    </>
  );
}

export function AttachButton({ disabled, select, error }) {
  const input = useRef(null);
  const label = t(
    "发送附件（图片、视频、文件，最大 32 MiB）",
    "Attach an image, video or file (up to 32 MiB)"
  );
  function change(e) {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (!file.size || file.size > limit)
      return error(t("请选择非空文件，最大 32 MiB。", "Choose a non-empty file up to 32 MiB."));
    if (!file.name.trim() || file.name.length > 200 || /[\p{C}/\\:]/u.test(file.name))
      return error(
        t("请缩短文件名或移除特殊字符后再试。", "Shorten the filename or remove special characters.")
      );
    error("");
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
      n.toString(16).padStart(2, "0")
    ).join("");
    select({ file, id });
  }
  return (
    <>
      <button
        type="button"
        className="imPaperclip"
        title={label}
        aria-label={label}
        disabled={disabled}
        onClick={() => {
          input.current.dataset.choosing = "true";
          input.current.click();
        }}
      >
        <Paperclip size={18} />
      </button>
      <input hidden type="file" ref={input} onChange={change} className="imFileInput" />
    </>
  );
}

export function FileDraft({ item, progress, remove, disabled, privateChat }) {
  if (!item) return null;
  return (
    <div className="imFileDraft">
      <FileInfo file={item.file} />
      {progress != null ? (
        <span role="status">{progress}%</span>
      ) : (
        <>
          {privateChat && (
            <small>
              {t(
                "仅保存到对话，模型不会读取附件。",
                "Saved to chat only. The model won’t read the file."
              )}
            </small>
          )}
          <button
            type="button"
            aria-label={t("移除附件", "Remove attachment")}
            disabled={disabled}
            onClick={remove}
          >
            <X size={15} />
          </button>
        </>
      )}
    </div>
  );
}

const transfer = async (space, command, fields) =>
  (await api("team", { space, action: "accounts", command: "im_file_" + command, ...fields })).result;
const encode = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
export async function upload(space, target, { file, id }, progress) {
  progress(0);
  for (let start = 0; start < file.size; start += chunk) {
    const data = await encode(file.slice(start, start + chunk));
    const result = await transfer(space, "put", {
      ...target,
      attachment: id,
      name: file.name,
      size: file.size,
      part: start / chunk,
      data,
    });
    if (!result?.ok) throw Error(t("附件上传失败，请重试。", "Upload failed. Please retry."));
    progress(Math.floor(Math.min(1, (start + chunk) / file.size) * 100));
  }
}

export function FileCard({ space, file, twinId }) {
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview]
  );
  const type = mediaType(file.name);
  async function load(save) {
    if (progress != null || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > limit)
      return;
    setProgress(0);
    setError("");
    try {
      const parts = [];
      for (let start = 0; start < file.size; start += chunk) {
        const { data } = await transfer(space, "get", {
          ...(twinId ? { twinId } : { cid: file.cid }),
          attachment: file.id,
          part: start / chunk,
        });
        if (!alive.current) return;
        const raw = atob(data);
        if (raw.length !== Math.min(chunk, file.size - start))
          throw Error(t("附件不完整，请重试。", "Incomplete download. Please retry."));
        parts.push(save ? data : Uint8Array.from(raw, (c) => c.charCodeAt(0)));
        setProgress(Math.floor(Math.min(1, (start + chunk) / file.size) * 100));
      }
      if (save) await api("saveAttachment", { space, name: file.name, data: parts.join("") });
      else setPreview(URL.createObjectURL(new Blob(parts, { type })));
    } catch (e) {
      setError(e.message);
    } finally {
      setProgress(null);
    }
  }
  const save = t("另存为", "Save as");
  return (
    <>
      <span className="imFileCard">
        <button type="button" disabled={progress != null} onClick={() => load(!type)}>
          <FileInfo file={file} />
          <span>{progress != null ? progress + "%" : type ? t("预览", "Preview") : save}</span>
        </button>
        {type && (
          <button
            type="button"
            title={save}
            aria-label={save}
            disabled={progress != null}
            onClick={() => load(true)}
          >
            <Download size={16} />
          </button>
        )}
      </span>
      {error && (
        <small className="imFailure" role="alert">
          {error}
        </small>
      )}
      {preview &&
        createPortal(
          <Modal title={file.name} close={() => setPreview(null)}>
            <div className="imMedia">
              {type.startsWith("image") ? (
                <img src={preview} alt={file.name} onError={unsupported} />
              ) : (
                <video src={preview} controls playsInline onError={unsupported} />
              )}
            </div>
          </Modal>,
          document.body
        )}
    </>
  );
  function unsupported() {
    setPreview(null);
    setError(t("无法预览此格式，可另存后打开。", "Preview unavailable. Save the file to open it."));
  }
}
