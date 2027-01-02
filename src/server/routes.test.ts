/**
 * Prüft die Routen selbst. Die erste Fassung hatte die Objektrouten direkt
 * unter `/:kind` und damit `/move`, `/trash` und `/settings` verschluckt;
 * seitdem liegen sie unter `/kind/<typ>` und können sich nicht mehr
 * überschneiden.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Hono } from 'hono';
import type { Envelope } from '../shared/events.js';
import { CLIENT_HEADER } from '../shared/events.js';
import type { Data } from '../shared/model.js';
import { milestoneStats } from '../shared/progress.js';
import { Workspace } from '../shared/workspace.js';
import type { User } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { dataRoutes } from './routes.js';
import { addUser, signedIn } from './testing.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-routes-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

let app: Hono;
let anna: User;
let bus: EventBus;
let seen: Envelope[];
let n = 0;

beforeEach(() => {
  const ctx = createDbCtx(join(dir, `r${n++}.db`));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  bus = new EventBus();
  seen = [];
  bus.subscribe((e) => seen.push(e));
  anna = addUser(ctx);
  app = signedIn(anna, dataRoutes(ctx, bus));
});

const send = async (method: string, path: string, body?: unknown, client?: string) => {
  const res = await app.request(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: {
      'content-type': 'application/json',
      ...(client ? { [CLIENT_HEADER]: client } : {}),
    },
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as never };
};

const mk = async (kind: string, input: unknown) => (await send('POST', `/kind/${kind}`, input)).body as { id: string; version: number };

describe('Routen', () => {
  it('der Änderungs-Strom endet von selbst und bittet um schnellen Neuversuch', async () => {
    // Railway bricht eine Anfrage nach 15 Minuten hart ab – der Server muss vorher selbst schließen.
    const short = signedIn(anna, dataRoutes(opened[opened.length - 1] as DbCtx, bus, { streamMs: 150 }));
    const started = Date.now();
    const res = await short.request('/events');
    assert.equal(res.headers.get('content-type'), 'text/event-stream');
    const body = await res.text();
    assert.ok(Date.now() - started < 5000, 'der Strom ist zu Ende');
    assert.match(body, /^event: ready\ndata: 1\nretry: 3000\n\n/);
    assert.match(body, /event: renew\ndata: \nretry: 250\n\n$/);
    assert.doesNotMatch(body, /ping/);
  });

  it('eine hereingereichte Aufgabe landet im Backlog – mehr lässt sich nicht bestimmen', async () => {
    const p = await mk('project', { name: 'P' });
    const m = await mk('milestone', { projectId: p.id, title: 'M' });

    const made = await send('POST', '/intake/task', { projectId: p.id, title: 'Keine Hose', desc: 'Am Modell', prio: 1 });
    assert.equal(made.status, 201);
    const t = made.body as Record<string, unknown>;
    assert.deepEqual(
      [t['title'], t['desc'], t['prio'], t['status'], t['parentId'], t['milestoneId'], t['groupId'], t['doc']],
      ['Keine Hose', 'Am Modell', 1, 'open', null, null, null, false],
    );
    assert.deepEqual(t['tags'], ['ai-created']);
    assert.equal(typeof t['ref'], 'number');
    // Andere Tabs erfahren davon wie von jeder neuen Aufgabe.
    assert.deepEqual(
      seen.filter((e) => e.event.type === 'upsert' && e.event.kind === 'task').length,
      1,
    );

    // Ort, Status und Labels bestimmt der Server – wer sie mitschickt, wird abgewiesen.
    // Nur eine Unteraufgabe darf man bestellen (`parentId`, siehe addons.test.ts).
    for (const extra of [{ milestoneId: m.id }, { status: 'done' }, { tags: ['x'] }, { groupId: m.id }, { status: 'ready' }]) {
      const res = await send('POST', '/intake/task', { projectId: p.id, title: 'X', ...extra });
      assert.equal(res.status, 400, JSON.stringify(extra));
    }
    assert.equal((await send('POST', '/intake/task', { projectId: p.id })).status, 400);
    assert.equal((await send('POST', '/intake/task', { projectId: p.id, title: '' })).status, 400);
    assert.equal((await send('POST', '/intake/task', { projectId: 'gibtsnicht', title: 'X' })).status, 400);
  });

  it('ein Release bringt seine archivierten Milestones mit – abgeleitet, nicht änderbar', async () => {
    const p = await mk('project', { name: 'P' });
    const r = await mk('release', { projectId: p.id, name: '0.6.0' });
    const base = await mk('milestone', { projectId: p.id, title: 'Grundlage' });
    const done = await mk('milestone', { projectId: p.id, title: 'Remake', releaseId: r.id });
    const live = await mk('milestone', { projectId: p.id, title: 'Quests', releaseId: r.id });
    // Remake wartet auf Grundlage – die zählt damit über die Abhängigkeit mit.
    await send('PATCH', `/kind/milestone/${done.id}`, { version: 1, changes: { deps: [base.id] } });

    // Gezählt wie in der App: offen Archiviertes fällt heraus, Erledigtes zählt.
    const a = await mk('task', { projectId: p.id, milestoneId: done.id, title: 'A', status: 'done' });
    await mk('task', { projectId: p.id, milestoneId: done.id, title: 'B' });
    const c = await mk('task', { projectId: p.id, milestoneId: done.id, title: 'C' });
    await mk('task', { projectId: p.id, parentId: c.id, title: 'C1', status: 'done' });
    await mk('task', { projectId: p.id, parentId: c.id, title: 'C2' });
    const gone = await mk('task', { projectId: p.id, milestoneId: done.id, title: 'verworfen' });
    await send('POST', `/kind/task/${gone.id}/archive`);
    void a;

    type Boot = { releases: { id: string; archivedMilestones: Record<string, unknown>[] }[] };
    const members = async () =>
      ((await send('GET', '/bootstrap')).body as Boot).releases.find((x) => x.id === r.id)?.archivedMilestones;
    assert.deepEqual(await members(), []);

    await send('POST', `/kind/milestone/${done.id}/archive`);
    await send('POST', `/kind/milestone/${base.id}/archive`);
    const got = await members();
    assert.deepEqual(
      got?.map((m) => [m['title'], m['done'], m['total'], m['inherited'], m['deps'], m['dependents']]),
      [
        ['Grundlage', 0, 0, true, [], [done.id]],
        ['Remake', 2, 4, false, [base.id], []],
      ],
    );
    assert.deepEqual(Object.keys(got?.[0] ?? {}).sort(), ['dependents', 'deps', 'done', 'endDate', 'id', 'inherited', 'ref', 'startDate', 'title', 'total']);

    // Wartet ein aktiver Milestone auf einen archivierten, ändert sich die Liste
    // mit – die anderen Fenster laden deshalb neu, statt nur ihn zu ersetzen.
    seen = [];
    await send('PATCH', `/kind/milestone/${live.id}`, { version: 1, changes: { deps: [done.id] } });
    assert.deepEqual(seen.map((e) => e.event.type), ['reload']);
    assert.deepEqual((await members())?.find((m) => m['id'] === done.id)?.['dependents'], [live.id]);
    // Eine Änderung ohne Folgen dafür bleibt ein einfaches Ersetzen.
    seen = [];
    await send('PATCH', `/kind/milestone/${live.id}`, { version: 2, changes: { title: 'Quests!' } });
    assert.deepEqual(seen.map((e) => e.event.type), ['upsert']);

    // Am Release geändert, kommt es mit der Liste zurück – sie selbst lässt sich nicht setzen.
    seen = [];
    const changed = await send('PATCH', `/kind/release/${r.id}`, {
      version: 1,
      changes: { title: 'Quests And Models', archivedMilestones: [] },
    });
    assert.equal(changed.status, 200);
    assert.equal(((changed.body as Boot['releases'][number]).archivedMilestones).length, 2);
    const ev = seen[0]?.event as { type: string; object?: { archivedMilestones?: unknown[] } };
    assert.equal(ev.type, 'upsert');
    assert.equal(ev.object?.archivedMilestones?.length, 2);

    // Zurückgeholt ist er wieder aktiv und steht nicht mehr in der Liste.
    await send('POST', `/kind/milestone/${done.id}/restore`);
    assert.deepEqual((await members())?.map((m) => m['title']), ['Grundlage']);
  });

  it('feste Pfade und Objektrouten überschneiden sich nicht', async () => {
    const p = await mk('project', { name: 'P' });
    const a = await mk('task', { projectId: p.id, title: 'A' });
    const b = await mk('task', { projectId: p.id, title: 'B' });

    const moved = await send('POST', '/move', { id: b.id, version: b.version, parentId: a.id });
    assert.equal(moved.status, 200, 'POST /move darf nicht als Typ „move“ gelesen werden');
    assert.equal((moved.body as { parentId: string }).parentId, a.id);

    assert.equal((await send('GET', '/settings')).status, 200);
    assert.equal((await send('GET', '/trash')).status, 200);

    // Ohne Präfix gibt es keine Objektroute mehr – und mit Präfix kein Gedränge.
    assert.equal((await send('POST', '/task', { projectId: p.id })).status, 404);
    assert.equal((await send('POST', '/kind/move', {})).status, 404, 'kein Typ namens „move“');
  });

  it('legt an, ändert und meldet Konflikte', async () => {
    const p = await mk('project', { name: 'P' });
    const created = await send('POST', '/kind/task', { projectId: p.id, title: 'A' });
    assert.equal(created.status, 201);

    const t = created.body as { id: string; version: number };
    assert.equal((await send('PATCH', `/kind/task/${t.id}`, { version: 1, changes: { prio: 2 } })).status, 200);

    const stale = await send('PATCH', `/kind/task/${t.id}`, { version: 1, changes: { prio: 3 } });
    assert.equal(stale.status, 409);
    assert.equal((stale.body as { current: { prio: number } }).current.prio, 2);

    const bad = await send('PATCH', `/kind/task/${t.id}`, { version: 2, changes: { prio: 7 } });
    assert.equal(bad.status, 400);
    assert.equal((await send('PATCH', '/kind/task/weg', { version: 1, changes: {} })).status, 404);
  });

  it('meldet jede Änderung an Bildern und Ordnern', async () => {
    const p = await mk('project', { name: 'P' });
    seen = [];
    const folder = (await send('POST', '/bildordner', { projectId: p.id, name: 'Neu' })).body as { id: string };
    await send('PATCH', `/bildordner/${folder.id}`, { name: 'Anders' });
    await send('DELETE', `/bildordner/${folder.id}`);
    assert.deepEqual(seen.map((e) => e.event.type), ['reload', 'reload', 'reload']);
  });

  it('Papierkorb: auflisten, wiederherstellen, endgültig löschen', async () => {
    const p = await mk('project', { name: 'P' });
    const t = await mk('task', { projectId: p.id, title: 'Weg damit' });
    await send('PATCH', `/kind/task/${t.id}`, { version: 1, changes: { tags: ['code'] } });
    await mk('task', { projectId: p.id, title: 'Kind', parentId: t.id });

    await send('DELETE', `/kind/task/${t.id}`);
    const list = (await send('GET', '/trash')).body as {
      entries: { id: string; title: string; taskCount: number }[];
    };
    assert.equal(list.entries.length, 1);
    assert.equal(list.entries[0]?.taskCount, 2);

    const back = await send('POST', `/trash/${list.entries[0]!.id}/restore`);
    assert.equal(back.status, 200);

    const boot = (await send('GET', '/bootstrap')).body as {
      tasks: { title: string; tags: string[] }[];
    };
    assert.equal(boot.tasks.length, 2, 'Eltern und Kind sind zurück');
    assert.deepEqual(boot.tasks.find((x) => x.title === 'Weg damit')?.tags, ['code']);
    assert.equal(((await send('GET', '/trash')).body as { entries: [] }).entries.length, 0);

    // Endgültig löschen
    const t2 = await mk('task', { projectId: p.id, title: 'Auch weg' });
    await send('DELETE', `/kind/task/${t2.id}`);
    const again = (await send('GET', '/trash')).body as { entries: { id: string }[] };
    assert.equal((await send('DELETE', `/trash/${again.entries[0]!.id}`)).status, 200);
    assert.equal(((await send('GET', '/trash')).body as { entries: [] }).entries.length, 0);
  });

  it('Einstellungen werden begrenzt und bleiben erhalten', async () => {
    const vorgabe = {
      velocity: 8,
      theme: 'system',
      font: 'jetbrains',
      imageMaxKb: 500,
      imageMaxEdge: 2560,
      designImageFolder: 'GDD',
      coverImageFolder: 'Cardimages',
      headingTitles: true,
    };
    assert.deepEqual((await send('GET', '/settings')).body, vorgabe);
    assert.deepEqual((await send('PATCH', '/settings', { headingTitles: false })).body, { ...vorgabe, headingTitles: false });
    await send('PATCH', '/settings', { headingTitles: true });
    const set = await send('PATCH', '/settings', { velocity: 12, theme: 'dark', font: 'plex' });
    assert.deepEqual(set.body, { ...vorgabe, velocity: 12, theme: 'dark', font: 'plex' });
    assert.equal((await send('PATCH', '/settings', { font: 'comic' })).status, 400);
    assert.equal((await send('PATCH', '/settings', { velocity: 9999 })).status, 400);
    assert.equal((await send('PATCH', '/settings', { imageMaxKb: 10 })).status, 400);
    const bild = await send('PATCH', '/settings', { imageMaxKb: 250, imageMaxEdge: 1920 });
    assert.deepEqual(bild.body, {
      ...vorgabe,
      velocity: 12,
      theme: 'dark',
      font: 'plex',
      imageMaxKb: 250,
      imageMaxEdge: 1920,
    });
    const ordner = await send('PATCH', '/settings', { designImageFolder: '  Designbuch ' });
    assert.equal((ordner.body as { designImageFolder: string }).designImageFolder, 'Designbuch');
    assert.equal((await send('PATCH', '/settings', { designImageFolder: '   ' })).status, 400);
    const titel = await send('PATCH', '/settings', { coverImageFolder: 'Karten' });
    assert.equal((titel.body as { coverImageFolder: string }).coverImageFolder, 'Karten');
  });

  it('schreibt nach jeder Änderung das Burnup-Protokoll fort', async () => {
    const p = await mk('project', { name: 'P' });
    const m = await mk('milestone', { projectId: p.id, title: 'M' });
    const a = await mk('task', { projectId: p.id, title: 'A', milestoneId: m.id });
    await mk('task', { projectId: p.id, title: 'B', milestoneId: m.id });
    await send('PATCH', `/kind/task/${a.id}`, { version: a.version, changes: { status: 'done' } });

    const boot = (await send('GET', '/bootstrap')).body as {
      milestoneLog: Record<string, { at: string; s: number; dn: number }[]>;
    };
    const log = boot.milestoneLog[m.id] ?? [];
    // Je Änderung ein Eintrag mit UTC-Zeitpunkt; die Tage bildet erst der Client.
    // (Zwei Änderungen in derselben Millisekunde teilen sich einen Eintrag – der letzte Stand gilt.)
    assert.deepEqual(log[0] && [log[0].s, log[0].dn], [0, 0]);
    assert.deepEqual(log.at(-1) && [log.at(-1)!.s, log.at(-1)!.dn], [2, 1]);
    assert.ok(log.length >= 3);
    assert.ok(log.every((e) => e.at.endsWith('Z')));
  });

  it('counts for the burnup log what the clients count, at every depth and with archived tasks', async () => {
    const p = await mk('project', { name: 'P' });
    const m = await mk('milestone', { projectId: p.id, title: 'M' });
    const gone = await mk('milestone', { projectId: p.id, title: 'Archived' });
    const task = (title: string, at: object, status = 'open') => mk('task', { projectId: p.id, title, status, ...at });
    const top = await task('Top', { milestoneId: m.id });
    const mid = await task('Mid', { parentId: top.id });
    await task('Leaf done', { parentId: mid.id }, 'done');
    await task('Leaf open', { parentId: mid.id });
    const branch = await task('Branch', { parentId: top.id });
    await task('Twig', { parentId: branch.id }, 'done');
    await send('POST', `/kind/task/${branch.id}/archive`);
    const dropped = await task('Dropped', { milestoneId: m.id });
    await task('Below dropped', { parentId: dropped.id });
    await send('POST', `/kind/task/${dropped.id}/archive`);
    await task('Loose', {});
    await task('In archived', { milestoneId: gone.id }, 'done');
    await send('POST', `/kind/milestone/${gone.id}/archive`);

    type Boot = Data & { milestoneLog: Record<string, { s: number; dn: number }[]> };
    const check = async (): Promise<void> => {
      const boot = (await send('GET', '/bootstrap')).body as unknown as Boot;
      const ws = new Workspace(boot);
      const { total, done } = milestoneStats(ws, ws.milestone(m.id)!);
      assert.deepEqual([total, done], [3, 2]);
      const last = boot.milestoneLog[m.id]?.at(-1);
      assert.deepEqual(last && [last.s, last.dn], [total, done]);
      assert.equal(boot.milestoneLog[gone.id], undefined);
    };
    await check();
    // Without a log it is made up from when the tasks were finished.
    (opened.at(-1) as DbCtx).sqlite.prepare('DELETE FROM milestone_log').run();
    await check();
  });

  it('archivierte erledigte Aufgaben bleiben im Burnup', async () => {
    const p = await mk('project', { name: 'P' });
    const m = await mk('milestone', { projectId: p.id, title: 'M' });
    const a = await mk('task', { projectId: p.id, title: 'A', milestoneId: m.id });
    const b = await mk('task', { projectId: p.id, title: 'B', milestoneId: m.id });
    await mk('task', { projectId: p.id, title: 'C', milestoneId: m.id });
    await send('PATCH', `/kind/task/${a.id}`, { version: a.version, changes: { status: 'done' } });
    await send('POST', `/kind/task/${a.id}/archive`);
    // Offen archiviert gilt als verworfen.
    await send('POST', `/kind/task/${b.id}/archive`);

    const boot = (await send('GET', '/bootstrap')).body as {
      tasks: { id: string }[];
      archivedTasks: { id: string }[];
      milestoneLog: Record<string, { s: number; dn: number }[]>;
    };
    const last = boot.milestoneLog[m.id]?.at(-1);
    assert.deepEqual(last && [last.s, last.dn], [2, 1]);
    // Archiviertes an aktivem Ort kommt getrennt vom aktiven Bestand mit.
    assert.deepEqual(boot.archivedTasks.map((t) => t.id).sort(), [a.id, b.id].sort());
    assert.ok(!boot.tasks.some((t) => t.id === a.id));

    // Zähler und Liste im Inspektor: 1/2 bleibt, das offen Archivierte fällt heraus.
    const ws = new Workspace(boot as unknown as Data);
    const ms = ws.milestone(m.id)!;
    assert.deepEqual([milestoneStats(ws, ms).done, milestoneStats(ws, ms).total], [1, 2]);
    assert.deepEqual(ws.msCounted(ms).map((t) => t.title), ['A', 'C']);
  });

  it('Zeichnungen: anlegen, speichern, umbenennen, löschen', async () => {
    const p = await mk('project', { name: 'P' });
    const t = await mk('task', { projectId: p.id, title: 'Mit Skizze' });

    const created = await send('POST', '/drawings', { taskId: t.id, name: 'Ablauf' });
    assert.equal(created.status, 201);
    const d = created.body as { id: string; version: number; name: string };

    // Das Startpaket nennt nur den Namen, nicht die Szene.
    const boot = (await send('GET', '/bootstrap')).body as {
      drawings: { id: string; name: string; scene?: unknown }[];
    };
    assert.deepEqual(
      boot.drawings.map((x) => [x.name, 'scene' in x]),
      [['Ablauf', false]],
    );

    const scene = { elements: [{ type: 'rectangle', id: 'a' }] };
    const saved = await send('PATCH', `/drawings/${d.id}`, { version: d.version, changes: { scene } });
    assert.equal(saved.status, 200);

    const list = (await send('GET', `/drawings?taskId=${t.id}`)).body as {
      drawings: { scene: { elements: unknown[] }; version: number }[];
    };
    assert.deepEqual(list.drawings[0]?.scene, scene);

    // Ein zweiter gleicher Name bekommt eine Nummer, damit Verweise eindeutig bleiben.
    const zwei = (await send('POST', '/drawings', { taskId: t.id, name: 'Ablauf' })).body as {
      name: string;
    };
    assert.equal(zwei.name, 'Ablauf 2');

    // Veraltete Version: dieselbe Behandlung wie überall.
    assert.equal(
      (await send('PATCH', `/drawings/${d.id}`, { version: d.version, changes: { name: 'X' } })).status,
      409,
    );

    assert.equal((await send('DELETE', `/drawings/${d.id}`)).status, 200);
    assert.equal((await send('DELETE', `/drawings/${d.id}`)).status, 404);
  });

  it('eine gelöschte Zeichnung verlässt die Beschreibung und kommt mit Rückgängig wieder', async () => {
    const p = await mk('project', { name: 'P' });
    const t = await mk('task', { projectId: p.id, title: 'Mit Skizze' });
    const d = (await send('POST', '/drawings', { taskId: t.id, name: 'Ablauf' })).body as {
      id: string;
      version: number;
    };
    const scene = { elements: [{ type: 'rectangle', id: 'a' }] };
    await send('PATCH', `/drawings/${d.id}`, { version: d.version, changes: { scene } });
    const desc = 'Vorher\n\n![[zeichnung:Ablauf]]\n\nNachher';
    const withDesc = (await send('PATCH', `/kind/task/${t.id}`, { version: 1, changes: { desc } })).body as {
      version: number;
    };
    assert.ok(withDesc.version);

    const del = await send('DELETE', `/drawings/${d.id}`);
    assert.equal(del.status, 200);
    const { undo } = del.body as { undo: unknown[] };

    const task = async () =>
      ((await send('GET', '/bootstrap')).body as { tasks: { id: string; desc: string }[] }).tasks.find(
        (x) => x.id === t.id,
      );
    assert.equal((await task())?.desc, 'Vorher\n\nNachher');
    // Im Papierkorb taucht sie nicht auf – sie liegt dort nur für die Rücknahme.
    assert.deepEqual((await send('GET', '/trash')).body, { entries: [], days: 30 });

    assert.equal((await send('POST', '/steps', { steps: undo })).status, 200);
    assert.equal((await task())?.desc, desc);
    const back = (await send('GET', `/drawings?taskId=${t.id}`)).body as {
      drawings: { id: string; name: string; scene: unknown }[];
    };
    assert.deepEqual(
      back.drawings.map((x) => [x.id, x.name, x.scene]),
      [[d.id, 'Ablauf', scene]],
    );
  });

  it('Zeichnungen an Milestones: anlegen, löschen samt Einbettung, mit dem Milestone in den Papierkorb', async () => {
    const p = await mk('project', { name: 'P' });
    const m = await mk('milestone', { projectId: p.id, title: 'M' });
    assert.equal((await send('POST', '/drawings', { name: 'X' })).status, 400, 'ohne Besitzer');
    assert.equal(
      (await send('POST', '/drawings', { taskId: m.id, milestoneId: m.id })).status,
      400,
      'nicht beides',
    );

    const d = (await send('POST', '/drawings', { milestoneId: m.id, name: 'Plan' })).body as {
      id: string;
      taskId: string | null;
      milestoneId: string;
    };
    assert.deepEqual([d.taskId, d.milestoneId], [null, m.id]);
    const list = (await send('GET', `/drawings?milestoneId=${m.id}`)).body as { drawings: { id: string }[] };
    assert.deepEqual(list.drawings.map((x) => x.id), [d.id]);

    // Löschen nimmt die Einbettung aus der Beschreibung des Milestones.
    await send('PATCH', `/kind/milestone/${m.id}`, { version: m.version, changes: { desc: '![[zeichnung:Plan]]' } });
    const del = (await send('DELETE', `/drawings/${d.id}`)).body as { undo: unknown[] };
    const ms = async () =>
      ((await send('GET', '/bootstrap')).body as { milestones: { id: string; desc: string }[] }).milestones.find(
        (x) => x.id === m.id,
      );
    assert.equal((await ms())?.desc, '');
    await send('POST', '/steps', { steps: del.undo });
    assert.equal((await ms())?.desc, '![[zeichnung:Plan]]');

    // Der gelöschte Milestone nimmt Zeichnung und Protokoll mit und bringt sie zurück.
    const { trashId } = (await send('DELETE', `/kind/milestone/${m.id}`)).body as { trashId: string };
    const boot = async () =>
      (await send('GET', '/bootstrap')).body as {
        drawings: { id: string }[];
        milestoneLog: Record<string, unknown[]>;
      };
    assert.equal((await boot()).drawings.length, 0);
    const entry = ((await send('GET', '/trash')).body as { entries: { drawingCount: number }[] }).entries[0];
    assert.equal(entry?.drawingCount, 1);
    await send('POST', `/trash/${trashId}/restore`);
    const after = await boot();
    assert.deepEqual(after.drawings.map((x) => x.id), [d.id]);
    assert.ok(after.milestoneLog[m.id]?.length);
  });

  it('meldet jede Änderung im Strom und nennt den schreibenden Tab', async () => {
    const p = await mk('project', { name: 'P' });
    seen.length = 0;

    const t = (await send('POST', '/kind/task', { projectId: p.id, title: 'A' }, 'tab-1')).body as {
      id: string;
      version: number;
    };
    await send('PATCH', `/kind/task/${t.id}`, { version: t.version, changes: { prio: 1 } }, 'tab-1');
    await send('POST', '/move', { id: t.id, version: t.version + 1, index: 0 }, 'tab-2');
    await send('PATCH', '/settings', { velocity: 11 });

    assert.deepEqual(
      seen.map((e) => [e.event.type, e.origin]),
      [
        ['upsert', 'tab-1'],
        ['upsert', 'tab-1'],
        // Verschieben rührt an Geschwistern: der andere Tab lädt neu.
        ['reload', 'tab-2'],
        ['settings', null],
      ],
    );

    const first = seen[0]?.event;
    assert.equal(first?.type === 'upsert' && (first.object as { title: string }).title, 'A');
  });

  it('gescheiterte Änderungen melden nichts', async () => {
    const p = await mk('project', { name: 'P' });
    const t = await mk('task', { projectId: p.id, title: 'A' });
    seen.length = 0;

    // Veraltete Version, unbekannte ID, ungültiger Wert – nichts davon ist passiert.
    await send('PATCH', `/kind/task/${t.id}`, { version: 99, changes: { prio: 1 } });
    await send('PATCH', '/kind/task/gibtsnicht', { version: 1, changes: { prio: 1 } });
    await send('PATCH', `/kind/task/${t.id}`, { version: 1, changes: { prio: 9 } });

    assert.deepEqual(seen, []);
  });

  it('das Archiv eines Projekts enthält auch das seiner Unterprojekte', async () => {
    const p = await mk('project', { name: 'P' });
    const sub = await mk('project', { name: 'Sub', parentId: p.id });
    const other = await mk('project', { name: 'Anderes' });
    for (const projectId of [p.id, sub.id, other.id]) {
      const t = await mk('task', { projectId, title: 'x' });
      await send('POST', `/kind/task/${t.id}/archive`);
    }
    const total = async (id: string): Promise<number> =>
      ((await send('GET', `/archive?projectId=${id}`)).body as { total: number }).total;
    assert.equal(await total(p.id), 2);
    assert.equal(await total(sub.id), 1);
  });

  it('Archiv wird gesondert geholt und ist durchsuchbar', async () => {
    const p = await mk('project', { name: 'P' });
    const a = await mk('task', { projectId: p.id, title: 'Engine auswählen' });
    const b = await mk('task', { projectId: p.id, title: 'Sound aufräumen' });
    await send('POST', `/kind/task/${a.id}/archive`);
    await send('POST', `/kind/task/${b.id}/archive`);

    assert.equal(((await send('GET', '/bootstrap')).body as { tasks: [] }).tasks.length, 0);
    assert.equal(((await send('GET', '/archive')).body as { total: number }).total, 2);
    const found = (await send('GET', '/archive?q=engine')).body as {
      total: number;
      entries: { title: string }[];
    };
    assert.equal(found.total, 1);
    assert.equal(found.entries[0]?.title, 'Engine auswählen');

    await send('POST', `/kind/task/${a.id}/restore`);
    assert.equal(((await send('GET', '/bootstrap')).body as { tasks: [] }).tasks.length, 1);
  });
});
