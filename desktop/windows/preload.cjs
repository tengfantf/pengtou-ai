"use strict";
const { contextBridge, ipcRenderer } = require("electron");
ipcRenderer.on("pengtou-chat", () => window.dispatchEvent(new Event("pengtou-chat")));
ipcRenderer.on("pengtou-task", (_event, handle) => {
  if (typeof handle === "string")
    window.dispatchEvent(new CustomEvent("pengtou-task", {detail:handle}));
});
contextBridge.exposeInMainWorld("pengtouDesktop", {
  windows: true,
  onUpdate: (fn) => {
    const cb = () => fn();
    ipcRenderer.on("pengtou-update", cb);
    return () => ipcRenderer.off("pengtou-update", cb);
  },
  request: async (req) => {
    const result = await ipcRenderer.invoke("pengtou", req);
    if (result.error) throw Error(result.error);
    return result.value;
  },
});
