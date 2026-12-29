import { useEffect, useMemo, useState } from 'react';
import { PAGE_JOBS, type Note, type NoteJob, type PageJob } from '@shared/model.js';
import {
  actionItems,
  addTodos,
  asLinkList,
  asTask,
  blanksOf,
  checkedOf,
  dayTitle,
  fillBlanks,
  habitOf,
  journalOf,
  noticeJob,
  savedLinks,
  skeleton,
  tickLink,
  titleAgain,
  titleOf,
} from '@shared/pageJobs.js';
import { mayEdit, useStore } from '../store.js';
import { withTransition } from '../motion.js';
import type { MenuItem } from '../ui/Menu.js';
import { LOCALE, tx, txPlural } from '../../shared/i18n/index.js';
import './pageJobs.css';

/** Changes the text of the open page, in one step to undo. */
export type Edit = (change: (md: string) => string) => void;

export const JOB_ICONS: Record<PageJob, string> = { links: '🔗', todo: '☑️', meeting: '👥', journal: '📔' };
const jobName = (job: PageJob): string => tx(`jobs.${job}`);
/** What the heading is called here; the English names always count. */
const actionNames = (): string[] => [tx('jobs.actionItems')];

/** New pages whose fields are asked for once. Only here: another device need not ask again. */
const asking = new Set<string>();

const today = (): string => new Date().toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });

const meetingText = (): string =>
  `${tx('jobs.date')}:\n\n${tx('jobs.people')}:\n\n## ${tx('jobs.notes')}\n\n## ${tx('jobs.decisions')}\n\n## ${tx('jobs.actionItems')}\n\n- [ ] \n`;

/** Gives the open page a job, and its text the form that the job needs. */
function begin(note: Note, job: NoteJob, edit: Edit | null): void {
  void useStore.getState().patch('note', note.id, { job });
  if (job === 'links') edit?.(asLinkList);
  if (job === 'todo') edit?.((md) => (md.trim() ? md : '- [ ] \n'));
  if (job === 'meeting') {
    edit?.((md) => {
      if (md.trim()) return md;
      asking.add(note.id);
      return meetingText();
    });
  }
}

/** For the menu of a page: what it is for, and a new one like it. */
export function jobMenu(note: Note, edit: Edit | null, desc = note.desc): MenuItem[] {
  if (note.type === 'canvas') return [];
  const now = note.job ?? '';
  return [
    {
      label: tx('jobs.thisPageIs'),
      sub: [
        { label: tx('jobs.plain'), check: !now || now === 'plain', onSelect: () => begin(note, 'plain', null) },
        ...PAGE_JOBS.map((job) => ({ label: `${JOB_ICONS[job]} ${jobName(job)}`, check: now === job, onSelect: () => begin(note, job, edit) })),
      ],
    },
    { label: tx('jobs.useAgain'), disabled: !desc.trim() && !now, onSelect: () => void useAgain(note, desc) },
  ];
}

async function useAgain(note: Note, desc: string): Promise<void> {
  const text = skeleton(desc);
  const id = await useStore.getState().addNote({
    projectId: note.projectId, parentId: note.parentId, icon: note.icon, title: titleAgain(note.title), desc: text, ...(note.job ? { job: note.job } : {}),
  });
  if (id && blanksOf(text).length) asking.add(id);
}

/** What a page does for its reader, above its text. `md` is the text as it stands in the editor. */
export function JobBar({ note, notes, md, edit, doneShown, setDoneShown }: {
  note: Note; notes: Note[]; md: string | null; edit: Edit; doneShown: boolean; setDoneShown: (on: boolean) => void;
}) {
  const canWrite = useStore((s) => mayEdit(s, note.projectId, 'notes'));
  const job = note.job ?? '';
  const parent = notes.find((n) => n.id === note.parentId);
  if (md === null) return null;
  if (canWrite && asking.has(note.id) && blanksOf(md).length) return <Blanks note={note} md={md} edit={edit} />;
  if (parent?.job === 'journal') return <Day note={note} notes={notes} journal={parent} md={md} edit={edit} canWrite={canWrite} />;
  if (!job) return canWrite ? <Offer note={note} notes={notes} md={md} edit={edit} /> : null;
  if (job === 'links') {
    // Links that are not entries, after an undo for example: ask again instead of calling the page empty.
    const loose = canWrite && !savedLinks(md).length && asLinkList(md) !== md;
    return loose ? <Offer note={note} notes={notes} md={md} edit={edit} given="links" /> : <Links md={md} edit={edit} />;
  }
  if (job === 'todo') return <Todo md={md} doneShown={doneShown} setDoneShown={setDoneShown} />;
  if (job === 'meeting') return canWrite ? <Meeting note={note} md={md} edit={edit} /> : null;
  if (job === 'journal') return <Journal note={note} notes={notes} />;
  return null;
}

