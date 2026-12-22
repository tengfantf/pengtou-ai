import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  FileUp,
  FolderClosed,
  FolderSync,
  RefreshCw,
  ShieldCheck,
  FolderLock,
  ChevronRight,
  CloudDownload,
  Monitor,
  LockKeyhole,
  Pause,
  Play,
  Plus,
  FileText,
  Settings2,
  AlertCircle,
  Clock3,
  PlugZap,
  FileCheck2,
} from "lucide-react";
import { capability, modes } from "./capabilities";
import { Mark, Mode, ToolChoice, coding, officeTask, picked } from "./tools";
import { projects } from "./data";
import { archives, officeRecords, jobs, roots } from "./samples";
function Action({ primary = false, icon: Icon, children, ...props }) {
  return (
    <button
      type="button"
      className={"btn " + (primary ? "primary" : "")}
      {...props}
    >
      {Icon && <Icon size={16} />}
      {children}
    </button>
  );
}
function Tip({ children, error }) {
  const Icon = error ? AlertCircle : ShieldCheck;
  return (
    <div className={"cxTip " + (error ? "bad" : "")}>
      <Icon size={16} />
      <span>{children}</span>
    </div>
  );
}
const remember = (name, src, [tag, , question, answer]) => ({
  name,
  tag,
  question,
  answer,
  source: name + " · " + src,
});
const firstRecords = (name, project) =>
  coding(name)
    ? archives[projects.indexOf(project)] || archives[0]
    : officeRecords;
