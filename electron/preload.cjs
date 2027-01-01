const { contextBridge, ipcRenderer, webFrame } = require('electron');

// The main process answers these only for the local setup page.
contextBridge.exposeInMainWorld('desktop', {
  get language() {
    return ipcRenderer.sendSync('i18n:language');
  },
  get languageChoice() {
    return ipcRenderer.sendSync('i18n:choice');
  },
  setLanguage: (tag) => ipcRenderer.send('i18n:set', tag),
  strings: () => ipcRenderer.invoke('strings'),
  current: () => ipcRenderer.invoke('current'),
  local: () => ipcRenderer.invoke('local'),
  connect: (address) => ipcRenderer.invoke('connect', address),
  // Answered only for the server's page; `info` is `null` where this install cannot update itself.
  updates: {
    info: () => ipcRenderer.invoke('update:info'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    set: (patch) => ipcRenderer.invoke('update:set', patch),
    onProgress: (listen) => {
      const heard = (_event, fraction) => listen(fraction);
      ipcRenderer.on('update:progress', heard);
      return () => ipcRenderer.removeListener('update:progress', heard);
    },
  },
  tabs: {
    sync: (payload) => ipcRenderer.send('tabs:sync', payload),
    onAction: (listen) => {
      const heard = (_event, action) => listen(action);
      ipcRenderer.on('tabs:action', heard);
      return () => ipcRenderer.removeListener('tabs:action', heard);
    },
  },
});

// splash.html began to build the mark when the window opened: the server's page goes on from the same moment.
if (location.protocol !== 'file:') {
  const past = Date.now() - Number(process.argv.find((a) => a.startsWith('--opened='))?.slice(9));
  const css = Object.entries({ bar: [0], stem: [180], task: [380, 900] }).map(
    ([part, delays]) => `#splash .${part} { animation-delay: ${delays.map((d) => `${d - past}ms`).join()} !important }`,
  );
  webFrame.insertCSS(css.join(' '), { cssOrigin: 'user' });
}
