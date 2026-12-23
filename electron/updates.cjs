// Updates from GitHub releases. The page shows and asks; which file is downloaded is decided here alone.
// An AppImage replaces its own file and restarts, the Windows installer is downloaded and opened.
const { app, ipcMain, net, shell } = require('electron');
const { createWriteStream, renameSync, rmSync, openSync, readSync, closeSync } = require('node:fs');
const { basename, join } = require('node:path');
const { pipeline } = require('node:stream/promises');
const { RELEASES, CHANNELS, channelOf, pick } = require('../src/shared/updates.mjs');
const en = require('../src/shared/i18n/en.json');

/** The file this install can take; `null` where there is none (a build that is not packaged, macOS, a system package). */
const suffix = () => (!app.isPackaged ? null : process.env.APPIMAGE ? '.AppImage' : process.platform === 'win32' ? '-Setup.exe' : null);

const failed = (reason) => en['update.failed'].replace('{0}', reason);

async function download(url, target, mode, progress) {
  const res = await net.fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // shortcut: without a Content-Length the bar stays at 0; GitHub's release files always send one.
  const total = Number(res.headers.get('content-length')) || 0;
  let done = 0;
  let shown = 0;
  await pipeline(
    res.body,
    async function* (chunks) {
      for await (const chunk of chunks) {
        done += chunk.length;
        const percent = total ? Math.floor((done * 100) / total) : 0;
        if (percent !== shown) progress((shown = percent) / 100);
        yield chunk;
      }
    },
    createWriteStream(target, { mode }),
  );
}

/** An error page saved under the right name must not become the app. */
function assertElf(file) {
  const head = Buffer.alloc(4);
  const fd = openSync(file, 'r');
  readSync(fd, head, 0, 4, 0);
  closeSync(fd);
  if (head.toString('latin1') !== '\x7fELF') throw new Error(en['update.notAppImage']);
}

/** `config` reads and merges the client's settings; `trusted` says whether a message comes from the server's page. */
function installUpdates({ config, trusted }) {
  let offer = null; // the last check's answer; install takes it from here, never from the page
  let installing = false;

  const info = () => {
    const c = config.read();
    const version = app.getVersion();
    return {
      version,
      channel: CHANNELS.includes(c.channel) ? c.channel : channelOf(version),
      auto: c.auto !== false,
      skipped: c.skipped ?? null,
    };
  };

  async function check() {
    const res = await net.fetch(RELEASES, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`GitHub: HTTP ${res.status}`);
    const { version, channel } = info();
    offer = pick(await res.json(), version, channel, suffix());
    return offer;
  }

  /** Returns why it failed, or '' (the app restarts, or the installer was opened). */
  async function install(sender) {
    if (!offer) return failed(en['update.none']);
    if (installing) return '';
    installing = true;
    const appImage = process.env.APPIMAGE;
    const target = appImage ?? join(app.getPath('downloads'), basename(new URL(offer.url).pathname));
    const part = `${target}.part`;
    const progress = (fraction) => !sender.isDestroyed() && sender.send('update:progress', fraction);
    try {
      progress(0);
      await download(offer.url, part, appImage ? 0o755 : 0o644, progress);
      if (appImage) assertElf(part);
      // A rename within one folder: a failure before it leaves the old build in place.
      renameSync(part, target);
    } catch (e) {
      rmSync(part, { force: true });
      return failed(e.message);
    } finally {
      installing = false;
      progress(null);
    }
    if (appImage) {
      app.relaunch({ execPath: target });
      app.quit();
    } else if (await shell.openPath(target)) {
      shell.showItemInFolder(target);
    }
    return '';
  }

  const handle = (name, run) => ipcMain.handle(`update:${name}`, (event, arg) => (suffix() && trusted(event) ? run(event, arg) : null));
  handle('info', () => info());
  handle('check', () => check());
  handle('install', (event) => install(event.sender));
  handle('set', (_event, patch) => {
    const next = {};
    if (typeof patch?.auto === 'boolean') next.auto = patch.auto;
    if (CHANNELS.includes(patch?.channel)) next.channel = patch.channel;
    if (typeof patch?.skipped === 'string') next.skipped = patch.skipped;
    config.write(next);
    return info();
  });
}

module.exports = { installUpdates };
