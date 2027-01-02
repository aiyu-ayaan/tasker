import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { stream, streamSSE } from 'hono/streaming';
import { aiBody, type AiLine } from '../shared/ai.js';
import { AiFailed, AiRefused, askAi } from './ai.js';
import { pictureAt, searchIcons } from './iconSearch.js';
import { previewOf } from './preview.js';
import { aiOn, aiState, takePrompt } from './aiLimits.js';
import {
  archiveQuery,
  bulkBody,
  codecksImportBody,
  codecksRefsBody,
  checklistBody,
  convertBody,
  convertMilestoneBody,
  createSchemas,
  drawingCreate,
  drawingPatch,
  encryptionBody,
  duplicateBody,
  folderCreate,
  folderPatch,
  folderSort,
  graphLayout,
  intakeTask,
  TOKEN_PATCH_FIELDS,
  refineBody,
  refineStatusBody,
  kindSchema,
  moveBody,
  movingBody,
  outlineBody,
  purgeBody,
  settingsBody,
  shareLinkBody,
  sharePersonBody,
  stepsBody,
  textsBody,
  patchBody,
  patchSchemas,
  type Kind,
} from '../shared/api.js';
import { PRESETS, agentAskBody } from '../shared/agents.js';
import { CLIENT_HEADER, type ChangeEvent, type Envelope } from '../shared/events.js';
import type { Task } from '../shared/model.js';
import { loadLogs, logScopes } from './burnup.js';
import { convertCodecksRefs, importCodecks } from './codecks.js';
import { agentOf, claim, guard, heard, isOwner, ownedBy, peopleOn, projectRole, readable, touchedBy, userOf, viewerOf, type Viewer } from './access.js';
import { accessOfAgent, ask, capsFor, claimForAgent, seen, settingsLink, type Agent } from './agents.js';
import { accessInfo, addPerson, fileOf, openFile, peopleIn, removePerson, setLink, shareInfo, unshare, fileProjects } from './shares.js';
import type { DbCtx } from './db.js';
import { dwellFor } from './dwell.js';
import { canvasBody } from '../shared/canvas.js';
import { changeCanvas, loadCanvas } from './canvas.js';
import { drawable, renderDrawing } from './drawingImage.js';
import { createDrawing, drawingPreview, loadDrawings, patchDrawing, removeDrawing } from './drawings.js';
import { AddonHub, type HubTimes } from './addons.js';
import { appEvents, type Audience, type EventBus } from './events.js';
import { fileIdIn, MAX_FILE_MB, putFile, replaceFile, serveFile } from './files.js';
import type { Filter, Hold, Live } from './live.js';
import {
  addFolder,
  deleteFolder,
  getFolder,
  getImage,
  hashOf,
  imageBytes,
  kickSync,
  listFolders,
  listImages,
  moveFolder,
  moveImages,
  NoProject,
  replaceImage,
  putImage,
  renameFolder,
  trashImage,
  untrashImage,
  usage,
} from './images.js';
import { isIdOf, newId } from './ids.js';
import { forgetAnswers, onlyOnce } from './answers.js';
import { changesSince, flattenSections, sectionLog, setOutline } from './design.js';
import {
  Conflict,
  NotFound,
  applySteps,
  archive,
  bulk,
  checklistToSubtasks,
  convertToMilestone,
  convertToTask,
  create,
  duplicate,
  archivedSignature,
  projectOf,
  inBootstrap,
  loadArchive,
  loadBootstrap,
  loadChangelog,
  move,
  patch,
  remove,
  restore,
  restoreTrash,
  loadTrash,
  purgeTrash,
  TRASH_DAYS,
  textOf,
  idTaken,
  PREFIX,
} from './repo.js';
import { getGraph, getSettings, putGraph, putSettings, SERVER_SETTINGS } from './settings.js';
import { checkBytes, checkReplacement, strayFiles } from './sealedFiles.js';
import { checkSealed, isSealed, keysOf } from './sealing.js';
import { liveIds, marksFor, MOVING, setSealed, storedTexts, withTexts, type Moving } from './texts.js';
import { endSignature } from './enddates.js';
import { stampSignature } from './sidequests.js';
import { sizeOf } from './imageSize.js';
import { tx } from '../shared/i18n/index.js';
import { bytesSealedFor } from '../shared/sealed.js';
import { z } from 'zod';

/**
 * Alle Datenrouten. Die Anmeldung liegt davor, siehe index.ts.
 *
 * Die Objektrouten liegen unter `/kind/<typ>`, damit sie sich mit festen Pfaden
 * wie `/move` oder `/trash` nicht überschneiden können. Sonst hinge die
 * Korrektheit an der Registrierungsreihenfolge und kippte beim nächsten
 * eingefügten Endpunkt.
 *
 * Jede erfolgreiche Änderung meldet sich anschließend im Änderungs-Strom
 * (`GET /events`), damit ein zweiter Tab nicht auf einem alten Stand sitzt.
 */
/** Das Label an hereingereichten Aufgaben – dasselbe wie über MCP (`mcp.ts`). */
const INTAKE_TAG = 'ai-created';

/** Längere Kante eines Zeichnungsbilds, wenn der Client keine nennt. */
const DRAWING_EDGE = 1600;

/** Up to so many characters the items of a canvas travel with the news of them. */
const CANVAS_EVENT = 100_000;

/** So long writing may pause while a client seals texts anew. */
const HOLD_MS = 60_000;
/** The same for all texts of a project. */
const HOLD_ALL_MS = 3 * 60_000;

/** Streams of people without an account, all together; each one holds a connection open. */
const MAX_GUEST_STREAMS = 1000;

/** Lebenszeichen im Änderungs-Strom, damit Proxys die Verbindung nicht schließen. */
const PING_MS = 25_000;
/** So lange hält ein Strom, dann beginnt der Browser einen neuen – unter Railways 15 Minuten. */
const STREAM_MS = 10 * 60_000;

