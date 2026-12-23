// Which GitHub release a copy should update to. Plain JavaScript: the page and Electron's main process both load it.
export const REPO = 'aiyu-ayaan/tasker';
export const RELEASES = `https://api.github.com/repos/${REPO}/releases?per_page=30`;
export const DOWNLOADS = `https://github.com/${REPO}/releases/download/`;
export const CHANNELS = ['alpha', 'beta', 'stable'];

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta)\.(\d+))?$/;

/** `1.2.3-beta.4` as [major, minor, patch, stage, number]; `null` for any other shape. */
function key(text) {
  const m = VERSION.exec(String(text).trim());
  // A stable release has no pre-release number and still sorts above all its pre-releases.
  return m && [+m[1], +m[2], +m[3], CHANNELS.indexOf(m[4] ?? 'stable'), m[5] ? +m[5] : Infinity];
}

const newer = (a, b) => {
  const i = a.findIndex((part, n) => part !== b[n]);
  return i !== -1 && a[i] > b[i];
};

/** The channel a build belongs to: whoever installed an alpha wants alphas. */
export const channelOf = (version) => CHANNELS[key(version)?.[3] ?? 2];

/**
 * The newest release on `channel` (which also takes every steadier one) that is newer than `installed`.
 * `suffix` names the file this install needs; releases without it are passed over. `null` is for the
 * server, which needs no file: only releases that built the Docker images count.
 */
export function pick(releases, installed, channel, suffix) {
  const current = key(installed);
  if (!current || !Array.isArray(releases)) return null;
  let best = null;
  for (const r of releases) {
    const k = key(r.tag_name);
    if (!k || k[3] < CHANNELS.indexOf(channel) || !newer(k, best?.key ?? current)) continue;
    let url = r.html_url;
    if (suffix) url = r.assets?.find((a) => a.name.endsWith(suffix) && a.browser_download_url.startsWith(DOWNLOADS))?.browser_download_url;
    else if (/^Built for this release: `(?![^`]*docker)/m.test(r.body ?? '')) continue;
    if (url) best = { key: k, version: r.tag_name.replace(/^v/, ''), url, notes: r.body ?? '' };
  }
  return best && { version: best.version, url: best.url, notes: best.notes };
}
