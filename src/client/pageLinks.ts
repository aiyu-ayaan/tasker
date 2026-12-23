import { pageIdOf } from '@shared/pageBlocks.js';
import { useStore } from './store.js';

/** A link to a page opens it here, wherever the text stands. A page one cannot see stays an ordinary link. */
export function installPageLinks(): void {
  document.addEventListener('click', (e) => {
    if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || !(e.target instanceof Element)) return;
    const id = pageIdOf(e.target.closest('a[href]')?.getAttribute('href') ?? '');
    const { boot, reveal } = useStore.getState();
    if (!id || !boot?.notes.some((n) => n.id === id)) return;
    e.preventDefault();
    reveal(id);
  });
}
