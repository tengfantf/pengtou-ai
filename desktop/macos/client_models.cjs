// Run in an empty working directory. Child processes inherit only the allowlist
// from client_models.py. No OAuth tokens, CLI logs or session events cross stdout.
const { createHash, randomBytes } = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const { createInterface } = require("node:readline");
const { promisify } = require("node:util");
const root = join(homedir(), ".local/share/pengtou/model-clients");
const request = JSON.parse(readFileSync(0, "utf8"));
const { provider, model, prompt, system } = request;
const fail = error => { throw { error }; };
function identity(...fields) {
  if (!fields[0]) fail("login");
  const owner = createHash("sha256").update(JSON.stringify(["pt-cli-v1",provider,...fields])).digest("hex");
  if (prompt && request.owner !== owner) fail("changed");
  return owner;
}
function options(owner, entries) {
  const models = [];
  for (const { id, name } of entries) {
    if (typeof id !== "string" || !/^[\w][\w ./+:()-]{0,126}$/.test(id) || models.some(x => x.id === id)) continue;
    models.push({ id, name: String(name || id).slice(0, 128) });
  }
  if (!models.length || (prompt && !models.some(m => m.id === model))) fail("model");
  return {owner, models};
}

async function copilot() {
  process.env.COPILOT_TELEMETRY_DISABLED = "true";
  const { CopilotClient, RuntimeConnection } = require(join(root,"copilot-sdk/node_modules/@microsoft/copilot-sdk"));
  // SDK 2.0.16's empty runtime ignores the CLI's stored sign-in. Keep
  // configuration discovery and tools off on each coding-agent session.
  const client = new CopilotClient({mode:"coding-agent", runtime:RuntimeConnection.forSpawnedStdio({baseDirectory:join(homedir(),".copilot")}), github:{useLoggedInUser:true},
    observability:{logLevel:"none"}});
  await client.start();
  try {
    async function login() {
      const a = await client.getAuthStatus();
      if (!a.isAuthenticated || !["user","gh-cli","account"].includes(a.authType)) fail("login");
      return identity(a.login, a.host);
    }
    const owner = await login();
    const list = options(owner, (await client.listModels()).filter(m => m.policy?.state !== "disabled"));
    if (!prompt) return list;
    const session = await client.createSession({
      model, enableConfigDiscovery:false, tools:{availableTools:[]},
      state:{infiniteSessions:{enabled:false},skipEmbeddingRetrieval:true},
      systemMessage:{mode:"replace",content:system},
    });
    try {
      await login();
      const result = await session.sendAndWait({prompt}, 100000);
      await login();
      return {answer:result?.data?.content};
    } finally {
      await session.disconnect();
      await client.deleteSession(session.sessionId);
    }
  } catch (e) {
    // Keep raw provider responses and account information out of the bridge.
    if (/not authorized to use this Copilot feature|access denied.*Copilot/i.test(e?.message || ""))
      fail("copilotDenied");
    throw e;
  } finally {
    await client.stop();
  }
}

async function qoder() {
  const cn = provider === "qodercn";
  const dir = join(homedir(), cn ? ".qoder-cn" : ".qoder");
  const region = cn ? "cn" : "global";
  // The global CLI still opens qoder.com for login with the CN region set.
  // Use the same site-specific binary for login, model discovery and inference.
  const cli = cn ? "qoderclicn" : "qodercli";
  const run = async (args, input = "") => {
    const command = promisify(execFile)(process.execPath, [
      join(root,cli,"node_modules/.bin",cli), "--config-dir", dir,
      "--settings", JSON.stringify({disableAllHooks:true,security:{auth:{qoderRegion:region}}}),
      ...args
    ], {env:{...process.env,QWEN_QODER_REGION:region},maxBuffer:2**20});
    command.child.stdin.on("error", () => {});
    command.child.stdin.end(input);
    return (await command).stdout;
  };
  async function login() {
    const a = JSON.parse(await run(["status","-o","json"]));
    if (!a.logged_in || a.account_type !== "user") fail("login");
    return identity(a.email || a.username, a.org_id, region);
  }
  const owner = await login();
  // Only first-party models have a bare name. Custom providers carry a
  // parenthesized key and can incur separate BYOK charges.
  // The global CLI can return an empty catalogue on a transient connection
  // reset. Retry discovery once, never the billable --print request.
  let catalog = (await run(["--list-models"])).trim();
  if (!cn && (!catalog || catalog === "MODEL" || catalog === "Warning: no models available for your account.")) {
    catalog = (await run(["--list-models"])).trim();
  }
  const rows = catalog.split(/\r?\n/);
  if (rows.shift()?.trim() !== "MODEL") fail("model");
  const list = options(owner, rows.map(s=>s.trim()).filter(s=>!s.includes("(")).map(id=>({id})));
  if (!prompt) return list;
  await login();
  const output = await run(["--print","--model",model,"--tools","","--strict-mcp-config",
    "--mcp-config",'{"mcpServers":{}}',"--no-session-persistence","--output-format","json",
    "--system-prompt",system], prompt);
  const result = JSON.parse(output);
  if (result.is_error || result.subtype !== "success") fail("failed");
  await login();
  return {answer:result.result,input:result.usage?.input_tokens,output:result.usage?.output_tokens};
}

