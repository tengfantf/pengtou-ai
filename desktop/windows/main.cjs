"use strict";
const {
  app,
  BrowserWindow,
  Notification,
  dialog,
  ipcMain,
  Menu,
  Tray,
  clipboard,
  session,
  nativeImage,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const { workers } = require("./bridge.cjs");
const page = path.join(__dirname, "index.html");
const python = path.join(__dirname, "python", "python.exe");
const icon = path.join(__dirname, "icon.png");
let win,
  tray,
  backend,
  quitting = false;
const region = require("./region.json");
app.setName(region.name);
if (region.region === "domestic") {
  app.setPath("userData", path.join(app.getPath("appData"), region.winDir));
}
app.setAppUserModelId(region.winId);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", show);
  app.on("activate", show);
  app.on("before-quit", () => {
    quitting = true;
    backend?.close();
  });
  app
    .whenReady()
    .then(open)
    .catch((err) => {
      dialog.showErrorBox("碰头 AI 未能启动", err.message);
      app.quit();
    });
}
function show() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
async function open() {
  if (!fs.existsSync(python))
    throw Error("缺少内置运行环境。请重新运行碰头 AI 安装程序。");
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, done) =>
    done(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.on("will-download", (e) => e.preventDefault());
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (
      /^(?:OPENAI_API_KEY|ANTHROPIC_API_KEY|CODEX_API_KEY|NODE_OPTIONS|ELECTRON_RUN_AS_NODE|PYTHONPATH|PYTHONHOME)$/i.test(
        k,
      )
    )
      delete env[k];
  }
  backend = workers(__dirname, python, env, () => {
    if (win && !win.isDestroyed()) win.webContents.send("pengtou-chat");
  });
  win = new BrowserWindow({
    width: 1200,
    height: 840,
    minWidth: 760,
    minHeight: 530,
    show: false,
    title: "碰头 AI",
    icon,
    backgroundColor: "#f6f9fa",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: false,
      webviewTag: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e,url) => {if(url!==win.webContents.getURL())e.preventDefault()});
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());
  win.webContents.on("render-process-gone", () => {
    if (!quitting) win.reload();
  });
  win.on("page-title-updated", (e) => e.preventDefault());
  win.on("close", (e) => {
    if (!quitting && tray) {
      e.preventDefault();
      win.hide();
    }
  });
  win.once("ready-to-show", show);
  let english = false;
  function menus() {
    const t = (zh, en) => (english ? en : zh);
    win.setTitle(t("碰头 AI", "Pengtou AI"));
    if (!tray) return;
    tray.setToolTip(t("碰头 AI · 点击打开", "Pengtou AI · Click to open"));
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: t("打开碰头 AI", "Open Pengtou AI"), click: show },
        {
          label: t("检查更新…", "Check for updates…"),
          click: () => {
            show();
            win.webContents.send("pengtou-update");
          },
        },
        { type: "separator" },
        {
          label: t("退出并停止后台协作", "Quit and stop collaboration"),
          click: () => app.quit(),
        },
      ]),
    );
  }
  win.webContents.on("did-finish-load", async () => {
    english =
      (await win.webContents.executeJavaScript(
        "document.documentElement.lang",
      )) === "en-US";
    menus();
  });
  try {
    tray = new Tray(
      nativeImage.createFromPath(icon).resize({ width: 32, height: 32 }),
    );
    tray.on("click", show);
    menus();
  } catch {
    tray = null;
  }
  const dialogs = {
    restart: () => app.quit(),
    copy: (code) => clipboard.writeText(code),
    folder: async (folder) => {
      const result = await dialog.showOpenDialog(win, {
        title: english
          ? "Select " + folder + " folder"
          : "选择 " + folder + " 文件夹",
        properties: ["openDirectory", "showHiddenFiles"],
      });
      return result.canceled ? null : result.filePaths[0];
    },
  };
  ipcMain.handle("pengtou", async (e, req) => {
    try {
      if (
        e.sender !== win.webContents ||
        e.senderFrame !== win.webContents.mainFrame ||
        fileURLToPath(e.senderFrame.url) !== page
      )
        throw Error("请求来源无效。");
      if (req?.op === "saveAttachment") {
        if (typeof req.name !== "string" || !req.name || req.name.length > 200 ||
            /[\p{C}/\\:]/u.test(req.name) || typeof req.data !== "string" ||
            req.data.length > 44739244) throw Error("附件格式无效。");
        const bytes = Buffer.from(req.data, "base64");
        if (!bytes.length || bytes.length > 33554432 || bytes.toString("base64") !== req.data)
          throw Error("附件格式无效。");
        const result = await dialog.showSaveDialog(win, {
          defaultPath: req.name.replace(/[<>"|?*]/g, "_"),
        });
        if (result.canceled) return { value: { saved:false } };
        await fs.promises.writeFile(result.filePath, bytes);
        return { value: { saved:true } };
      }
      if (req?.op === "taskNotice") {
        const labels = new Map([
          ["question", ["分身需要你补充信息", "Your twin has a question"]],
          ["review", ["分身有操作需要确认", "An action needs your approval"]],
          ["attention", ["请核对分身任务", "Check your twin’s task"]],
          ["complete", ["分身任务已完成", "Your twin finished a task"]],
        ]);
        const label = labels.get(req.kind);
        if (!label || typeof req.handle !== "string" ||
            !/^[0-9a-f-]{36}$/i.test(req.handle) || !Notification.isSupported())
          return { value: false };
        const note = new Notification({
          title: english ? "Pengtou AI" : "碰头 AI",
          body: label[english ? 1 : 0],
          icon,
        });
        note.once("click", () => {
          if (!win || win.isDestroyed()) return;
          show();
          win.webContents.send("pengtou-task", req.handle);
        });
        note.show();
        return { value: true };
      }
      const value = await backend.request(req, dialogs);
      if (req.op === "team" && req.action === "notice" && tray) {
        tray.setToolTip(
          english
            ? "Pengtou AI · " +
                (value.count ? value.count + " pending" : "Click to open")
            : value.count
              ? "碰头 AI · " + value.count + " 条待处理协作"
              : "碰头 AI · 点击打开",
        );
      }
      return { value };
    } catch (err) {
      return { error: err.message };
    }
  });
  await win.loadFile(page);
}
