// Desktop client: a window onto a self-hosted Tasker server. No data lives here
// except the server address; sync is the server's job.
const { app, BrowserWindow, Menu, ipcMain, nativeTheme, session, shell } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const en = require('../src/shared/i18n/en.json');

const SETUP_FILE = join(__dirname, 'setup.html');
const SETUP_URL = pathToFileURL(SETUP_FILE).href;
const configPath = () => join(app.getPath('userData'), 'config.json');

let server = null; // origin, e.g. https://tasker.example.com
let win = null;

const readServer = () => {
  try {
    return parseOrigin(JSON.parse(readFileSync(configPath(), 'utf8')).server);
  } catch {
    return null;
  }
};

function parseOrigin(text) {
  try {
    const url = new URL(String(text).trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

const fromServer = (url) => server !== null && parseOrigin(url) === server;

function openExternal(url) {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
}

const showSetup = (error) => win.loadFile(SETUP_FILE, { query: error ? { error } : {} });

async function showServer() {
  try {
    await win.loadFile(join(__dirname, 'splash.html'));
    await win.loadURL(server);
  } catch (e) {
    if (e.code !== 'ERR_ABORTED') await showSetup('desktop.loadFailed');
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1e1f' : '#ffffff',
    icon: join(__dirname, '../src/client/public/icon-512.png'),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      additionalArguments: [`--opened=${Date.now()}`],
      contextIsolation: true,
      sandbox: true,
    },
  });
  void (server ? showServer() : showSetup());
}

// Applies to every window, including the detached inspector the web app opens.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => {
    if (fromServer(url) || url.startsWith(SETUP_URL)) return;
    event.preventDefault();
    openExternal(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (fromServer(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } };
    openExternal(url);
    return { action: 'deny' };
  });
});

// Only the local setup page may read strings or change the server.
const fromSetup = (event) => event.senderFrame?.url.startsWith(SETUP_URL) === true;

ipcMain.handle('strings', (event) =>
  fromSetup(event) ? Object.fromEntries(Object.entries(en).filter(([k]) => k.startsWith('desktop.'))) : {},
);
ipcMain.handle('current', (event) => (fromSetup(event) ? server : null));
ipcMain.handle('connect', async (event, address) => {
  if (!fromSetup(event)) return null;
  const origin = parseOrigin(address);
  if (!origin) return 'desktop.invalidAddress';
  try {
    const res = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(8000) });
    if ((await res.json()).ok !== true) return 'desktop.unreachable';
  } catch {
    return 'desktop.unreachable';
  }
  server = origin;
  writeFileSync(configPath(), JSON.stringify({ server }));
  void showServer();
  return null;
});

void app.whenReady().then(() => {
  server = readServer();
  const allowed = new Set(['media', 'clipboard-read', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, done) =>
    done(allowed.has(permission) && fromServer(contents.getURL())),
  );
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      { label: en['desktop.menuServer'], submenu: [{ label: en['desktop.changeServer'], click: () => showSetup() }] },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]),
  );
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
