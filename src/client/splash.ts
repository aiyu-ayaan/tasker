/** Takes the splash screen of index.html away: call it as soon as there is something to show. Later calls do nothing. */
export function hideSplash(): void {
  const el = document.getElementById('splash');
  if (!el || el.style.pointerEvents) return;
  el.style.pointerEvents = 'none';
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  void el.animate({ opacity: 0 }, { duration: still ? 0 : 180, fill: 'forwards' }).finished.finally(() => el.remove());
}