export function dataRoutes(
  ctx: DbCtx,
  bus: EventBus = appEvents,
  /** Für Tests: wie lange ein Änderungs-Strom hält, und die Fristen für Editor-Addons. */
  o: { streamMs?: number; live?: Live; /** For tests: how the providers are asked. */ aiFetch?: typeof fetch | undefined } & HubTimes = {},
): Hono {
  const app = new Hono();
  const run = (...args: RunArgs) => runWith(ctx, ...args);
  const addons = new AddonHub(bus, o);
  /** For writes to pictures and their folders: others, and other devices, load them anew. */
  const imagesChanged = { event: () => ({ type: 'reload' as const, reason: tx('routes.imagesChanged') }) };
  let guestStreams = 0;
  const scopeOf = (c: Context): string[] => seen(ctx, agentOf(c), readable(ctx, userOf(c).id));
  /** What a list is taken from: the projects of the link `file`, else the person's own. A response: refused. */
  const viewScope = (c: Context) => {
    const file = c.req.query('file');
    const user = viewerOf(c);
    if (file && !agentOf(c)) {
      const scope = fileProjects(ctx, user, file);
      return scope.length ? scope : c.json({ error: tx('routes.notFound') }, 404);
    }
    return user ? scopeOf(c) : c.json({ error: tx('index.notSignedIn') }, 401);
  };
  /** The connected add-ons of the user's own projects. */
  const addonsFor = (userId: string, agent: Agent | null) => addons.list().filter((a) => isOwner(ctx, userId, a.projectId) && seen(ctx, agent, [a.projectId]).length);

  /** What of a change a listener gets, here and on the live server. */
  const agentHears = (e: ChangeEvent, to: Audience, agent: Agent): boolean => {
    if (e.type === 'agents' || e.type === 'dwell') return false;
    if ('user' in to || e.type === 'addons') return true;
    const object = e.type === 'upsert' ? (e.object as { id: string; projectId?: string }) : null;
    const about = object?.projectId ? [object.projectId] : object && e.type === 'upsert' && e.kind === 'project' ? [object.id] : to.projects;
    const open = seen(ctx, agent, about).length;
    return e.type === 'upsert' ? open === about.length : open > 0 || !about.length;
  };
  const filter = (viewer: Viewer, file: string | null, envelope: Envelope, to: Audience, agent: Agent | null = null): Envelope | null => {
    const e = heard(ctx, viewer, file, envelope.event, to);
    if (!e || (agent && !agentHears(e, to, agent))) return null;
    // Godot runs on the owner's computer and is only their business.
    if ((e.type === 'addons' || e.type === 'godot') && !(viewer && !file)) return null;
    if (e.type === 'godot' && 'projects' in to && !to.projects.some((id) => isOwner(ctx, viewer!.id, id))) return null;
    return { ...envelope, event: e.type === 'addons' ? { ...e, addons: addonsFor(viewer!.id, agent) } : e };
  };
  if (o.live) o.live.filter = (viewer, file, envelope, to) => filter(viewer, file, envelope, to);
  const live = !!o.live;

  app.use('*', guard(ctx) as MiddlewareHandler);
  app.use('*', onlyOnce(ctx));

  /* Moving between projects with different keys: the client gets the texts, and brings them along sealed for the other project. */

  const holds = new Map<string, Hold>();
  const letGo = (key: string | null, forget: boolean, more?: string[]): void => {
    if (!key) return;
    holds.get(key)?.release(forget, more);
    holds.delete(key);
  };

  app.post('/texts', async (c) => {
    const body = textsBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const { ids, to } = body.data;
    let key: string | null = null;
    if (o.live) {
      const before = storedTexts(ctx, ids);
      const ms = before.some((t) => t.kind === 'project') ? HOLD_ALL_MS : HOLD_MS;
      const hold = await o.live.hold(liveIds(before), ms);
      if (!hold.ok()) {
        hold.release(false);
        return c.json({ error: tx('sealing.stillWritten') }, 409);
      }
      key = newId('h');
      holds.set(key, hold);
      setTimeout(letGo, ms, key, false).unref();
    }
    const texts = storedTexts(ctx, ids);
    return c.json({ hold: key, texts, marks: marksFor(ctx, texts, to) });
  });

  app.put('/encryption/:projectId', async (c) => {
    const body = encryptionBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const { hold, key, texts } = body.data;
    if (o.live && !(hold && holds.get(hold)?.ok())) {
      letGo(hold, false);
      return c.json({ error: tx('sealing.changedMeanwhile') }, 409);
    }
    let trashed: string[] = [];
    const answer = run(
      c,
      bus,
      () => {
        trashed = setSealed(ctx, c.req.param('projectId'), key, texts);
        if (key) forgetAnswers(ctx);
        return { ok: true };
      },
      { event: () => ({ type: 'reload', reason: tx(key ? 'routes.encrypted' : 'routes.decrypted') }) },
    );
    letGo(hold, answer.ok, trashed);
    if (answer.ok && key) {
      // The readable texts must not stay behind in pages the database no longer uses.
      try {
        ctx.sqlite.exec('VACUUM');
        ctx.sqlite.pragma('wal_checkpoint(TRUNCATE)');
      } catch (e) {
        console.error('Encrypted, but old pages of the database could not be cleaned:', e);
      }
    }
    return answer;
  });

  app.use('*', async (c, next) => {
    const raw = c.req.method === 'POST' || c.req.method === 'PATCH' ? (c.req.header('content-type')?.includes('json') ? await json(c) : null) : null;
    if (!raw || typeof raw !== 'object' || !('moving' in raw)) return next();
    const body = movingBody.safeParse(raw.moving);
    if (!body.success) return fail(c, body.error);
    const { hold, ...moving } = body.data;
    if (o.live && !(hold && holds.get(hold)?.ok())) {
      letGo(hold, false);
      return c.json({ error: tx('sealing.changedMeanwhile') }, 409);
    }
    (c.set as (key: string, value: Moving) => void)(MOVING, moving);
    let done = false;
    try {
      await next();
      done = c.res.ok;
    } finally {
      letGo(hold, done);
    }
  });

  /* ------------------------------------------------------------- Lesen */

  // Das Burnup-Protokoll kommt mit; ein neuer Tag bekommt dabei seinen Eintrag.
  app.get('/bootstrap', (c) => {
    logScopes(ctx);
    const viaToken = (c.get as (key: string) => unknown)('viaToken') === true;
    const file = c.req.query('file');
    if (file && !viaToken) {
      const user = viewerOf(c);
      const boot = openFile(ctx, user, file);
      if (!boot) return c.json({ error: tx('routes.notFound') }, 404);
      const isProject = fileOf(ctx, file)?.kind === 'project';
      return c.json({ ...boot, milestoneLog: isProject ? loadLogs(ctx, boot.projects.map((p) => p.id)) : {}, addons: [], live, keys: keysOf(ctx, boot.projects.map((p) => p.id)), ai: user ? aiState(ctx, user.id) : null });
    }
    const scope = scopeOf(c);
    const boot = loadBootstrap(ctx, scope);
    // Säulen, Glossar und Kataloge des Designbuchs sowie die Notizen sind per Token nicht freigegeben.
    const shown = viaToken ? { ...boot, pillars: [], terms: [], catalogs: [], notes: [], sectionArchived: [] } : boot;
    const agent = agentOf(c);
    const info = accessInfo(ctx, userOf(c).id, boot.projects);
    // An agent learns nothing of what else its person shares or was given.
    if (agent) Object.assign(info, { sharedNotes: [], shared: info.shared.filter((id) => scope.includes(id)) });
    return c.json({ ...shown, ...info, milestoneLog: loadLogs(ctx, scope), addons: addonsFor(userOf(c).id, agent), live, strays: viaToken ? [] : strayFiles(ctx, scope), keys: viaToken ? {} : keysOf(ctx, scope), ai: viaToken ? null : aiState(ctx, userOf(c).id), dwell: viaToken ? null : dwellFor(ctx, userOf(c).id) });
  });

  app.get('/archive', (c) => {
    const q = archiveQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: tx('routes.invalidQuery') }, 400);
    const scope = viewScope(c);
    return Array.isArray(scope) ? c.json(loadArchive(ctx, scope, q.data)) : scope;
  });

  // Milestones und Aufgaben eines Releases samt Archiviertem – daraus baut der Client das Changelog.
  app.get('/changelog/:releaseId', (c) => run(c, bus, () => loadChangelog(ctx, c.req.param('releaseId'))));

  app.get('/trash', (c) => c.json({ entries: loadTrash(ctx, seen(ctx, agentOf(c), ownedBy(ctx, userOf(c).id))), days: TRASH_DAYS }));

  app.get('/settings', (c) => c.json(getSettings(ctx, userOf(c).id)));

  /* --------------------------------------------- What an agent may do */

  app.get('/agent/access', (c) => {
    const agent = agentOf(c);
    return agent ? c.json(accessOfAgent(ctx, agent, userOf(c).id)) : c.json({ error: tx('routes.notFound') }, 404);
  });

  app.post('/agent/requests', async (c) => {
    const agent = agentOf(c);
    if (!agent) return c.json({ error: tx('routes.notFound') }, 404);
    const body = agentAskBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const { project, access, createProjects, reason } = body.data;
    if (!project && !createProjects) return c.json({ error: tx('agents.nameTheProject') }, 400);
    const asked = ask(ctx, agent, { project, caps: PRESETS[access], createProjects, reason });
    if (!asked) return c.json({ error: tx('agents.tooMany', settingsLink(agent)) }, 429);
    if (asked.isNew) bus.publish({ type: 'agents' }, null, { user: userOf(c).id });
    const { id, state } = asked.request;
    return c.json({ id, state, tellThePerson: tx(state === 'denied' ? 'agents.askedDenied' : 'agents.asked', settingsLink(agent)) }, asked.isNew ? 201 : 200);
  });

  /* ------------------------------------------------------------------- AI */

  app.post('/ai', async (c) => {
    if (!aiOn(ctx)) return c.json({ error: tx('routes.notFound') }, 404);
    const body = aiBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const [project] = touchedBy(c);
    if (!project) return c.json({ error: tx('routes.notFound') }, 404);
    if (isSealed(ctx, project)) return c.json({ error: tx('ai.notEncrypted') }, 409);
    const taken = takePrompt(ctx, userOf(c).id);
    if (!taken) return c.json({ error: tx('ai.nothingLeft') }, 429);
    const gone = new AbortController();
    c.req.raw.signal.addEventListener('abort', () => gone.abort(), { once: true });
    let pieces: Awaited<ReturnType<typeof askAi>>;
    try {
      pieces = await askAi(ctx, { ...body.data, where: textOf(ctx, body.data.id) ?? undefined }, gone.signal, { fetch: o.aiFetch, user: userOf(c).id });
    } catch (e) {
      // Whoever left before the first word has used the prompt all the same.
      if (gone.signal.aborted) return c.body(null, 408);
      taken.giveBack();
      if (e instanceof AiRefused) return c.json({ error: tx('ai.refused') }, 422);
      if (e instanceof AiFailed) return c.json({ error: tx('ai.failed') }, 502);
      throw e;
    }
    c.header('content-type', 'application/x-ndjson; charset=utf-8');
    c.header('cache-control', 'no-store');
    // nginx would hold the words back until there are many.
    c.header('x-accel-buffering', 'no');
    c.header('x-ai-left', taken.left === null ? '' : String(taken.left));
    return stream(c, async (out) => {
      out.onAbort(() => gone.abort());
      const line = (l: AiLine) => out.write(`${JSON.stringify(l)}\n`);
      try {
        for await (const p of pieces) await line(p);
      } catch {
        if (!gone.signal.aborted) await line({ error: tx('ai.brokeOff') });
      }
    });
  });

  /* ------------------------------------------------- What is behind a link */

  let looking = 0;
  app.get('/preview', async (c) => {
    const url = c.req.query('url') ?? '';
    if (!url || url.length > 2000) return c.json({ error: tx('index.invalidRequest') }, 400);
    // The server is no tool to flood others with; the next hover asks again.
    if (looking >= 8) return c.json({ error: tx('index.invalidRequest') }, 429);
    looking++;
    try {
      const preview = await previewOf(url);
      c.header('cache-control', `private, max-age=${preview ? 86_400 : 600}`);
      return c.json({ preview });
    } finally {
      looking--;
    }
  });

  /* ---------------------------------------------- Icons from elsewhere */

  let fetching = 0;
  const limited = async <T>(c: Context, what: () => Promise<T>): Promise<T | Response> => {
    if (fetching >= 8) return c.json({ error: tx('index.invalidRequest') }, 429);
    fetching++;
    try {
      return await what();
    } finally {
      fetching--;
    }
  };
  app.get('/icons', async (c) => {
    const q = c.req.query('q')?.trim() ?? '';
    if (!q || q.length > 100) return c.json({ error: tx('index.invalidRequest') }, 400);
    return limited(c, async () => {
      // Without a word about it the colourful ones.
      const icons = await searchIcons(q, c.req.query('colorful') !== '0');
      return icons ? c.json({ icons }) : c.json({ error: tx('routes.noImageReceived') }, 502);
    });
  });
  /** The bytes behind an address, for the client to make a picture of. Never shown from here: it may be an SVG with scripts. */
  app.get('/picture', async (c) => {
    const url = c.req.query('url') ?? '';
    if (!url || url.length > 2000) return c.json({ error: tx('index.invalidRequest') }, 400);
    return limited(c, async () => {
      const found = await pictureAt(url);
      if (!found) return c.json({ error: tx('routes.noImageReceived') }, 404);
      c.header('content-type', found.type);
      c.header('content-disposition', 'attachment');
      c.header('content-security-policy', "default-src 'none'; sandbox");
      c.header('x-content-type-options', 'nosniff');
      return c.body(new Uint8Array(found.bytes));
    });
  });

  app.get('/graph/:id', (c) => c.json(getGraph(ctx, c.req.param('id'))));

  app.get('/drawings', (c) => {
    const taskId = c.req.query('taskId');
    const milestoneId = c.req.query('milestoneId');
    if (!taskId === !milestoneId) return c.json({ error: tx('routes.specifyTaskidOrMilestoneid') }, 400);
    const owner = taskId
      ? ({ kind: 'task', id: taskId } as const)
      : ({ kind: 'milestone', id: milestoneId as string } as const);
    return c.json({ drawings: loadDrawings(ctx, owner) });
  });

  /**
   * Eine Zeichnung als PNG, für Clients ohne Excalidraw (das Godot-Addon).
   * Gefunden wird sie wie im Text: über den Besitzer und den Namen aus
   * `![[zeichnung:Name]]`. Das PNG entsteht bei jedem Abruf aus dem SVG, das
   * die Web-App beim Speichern hinterlegt hat – am ETag (er trägt die Version)
   * erkennt der Client, ob seins noch gilt, und bekommt dann 304.
   *
   * 204 heißt: zu dieser Zeichnung gibt es kein Bild. Sie ist leer, oder sie
   * wurde seit dem letzten Ändern nicht in der Web-App gespeichert.
   *
   * Eigener Pfad statt `/drawings/bild`, damit er sich mit `/drawings/:id`
   * nicht überschneidet.
   */
  app.get('/zeichnungsbild', async (c) => {
    const taskId = c.req.query('taskId');
    const milestoneId = c.req.query('milestoneId');
    const name = c.req.query('name');
    if (!taskId === !milestoneId || !name) {
      return c.json({ error: tx('routes.specifyTaskidOrMilestoneidAnd') }, 400);
    }
    const owner = taskId
      ? ({ kind: 'task', id: taskId } as const)
      : ({ kind: 'milestone', id: milestoneId as string } as const);
    const drawing = drawingPreview(ctx, owner, name);
    if (!drawing) return c.json({ error: tx('routes.notFound') }, 404);

    const dark = c.req.query('thema') === 'dunkel';
    const wanted = Number(c.req.query('kante') ?? DRAWING_EDGE);
    const maxEdge = Number.isFinite(wanted) ? Math.min(4000, Math.max(64, Math.round(wanted))) : DRAWING_EDGE;

    const headers = {
      'Cache-Control': 'private, no-cache',
      ETag: `"${drawing.id}-${drawing.version}-${maxEdge}${dark ? 'd' : 'h'}"`,
    };
    if (c.req.header('if-none-match') === headers.ETag) return c.body(null, 304, headers);
    if (!drawing.svg || !drawable(drawing.svg)) return c.body(null, 204, headers);

    try {
      const png = await renderDrawing(drawing.svg, { dark, maxEdge });
      return c.body(png as unknown as ArrayBuffer, 200, {
        ...headers,
        'Content-Type': 'image/png',
        'Content-Length': String(png.length),
      });
    } catch (e) {
      console.error(tx('routes.drawingCouldNotBeRendered', drawing.id), e);
      return c.json({ error: tx('routes.theDrawingCouldNotBe') }, 500);
    }
  });

  /* ---------------------------------------------------- Änderungs-Strom */

  /**
   * Der Strom hält offen und schickt jede Änderung weiter. Alle 25 Sekunden
   * geht ein Lebenszeichen raus, sonst schließen Proxys die Verbindung.
   *
   * Nach `o.streamMs` beendet der Server den Strom selbst: Railway bricht eine
   * Anfrage nach 15 Minuten hart ab (im Browser `ERR_HTTP2_PROTOCOL_ERROR`).
   * Vorher geht ein `retry` mit kurzer Wartezeit raus, dann verbindet sich der
   * Browser sofort neu und lädt einmal nach – ohne dass „offline“ aufblitzt.
   *
   * Ein Editor-Addon meldet sich hierüber an: per Token, mit
   * `?addon=godot&project=<id>&name=<Anzeigename>` (siehe `addons.ts`). An
   * seinen Strom gehen dann auch die Aufträge, als benanntes Ereignis
   * `godot-refine` – die Web-App liest nur unbenannte Nachrichten.
   */
  app.get('/events', (c) => {
    const viaToken = (c.get as (key: string) => unknown)('viaToken') === true;
    const project = c.req.query('project') ?? '';
    const asAddon =
      viaToken && c.req.query('addon') === 'godot' && isOwner(ctx, userOf(c).id, project) && !!fileOf(ctx, project)
        ? { projectId: project, name: (c.req.query('name') ?? '').trim().slice(0, 60) || 'Godot' }
        : null;
    const viewer = viewerOf(c);
    const agent = agentOf(c);
    const file = c.req.query('file') ?? null;
    if (!viewer && guestStreams >= MAX_GUEST_STREAMS) return c.json({ error: tx('index.tooFast') }, 429);
    return streamSSE(c, async (stream) => {
      if (!viewer) guestStreams++;
      const unsubscribe = bus.subscribe((envelope, to) => {
        const heardOf = filter(viewer, file, envelope, to, agent);
        if (!heardOf) return;
        // Wie beim Startpaket: das Designbuch (außer seinen Abschnitten) geht nicht an Tokens.
        if (viaToken && (heardOf.event.type === 'upsert' || heardOf.event.type === 'delete') && SESSION_ONLY.has(heardOf.event.kind)) return;
        void stream.writeSSE({ id: String(envelope.id), data: JSON.stringify(heardOf) });
      });
      const leave = asAddon
        ? addons.connect({
            ...asAddon,
            addon: 'godot',
            send: (event, data) => void stream.writeSSE({ event, data: JSON.stringify(data) }),
          })
        : () => {};
      stream.onAbort(() => {
        unsubscribe();
        leave();
      });

      const until = Date.now() + (o.streamMs ?? STREAM_MS);
      await stream.writeSSE({ event: 'ready', data: '1', retry: 3000 });
      while (!stream.closed && !stream.aborted) {
        const left = until - Date.now();
        if (left <= 0) {
          await stream.writeSSE({ event: 'renew', data: '', retry: 250 });
          break;
        }
        const nap = Math.min(PING_MS, left);
        await stream.sleep(nap);
        if (stream.closed || stream.aborted) break;
        // Timer dürfen eine Millisekunde zu früh kommen: kurz vor dem Ende kein Ping mehr.
        if (nap === PING_MS) await stream.writeSSE({ event: 'ping', data: '' });
      }
      unsubscribe();
      leave();
      if (!viewer) guestStreams--;
    });
  });

  /* ---------------------------------------------- In Godot verfeinern */

  /**
   * Die Web-App bittet das verbundene Godot, eine Aufgabe zu verfeinern – nur
   * mit Sitzung (per Token nicht freigegeben). Geschickt werden nur Aufgabe und
   * Modus, keine freien Befehle; was das Addon daraus macht, trägt es selbst
   * über die üblichen Routen ein.
   */
  app.post('/godot/refine', async (c) => {
    const body = refineBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const task = ctx.sqlite.prepare('SELECT project_id FROM task WHERE id = ?').get(body.data.taskId) as
      | { project_id: string }
      | undefined;
    if (!task) return c.json({ error: tx('routes.notFound') }, 404);
    const requestId = addons.refine(body.data.taskId, task.project_id, body.data.mode, body.data.prompt);
    if (!requestId) return c.json({ error: tx('routes.noGodotIsConnectedFor') }, 409);
    return c.json({ requestId }, 202);
  });

  /** Das Addon meldet, wie es um einen Auftrag steht – per Token, siehe index.ts. */
  app.post('/godot/status', async (c) => {
    const body = refineStatusBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const { requestId, state, message } = body.data;
    const project = addons.projectOf(requestId);
    const agent = agentOf(c);
    return project && isOwner(ctx, userOf(c).id, project) && (!agent || capsFor(ctx, agent.tokenId)(project).includes('edit')) && addons.status(requestId, state, message ?? null)
      ? c.json({ ok: true })
      : c.json({ error: tx('routes.thisJobDoesNotExist') }, 404);
  });

  /* --------------------------------------------------------------- Bilder */

  /**
   * Der Bestand für die Galerie: nur die Angaben, nie die Bytes. Wer ein Bild
   * verwendet, wird hier nachgesehen und nicht mitgeschrieben – siehe images.ts.
   */
  app.get('/bilder', (c) => {
    const scope = viewScope(c);
    if (!Array.isArray(scope)) return scope;
    const uses = usage(ctx, scope);
    // Whoever came by a link sees nothing that was thrown away.
    const images = listImages(ctx, scope).filter((m) => !c.req.query('file') || !m.deletedAt);
    return c.json({
      images: images.map((m) => ({ ...m, usage: uses.get(m.id) ?? null })),
      folders: listFolders(ctx, scope),
    });
  });

  /**
   * Die Bytes. Der Pfad enthält den Inhalts-Hash, dasselbe Bild liegt also nie
   * unter zwei Adressen und eine Adresse nie auf zwei Bildern – deshalb darf
   * der Browser es für immer behalten.
   */
  app.get('/bilder/:id', async (c) => {
    const small = c.req.query('v') === 'klein';
    const found = await imageBytes(ctx, c.req.param('id'), small ? 'klein' : 'gross');
    if (!found) return c.json({ error: tx('routes.notFound') }, 404);
    const sealed = bytesSealedFor(found.bytes);
    const etag = `"${sealed ? hashOf(found.bytes) : c.req.param('id')}${small ? '-k' : ''}"`;
    if (sealed && c.req.header('if-none-match') === etag) return c.body(null, 304, { ETag: etag, 'X-Sealed': sealed });
    return c.body(found.bytes as unknown as ArrayBuffer, 200, {
      'Content-Type': found.mime,
      'Content-Length': String(found.bytes.length),
      // Not for shared caches: a proxy would hand it to people who may not see it.
      // Sealed bytes change with the key, under the same address.
      'Cache-Control': sealed ? 'private, no-cache' : 'private, max-age=31536000, immutable',
      ETag: etag,
      ...(sealed ? { 'X-Sealed': sealed } : {}),
    });
  });

  /**
   * Hochgeladen wird fertig: der Browser hat schon verkleinert und nach WebP
   * umgewandelt (siehe imageFile.ts). Hier wird nur noch die Grenze als Netz
   * geprüft und gehasht.
   */
  app.post('/bilder', async (c) => {
    const body = await c.req.parseBody().catch(() => null);
    if (!body) return c.json({ error: tx('routes.noImageReceived') }, 400);
    const bild = body['bild'];
    if (!(bild instanceof File)) return c.json({ error: tx('routes.noImageReceived') }, 400);
    // Agents send only the picture; it is its own preview then.
    const vorschau = body['vorschau'] instanceof File ? body['vorschau'] : bild;
    if (!ALLOWED.has(bild.type)) return c.json({ error: tx('routes.isNotAccepted', bild.type) }, 400);

    const limit = getSettings(ctx, userOf(c).id).imageMaxKb * 1024;
    // Etwas Luft: die Grenze zieht der Browser, hier hängt nur das Netz.
    if (bild.size > limit * 1.5) return c.json({ error: tx('routes.theImageIsTooLarge') }, 413);

    const bytes = Buffer.from(await bild.arrayBuffer());
    const size = body['breite'] === undefined ? sizeOf(bytes) : null;
    const width = size?.width ?? Number(body['breite']);
    const height = size?.height ?? Number(body['hoehe']);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
      return c.json({ error: tx('routes.dimensionsAreMissing') }, 400);
    }

    // Ein Bild gehört immer zu einem Projekt, und zwar zu einem, das es gibt.
    const projectId = typeof body['projekt'] === 'string' ? body['projekt'] : '';
    if (!projectId || !ctx.sqlite.prepare('SELECT 1 FROM project WHERE id = ?').get(projectId)) {
      return c.json({ error: new NoProject().message }, 400);
    }

    const thumb = Buffer.from(await vorschau.arrayBuffer());
    const sealed = isSealed(ctx, projectId);
    const name = typeof body['name'] === 'string' && body['name'] ? body['name'].slice(0, sealed ? 2000 : 200) : tx('routes.image');
    const hash = sealed ? HASH.safeParse(body['hash']).data : undefined;
    try {
      checkSealed(ctx, projectId, 'image', { name });
      checkBytes(ctx, projectId, bytes, thumb);
      if (sealed && !hash) throw new Error(tx('sealing.needsKey'));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }

    try {
      const meta = await putImage(ctx, {
        projectId,
        // Die Galerie schickt mit, in welchem Ordner sie gerade steht.
        folderId: typeof body['ordner'] === 'string' && body['ordner'] ? body['ordner'] : null,
        name,
        mime: bild.type,
        width: Math.round(width),
        height: Math.round(height),
        bytes,
        thumb,
        ...(hash ? { hash } : {}),
      });
      publish(c, bus, { type: 'reload', reason: tx('routes.imageAdded') });
      return c.json(meta, 201);
    } catch (e) {
      console.error(tx('routes.imageCouldNotBeSaved'), e);
      return c.json({ error: tx('routes.theImageCouldNotBe') }, 502);
    }
  });

  /**
   * Löschen heißt beim Bild: in den Papierkorb. Die Bytes bleiben liegen, frei
   * wird der Platz erst beim Leeren – wie bei allem anderen auch.
   */
  app.post('/bilder/:id/loeschen', (c) =>
    run(c, bus, () => {
      // Die Nummer des Eintrags geht mit – „Endgültig löschen“ leert ihn gleich.
      const trashId = newId('x');
      const meta = trashImage(ctx, c.req.param('id'), trashId);
      if (!meta) throw new NotFound();
      return { ...meta, trashId };
    }, imagesChanged),
  );

  app.post('/bilder/:id/zurueck', (c) =>
    run(c, bus, () => {
      if (!untrashImage(ctx, c.req.param('id'))) throw new NotFound();
      return getImage(ctx, c.req.param('id'));
    }, imagesChanged),
  );

  /* -------------------------------------------------------------- Files */

  app.get('/files/:id', async (c) => {
    const res = await serveFile(ctx, fileIdIn(c.req.param('id')), {
      range: c.req.header('range'),
      ifRange: c.req.header('if-range'),
      head: c.req.method === 'HEAD',
    });
    return res ?? c.json({ error: tx('routes.notFound') }, 404);
  });

  // No event: nothing shows the file before a text links to it, and that is a change of its own.
  app.post('/files', async (c) => {
    const body = await c.req.parseBody().catch(() => null);
    const file = body?.['file'];
    if (!(file instanceof File)) return c.json({ error: tx('files.noFile') }, 400);
    // Sealed, a file is a little longer.
    const spare = isSealed(ctx, String(body?.['projectId'])) ? 200 : 0;
    if (file.size > MAX_FILE_MB * 1024 * 1024 + spare) return c.json({ error: tx('files.tooLarge', MAX_FILE_MB) }, 413);
    try {
      const projectId = body?.['projectId'];
      if (typeof projectId !== 'string') return c.json({ error: tx('files.noProject') }, 400);
      const [name, ext] = [String(body?.['name'] ?? '').slice(0, 2000), String(body?.['ext'] ?? '')];
      const sealed = isSealed(ctx, projectId);
      try {
        checkBytes(ctx, projectId, new Uint8Array(await file.slice(0, 80).arrayBuffer()));
        if (sealed) checkSealed(ctx, projectId, 'file', { name: name || 'x' });
      } catch (e) {
        return c.json({ error: (e as Error).message }, 400);
      }
      const meta = await putFile(ctx, projectId, file, sealed ? { name, ext } : undefined);
      return meta ? c.json(meta, 201) : c.json({ error: tx('files.noProject') }, 400);
    } catch (e) {
      console.error(tx('files.couldNotBeSaved'), e);
      return c.json({ error: tx('files.couldNotBeSaved') }, 502);
    }
  });

  /** The same picture or file, sealed with the key its project has now, or readable. Nobody has to hear of it: it looks the same. */
  app.put('/encryption/files/:kind/:id', async (c) => {
    const { kind, id } = c.req.param();
    const body = await c.req.parseBody().catch(() => null);
    const [file, small, name] = [body?.['file'], body?.['small'], body?.['name']];
    if (!(file instanceof File) || typeof name !== 'string' || !name || (kind === 'image') !== small instanceof File) return c.json({ error: tx('files.noFile') }, 400);
    const bytes = Buffer.from(await file.arrayBuffer());
    const thumb = small instanceof File ? Buffer.from(await small.arrayBuffer()) : null;
    const hash = HASH.safeParse(body?.['hash']).data;
    try {
      if (!checkReplacement(ctx, thumb ? 'image' : 'file', id, name, bytes, ...(thumb ? [thumb] : []))) throw new NotFound();
    } catch (e) {
      return e instanceof NotFound ? c.json({ error: tx('routes.notFound') }, 404) : c.json({ error: (e as Error).message }, 400);
    }
    const done = await (thumb ? replaceImage(ctx, id, { bytes, thumb, name, ...(hash && bytesSealedFor(bytes) ? { hash } : {}) }) : replaceFile(ctx, id, name, bytes));
    return done ? c.json({ ok: true }) : c.json({ error: tx('sealing.changedMeanwhile') }, 409);
  });

  /** For the `@` picker. The guard also lets through other ids the person may see, such as a page. */
  app.get('/people/:projectId', (c) => {
    const id = c.req.param('projectId');
    return fileOf(ctx, id)?.kind === 'project' ? c.json({ people: peopleIn(ctx, id) }) : c.json({ error: tx('routes.notFound') }, 404);
  });

  /* ------------------------------------------------- Ordner der Galerie */

  /**
   * Eigener Pfad statt `/bilder/ordner`: so kann sich nichts mit `/bilder/:id`
   * überschneiden, und die Reihenfolge der Registrierung bleibt gleichgültig.
   */
  app.post('/bildordner', async (c) => {
    const body = folderCreate.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    return run(
      c,
      bus,
      ctx.sqlite.transaction(() => {
        checkSealed(ctx, body.data.projectId, 'folder', body.data);
        const folder = addFolder(ctx, { id: newId('o'), ...body.data });
        if (!folder.projectId) claim(ctx, folder.id, userOf(c).id);
        return folder;
      }),
      { status: 201, ...imagesChanged },
    );
  });

  app.patch('/bildordner/:id', async (c) => {
    const body = folderPatch.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    return run(c, bus, () => {
      const id = c.req.param('id');
      let meta = getFolder(ctx, id);
      if (!meta) throw new NotFound();
      if (body.data.parentId !== undefined) {
        // `null` kommt auch zurück, wenn der Ordner in sich selbst sollte.
        meta = moveFolder(ctx, id, body.data.parentId);
        if (!meta) throw new Conflict(tx('routes.aFolderCannotBeInside'));
      }
      checkSealed(ctx, meta.projectId, 'folder', body.data);
      if (body.data.name !== undefined) meta = renameFolder(ctx, id, body.data.name);
      return meta;
    }, imagesChanged);
  });

  /**
   * Ohne `inhalt=weg` hebt das Löschen den Inhalt eine Ebene höher, es geht
   * also nichts verloren. Mit dem Zusatz wandern die Bilder des ganzen Astes in
   * den Papierkorb – von dort sind sie einzeln wieder herauszuholen.
   */
  app.delete('/bildordner/:id', (c) =>
    run(c, bus, () => {
      const res = deleteFolder(ctx, c.req.param('id'), {
        withContents: c.req.query('inhalt') === 'weg',
        trashId: () => newId('x'),
      });
      if (!res) throw new NotFound();
      return res;
    }, imagesChanged),
  );

  app.post('/bildordner/einsortieren', async (c) => {
    const body = folderSort.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    return run(c, bus, () => moveImages(ctx, body.data.ids, body.data.folderId), imagesChanged);
  });

  /* ------------------------------------------------------------- Sharing */

  const told = (c: Context, people: string[] = []): void =>
    void bus.publish({ type: 'access' }, c.req.header(CLIENT_HEADER) ?? null, { projects: touchedBy(c), people });
  /**
   * Moving or removing a project or a page can take access away, also from people who
   * no longer hear of it afterwards. So they are looked up before and told after.
   */
  const replacing = (c: Context, ids: string[], act: () => Response): Response => {
    if (!ids.length) return act();
    const people = peopleOn(ctx, ids);
    const res = act();
    if (res.ok) told(c, people);
    return res;
  };
  /** `guard` lets every id through that belongs to the owner; only projects and pages can be shared. */
  const shareable = (c: Context) => fileOf(ctx, c.req.param('id') as string);

  app.get('/share/:id', (c) =>
    shareable(c) ? c.json(shareInfo(ctx, c.req.param('id'))) : c.json({ error: tx('routes.notFound') }, 404),
  );

  app.put('/share/:id', async (c) => {
    const body = shareLinkBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    if (!shareable(c)) return c.json({ error: tx('routes.notFound') }, 404);
    setLink(ctx, c.req.param('id'), body.data.level, body.data.role, body.data.subs);
    told(c);
    return c.json(shareInfo(ctx, c.req.param('id')));
  });

  app.delete('/share/:id', (c) => {
    if (!shareable(c)) return c.json({ error: tx('routes.notFound') }, 404);
    told(c, unshare(ctx, c.req.param('id')));
    return c.json(shareInfo(ctx, c.req.param('id')));
  });

  app.post('/share/:id/people', async (c) => {
    const body = sharePersonBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const file = shareable(c);
    if (!file) return c.json({ error: tx('routes.notFound') }, 404);
    const id = c.req.param('id');
    const error = addPerson(ctx, id, file.projectId, body.data.email, body.data.role);
    if (error) return c.json({ error }, 400);
    const info = shareInfo(ctx, id);
    told(c, info.people.map((p) => p.id));
    return c.json(info);
  });

  // The owner removes somebody, or somebody leaves.
  app.delete('/share/:id/people/:userId', (c) => {
    const file = shareable(c);
    const { id, userId } = c.req.param();
    const me = userOf(c).id;
    const owns = !!file && isOwner(ctx, me, file.projectId);
    if (!file || (!owns && userId !== me) || !removePerson(ctx, id, userId)) return c.json({ error: tx('routes.notFound') }, 404);
    told(c, [userId]);
    return c.json(owns ? shareInfo(ctx, id) : { ok: true });
  });

  /* ---------------------------------------------------------- Schreiben */

  app.patch('/settings', async (c) => {
    const body = settingsBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const user = userOf(c);
    if (!user.admin && SERVER_SETTINGS.some((k) => body.data[k] !== undefined)) {
      return c.json({ error: tx('routes.onlyTheAdministrator') }, 403);
    }
    const next = putSettings(ctx, user.id, body.data);
    publish(c, bus, { type: 'settings', settings: next });
    return c.json(next);
  });

  app.put('/graph/:id', async (c) => {
    const body = graphLayout.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    putGraph(ctx, c.req.param('id'), body.data);
    return c.json(body.data);
  });

  app.post('/trash/:id/restore', (c) =>
    run(c, bus, () => restoreTrash(ctx, c.req.param('id'), { toEnd: true }), {
      event: () => ({ type: 'reload', reason: tx('routes.takenOutOfTheTrash') }),
    }),
  );

  app.delete('/trash/:id', (c) =>
    run(c, bus, () => purgeTrash(ctx, [c.req.param('id')]), {
      event: () => ({ type: 'reload', reason: tx('routes.permanentlyDeleted') }),
    }),
  );

  // „Papierkorb leeren“: der Client nennt, was er gerade zeigt.
  app.post('/trash/purge', async (c) => {
    const body = purgeBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    return run(c, bus, () => purgeTrash(ctx, body.data.ids), {
      event: () => ({ type: 'reload', reason: tx('routes.trashEmptied') }),
    });
  });

  app.post('/move', async (c) => {
    const body = moveBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const { id, version, ...target } = body.data;
    // Verschieben rührt an Geschwistern und am ganzen Teilbaum – neu laden.
    // Kommt ein Teilbaum ins Designbuch, rückt Tieferes als Ebene 3 hoch.
    return run(c, bus, () => {
      const out = move(ctx, id, version, target);
      if (target.doc || target.parentId) flattenSections(ctx, (out as Task).projectId);
      return out;
    }, {
      event: () => ({ type: 'reload', reason: tx('routes.moved') }),
    });
  });

  app.post('/duplicate', async (c) => {
    const body = duplicateBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    // Die Kopie bringt einen ganzen Teilbaum mit – andere Tabs laden neu.
    return run(c, bus, () => duplicate(ctx, body.data.id, body.data.title), {
      status: 201,
      event: () => ({ type: 'reload', reason: tx('routes.duplicated') }),
    });
  });

  /* ------------------------------------------------------- Designbuch */

  // Die Gliederung als Ganzes – der Client rechnet den Umbau, der Server prüft ihn.
  app.post('/design/gliederung', async (c) => {
    const body = outlineBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    return run(c, bus, () => setOutline(ctx, body.data.projectId, body.data.rows), {
      event: () => ({ type: 'reload', reason: tx('routes.outlineRebuilt') }),
    });
  });

  // Der Verlauf eines Abschnitts, auf Wunsch erst ab einem Zeitpunkt (dem letzten Release).
  app.get('/design/verlauf/:id', (c) => c.json({ entries: sectionLog(ctx, c.req.param('id'), c.req.query('since') ?? null) }));

  // Wie viel sich im Designbuch eines Projekts seit einem Zeitpunkt geändert hat.
  app.get('/design/stand/:projectId', (c) =>
    c.json(changesSince(ctx, c.req.param('projectId'), c.req.query('since') ?? null)),
  );

  app.post('/convert', async (c) => {
    const body = convertBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    // Aus einem Task wird ein Milestone, die Unteraufgaben ziehen um – neu laden.
    return run(c, bus, () => convertToMilestone(ctx, body.data.id, body.data.version), {
      status: 201,
      event: () => ({ type: 'reload', reason: tx('routes.convertedToMilestone') }),
    });
  });

  app.post('/convert-milestone', async (c) => {
    const body = convertMilestoneBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    // Aus einem Milestone wird ein Task, seine Aufgaben ziehen darunter – neu laden.
    return run(c, bus, () => convertToTask(ctx, body.data.id, body.data.version), {
      status: 201,
      event: () => ({ type: 'reload', reason: tx('routes.convertedToTask') }),
    });
  });

  app.post('/checklist', async (c) => {
    const body = checklistBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const { id, version, items, headings } = body.data;
    // Neue Unteraufgaben und eine geänderte Beschreibung – neu laden.
    return run(c, bus, () => checklistToSubtasks(ctx, id, version, items, headings), {
      status: 201,
      event: () => ({ type: 'reload', reason: tx('routes.checkboxesConverted') }),
    });
  });

  app.post('/bulk', async (c) => {
    const body = bulkBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    // Ein Stapel rührt an vielen Zeilen auf einmal – die anderen Tabs laden neu.
    return run(c, bus, () => bulk(ctx, body.data.items, body.data.action), {
      event: () => ({ type: 'reload', reason: tx('routes.multiSelectionChanged') }),
    });
  });

  /**
   * Mehrere Schritte in einer Transaktion. Damit läuft „Erledigte archivieren“
   * (Milestones und Aufgaben gemischt) und die Rücknahme: der Client schickt
   * die Gegen-Schritte zurück, die er beim Ausführen mitbekommen hat.
   */
  app.post('/steps', async (c) => {
    const body = stepsBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);

    // Die Änderungen eines `patch`-Schritts hängen am Typ und werden erst hier geprüft.
    for (const s of body.data.steps) {
      if (s.op !== 'patch') continue;
      const changes = patchSchemas[s.kind].safeParse(s.changes);
      if (!changes.success) return fail(c, changes.error);
      s.changes = changes.data as Record<string, unknown>;
    }

    const placed = body.data.steps.flatMap((s) =>
      'kind' in s && (s.kind === 'project' || s.kind === 'note') && (s.op !== 'patch' || 'parentId' in s.changes) ? [s.id] : [],
    );
    return replacing(c, placed, () =>
      run(c, bus, () => applySteps(ctx, body.data.steps), {
        event: () => ({ type: 'reload', reason: tx('routes.severalChanges') }),
      }),
    );
  });

  // Vorschau und Import laufen denselben Weg; nur der echte Import meldet sich im Strom.
  app.post('/import/codecks', async (c) => {
    const body = codecksImportBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const { csv, dryRun } = body.data;
    return run(c, bus, () => importCodecks(ctx, csv, { owner: userOf(c).id, ...(dryRun ? { dryRun } : {}) }), {
      ...(dryRun ? {} : { event: () => ({ type: 'reload', reason: tx('routes.importedFromCodecks') }) as const }),
    });
  });

  app.post('/import/codecks-refs', async (c) => {
    const body = codecksRefsBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const { csvs, dryRun } = body.data;
    return run(c, bus, () => convertCodecksRefs(ctx, csvs, { scope: ownedBy(ctx, userOf(c).id), ...(dryRun ? { dryRun } : {}) }), {
      ...(dryRun ? {} : { event: () => ({ type: 'reload', reason: tx('routes.codecksLinksConverted') }) as const }),
    });
  });

  /* Zeichnungen hängen an einer Aufgabe oder einem Milestone, sind aber zu groß fürs Startpaket. */

  const drawingEvent = (d: unknown): ChangeEvent => {
    const { taskId, milestoneId } = d as { taskId: string | null; milestoneId: string | null };
    return { type: 'drawings', ownerId: (taskId ?? milestoneId) as string };
  };

  app.post('/drawings', async (c) => {
    const body = drawingCreate.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const { taskId, milestoneId, name } = body.data;
    const owner = taskId
      ? ({ kind: 'task', id: taskId } as const)
      : ({ kind: 'milestone', id: milestoneId as string } as const);
    return run(c, bus, () => createDrawing(ctx, owner, name), { status: 201, event: drawingEvent });
  });

  app.patch('/drawings/:id', async (c) => {
    const body = drawingPatch.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    return run(c, bus, () => patchDrawing(ctx, c.req.param('id'), body.data.version, body.data.changes), {
      event: drawingEvent,
    });
  });

  // Mit der Zeichnung ändert sich auch die Beschreibung ihres Besitzers.
  app.delete('/drawings/:id', (c) =>
    run(c, bus, () => removeDrawing(ctx, c.req.param('id')), {
      event: () => ({ type: 'reload', reason: tx('routes.drawingDeleted') }),
    }),
  );

  /* -------------------------------------------------------------- Canvas */

  app.get('/canvas/:id', (c) => run(c, bus, () => ({ items: loadCanvas(ctx, c.req.param('id')) })));

  app.post('/canvas/:id', async (c) => {
    const body = canvasBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    const noteId = c.req.param('id');
    const { items } = body.data;
    const small = items.reduce((n, i) => n + (i.data?.length ?? 0), 0) < CANVAS_EVENT;
    return run(
      c,
      bus,
      () => {
        const note = changeCanvas(ctx, noteId, body.data);
        if (note) {
          // With its text, pictures of other projects are copied.
          kickSync(ctx);
          publish(c, bus, { type: 'upsert', kind: 'note', object: note });
        }
        return { ok: true };
      },
      { aside: true, event: () => ({ type: 'canvas', noteId, ...(small ? { items } : {}) }) },
    );
  });

  /* ------------------------------------------------------- Objektrouten */

  /**
   * Eine Aufgabe von außen hereinreichen – der eine Weg, auf dem ein Token
   * etwas anlegen können muss (das Godot-Addon: ein Bug zum Node, an dem man
   * gerade arbeitet). Sie landet wie über MCP lose im Backlog unter
   * „Unsortiert“ und trägt dasselbe Label; einsortiert wird in der App.
   *
   * Eigener Pfad statt `/kind/task`: dort ließe sich mit dem Anlegen auch der
   * Ort bestimmen.
   */
  app.post('/intake/task', async (c) => {
    const body = intakeTask.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);
    // `categoryId` schicken nur noch ältere Addons – Kategorien gibt es nicht mehr.
    const { aiCreated, parentId, categoryId: _category, ...fields } = body.data;
    // Eine Unteraufgabe nur unter einer aktiven Aufgabe desselben Projekts – wie
    // „+ Unteraufgabe“ in der Web-App; den Ort bestimmt dann der Elternteil.
    if (parentId) {
      const parent = ctx.sqlite
        .prepare('SELECT project_id, doc, archived_at, hidden_by FROM task WHERE id = ?')
        .get(parentId) as
        | { project_id: string; doc: number; archived_at: string | null; hidden_by: string | null }
        | undefined;
      if (!parent) return c.json({ error: tx('routes.parentidTaskNotFound') }, 404);
      if (parent.project_id !== fields.projectId) {
        return c.json({ error: tx('routes.parentidBelongsToAnotherProject') }, 400);
      }
      if (parent.doc) return c.json({ error: tx('routes.parentidIsADocPage') }, 400);
      if (parent.archived_at || parent.hidden_by) return c.json({ error: tx('routes.parentidIsInTheArchive') }, 400);
    }
    const input = {
      ...fields,
      parentId: parentId ?? null,
      milestoneId: null,
      groupId: null,
      doc: false,
      status: 'open',
      // Das Label nur, wenn Claude beteiligt war – ohne Angabe wie bisher.
      tags: aiCreated === false ? [] : [INTAKE_TAG],
    };
    const make = ctx.sqlite.transaction(() => {
      const task = create(ctx, 'task', input) as Task;
      // Gemerkt fürs Rückgängig: nur so Angelegtes darf ein Token wieder löschen.
      ctx.sqlite.prepare('INSERT INTO intake_task (task_id) VALUES (?)').run(task.id);
      return task;
    });
    return run(c, bus, () => make(), {
      status: 201,
      event: (object) => ({ type: 'upsert', kind: 'task', object }),
    });
  });

  /**
   * „Rückgängig“ im Godot-Addon: eine über den Eingang angelegte Aufgabe wieder
   * entfernen – nur solange sie niemand angefasst hat. Die Version muss passen,
   * und es darf nichts an ihr hängen: keine Unteraufgaben, keine Aufgabe, die auf
   * sie wartet. Sie geht wie jedes Löschen in den Papierkorb.
   */
  app.delete('/intake/task/:id', (c) => {
    const id = c.req.param('id');
    const version = Number(c.req.query('version'));
    if (!Number.isInteger(version) || version < 1) return c.json({ error: tx('routes.versionIsMissing') }, 400);
    const row = ctx.sqlite
      .prepare('SELECT t.version FROM intake_task i JOIN task t ON t.id = i.task_id WHERE i.task_id = ?')
      .get(id) as { version: number } | undefined;
    if (!row) return c.json({ error: tx('routes.notCreatedViaTheIntake') }, 404);
    if (row.version !== version) return c.json({ error: tx('routes.changedInTheMeantime') }, 409);
    const used =
      ctx.sqlite.prepare('SELECT 1 FROM task WHERE parent_id = ?').get(id) ??
      ctx.sqlite.prepare("SELECT 1 FROM dependency WHERE kind = 'task' AND to_id = ?").get(id);
    if (used) return c.json({ error: tx('routes.usedInTheMeantime') }, 409);
    return run(c, bus, () => remove(ctx, 'task', id), {
      event: () => ({ type: 'reload', reason: tx('routes.deleted') }),
    });
  });

  app.post('/kind/:kind', async (c) => {
    const kind = parseKind(c.req.param('kind'));
    if (!kind) return c.json({ error: tx('routes.unknownType') }, 404);

    const raw = await json(c);
    const body = createSchemas[kind].safeParse(raw);
    if (!body.success) return fail(c, body.error);
    // Made on the device, so that it can show and change the new thing before the server knows it.
    const own = ownId(kind, raw);
    if (own === false) return c.json({ error: tx('index.invalidRequest') }, 400);
    if (own && idTaken(ctx, kind, own)) return c.json({ error: tx('routes.existsAlready') }, 409);
    // Eine neue Aufgabe in Arbeit stempelt auch ihre Vorfahren, ein laufender Milestone holt Vorgemerktes nach.
    const input = { ...(body.data as Record<string, unknown>), ...(own ? { id: own } : {}) } as Record<string, unknown>;
    const stamped = (kind === 'task' || kind === 'milestone') && typeof input['projectId'] === 'string' ? input['projectId'] : null;
    const stampsBefore = stamped ? stampSignature(ctx, stamped) : null;
    const make = ctx.sqlite.transaction(() => {
      const made = create(ctx, kind, input);
      const agent = agentOf(c);
      if (kind === 'project') claim(ctx, (made as { id: string }).id, userOf(c).id);
      if (kind === 'project' && agent) {
        claimForAgent(ctx, agent, (made as { id: string }).id);
        bus.publish({ type: 'agents' }, null, { user: userOf(c).id });
      }
      return made;
    });
    return run(c, bus, () => make(), {
      status: 201,
      // Ein neues Release bringt die Kanäle des vorherigen mit – das ist kein Einzelstück.
      event: (object) =>
        kind === 'release'
          ? { type: 'reload', reason: tx('routes.releaseCreated') }
          : stamped && stampSignature(ctx, stamped, (object as { id: string }).id) !== stampsBefore
            ? { type: 'reload', reason: tx('routes.releaseStampChanged') }
            : { type: 'upsert', kind, object },
    });
  });

  app.patch('/kind/:kind/:id', async (c) => {
    const kind = parseKind(c.req.param('kind'));
    if (!kind) return c.json({ error: tx('routes.unknownType') }, 404);

    const body = patchBody.safeParse(await json(c));
    if (!body.success) return fail(c, body.error);

    // Per Token nur die freigegebenen Felder (index.ts lässt nur Aufgaben und Milestones durch).
    if ((c.get as (key: string) => unknown)('viaToken') === true) {
      const allowed = TOKEN_PATCH_FIELDS[kind] ?? [];
      const denied = Object.keys(body.data.changes).filter((k) => !allowed.includes(k));
      if (denied.length) return c.json({ error: tx('routes.notChangeableViaToken', denied.join(', ')) }, 403);
    }

    const changes = patchSchemas[kind].safeParse(body.data.changes);
    if (!changes.success) return fail(c, changes.error);
    // Die archivierten Milestones am Release sind abgeleitet: ändert ein aktiver
    // Milestone sie mit, laden die anderen Fenster neu, statt nur ihn zu ersetzen.
    const archivedBefore = kind === 'milestone' ? archivedSignature(ctx, c.req.param('id')) : null;
    // Die Release-Stempel anderer Aufgaben können mitgehen (Vorfahren, Nachstempeln, Veröffentlichen).
    const stamped = ['task', 'milestone', 'release', 'stage'].includes(kind) ? projectOf(ctx, kind, c.req.param('id')) : null;
    const stampsBefore = stamped ? stampSignature(ctx, stamped, c.req.param('id')) : null;
    // Beginnt ein Release, bekommen auch die anderen Milestones ihr Enddatum.
    const endsBefore = kind === 'milestone' && stamped ? endSignature(ctx, stamped, c.req.param('id')) : null;

    const placed = (kind === 'project' || kind === 'note') && 'parentId' in changes.data ? [c.req.param('id')] : [];
    return replacing(c, placed, () => run(
      c,
      bus,
      () => patch(ctx, kind, c.req.param('id'), body.data.version, changes.data as Record<string, unknown>),
      {
        // Archiviertes gehört nicht in den aktiven Bestand der anderen Tabs – sie laden nur neu.
        // Der Status einer Unteraufgabe kann den der Eltern-Aufgaben mitziehen.
        event: (object) =>
          !inBootstrap(ctx, kind, c.req.param('id'))
            ? { type: 'reload', reason: tx('routes.changedInTheArchive') }
            : archivedBefore !== null && archivedSignature(ctx, c.req.param('id')) !== archivedBefore
              ? { type: 'reload', reason: tx('routes.archivedMilestonesOfARelease') }
              : stamped && stampSignature(ctx, stamped, c.req.param('id')) !== stampsBefore
              ? { type: 'reload', reason: tx('routes.releaseStampChanged') }
              : endsBefore !== null && endSignature(ctx, stamped as string, c.req.param('id')) !== endsBefore
              ? { type: 'reload', reason: tx('routes.releaseStarted') }
              : kind === 'task' && 'status' in changes.data && (object as Task).parentId
              ? { type: 'reload', reason: tx('routes.statusChanged') }
              : { type: 'upsert', kind, object },
      },
    ));
  });

  app.delete('/kind/:kind/:id', (c) => {
    const kind = parseKind(c.req.param('kind'));
    if (!kind) return c.json({ error: tx('routes.unknownType') }, 404);
    // Mit dem Eintrag gehen Unteraufgaben und Verweise – das ist kein Einzelstück.
    return replacing(c, kind === 'project' || kind === 'note' ? [c.req.param('id')] : [], () =>
      run(c, bus, () => remove(ctx, kind, c.req.param('id')), {
        event: () => ({ type: 'reload', reason: tx('routes.deleted') }),
      }),
    );
  });

  app.post('/kind/:kind/:id/archive', (c) => {
    const kind = archivable(c.req.param('kind'));
    if (!kind) return c.json({ error: tx('routes.onlyTasksAndMilestones') }, 400);
    return run(c, bus, () => archive(ctx, kind, c.req.param('id')), {
      event: () => ({ type: 'reload', reason: tx('routes.archived') }),
    });
  });

  app.post('/kind/:kind/:id/restore', (c) => {
    const kind = archivable(c.req.param('kind'));
    if (!kind) return c.json({ error: tx('routes.onlyTasksAndMilestones') }, 400);
    return run(c, bus, () => restore(ctx, kind, c.req.param('id'), { toEnd: true }), {
      event: () => ({ type: 'reload', reason: tx('routes.takenOutOfTheArchive') }),
    });
  });

  return app;
}

