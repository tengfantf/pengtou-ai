// Local bridge to the user's authenticated Tencent CLI. Only emit the opaque
// account reference, model names, and the final answer. Never forward SDK events.
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const root = join(require("node:os").homedir(), ".local/share/pengtou/codebuddy");
const { query } = require(join(root, "node_modules/@tencent-ai/agent-sdk"));

async function main({ owner, model, prompt, system }) {
  const session = query({
    prompt: prompt || "",
    options: {
      pathToCodebuddyCode: join(root, "node_modules/@tencent-ai/codebuddy-code/bin/codebuddy"),
      executable: process.execPath, model, systemPrompt: system,
      cwd: process.cwd(), settingSources: ["project"],
      extraArgs: { settings: JSON.stringify({ disableAllHooks: true, autoMemoryEnabled: false }) },
      tools: [], mcpServers: {}, strictMcpConfig: true, persistSession: false,
      maxTurns: 1, permissionMode: "dontAsk",
      canUseTool: async () => ({ behavior: "deny", message: "Text reply only" }),
    },
  });
  // The SDK sends user input only when iteration starts, after both checks.
  const user = await session.accountInfo();
  if (!user.uid || !user.userId) return { error: "login" };
  const id = createHash("sha256").update(JSON.stringify([
    "pengtou:codebuddy:v1", user.type, user.uid, user.userId, user.organization || "",
  ])).digest("hex");
  if (prompt && owner !== id) return { error: "changed" };
  const models = (await session.supportedModels())
    .filter(m => typeof m.id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,127}$/.test(m.id))
    .map(m => ({ id: m.id, name: String(m.name || m.id).slice(0, 120) }));
  if (!prompt) return { owner: id, models };
  if (!models.some(m => m.id === model)) return { error: "model" };
  let actual;
  for await (const event of session) {
    if (event.type === "system" && event.subtype === "init") actual = event.model;
    if (event.type === "assistant") {
      if (event.message?.content?.some(b => b.type === "tool_use")) return { error: "tool" };
      actual = event.message?.model || actual;
    }
    if (event.type !== "result") continue;
    if (event.is_error || event.subtype !== "success") {
      return { error: /rate.?limit|quota exceeded|out of credits|额度不足|限流|积分不足/i.test(event.result) ? "quota" : "failed" };
    }
    const usage = event.usage || {};
    return { answer: event.result, actual, input: usage.input_tokens, output: usage.output_tokens };
  }
  return { error: "failed" };
}
function finish(result) {
  process.stdout.write(JSON.stringify(result), () => process.exit(0));
}
main(JSON.parse(readFileSync(0, "utf8"))).then(finish, () => finish({error:"unavailable"}));
