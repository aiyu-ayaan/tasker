const { contextBridge, ipcRenderer } = require('electron');

// Only the bar itself gets this, never a page of the server.
contextBridge.exposeInMainWorld('titlebar', {
  onLook: (show) => ipcRenderer.on('look', (_event, look) => show(look)),
  menu: (x, y) => ipcRenderer.send('menu', x, y),
});