/* ---------------------------------------------------------------- Hilfen */

/** Kinds that token clients never see: the design book's extras and the notes. */
const SESSION_ONLY = new Set<string>(['pillar', 'term', 'catalog', 'note']);

const json = (c: Context): Promise<unknown> => c.req.json().catch(() => null);

/** The id a client brings along; `null` without one, `false` if it is none of ours. */
function ownId(kind: Kind, raw: unknown): string | null | false {
  const own = (raw as { id?: unknown }).id;
  if (own === undefined) return null;
  return typeof own === 'string' && isIdOf(PREFIX[kind], own) && own;
}

/**
 * Angenommen wird nur, was der Browser selbst erzeugt hat. WebP ist der
 * Normalfall; PNG bleibt für den Fall offen, dass ein Browser kein WebP
 * kodieren kann. Animierte GIFs lehnt schon der Client ab – über den Canvas
 * bliebe nur das erste Einzelbild übrig.
 */
const ALLOWED = new Set(['image/webp', 'image/png']);
const HASH = z.string().regex(/^b[\w-]{24}$/);

const parseKind = (raw: string): Kind | null => {
  const k = kindSchema.safeParse(raw);
  return k.success ? k.data : null;
};

const archivable = (raw: string): 'task' | 'milestone' | null =>
  raw === 'task' || raw === 'milestone' ? raw : null;

