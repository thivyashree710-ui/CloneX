// Runs inside the page with no Node access. It hands the page exactly four window actions and a folder chooser, nothing else.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("cloneX", {
  win: {
    minimize: () => ipcRenderer.invoke("win:minimize"),
    toggleMaximize: () => ipcRenderer.invoke("win:toggleMaximize"),
    close: () => ipcRenderer.invoke("win:close"),
    isMaximized: () => ipcRenderer.invoke("win:isMaximized"),
  },
  pickFolder: (title, startIn) => ipcRenderer.invoke("pickFolder", String(title || "Open folder"), startIn ? String(startIn) : null),
});