export function describe(project, items) {
  const topics = [...new Set(items.map((i) => i.tag))];
  if (!topics.length)
    return "我是" + project + "项目的新成员，正在积累工作经验。";
  return (
    "我在" +
    project +
    "项目中处理" +
    topics
      .slice(0, 4)
      .map((t) => t.slice(0, 18))
      .join("、") +
    (topics.length > 4 ? "等" : "") +
    "相关问题。"
  );
}
const examples = {
  chat: [
    [
      "风险跟进",
      "",
      "群里出现进度风险时怎么办？",
      "在项目群里说明受影响的里程碑，约定负责人和下一次同步时间。",
    ],
    [
      "决策归档",
      "",
      "怎样保留群内的决定？",
      "将最终方案、备选方案和取舍依据写入项目决策记录。",
    ],
  ],
  meeting: [
    [
      "会议纪要",
      "",
      "会议纪要如何区分结论和提议？",
      "将已确认的决定放在开头，待确认的问题单独列出。",
    ],
    [
      "复盘方法",
      "",
      "如何组织项目复盘？",
      "先列出关键事件的时间线，再讨论原因和下一次可验证的改进。",
    ],
  ],
  app: [
    [
      "答疑转交",
      "",
      "应用遇到没有依据的问题怎么办？",
      "请提问者补充操作步骤，将未解决的问题交给当班负责人。",
    ],
    [
      "验收反馈",
      "",
      "如何核实应用回答是否有效？",
      "用已有的验收案例复查回答，记录缺少依据的步骤。",
    ],
  ],
  docs: [
    [
      "文档维护",
      "",
      "项目文件更新后需要做什么？",
      "在变更记录里写明影响范围和生效日期，关联替代旧版本的文档。",
    ],
    [
      "验收依据",
      "",
      "如何整理验收标准？",
      "按交付项登记验收条件和证据链接，在确认范围内标明结论。",
    ],
  ],
};
function workRecord(name, object) {
  const spec = capability(name);
  const key =
    spec.cat === "D"
      ? "app"
      : ["腾讯会议", "通义听悟", "钉钉闪记"].includes(name)
      ? "meeting"
      : ["飞书", "钉钉", "企业微信", "百度如流"].includes(name)
      ? "chat"
      : "docs";
  return remember(
    name,
    object,
    examples[key][object.endsWith(spec.scopes[1]) ? 1 : 0]
  );
}
const dated = ["昨天", "4 天前", "18 天前"];
function demoRows(name, project, mode, objects = []) {
  const a = firstRecords(name, project);
  if (mode === "work") return objects.map((s) => workRecord(name, s));
  if (mode === "auto")
    return a.map((r, i) => remember(name, dated[i] + " · " + r[0] + "会话", r));
  const label =
    name === "Kimi"
      ? "已保存的记忆"
      : name === "DeepSeek"
      ? "历史对话"
      : "工作摘要";
  return a.map((r, i) => remember(name, label + " " + (i + 1), r));
}
export function recordsOf(sources) {
  return sources.flatMap((c) => c.items.filter((r) => r.included !== false));
}
function merged(a, b) {
  const seen = new Set(a.map((r) => r.answer.trim()));
  return [
    ...a,
    ...b.filter((r) => {
      if (seen.has(r.answer.trim())) return false;
      seen.add(r.answer.trim());
      return true;
    }),
  ];
}
function nextRecord(c) {
  const src = c.mode === "work" ? c.scopes[0] : "新会话";
  return remember(
    c.name,
    src + " · 新增示例",
    c.mode === "work"
      ? [
          "任务追踪",
          "",
          "周会上如何追踪未完成的任务？",
          "每次例会先核对上次未完成事项，更新阻塞原因并约定新的跟进日期。",
        ]
      : [
          "边界验证",
          "",
          "如何补齐边界测试？",
          "记录输入边界，用最小值、最大值和越界值分别验证返回结果。",
        ]
  );
}
function History({ spec, project, save, manual, previous }) {
  const { name, future, edition, detail, memory } = spec;
  const [installed, I] = useState(true),
    [status, S] = useState("idle"),
    [range, R] = useState(previous?.range || (future ? "仅新增" : "近 7 天")),
    [mem, M] = useState(previous?.mem || false),
    [ok, O] = useState(false);
  useEffect(() => {
    if (status === "checking") {
      let a = setTimeout(() => S("ready"), 650);
      return () => clearTimeout(a);
    }
  }, [status]);
  const items = demoRows(name, project, "auto").slice(
    0,
    future || range === "仅新增" ? 0 : range === "近 7 天" ? 2 : 3
  );
  if (memory && mem)
    items.push(
      remember(name, "项目记忆文件", [
        "验收习惯",
        "",
        "本项目如何记录验收结果？",
        "把复现条件、实际结果与通过标准分开记录。",
      ])
    );
  return (
    <>
      <p className="cxInfo">{detail}</p>
      <div className="cxBox">
        <div className="cxLine">
          <Monitor />
          <div>
            <b>{installed ? "碰头工作端已部署" : "工作端未安装"}</b>
            <small>{edition}</small>
          </div>
          <button
            className="wlink"
            onClick={() => {
              I(!installed);
              S("idle");
              O(false);
            }}
          >
            {installed ? "模拟未安装" : "模拟安装"}
          </button>
        </div>
        <div className="cxLine">
          <FolderLock />
          <div>
            <b>{project}</b>
            <small>~/work/{roots[projects.indexOf(project)]} · 仅此目录</small>
          </div>
          <LockKeyhole size={15} />
        </div>
      </div>
      {status !== "ready" ? (
        <>
          <Action
            primary
            icon={RefreshCw}
            disabled={!installed || status === "checking"}
            onClick={() => S("checking")}
          >
            {status === "checking" ? "正在检测…" : "模拟检测兼容性"}
          </Action>
          <button className="cxLink" onClick={() => S("failed")}>
            模拟不兼容
          </button>
          {status === "failed" && (
            <Tip error>没有找到兼容的会话来源。可重新检测或改为手动导入。</Tip>
          )}
        </>
      ) : (
        <>
          <div className="cxGood">
            <CheckCircle2 size={16} />
            {future ? "仅支持配置之后的新问答" : "发现 3 条可用的项目会话"} ·
            模拟结果
          </div>
          {!future && (
            <div className="cxChoice">
              <b>首次同步范围</b>
              <div>
                {["仅新增", "近 7 天", "近 30 天"].map((x) => (
                  <button
                    key={x}
                    aria-pressed={x === range}
                    onClick={() => R(x)}
                  >
                    {x}
                  </button>
                ))}
              </div>
            </div>
          )}
          {memory && (
            <label className="cxCheck">
              <input
                type="checkbox"
                checked={mem}
                onChange={(e) => M(e.target.checked)}
              />
              另选项目记忆文件（1 条），排除个人目录
            </label>
          )}
          <label className="cxCheck">
            <input
              type="checkbox"
              checked={ok}
              onChange={(e) => O(e.target.checked)}
            />
            允许在此项目持续同步新增问答
          </label>
          <Tip>
            {items.length
              ? "首次带入 " + items.length + " 条候选记忆，可在下一步排除。"
              : "首次不带入旧记录。生成分身后可以模拟新增会话。"}
            原始聊天默认留在本机。
          </Tip>
          <Action
            primary
            icon={PlugZap}
            disabled={!ok}
            onClick={() =>
              save({
                name,
                mode: "auto",
                range,
                mem,
                items,
                scope: range + " · 后续新增问答" + (mem ? " · 项目记忆" : ""),
              })
            }
          >
            开启自动同步
          </Action>
        </>
      )}
      <button className="cxFallback" onClick={manual}>
        改用手动导入
      </button>
    </>
  );
}
function Resources({ spec, project, save, manual, previous }) {
  const { grant, name, scopes, policy, limit, future, cat } = spec;
  const [status, S] = useState("idle"),
    [selected, P] = useState(previous?.scopes || []),
    [only, F] = useState(future || previous?.only || false),
    [permit, A] = useState(false);
  const needs = name === "企业微信" || cat === "D";
  const options = scopes.map((t) => project + " · " + t);
  const toggle = (n) =>
    P(
      selected.includes(n) ? selected.filter((x) => x !== n) : [...selected, n]
    );
  return (
    <>
      <p className="cxInfo">{limit}</p>
      <div className="cxBox">
        <div className="cxLine">
          <FolderSync />
          <div>
            <b>{grant}</b>
            <small>星河科技 · {project} · 只读</small>
          </div>
          {status === "ok" && <CheckCircle2 color="#008878" />}
        </div>
      </div>
      {status !== "ok" ? (
        <>
          {needs && (
            <label className="cxCheck">
              <input
                type="checkbox"
                checked={permit}
                onChange={(e) => A(e.target.checked)}
              />
              {cat === "D"
                ? "模拟已获得此应用的会话查询权限，范围仅限该应用"
                : "模拟已开通存档服务，并完成必要的告知与同意"}
            </label>
          )}
          <Action
            primary
            icon={ShieldCheck}
            disabled={needs && !permit}
            onClick={() => S("ok")}
          >
            模拟企业授权
          </Action>
          <button className="cxLink" onClick={() => S("denied")}>
            模拟权限不足
          </button>
          {status === "denied" && (
            <Tip error>
              权限不足，未读取资料。请管理员开通「{grant}
              」后重试，或改用手动导入。
            </Tip>
          )}
        </>
      ) : (
        <>
          <div className="cxGood">
            <CheckCircle2 size={16} />
            已模拟授权 · 勾选允许同步的范围
          </div>
          <div className="cxBox">
            {options.map((n) => (
              <label key={n} className="cxCheck">
                <input
                  type="checkbox"
                  checked={selected.includes(n)}
                  onChange={() => toggle(n)}
                />
                <FolderClosed size={15} />
                {n}
              </label>
            ))}
            <div className="blocked">
              <LockKeyhole size={14} />
              个人空间及其他项目 · 无权访问
            </div>
          </div>
          {!future && (
            <label className="cxCheck">
              <input
                type="checkbox"
                checked={!only}
                onChange={() => F(!only)}
              />
              首次带入已选范围内的现有{cat === "D" ? "应用会话" : "资料"}
            </label>
          )}
          <Tip>
            {policy}。
            {only
              ? "仅从现在开始。"
              : "首批 " + selected.length + " 条示例，可在下一步筛选。"}
            不读取个人 AI 聊天记录。
          </Tip>
          <Action
            primary
            disabled={!selected.length}
            onClick={() =>
              save({
                name,
                mode: "work",
                scopes: selected,
                only,
                scope: policy + (only ? " · 仅新增" : " · 含已有资料"),
                items: only ? [] : demoRows(name, project, "work", selected),
              })
            }
            icon={FolderSync}
          >
            确认同步范围
          </Action>
        </>
      )}
      <button className="cxFallback" onClick={manual}>
        改用手动导入
      </button>
    </>
  );
}