// Qwen exposes subscription identity on its authenticated loopback API. No
// API keys, token plans or cached settings are accepted as proof of a login.
async function qwen() {
  const exe = join(root,"qwen-code/node_modules/.bin/qwen");
  const token = randomBytes(32).toString("hex");
  const server = spawn(process.execPath,[exe,"serve","--safe-mode","--hostname","127.0.0.1",
    "--port","0","--require-auth"],{env:{...process.env,QWEN_SERVER_TOKEN:token},stdio:["ignore","pipe","pipe"]});
  try {
    const origin = await new Promise((resolve,reject)=>{
      server.once("exit",reject);
      for (const stream of [server.stdout,server.stderr]) {
        createInterface({input:stream}).on("line",line=>{
          const match = line.match(/qwen serve listening on (http:\/\/127\.0\.0\.1:\d+)/);
          if (match) resolve(match[1]);
        });
      }
    });
    async function login() {
      for(let attempt=0;attempt<45;attempt++) {
        const response = await fetch(origin+"/auth/subscription/userinfo",{
          method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},
          body:"{}",redirect:"error",signal:AbortSignal.timeout(8000)
        });
        const data=await response.json();
        if(response.status===503 && data?.code==="daemon_runtime_starting"){
          await new Promise(r=>setTimeout(r,150));
          continue;
        }
        if(!response.ok || !data?.sub) fail("login");
        return identity(data.sub);
      }
      fail("unavailable");
    }
    const owner=await login();
    const agent=spawn(process.execPath,[exe,"--acp","--safe-mode","--auth-type","qwen-subscription",
      "--core-tools","pengtou_no_tools","--max-session-turns","1","--no-telemetry",
      ...(system ? ["--system-prompt",system] : [])],{stdio:["pipe","pipe","ignore"]});
    try {
      const lines=createInterface({input:agent.stdout})[Symbol.asyncIterator]();
      let seq=0, answer="";
      const send=msg=>agent.stdin.write(JSON.stringify({jsonrpc:"2.0",...msg})+"\n");
      async function rpc(method,params){
        const id=++seq;
        send({method,params,id});
        for (;;) {
          const {value,done}=await lines.next();
          if(done) fail("unavailable");
          const msg=JSON.parse(value);
          if(msg.method && msg.id!=null) {
            send({id:msg.id,error:{code:-32601,message:"Disabled"}});
            continue;
          }
          const update=msg.params?.update;
          if(update?.sessionUpdate==="tool_call") fail("failed");
          if(update?.sessionUpdate==="agent_message_chunk" && update.content?.type==="text")
            answer+=update.content.text;
          if(msg.id===id) {
            if(msg.error) fail("failed");
            return msg.result;
          }
        }
      }
      await rpc("initialize",{protocolVersion:1,clientCapabilities:{}});
      const session=await rpc("session/new",{cwd:process.cwd(),mcpServers:[]});
      const entries=(session.models?.availableModels || [])
        .filter(m=>m._meta?.authType==="qwen-subscription")
        .map(m=>({id:m._meta.baseModelId,name:m.name,route:m.modelId}));
      const list=options(owner,entries);
      if(!prompt) return list;
      const sessionId=session.sessionId;
      await rpc("session/set_model",{sessionId,modelId:entries.find(e=>e.id===model).route});
      await login();
      const result=await rpc("session/prompt",{sessionId,prompt:[{type:"text",text:prompt}]});
      if(result.stopReason!=="end_turn") fail("failed");
      return {answer};
    } finally { agent.kill(); }
  } finally { server.kill(); }
}
function finish(value) {
  process.stdout.write(JSON.stringify(value),()=>process.exit(0));
}
const handler={copilot,qoder,qodercn:qoder,qwen}[provider];
handler().then(finish, e=>finish({error:typeof e?.error==="string" ? e.error : "unavailable"}));
