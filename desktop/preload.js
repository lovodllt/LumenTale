const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("lumentaleDesktop", {
  revealSourceFile: (filePath) => ipcRenderer.invoke("lumentale:reveal-source-file", filePath)
});
