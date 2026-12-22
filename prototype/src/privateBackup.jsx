import { useEffect, useState } from "react";
import { api } from "./drivers";
import { Modal, t } from "./workbench";
import { locale } from "./language";

export function PrivateBackup({ space, close, enabled, initialRow, restored }) {
  const [data, setData] = useState(null);
  const [target, setTarget] = useState(
    initialRow ? { mode: "plugins", row: initialRow } : null
  );
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [report, setReport] = useState(null);
  const date = (row) => new Date(row.created * 1000).toLocaleString(locale);
  const call = async (mode, args = {}) =>
    (
      await api("team", {
        action: "accounts",
        command: "privateBackup",
        space,
        mode,
        confirmed: true,
        ...args,
      })
    ).result;
  async function run(fn) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    run(async () => setData(await call("list")));
  }, []);
  const rows = [...(data?.automatic || []), ...(data?.backups || [])];
  const needsCode =
    target && target.mode !== "delete" && !target.row.managed && target.row.device !== data?.local;
  function change(next) {
    setTarget(next);
    setPassword("");
    setCode("");
    setError("");
    setMessage("");
    setReport(null);
  }
  function submit() {
    run(async () => {
      const { mode, row } = target;
      let result = await call(mode, {
        id: row.device || row.id,
        ...(row.device ? { code: password } : { password }),
      });
      if (mode === "plugins") {
        setPassword("");
        while (result.pending) {
          await new Promise((resolve) => setTimeout(resolve, 750));
          result = await call("pluginStatus");
        }
        change(null);
        setReport(result);
        restored?.();
        return;
      }
      change(null);
      if (mode === "delete") {
        setData(await call("list"));
        setMessage(t("已删除云端备份。", "Cloud backup deleted."));
      } else
        setMessage(
          t("已解密并保存至 ", "Decrypted and saved to ") + result.path
        );
    });
  }
  return (
    <Modal
      title={
        target?.mode === "plugins"
          ? t("换机恢复插件", "Restore plugins")
          : t("加密备份", "Encrypted backups")
      }
      busy={busy}
      close={close}
    >
      <div className="privateBackup">
        {!target ? (
          <>
            <p>
              {t(
                "每台设备保留最近一份完整备份。登录同一空间即可恢复托管备份。未迁移的旧备份仍需原设备恢复码或密码。",
                "Each device keeps its latest complete backup. Sign in to the same space to restore managed backups. Older backups may require a recovery code or password."
              )}
            </p>
            {data?.local && (
              <button
                className="ltLink"
                disabled={busy}
                onClick={() =>
                  code
                    ? setCode("")
                    : run(async () => setCode((await call("code")).code))
                }
              >
                {code
                  ? t("隐藏恢复码", "Hide recovery code")
                  : t("查看本机恢复码", "Show this device’s recovery code")}
              </button>
            )}
            {code && (
              <label>
                {t(
                  "请单独保管恢复码，不要发送给他人。",
                  "Keep this recovery code private and separate."
                )}
                <input
                  readOnly
                  value={code}
                  onFocus={(e) => e.target.select()}
                />
              </label>
            )}
            <button
              className="ltLink"
              disabled={busy}
              onClick={() => run(() => call("folder"))}
            >
              {t("打开额外文件备份目录", "Open folder for extra files")}
            </button>
            {report && (
              <div role="status">
                <p>
                  {t(
                    `已连接 ${report.connected} 个插件，仅恢复配置 ${report.configured} 个。`,
                    `Connected ${report.connected} plugins. Restored settings only for ${report.configured}.`
                  )}
                </p>
                {!!report.login.length && (
                  <p>
                    {t(
                      "需在插件管理中登录或确认授权的服务有 ",
                      "Sign in or confirm access in Plugins for "
                    )}
                    {report.login.join("、")}
                  </p>
                )}
                {!!report.retry.length && (
                  <p>
                    {t(
                      "暂时无法核验，稍后可重试恢复 ",
                      "Verification unavailable. Retry later for "
                    )}
                    {report.retry.join("、")}
                  </p>
                )}
                {!!report.skipped.length && (
                  <p>
                    {t(
                      "不兼容或受限的插件已跳过 ",
                      "Skipped incompatible or restricted plugins "
                    )}
                    {report.skipped.join("、")}
                  </p>
                )}
              </div>
            )}
            {rows.map((row) => (
              <div className="acLine" key={row.device || row.id}>
                <div className="acGrow">
                  {row.device
                    ? row.device === data.local
                      ? t("本机", "This device")
                      : t("其他设备", "Other device") +
                        " · " +
                        row.device.slice(0, 6)
                    : t("旧版备份", "Previous backup")}
                  <small>
                    {row.managed ? t("服务端托管 · ", "Managed · ") : ""}{date(row)} · {Math.ceil((row.size * 3) / 4096)} KB
                  </small>
                </div>
                {row.device && row.device !== data.local && (
                  <button
                    className="ltLink"
                    disabled={busy}
                    onClick={() => change({ mode: "plugins", row })}
                  >
                    {t("恢复插件", "Restore plugins")}
                  </button>
                )}
                <button
                  className="ltLink"
                  disabled={busy}
                  onClick={() => change({ mode: "restore", row })}
                >
                  {row.device && row.device !== data.local
                    ? t("导出 ZIP", "Export ZIP")
                    : t("恢复", "Restore")}
                </button>
                <button
                  className="ltDanger"
                  disabled={busy}
                  onClick={() => change({ mode: "delete", row })}
                >
                  {t("删除", "Delete")}
                </button>
              </div>
            ))}
            {!rows.length && !error && (
              <small>
                {busy
                  ? t("读取中…", "Loading…")
                  : t(
                      "本空间暂无已完成的备份。",
                      "No completed backups in this space."
                    )}
              </small>
            )}
          </>
        ) : (
          <>
            <strong>{date(target.row)}</strong>
            {target.mode === "delete" ? (
              <p>
                {t(
                  "将永久删除这份云端备份。",
                  "This cloud backup will be permanently deleted."
                )}
                {enabled &&
                  target.row.device === data.local &&
                  t(
                    "自动同步仍开启，下次同步会重新备份本机内容。",
                    "Automatic sync will back up this device again next time."
                  )}
              </p>
            ) : target.mode === "plugins" ? (
              <p>
                {t(
                  "将插件配置合并到本空间，保留本机已有授权。可能打开浏览器核对原账号，支持免交互登录的服务将自动连接。旧版授权和手填令牌可能需要重新登录。不会导出对话或执行插件操作。",
                  "Merge plugin settings without replacing existing access. Your browser may open to verify the original account. Compatible services reconnect automatically. Older grants and manually entered tokens may require sign-in. No chats are exported or tools run."
                )}
              </p>
            ) : (
              <p>
                {t(
                  "将解密后的 ZIP 文件保存到本机下载文件夹。文件可能包含凭证，请妥善保管。",
                  "The decrypted ZIP will be saved to Downloads. Keep it safe as it may contain credentials."
                )}
              </p>
            )}
            {needsCode && (
              <label>
                {target.row.device
                  ? t("原设备恢复码", "Original device recovery code")
                  : t("旧版备份密码", "Original backup password")}
                <input
                  type="password"
                  autoComplete="off"
                  maxLength={256}
                  value={password}
                  disabled={busy}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}
          </>
        )}
        {message && <p role="status">{message}</p>}
        {error && (
          <div className="ltWarn" role="alert">
            {error}
          </div>
        )}
      </div>
      <footer>
        <button
          className="btn"
          disabled={busy}
          onClick={() => (target ? change(null) : close())}
        >
          {target ? t("取消", "Cancel") : t("关闭", "Close")}
        </button>
        {target && (
          <button
            className={
              "btn " +
              (target.mode === "delete" ? "wbConfirmLogout" : "primary")
            }
            disabled={busy || (needsCode && !password.trim())}
            onClick={submit}
          >
            {busy
              ? t("处理中…", "Working…")
              : target.mode === "delete"
              ? t("确认删除", "Delete")
              : target.mode === "plugins"
              ? t("解锁并恢复插件", "Unlock and restore plugins")
              : t("解密并保存", "Decrypt and save")}
          </button>
        )}
      </footer>
    </Modal>
  );
}
