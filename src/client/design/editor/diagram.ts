import type { Mermaid } from 'mermaid';
import { tx } from '../../../shared/i18n/index.js';
import './diagram.css';

let loading: Promise<Mermaid> | undefined;
const load = (): Promise<Mermaid> =>
  (loading ??= import('mermaid').then(
    ({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: 'default', fontFamily: 'system-ui, sans-serif', gantt: { useWidth: 720 } });
      return mermaid;
    },
    (e: unknown) => {
      // Offline for a moment: the next one tries again.
      loading = undefined;
      throw e;
    },
  ));

const drawn = new Map<string, Promise<string>>();
let count = 0;

/** The dates below a Gantt chart run into each other over a few weeks: those without room go. The same in `diagram/index.html` of Android. */
function spaced(svg: Element): void {
  for (const axis of svg.querySelectorAll('.grid')) {
    let end = -Infinity;
    for (const date of axis.querySelectorAll('.tick text')) {
      const x = Number(date.getAttribute('x'));
      // About 5.6 for each letter: it is written in the size 10.
      const half = date.textContent!.length * 2.8;
      if (x - half < end + 6) date.remove();
      else end = x + half;
    }
  }
}

/** The drawing as an address of a picture. As a picture it can run nothing, load nothing and change no styles of the page. */
export function diagramUrl(source: string): Promise<string> {
  let url = drawn.get(source);
  if (!url) {
    url = load()
      .then((mermaid) => mermaid.render(`diagram${count++}`, source))
      .then(({ svg }) => {
        const box = document.createElement('template');
        box.innerHTML = svg;
        const el = box.content.querySelector('svg')!;
        spaced(el);
        // A picture has a size of its own, not that of what is around it.
        const [, , w, h] = (el.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
        if (w && h) {
          el.setAttribute('width', String(Math.ceil(w)));
          el.setAttribute('height', String(Math.ceil(h)));
        }
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(el))}`;
      });
    drawn.set(source, url);
    url.catch(() => drawn.delete(source));
    // Every pause in writing leaves one behind.
    if (drawn.size > 100) drawn.delete(drawn.keys().next().value!);
  }
  return url;
}

function show(el: HTMLElement, url: string, alt: string): void {
  const img = document.createElement('img');
  img.className = 'diagram';
  img.alt = alt;
  img.src = url;
  const large = document.createElement('button');
  large.type = 'button';
  large.className = 'diagram-large';
  large.textContent = '⤢';
  large.title = tx('diagrams.large');
  large.setAttribute('aria-label', tx('diagrams.large'));
  // Beside it a press goes into the source.
  large.addEventListener('mousedown', (e) => e.stopPropagation());
  large.addEventListener('click', () => showLarge(url, alt));
  el.replaceChildren(img, large);
}

/** Until the new drawing is there. */
export const placeholder = (el: HTMLElement, before: string | undefined): void => (before ? show(el, before, '') : void 0);

/** Draws into `el`. What cannot be read says why, below `before`, the last drawing that could. */
export async function drawDiagram(el: HTMLElement, source: string, before?: string): Promise<string | null> {
  const alt = tx('diagrams.alt', source.slice(0, 300));
  if (before) show(el, before, alt);
  try {
    const url = await diagramUrl(source);
    el.classList.remove('bad');
    show(el, url, alt);
    return url;
  } catch (e) {
    const why = document.createElement('div');
    why.className = 'diagram-bad';
    why.textContent = tx('diagrams.bad', e instanceof Error ? e.message : String(e));
    if (!before) el.replaceChildren();
    el.classList.add('bad');
    el.append(why);
    return null;
  }
}

export function showLarge(url: string, alt: string): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'diagram-dialog';
  const img = document.createElement('img');
  img.className = 'diagram';
  img.src = url;
  img.alt = alt;
  const area = document.createElement('div');
  area.className = 'diagram-area';
  area.tabIndex = 0;
  area.append(img);
  let zoom = 1;
  const resize = (by: number): void => {
    zoom = Math.min(8, Math.max(0.2, zoom * by));
    img.style.width = `${img.naturalWidth * zoom}px`;
  };
  img.addEventListener('load', () => resize(Math.min(3, (innerWidth * 0.9) / img.naturalWidth, (innerHeight * 0.8) / img.naturalHeight)));
  const bar = document.createElement('div');
  bar.className = 'diagram-bar';
  const button = (label: string, title: string, run: () => void): void => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn';
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', run);
    bar.append(b);
  };
  button('−', tx('diagrams.smaller'), () => resize(1 / 1.25));
  button('+', tx('diagrams.larger'), () => resize(1.25));
  button('✕', tx('diagrams.close'), () => dialog.close());
  area.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      resize(e.deltaY < 0 ? 1.1 : 1 / 1.1);
    },
    { passive: false },
  );
  // Keys of the app must not act on what lies behind.
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(bar, area);
  document.body.append(dialog);
  dialog.showModal();
}
