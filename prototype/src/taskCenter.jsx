import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { Bell, CheckCircle2, LoaderCircle, ChevronRight } from "lucide-react";
import { locale } from "./language";
import { api, driverState } from "./drivers";
import { displayTwin, roster } from "./twins";
import { t } from "./workbench";

const Center = createContext(null);
export function useTaskCenter() {
  return useContext(Center);
}
const slot = (channel, id) => JSON.stringify([channel, id]);
export function taskKey(channel, twin, driver) {
  return JSON.stringify([
    channel,
    twin?.id,
    twin?.rev,
    driver?.provider,
    driver?.model,
    driver?.defaultConnection,
  ]);
}
function status(view) {
  if (view.error || view.saved?.running || view.saved?.blocked)
    return "attention";
  if (view.followUp || view.saved?.question) return "question";
  if (view.review || view.folder) return "review";
  if (view.saved) return "resume";
  if (view.busy) return "working";
  if (view.done?.length && !view.stopped) return "complete";
}
function label(kind) {
  switch (kind) {
    case "question":
      return t("需要补充信息", "Reply needed");
    case "review":
      return t("需要确认", "Approval needed");
    case "complete":
      return t("任务已完成", "Task complete");
    case "working":
      return t("正在执行", "Running");
    case "resume":
      return t("可继续任务", "Resume task");
    default:
      return t("需要核对", "Check task");
  }
}
const foreground = () =>
  document.visibilityState === "visible" && document.hasFocus();

// One registry per signed-in workspace. Views subscribe to a run, they do not own it.
function makeCenter(space) {
  const jobs = new Map(),
    entries = new Map(),
    listeners = new Set();
  let snapshot = [],
    serial = 0;
  function refresh() {
    snapshot = Array.from(entries.values()).reverse();
    for (const fn of listeners) fn();
  }
  function dispose(job) {
    jobs.delete(job.slot);
    entries.delete(job.slot);
    job.alive = false;
    job.answer?.(false);
  }
  const center = {
    jobs,
    space,
    // Only summaries sync. Keep a small in-memory view for this session.
    results: new Map(),
    rememberResult(nonce, output) {
      this.results.set(nonce, output);
      if (this.results.size > 32) this.results.delete(this.results.keys().next().value);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    read: () => snapshot,
    shutdown() {
      for (const job of jobs.values()) dispose(job);
      entries.clear();
      this.results.clear();
    },
    reconcile(state) {
      if (!state?.twins) return;
      const twins = roster(state);
      for (const job of jobs.values()) {
        const twin = twins.find((x) => x.id === job.id);
        if (
          !twin ||
          job.key !== taskKey(job.channel, twin, driverState(state, twin))
        )
          dispose(job);
      }
      for (const [key, item] of entries)
        if (!twins.some((x) => x.id === item.id)) entries.delete(key);
      refresh();
    },
    restore(rows) {
      for (const { channel, id, kind } of rows) {
        const key = slot(channel, id);
        if (!jobs.has(key) && !entries.has(key))
          entries.set(key, { channel, id, kind, slot: key });
      }
      refresh();
    },
    open(channel, id, key, create) {
      const index = slot(channel, id);
      let job = jobs.get(index);
      if (job && job.key !== key) {
        dispose(job);
        job = null;
      }
      if (!job) {
        job = {
          slot: index,
          channel,
          id,
          key,
          alive: true,
          busy: false,
          view: {},
          visible: () => !!job.listener && foreground(),
        };
        jobs.set(index, job);
        create(job);
      }
      return job;
    },
    update(job, changed = false) {
      if (!job.alive) return;
      const kind = status(job.view);
      const signal =
        changed &&
        kind &&
        kind !== job.kind &&
        kind !== "working" &&
        !job.view.saved?.blocked;
      if (kind !== job.kind) job.handle = null;
      job.kind = kind;
      if (!kind || job.listener) entries.delete(job.slot);
      else {
        if (signal) entries.delete(job.slot);
        entries.set(job.slot, job);
      }
      if (signal && center.isMuted?.(job)) {
        job.serial = null;
      } else if (signal) {
        job.serial = ++serial;
        if (!foreground()) {
          // Only a random handle and a status code leave the renderer.
          job.handle = crypto.randomUUID?.();
          if (job.handle)
            api("taskNotice", {
              space,
              kind,
              handle: job.handle,
              english: locale === "en-US",
            }).catch(() => {});
        }
      }
      if (!job.listener && !kind && !job.busy) dispose(job);
      refresh();
    },
  };
  return center;
}

export function TaskScope({ space, children }) {
  const [center] = useState(() => makeCenter(space));
  useLayoutEffect(() => () => center.shutdown(), [center]);
  useEffect(() => {
    let live = true;
    api("skillTask", {
      space,
      action: "checkpoint",
      channel: "detail",
      event: { type: "inbox" },
    })
      .then(({ items }) => {
        if (live && items) center.restore(items);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [center]);
  return <Center.Provider value={center}>{children}</Center.Provider>;
}

export function TaskInbox({ state, open, disabled }) {
  const center = useTaskCenter();
  const entries = useSyncExternalStore(center.subscribe, center.read);
  const [toast, show] = useState(null);
  const [seen, mark] = useState(0);
  useLayoutEffect(() => {
    center.reconcile(state);
  }, [state, center]);
  const newest = entries.find((x) => x.serial > seen && x.kind !== "working");
  useEffect(() => {
    if (newest) {
      mark(Math.max(...entries.map((x) => x.serial || 0)));
      show(newest.serial);
    }
  }, [newest?.serial]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => show(null), 7000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const receive = ({ detail }) => {
      if (
        typeof detail !== "string" ||
        disabled ||
        document.querySelector("dialog[open]")
      )
        return;
      const item = center.read().find((x) => x.handle === detail);
      if (item) open(item);
    };
    window.addEventListener("pengtou-task", receive);
    return () => window.removeEventListener("pengtou-task", receive);
  }, [center, open, disabled]);
  const twins = roster(state);
  function card(item, popup) {
    const twin = twins.find((x) => x.id === item.id);
    if (!twin) return null;
    const Icon =
      item.kind === "working"
        ? LoaderCircle
        : item.kind === "complete"
          ? CheckCircle2
          : Bell;
    const title = displayTwin(twin) + (item.room ? " · " + item.room : "");
    return (
      <button
        key={item.slot}
        className={popup ? "ptTaskToast" : "ptTaskRow"}
        disabled={disabled}
        onClick={() => {
          show(null);
          open(item);
        }}
        title={title}
        data-kind={item.kind}
      >
        <Icon size={16} />
        <span>
          <b>{label(item.kind)}</b>
          <small>{title}</small>
        </span>
        <ChevronRight size={14} />
      </button>
    );
  }
  const popup =
    toast && entries.find((x) => x.serial === toast && x.kind !== "working");
  return entries.length ? (
    <>
      <section
        className="ptTaskInbox"
        aria-label={t("分身任务", "Twin tasks")}
        aria-live="polite"
      >
        {entries.map((item) => card(item, false))}
      </section>
      {popup && card(popup, true)}
    </>
  ) : null;
}
