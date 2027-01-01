// Desktop client: a window onto a Tasker server. That is a self-hosted one, or for one person
// the server that `local.cjs` starts on this computer.
const { app, BrowserWindow, Menu, ipcMain, nativeTheme, net, session, shell } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { en, t, setLanguage, getLanguage, isRtl } = require('./i18n.cjs');
const { signInOutside, signInUrl } = require('./signin.cjs');
const { openWindow, pageInFront, refreshLooks, sendTabAction, closeTabOrWindow } = require('./window.cjs');
const { installUpdates } = require('./updates.cjs');
const { refreshIcon } = require('./icon.cjs');
const { startLocal, stopLocal, folder } = require('./local.cjs');

const SETUP_FILE = join(__dirname, 'setup.html');
const SETUP_URL = pathToFileURL(SETUP_FILE).href;
const configPath = () => join(app.getPath('userData'), 'config.json');

let server = null; // origin, e.g. https://tasker.example.com
/** What the main window shows below its title bar. */
let page = null;

const config = {
  read: () => {
    try {
      return JSON.parse(readFileSync(configPath(), 'utf8')) ?? {};
    } catch {
      return {};
    }
  },
  write: (patch) => writeFileSync(configPath(), JSON.stringify({ ...config.read(), ...patch })),
};
const readServer = () => parseOrigin(config.read().server);
const applyLanguage = () => setLanguage(config.read().language, app.getPreferredSystemLanguages(), app.getLocale());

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

const showSetup = (error) => page.loadFile(SETUP_FILE, { query: error ? { error } : {} });

/** Two of them would write to the same data without knowing of each other. */
const alone = () => app.hasSingleInstanceLock() || app.requestSingleInstanceLock();

async function showLocal() {
  try {
    await page.loadFile(join(__dirname, 'splash.html'));
    const local = await startLocal(() => page?.isDestroyed() || void showSetup('desktop.localStopped'));
    server = local.origin;
    await page.loadURL(local.signIn);
  } catch (e) {
    console.error(e);
    if (e.code !== 'ERR_ABORTED') await showSetup('desktop.localFailed');
  }
}

async function showServer() {
  try {
    await page.loadFile(join(__dirname, 'splash.html'));
    await page.loadURL(server);
  } catch (e) {
    if (e.code !== 'ERR_ABORTED') await showSetup('desktop.loadFailed');
  }
}

function createWindow() {
  ({ page } = openWindow({
    width: 1280,
    height: 860,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      additionalArguments: [`--opened=${Date.now()}`],
      contextIsolation: true,
      sandbox: true,
    },
  }));
  void (config.read().local ? showLocal() : server ? showServer() : showSetup());
}

// Applies to every window, including the detached inspector the web app opens.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => {
    const signIn = fromServer(url) && signInUrl(url);
    if (signIn) {
      event.preventDefault();
      signInOutside({
        url: signIn,
        session: contents.session,
        open: openExternal,
        done: t('desktop.backToTasker'),
        failed: t('oauth.failed'),
      })
        .catch(() => t('oauth.failed'))
        // The query makes it a new page; what follows # alone would not.
        .then((problem) => contents.isDestroyed() || contents.loadURL(problem ? `${signIn.origin}/?again#oauth-error=${encodeURIComponent(problem)}` : signIn.origin));
      return;
    }
    if (fromServer(url) || url.startsWith(SETUP_URL)) return;
    event.preventDefault();
    openExternal(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (fromServer(url)) {
      return {
        action: 'allow',
        createWindow: ({ width = 560, height = 900, webContents }) => openWindow({ width, height, webContents }).page,
      };
    }
    openExternal(url);
    return { action: 'deny' };
  });
});

// Only the local setup page may read strings or change the server.
const fromSetup = (event) => event.senderFrame?.url.startsWith(SETUP_URL) === true;

installUpdates({
  config,
  trusted: (event) => event.senderFrame === event.sender.mainFrame && fromServer(event.senderFrame.url),
});

