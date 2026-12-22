import { DayDivider, MessageInfo } from "./chatFiles";
import { clientProviders } from "./clientModels";
import { t } from "./workbench";
import { tr, locale } from "./language";
import { Fragment, useState, useEffect, useRef } from "react";
import {
  Network,
  KeyRound,
  Copy,
  ArrowRight,
  Send,
  ShieldCheck,
  Check,
  Radio,
  BookOpen,
  CirclePause,
  Play,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { cliName, api, label, Usage, Relay } from "./drivers";

const example = () => ({
  title: tr("灰度上线"),
  body: tr(
    "先给内部员工开放，再放量到 5%。观察 30 分钟，确认错误率没有上升后再扩大范围。",
  ),
});
const time = (n) =>
  new Date(n * 1000).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const fail = (e) => String(e?.message || e);

function Trial() {
  const [prompt, P] = useState(
      tr("帮我做新版本的灰度上线方案，应该怎么分批验证？"),
    ),
    [result, R] = useState(null);
  return (
    <details className="ltCard ptTrial">
      <summary>{tr("试试自动求助 · 仅本机预览")}</summary>
      <div className="ptForm">
        <small>
          {tr(
            "输入你平时会发给 Codex 或 Claude Code 的一句话，看看同事分身会收到什么。无需配对，不会发送。",
          )}
        </small>
        <textarea
          rows={2}
          maxLength={1800}
          value={prompt}
          onChange={(e) => {
            P(e.target.value);
            R(null);
          }}
        />
        <div className="ltRow">
          <button
            className="btn ptCheck"
            onClick={async () => {
              try {
                R(
                  (await api("team", { action: "previewAsk", prompt }))
                    .question || tr("本轮不求助"),
                );
              } catch {
                R(tr("预览暂不可用"));
              }
            }}
          >
            {tr("判断是否求助")}
          </button>
          <button
            className="ltLink"
            onClick={() => {
              P(tr("不要联系同事，帮我做灰度上线方案"));
              R(null);
            }}
          >
            {tr("试试不求助")}
          </button>
        </div>
        {result && <div className="ptReply">{result}</div>}
      </div>
    </details>
  );
}

function AutoAsk({ v, state: s, go, busy }) {
  const [open, O] = useState(false),
    [ids, I] = useState([]);
  const sources = s.sources
    .filter((x) => ["Codex", "Claude Code"].includes(x.tool))
    .flatMap((x) =>
      x.projects
        .filter((p) => s.selected.includes(p.id) && !s.mind?.owners?.[p.id])
        .map((p) => ({ ...p, tool: x.tool })),
    );
  const a = v.assist;
  return (
    <div className="ltCard ptLearn">
      <div className="ltTitle">
        <h3>
          <Send size={16} />
          {tr("在日常对话中自动求助")}
        </h3>
        {a ? (
          <span className="drvTag">
            {a.active && !v.error
              ? tr("已授权 · ") + v.peer
              : tr("已暂停或授权失效")}
          </span>
        ) : (
          !open && (
            <button className="btn primary ptAskSetup" onClick={() => O(true)}>
              {tr("设置自动求助")}
            </button>
          )
        )}
      </div>
      {a ? (
        <>
          <p className="ltHint">
            {a.tools.join("、")} · {a.ids.length}
            {tr(" 个项目　")}
            {time(a.at)}　{a.status}
          </p>
          <p className="ptCaution">
            {tr("请重新打开所选工具的本地会话。")}
            {a.tools.includes("Codex") &&
              tr(
                "在 Codex CLI 输入 /hooks，核对并信任碰头 AI 的 UserPromptSubmit 命令。",
              )}
            {tr(
              "若未触发，请检查当前工具是否支持并启用了钩子、目录是否一致及索引是否暂停。",
            )}
          </p>
          <div className="ltRow">
            <button
              className="ltDanger ptAskOff"
              disabled={busy}
              onClick={async () => {
                if (await go("askOff")) {
                  I([]);
                  O(false);
                }
              }}
            >
              {tr("停用并移除求助钩子")}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="ltHint">
            {tr("发消息时识别工作难点，自动向 ")}
            {v.peer}{" "}
            {tr(
              "的分身问通用做法。及时收到的核对要点会交给当前对话参考，完整回复可在下方查看。",
            )}
          </p>
          {open && (
            <div className="ptForm">
              <div className="ltTitle">
                <b>{tr("允许主动求助的工作目录")}</b>
                <button
                  className="ltLink"
                  onClick={() =>
                    window.dispatchEvent(new Event("pengtou-connect"))
                  }
                >
                  {tr("管理记忆来源")}
                </button>
              </div>
              {sources.length ? (
                <div className="ptSources">
                  {sources.map((p) => (
                    <label className="ptAuto" key={p.id}>
                      <input
                        type="checkbox"
                        checked={ids.includes(p.id)}
                        onChange={() =>
                          I(
                            ids.includes(p.id)
                              ? ids.filter((x) => x !== p.id)
                              : [...ids, p.id],
                          )
                        }
                      />
                      <strong>{p.tool}</strong>
                      <span>
                        {p.cwd.replace(
                          /^(?:\/Users\/[^/]+|[a-z]:\\users\\[^\\]+)/i,
                          "~",
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <small>{tr("请先在记忆来源选择工作项目并同步。")}</small>
              )}
              <small>
                {tr(
                  "将在所选工具的用户级配置（Codex 的 ~/.codex/hooks.json 或 Claude Code 的 ~/.claude/settings.json）合并 UserPromptSubmit 钩子。每次提交会在本机检查消息，仅对完全匹配的已授权目录向外求助。",
                )}
              </small>
              <div className="ptCaution">
                {tr(
                  "只发送预设主题问题，主题本身也会透露工作方向。使用本机规则，每个项目组 24 小时最多 6 次，相同主题间隔 10 分钟。加上「不要联系同事」可跳过本轮。回复要点会随对话交给所用模型。",
                )}
              </div>
              <small>
                {tr(
                  "通常最多等约 4 秒。迟到的回复可在 10 分钟内随同一会话下一次合适的提问带入。对方需开启自动学习或提供可用经验。",
                )}
              </small>
              {(s.paused || v.paused || v.error) && (
                <small>{tr("请先恢复索引与配对连接。")}</small>
              )}
              <div className="ltRow">
                <button
                  className="btn primary ptAskOn"
                  disabled={
                    busy ||
                    s.paused ||
                    v.paused ||
                    !!v.error ||
                    !ids.length ||
                    ids.some((id) => !sources.some((p) => p.id === id))
                  }
                  onClick={() => go("askOn", { ids, peer: v.peer })}
                >
                  {tr("安装钩子并授权求助")}
                </button>
                <button className="ltLink" onClick={() => O(false)}>
                  {tr("取消")}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Setup({ v, go, busy, profile }) {
  const [join, J] = useState(!!window.pengtouDesktop?.windows),
    [name, N] = useState(profile?.name || ""),
    [projectName, P] = useState(null),
    [ip, I] = useState(""),
    [mode, setMode] = useState("cloud"),
    [probe, setProbe] = useState(null),
    [checking, setChecking] = useState(false),
    [code, C] = useState("");
  const project = projectName ?? tr("协作试点");
  const distant = join
    ? code.trim().replace(/^W-/, "").startsWith("PT2-")
    : mode === "tailscale";
  const cloud = join
    ? code.trim().replace(/^W-/, "").startsWith("PT3-")
    : mode === "cloud";
  const addr = distant ? probe?.ip : v.ips.includes(ip) ? ip : v.ips[0];
  async function checkNetwork() {
    if (checking) return;
    setChecking(true);
    setProbe(null);
    try {
      setProbe(await api("team", { action: "checkTailnet" }));
    } catch (e) {
      setProbe({ error: fail(e) });
    } finally {
      setChecking(false);
    }
  }
  return (
    <>
      <div className="ltCard ptForm ptPairForm">
        <div className="ptTabs">
          {[tr("配对两个分身"), tr("使用邀请码加入")].map((t, i) => (
            <button key={t} aria-pressed={join === !!i} onClick={() => J(!!i)}>
              {i ? <KeyRound size={16} /> : <Radio size={16} />}
              {t}
            </button>
          ))}
        </div>
        {!join && (
          <div className="ptTabs" aria-label={tr("连接方式")}>
            <button
              aria-pressed={mode === "cloud"}
              onClick={() => setMode("cloud")}
            >
              {tr("云端中继")}
            </button>
            <button
              aria-pressed={mode === "lan"}
              onClick={() => setMode("lan")}
            >
              {tr("同一局域网")}
            </button>
            <button
              aria-pressed={mode === "tailscale"}
              onClick={() => {
                setMode("tailscale");
                checkNetwork();
              }}
            >
              Tailscale
            </button>
          </div>
        )}
        {cloud && (
          <div className="ptRemote">
            <strong>{tr("碰头 AI 云端中继")}</strong>
            <p>
              {tr(
                "两台电脑只需安装碰头 AI 并联网。中继只转发加密消息，不保存对话。请保持两端唤醒并运行客户端。",
              )}
            </p>
            <small>
              {join
                ? tr("已识别云端邀请，加入后请与对方核对校验码。")
                : tr(
                    "创建后会生成 10 分钟内有效的一次性邀请码。请只发给指定同事。",
                  )}
            </small>
          </div>
        )}
        {distant && (
          <div className="ptRemote">
            <strong>{tr("异地协作 · Tailscale")}</strong>
            <p>
              {tr(
                "两人分别登录 Tailscale，加入同一团队网络，或由发起人向同事共享主机。请将访问权限限制到主机 TCP 47863，无需路由器端口映射。",
              )}
            </p>
            <div className="ltRow">
              <button
                className="ltLink"
                disabled={checking}
                onClick={checkNetwork}
              >
                {checking
                  ? tr("检测中…")
                  : probe
                    ? tr("重新检测")
                    : tr("检测本机连接")}
              </button>
              {probe?.ip && (
                <small>
                  {tr("本机已连接 · ")}
                  {probe.ip}
                </small>
              )}
            </div>
            {probe?.error && <p className="ltWarn">{probe.error}</p>}
            {probe?.ip && !probe.hasPeers && (
              <small>
                {tr("暂未发现其他设备。请核对 Tailscale 设备共享和访问权限。")}
              </small>
            )}
          </div>
        )}
        <label className={join ? undefined : "pairField"}>
          {tr("我的显示名")}
          <input
            placeholder={tr("填写同事能认出的名字")}
            value={name}
            readOnly={!!profile}
            onChange={(e) => N(e.target.value)}
            maxLength={20}
          />
        </label>
        {join ? (
          <>
            <label>
              {tr("一次性邀请码")}
              <textarea
                rows={3}
                value={code}
                onChange={(e) => C(e.target.value)}
                placeholder={
                  profile?.tenant
                    ? tr("粘贴同企业的 W-PT 配对邀请")
                    : tr("粘贴完整的 PT3、PT2 或 PT1 邀请码")
                }
                maxLength={256}
              />
            </label>
            <small>
              {tr("只接受来自认识的同事的邀请。加入后双方还需核对校验码。")}
            </small>
          </>
        ) : (
          <>
            <label className="pairField">
              {t("配对名称", "Pairing name")}
              <input
                value={project}
                onChange={(e) => P(e.target.value)}
                maxLength={32}
              />
            </label>
            {!distant && !cloud && (
              <>
                <label>
                  {tr("中继地址")}
                  <select
                    value={addr || ""}
                    onChange={(e) => I(e.target.value)}
                  >
                    {v.ips.map((x) => (
                      <option key={x} value={x}>
                        {x}
                        {tr("　·　端口 47863")}
                      </option>
                    ))}
                  </select>
                </label>
                {!addr && (
                  <p className="ltWarn">
                    {tr("没有检测到内网地址，请连接 Wi-Fi 后重新检测。")}
                  </p>
                )}
                <small>
                  {tr(
                    "创建后，本机会监听所选地址。请保持客户端运行并允许本地网络和传入连接。退出应用时暂停，下次启动时恢复。",
                  )}
                </small>
              </>
            )}
            {distant && (
              <small>
                {tr(
                  "主机只监听检测到的 Tailscale 地址。两台电脑需保持唤醒，碰头 AI 和 Tailscale 均需运行。",
                )}
              </small>
            )}
          </>
        )}
        <div className="ltRow">
          <button
            className="btn primary ptStart"
            disabled={
              busy ||
              !name.trim() ||
              !(join ? code.trim() : project.trim() && (cloud || addr))
            }
            onClick={() =>
              go(join ? "join" : "create", {
                name,
                project,
                ip: cloud ? "" : addr || "",
                cloud,
                remote: distant,
                code,
              })
            }
          >
            {busy
              ? tr("正在连接…")
              : join
                ? t("加入配对", "Join pairing")
                : tr("创建并生成邀请")}
            <ArrowRight size={15} />
          </button>
          {!join && !distant && !cloud && (
            <button className="ltLink" onClick={() => go("state")}>
              {tr("重新检测")}
            </button>
          )}
        </div>
      </div>
      <div className="ltFoot">
        <ShieldCheck size={16} />
        {tr(
          "双方传递手动或授权自动发出的问题和获准回复。配对发起人可查看配对消息，试用时请使用非敏感材料。",
        )}
      </div>
    </>
  );
}

function Grant({ go, busy, task, peer, onClose }) {
  const [title, T] = useState(""),
    [body, B] = useState(""),
    [search, S] = useState(""),
    [matches, M] = useState(null),
    [err, E] = useState("");
  async function find() {
    try {
      const r = await api("list", { query: search, offset: 0 });
      M(r.items.slice(0, 5));
    } catch (e) {
      E(fail(e));
    }
  }
  return (
    <div className="ptForm ptGrant">
      <div className="ltTitle">
        <h3>{task ? tr("仅回复这次提问") : tr("授权一张经验卡")}</h3>
        <button className="ltLink" onClick={onClose}>
          {tr("取消")}
        </button>
      </div>
      {!task && (
        <>
          <div className="ltRow">
            <input
              placeholder={tr("从本机记忆查找素材")}
              value={search}
              onChange={(e) => S(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") find();
              }}
            />
            <button className="btn" onClick={find}>
              {tr("查找")}
            </button>
            <button
              className="btn ptExample"
              onClick={() => {
                const sample = example();
                T(sample.title);
                B(sample.body);
              }}
            >
              {tr("填入示例")}
            </button>
          </div>
          {err && <small>{err}</small>}
          {matches && (
            <div className="ptResults">
              {matches.length ? (
                matches.map((x) => (
                  <button
                    key={x.id}
                    onClick={() => {
                      T(x.q.slice(0, 48));
                      B(x.a.slice(0, 600));
                      M(null);
                    }}
                  >
                    <small>
                      {x.source}　{x.project}
                    </small>
                    {x.q.slice(0, 80)}
                  </button>
                ))
              ) : (
                <small>{tr("未命中本机记忆，可以直接填写。")}</small>
              )}
            </div>
          )}
        </>
      )}
      <label>
        {tr("标题 / 匹配关键词")}
        <input
          placeholder={tr("例如 灰度上线")}
          value={title}
          maxLength={48}
          onChange={(e) => T(e.target.value)}
        />
      </label>
      <label>
        {tr("对方会看到的正文")}
        <textarea
          placeholder={tr(
            "仅保留可供同事使用的方法，删除客户名、密钥和个人信息",
          )}
          rows={3}
          maxLength={600}
          value={body}
          onChange={(e) => B(e.target.value)}
        />
      </label>
      <small>
        {task
          ? tr("只发给本次提问者。")
          : tr("独立副本仅供本次配对使用。命中问题时自动发给 ") +
            peer +
            tr("，包括过去 24 小时未解决的问题。")}
        {tr("对方可用云端模型整理，请先检查内容。")}
        {body.length} / 600
      </small>
      <div>
        <button
          className="btn primary ptSave"
          disabled={busy || !title.trim() || !body.trim()}
          onClick={async () => {
            if (
              await go(task ? "answer" : "add", {
                id: task?.id || "",
                title,
                body,
              })
            )
              onClose();
          }}
        >
          <Check size={15} />
          {task ? tr("发送这次回复") : tr("授权自动回复")}
        </button>
      </div>
    </div>
  );
}

function Learning({ v, state: s, go, busy }) {
  const [editing, E] = useState(false),
    [ids, I] = useState([]),
    [stop, Z] = useState(false);
  const l = v.learning;
  const sources = s.sources.flatMap((x) =>
    x.projects
      .filter((p) => s.selected.includes(p.id) && !s.mind?.owners?.[p.id])
      .map((p) => ({ ...p, tool: x.tool })),
  );
  const enabled = l && !l.expired;
  const chosen = sources.filter((x) => enabled && l.ids.includes(x.id));
  const ready = !v.paused && !s.paused && !v.error;
  return (
    <div className="ltCard ptLearn">
      <div className="ltTitle">
        <h3>
          <Sparkles size={17} />
          {tr("从对话自动学习")}
        </h3>
        {enabled ? (
          <span className="drvTag">
            {v.paused || l.paused || v.error
              ? tr("已暂停")
              : l.busy
                ? tr("正在提炼")
                : tr("已授权 · ") + v.peer}
          </span>
        ) : (
          !editing && (
            <button className="btn primary ptSetup" onClick={() => E(true)}>
              {tr("设置自动学习")}
            </button>
          )
        )}
      </div>
      {enabled ? (
        <>
          <div className="ptMetrics">
            {[
              [l.checked, tr("已分析问答")],
              [l.skipped, tr("未自动分享")],
              [l.cards.length, tr("可用经验")],
            ].map(([n, title]) => (
              <div key={title}>
                <b>{n}</b>
                {title}
              </div>
            ))}
          </div>
          <p className="ltHint">
            {l.paused || v.paused || v.error
              ? tr("已暂停提炼与自动分享")
              : l.message}
            {l.next > Date.now() / 1000
              ? tr(" · 最早 ") +
                new Date(l.next * 1000).toLocaleString(locale) +
                tr(" 处理")
              : ""}
          </p>
          <small>
            {label(l)}　·　
            {chosen
              .map((x) => x.tool + " / " + x.cwd.split(/[\\/]/).pop())
              .join("、")}
          </small>
          {l.cards.map((x) => (
            <details key={x.id} className="ptAutoCard">
              <summary>
                {x.title}
                {"　"}
                <small>
                  　{x.tool}
                  {tr(" · 本机记忆 #")}
                  {x.source}
                </small>
              </summary>
              <p>{x.body}</p>
              <button
                disabled={busy}
                className="ltDanger"
                onClick={() => go("suppress", { id: x.id })}
              >
                {tr("停止分享此条")}
              </button>
            </details>
          ))}
          {l.usage && (
            <details>
              <summary>{tr("上次提炼用量")}</summary>
              <Usage info={l.usage} />
            </details>
          )}
          <div className="ltRow">
            {stop ? (
              <>
                <small>{tr("将清除自动经验，已发出的回复无法收回。")}</small>
                <button className="ltLink" onClick={() => Z(false)}>
                  {tr("取消")}
                </button>
                <button
                  disabled={busy}
                  className="ltDanger ptStop"
                  onClick={async () => {
                    if (await go("learnOff")) {
                      Z(false);
                      I([]);
                      E(false);
                    }
                  }}
                >
                  {tr("确认关闭")}
                </button>
              </>
            ) : (
              <button className="ltLink" onClick={() => Z(true)}>
                {tr("关闭自动学习并撤回授权")}
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="ltHint">
            {l?.expired
              ? tr("来源或模型授权已失效，请重新设置。")
              : tr(
                  "选定工作项目后，分身从已授权的问答中提炼通用方法。同事提问时，自动返回一条相关经验，无需逐条加卡。",
                )}
          </p>
          {editing && (
            <div className="ptForm">
              <div className="ltTitle">
                <b>
                  {tr("允许用于回复 ")}
                  {v.peer}
                  {tr(" 的项目")}
                </b>
                <button
                  className="ltLink"
                  onClick={() =>
                    window.dispatchEvent(new Event("pengtou-connect"))
                  }
                >
                  {tr("管理记忆来源")}
                </button>
              </div>
              {sources.length ? (
                <div className="ptSources">
                  {sources.map((p) => (
                    <label key={p.id} className="ptAuto">
                      <input
                        type="checkbox"
                        checked={ids.includes(p.id)}
                        onChange={() =>
                          I(
                            ids.includes(p.id)
                              ? ids.filter((i) => i !== p.id)
                              : [...ids, p.id],
                          )
                        }
                      />
                      <strong>{p.tool}</strong>
                      <span>
                        {p.cwd.replace(
                          /^(?:\/Users\/[^/]+|[a-z]:\\users\\[^\\]+)/i,
                          "~",
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="ltWarn">
                  {tr("请先在「记忆来源」选择工作项目并同步，再回来授权。")}
                </p>
              )}
              <small>
                {tr(
                  "首次合计取最近 8 组，此后每批最多 8 组新增问答。先在本机过滤敏感词，再由 ",
                )}
                {label(s)}{" "}
                {tr("判断分享风险和改写方法。找不到合适经验就不回答。")}
                {s.provider === "api"
                  ? locale === "en-US"
                    ? "Filtered excerpts go to the API, up to four times per day. Charges may apply."
                    : "筛选后的摘录会发给所选 API，每天最多 4 次，可能产生费用。"
                  : cliName(s.provider) ? t(`通过 ${cliName(s.provider)} 发送筛选后的摘录并消耗额度。每 24 小时最多 4 次，间隔至少 15 分钟。`,`Filtered excerpts go through ${cliName(s.provider)} up to four times a day, at least 15 minutes apart, using your quota.`)
                  : s.provider === "codex"
                    ? tr(
                        "筛选后的问答摘录会发往 Codex，消耗你自己的账号额度。每 24 小时最多 4 次，间隔至少 15 分钟。",
                      )
                    : tr("提炼在本机进行，间隔至少 1 分钟，需先启动对应模型。")}
              </small>
              <div className="ptCaution">
                {tr(
                  "开启即允许分身自动发出通过筛选的经验，包括回复尚未结束的问题。对方可用云端模型整理。自动判断可能出错，请只选择获准分享的非敏感项目。",
                )}
              </div>
              {!ready && <small>{tr("请先恢复记忆索引和配对连接。")}</small>}
              <div className="ltRow">
                <button
                  className="btn primary ptEnable"
                  disabled={
                    busy ||
                    !ready ||
                    !ids.length ||
                    ids.some((id) => !sources.some((p) => p.id === id))
                  }
                  onClick={() =>
                    go("learnOn", {
                      ids,
                      peer: v.peer,
                      provider: s.provider,
                      model: s.model,
                    })
                  }
                >
                  {tr("授权自动提炼与回复")}
                </button>
                <button className="ltLink" onClick={() => E(false)}>
                  {tr("取消")}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function PairHistory({ v, children }) {
  const history = useRef(null);
  useEffect(() => {
    if (history.current)
      history.current.scrollTop = history.current.scrollHeight;
  }, [v.tasks[0]?.id]);
  return (
    <div className="pairHistory" ref={history}>
      <div className="ltTitle">
        <h3>
          {tr("消息") + " · "}
          {v.tasks.length}
        </h3>
        <small>{tr("主机保留 24 小时，最多 40 条")}</small>
      </div>
      {!v.tasks.length && (
        <p className="ltHint">
          {tr("还没有提问。双方均可发起，对方分身在线时会自动检索。")}
        </p>
      )}
      {v.tasks
        .slice()
        .reverse()
        .map((t, i, tasks) => (
          <Fragment key={t.id}>
            <DayDivider sent={t.at * 1000} previousSent={tasks[i - 1]?.at * 1000} />
            <div className={"ltCard ptTask" + (t.mine ? " mine" : "")}>
              <div className="ltTitle">
                <MessageInfo author={t.mine ? v.name || tr("我") : v.peer} sent={t.at * 1000} />
                {t.proactive && <small>{tr(" · 自动求助")}</small>}
                <span className="drvTag">
                  {
                    {
                      waiting: tr("等待分身检索"),
                      miss: tr("暂无匹配"),
                      returned: t.automatic
                        ? tr("分身自动回复")
                        : tr("本人补充"),
                      done: tr("已结束"),
                    }[t.status]
                  }
                </span>
              </div>
              <h3>{t.q}</h3>
              {t.card ? (
                <div className="ptReply">
                  <strong>{t.card.title}</strong>
                  <p>{t.card.body}</p>
                </div>
              ) : t.status === "miss" ? (
                <p className="ltHint">
                  {tr("还没有匹配的经验，分身会在提炼出新经验后重新匹配。")}
                </p>
              ) : null}
              {children?.(t)}
            </div>
          </Fragment>
        ))}
    </div>
  );
}

function Paired({ v, go, busy, state, chat, openPair }) {
  const [q, Q] = useState(""),
    [adding, A] = useState(false),
    [manual, M] = useState(""),
    [auto, U] = useState(false),
    [waiting, W] = useState(null),
    [loading, L] = useState(""),
    [notes, H] = useState({}),
    [copied, C] = useState(""),
    [end, Z] = useState(false);
  const claimed = useRef(new Set());
  async function summarize(t, model) {
    L(t.id);
    try {
      const res = await api("teamSummary", {
        provider: model.provider,
        model: model.model,
        q: t.q,
        title: t.card.title,
        body: t.card.body,
      });
      H((old) => ({ ...old, [t.id]: res }));
    } catch (e) {
      H((old) => ({ ...old, [t.id]: { error: fail(e) } }));
    } finally {
      L("");
    }
  }
  useEffect(() => {
    if (!waiting || loading) return;
    const t = v.tasks.find(
      (x) => x.id === waiting.id && x.mine && x.q === waiting.q,
    );
    if (!t || t.status === "done") {
      W(null);
      return;
    }
    if (t.card && !claimed.current.has(t.id)) {
      claimed.current.add(t.id);
      W(null);
      summarize(t, waiting);
    }
  }, [v, waiting, loading]);
  async function ask() {
    const res = await go("ask", { q });
    if (!res) return;
    if (auto)
      W({
        id: res.tasks[0].id,
        q: q.trim(),
        provider: state.provider,
        model: state.model,
      });
    Q("");
    U(false);
  }
  const ready = v.approved && !v.departed;
  return (
    <>
      <div className="ptHero">
        <div className="ptSign">
          <Network size={24} />
        </div>
        <div>
          <h2>{v.project}</h2>
          <p>
            {v.cloud ? tr("云端中继") : v.remote ? "Tailscale" : tr("局域网")} ·{" "}
            {v.name} · {v.host ? tr("发起人") : tr("成员")}　
            {v.cloud ? (v.relayReady ? tr("中继已连接") : tr("连接中…")) : v.ip}
            　{v.peer && "　" + v.peer + (v.online ? tr(" 在线") : tr(" 离线"))}
          </p>
        </div>
        <button className="btn" onClick={() => go("refresh")} disabled={busy}>
          <RefreshCw size={14} />
          {tr("刷新")}
        </button>
      </div>
      {v.error && <div className="ltWarn">{v.error}</div>}
      {chat && !ready ? (
        <button className="btn" onClick={openPair}>
          {t("查看专用连接", "View connection")}
        </button>
      ) : v.departed ? (
        <div className="ltCard">{tr("同事已退出。请解除配对后重新邀请。")}</div>
      ) : !v.peer ? (
        <div className="ltCard ptForm">
          <h3>{tr("把邀请码私下发给同事")}</h3>
          {v.code ? (
            <>
              <small>
                {v.remote && tr("同事须先在 Tailscale 中看到你的主机。")}
                {tr(
                  "请对方打开「消息 → ＋ → 专用连接」→「使用邀请码加入」。仅用一次，",
                )}
                {time(v.until)}
                {tr(" 前有效。")}
              </small>
              <textarea
                className="ptCode"
                readOnly
                rows={3}
                value={v.code}
                onClick={(e) => e.target.select()}
              />
            </>
          ) : (
            <small>
              {v.cloud && !v.relayReady
                ? tr("正在连接碰头 AI 中继，连接后会显示邀请码。")
                : tr("邀请已过期，请重新生成。")}
            </small>
          )}
          <div className="ltRow">
            {v.code && (
              <button
                className="btn primary"
                onClick={async () => {
                  try {
                    await api("copyInvite");
                    C(v.code);
                  } catch {
                    C("fail");
                  }
                }}
              >
                <Copy size={15} />
                {copied === v.code
                  ? tr("已复制")
                  : copied === "fail"
                    ? tr("请选择上方文字手动复制")
                    : tr("复制邀请码")}
              </button>
            )}
            <button
              className="ltLink"
              disabled={busy || !!v.error || (v.cloud && !v.relayReady)}
              onClick={() => go("invite")}
            >
              {tr("重新生成")}
            </button>
          </div>
        </div>
      ) : !ready ? (
        <div className="ltCard ptForm">
          <h3>
            {tr("与 ")}
            {v.peer}
            {tr(" 核对校验码")}
          </h3>
          <b className="ptVerify">{v.verify}</b>
          <small>
            {tr(
              "请通过当面或电话确认两边的显示名和校验码一致。若不一致，请退出配对。",
            )}
          </small>
          {v.host ? (
            <div>
              <button
                className="btn primary ptApprove"
                disabled={busy || !v.online}
                onClick={() => go("approve", { peer: v.peer })}
              >
                {tr("已核对，允许加入")}
              </button>
            </div>
          ) : (
            <strong>{tr("等待发起人确认…")}</strong>
          )}
        </div>
      ) : !chat ? (
        <button className="btn primary" onClick={openPair}>
          {t("打开配对聊天", "Open paired chat")}
        </button>
      ) : (
        <>
          <details className="ptPairOptions">
            <summary>
              {t(
                "自动求助、自动回复与经验卡",
                "Automatic help, replies and cards",
              )}
            </summary>
            <AutoAsk {...{ v, state, go, busy }} />
            <Learning {...{ v, state, go, busy }} />
            <Trial />
            <div className="ltCard ptCards">
              <div className="ltTitle">
                <h3>
                  {tr("手动补充 · ")}
                  {v.cards.length}
                </h3>
                <div className="ltRow">
                  <button
                    className="ltLink"
                    disabled={busy}
                    onClick={() => go("pause", { paused: !v.paused })}
                  >
                    {v.paused ? <Play size={14} /> : <CirclePause size={14} />}
                    {v.paused ? tr("恢复自动回复") : tr("暂停自动回复")}
                  </button>
                  {!adding && (
                    <button className="btn ptAdd" onClick={() => A(true)}>
                      <BookOpen size={14} />
                      {tr("添加经验卡")}
                    </button>
                  )}
                </div>
              </div>
              <p className="ltHint">
                {v.paused
                  ? tr("自动回复已暂停。")
                  : v.cards.length
                    ? tr("分身按关键词自动回复最相关的一张卡，不消耗模型额度。")
                    : tr("可选。需要指定回复内容时，可以另加经验卡。")}{" "}
              </p>
              {adding && (
                <Grant
                  {...{ go, busy }}
                  peer={v.peer}
                  onClose={() => A(false)}
                />
              )}
              {v.cards.map((c) => (
                <details key={c.id}>
                  <summary>{c.title}</summary>
                  <p>{c.body}</p>
                  <button
                    disabled={busy}
                    className="ltDanger"
                    onClick={() => go("remove", { id: c.id })}
                  >
                    {tr("撤销后续自动回复")}
                  </button>
                </details>
              ))}
            </div>
          </details>
          <PairHistory v={v}>
            {(t) => (
              <>
                {notes[t.id] && (
                  <div className="ptResult">
                    {notes[t.id].error || notes[t.id].reply}
                    <Usage info={notes[t.id].usage} />
                  </div>
                )}
                {t.mine && t.card && !notes[t.id]?.reply && (
                  <>
                    <button
                      className="ltLink"
                      disabled={!!loading}
                      onClick={() => summarize(t, state)}
                    >
                      <Sparkles size={15} />
                      {loading === t.id
                        ? tr("正在整理…")
                        : tr("用 ") + label(state) + tr(" 整理")}
                    </button>
                    <small>
                      {"　"}
                      {state.provider === "api"
                        ? locale === "en-US"
                          ? "Send the question and cards to your API. Charges may apply."
                          : "问题和卡片会发给所选 API，可能产生费用。"
                        : clientProviders.includes(state.provider)
                          ? tr("发送问题和卡片到云端，使用你的额度")
                          : tr("仅本机推理")}
                      {tr("，结果仅在本页显示")}
                    </small>
                  </>
                )}
                {t.status !== "done" && (
                  <div className="ltRow">
                    {t.mine ? (
                      <button
                        className="ltLink"
                        disabled={busy}
                        onClick={() => go("done", { id: t.id })}
                      >
                        <Check size={14} />
                        {tr("结束问题")}
                      </button>
                    ) : (
                      !t.card &&
                      manual !== t.id && (
                        <button className="ltLink" onClick={() => M(t.id)}>
                          {tr("我来补充")}
                        </button>
                      )
                    )}
                  </div>
                )}
                {!t.card && manual === t.id && t.status !== "done" && (
                  <Grant task={t} {...{ go, busy }} onClose={() => M("")} />
                )}
              </>
            )}
          </PairHistory>
          <div className="ltCard ptForm pairComposer">
            <div className="ltTitle">
              <h3>
                {tr("问 ")}
                {v.peer}
                {tr(" 的分身")}
              </h3>
              <button className="ltLink" onClick={() => Q(tr("灰度上线应该按什么顺序放量？"))}>
                {tr("试问灰度上线")}
              </button>
            </div>
            <textarea
              maxLength={360}
              rows={2}
              value={q}
              onChange={(e) => Q(e.target.value)}
              placeholder={tr("输入具体问题，只有这段文字会发给同事…")}
            />
            <div className="ltTitle">
              <label className="ptAuto">
                <input
                  type="checkbox"
                  checked={auto}
                  disabled={!!waiting || !!loading}
                  onChange={(e) => U(e.target.checked)}
                />
                {tr("收到经验后用 ")}
                {label(state)}
                {tr(" 整理一次")}
              </label>
              <button
                className="btn primary ptAsk"
                disabled={!q.trim() || busy || !!v.error}
                onClick={ask}
              >
                <Send size={14} />
                {tr("发送")}
              </button>
            </div>
            {auto && (
              <small>
                {state.provider === "api"
                  ? locale === "en-US"
                    ? "Send the question and cards to your API. Charges may apply."
                    : "问题和卡片会发给所选 API，可能产生费用。"
                  : clientProviders.includes(state.provider)
                    ? t("问题和收到的卡片会发给所选客户端并消耗你的额度。","Sends the question and cards to your client using your quota.")
                    : tr("问题和收到的卡片会交给本机模型。")}
                {tr("请停留在本页，离开将取消尚未触发的整理。")}
              </small>
            )}
            {waiting && (
              <button className="ltLink" onClick={() => W(null)}>
                {tr("等待经验卡 · 取消自动整理")}
              </button>
            )}
          </div>
        </>
      )}
      <div className="ltFoot">
        {tr(
          "配对聊天与私人记忆库独立。撤销授权不会收回已送达的内容。退出客户端会暂停通讯。",
        )}
      </div>
      {!chat && (
        <div className="ptEnd">
          {end ? (
            <>
              <small>
                {v.host
                  ? tr("将停止中继并删除本机配对消息、经验卡和邀请。")
                  : tr(
                      "将移除本机配对和经验卡。离线退出时请提醒主机解除配对。",
                    )}
                {tr("对方已保存的内容不受影响。")}
              </small>
              <div className="ltRow">
                <button className="btn" onClick={() => Z(false)}>
                  {tr("取消")}
                </button>
                <button
                  className="ltDanger"
                  disabled={busy}
                  onClick={() => go("end")}
                >
                  {tr("确认")}
                  {v.host
                    ? t("解除配对", "Unpair")
                    : t("退出配对", "Leave pairing")}
                </button>
              </div>
            </>
          ) : (
            <button className="ltDanger" onClick={() => Z(true)}>
              {v.host
                ? t("解除配对并关闭中继", "Unpair and stop relay")
                : t("退出配对", "Leave pairing")}
            </button>
          )}
        </div>
      )}
    </>
  );
}

export function Team(props) {
  const [demo, D] = useState(false),
    [v, V] = useState(null),
    [busy, B] = useState(false),
    [err, E] = useState("");
  const lock = useRef(false),
    seq = useRef(0);
  const [saved] = useState(() => props.chat && props.pairRoom
    ? props.pairPages?.get(props.pairRoom) : null);
  const cached = saved && saved.room === props.pairRoom ? saved : null;
  useEffect(() => {
    if (!v || !props.pairPages) return;
    if (v.active && v.approved && !v.departed && v.room) {
      props.pairPages.put(v.room, { room: v.room, peer: v.peer, tasks: v.tasks });
    } else props.pairPages.retain(new Set());
  }, [v, props.pairPages]);
  async function go(action, params = {}) {
    if (lock.current) return;
    lock.current = true;
    seq.current++;
    B(true);
    E("");
    try {
      const r = await api("team", { action, room: v?.room || "", ...params });
      V(r);
      return r;
    } catch (e) {
      E(fail(e));
    } finally {
      B(false);
      lock.current = false;
    }
  }
  useEffect(() => {
    let active = true,
      reading = false;
    async function read() {
      if (lock.current || reading) return;
      const n = seq.current;
      reading = true;
      try {
        const r = await api("team", { action: "state" });
        if (active && n === seq.current) V(r);
      } catch (e) {
        if (active) E(fail(e));
      } finally {
        reading = false;
      }
    }
    read();
    const timer = setInterval(read, v?.active ? 2000 : 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [v?.active]);
  return (
    <div className="ptTeam">
      {!props.chat && (
        <div className="ptTabs ptSwitch">
          <button aria-pressed={!demo} onClick={() => D(false)}>
            {t("双人配对", "Pair devices")}
          </button>
          <button
            className="ptDemo"
            aria-pressed={demo}
            onClick={() => D(true)}
          >
            {tr("本机演练")}
          </button>
        </div>
      )}
      {demo ? (
        <Relay {...props} />
      ) : (
        <>
          {err && (
            <div className="ltWarn">
              {err}
              <button onClick={() => go("state")}>{tr("重试")}</button>
            </div>
          )}
          {!v && cached ? (
            <PairHistory v={{ ...cached, tasks: cached.tasks.filter(t => Date.now() / 1000 - t.at < 86400) }} />
          ) : !v ? (
            <small>{tr("正在检查中继…")}</small>
          ) : v.active ? (
            <Paired
              chat={props.chat}
              openPair={props.openPair}
              key={v.room}
              {...{ v, go, busy }}
              state={props.state}
            />
          ) : props.chat ? (
            <button className="btn" onClick={props.openPair}>
              {t("查看专用连接", "View connection")}
            </button>
          ) : (
            <>
              <Setup profile={props.profile} {...{ v, go, busy }} />
              <Trial />
            </>
          )}
        </>
      )}
    </div>
  );
}
