// A window with a title bar of its own: the window itself shows the bar, the page is a view below it.
// So nothing the server's page draws can cover the bar, and the page needs to know nothing about it.
const { BrowserWindow, Menu, WebContentsView, ipcMain, nativeTheme } = require('electron');
const { join } = require('node:path');
const { ICON } = require('./icon.cjs');
const { t, isRtl } = require('./i18n.cjs');
const { matchTabShortcut, sanitizeTabAction, sanitizeTabsPayload } = require('./tabs.cjs');

const BAR = 36;
const looks = new Set();
/** Per-window tab state: `{ page, count, payload }`. */
const windows = new Map();
const systemColor = () => (nativeTheme.shouldUseDarkColors ? '#1a1e1f' : '#ffffff');

/** `did-change-theme-color` reports #RRGGBB. */
const isDark = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 < 128;
};

/** `webContents`: a page that exists already, of a window the web app opened. */
function openWindow({ width, height, webPreferences, webContents }) {
  const win = new BrowserWindow({
    width,
    height,
    minWidth: 360,
    minHeight: 300,
    backgroundColor: systemColor(),
    icon: ICON,
    titleBarStyle: 'hidden',
    // On macOS the system places its own buttons; elsewhere it draws them in these colours.
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: { color: systemColor(), height: BAR - 1 } }),
    webPreferences: { preload: join(__dirname, 'titlebar-preload.cjs'), contextIsolation: true, sandbox: true },
  });
  const view = new WebContentsView(webContents ? { webContents } : { webPreferences });
  const page = view.webContents;
  win.contentView.addChildView(view);

  const state = { page, count: 0, payload: null };
  windows.set(win, state);

  const place = () => {
    const { width: w, height: h } = win.getContentBounds();
    const top = win.isFullScreen() ? 0 : BAR;
    view.setBounds({ x: 0, y: top, width: w, height: Math.max(0, h - top) });
  };
  let themeColor = null;
  const look = () => {
    const color = themeColor ?? systemColor();
    const dark = isDark(color);
    const ink = dark ? '#e6eae8' : '#1a1e1f';
    view.setBackgroundColor(color);
    if (process.platform !== 'darwin') win.setTitleBarOverlay({ color, symbolColor: ink, height: BAR - 1 });
    const title = page.getTitle() || 'Tasker';
    win.setTitle(title);
    win.webContents.send('look', { title, color, ink, dark, dir: isRtl() ? 'rtl' : 'ltr', menu: t('desktop.menu') });
  };

  for (const event of ['resize', 'enter-full-screen', 'leave-full-screen']) win.on(event, place);
  // Focus belongs to the page, so that its shortcuts work at once.
  win.on('focus', () => page.focus());
  page.on('page-title-updated', look);
  page.on('did-change-theme-color', (_event, color) => {
    themeColor = color;
    look();
  });
  // When navigating to local setup/splash pages, clear any tabs shown in the titlebar.
  page.on('did-start-navigation', (e) => {
    if (e.isMainFrame && !e.isSameDocument && e.url.startsWith('file:')) {
      state.count = 0;
      state.payload = null;
      if (!win.isDestroyed()) win.webContents.send('tabs', sanitizeTabsPayload(null));
    }
  });
  // Desktop tab shortcuts that are not in the app menu: Ctrl+Tab, Ctrl+Shift+Tab, CmdOrCtrl+1..9.
  page.on('before-input-event', (event, input) => {
    const action = matchTabShortcut(input, { platform: process.platform, tabCount: state.count });
    if (!action) return;
    event.preventDefault();
    page.send('tabs:action', action);
  });
  nativeTheme.on('updated', look);
  looks.add(look);
  // The title of the bar's own page would replace the one of the page shown.
  win.on('page-title-updated', (event) => event.preventDefault());
  win.webContents.on('did-finish-load', () => {
    look();
    if (state.payload) win.webContents.send('tabs', state.payload);
  });
  // The web app opened this window and asks for it again: Chromium loads it anew but cannot raise it.
  if (webContents) page.on('did-start-navigation', (e) => e.isMainFrame && !e.isSameDocument && win.focus());
  // The page can close itself; the window is not to stay behind as an empty frame.
  page.on('destroyed', () => win.isDestroyed() || win.destroy());
  win.on('closed', () => {
    windows.delete(win);
    looks.delete(look);
    nativeTheme.off('updated', look);
    if (!page.isDestroyed()) page.close();
  });

  place();
  void win.loadFile(join(__dirname, 'titlebar.html'));
  return { win, page };
}

ipcMain.on('menu', (event, x, y) => {
  const win = BrowserWindow.getAllWindows().find((w) => w.webContents === event.sender);
  if (!win) return;
  // What the menu does (paste, zoom) is meant for the page, and so is what is typed afterwards.
  win.contentView.children[0]?.webContents.focus();
  Menu.getApplicationMenu().popup({ window: win, x: Math.round(x), y: Math.round(y) });
});

ipcMain.on('tabs:sync', (event, payload) => {
  for (const [win, state] of windows) {
    if (state.page !== event.sender) continue;
    const clean = sanitizeTabsPayload(payload);
    state.count = clean.tabs.length;
    state.payload = clean;
    if (!win.isDestroyed()) win.webContents.send('tabs', clean);
    return;
  }
});

ipcMain.on('tabs:action', (event, rawAction) => {
  const win = BrowserWindow.getAllWindows().find((w) => w.webContents === event.sender);
  if (!win) return;
  const state = windows.get(win);
  const action = sanitizeTabAction(rawAction);
  if (!state || !action || state.page.isDestroyed()) return;
  state.page.send('tabs:action', action);
  state.page.focus();
});

/** The page of the window in front. The roles of Electron's menu would reload the bar instead. */
const pageInFront = () => BrowserWindow.getFocusedWindow()?.contentView.children[0]?.webContents;

/** Sends a tab action to the focused window's page when it hosts tabs. */
function sendTabAction(action) {
  const win = BrowserWindow.getFocusedWindow();
  if (!win) return false;
  const state = windows.get(win);
  if (!state || state.count <= 0 || state.page.isDestroyed()) return false;
  state.page.send('tabs:action', action);
  return true;
}

/** Closes the active tab if more than one tab is open, otherwise closes the window. */
function closeTabOrWindow() {
  const win = BrowserWindow.getFocusedWindow();
  if (!win) return;
  const state = windows.get(win);
  if (state && state.count > 1 && !state.page.isDestroyed()) {
    state.page.send('tabs:action', { type: 'close' });
    return;
  }
  win.close();
}

const refreshLooks = () => {
  for (const look of looks) look();
};

module.exports = { openWindow, pageInFront, refreshLooks, sendTabAction, closeTabOrWindow };
