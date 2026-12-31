const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('stetDesktop', {
  isElectron: true,
  platform: process.platform,
  windowControls: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    setBackgroundColor: (color) => ipcRenderer.invoke('window:setBackgroundColor', color),
    onMaximizedChange: (callback) => {
      const listener = (_event, isMax) => callback(Boolean(isMax));
      ipcRenderer.on('window:maximized-changed', listener);
      return () => ipcRenderer.removeListener('window:maximized-changed', listener);
    },
  },
  llmFetch: (payload) => ipcRenderer.invoke('llm:fetch', payload),
  saveFile: (options) => ipcRenderer.invoke('dialog:saveFile', options),
  secrets: {
    save: (key, value) => ipcRenderer.invoke('secrets:save', { key, value }),
    loadAll: () => ipcRenderer.invoke('secrets:loadAll'),
  },
});
