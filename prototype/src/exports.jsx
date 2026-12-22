import { useState, useEffect } from "react";
import { ArrowUpRight, Download } from "lucide-react";
import { api } from "./drivers";
import { Modal, t } from "./workbench";

const call = async (command, kind, params = {}) =>
  (
    await api("team", {
      action: "accounts",
      command: "library_" + command,
      kind,
      ...params,
    })
  ).result;

// Keep the serialized account bridge available to switch spaces during cloud reads.
export async function resourceRead(params, live) {
  let ticket;
  let delay = 60;
  const request = { action: "accounts", ...params, background: true };
  while (live()) {
    const { result } = await api("team", ticket ? { ...request, ticket } : request);
    if (!result?.pendingResource) return result;
    ticket = result.pendingResource;
    await new Promise(resolve => setTimeout(resolve, delay));
    delay = Math.min(delay * 2, 120);
  }
  if (ticket) api("team", { ...request, ticket, discard: true }).catch(() => {});
}

// Approved exports can be viewed before the owner opts into local retrieval.
export async function libraryPage({ kind, shared, space, offset, size, load, query = "", preview, live, fresh = false }) {
  let warning = "";
  const read = (command, fields) => resourceRead({ command: "library_" + command, kind, space, ...fields }, live);
  // Only the first local page has a known offset before the inbox arrives.
  // Keep the final ordering and pagination identical to the full result.
  async function readInbox() {
    if (!shared || query) return [];
    try {
      return (await read("inbox", { fresh }))?.items || [];
    } catch (e) {
      warning = e.message;
      return [];
    }
  }
  const [first, inbox] = await Promise.all([
    shared && !query && !offset && preview ? load(0).then(local => {
      if (live()) preview({ ...local, total: local.total ?? local.count, partial: true });
      return local;
    }) : null,
    readInbox(),
  ]);
  if (!live()) return;
  const pending = inbox.slice(offset, offset + size);
  async function readPending() {
    const rows = [];
    // Plugin counts group all approved actions by service. Bound concurrent reads.
    for (let i = 0; i < pending.length; i += 6) {
      if (!live()) break;
      const batch = await Promise.all(pending.slice(i, i + 6).map(async approval => {
          try {
            const row = await read("read", { id: approval.id, version: approval.version });
            if (!row) return null;
            return { ...row, id: "approved-" + approval.id, approval };
          } catch (e) {
            warning = e.message;
            return null;
          }
      }));
      rows.push(...batch.filter(Boolean));
    }
    return rows;
  }
  const [local, approved] = await Promise.all([
    first || load(Math.max(0, offset - inbox.length)),
    readPending(),
  ]);
  return {
    ...local,
    total: (local.total ?? local.count) + inbox.length,
    items: [...approved, ...local.items.slice(0, size - pending.length)],
    warning,
  };
}