const fail = (c: Context, error: { issues: { path: PropertyKey[]; message: string }[] }) => {
  const first = error.issues[0];
  const where = first?.path.length ? `${first.path.join('.')}: ` : '';
  return c.json({ error: `${where}${first?.message ?? tx('routes.invalidRequest')}` }, 400);
};

/** Der schreibende Tab nennt sich im Header und überspringt seinen eigenen Hall. */
const publish = (c: Context, bus: EventBus, event: ChangeEvent): void => {
  const projects = [...touchedBy(c)];
  if (event.type === 'upsert' && event.kind === 'project') projects.push((event.object as { id: string }).id);
  // Without a project it is the user's own business: settings, an import.
  bus.publish(event, c.req.header(CLIENT_HEADER) ?? null, projects.length ? { projects } : { user: userOf(c).id });
};

type RunArgs = Parameters<typeof runWith> extends [DbCtx, ...infer R] ? R : never;

/** Übersetzt die Fehler der Datenschicht in Antwortcodes und meldet Erfolge. */
function runWith(
  ctx: DbCtx,
  c: Context,
  bus: EventBus,
  fn: () => unknown,
  o: { status?: 200 | 201; event?: (result: unknown) => ChangeEvent; /** It touches neither tasks nor milestones, and sees to its pictures itself. */ aside?: boolean } = {},
) {
  try {
    const moving = (c.get as (key: string) => Moving | undefined)(MOVING);
    const result = moving ? withTexts(ctx, moving, fn) : fn();
    // `logScopes` reads the whole database, so only after what can change the log.
    if (c.req.method !== 'GET' && !o.aside) {
      // Wie `logScopes` nach jedem `mut` im Prototyp: der Burnup kennt jede Änderung.
      logScopes(ctx);
      // Jede Änderung kann Bilder kopiert oder endgültig gelöscht haben – die Ablage zieht nach.
      kickSync(ctx);
    }
    if (o.event) publish(c, bus, o.event(result));
    return c.json(result as object, o.status ?? 200);
  } catch (e) {
    if (e instanceof NotFound) return c.json({ error: tx('routes.notFound') }, 404);
    if (e instanceof Conflict) {
      // Der Client hat auf einem veralteten Stand gearbeitet und bekommt den aktuellen zurück.
      return c.json({ error: tx('routes.changedElsewhereInTheMeantime'), current: e.current }, 409);
    }
    return c.json({ error: e instanceof Error ? e.message : tx('routes.error') }, 400);
  }
}
