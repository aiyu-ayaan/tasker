import { flushSync } from 'react-dom';

/**
 * Changes the view with a browser view transition: the note title that carries
 * `view-transition-name: note-title` travels from its old place to the new one.
 * Without support, or with reduced motion, it just changes.
 */
export function withTransition(update: () => void): void {
  if (!('startViewTransition' in document) || matchMedia('(prefers-reduced-motion: reduce)').matches) return update();
  // `ready` rejects when a second transition overtakes this one – the change itself still happens.
  document.startViewTransition(() => flushSync(update)).ready.catch(() => undefined);
}