export function SaveCopy({ kind, copy, reload }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function receive() {
    setBusy(true);
    try {
      await call("receive", kind, { id: copy.id, version: copy.version, confirmed: true });
      reload();
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  }
  return <>
    <button className="ltLink" disabled={busy} onClick={receive}>
      {t("保存到本机共享区", "Save to shared library on this device")}
    </button>
    {problem && <span role="alert">{problem}</span>}
  </>;
}

// Preserve the original export name for approvals and receipt.
export function exportDisplayName(name) {
  return name?.replace(
    /^碰头共享库 · 工具 · (?=[0-9a-f]{10}$)/,
    t("碰头共享库 · 插件 · ", "Pengtou shared library · Plugin · "),
  );
}

export function ReviewContent({ body }) {
  if (!body.startsWith("PT-LIBRARY-1\n")) return <pre>{body}</pre>;
  try {
    const { kind, data } = JSON.parse(body.slice(body.indexOf("\n") + 1));
    const labels = {
      title: kind === "memory" ? t("问题", "Question") : t("经验标题", "Title"),
      body: kind === "memory" ? t("回答", "Answer") : t("内容", "Content"),
      twins: t("所属分身", "Twin"),
      server: t("MCP 服务标识", "MCP server ID"),
      client: t("客户端", "Client"),
      label: t("插件名称", "Plugin name"),
      tool: t("操作标识", "Action ID"),
    };
    if (
      Object.keys(data).every(
        (k) => Object.hasOwn(labels, k) && typeof data[k] === "string",
      )
    )
      return (
        <div className="libPreview">
          {kind === "tool" && (
            <div>
              <b>{t("插件类型", "Plugin type")}</b>
              <pre>{t("连接器（MCP）", "Connector (MCP)")}</pre>
            </div>
          )}
          {Object.entries(data).map(([k, v]) => (
            <div key={k}>
              <b>{labels[k]}</b>
              <pre>{v || "—"}</pre>
            </div>
          ))}
        </div>
      );
  } catch {}
  return <pre>{body}</pre>;
}

export function ExportToLibrary({ identity, kind, item, go }) {
  const [data, D] = useState(),
    [pending, B] = useState(false),
    [problem, E] = useState(""),
    [reason, R] = useState("");
  const personal = identity?.current?.role === "personal";
  if (identity?.shared || (!personal && identity?.current?.role !== "member")) return null;
  const destination = {
    memory: t("共享记忆", "Shared memories"),
    note: t("共享经验", "Shared notes"),
    tool: t("共享插件", "Shared plugins"),
  }[kind];
  const share = t("分享到" + destination, "Share to " + destination);
  async function request(submit) {
    B(true);
    E("");
    try {
      const params = { id: item.id, revision: item.revision };
      if (submit) {
        await call(personal ? "share" : "apply", kind, {
          ...params,
          version: data.version,
          target: data.target,
          reason: reason.trim(),
          confirmed: true,
        });
        D({ sent: true });
      } else {
        R("");
        D({ loading: true });
        D(await call("preview", kind, params));
      }
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  return (
    <>
      <button
        className="ltLink libApply"
        disabled={pending}
        onClick={() => request(false)}
      >
        <ArrowUpRight size={14} />
        {personal ? share : t("申请带出", "Request export")}
      </button>
      {data && (
        <Modal
          title={personal ? share : t("申请带到共享库", "Request export to shared library")}
          close={() => D(null)}
          busy={pending}
        >
          {personal && data.sent ? (
            <p>{t("已添加到" + destination + "。", "Added to " + destination + ".")}</p>
          ) : data.sent ? (
            <>
              <p>
                {t("已提交。审批通过后可在「" + destination + "」查看。", "Once approved, it will appear in " + destination + ".")}
              </p>
              <footer>
                <button
                  className="btn primary"
                  onClick={() => {
                    D(null);
                    go(12, "requests");
                  }}
                >
                  {t("我的申请", "My requests")}
                </button>
              </footer>
            </>
          ) : data.body ? (
            <>
              {!personal && <p>
                {identity.current.company} → {data.recipient} ·{" "}
                {data.target.slice(-6)}
              </p>}
              <p className="ltHint">
                {personal ? (kind === "tool" ? t("仅复制插件登记信息，不包含凭证或调用权限。", "Copy the registration only. Credentials and permissions are excluded.") : t("将以下内容和分身名称复制到本机共享区，仅本人可跨空间使用。", "Copy this content and twin name to your shared library on this device. Only you can use it across spaces.")) : t(
                  "提交会把以下内容和理由发送给企业管理员。仅批准的版本可带出，后续修改需要重新申请。",
                  "The administrator receives this content and reason. Changes need a new review.",
                )}
              </p>
              <ReviewContent body={data.body} />
              {!personal && <textarea
                value={reason}
                onChange={(e) => R(e.target.value)}
                placeholder={t("填写申请理由", "Reason for export")}
                maxLength={200}
              />}
              <footer>
                <button
                  className="btn"
                  onClick={() => D(null)}
                  disabled={pending}
                >
                  {t("取消", "Cancel")}
                </button>
                <button
                  className="btn primary"
                  disabled={pending || (!personal && !reason.trim())}
                  onClick={() => request(true)}
                >
                  {personal ? t("确认分享", "Confirm sharing") : t("提交审批", "Submit for approval")}
                </button>
              </footer>
            </>
          ) : pending ? (
            <p>{t("正在核对内容…", "Preparing preview…")}</p>
          ) : null}
          {problem && <p className="ltWarn">{problem}</p>}
        </Modal>
      )}
    </>
  );
}

export function ReceiveCopies({ kind, refresh }) {
  const [items, I] = useState([]),
    [busy, B] = useState(false),
    [error, E] = useState("");
  async function load(x) {
    B(true);
    E("");
    try {
      if (x) {
        await call("receive", kind, {
          id: x.id,
          version: x.version,
          confirmed: true,
        });
        refresh();
      }
      I((await call("inbox", kind)).items || []);
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  useEffect(() => {
    load();
  }, [kind]);
  return (
    <details className="libReceive" open={items.length > 0 || undefined}>
      <summary>
        {t("已审批的企业副本", "Approved exports")} · {items.length}
      </summary>
      {items.map((x) => (
        <div className="ptConnection" key={x.id}>
          <span>
            {x.company} · {exportDisplayName(x.name)}
          </span>
          <button disabled={busy} className="btn" onClick={() => load(x)}>
            <Download size={14} />
            {t("接收到共享库", "Receive copy")}
          </button>
        </div>
      ))}
      <button className="ltLink" disabled={busy} onClick={() => load()}>
        {t("刷新审批结果", "Refresh approvals")}
      </button>
      {error && <p className="ltWarn">{error}</p>}
    </details>
  );
}
