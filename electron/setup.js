void (async () => {
  const strings = await window.desktop.strings();
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = strings[el.dataset.t];

  const $ = (id) => document.getElementById(id);
  const show = (message) => ($('error').textContent = message ?? '');
  $('address').value = (await window.desktop.current()) ?? '';
  const failed = new URLSearchParams(location.search).get('error');
  show(failed && strings[failed]);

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
