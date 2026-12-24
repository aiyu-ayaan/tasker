const { readFileSync, utimesSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const ICON = join(__dirname, 'icon.png');

/**
 * An update replaces only the AppImage, but `scripts/install-desktop.sh` has put a copy of the icon beside the menu
 * entry. Brings that copy up to date; true if it was an old one. Other installs have none and are left alone.
 */
function refreshIcon(dataHome) {
  const copy = join(dataHome, 'icons/hicolor/512x512/apps/tasker.png');
  const entry = join(dataHome, 'applications/tasker.desktop');
  try {
    const icon = readFileSync(ICON);
    if (!readFileSync(entry, 'utf8').includes(`Icon=${copy}\n`) || readFileSync(copy).equals(icon)) return false;
    writeFileSync(copy, icon);
    // The desktop reads the entry, and with it the icon, again when the entry changes.
    utimesSync(entry, new Date(), new Date());
    return true;
  } catch {
    return false; // Not installed by the script, or not writable: an old icon must not keep the app from starting.
  }
}

module.exports = { ICON, refreshIcon };
