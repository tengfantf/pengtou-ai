import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Cloud, LockKeyhole, RefreshCw } from "lucide-react";
import { api } from "./drivers";
import { Modal, t } from "./workbench";
import { locale } from "./language";
import { PrivateBackup } from "./privateBackup";

// Desk is keyed by the login, space and activation epoch. A bridge request
// always carries that exact epoch, including automatic retries.
export function useResourceSync(v) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const pending = useRef(false);
  const [migration, offer] = useState(null);
  async function run(mode) {
    if (pending.current || v.locked) return;
    pending.current = true;
    setBusy(mode);
    setError("");
    try {
      const result = await api("team", {
        action: "accounts",
        command: "resourceSync",
        space: v.space,
        mode,
        revision: state?.revision,
      });
      if (typeof result.result?.enabled !== "boolean")
        throw Error(
          t("暂时无法读取云端状态。", "Cloud status is unavailable.")
        );
      setState(result.result);
    } catch (e) {
      setError(e.message);
      // A network error can occur after a toggle has been committed.
      if (mode !== "auto" || !state) {
        try {
          const { result } = await api("team", {
            action: "accounts",
            command: "resourceSync",
            space: v.space,
            mode: "status",
          });
          if (typeof result?.enabled === "boolean") setState(result);
        } catch {
          setState(null);
        }
      }
    } finally {
      pending.current = false;
      setBusy("");
    }
  }
  useEffect(() => {
    if (v.locked) return;
    // Resource tab switches remount Desk. Keep the serialized account
    // channel free until the user has settled in the destination space.
    const initial = v.destination ? setTimeout(() => run("auto"), 4000) : null;
    if (!v.destination) run("auto");
    const timer = setInterval(() => run("auto"), 120000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [v.space, v.locked]);
  useEffect(() => {
    if (!state?.backup?.pending || !state.enabled) return;
    let timer,
      stopped = false;
    async function poll() {
      let backup;
      try {
        backup = (
          await api("team", {
            action: "accounts",
            command: "privateBackup",
            mode: "status",
            space: v.space,
          })
        ).result;
      } catch (e) {
        backup = { error: e.message };
      }
      if (stopped) return;
      if (backup?.pending) timer = setTimeout(poll, 1800);
      else {
        if (backup?.migration) offer(backup.migration);
        setState((old) => (old === state ? { ...old, backup } : old));
      }
    }
    timer = setTimeout(poll, 500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [state, v.space]);
  return {
    state,
    busy,
    error,
    run,
    migration: state?.enabled ? migration : null,
    dismiss: () => offer(null),
  };
}

export function ResourceSync({ sync, focus, space, current }) {
  const { state, busy, error, run } = sync;
  const [dialog, show] = useState("");
  const panel = useRef(null);
  const enabled = state?.enabled ?? true;
  const counts = state?.counts;
  useLayoutEffect(() => {
    if (!focus) return;
    const target = panel.current;
    target.scrollIntoView({ block: "center" });
    target.querySelector('[role="switch"]').focus({ preventScroll: true });
  }, [focus]);
  const status =
    busy && (busy !== "auto" || !state)
      ? t("正在同步…", "Syncing…")
      : !state
      ? t("尚未确认同步状态", "Status unavailable")
      : !enabled
      ? t("已关闭，离线自动回复不可用", "Off · Offline replies unavailable")
      : !state.ready
      ? t("等待首次同步", "Waiting for first sync")
      : t("上次同步 ", "Last synced ") +
        new Date(state.stamp * 1000).toLocaleString(locale);
  return (
    <div className="ac cloudSettings">
      <section className="ltCard resourceSync" ref={panel} id="resource-sync">
        <div className="acLine">
          <Cloud size={19} />
          <h3 className="acGrow">{t("自动同步", "Automatic sync")}</h3>
          <button
            role="switch"
            aria-checked={enabled}
            aria-disabled={!!busy || !state}
            aria-label={t("云端同步", "Cloud sync")}
            aria-describedby="sync-info"
            onClick={() => {
              if (!busy && state) enabled ? show("stop") : run("enable");
            }}
          >
            <span className="imReplyTrack" />
          </button>
        </div>
        <div className="syncSpace">
          {current.company || t("个人空间", "Personal space")} · {current.name}
        </div>
        <p id="sync-info">
          {t(
            "自动同步记忆摘要、技能说明和插件能力。首次同步后，在单聊中选择离线分身，即可同步其获授权的对话及提炼出的结论、决策、偏好和项目进展。",
            "Sync memory summaries, skills and plugin descriptions. After the first sync, select a twin in a direct chat to sync authorized conversations, conclusions, decisions, preferences and progress."
          )}
        </p>
        <small>
          {t(
            "服务端托管密钥，可解密检索。离线时，对方的模型可获得相关对话片段和本单聊最近 8 条消息，用于连续追问。旧授权需重选分身才可检索对话。",
            "The service manages keys and can decrypt records for search. The other person’s model receives relevant excerpts and up to 8 recent messages in this chat. Reselect the twin to upgrade an older grant."
          )}
        </small>
        <div className="resourceSyncState">
          <div role="status">
            <strong>{status}</strong>
            {counts && (
              <small>
                {t(
                  `记忆摘要 ${counts.memory} · 技能 ${counts.skills} · 插件 ${counts.plugins}`,
                  `${counts.memory} summaries · ${counts.skills} skills · ${counts.plugins} plugins`
                )}
              </small>
            )}
          </div>
          <button
            className="btn"
            disabled={!!busy || !enabled}
            onClick={() => run("sync")}
          >
            <RefreshCw size={14} />
            {t("立即同步", "Sync now")}
          </button>
        </div>
        {error && (
          <div className="ltWarn" role="alert">
            {error}
          </div>
        )}
        {dialog === "stop" && (
          <Modal
            title={t("关闭云端同步？", "Turn off cloud sync?")}
            close={() => show("")}
          >
            <p>
              {t(
                "将暂停自动加密备份，删除云端资源摘要和离线检索用的对话副本，并关闭所有单聊的离线自动回复。重新开启后需为各单聊重新选择分身。本机资料和加密备份会保留。",
                "This pauses automatic backups, removes synced summaries and offline search copies and turns off offline replies in all direct chats. Select twins again after re-enabling sync. Local data and encrypted backups are kept."
              )}
            </p>
            <footer>
              <button className="btn" onClick={() => show("")}>
                {t("取消", "Cancel")}
              </button>
              <button
                className="btn wbConfirmLogout"
                onClick={() => {
                  show("");
                  run("disable");
                }}
              >
                {t("确认关闭", "Turn off")}
              </button>
            </footer>
          </Modal>
        )}
      </section>
      <section className="ltCard backupEntry">
        <div className="acLine">
          <LockKeyhole size={18} />
          <h3 className="acGrow">
            {t("自动加密备份", "Automatic encrypted backups")}
          </h3>
          <button className="btn" onClick={() => show("backup")}>
            {t("管理备份", "Manage backups")}
          </button>
        </div>
        <p>
          {t(
            "本空间的对话、已导入的技能包和插件配置由服务端托管密钥加密备份。随包导入的凭证文件、脚本和可执行文件无需另行添加。",
            "Conversations, imported skills and plugin settings are encrypted with service-managed keys, including bundled credentials, scripts and executables."
          )}
        </p>
        <small>
          {t(
            "登录同一空间即可恢复托管备份。离线回复只检索授权的对话，不读取备份中的凭证、脚本或插件配置。",
            "Sign in to the same space to restore managed backups. Offline replies only search authorized conversations and never access backed-up credentials, scripts or plugin settings."
          )}
        </small>
        <div className="backupStatus">
          {sync.migration && (
            <button className="ltLink" onClick={() => show("migrate")}>
              {t("从原设备恢复插件", "Restore plugins from previous device")}
            </button>
          )}
          <span role="status">
            {!state
              ? t("正在检查…", "Checking…")
              : !enabled
              ? t("备份已暂停", "Backups paused")
              : state.backup?.pending
              ? t("正在加密备份…", "Backing up…")
              : state.backup?.created
              ? t("上次备份 ", "Last backup ") +
                new Date(state.backup.created * 1000).toLocaleString(locale)
              : t("等待备份", "Waiting for backup")}
          </span>
        </div>
        {state?.backup?.error && (
          <div className="ltWarn" role="alert">
            {state.backup.error}
          </div>
        )}
        {dialog && dialog !== "stop" && (
          <PrivateBackup
            initialRow={dialog === "migrate" ? sync.migration : null}
            restored={sync.dismiss}
            space={space}
            enabled={enabled}
            close={() => show("")}
          />
        )}
      </section>
    </div>
  );
}
