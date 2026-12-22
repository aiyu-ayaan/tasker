const { contextBridge, ipcRenderer, webFrame } = require('electron');

// The main process answers these only for the local setup page.
contextBridge.exposeInMainWorld('desktop', {
  strings: () => ipcRenderer.invoke('strings'),
  current: () => ipcRenderer.invoke('current'),
  connect: (address) => ipcRenderer.invoke('connect', address),
});

// splash.html began to build the mark when the window opened: the server's page goes on from the same moment.
if (location.protocol !== 'file:') {
  const past = Date.now() - Number(process.argv.find((a) => a.startsWith('--opened='))?.slice(9));
  const css = Object.entries({ bar: [0], stem: [180], task: [380, 900] }).map(
    ([part, delays]) => `#splash .${part} { animation-delay: ${delays.map((d) => `${d - past}ms`).join()} !important }`,
  );
  webFrame.insertCSS(css.join(' '), { cssOrigin: 'user' });
}
