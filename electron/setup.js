void (async () => {
  const strings = await window.desktop.strings();
  if (strings.__lang) document.documentElement.lang = strings.__lang;
  if (strings.__dir) document.documentElement.dir = strings.__dir;
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = strings[el.dataset.t] ?? '';

  for (const way of ['local', 'server']) {
    for (const kind of ['has', 'not']) {
      for (const text of (strings[`desktop.${way}.${kind}`] ?? '').split('\n').filter(Boolean)) {
        const li = document.createElement('li');
        li.className = kind === 'not' ? 'no' : '';
        li.textContent = text;
        document.getElementById(`${way}-list`).append(li);
      }
    }
  }

  const $ = (id) => document.getElementById(id);
  const show = (message) => ($('error').textContent = message ?? '');
  $('address').value = (await window.desktop.current()) ?? '';
  const failed = new URLSearchParams(location.search).get('error');
  show(failed && strings[failed]);

  $('local').addEventListener('click', async () => {
    show(null);
    $('local').disabled = true;
    show(await window.desktop.local());
    $('local').disabled = false;
  });

  $('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    show(null);
    $('go').disabled = true;
    $('go').textContent = strings['desktop.connecting'];
    show(await window.desktop.connect($('address').value));
    $('go').disabled = false;
    $('go').textContent = strings['desktop.connect'];
  });
})();
