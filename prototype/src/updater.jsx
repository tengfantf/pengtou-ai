import { tr, locale } from "./language";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  CheckCircle2,
  CircleAlert,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { api } from "./drivers";

const sixHours = 6 * 60 * 60 * 1000;
let lastCheck = 0,
  cached = null;
function snoozed(v) {
  try {
    return Number(localStorage.getItem("pt-snooze-" + v)) > Date.now();
  } catch {
    return false;
  }
}
export function Updater() {
  const [info, setInfo] = useState(null),
    [release, setRelease] = useState(cached),
    [phase, setPhase] = useState("idle"),
    [visible, setVisible] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false),
    modal = useRef(null);
  async function check(manual = false) {
    if (manual) setVisible(true);
    if (lock.current || (!manual && Date.now() - lastCheck < sixHours)) return;
    lock.current = true;
    setPhase("checking");
    setError("");
    try {
      const result = await api("updateCheck");
      cached = result;
      lastCheck = Date.now();
      setRelease(result);
      setPhase("ready");
      if (result.available && !snoozed(result.latest)) setVisible(true);
    } catch (e) {
      setError(e.message || tr("检查失败，请检查网络后重试。"));
      setPhase("error");
    } finally {
      lock.current = false;
    }
  }
  useEffect(() => {
    let alive = true;
    const info = () =>
      api("updateInfo")
        .then((x) => {
          if (!alive || !x?.current) return;
          setInfo(x);
          if (x.failed) {
            setVisible(true);
            setPhase("error");
            setError(tr("上次更新未完成，当前版本仍可使用。"));
          } else check(false);
        })
        .catch(() => {});
    info();
    const event = () => check(true);
    window.addEventListener("pengtou-update", event);
    const stop = window.pengtouDesktop?.onUpdate?.(event);
    const timer = setInterval(() => check(false), sixHours);
    return () => {
      alive = false;
      stop?.();
      window.removeEventListener("pengtou-update", event);
      clearInterval(timer);
    };
  }, []);
  const busy = phase === "installing" || phase === "restart";
  function close() {
    if (busy) return;
    if (release?.available)
      try {
        localStorage.setItem(
          "pt-snooze-" + release.latest,
          String(Date.now() + 86400000),
        );
      } catch {}
    setVisible(false);
  }
  useEffect(() => {
    if (visible && !modal.current?.open) modal.current?.showModal();
    else if (!visible && modal.current?.open) modal.current.close();
  }, [visible, info]);
  async function install() {
    if (lock.current || !release?.available) return;
    lock.current = true;
    setPhase("installing");
    try {
      const result = await api("updateInstall", {
        version: release.latest,
        digest: release.digest,
        confirmed: true,
      });
      if (!result.restart) throw Error(tr("更新未完成，请重试。"));
      setPhase("restart");
    } catch (e) {
      setError(e.message || tr("下载失败，当前版本未改变。"));
      setPhase("error");
      lock.current = false;
    }
  }
  const problem = phase === "error",
    checking = phase === "checking",
    available = release?.available;
  const action = busy
    ? tr(phase === "restart" ? "准备重新启动" : "正在下载并校验…")
    : checking
      ? tr("正在检查更新…")
      : available
        ? tr("发现新版") + " v" + release.latest
        : tr("检查更新");
  const tooltip =
    action + (info ? " · " + tr("当前版本 v") + info.current : "");
  const Icon = problem
    ? CircleAlert
    : busy || checking
      ? RefreshCw
      : available
        ? ArrowDownToLine
        : CheckCircle2;
  return (
    <>
      {available && (
        <button
          className="wbTool wbUpdate ptHasUpdate"
          title={tooltip}
          aria-label={action}
          aria-haspopup="dialog"
          aria-live="polite"
          disabled={busy}
          onClick={() => (problem ? check(true) : setVisible(true))}
        >
          {busy || checking ? (
            <RefreshCw className="ptRotate" size={16} />
          ) : (
            <ArrowDownToLine size={16} />
          )}
          <span>
            {tr("可更新")} v{release.latest}
          </span>
        </button>
      )}
      {info?.current && (
        <button
          className="wbVersion"
          title={tr("检查更新")}
          aria-label={tr("当前版本 v") + info.current + " · " + tr("检查更新")}
          aria-haspopup="dialog"
          disabled={busy}
          onClick={() => check(true)}
        >
          v{info.current}
        </button>
      )}
      <dialog
        className="ptUpdate"
        aria-labelledby="ptUpdateTitle"
        ref={modal}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        {!busy && (
          <button
            className="ptUpdateClose"
            aria-label={tr("关闭更新提示")}
            onClick={close}
          >
            <X size={18} />
          </button>
        )}
        <div className={"ptUpdateMark" + (problem ? " warn" : "")}>
          <Icon size={24} className={busy || checking ? "ptRotate" : ""} />
        </div>
        <h2 id="ptUpdateTitle">
          {problem
            ? tr("更新未完成")
            : checking
              ? tr("正在检查更新…")
              : phase === "restart"
                ? tr("准备重新启动")
                : busy
                  ? tr("正在下载并校验…")
                  : available
                    ? tr("发现新版本 v") + release.latest
                    : tr("已是最新版本")}
        </h2>
        <small>
          {info && tr("当前版本 v") + info.current}
          {available && !problem && !checking
            ? "　·　" + (release.size / 1048576).toFixed(1) + " MB"
            : ""}
        </small>
        <p aria-live="polite">
          {problem
            ? error
            : checking
              ? tr("正在获取最新版本信息。")
              : busy
                ? tr("请保持客户端运行，完成后会自动重启。")
                : available
                  ? (locale === "en-US" && release.notesEn) || release.notes
                  : tr(
                      "客户端启动时及运行期间每 6 小时检查一次，有新版时会提醒你。",
                    )}
        </p>
        {available && !problem && !checking && (
          <div className="ptUpdateHint">
            <ShieldCheck size={17} />
            {tr(
              "更新将替换当前应用并重启，保留账号、本地数据和设置。请先保存未提交的内容。",
            )}
          </div>
        )}
        {!busy && (
          <footer>
            {available && !problem && !checking && (
              <button className="btn" onClick={close}>
                {tr("稍后提醒")}
              </button>
            )}
            <button
              className="btn primary"
              onClick={
                problem
                  ? () => check(true)
                  : available && !checking
                    ? install
                    : close
              }
            >
              {problem
                ? tr("重新检查")
                : available && !checking
                  ? tr("立即更新")
                  : tr("关闭")}
            </button>
          </footer>
        )}
      </dialog>
    </>
  );
}
