import katex from 'katex';
import 'katex/dist/katex.min.css';
import 'katex/contrib/mhchem';

/** Loaded only once a text contains an equation. */
export function drawEquation(el: HTMLElement, tex: string, block: boolean): void {
  try {
    // Without `maxSize` a rule could cover the whole app.
    katex.render(tex, el, { displayMode: block, throwOnError: false, trust: false, maxSize: 50, errorColor: 'var(--bad)' });
  } catch {
    // Not every error is one of the TeX itself.
    el.textContent = tex;
    el.classList.add('bad');
  }
}
