const button = document.getElementById('menu');
const tabsEl = document.getElementById('tabs');
const addTabBtn = document.getElementById('add-tab');

let draggingId = null;

window.titlebar.onLook(({ title, color, ink, dark, dir, menu }) => {
  document.getElementById('title').textContent = title;
  document.body.style.background = color;
  document.body.style.color = ink;
  document.body.classList.toggle('dark', dark);
  if (dir) document.documentElement.dir = dir;
  button.title = menu;
  button.setAttribute('aria-label', menu);
});

button.addEventListener('click', () => {
  const box = button.getBoundingClientRect();
  window.titlebar.menu(box.left, box.bottom);
});

addTabBtn.addEventListener('click', () => {
  window.titlebar.tabAction({ type: 'new' });
});

tabsEl.addEventListener(
  'wheel',
  (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      tabsEl.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  },
  { passive: false },
);

window.titlebar.onTabs(({ tabs, labels }) => {
  const hasTabs = Array.isArray(tabs) && tabs.length > 0;
  document.body.classList.toggle('has-tabs', hasTabs);
  tabsEl.setAttribute('aria-label', labels?.bar || 'Open tabs');
  addTabBtn.title = labels?.newTab || 'New tab';
  addTabBtn.setAttribute('aria-label', labels?.newTab || 'New tab');
  tabsEl.textContent = '';
  if (!hasTabs) return;

  for (const tab of tabs) {
    const el = document.createElement('div');
    el.className = `tb-tab${tab.active ? ' on' : ''}`;
    el.setAttribute('role', 'tab');
    el.setAttribute('aria-selected', String(!!tab.active));
    el.title = tab.subtitle ? `${tab.title} — ${tab.subtitle}` : tab.title;
    el.draggable = true;

    const ico = document.createElement('span');
    ico.className = 'tb-ico';
    ico.setAttribute('aria-hidden', 'true');
    if (tab.icon) {
      ico.textContent = tab.icon;
    } else {
      const dot = document.createElement('span');
      dot.className = 'tb-dot';
      if (tab.color) dot.style.background = tab.color;
      ico.appendChild(dot);
    }

    const label = document.createElement('span');
    label.className = 'tb-label';
    label.textContent = tab.title;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tb-close';
    closeBtn.textContent = '×';
    closeBtn.title = labels?.closeTab || 'Close tab';
    closeBtn.setAttribute('aria-label', labels?.closeTab || 'Close tab');
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.titlebar.tabAction({ type: 'close', id: tab.id });
    });

    el.addEventListener('click', () => {
      window.titlebar.tabAction({ type: 'select', id: tab.id });
    });
    el.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    el.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        window.titlebar.tabAction({ type: 'close', id: tab.id });
      }
    });
    el.addEventListener('dragstart', (e) => {
      draggingId = tab.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', tab.id);
    });
    el.addEventListener('dragend', () => {
      draggingId = null;
      for (const node of tabsEl.querySelectorAll('.tb-tab.over')) node.classList.remove('over');
    });
    el.addEventListener('dragover', (e) => {
      if (!draggingId || draggingId === tab.id) return;
      e.preventDefault();
      el.classList.add('over');
    });
    el.addEventListener('dragleave', () => {
      el.classList.remove('over');
    });
    el.addEventListener('drop', (e) => {
      if (!draggingId || draggingId === tab.id) return;
      e.preventDefault();
      el.classList.remove('over');
      window.titlebar.tabAction({ type: 'move', fromId: draggingId, toId: tab.id });
      draggingId = null;
    });

    el.append(ico, label, closeBtn);
    tabsEl.appendChild(el);
  }

  const activeEl = tabsEl.querySelector('.tb-tab.on');
  if (activeEl) activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});