function parse(name, text, json) {
  if (!text.trim()) throw Error("内容为空，请重新选择。");
  if (text.length > 32000) throw Error("请使用 32 KB 以内的示例文件。");
  let items;
  if (json) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw Error("JSON 格式不正确，请使用示例结构。");
    }
    if (
      !Array.isArray(parsed) ||
      !parsed.length ||
      parsed.some((x) => typeof x?.answer !== "string" || !x.answer.trim())
    )
      throw Error("请使用对象数组，每条记录需要有 answer 字段。");
    items = parsed;
  } else
    items = text
      .trim()
      .split(/\n\s*\n/)
      .map((x) => ({ answer: x.trim() }));
  if (items.length > 12 || items.some((x) => x.answer.length > 800))
    throw Error("最多预览 12 条，每条不超过 800 字，建议分段导入。");
  return merged(
    [],
    items.map((x, i) =>
      remember(name, "主动导入 " + (i + 1), [
        String(x.title || "工作经验 " + (i + 1)).slice(0, 42),
        "",
        String(x.question || "第 " + (i + 1) + " 条经验是什么？").slice(0, 120),
        x.answer.trim(),
      ])
    )
  );
}
function Manual({ spec, project, save, restore, append }) {
  const { name, help, mode } = spec;
  const [text, T] = useState(""),
    [rows, R] = useState([]),
    [error, E] = useState(""),
    [tab, B] = useState("示例"),
    [drag, D] = useState(false);
  const input = useRef(),
    readID = useRef(0);
  function useRows(items) {
    R(items.map((r) => ({ ...r, included: true })));
    E("");
  }
  function preview() {
    try {
      useRows(parse(name, text, false));
    } catch (e) {
      R([]);
      E(e.message);
    }
  }
  async function loadFile(file) {
    if (!file) return;
    const seq = ++readID.current;
    E("");
    R([]);
    try {
      if (!/\.(md|txt|json)$/i.test(file.name) || file.size > 32768)
        throw Error(
          "请选择 32 KB 以内的 TXT、Markdown 或简化 JSON。压缩包请先解压。"
        );
      let content = await file.text();
      if (seq === readID.current)
        useRows(parse(name, content, /\.json$/i.test(file.name)));
    } catch (e) {
      if (seq === readID.current) E(e.message);
    }
  }
  const selected = rows.filter((r) => r.included);
  const label =
    name === "Kimi"
      ? "示例记忆"
      : name === "DeepSeek"
      ? "示例历史对话"
      : "示例资料";
  return (
    <>
      <p className="cxInfo">{help}</p>
      <div className="cxTabs">
        {["示例", "粘贴文字", "本地文件"].map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              readID.current++;
              B(t);
              R([]);
              E("");
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "示例" && !rows.length && (
        <button
          className="cxDrop"
          onClick={() => useRows(demoRows(name, project, "manual"))}
        >
          <CloudDownload size={25} />
          <b>载入{label}</b>
          <small>试用 3 条虚构内容，无需提供真实资料</small>
        </button>
      )}
      {tab === "粘贴文字" && (
        <>
          <textarea
            aria-label="示例文字"
            placeholder="粘贴虚构工作方法，用空行分隔多条记录"
            rows={3}
            value={text}
            onChange={(e) => {
              T(e.target.value);
              R([]);
              E("");
            }}
          />
          <Action disabled={!text.trim()} onClick={preview} icon={FileText}>
            预览文字
          </Action>
        </>
      )}
      {tab === "本地文件" && (
        <>
          <input
            ref={input}
            type="file"
            hidden
            accept=".txt,.md,.json"
            onChange={(e) => {
              loadFile(e.target.files[0]);
              e.target.value = "";
            }}
          />
          <button
            className={"cxDrop " + (drag ? "over" : "")}
            onClick={() => input.current.click()}
            onDragOver={(e) => {
              e.preventDefault();
              D(true);
            }}
            onDragLeave={() => D(false)}
            onDrop={(e) => {
              e.preventDefault();
              D(false);
              loadFile(e.dataTransfer.files[0]);
            }}
          >
            <FileUp size={23} />
            <b>选择或拖入示例文件</b>
            <small>TXT、Markdown 或简化 JSON · 最大 32 KB</small>
          </button>
          <details className="cxFormat">
            <summary>支持的示例格式</summary>
            <p>
              纯文本用空行分段。简化 JSON 用以下结构，最多 12
              条。不支持直接解析厂商完整归档。
            </p>
            <code>
              {
                '[{"title":"复盘","question":"如何跟进？","answer":"确认负责人和截止日。"}]'
              }
            </code>
          </details>
        </>
      )}
      {error && <Tip error>{error}</Tip>}
      {rows.length > 0 && (
        <>
          <div className="cxGood">
            <FileCheck2 size={16} />
            选中 {selected.length} / {rows.length} 条 · 可取消无关内容
          </div>
          <div className="cxBox">
            {rows.map((r, i) => (
              <label key={i} className="cxCheck">
                <input
                  type="checkbox"
                  checked={r.included}
                  onChange={() =>
                    R(
                      rows.map((a, j) =>
                        i === j ? { ...a, included: !a.included } : a
                      )
                    )
                  }
                />
                <div>
                  <b>{r.tag}</b>
                  <small>{r.answer}</small>
                </div>
              </label>
            ))}
          </div>
        </>
      )}
      <Tip>
        仅导入本次选中的文字，后续需再次导入。请只用虚构资料，确认的片段会保存在当前浏览器。
      </Tip>
      {rows.length > 0 && (
        <Action
          primary
          disabled={!selected.length}
          icon={FileUp}
          onClick={() =>
            save({
              name,
              mode: "manual",
              scope: "按次导入 · 不读取新增对话",
              items: selected,
            })
          }
        >
          确认导入 {selected.length} 条
        </Action>
      )}
      {!append && (
        <button
          className="cxLink"
          onClick={() =>
            save({ name, mode: "manual", scope: "尚未导入", items: [] })
          }
        >
          稍后导入
        </button>
      )}
      {mode !== "manual" && restore && (
        <button className="cxFallback" onClick={restore}>
          返回{modes[mode]}
        </button>
      )}
    </>
  );
}