ipcMain.on('i18n:language', (event) => {
  event.returnValue = getLanguage();
});
ipcMain.on('i18n:choice', (event) => {
  event.returnValue = config.read().language ?? '';
});
ipcMain.on('i18n:set', (event, tag) => {
  if (!fromServer(event.senderFrame?.url)) return;
  config.write({ language: typeof tag === 'string' ? tag : '' });
  applyLanguage();
  buildMenu();
  refreshLooks();
});

ipcMain.handle('strings', (event) =>
  fromSetup(event)
    ? {
        ...Object.fromEntries(Object.keys(en).filter((k) => k.startsWith('desktop.')).map((k) => [k, t(k)])),
        __lang: getLanguage(),
        __dir: isRtl() ? 'rtl' : 'ltr',
      }
    : {},
);
ipcMain.handle('current', (event) => (fromSetup(event) ? readServer() : null));
ipcMain.handle('local', (event) => {
  if (!fromSetup(event)) return null;
  if (!alone()) return t('desktop.localRunning');
  config.write({ local: true });
  void showLocal();
  return null;
});
/** What keeps `origin` from being used, as a text to show; `null` if a Tasker server answers there. */
async function check(origin) {
  try {
    // Chromium's network, not Node's: the same proxy, certificates and DNS as the page that is loaded next.
    const res = await net.fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(15_000), cache: 'no-store' });
    const body = await res.json().catch(() => null);
    return body?.ok === true ? null : t('desktop.notTasker', res.status);
  } catch (e) {
    return t('desktop.unreachable', e.name === 'TimeoutError' ? t('desktop.timedOut') : e.message);
  }
}

ipcMain.handle('connect', async (event, address) => {
  if (!fromSetup(event)) return null;
  const origin = parseOrigin(address);
  if (!origin) return t('desktop.invalidAddress');
  const problem = (await check(origin)) && (await check(origin));
  if (problem) return problem;
  stopLocal();
  server = origin;
  config.write({ server, local: false });
  void showServer();
  return null;
});

function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      {
        label: t('desktop.menuServer'),
        submenu: [
          { label: t('desktop.changeServer'), click: () => (page.isDestroyed() ? createWindow() : void showSetup()) },
          { label: t('desktop.dataFolder'), click: () => void shell.openPath(folder()) },
        ],
      },
      { role: 'editMenu' },
      {
        label: t('desktop.menuView'),
        submenu: [
          { label: t('desktop.newTab'), accelerator: 'CmdOrCtrl+T', click: () => sendTabAction({ type: 'new' }) },
          { label: t('desktop.closeTab'), accelerator: 'CmdOrCtrl+W', click: () => closeTabOrWindow() },
          { label: t('desktop.reopenTab'), accelerator: 'CmdOrCtrl+Shift+T', click: () => sendTabAction({ type: 'reopen' }) },
          { label: t('desktop.nextTab'), click: () => sendTabAction({ type: 'next' }) },
          { label: t('desktop.prevTab'), click: () => sendTabAction({ type: 'prev' }) },
          { type: 'separator' },
          { label: t('desktop.reload'), accelerator: 'CmdOrCtrl+R', click: () => pageInFront()?.reload() },
          { label: t('desktop.devTools'), accelerator: 'CmdOrCtrl+Shift+I', click: () => pageInFront()?.toggleDevTools() },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { role: 'togglefullscreen' },
        ],
      },
      { role: 'windowMenu' },
    ]),
  );
}

void app.whenReady().then(() => {
  if (process.env.APPIMAGE) refreshIcon(process.env.XDG_DATA_HOME || join(app.getPath('home'), '.local/share'));
  applyLanguage();
  if (config.read().local && !alone()) return app.quit();
  app.on('second-instance', () => {
    if (page && !page.isDestroyed()) BrowserWindow.getAllWindows()[0]?.focus();
  });
  server = readServer();
  const allowed = new Set(['media', 'clipboard-read', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, done) =>
    done(allowed.has(permission) && fromServer(contents.getURL())),
  );
  buildMenu();
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on('will-quit', stopLocal);
app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
