import { fileKind, pageIdOf } from '@shared/pageBlocks.js';
import { useStore } from './store.js';

/** A link to a page opens it here, wherever the text stands. A page one cannot see stays an ordinary link. */
export function installPageLinks(): void {
  document.addEventListener('click', (e) => {
    if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || !(e.target instanceof Element)) return;
    const link = e.target.closest<HTMLAnchorElement>('a[href]');
    // The browser does not follow links in a text that can be edited.
    if (link?.isContentEditable && fileKind(link.getAttribute('href')!)) {
      const a = document.createElement('a');
      a.href = link.href;
      a.download = link.textContent ?? '';
      a.click();
      return;
    }
    // Nor addresses that stand there. Whoever marks text there does not want to leave.
    const url = link ? (link.isContentEditable ? link.href : null) : e.target.closest<HTMLElement>('[data-url]')?.dataset['url'];
    if (url && /^https?:/i.test(url) && !pageIdOf(link?.getAttribute('href') ?? '') && window.getSelection()?.isCollapsed !== false) {
      e.preventDefault();
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    const id = pageIdOf(link?.getAttribute('href') ?? '');
    const { boot, reveal } = useStore.getState();
    if (!id || !boot?.notes.some((n) => n.id === id)) return;
    e.preventDefault();
    reveal(id);
  });
}