function Setup({ name, project, save, previous }) {
  const spec = capability(name);
  const [fallback, F] = useState(
    previous?.mode === "manual" && spec.mode !== "manual"
  );
  const mode = fallback ? "manual" : spec.mode;
  const Panel =
    mode === "auto" ? History : mode === "work" ? Resources : Manual;
  return (
    <div className="cxPanel">
      <div className="cxHeader">
        <Mark name={name} />
        <strong>{name}</strong>
        <Mode mode={mode} badge={!fallback && spec.badge} />
      </div>
      {previous && (
        <Tip>
          已配置 · {previous.scope}
          。重新确认将替换此来源的记录，离开此页会放弃未确认的修改。
        </Tip>
      )}
      <Panel
        {...{ project, spec, previous, save }}
        manual={() => F(true)}
        restore={() => F(false)}
      />
    </div>
  );
}

export function Preview({ connections, change }) {
  const count = recordsOf(connections).length;
  const mark = (fn) =>
    change(
      connections.map((c) => ({
        ...c,
        items: c.items.map((r) => ({ ...r, included: fn(r) })),
      }))
    );
  return (
    <div className="cxPreview">
      <div className="cxBetween">
        <b>
          已选 {count} 条 · {connections.length} 个来源
        </b>
        <button className="wlink" onClick={() => mark(() => !count)}>
          {count ? "全部取消" : "全部选择"}
        </button>
      </div>
      {connections.map((c) => (
        <div className="cxBox" key={c.name}>
          <div className="cxLine">
            <Mark name={c.name} />
            <div>
              <b>{c.name}</b>
              <small>{c.scope}</small>
            </div>
            <Mode mode={c.mode} />
          </div>
          {c.scopes && <div className="blocked">{c.scopes.join("、")}</div>}
          {c.items.length ? (
            c.items.map((r, i) => (
              <label className="cxCheck" key={i}>
                <input
                  type="checkbox"
                  checked={r.included !== false}
                  onChange={() =>
                    mark((x) =>
                      x === r ? x.included === false : x.included !== false
                    )
                  }
                />
                <div>
                  <b>
                    {r.tag} · {r.source}
                  </b>
                  <small>{r.answer}</small>
                </div>
              </label>
            ))
          ) : (
            <div className="blocked">
              <Clock3 size={15} />
              {c.mode === "manual"
                ? "尚未导入，可在工作台追加。"
                : "不导入历史，等待新的授权内容。"}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
export const approved = (cs) =>
  cs.map((c) => ({ ...c, items: recordsOf([c]) }));
export function ConnectFlow({
  project,
  initialTools = [],
  initialConnections = [],
  onSave,
  onCancel,
  manage = false,
}) {
  const [ts, T] = useState(initialTools),
    [configs, C] = useState(initialConnections),
    [current, setCur] = useState(""),
    [stage, G] = useState("choose");
  const ref = useRef();
  const chosen = ts
    .map((t) => configs.find((c) => c.name === t))
    .filter(Boolean);
  const remaining = ts.filter((t) => !chosen.some((c) => c.name === t));
  const previous = chosen.find((c) => c.name === current);
  function visit(t) {
    G(t ? "setup" : "review");
    setCur(t || "");
  }
  function save(c) {
    C([...configs.filter((x) => x.name !== c.name), c]);
    visit(remaining.find((t) => t !== c.name));
  }
  useEffect(() => {
    const el = ref.current;
    if (el.getBoundingClientRect().top < 0)
      el.scrollIntoView({ block: "start" });
    const rail = el.querySelector(".cxRail"),
      active = rail?.querySelector("[aria-pressed=true]");
    if (active) {
      const b = active.getBoundingClientRect(),
        v = rail.getBoundingClientRect();
      if (b.left < v.left || b.right > v.right)
        rail.scrollLeft += b.left - v.left;
      if (b.top < v.top || b.bottom > v.bottom) rail.scrollTop += b.top - v.top;
    }
  }, [stage, current]);
  return (
    <div className="cxFlow" ref={ref}>
      <div className="cxBetween">
        <h2>
          {stage === "choose"
            ? "你平时用哪些 AI 工具？"
            : stage === "setup"
            ? "逐个设置接入范围"
            : manage
            ? "确认接入与记忆"
            : "接入设置完成"}
        </h2>
        {stage !== "choose" && (
          <button className="wlink" onClick={() => G("choose")}>
            <ArrowLeft size={14} />
            调整工具
          </button>
        )}
      </div>
      <p className="cxIntro">
        {project} ·{" "}
        {stage === "choose"
          ? "可多选，第一款为主工具。点击接入方式筛选。"
          : stage === "setup"
          ? "每款工具独立配置，确认后自动进入下一款。"
          : "检查来源和范围，点击工具可重新设置。"}
        仅演示，不连接真实账号。
      </p>
      {stage === "choose" ? (
        <>
          <ToolChoice value={ts} onChange={T} />
          {manage && initialTools.some((t) => !ts.includes(t)) && (
            <Tip error>保存后会移除取消选择的来源及它提供的分身记忆。</Tip>
          )}
          <div className="cxFoot">
            {onCancel && (
              <Action onClick={onCancel}>{manage ? "取消" : "上一步"}</Action>
            )}
            <Action
              primary
              disabled={!ts.length}
              onClick={() => visit(remaining[0])}
            >
              {ts.length && !remaining.length ? "检查接入设置" : "配置接入方式"}
              <ArrowRight size={15} />
            </Action>
          </div>
        </>
      ) : (
        <>
          {stage === "setup" ? (
            <div className="cxLayout">
              <div className="cxAside">
                <div className="cxProgress">
                  已配置 {chosen.length} / {ts.length}
                </div>
                <div className="cxRail">
                  {ts.map((t) => {
                    let c = chosen.find((x) => x.name === t);
                    return (
                      <button
                        key={t}
                        aria-pressed={t === current}
                        onClick={() => setCur(t)}
                      >
                        <Mark name={t} />
                        <div>
                          {t}
                          <small>{modes[c?.mode || capability(t).mode]}</small>
                        </div>
                        {c ? (
                          <CheckCircle2 size={15} />
                        ) : (
                          <ChevronRight size={15} />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
              <Setup
                key={current}
                name={current}
                {...{ project, save, previous }}
              />
            </div>
          ) : (
            <>
              {chosen.map((c) => (
                <button
                  key={c.name}
                  className="cxLine cxReview"
                  onClick={() => visit(c.name)}
                >
                  <Mark name={c.name} />
                  <div>
                    <b>
                      {c.name} {ts[0] === c.name && " · 主工具"}
                    </b>
                    <small>
                      {c.scope}
                      {c.paused ? " · 已暂停" : ""}
                    </small>
                  </div>
                  <Mode mode={c.mode} />
                  <ChevronRight size={16} />
                </button>
              ))}
              {manage && <Preview connections={chosen} change={C} />}
            </>
          )}
          <div className="cxFoot">
            {manage && <Action onClick={onCancel}>取消</Action>}
            {stage === "review" ? (
              <Action
                primary
                icon={Check}
                disabled={!!remaining.length}
                onClick={() => onSave(approved(chosen))}
              >
                {manage ? "保存接入设置" : "预览分身记忆"}
              </Action>
            ) : (
              previous && (
                <Action onClick={() => visit(remaining[0])}>
                  保留原配置并继续
                </Action>
              )
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function ConnectionManager({ member: p, update }) {
  const [editing, E] = useState(false),
    [append, A] = useState(""),
    [msg, M] = useState("");
  const cs = p.connections || [];
  function apply(next, message) {
    const records = [...recordsOf(next), ...p.records.filter((r) => !r.name)];
    const tool = next[0].name;
    update({
      ...p,
      bio:
        p.customBio || p.customBio === undefined
          ? p.bio
          : describe(p.project, records),
      records,
      connections: next,
      tool,
      tools: next.map((c) => c.name),
      task: coding(tool)
        ? jobs[projects.indexOf(p.project)]
        : officeTask(p.project),
    });
    E(false);
    A("");
    M(message);
  }
  function modify(c, patch, msg) {
    apply(
      cs.map((a) => (a === c ? { ...c, ...patch } : a)),
      msg
    );
  }
  function add(c, newItems) {
    const items = merged(c.items, newItems);
    const delta = items.length - c.items.length;
    modify(
      c,
      {
        items,
        scope: c.mode === "manual" ? "按次导入 · 不读取新增对话" : c.scope,
      },
      c.name +
        (delta ? " · 已新增 " + delta + " 条记忆" : " · 示例已存在，未重复加入")
    );
  }
  if (editing)
    return (
      <ConnectFlow
        manage
        project={p.project}
        initialTools={picked(p)}
        initialConnections={cs}
        onSave={(list) => apply(list, "设置已保存")}
        onCancel={() => E(false)}
      />
    );
  if (append)
    return (
      <div className="cxPanel">
        <div className="cxBetween">
          <h3>{append} · 追加导入</h3>
          <button className="wlink" onClick={() => A("")}>
            取消
          </button>
        </div>
        <Manual
          append
          spec={capability(append)}
          project={p.project}
          save={(result) =>
            add(
              cs.find((c) => c.name === append),
              result.items
            )
          }
        />
      </div>
    );
  return (
    <div className="cxManage">
      <div className="cxBetween">
        <h3>
          {cs.length} 个来源 · {recordsOf(cs).length} 条记忆
        </h3>
        <Action primary icon={Settings2} onClick={() => E(true)}>
          管理工具
        </Action>
      </div>
      <Tip>
        {msg ||
          (!cs.length
            ? "旧版配置需要重新选择接入范围。"
            : "暂停仅停止新增，历史记忆仍会保留。手动来源需主动追加。")}
      </Tip>
      {cs.map((c) => (
        <div key={c.name} className="cxBox">
          <div className="cxLine">
            <Mark name={c.name} />
            <div>
              <b>
                {c.name}
                {c.name === p.tool ? " · 主工具" : ""}
              </b>
              <small>{c.scope}</small>
            </div>
            <Mode mode={c.mode} />
          </div>
          {c.scopes && <div className="blocked">{c.scopes.join("、")}</div>}
          <div className="cxBetween cxControl">
            <span>
              {c.items.length} 条记忆 ·{" "}
              {c.mode === "manual"
                ? "按次导入"
                : c.paused
                ? "已暂停"
                : "同步中（模拟）"}
            </span>
            {c.mode === "manual" ? (
              <Action icon={FileUp} onClick={() => A(c.name)}>
                追加导入
              </Action>
            ) : (
              <div>
                <Action
                  icon={c.paused ? Play : Pause}
                  onClick={() =>
                    modify(
                      c,
                      { paused: !c.paused },
                      c.name + (c.paused ? " · 同步已恢复" : " · 同步已暂停")
                    )
                  }
                >
                  {c.paused ? "恢复" : "暂停"}
                </Action>
                <Action
                  icon={Plus}
                  disabled={c.paused}
                  onClick={() => add(c, [nextRecord(c)])}
                >
                  模拟新增
                </Action>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
