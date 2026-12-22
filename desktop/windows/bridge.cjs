"use strict";
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const path = require("node:path");
const os = require("node:os");
const ops = new Set([
  "plugin",
  "skillTask",
  "codexIdentity", "codexPreview",
  "status",
  "sync",
  "select",
  "pause",
  "list",
  "ask",
  "portrait",
  "hide",
  "clear",
  "configure",
  "imDraft",
  "twin",
  "imPreview",
  "imExtract",
  "imInterpret",
  "probe",
  "catalog",
  "preview",
  "experience",
  "browserPair",
  "connectSource",
  "disconnectSource",
  "relay",
  "teamSummary",
]);
const ERR = "本机服务启动失败，请检查安装目录或重新安装碰头 AI。";
function parse(text) {
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw Error(ERR);
  }
  if (result.driverError) throw Error(result.driverError);
  if (result.error) throw Error("操作未完成，请检查所选项目和目录权限。");
  return result;
}
function workers(root, python, env, onChat) {
  const live = new Set();
  let upgrading = false;
  let running = false,
    repeat = false,
    closed = false;
  function start(module, args = []) {
    if (closed) throw Error("正在退出");
    // Some Windows networks do not register the workstation hostname in DNS.
    const vars = { ...env };
    if (module === "team" && onChat) vars.PT_CHAT_EVENTS = "1";
    if (module === "team" && process.platform === "win32") {
      try {
        vars.PENGTOU_INTERFACES = Object.values(os.networkInterfaces())
          .flat()
          .filter((i) => i && !i.internal && i.family === "IPv4")
          .map((i) => i.address)
          .join(",");
      } catch {
        vars.PENGTOU_INTERFACES = "";
      }
    }
    const child = spawn(
      python,
      ["-I", "-S", "-B", "-X", "utf8", path.join(root, module + ".py"), ...args],
      {
        cwd: root,
        env: vars,
        windowsHide: true,
        shell: false,
        stdio: ["pipe", "pipe", module === "team" && onChat ? "pipe" : "ignore"],
      },
    );
    live.add(child);
    child.stderr?.on("data", bytes => {
      if (!closed && bytes.includes(0x1e)) onChat();
    });
    child.once("close", () => live.delete(child));
    child.stdin.on("error", () => {
      child.kill();
    });
    child.stdout.setEncoding("utf8");
    return child;
  }
  function local(req, module = "local") {
    return new Promise((resolve, reject) => {
      const child = start(module);
      let data = "";
      const timer = setTimeout(
        () => {
          reject(Error("本地操作超时，请检查模型或网络。"));
          child.kill();
        },
        module === "update" ? 1800000 : 300000,
      );
      child.stdout.on("data", (chunk) => {
        data += chunk;
        if (data.length > 16 * 1024 * 1024) child.kill();
      });
      child.on("error", () => {
        clearTimeout(timer);
        reject(Error(ERR));
      });
      child.once("close", () => {
        clearTimeout(timer);
        try {
          resolve(parse(data));
        } catch (err) {
          reject(err);
        }
      });
      child.stdin.end(JSON.stringify(req));
    });
  }
  function channel(module, args) {
    const pending = [];
    let server = null;
    function connect() {
      const child = (server = start(module, args));
      const fail = () => {
        if (server !== child) return;
        server = null;
        for (const job of pending.splice(0))
          job.reject(Error(module === "team" ? "中继进程未响应，请重试。" : "无法读取本机列表，请重试。"));
        child.kill();
      };
      child.on("error", fail);
      child.on("close", fail);
      createInterface({ input: child.stdout, crlfDelay: Infinity }).on(
        "line",
        (line) => {
          if (server !== child) return;
          const job = pending.shift();
          if (!job) return fail();
          try {
            job.resolve(parse(line));
          } catch (err) {
            job.reject(err);
          }
        },
      );
    }
    function request(req) {
      return new Promise((resolve, reject) => {
        if (!server) connect();
        if (pending.length >= 25) return reject(Error("请求较多，请稍后重试。"));
        const child = server;
        const timer = setTimeout(() => {
          if (server === child) child.kill();
        }, 40000);
        pending.push({
          resolve(value) {
            clearTimeout(timer);
            resolve(value);
          },
          reject(e) {
            clearTimeout(timer);
            reject(e);
          },
        });
        child.stdin.write(JSON.stringify(req) + "\n");
      });
    }
    return { request, owns: child => child === server };
  }
  const relay = channel("team");
  const team = relay.request;
  const pages = channel("local", ["--resource-pages"]);
  async function tick() {
    if (closed) return;
    if (running) {
      repeat = true;
      return;
    }
    running = true;
    try {
      await local({ op: "tick" });
    } catch {
    } finally {
      running = false;
      if (repeat) {
        repeat = false;
        void tick();
      }
    }
  }
  const timer = setInterval(tick, 20000);
  void tick();
  void team({ action: "notice" }).catch(() => {});
  return {
    async request(req, dialogs) {
      if (
        !req ||
        typeof req.op !== "string" ||
        // A 64 KB script result can expand up to sixfold when JSON escaped.
        JSON.stringify(req).length >
          (req.op === "team" && req.action === "accounts" && req.command === "im_file_put"
            ? 1048576 : req.op === "skillTask" && req.action === "checkpoint" &&
           req.event?.type === "result" ? 400000 : 65536)
      )
        throw Error("无效操作");
      if (["updateInfo", "updateCheck", "updateInstall"].includes(req.op)) {
        if (upgrading) throw Error("正在更新，请稍候。");
        const install = req.op === "updateInstall";
        if (install) upgrading = true;
        try {
          const result = await local(req, "update");
          if (install && result.restart) setTimeout(dialogs.restart, 300);
          else if (install) upgrading = false;
          return result;
        } catch (e) {
          if (install) upgrading = false;
          throw e;
        }
      }
      if (req.op === "team") {
        const result = await team(req);
        if (req.action === "learnOn") void tick();
        return result;
      }
      if (
        req.op === "copyAccount" &&
        /^(?:(?:ORG1|PTC)-[0-9a-f]{64}|[A-Za-z0-9_-]{8})$/.test(req.text)
      ) {
        dialogs.copy(req.text);
        return { ok: true };
      }
      if (req.op === "copyInvite") {
        const r = await team({ action: "state", space: req.space });
        if (!r.code) throw Error("邀请已失效");
        dialogs.copy(r.code);
        return { ok: true };
      }
      if (req.op === "skillFolder") {
        const selected = await dialogs.folder("技能工作目录");
        return selected ? {path:selected} : null;
      }
      if (req.op === "choose" && typeof req.tool === "string") {
        const folder =
          req.tool === "Codex"
            ? "sessions"
            : req.tool === "Claude Code"
              ? "projects"
              : "";
        const choice = await dialogs.folder(folder || req.tool);
        if (!choice) return null;
        if (folder && path.basename(choice) !== folder)
          throw Error("请选择名为 " + folder + " 的目录。");
        return local({
          op: "root",
          tool: req.tool,
          path: choice,
          shared:req.shared===true,
          space: req.space,
        });
      }
      if (!ops.has(req.op)) throw Error("操作不可用");
      if (req.op === "status" ||
          (req.op === "list" && req.view === "library" && !("twin" in req)) ||
          (req.op === "experience" && req.action === "list"))
        return pages.request(req);
      const result = await local(req);
      if (["select", "sync", "hide", "pause"].includes(req.op) ||
          (req.op==="twin" && ["merge","retry","add"].includes(req.action)) || (req.op === "experience" && req.action === "auto" && req.enabled)) void tick();
      return result;
    },
    close() {
      closed = true;
      clearInterval(timer);
      for (const child of live) {
        if (relay.owns(child) || pages.owns(child)) child.stdin.end();
        else child.kill();
      }
    },
  };
}
module.exports = { workers };
