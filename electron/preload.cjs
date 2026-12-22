const { contextBridge, ipcRenderer } = require('electron');

// The main process answers these only for the local setup page.
contextBridge.exposeInMainWorld('desktop', {
  strings: () => ipcRenderer.invoke('strings'),
  current: () => ipcRenderer.invoke('current'),
  connect: (address) => ipcRenderer.invoke('connect', address),
});