/** One question at most, and only when the page looks like something. */
function Offer({ note, notes, md, edit, given }: { note: Note; notes: Note[]; md: string; edit: Edit; given?: PageJob }) {
  const empty = !md.trim();
  const habit = useMemo(() => (empty ? habitOf(notes, note.projectId) : null), [empty, notes, note.projectId]);
  const names = actionNames();
  const job = given ?? (empty ? habit : noticeJob(md, names));
  if (!job) return null;
  const actions = job === 'meeting' && !empty ? actionItems(md, names).length : 0;
  return (
    <div className="job-bar" role="status">
      <span>
        {JOB_ICONS[job]} {empty ? tx('jobs.another', jobName(job)) : actions ? txPlural('jobs.offerTasks', actions) : tx(`jobs.offer.${job}`)}
      </span>
      <button className="btn primary" onClick={() => (begin(note, job, edit), actions && void makeTasks(note, md, edit))}>{tx('jobs.yes')}</button>
      <button className="btn" onClick={() => begin(note, 'plain', null)}>{tx('jobs.no')}</button>
    </div>
  );
}

function Blanks({ note, md, edit }: { note: Note; md: string; edit: Edit }) {
  const [names] = useState(() => blanksOf(md));
  const [answers, setAnswers] = useState<Record<string, string>>(() => ({ [tx('jobs.date')]: today() }));
  const [, again] = useState(0);
  const close = (): void => {
    asking.delete(note.id);
    again((n) => n + 1);
  };
  return (
    <form
      className="job-bar job-blanks"
      onSubmit={(e) => {
        e.preventDefault();
        asking.delete(note.id);
        edit((now) => fillBlanks(now, answers));
        close();
      }}
    >
      {names.map((name, i) => (
        <label key={name}>
          {name}
          <input autoFocus={i === (names[0] === tx('jobs.date') ? 1 : 0)} value={answers[name] ?? ''} maxLength={300} onChange={(e) => setAnswers({ ...answers, [name]: e.target.value })} />
        </label>
      ))}
      <button className="btn primary">{tx('jobs.fillIn')}</button>
      <button type="button" className="btn" onClick={() => (close(), edit((now) => now.replace(/\s*$/, '\n')))}>{tx('jobs.skip')}</button>
    </form>
  );
}

function Links({ md, edit }: { md: string; edit: Edit }) {
  const links = savedLinks(md);
  const waiting = links.filter((l) => !l.opened);
  // Another one at each visit; it stays while the page is open.
  const [turn, setTurn] = useState(() => Math.floor(Math.random() * 1000));
  const one = waiting[turn % (waiting.length || 1)];
  if (!links.length) return <p className="job-bar muted">{JOB_ICONS.links} {tx('jobs.linksEmpty')}</p>;
  if (!one) return <p className="job-bar muted">{JOB_ICONS.links} {tx('jobs.allOpened')}</p>;
  return (
    <div className="job-bar">
      <span className="job-one">
        {JOB_ICONS.links} {txPlural('jobs.notOpened', waiting.length)}{' '}
        <a href={one.url} target="_blank" rel="noopener noreferrer" onClick={() => edit((now) => tickLink(now, one.url))} onAuxClick={(e) => e.button === 1 && edit((now) => tickLink(now, one.url))}>
          {one.title || one.url.replace(/^https?:\/\/(?:www\.)?/i, '')}
        </a>
      </span>
      {waiting.length > 1 && <button className="btn" onClick={() => setTurn(turn + 1)}>{tx('jobs.anotherOne')}</button>}
    </div>
  );
}

