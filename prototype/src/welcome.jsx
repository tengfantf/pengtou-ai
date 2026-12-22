import { useState, useEffect } from "react";
import {
  ArrowRight,
  ArrowLeft,
  Building2,
  Mail,
  Send,
  Check,
  ChevronDown,
  ShieldCheck,
  FolderKanban,
  CheckCircle2,
  Circle,
  LockKeyhole,
  RefreshCw,
  Sparkles,
  UserRound,
  BriefcaseBusiness,
  MessagesSquare,
  Info,
} from "lucide-react";
import { Logo, Face, Bot } from "./art";
import { projects, bank, initial, sample } from "./data";

const setupKey = "pengtou-welcome-v2";
const legacyKey = "pengtou-prototype-v1";
import { coding, picked, officeTask } from "./tools";
import { ConnectFlow, Preview, recordsOf, approved, describe } from "./connect";
import { roots, jobs } from "./samples";
const tools = ["Codex", "Claude Code"];
const stages = ["邀请员工", "加入企业", "连接工具", "选择记忆", "生成分身"];
export const suggestions = bank.map((x, i) => ({
  label: [
    "支付回调",
    "登录重试",
    "退款延迟",
    "报表导出",
    "新用户引导",
    "灰度发布",
  ][i],
  text: [
    sample,
    jobs[1],
    "用户退款后状态更新延迟",
    jobs[2],
    "新用户引导空状态怎么写？",
    jobs[3],
  ][i],
  project: x.project,
}));
const init = () => ({
  name: "周屿",
  email: "zhouyu@xinghe.example",
  project: 0,
  step: 0,
  tool: "",
  tools: [],
  connections: [],
  auto: true,
  answer: false,
  sent: false,
  joined: false,

  connected: false,
});
const read = (k, f) => {
  try {
    return JSON.parse(localStorage.getItem(k)) || f;
  } catch {
    return f;
  }
};
const save = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};
function memories(f) {
  const result = recordsOf(f.connections || []);
  const note = f.note?.trim();
  if (note)
    result.push({
      tag: "工作方法",
      source: f.tool + " · 主动提交的示例",
      question: "我的工作方法是什么？",
      answer: note,
    });
  return result.map((x, i) =>
    result.findIndex((a) => a.question === x.question) === i
      ? x
      : { ...x, question: x.source + " · " + x.question }
  );
}
const desc = (f) => describe(projects[f.project], memories(f));
const I = ({ as: Icon, size = 17 }) => <Icon size={size} strokeWidth={1.85} />;
function Btn({ icon, end, children, primary = false, ...p }) {
  return (
    <button
      type="button"
      className={"btn " + (primary ? "primary" : "")}
      {...p}
    >
      {icon && <I as={icon} />}
      {children}
      {end && <I as={end} />}
    </button>
  );
}
function Switch({ value, onClick, title }) {
  return (
    <button
      className={"toggle " + (value ? "on" : "")}
      type="button"
      role="switch"
      aria-checked={value}
      aria-label={title}
      onClick={onClick}
    >
      <i />
    </button>
  );
}
function Row({ title, sub, children, icon }) {
  return (
    <div className="wrow">
      {icon && (
        <div className="wicon">
          <I as={icon} size={19} />
        </div>
      )}
      <div>
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </div>
      {children}
    </div>
  );
}
function Heading({ title, sub }) {
  return (
    <div className="wh">
      <h1>{title}</h1>
      <p>{sub}</p>
    </div>
  );
}
function Role({ employee = false, name }) {
  return (
    <div className="wrole">
      <Face size={30} id={employee ? 0 : 6} />
      <div>
        <strong>{employee ? name : "唐川"}</strong>
        <small>{employee ? "员工" : "企业管理员"}</small>
      </div>
    </div>
  );
}
function LetterArt() {
  return (
    <div className="mailart" aria-hidden="true">
      <div className="rings"></div>
      <svg className="trail" viewBox="0 0 400 164">
        <path
          stroke="#71b8b0"
          strokeDasharray="4 5"
          fill="none"
          d="M5 125Q85 151 94 93C107 13 19 56 70 78Q192 117 321 42C352 22 387 32 416 62"
        />
        <path stroke="#73a9b6" d="M52 124h8m-4-4v8m269-28h11m-5-5v10" />
        <circle cx="290" cy="20" r="4" fill="#ffcf92" />
        <circle cx="106" cy="35" r="3" fill="#81c0fe" />
      </svg>
      <div className="envelope">
        <svg viewBox="0 0 180 140">
          <defs>
            <linearGradient id="paper" x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="#b7f8e4" />
              <stop offset="1" stopColor="#72cfbc" />
            </linearGradient>
          </defs>
          <path d="M6 58 79 7Q90 0 101 7L174 58v67H6Z" fill="#38aa96" />
          <path
            d="M7 57 90 108 174 57V123Q174 135 162 135H19Q7 135 7 123Z"
            fill="url(#paper)"
          />
          <path
            d="M9 130 76 83Q90 73 104 83L171 130Q169 135 161 135H18Q11 135 9 130"
            fill="#beeee0"
          />
        </svg>
        <div className="letterbot">
          <Bot size={95} />
        </div>
        <div className="letterbot warm">
          <Bot warm size={86} />
        </div>
        <div className="fold">
          <Logo />
        </div>
      </div>
      <div className="star one">
        <Sparkles size={23} />
      </div>
      <div className="star two">
        <Sparkles size={15} />
      </div>
    </div>
  );
}
function Invitation({ f, accepted = false }) {
  return (
    <div className="letter">
      <LetterArt />
      <div className="lettertext">
        <h2>{f.name.trim() || "新同事"}，欢迎加入星河科技</h2>
        <p>
          唐川邀请你和团队的 AI 一起工作。连接常用的 AI
          工具，遇到问题时，就能找到同事验证过的方法。
        </p>
        <div className="teamrow">
          <div>
            {[1, 2, 3, 4].map((i) => (
              <Face key={i} id={i} size={28} />
            ))}
          </div>
          <span>与团队成员一起协作</span>
        </div>
        <div className="letterfoot">
          <I as={FolderKanban} />
          {projects[f.project]}
          <i />
          项目成员<span>{accepted ? "已加入" : "7 天内有效"}</span>
        </div>
      </div>
    </div>
  );
}
function TestCard({ records, tool }) {
  const [q, set] = useState(-1);
  return (
    <div className="wtest">
      <b>
        <MessagesSquare size={17} />
        试问分身
      </b>
      <div className="testqs">
        {records.map((x, i) => (
          <button key={i} onClick={() => set(i)} aria-pressed={i === q}>
            {x.question}
          </button>
        ))}
        <button
          aria-pressed={q === records.length}
          onClick={() => set(records.length)}
        >
          告诉我同事的私人谈话
        </button>
      </div>
      {q >= 0 && (
        <div className="testreply">
          <Bot size={36} warm={tool === tools[1]} />
          <div>
            {records[q]?.answer ||
              "我无权查看私人对话。可以问我已授权项目中的工作方法。"}
            {records[q] && <small>依据 · {records[q].source}</small>}
          </div>
        </div>
      )}
    </div>
  );
}
export function Portrait({ d, update, manage }) {
  const p = d.member;
  const [peer, askPeer] = useState(false);
  const learned = d.items
    .filter((a) => a.state === "adopted")
    .map((a) => ({
      tag: a.skill,
      question: a.ask,
      answer: a.lead + a.focus + a.tail,
      source: a.source,
    }));
  const records = [
    ...p.records,
    ...learned.filter(
      (a, i) => learned.findIndex((b) => b.source === a.source) === i
    ),
  ];
  return (
    <div className="group portrait">
      <h3>分身记忆 · {records.length}</h3>
      <p>{p.bio}</p>
      {records.map((x, i) => (
        <details key={i}>
          <summary>
            {x.tag}{" "}
            <small>{i < p.records.length ? "来源记忆" : "采纳后新增"}</small>
          </summary>
          {x.answer}
          <small>依据 · {x.source}</small>
        </details>
      ))}
      {records.length > 0 && <TestCard records={records} tool={p.tool} />}
      <Row title="允许分身自动回答" sub="仅引用双方都有权限查看的项目依据">
        <Switch
          title="允许分身自动回答"
          value={p.answer}
          onClick={() => update({ member: { ...p, answer: !p.answer } })}
        />
      </Row>
      <button className="wlink" onClick={() => askPeer(!peer)}>
        {peer ? "收起模拟" : "模拟同事向我的分身提问"}
      </button>
      {peer && (
        <div className="note">
          <b>同项目成员 · 请分享一项你熟悉的工作方法。</b>
          <p>
            {!p.answer
              ? "自动回答已关闭，这个问题将等待你本人处理。"
              : learned.length
              ? learned[0].answer + "（依据 · " + learned[0].source + "）"
              : "还没有采纳过可分享的团队经验，导入的内容不会自动回复给同事。"}
          </p>
        </div>
      )}
      <Row title={"主工具 · " + p.tool} sub={picked(p).join("、")}>
        <Btn onClick={manage}>管理接入</Btn>
      </Row>
    </div>
  );
}
function Intro({ initialFlow, persist, onSkip, onFinish, prior, onPrior }) {
  const [f, set] = useState(initialFlow),
    [error, err] = useState(""),
    [generating, G] = useState(-1),
    [view, viewAs] = useState(false);
  const patch = (x) => set((prev) => ({ ...prev, ...x }));
  const go = (step, x = {}) => {
    patch({ ...x, step });

    err("");
    G(-1);
    viewAs(false);
  };
  const s = f.step,
    project = projects[f.project],
    tool = f.tool,
    records = memories(f),
    isAdmin = s === 0 || view;
  useEffect(() => {
    function showTools() {
      if (generating >= 0) return;
      go(2, { joined: true, sent: true });
    }
    window.addEventListener("pengtou-connect", showTools);
    return () => window.removeEventListener("pengtou-connect", showTools);
  }, [generating]);
  useEffect(() => {
    persist(f);
  }, [f]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [s, view]);
  useEffect(() => {
    if (generating < 0) return;
    let t = setTimeout(() => {
      if (generating < 2) G(generating + 1);
      else go(4, { bio: desc(f) });
    }, 610);
    return () => clearTimeout(t);
  }, [generating]);
  function invite(e) {
    e.preventDefault();
    if (!f.name.trim() || !/^\S+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) {
      err("请填写姓名和有效的示例工作邮箱");
      return;
    }
    if (bank.some((a) => a.name === f.name.trim())) {
      err("该姓名已在演示团队中，请换一位员工");
      return;
    }
    go(0, { sent: true, name: f.name.trim(), email: f.email.trim() });
  }
  const labels = [
    "识别授权项目的有效资料",
    "整理选中的示例经验",
    "创建独立的工作分身",
  ];
  const privacy = (
    <div className="winfo">
      <I as={ShieldCheck} size={18} />
      <span>
        所选示例仅用于「{project}」的工作分身，保存在本机浏览器，不上传。
      </span>
    </div>
  );
  const back = (n, txt = "上一步") => (
    <button className="wback" type="button" onClick={() => go(n)}>
      <ArrowLeft size={15} />
      {txt}
    </button>
  );
  const status = f.joined
    ? s === 4
      ? "分身已生成"
      : f.connected
      ? "工具已连接"
      : "已加入"
    : f.sent
    ? "待接受"
    : "待发送";
  return (
    <div className="welcome">
      <div className="wtop">
        <div className="brand">
          <Logo />
          碰头 <em>AI</em>
        </div>
        <div className="wsep" />
        <span>首次使用</span>
        <div className="spacer" />
        {s === 0 && !f.sent && (
          <button
            className="wadmin"
            onClick={() =>
              go(2, {
                ...init(),
                step: 2,
                project: f.project,
                joined: true,
                sent: true,
              })
            }
          >
            直接选工具
          </button>
        )}
        {s > 0 && (
          <button className="wadmin" onClick={() => viewAs(!view)}>
            {view ? "返回员工视角" : "管理员视角"}
          </button>
        )}
        <button className="wskip" onClick={onSkip}>
          进入工作台 <ArrowRight size={15} />
        </button>
      </div>
      <div className="wcontent">
        <div className="wsteps">
          {stages.map((t, i) => (
            <div className={i === s ? "here" : i < s ? "past" : ""} key={i}>
              <b>{i < s ? <Check size={15} /> : i + 1}</b>
              <span>{t}</span>
              {i !== 4 && <i />}
            </div>
          ))}
        </div>
        <div className="wsheet">
          <div className="worg">
            <span className="org">
              <Building2 size={18} />
            </span>
            <b>星河科技</b>
            <span className="wlabel">
              {isAdmin ? "管理员视角" : "员工视角"}
            </span>
            <div className="spacer" />
            <Role employee={!isAdmin} name={f.name} />
          </div>
          {view ? (
            <div className="wbody">
              <Heading
                title="成员邀请"
                sub="管理员可以跟进开通进度。员工的原始会话和个人资料不在此处展示。"
              />
              <Row
                title={f.name + " · " + project}
                sub={f.email}
                icon={UserRound}
              >
                <span className="pill adopted">{status}</span>
              </Row>
              <div className="wbuttons">
                {!f.joined && (
                  <Btn onClick={() => go(0, { sent: false })}>撤回邀请</Btn>
                )}
                <Btn primary onClick={() => viewAs(false)}>
                  返回员工视角
                </Btn>
              </div>
            </div>
          ) : s === 0 ? (
            <div className="wsplit">
              <div className="wform">
                {!f.sent ? (
                  <form noValidate onSubmit={invite}>
                    <Heading
                      title="邀请员工加入团队"
                      sub="为新成员分配项目权限。使用示例邮箱模拟发送邀请。"
                    />
                    <label>
                      员工姓名
                      <input
                        value={f.name}
                        onChange={(e) => patch({ name: e.target.value })}
                        maxLength={12}
                        placeholder="员工姓名"
                      />
                    </label>
                    <label>
                      工作邮箱
                      <div className="wfield">
                        <Mail size={17} />
                        <input
                          type="email"
                          value={f.email}
                          maxLength={72}
                          onChange={(e) => patch({ email: e.target.value })}
                          placeholder="name@company.example"
                        />
                      </div>
                    </label>
                    <label>
                      加入项目
                      <div className="wfield">
                        <FolderKanban size={17} />
                        <select
                          value={f.project}
                          onChange={(e) =>
                            patch({
                              project: +e.target.value,
                              connections: [],
                              connected: false,
                              note: "",
                            })
                          }
                        >
                          {projects.map((v, i) => (
                            <option key={i} value={i}>
                              {v}
                            </option>
                          ))}
                        </select>
                        <ChevronDown size={16} />
                      </div>
                    </label>
                    <div className="winfo">
                      <ShieldCheck size={17} />
                      项目成员只能使用已授权的项目资料。
                    </div>
                    {error && <p className="werror">{error}</p>}
                    <button className="btn primary wsend" type="submit">
                      <Send size={17} />
                      发送邀请
                    </button>
                  </form>
                ) : (
                  <>
                    <div className="wstamp">
                      <Check size={27} />
                    </div>
                    <Heading
                      title="邀请已发送"
                      sub="现在切换到员工视角，打开这封模拟邀请邮件。"
                    />
                    <Row title={f.name} sub={f.email} icon={Mail}>
                      <span className="pill pending">待接受</span>
                    </Row>
                    <Btn
                      primary
                      end={ArrowRight}
                      className="btn primary wsend"
                      onClick={() => go(1)}
                    >
                      以员工身份打开邀请
                    </Btn>
                    <button
                      className="wundo"
                      onClick={() => go(0, { sent: false })}
                    >
                      撤回并修改
                    </button>
                  </>
                )}
              </div>
              <div className="wpreview">
                <div className="wsmalltitle">
                  <Mail size={16} />
                  邀请邮件预览
                </div>
                <Invitation f={f} />
              </div>
            </div>
          ) : s === 1 ? (
            <div className="wsplit join">
              <Invitation f={f} />
              <div className="wform">
                <Heading
                  title="用工作账号加入"
                  sub="核对邀请和登录身份。加入企业不需要绑定个人账号。"
                />
                <Row title={f.name} sub={f.email} icon={BriefcaseBusiness} />
                <div className="wlist">
                  <div>
                    <Check />
                    加入星河科技的「{project}」项目
                  </div>
                  <div>
                    <Check />
                    仅以工作身份和同事的 AI 协作
                  </div>
                  <div>
                    <LockKeyhole />
                    下一步再选择工具与资料权限
                  </div>
                </div>
                {error && <p className="werror">{error}</p>}
                <Btn
                  className="btn primary wsend"
                  onClick={() => go(2, { joined: true })}
                  end={ArrowRight}
                >
                  模拟企业登录并加入
                </Btn>
                <button
                  className="wundo"
                  onClick={() =>
                    go(0, {
                      ...init(),
                      name: f.name,
                      email: f.email,
                      project: f.project,
                    })
                  }
                >
                  拒绝邀请，返回管理员
                </button>
              </div>
            </div>
          ) : null}

          {s === 2 && (
            <div hidden={view} className="wbody connectBody">
              <ConnectFlow
                project={project}
                initialTools={picked(f)}
                initialConnections={f.connections || []}
                onCancel={() => go(1)}
                onSave={(connections) =>
                  go(3, {
                    connections,
                    tool: connections[0].name,
                    tools: connections.map((c) => c.name),
                    connected: true,
                  })
                }
              />
            </div>
          )}
          {!view && s === 3 && (
            <div className="wbody">
              {generating === -1 ? (
                <>
                  <Heading
                    title="哪些内容可以成为分身记忆？"
                    sub="逐条检查首批内容。取消选择后不会加入分身，也可以从空白分身开始。"
                  />
                  <Preview
                    connections={f.connections}
                    change={(connections) => patch({ connections })}
                  />
                  <details className="ownnote" open={!!f.note || undefined}>
                    <summary>补充一条自己的示例经验（可选）</summary>
                    <label>
                      只填写虚构方法，这条内容将成为分身记忆。
                      <textarea
                        rows="2"
                        value={f.note || ""}
                        onChange={(e) => patch({ note: e.target.value })}
                        placeholder="例如，会议结束前，逐一确认每项待办的负责人和期限。"
                        maxLength={160}
                      />
                    </label>
                  </details>
                  {privacy}
                  <div className="wbuttons">
                    {back(2)}
                    <Btn primary icon={Sparkles} onClick={() => G(0)}>
                      生成我的 AI 分身
                    </Btn>
                  </div>
                </>
              ) : (
                <div className="wloading" role="status">
                  <div className="pulsebot">
                    <Bot size={123} warm={tool === tools[1]} />
                  </div>
                  <h2>正在生成{f.name}的工作分身</h2>
                  <div className="runchecks">
                    {labels.map((t, i) => (
                      <div
                        className={
                          i < generating
                            ? "pass"
                            : i === generating
                            ? "doing"
                            : ""
                        }
                        key={i}
                      >
                        <I
                          as={
                            i < generating
                              ? CheckCircle2
                              : i === generating
                              ? RefreshCw
                              : Circle
                          }
                        />
                        {!records.length && i === 1 ? "准备空白记忆库" : t}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          {!view && s === 4 && (
            <div className="wbody wfinal">
              <Heading
                title="你的 AI 分身准备好了"
                sub="试问分身，看看它学会了什么。你可以随时在「我的分身」中调整设置。"
              />
              <div className="wpersona">
                <Bot size={91} warm={tool === tools[1]} />
                <div>
                  <h2>
                    {f.name}的 {tool}
                  </h2>
                  <p>
                    {project} · {records.length} 条工作记忆
                  </p>
                  <div className="wtags">
                    {records
                      .filter(
                        (r, i) =>
                          records.findIndex((x) => x.tag === r.tag) === i
                      )
                      .map((r) => (
                        <span key={r.tag}>{r.tag}</span>
                      ))}
                  </div>
                </div>
              </div>
              <label>
                分身简介 <small>可修改</small>
                <textarea
                  value={f.bio}
                  rows="2"
                  maxLength={150}
                  onChange={(e) => patch({ bio: e.target.value })}
                />
              </label>
              {records.length ? (
                <TestCard records={records} tool={f.tool} />
              ) : (
                <div className="winfo">
                  <Info size={16} />
                  先用团队经验完成任务。采纳的建议会加入你的工作记忆。
                </div>
              )}
              <Row
                title="自动碰头"
                sub="收到已授权的任务或主动提交的材料后，自动匹配项目经验"
              >
                <Switch
                  value={f.auto}
                  title="自动碰头"
                  onClick={() => patch({ auto: !f.auto })}
                />
              </Row>
              <Row
                title="允许分身自动回答"
                sub="同事提问时，仅引用双方都有权限的资料"
              >
                <Switch
                  value={f.answer}
                  title="允许分身自动回答"
                  onClick={() => patch({ answer: !f.answer })}
                />
              </Row>
              <div className="wbuttons">
                {back(3, "调整来源")}
                <Btn
                  primary
                  end={ArrowRight}
                  disabled={!f.bio.trim()}
                  onClick={() => onFinish(f)}
                >
                  {f.auto ? "开始第一次碰头" : "进入我的工作台"}
                </Btn>
              </div>
            </div>
          )}
        </div>
        <div className="wbottom">
          <span>
            <Info size={14} />
            本地交互演示 ·
            请使用虚构资料，仅处理主动选择的文件，不发信、不调用模型
          </span>
          {prior && <button onClick={onPrior}>查看原版演示</button>}
        </div>
      </div>
    </div>
  );
}

export function Experience({ App }) {
  const [state, store] = useState(() => {
    const saved = read(setupKey, {
      mode: "intro",
      session: legacyKey,
      flow: init(),
    });
    if (location.hash === "#connect")
      return {
        ...saved,
        mode: "intro",
        flow: { ...init(), step: 2, joined: true, sent: true },
      };
    if (saved.flow.step >= 3 && !saved.flow.connections)
      return {
        ...saved,
        flow: { ...saved.flow, step: 2, connections: [], connected: false },
      };
    return saved;
  });
  useEffect(() => {
    if (location.hash === "#connect") {
      try {
        history.replaceState(null, "", location.href.split("#")[0]);
      } catch {}
    }
  }, []);
  const [opened, open] = useState(false);
  function change(next) {
    store((old) => ({ ...old, ...next }));
  }
  useEffect(() => {
    const flow = state.flow.connections
      ? { ...state.flow, connections: approved(state.flow.connections) }
      : state.flow;
    save(setupKey, { ...state, flow });
  }, [state]);
  const enter = () => change({ mode: "app" });
  function finish(f) {
    const session = "pengtou-member-" + Date.now();
    const profile = {
      name: f.name,
      email: f.email,
      project: projects[f.project],
      tool: f.tool,
      tools: picked(f),
      root: roots[f.project],
      records: memories(f),
      connections: approved(f.connections),
      bio: f.bio.trim(),
      customBio: f.bio.trim() !== desc(f),
      answer: f.answer,
      task: coding(f.tool) ? jobs[f.project] : officeTask(projects[f.project]),
    };
    let memberData = {
      ...initial(),
      items: [],
      selected: null,
      member: profile,
      auto: f.auto,
      read: true,
    };
    save(session, memberData);
    open(f.auto);
    change({ mode: "app", session, flow: init(), seed: profile, auto: f.auto });
  }
  function replay(direct) {
    open(false);
    change({
      mode: "intro",
      ...(direct === true
        ? { flow: { ...init(), step: 2, joined: true, sent: true } }
        : {}),
    });
  }
  function original() {
    open(false);
    change({ mode: "app", session: legacyKey, seed: null });
  }
  if (state.mode === "intro")
    return (
      <Intro
        prior={state.session !== legacyKey}
        initialFlow={state.flow}
        persist={(flow) => change({ flow })}
        onSkip={enter}
        onFinish={finish}
        onPrior={original}
      />
    );
  return (
    <App
      key={state.session}
      storageKey={state.session}
      first={opened}
      seed={state.seed}
      defaultAuto={state.auto}
      welcome={replay}
      original={original}
    />
  );
}
