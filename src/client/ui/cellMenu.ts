import { effectiveTags, projectTags } from '@shared/inherit.js';
import { TASK_STATUS, type Prio, type Status } from '@shared/model.js';
import { useStore } from '../store.js';
import { bulkCellMenu } from './BulkBar.js';
import { PRIO_LABEL, STATUS_LABEL, statusMenuIcon } from './icons.js';
import type { MenuItem } from './Menu.js';
import { markSub } from './rowMenu.js';
import { tx } from '../../shared/i18n/index.js';

export type CellKind = 'mark' | 'prio' | 'tags' | 'status';

/**
 * Das Menü hinter einer Zelle der Liste – `openCell` im Prototyp. Gehört die
 * Zeile zu einer Mehrfachauswahl, gilt es für alle ausgewählten Aufgaben.
 *
 * Zurück kommt eine Funktion: das Menü liest bei jedem Neuaufbau den aktuellen
 * Stand, damit die Häkchen im offen bleibenden Label-Menü mitwandern.
 */
export function cellMenu(kind: CellKind, id: string): () => MenuItem[] {
  return () => {
    const { ws, multi } = useStore.getState();
    const t = ws?.task(id);
    if (!ws || !t) return [];
    if (multi.size > 1 && multi.has(id)) return bulkCellMenu(ws, kind);

    if (kind === 'prio') return prioItems(id, t.prio);
    if (kind === 'status') return statusItems(id, t.status);
    if (kind === 'mark') return markSub(ws, t);
    return labelItems(id);
  };
}

/** Die Statusauswahl am Statuspunkt der Stapelliste (C2): je Status sein Zeichen, Häkchen am aktuellen. */
const statusItems = (id: string, current: Status): MenuItem[] =>
  TASK_STATUS.map((s) => ({
    label: STATUS_LABEL[s],
    icon: statusMenuIcon(s),
    check: current === s,
    onSelect: () => void useStore.getState().patch('task', id, { status: s }),
  }));

const prioItems = (id: string, current: Prio): MenuItem[] =>
  ([0, 1, 2, 3] as const).map((v) => ({
    label: v ? `P${v} · ${PRIO_LABEL[v]}` : tx('cellMenu.none'),
    check: current === v,
    onSelect: () => void useStore.getState().patch('task', id, { prio: v }),
  }));

/** Labels umschalten, ohne dass sich das Menü schließt; ein neues gleich im Feld darunter. */
function labelItems(id: string): MenuItem[] {
  const ws = useStore.getState().ws;
  const t = ws?.task(id);
  if (!ws || !t) return [];
  const all = projectTags(ws, [t.projectId]);
  const extra = effectiveTags(ws, t).extra;
  const fromSection = extra.filter((x) => x.via === 'section');
  const fromSubs = extra.filter((x) => x.via === 'sub');

  return [
    ...fromSection.map((x) => ({ head: tx('cellMenu.fromSection', x.from.title || tx('cellMenu.untitled'), x.tag) })),
    ...(fromSubs.length
      ? [{ head: tx('cellMenu.fromSubtasks', fromSubs.map((x) => `#${x.tag}`).join(' ')) }]
      : []),
    ...(all.length
      ? all.map((g) => ({
          label: `#${g}`,
          keep: true,
          check: t.tags.includes(g),
          onSelect: () => {
            // Den Stand erst beim Klick lesen – das Menü kann schon länger offen sein.
            const cur = useStore.getState().ws?.task(id);
            if (!cur) return;
            const tags = cur.tags.includes(g) ? cur.tags.filter((x) => x !== g) : [...cur.tags, g];
            void useStore.getState().patch('task', id, { tags });
          },
        }))
      : [{ label: tx('cellMenu.noLabelsYet'), disabled: true }]),
    { sep: true },
    {
      input: tx('cellMenu.newLabel'),
      onSubmit: (value) => {
        const tag = value.replace(/^#+/, '').trim();
        const cur = useStore.getState().ws?.task(id);
        if (!tag || !cur || cur.tags.includes(tag)) return;
        void useStore.getState().patch('task', id, { tags: [...cur.tags, tag] });
      },
    },
  ];
}
