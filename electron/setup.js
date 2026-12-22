void (async () => {
  const strings = await window.desktop.strings();
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = strings[el.dataset.t];

  const $ = (id) => document.getElementById(id);
  const show = (key) => ($('error').textContent = key ? strings[key] : '');
  $('address').value = (await window.desktop.current()) ?? '';
  show(new URLSearchParams(location.search).get('error'));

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