function Todo({ md, doneShown, setDoneShown }: { md: string; doneShown: boolean; setDoneShown: (on: boolean) => void }) {
  const { done, all } = checkedOf(md);
  if (!all) return null;
  return (
    <div className="job-bar">
      <progress max={all} value={done} aria-label={tx('jobs.doneOf', done, all)} />
      <span>{tx('jobs.doneOf', done, all)}</span>
      {done > 0 && (
        <button className="btn" aria-pressed={doneShown} onClick={() => setDoneShown(!doneShown)}>
          {doneShown ? tx('jobs.hideDone') : tx('jobs.showDone')}
        </button>
      )}
    </div>
  );
}

/** Each open action item becomes a task, and its number takes the place of the words. */
async function makeTasks(note: Note, md: string, edit: Edit): Promise<void> {
  const s = useStore.getState();
  const names = actionNames();
  const items = actionItems(md, names);
  const made: { item: string; id: string | null }[] = [];
  for (const item of items) made.push({ item, id: await s.addTask({ projectId: note.projectId, title: titleOf(item) }) });
  let linked = 0;
  for (const { item, id } of made) {
    const task = await s.numbered(id);
    if (!task) continue;
    edit((now) => asTask(now, item, task.ref, names));
    linked++;
  }
  // Without a connection a task has no number yet; it is there all the same.
  s.say(linked === items.length ? txPlural('jobs.tasksMade', items.length) : tx('jobs.tasksWithoutNumber'));
}

function Meeting({ note, md, edit }: { note: Note; md: string; edit: Edit }) {
  const [busy, setBusy] = useState(false);
  const mayTask = useStore((s) => mayEdit(s, note.projectId));
  const n = actionItems(md, actionNames()).length;
  if (!n || !mayTask) return null;
  return (
    <div className="job-bar">
      <span>{JOB_ICONS.meeting} {txPlural('jobs.actionsOpen', n)}</span>
      <button
        className="btn primary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void makeTasks(note, md, edit).finally(() => setBusy(false));
        }}
      >
        {tx('jobs.makeTasks')}
      </button>
    </div>
  );
}

function Journal({ note, notes }: { note: Note; notes: Note[] }) {
  const canAdd = useStore((s) => mayEdit(s, note.projectId));
  const { today: page, left } = journalOf(notes, note.id);
  const open = (): void => {
    const s = useStore.getState();
    if (page) withTransition(() => s.reveal(page.id));
    else void s.addNote({ projectId: note.projectId, parentId: note.id, title: dayTitle(), icon: '🗓️' });
  };
  if (!page && !canAdd) return null;
  return (
    <div className="job-bar">
      <span>{JOB_ICONS.journal} {left.length ? txPlural('jobs.leftOpen', left.length) : today()}</span>
      <button className="btn primary" onClick={open}>{page ? tx('jobs.openToday') : tx('jobs.startToday')}</button>
    </div>
  );
}

/** A page of a journal: what was left open on the day before it. */
function Day({ note, notes, journal, md, edit, canWrite }: { note: Note; notes: Note[]; journal: Note; md: string; edit: Edit; canWrite: boolean }) {
  const here = checkedOf(md);
  const left = note.title === dayTitle() ? journalOf(notes, journal.id).left.filter((t) => !here.open.includes(t) && !md.includes(`[x] ${t}`)) : [];
  if (!left.length || !canWrite) return null;
  return (
    <div className="job-bar">
      <span>{JOB_ICONS.journal} {txPlural('jobs.leftOpen', left.length)}</span>
      <button className="btn primary" onClick={() => edit((now) => addTodos(now, left))}>{tx('jobs.bringOver')}</button>
    </div>
  );
}

const DONE_KEY = 'tasker.jobs.doneShown';

/** Whether done entries of to-do lists show; the same for all of them, on this device. */
export function useDoneShown(): [boolean, (on: boolean) => void] {
  const [on, set] = useState(() => localStorage.getItem(DONE_KEY) === '1');
  useEffect(() => localStorage.setItem(DONE_KEY, on ? '1' : '0'), [on]);
  return [on, set];
}

/** How much waits in a page, for the lists of pages. */
export const waitingIn = (note: Note): string | null => {
  if (note.job === 'links') {
    const n = savedLinks(note.desc).filter((l) => !l.opened).length;
    return n ? txPlural('jobs.notOpened', n) : null;
  }
  if (note.job !== 'todo') return null;
  const n = checkedOf(note.desc).open.length;
  return n ? txPlural('jobs.stillOpen', n) : null;
};
