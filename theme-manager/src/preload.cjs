const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("themeManager", {
  bootstrap: () => ipcRenderer.invoke("manager:bootstrap"),
  refresh: () => ipcRenderer.invoke("manager:refresh"),
  applyTheme: (id, allowRestart = false) => ipcRenderer.invoke("theme:apply", { id, allowRestart }),
  restoreTheme: () => ipcRenderer.invoke("theme:restore"),
  importTheme: () => ipcRenderer.invoke("theme:import"),
  syncThemes: () => ipcRenderer.invoke("theme:sync"),
  chooseWorkBuddy: () => ipcRenderer.invoke("workbuddy:choose"),
  openRepository: () => ipcRenderer.invoke("repository:open")
});
