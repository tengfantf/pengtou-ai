import { t } from "./workbench";

export function SkillApproval({ pending, windows, busy, cancel, run, name }) {
  return (
    <>
      <h3>
        {name} · {pending.artifact?.nativePrompt ? t("豆包原生文生图", "Doubao text to image") : pending.entry}
      </h3>
      {pending.folder && (
        <>
          <p className="ltWarn">
            {pending.artifact
              ? t("仅新建下方作品，不覆盖同名文件。技能脚本无法访问保存目录。", "Creates a new file only. The skill script cannot access this folder or overwrite an existing file.")
              : pending.access === "write"
              ? t(
                  "脚本可读取、新建、覆盖或删除这个目录及子目录中的文件。改动可能无法撤销，请先检查脚本。",
                  "The script can read, create, overwrite or delete files throughout this folder. Review it first. Changes may be permanent.",
                )
              : t(
                  "脚本可读取这个目录及子目录中的文件，不能修改文件。",
                  "The script can read this folder and its contents but cannot modify them.",
                )}
          </p>
          <pre dir="ltr">{pending.folder}</pre>
          {windows && (
            <p>
              {t(
                "在工作副本中执行。允许读写时，脚本正常退出后将变更写回原目录。",
                "Runs on a copy. Approved writes are applied on successful exit.",
              )}
            </p>
          )}
        </>
      )}
      {pending.network && (
        <section className="skillScope">
          <b>{t("允许联网", "Allow network access")}</b>
          <p>
            {windows
              ? t(
                  "允许访问互联网，不限定网站。",
                  "Allows internet access to any site.",
                )
              : t(
                  "允许连接任意服务器的 TCP 80 和 443 端口，包括局域网。",
                  "Allows TCP ports 80 and 443 to any server, including LAN servers.",
                )}
          </p>
          <p className="ltWarn">
            {pending.folder
              ? t(
                  "脚本可能发送技能包及所选目录中的文件内容。",
                  "The script could transmit skill and folder contents.",
                )
              : t(
                  "脚本可能发送任务参数和技能包内容。",
                  "The script could transmit arguments and skill contents.",
                )}
          </p>
        </section>
      )}
      {pending.external && (
        <section className="skillScope">
          <b>{t("允许启动外部程序", "Allow external programs")}</b>
          <p>
            {windows
              ? t(
                  "允许启动 Windows 隔离环境中可用的程序，不限程序名。",
                  "Allows any program accessible inside the Windows container.",
                )
              : t(
                  "仅允许以下外部程序。",
                  "Allows the following external programs.",
                )}
          </p>
          {!windows && <pre dir="ltr">{pending.binaries.join("\n")}</pre>}
          <p>
            {t(
              "由脚本决定调用次数和参数，子程序共享本次已确认的目录与联网权限。",
              "Scripts choose arguments and invocation count. Child programs share this run’s permissions.",
            )}
          </p>
        </section>
      )}
      {pending.artifact?.nativePrompt ? (
        <section className="skillScope">
          <b>豆包工作 · {pending.nativeAccount} · {pending.artifact.filename}</b>
          <p>{t("将在豆包工作发送下方描述并请求生成一张图片，任务会保存在豆包中，可能消耗额度。请先打开空白的新工作任务，选择本地电脑并展开侧栏。", "Sends this description to Doubao Work for one image. Doubao retains the task and may charge quota. Open a blank local task with its sidebar expanded.")}</p>
          <pre>{pending.artifact.nativePrompt}</pre>
        </section>
      ) : pending.artifact ? (
        <section className="skillScope">
          <b>{pending.artifact.filename}</b>
          <p>{pending.artifact.ratio || "16:9"} · {pending.artifact.color} · {pending.artifact.paper}</p>
          <pre>{(pending.artifact.slides || [pending.artifact]).map((page, i) =>
            [pending.artifact.slides ? (i + 1) + ". " + page.title : page.title, ...page.lines].join("\n")
          ).join("\n\n")}</pre>
        </section>
      ) : <>
      <b>{t("执行参数", "Arguments")}</b>
      <pre dir="ltr">{JSON.stringify(pending.args)}</pre>
      <details>
        <summary>
          {t("查看入口脚本（前 32 KiB）", "Review script (first 32 KiB)")}
        </summary>
        <pre dir="ltr">{pending.source}</pre>
      </details>
      </>}
      <p>
        {t(
          "仅授权本次执行，3 分钟内确认有效。",
          "One run only. Confirm within 3 minutes.",
        )}
      </p>
      <footer>
        <button className="btn" disabled={busy} onClick={cancel}>
          {t("取消", "Cancel")}
        </button>
        <button className="btn primary" disabled={busy} onClick={run}>
          {busy
            ? t("正在执行…", "Running…")
            : t("确认执行一次", "Confirm once")}
        </button>
      </footer>
    </>
  );
}
