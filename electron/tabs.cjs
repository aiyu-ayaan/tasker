// Pure helpers for Electron desktop tab shortcuts and IPC payload sanitization.

/**
 * Matches keyboard shortcuts handled via `before-input-event` on the page's WebContents:
 * - `Ctrl+Tab` / `Ctrl+Shift+Tab` (all platforms): next / previous tab
 * - `CmdOrCtrl+1` .. `CmdOrCtrl+9`: switch to tab 1–8 or last tab (9)
 *
 * `CmdOrCtrl+T`, `CmdOrCtrl+Shift+T`, and `CmdOrCtrl+W` live in the application menu
 * (`electron/main.cjs`) so they never double-fire and appear in the menu bar.
 */
function matchTabShortcut(input, { platform = process.platform, tabCount = 0 } = {}) {
  if (!input || input.type !== 'keyDown' || tabCount <= 0) return null;
  const key = String(input.key || '');
  const mod = platform === 'darwin' ? !!input.meta && !input.control : !!input.control && !input.meta;

  if (input.control && !input.meta && !input.alt && key === 'Tab') {
    return { type: input.shift ? 'prev' : 'next' };
  }
  if (mod && !input.alt && !input.shift && key.length === 1 && key >= '1' && key <= '9') {
    return { type: 'selectIndex', index: Number(key) };
  }
  return null;
}

/** Validates the tab list sent by the web app before handing it to `titlebar.html`. */
function sanitizeTabsPayload(payload) {
  const rawTabs = Array.isArray(payload?.tabs) ? payload.tabs : [];
  const tabs = [];
  for (const item of rawTabs) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id) continue;
    tabs.push({
      id: item.id.slice(0, 64),
      title: typeof item.title === 'string' ? item.title.slice(0, 200) : '',
      subtitle: typeof item.subtitle === 'string' ? item.subtitle.slice(0, 200) : null,
      icon: typeof item.icon === 'string' ? item.icon.slice(0, 16) : null,
      color: typeof item.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(item.color) ? item.color : null,
      kind: typeof item.kind === 'string' ? item.kind.slice(0, 24) : 'project',
      active: Boolean(item.active),
    });
    if (tabs.length >= 40) break;
  }
  const labels = payload?.labels && typeof payload.labels === 'object' ? payload.labels : {};
  return {
    tabs,
    labels: {
      newTab: typeof labels.newTab === 'string' ? labels.newTab.slice(0, 80) : 'New tab',
      closeTab: typeof labels.closeTab === 'string' ? labels.closeTab.slice(0, 80) : 'Close tab',
      bar: typeof labels.bar === 'string' ? labels.bar.slice(0, 80) : 'Open tabs',
    },
  };
}

/** Validates an action coming back from `titlebar.html`. */
function sanitizeTabAction(action) {
  if (!action || typeof action !== 'object') return null;
  switch (action.type) {
    case 'select':
      return typeof action.id === 'string' && action.id ? { type: 'select', id: action.id } : null;
    case 'close':
      return typeof action.id === 'string' && action.id ? { type: 'close', id: action.id } : { type: 'close' };
    case 'new':
    case 'next':
    case 'prev':
    case 'reopen':
      return { type: action.type };
    case 'selectIndex':
      return typeof action.index === 'number' && action.index >= 1 && action.index <= 9
        ? { type: 'selectIndex', index: Math.trunc(action.index) }
        : null;
    case 'move':
      return typeof action.fromId === 'string' && action.fromId && typeof action.toId === 'string' && action.toId
        ? { type: 'move', fromId: action.fromId, toId: action.toId }
        : null;
    default:
      return null;
  }
}

module.exports = { matchTabShortcut, sanitizeTabsPayload, sanitizeTabAction };
