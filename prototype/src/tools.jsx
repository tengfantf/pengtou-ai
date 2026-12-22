import { useState } from "react";
import { appLogos } from "./logos";
import {
  Search,
  Check,
  Plus,
  X,
  Star,
  RefreshCw,
  FileUp,
  FolderSync,
  Workflow,
} from "lucide-react";
import { capability, modes, kind, exampleSet } from "./capabilities";
export { kind };
export const modeIcons = { auto: RefreshCw, manual: FileUp, work: FolderSync };
export function Mode({ mode, badge }) {
  let Icon = modeIcons[mode];
  return (
    <span className={"pathLabel m-" + mode}>
      <Icon size={13} />
      {modes[mode]}
      {badge && <i>{badge}</i>}
    </span>
  );
}
const groups = [
  [
    "通用 AI",
    "豆包|字节 doubao 豆包工作",
    "千问|通义千问 通义 qwen 阿里 千问办公",
    "DeepSeek|深度求索 deep seek",
    "腾讯元宝|yuanbao",
    "Kimi|月之暗面 kimi+",
    "智谱清言|GLM 智谱AI",
    "文心助手|文小言 文心一言 百度 ernie",
    "讯飞星火|科大讯飞",
    "夸克|quark",
    "MiniMax|海螺AI",
    "天工 AI|昆仑万维",
    "纳米 AI|360纳米搜索",
    "秘塔 AI 搜索|metaso",
    "阶跃 AI|跃问 阶跃星辰",
    "腾讯 ima|ima.copilot 知识库",
  ],
  [
    "办公协作",
    "WPS AI|WPS Office 金山办公 WPS 365",
    "飞书|飞书文档 飞书妙记 飞书智能伙伴 lark",
    "钉钉|钉钉AI助理 dingtalk",
    "企业微信|企微 wecom",
    "腾讯文档|腾讯文档智能助手",
    "腾讯会议|腾讯会议 AI 小助手",
    "百度文库|百度网盘 ai",
    "WPS 灵犀|金山灵犀",
    "讯飞听见|讯飞会议",
    "通义听悟|阿里会议",
    "语雀|yuque",
    "有道云笔记|网易有道",
    "石墨文档|shimo",
    "钉钉闪记|会议纪要",
    "飞书多维表格|bitable",
    "百度如流|如流",
    "幕布|mubu",
  ],
  [
    "办公智能体",
    "WorkBuddy|腾讯 work buddy",
    "豆包工作伙伴|飞书 Aily 飞书AI伙伴",
    "悟空|钉钉悟空 阿里 Wukong",
    "扣子|Coze 扣子空间 扣子编程",
    "QClaw|腾讯小龙虾",
    "DuMate|百度搭子",
    "MiniMax Agent|海螺",
    "阶跃桌面伙伴|阶跃AI",
    "有道龙虾|LobsterAI 网易有道",
    "TRAE 轻量版|字节跳动",
    "WPS Comate|金山办公",
    "AutoClaw|智谱龙虾",
    "Kimi Claw|月之暗面",
  ],
  [
    "编程开发",
    "Codex|OpenAI Codex CLI",
    "Claude Code|Anthropic CC",
    "TRAE|字节跳动 trae cn",
    "Qoder CN|通义灵码 阿里云 灵码 Qoder",
    "CodeBuddy|腾讯云 代码助手",
    "文心快码|百度 Comate",
    "华为云码道|CodeArts 代码智能体",
    "豆包 MarsCode|字节",
    "Kimi Code|Kimi CLI",
    "Qwen Code|通义千问 CLI",
    "Cursor|cursor ai",
    "GitHub Copilot|copilot",
  ],
];
const featured = [
  "Codex",
  "Claude Code",
  "豆包",
  "千问",
  "DeepSeek",
  "腾讯元宝",
  "Kimi",
  "WPS AI",
  "飞书",
  "钉钉",
  "WorkBuddy",
  "TRAE",
];
export const catalog = groups.flatMap(([g, ...names]) =>
  names.map((x) => {
    const [name, alias] = x.split("|");
    return { name, group: g, alias };
  })
);
const chars = {
  豆包: "豆",
  千问: "千",
  DeepSeek: "D",
  腾讯元宝: "元",
  "腾讯 ima": "ima",
  "WPS AI": "W",
  飞书: "飞",
  钉钉: "钉",
  Kimi: "K",
  TRAE: "T",
  企业微信: "企",
  讯飞星火: "星",
  智谱清言: "智",
  腾讯会议: "会",
  腾讯文档: "文",
};
const colors = [
  "#4073db",
  "#d06738",
  "#0a886c",
  "#7955cd",
  "#3074df",
  "#279974",
  "#373d50",
  "#d44c55",
  "#2486cf",
  "#2574cf",
  "#0b986d",
  "#157963",
];
export const coding = (t) =>
  catalog.find((a) => a.name === t)?.group === "编程开发";
