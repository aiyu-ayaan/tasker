import { useEffect, useRef, useState } from 'react';
import { MATURITY_LABEL } from '@shared/design.js';
import type { Bootstrap } from '../api.js';
import { nameOf, type Unsettled } from '../clash.js';
import { copy } from '../copy.js';
import { keepGone, settle, useStore } from '../store.js';
import { tx } from '../../shared/i18n/index.js';
import { Modal } from './dialogs.js';
import { PRIO_LABEL, STATUS_LABEL } from './icons.js';

const FIELD: Record<string, string> = {
  title: tx('depGraph.title'),
  name: tx('catalog.name'),
  term: tx('catalog.name'),
  desc: tx('dialogs.description'),
  status: tx('inspector.status'),
  prio: tx('inspector.priority'),
  markId: tx('inspector.mark'),
  changelog: tx('inspector.changelog'),
  startDate: tx('inspector.start'),
  endDate: tx('inspector.end'),
  releaseId: tx('inspector.release2'),
  icon: tx('notes.icon'),
};
/** What one can write anew. */
const WRITTEN = ['title', 'name', 'term', 'desc', 'changelog'];

/** A value in words. */
function said(boot: Bootstrap | null, field: string, v: unknown): string {
  if (v === null || v === undefined || v === '' || (field === 'prio' && !v)) return tx('inspector.none');
  if (field === 'status') return STATUS_LABEL[v as keyof typeof STATUS_LABEL] ?? String(v);
  if (field === 'maturity') return MATURITY_LABEL[v as keyof typeof MATURITY_LABEL] ?? String(v);
  if (field === 'prio') return PRIO_LABEL[v as 1 | 2 | 3];
  if (typeof v === 'boolean') return v ? tx('clash.yes') : tx('clash.no');
  if (typeof v === 'object') return JSON.stringify(v, null, 1);
  if (field.endsWith('Id') && boot) {
    const all: { id: string }[] = [boot.marks, boot.releases, boot.projects, boot.tasks, boot.notes].flat();
    return nameOf(all.find((x) => x.id === v)) || String(v);
  }
  return String(v);
}

/** Asks, one after another, about what two people changed so that it does not fit together. */
export function ClashDialog() {
  const { clashes, clashLater } = useStore();
  const [first] = clashes;
  const later = (clashLater: boolean): void => useStore.setState({ clashLater });
  if (!first) return null;
  if (clashLater)
    return (
      <button className="btn clash-waiting" onClick={() => later(false)}>
        {tx('clash.waiting', clashes.length)}
      </button>
    );
  return (
    <Modal
      title={first.field === null ? tx('clash.gone', first.title || tx('store.untitled')) : tx('clash.title', first.title || tx('store.untitled'))}
      sub={clashes.length > 1 ? tx('clash.more', clashes.length - 1) : undefined}
      onClose={() => later(true)}
      closeLabel={tx('clash.later')}
      wide
    >
      <Question key={first.key} c={first} />
    </Modal>
  );
}

function Question({ c }: { c: Unsettled }) {
  const root = useRef<HTMLDivElement>(null);
  const boot = useStore((s) => s.boot);
  const [anew, setAnew] = useState<string | null>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // Not a button: somebody who is typing must not choose with the next key.
    root.current?.focus();
    const card = root.current?.closest('.help-card');
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab' || !card) return;
      const stops = [...card.querySelectorAll<HTMLElement>('button:not(:disabled), textarea, [tabindex="0"]')];
      const at = stops.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey ? at > 0 : at !== stops.length - 1) return;
      e.preventDefault();
      stops.at(e.shiftKey ? -1 : 0)?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus();
    };
  }, []);

  const copied = (text: string): void => {
    const { say } = useStore.getState();
    void copy(text).then(() => say(tx('dialogs.copied')), () => say(tx('code.copyFailed')));
  };
  const version = (label: string, text: string) => (
    <section aria-label={label}>
      <h3>{label}</h3>
      <div className="clash-text" tabIndex={0} role="group" aria-label={label}>
        {text}
      </div>
      <button className="btn" onClick={() => copied(text)} aria-label={tx('clash.copyOf', label)}>
        {tx('clash.copy')}
      </button>
    </section>
  );

  if (c.field === null) {
    const mine = Object.entries(c.changes)
      .map(([k, v]) => `${FIELD[k] ?? k}: ${said(boot, k, v)}`)
      .join('\n');
    return (
      <div ref={root} tabIndex={-1} className="clash">
        <p>{c.why || tx('clash.goneHint')}</p>
        {version(tx('clash.mine'), mine)}
        <div className="clash-pick">
          <button className="btn" onClick={() => keepGone(c)}>
            {tx('clash.keep')}
          </button>
          <button className="btn" onClick={() => settle(c, null, mine)}>
            {tx('clash.leaveDeleted')}
          </button>
        </div>
      </div>
    );
  }

  const { field, both } = c;
  const [mine, theirs] = [said(boot, field, c.mine), said(boot, field, c.theirs)];
  const empty = anew !== null && !anew.trim() && field !== 'desc' && field !== 'changelog';
  return (
    <div ref={root} tabIndex={-1} className="clash">
      <p>{tx('clash.hint', FIELD[field] ?? field)}</p>
      <div className="clash-sides">
        {version(tx('clash.mine'), mine)}
        {version(tx('clash.theirs'), theirs)}
      </div>
      {anew !== null && (
        <textarea autoFocus rows={field === 'desc' ? 10 : 2} aria-label={tx('clash.anew')} value={anew} onChange={(e) => setAnew(e.target.value)} />
      )}
      <div className="clash-pick">
        {anew === null ? (
          <>
            <button className="btn" onClick={() => settle(c, c.mine, theirs)}>
              {tx('clash.keepMine')}
            </button>
            <button className="btn" onClick={() => settle(c, c.theirs, mine)}>
              {tx('clash.keepTheirs')}
            </button>
            {both !== undefined && (
              <button className="btn" onClick={() => settle(c, both, null)}>
                {tx('clash.keepBoth')}
              </button>
            )}
            {WRITTEN.includes(field) && (
              <button className="btn" onClick={() => setAnew(both ?? String(c.mine ?? ''))}>
                {tx('clash.anew')}
              </button>
            )}
          </>
        ) : (
          <>
            <button
              className="btn"
              disabled={empty}
              onClick={() => settle(c, field === 'desc' ? anew : anew.replace(/\s+/g, ' ').trim(), `${mine}\n\n${theirs}`)}
            >
              {tx('clash.saveAnew')}
            </button>
            <button className="btn" onClick={() => setAnew(null)}>
              {tx('clash.back')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
