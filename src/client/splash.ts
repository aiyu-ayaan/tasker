/**
 * Takes the splash screen of index.html away: call it as soon as there is something to show. The mark is built to
 * its end first; how long that takes only splash.css knows. Later calls do nothing.
 */
export async function hideSplash(): Promise<void> {
  const el = document.getElementById('splash');
  if (!el || el.dataset['ends']) return;
  el.dataset['ends'] = '1';
  const building = el.getAnimations({ subtree: true }).filter((a) => a.effect?.getTiming().iterations === 1);
  await Promise.allSettled(building.map((a) => a.finished));
  el.style.pointerEvents = 'none';
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  await el.animate({ opacity: 0 }, { duration: still ? 0 : 180, fill: 'forwards' }).finished.catch(() => undefined);
  el.remove();
}
