const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sospcWidget', {
  getLiveTelemetry: () => ipcRenderer.invoke('monitor:live'),
  getSystemSummary: () => ipcRenderer.invoke('system:getSummary'),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('widget:setAlwaysOnTop', flag),
  setGameMode: (enabled) => ipcRenderer.invoke('widget:setGameMode', enabled),
  resize: (width, height) => ipcRenderer.send('widget:resize', { width, height }),
  close: () => ipcRenderer.send('widget:close'),
  focusMain: () => ipcRenderer.send('widget:focusMain'),
  onGameMode: (cb) => {
    const h = (_, state) => cb(state);
    ipcRenderer.on('widget:gameMode', h);
    return () => ipcRenderer.removeListener('widget:gameMode', h);
  }
});
