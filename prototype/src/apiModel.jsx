import { useState, useRef, useEffect } from "react";
import { useSetupSave } from "./setupSave";
import { Check, PlugZap, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { t } from "./workbench";

const domesticProviders = () => ({
  deepseek: ["DeepSeek", "https://api.deepseek.com", "chat", "deepseek-flash"],
  qwen: [
    t("阿里云百炼 · 通义千问", "Alibaba Cloud · Qwen"),
    "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "chat",
    "",
    t(
      "北京公共地址。专属工作空间或其他地区请选择「其他 · OpenAI 兼容」填写控制台地址。",
      "Beijing shared endpoint. For workspace or regional URLs, use Other · OpenAI compatible.",
    ),
  ],
  doubao: [
    t("火山方舟 · 豆包", "Volcengine Ark · Doubao"),
    "https://ark.cn-beijing.volces.com/api/v3",
    "chat",
    "",
    t(
      "填写北京地区模型 ID 或推理接入点 ID（ep-…）。",
      "Enter the Beijing model or endpoint ID (ep-…).",
    ),
  ],
  kimi: ["Kimi · Moonshot", "https://api.moonshot.cn/v1", "chat", ""],
  glm: [
    t("智谱 · GLM", "Zhipu · GLM"),
    "https://open.bigmodel.cn/api/paas/v4",
    "chat",
    "",
  ],
  minimax: ["MiniMax", "https://api.minimaxi.com/v1", "chat", ""],
  qianfan: [
    t("百度千帆 · 文心", "Baidu · ERNIE"),
    "https://qianfan.baidubce.com/v2",
    "chat",
    "",
  ],
  hunyuan: [
    t("腾讯混元", "Tencent Hunyuan"),
    "https://api.hunyuan.cloud.tencent.com/v1",
    "chat",
    "",
  ],
  lkeap: [
    t("腾讯云 · 知识引擎原子能力", "Tencent Cloud · LKEAP"),
    "https://api.lkeap.cloud.tencent.com/v1",
    "chat",
    "",
  ],
  spark: [
    t("讯飞星火", "iFlytek Spark"),
    "https://spark-api-open.xf-yun.com/v1",
    "chat",
    "",
    t(
      "密钥栏填写 HTTP 服务的 APIPassword。",
      "Use the HTTP APIPassword as the key.",
    ),
  ],
  stepfun: [t("阶跃星辰", "StepFun"), "https://api.stepfun.com/v1", "chat", ""],
  mimo: [
    t("小米 · MiMo", "Xiaomi · MiMo"),
    "https://api.xiaomimimo.com/v1",
    "chat",
    "",
  ],
  baichuan: [
    t("百川智能", "Baichuan"),
    "https://api.baichuan-ai.com/v1",
    "chat",
    "",
  ],
  yi: [
    t("零一万物 · Yi", "01.AI · Yi"),
    "https://api.lingyiwanwu.com/v1",
    "chat",
    "",
  ],
  siliconflow: [
    t("硅基流动", "SiliconFlow"),
    "https://api.siliconflow.cn/v1",
    "chat",
    "",
  ],
  modelscope: [
    t("魔搭社区", "ModelScope"),
    "https://api-inference.modelscope.cn/v1",
    "chat",
    "",
  ],
});

const international = {
  openai: ["OpenAI", "https://api.openai.com/v1", "chat", ""],
  claude: [
    "Anthropic · Claude",
    "https://api.anthropic.com/v1",
    "messages",
    "",
  ],
};
const compatibleProviders = () => ({
  custom: [
    t("其他 · OpenAI 兼容", "Other · OpenAI compatible"),
    "",
    "chat",
    "",
  ],
  messages: [
    t("其他 · Anthropic 兼容", "Other · Anthropic compatible"),
    "",
    "messages",
    "",
  ],
});

export function ApiModel({ busy, run, onSaved, setupDraft, onModel, active = true }) {
  const domestic = domesticProviders();
  const compatible = compatibleProviders();
  const services = { ...domestic, ...international, ...compatible };
  const [type, setType] = useState(""),
    [address, setAddress] = useState(""),
    [model, setModel] = useState(""),
    [reveal, show] = useState(false),
    [filled, fill] = useState(false),
    [status, S] = useState(""),
    [ok, O] = useState(false);
  const ref = useRef(null);
  useEffect(() => { if (!active) show(false); }, [active]);
  const preset = services[type],
    custom = !!preset && !preset[1];
  function clear() {
    if (ref.current) ref.current.value = "";
    show(false);
    fill(false);
    S("");
    O(false);
  }
  function select(value) {
    clear();
    setType(value);
    setAddress(services[value]?.[1] || "");
    setModel(services[value]?.[3] || "");
  }
  const valid = !!type && !!address.trim() && !!model.trim() && filled;
  // Only pass the public model name to the priority list.
  useEffect(() => { onModel?.(model.trim()); }, [model, onModel]);
  useSetupSave(setupDraft, !filled ? "" : valid ? "ready" : "incomplete", () =>
    send(false),
  );
  async function send(test) {
    if (!valid || busy) return;
    show(false);
    S("");
    O(false);
    const value = {
      provider: "api",
      endpoint: address.trim(),
      protocol: preset[2],
      model: model.trim(),
      apiKey: ref.current.value.trim(),
    };
    const x = await run(
      test ? "probe" : "configure",
      test ? value : { ...value, action: "connect" },
    );
    if (!x) return;
    if (test) {
      O(true);
      S(
        t("已收到模型回复", "Model responded") +
          (x.input != null && x.output != null
            ? " · " + (x.input + x.output) + " tokens"
            : ""),
      );
    } else {
      clear();
      O(true);
      S(t("已保存连接 · ", "Connection saved · ") + value.model);
      onSaved();
      return x;
    }
  }
  return (
    <section className="ltCard apiModel">
      <div className="apiFields">
        <label>
          {t("模型服务商", "Provider")}
          <select
            value={type}
            disabled={!!busy}
            onChange={(e) => select(e.target.value)}
            data-api="service"
          >
            <option value="">
              {t("请选择服务商或兼容接口", "Choose a provider or API")}
            </option>
            {[
              [t("国内服务", "China"), domestic],
              [t("国际服务", "International"), international],
              [t("自定义", "Custom"), compatible],
            ].map(([name, group]) => (
              <optgroup key={name} label={name}>
                {Object.entries(group).map(([id, p]) => (
                  <option value={id} key={id}>
                    {p[0]}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          {t("模型 ID", "Model ID")}
          <input
            data-api="model"
            disabled={!type || !!busy}
            value={model}
            onChange={(e) => {
              S("");
              setModel(e.target.value);
            }}
            spellCheck={false}
            autoComplete="off"
            placeholder={t("填写控制台中的模型 ID", "Enter the exact model ID")}
            maxLength={120}
          />
        </label>
      </div>
      <label>
        {t("服务地址", "Service URL")} · Base URL
        <input
          data-api="url"
          disabled={!custom || !!busy}
          value={address}
          onChange={(e) => {
            clear();
            setAddress(e.target.value);
          }}
          autoComplete="off"
          spellCheck={false}
          placeholder="https://api.example.com/v1"
          maxLength={512}
        />
      </label>
      <label>
        API Key
        <span className="apiPass">
          <input
            ref={ref}
            data-api="key"
            type={reveal ? "text" : "password"}
            autoComplete="new-password"
            autoCapitalize="none"
            spellCheck={false}
            disabled={!type || !!busy}
            maxLength={4096}
            onChange={(e) => {
              S("");
              fill(!!e.target.value.trim());
            }}
            placeholder={t(
              "粘贴此服务商的 API Key",
              "Paste this provider’s API key",
            )}
          />
          <button
            type="button"
            className="ltLink"
            disabled={!!busy || !filled}
            aria-label={
              reveal ? t("隐藏密钥", "Hide key") : t("显示密钥", "Show key")
            }
            onClick={() => show(!reveal)}
          >
            {reveal ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </span>
      </label>
      {preset?.[4] && <small>{preset[4]}</small>}
      {custom && (
        <small>
          {preset[2] === "chat"
            ? t(
                "支持 Chat Completions，自动补全 /chat/completions。",
                "Chat Completions appends /chat/completions.",
              )
            : t("自动补全 /messages。", "Appends /messages.")}
          {t(
            "请核对 HTTPS 地址，修改地址后需重新填写密钥。",
            "Verify the HTTPS URL. Changing it clears the key.",
          )}
        </small>
      )}
      <p className="apiHelp">
        <LockKeyhole size={15} />
        {t(
          "密钥由本机系统保护。调用时直接向所选服务发送密钥和必要内容，费用由服务商收取。测试只发送固定短句，保存不会调用模型。",
          "Stored using OS protection. Requests send the key and necessary context directly to the provider and may incur fees. Testing sends a fixed message. Saving makes no model request.",
        )}
      </p>
      <div className="apiButtons">
        <small role="status" className={ok ? "apiSuccess" : ""}>
          {status}
        </small>
        <button
          className="btn"
          data-api="test"
          disabled={!valid || !!busy}
          onClick={() => send(true)}
        >
          <PlugZap size={16} />
          {busy === "probe"
            ? t("测试中…", "Testing…")
            : t("测试连接", "Test connection")}
        </button>
        {!setupDraft && (
          <button
            className="btn primary"
            data-api="save"
            disabled={!valid || !!busy}
            onClick={() => send(false)}
          >
            <Check size={16} />
            {t("保存连接", "Save connection")}
          </button>
        )}
      </div>
    </section>
  );
}
