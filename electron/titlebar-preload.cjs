const { contextBridge, ipcRenderer } = require('electron');

// Only the bar itself gets this, never a page of the server.
contextBridge.exposeInMainWorld('titlebar', {
  onLook: (show) => ipcRenderer.on('look', (_event, look) => show(look)),
  onTabs: (show) => ipcRenderer.on('tabs', (_event, data) => show(data)),
  menu: (x, y) => ipcRenderer.send('menu', x, y),
  tabAction: (action) => ipcRenderer.send('tabs:action', action),
});