export const picked = (f) => f.tools ?? [f.tool];
export function Mark({ name }) {
  if (Object.hasOwn(appLogos, name)) {
    return (
      <img
        className="toolMark appLogo"
        src={appLogos[name]}
        alt=""
        draggable={false}
      />
    );
  }
  const i = featured.indexOf(name);
  return (
    <span
      className="toolMark"
      style={{ background: colors[i === -1 ? name.charCodeAt(0) % 12 : i] }}
    >
      {Object.hasOwn(chars, name) ? chars[name] : name[0]}
    </span>
  );
}
export function ToolChoice({ value, onChange }) {
  const [tab, T] = useState("常用"),
    [q, Q] = useState(""),
    [route, R] = useState("");
  const norm = (t) => t.toLowerCase().replace(/\s+/g, "");
  const list = q.trim()
    ? catalog.filter((a) => norm(a.name + a.alias).includes(norm(q)))
    : tab === "常用"
    ? featured.map((n) => catalog.find((a) => a.name === n))
    : tab === "全部"
    ? catalog
    : catalog.filter((a) => a.group === tab);
  const results = list.filter(
    (x) => !route || capability(x.name).mode === route
  );
  const select = (name) =>
    onChange(
      value.includes(name) ? value.filter((x) => x !== name) : [...value, name]
    );
  return (
    <div className="toolpicker">
      <div className="pathfilters">
        {Object.entries(modes).map(([key, txt]) => {
          const Icon = modeIcons[key];
          return (
            <button
              key={key}
              aria-pressed={route === key}
              className={"m-" + key}
              onClick={() => {
                T(route === key ? "常用" : "全部");
                R(route === key ? "" : key);
                Q("");
              }}
            >
              <Icon size={17} />
              {txt}
              <b>
                {catalog.filter((a) => capability(a.name).mode === key).length}
              </b>
            </button>
          );
        })}
      </div>
      <div className="toolsearch">
        <div className="wfield">
          <Search size={17} />
          <input
            value={q}
            placeholder="搜索 57 款工具或添加其他工具"
            aria-label="搜索工具"
            onChange={(e) => {
              Q(e.target.value);
              R("");
            }}
            maxLength={26}
          />
          {q && (
            <button onClick={() => Q("")} aria-label="清空搜索">
              <X size={16} />
            </button>
          )}
        </div>
        <select
          aria-label="产品分类"
          value={tab}
          onChange={(e) => {
            T(e.target.value);
            Q("");
            R("");
          }}
        >
          {["常用", "全部", ...groups.map((g) => g[0])].map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </div>
      <div className="toolsgrid" key={q + tab + route}>
        {results.map(({ name, alias }) => {
          const p = capability(name);
          return (
            <button
              key={name}
              title={name + " · " + alias + " · " + kind(name)}
              aria-label={name}
              aria-pressed={value.includes(name)}
              onClick={() => select(name)}
            >
              <Mark name={name} />
              <span className="toolTitle">
                <b>{name}</b>
                <small className={"m-" + p.mode}>
                  {modes[p.mode] + (p.badge ? " · " + p.badge : "")}
                </small>
              </span>
              {value.includes(name) && <Check size={15} />}
            </button>
          );
        })}
      </div>
      {!results.length && q.trim() && (
        <button
          className="wlink customtool"
          onClick={() => {
            if (!value.includes(q.trim())) select(q.trim());
            Q("");
          }}
        >
          <Plus size={16} />
          添加「{q.trim()}」为手动来源
        </button>
      )}
      <div className="selectedtools">
        <b>已选 {value.length} 款</b>
        <small>{value.length > 1 ? "点击名称设为主工具" : "可多选"}</small>
        <button
          className="wlink"
          onClick={() => {
            onChange([...new Set([...value, ...exampleSet])]);
            T("常用");
            Q("");
            R("");
          }}
        >
          <Workflow size={15} />
          试试三种方式
        </button>
      </div>
      <div className="pickedtools">
        {value.map((name, i) => (
          <span key={name}>
            <button
              aria-label={(i === 0 ? "主工具 " : "设为主工具 ") + name}
              onClick={() =>
                onChange([name, ...value.filter((x) => x !== name)])
              }
            >
              {i === 0 && <Star size={12} fill="currentColor" />}
              {name}
            </button>
            <button aria-label={"移除" + name} onClick={() => select(name)}>
              <X size={13} />
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}
export function officeCase(project) {
  return {
    id: "office",
    project,
    face: 3,
    name: "许宁",
    model: "WPS AI",
    time: "刚刚",
    title: project + "周报缺少下一步负责人",
    lead: "周报已写明进展，建议",
    focus: "给每项待办补上负责人和截止日期",
    tail: "，将仍需协调的风险单独列出，方便会上直接确认。",
    source: "项目周报模板 · 行动项字段",
    test: "例会纪要 · 待办核对清单",
    ask: "怎么让本周的项目进度汇报更便于跟进？",
    reply: "之前的周报只列进展，开完会后仍要追问由谁处理、何时完成。",
    plan: "我会把本周成果、未决风险和下周行动分开写，逐项注明负责人和时间。",
    skill: "项目周报行动项核对",
    steps:
      "整理已完成事项和待确认事项。\n每项待办标记负责人和预计完成日。\n将未决风险单独列出并注明需要的支持。",
    check: "每条待办都有明确的负责人和期限",
    tags: "周报|汇报|会议|纪要|进度|项目总结|复盘|待办|文档",
    state: "pending",
  };
}
export const officeTask = (p) =>
  "帮我整理「" + p + "」的项目周报，列出进展、风险和下一步计划。";
