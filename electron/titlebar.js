const button = document.getElementById('menu');

window.titlebar.onLook(({ title, color, ink, dark, menu }) => {
  document.getElementById('title').textContent = title;
  document.body.style.background = color;
  document.body.style.color = ink;
  document.body.classList.toggle('dark', dark);
  button.title = menu;
  button.setAttribute('aria-label', menu);
});
button.addEventListener('click', () => {
  const box = button.getBoundingClientRect();
  window.titlebar.menu(box.left, box.bottom);
});
