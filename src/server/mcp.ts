import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import type { ChangeEvent } from '../shared/events.js';
import { TASK_STATUS, type Milestone, type Task } from '../shared/model.js';
import { logScopes } from './burnup.js';
import { ownedBy } from './access.js';
import type { User } from './auth.js';
import type { DbCtx } from './db.js';
import type { EventBus } from './events.js';
import { Conflict, NotFound, create, inBootstrap, loadBootstrap, move, patch, type Bootstrap } from './repo.js';
import { tx } from '../shared/i18n/index.js';

/**
 * Der MCP-Endpunkt: Tasker für Claude Code und andere MCP-Clients. Die
 * Anmeldung (Bearer-Token) liegt davor, siehe index.ts.
 *
 * Zustandslos: jede Anfrage bekommt ihren eigenen Server samt Transport. Das
 * kostet fast nichts und erspart Sitzungen, die ein Neustart ohnehin verlöre.
 *
 * Die Werkzeuge rufen dieselbe Datenschicht wie die Routen und melden sich
 * danach im Änderungs-Strom – eine offene App sieht die Änderung sofort.
 * Gelöscht wird über MCP bewusst nichts.
 */
export async function handleMcp(ctx: DbCtx, bus: EventBus, user: User, req: Request): Promise<Response> {
  const server = buildServer(ctx, bus, user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

/* ---------------------------------------------------------------- Hilfen */

const STATUS_HELP =
  tx('mcp.openOpenReadyReadyPlanning');
const PRIO_HELP = tx('mcp.priorities');

/** Eine Aufgabe oder ein Milestone per ID ("t…"/"m…") oder Nummer ("$142" oder "142"). */
const key = z.string().min(1).max(64);

/**
 * Manche Clients (etwa der JetBrains-Assistent) schicken jedes Feld mit, auch
 * die nicht gebrauchten – als "" oder null. Beides heißt deshalb überall
 * „nicht angegeben“; wer etwas ausdrücklich entfernen will, schreibt `NONE`.
 */
const opt = <T extends z.ZodType>(s: T) =>
  z.preprocess((v) => (v === '' || v === null ? undefined : v), s.optional());
const NONE = 'none';

/** Labels, an denen man sieht, was über MCP angelegt oder geändert wurde. */
const AI_CREATED = 'ai-created';
const AI_UPDATED = 'ai-updated';
const withLabel = (tags: string[], label: string): string[] => [...new Set([...tags, label])];
const unlessNone = (v: string | undefined): string | null | undefined => (v === NONE ? null : v);

/** Marks and groups come as a bare id; it has to be one of the user's own. */
function known(list: { id: string }[], id: string): void {
  if (!list.some((x) => x.id === id)) throw new Error(tx('mcp.unknownId', id));
}

function find<T extends { id: string; ref: number }>(list: T[], k: string): T | undefined {
  const n = k.match(/^\$?(\d+)$/)?.[1];
  return n ? list.find((x) => x.ref === Number(n)) : list.find((x) => x.id === k);
}

function taskOf(boot: Bootstrap, k: string): Task {
  const t = find(boot.tasks, k);
  if (!t) throw new Error(tx('mcp.taskDoesNotExistOr', k));
  return t;
}

function milestoneOf(boot: Bootstrap, k: string): Milestone {
  const m = find(boot.milestones, k);
  if (!m) throw new Error(tx('mcp.milestoneDoesNotExistOr', k));
  return m;
}

/** Ein Projekt per ID oder Name – Modelle kennen oft nur den Namen. */
function projectOf(boot: Bootstrap, k: string): string {
  const p =
    boot.projects.find((x) => x.id === k) ??
    boot.projects.find((x) => x.name.trim().toLowerCase() === k.trim().toLowerCase());
  if (!p) throw new Error(tx('mcp.projectDoesNotExistAvailable', k, boot.projects.map((x) => x.name).join(', ')));
  return p.id;
}

/** Wo eine Aufgabe steht, in Worten – so wie die Reiter der App. */
function placeOf(boot: Bootstrap, t: Task): string {
  if (t.parentId) return tx('mcp.subtaskOf', boot.tasks.find((p) => p.id === t.parentId)?.ref ?? '?');
  if (t.milestoneId) return tx('mcp.milestone', boot.milestones.find((m) => m.id === t.milestoneId)?.title ?? '?');
  if (t.groupId) return tx('mcp.group', boot.groups.find((g) => g.id === t.groupId)?.title ?? '?');
  if (t.doc) return tx('mcp.documentation');
  return tx('mcp.backlog');
}

function brief(boot: Bootstrap, t: Task) {
  return {
    id: t.id,
    ref: `$${t.ref}`,
    title: t.title,
    status: t.status,
    prio: t.prio,
    project: boot.projects.find((p) => p.id === t.projectId)?.name,
    place: placeOf(boot, t),
    ...(t.markId ? { mark: boot.marks.find((m) => m.id === t.markId)?.name } : {}),
    ...(t.tags.length ? { tags: t.tags } : {}),
  };
}

function detail(boot: Bootstrap, t: Task) {
  const ref = (id: string) => {
    const x = boot.tasks.find((o) => o.id === id);
    return x ? `$${x.ref} ${x.title}` : id;
  };
  return {
    ...brief(boot, t),
    version: t.version,
    desc: t.desc,
    doc: t.doc,
    projectId: t.projectId,
    parentId: t.parentId,
    milestoneId: t.milestoneId,
    groupId: t.groupId,
    markId: t.markId,
    doneAt: t.doneAt,
    deps: t.deps.map(ref),
    subtasks: boot.tasks.filter((c) => c.parentId === t.id).map((c) => brief(boot, c)),
  };
}

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});

/** Fehler gehen als Werkzeug-Ergebnis zurück, damit das Modell sie lesen und reagieren kann. */
async function safely(fn: () => unknown) {
  try {
    return text(await fn());
  } catch (e) {
    const message =
      e instanceof NotFound
        ? tx('mcp.notFound')
        : e instanceof Conflict
          ? tx('mcp.changedElsewhereInTheMeantime')
          : e instanceof Error
            ? e.message
            : tx('mcp.error');
    return { ...text(message), isError: true };
  }
}

/* ------------------------------------------------------------- Werkzeuge */

function buildServer(ctx: DbCtx, bus: EventBus, user: User): McpServer {
  /** Everything the tools see and accept comes from here: only the user's own projects. */
  const load = (): Bootstrap => loadBootstrap(ctx, ownedBy(ctx, user.id));
  const server = new McpServer(
    { name: 'tasker', version: '0.1.0' },
    {
      instructions:
        tx('mcp.taskerIsTheUserS') +
        tx('mcp.byWhichTheyAreReferenced') +
        tx('mcp.listTasksOrGetTask') +
        tx('mcp.newTasksAlwaysLandIn'),
    },
  );

  // Nach jeder Änderung wie in den Routen: Burnup nachführen, andere Tabs benachrichtigen.
  const changed = (event: ChangeEvent, ...projects: string[]): void => {
    logScopes(ctx);
    bus.publish(event, null, { projects });
  };

  server.registerTool(
    'list_projects',
    {
      title: tx('mcp.projects'),
      description:
        tx('mcp.allProjectsWithTheirMilestones') +
        tx('mcp.otherToolsNeed'),
      annotations: { readOnlyHint: true },
    },
    () =>
      safely(() => {
        const boot = load();
        return {
          projects: boot.projects.map((p) => ({
            id: p.id,
            name: p.name,
            parentId: p.parentId,
            milestones: boot.milestones
              .filter((m) => m.projectId === p.id)
              .map((m) => ({ id: m.id, ref: `$${m.ref}`, title: m.title, status: m.status, planned: m.planned })),
            groups: boot.groups.filter((g) => g.projectId === p.id).map((g) => ({ id: g.id, title: g.title })),
            marks: boot.marks
              .filter((m) => m.projectId === p.id)
              .map((m) => ({ id: m.id, emoji: m.emoji, name: m.name })),
            openTasks: boot.tasks.filter((t) => t.projectId === p.id && t.status !== 'done' && !t.doc).length,
          })),
        };
      }),
  );

  server.registerTool(
    'list_tasks',
    {
      title: tx('mcp.searchTasks'),
      description:
        tx('mcp.activeNotArchivedTasksFiltered') +
        tx('mcp.returnsOnlyASummaryThe'),
      inputSchema: {
        projectId: opt(z.string()).describe(tx('mcp.onlyThisProjectIdOr')),
        milestone: opt(key).describe(tx('mcp.onlyThisMilestoneIdOr')),
        parent: opt(key).describe(tx('mcp.onlyTheDirectSubtasksOf')),
        status: opt(z.array(z.enum(TASK_STATUS))).describe(tx('mcp.onlyTheseStatuses', STATUS_HELP)),
        includeDone: opt(z.boolean()).describe(tx('mcp.alsoShowDoneOnesDefault')),
        includeDocs: opt(z.boolean()).describe(tx('mcp.alsoShowDocumentationPagesDefault')),
        query: opt(z.string().max(200)).describe(tx('mcp.searchTextInTitleAnd')),
        limit: opt(z.number().int().min(1).max(500)).describe(tx('mcp.atMostThisManyDefault')),
      },
      annotations: { readOnlyHint: true },
    },
    (a) =>
      safely(() => {
        const boot = load();
        const projectId = a.projectId ? projectOf(boot, a.projectId) : null;
        const ms = a.milestone ? milestoneOf(boot, a.milestone) : null;
        const parent = a.parent ? taskOf(boot, a.parent) : null;
        const q = a.query?.toLowerCase();
        const hits = boot.tasks.filter(
          (t) =>
            (!projectId || t.projectId === projectId) &&
            (!ms || t.milestoneId === ms.id) &&
            (!parent || t.parentId === parent.id) &&
            (a.status ? a.status.includes(t.status) : a.includeDone || t.status !== 'done') &&
            (a.includeDocs || !t.doc) &&
            (!q || t.title.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q)),
        );
        const limit = a.limit ?? 100;
        return { total: hits.length, tasks: hits.slice(0, limit).map((t) => brief(boot, t)) };
      }),
  );

  server.registerTool(
    'get_task',
    {
      title: tx('mcp.readTask'),
      description: tx('mcp.oneTaskInFullDescription'),
      inputSchema: { task: key.describe(tx('mcp.idOrNumberOfThe')) },
      annotations: { readOnlyHint: true },
    },
    (a) =>
      safely(() => {
        const boot = load();
        return detail(boot, taskOf(boot, a.task));
      }),
  );

  server.registerTool(
    'create_task',
    {
      title: tx('mcp.createTask'),
      description:
        tx('mcp.createsATaskItAlways') +
        tx('mcp.anyOtherPlaceMilestoneGroup') +
        tx('mcp.userSimplyOmitFieldsYou'),
      inputSchema: {
        title: z.string().min(1).max(500),
        desc: opt(z.string().max(200_000)).describe(tx('mcp.descriptionInMarkdown')),
        projectId: opt(z.string()).describe(tx('mcp.projectIdOrNameRequired')),
        status: opt(z.enum(TASK_STATUS)).describe(STATUS_HELP),
        prio: opt(z.number().int().min(0).max(3)).describe(PRIO_HELP),
        markId: opt(z.string()),
        tags: opt(z.array(z.string().min(1).max(60))),
        deps: opt(z.array(key)).describe(tx('mcp.tasksThisOneWaitsFor')),
      },
    },
    (a) =>
      safely(() => {
        const boot = load();
        if (!a.projectId) throw new Error(tx('mcp.projectidIsMissing'));

        // Neues liegt pauschal lose im Backlog („Unsortiert“) – einsortiert wird in der App.
        const input: Record<string, unknown> = {
          projectId: projectOf(boot, a.projectId),
          title: a.title,
          parentId: null,
          milestoneId: null,
          groupId: null,
          doc: false,
        };
        if (a.markId) known(boot.marks, a.markId);
        for (const f of ['desc', 'status', 'prio', 'markId'] as const) {
          if (a[f] !== undefined) input[f] = a[f];
        }
        input['tags'] = withLabel(a.tags ?? [], AI_CREATED);
        if (a.deps) input['deps'] = a.deps.map((d) => taskOf(boot, d).id);

        const created = create(ctx, 'task', input) as Task;
        changed({ type: 'upsert', kind: 'task', object: created }, created.projectId);
        const after = load();
        return detail(after, taskOf(after, created.id));
      }),
  );

  server.registerTool(
    'update_task',
    {
      title: tx('mcp.changeTask'),
      description:
        tx('mcp.changesATaskOnlyThe') +
        tx('mcp.asTheyAreTagsAnd') +
        tx('mcp.andRemainToChangeThe', AI_CREATED, AI_UPDATED) +
        tx('mcp.milestoneOrGroupidWithThe', NONE) +
        tx('mcp.landsInTheBacklogAlso', NONE),
      inputSchema: {
        task: key.describe(tx('mcp.idOrNumberOfThe')),
        title: opt(z.string().min(1).max(500)),
        desc: opt(z.string().max(200_000)).describe(tx('mcp.descriptionInMarkdown')),
        status: opt(z.enum(TASK_STATUS)).describe(STATUS_HELP),
        prio: opt(z.number().int().min(0).max(3)).describe(PRIO_HELP),
        doc: opt(z.boolean()).describe(tx('mcp.documentationPageInsteadOfA')),
        markId: opt(z.string().max(64)).describe(tx('mcp.markNone', NONE)),
        tags: opt(z.array(z.string().min(1).max(60))),
        deps: opt(z.array(key)).describe(tx('mcp.tasksThisOneWaitsFor')),
        parent: opt(z.string().max(64)).describe(tx('mcp.newParentTaskNone', NONE)),
        milestone: opt(z.string().max(64)).describe(tx('mcp.newMilestoneNone', NONE)),
        groupId: opt(z.string().max(64)).describe(tx('mcp.newGroupNone', NONE)),
        projectId: opt(z.string()).describe(tx('mcp.intoAnotherProjectIdOr')),
        version: opt(z.number().int().positive()).describe(tx('mcp.expectedVersionWithoutItThe')),
      },
    },
    (a) =>
      safely(() => {
        let boot = load();
        const t = taskOf(boot, a.task);
        let version = a.version ?? t.version;
        const { task: _t, version: _v, parent, milestone, groupId, projectId, deps, ...rest } = a;
        const fields = { ...rest, markId: unlessNone(rest.markId) };
        if (fields.markId) known(boot.marks, fields.markId);
        const group = unlessNone(groupId);
        if (group) known(boot.groups, group);

        // Erst der Ort: `move` nimmt den ganzen Teilbaum mit.
        const relocate = parent !== undefined || milestone !== undefined || groupId !== undefined;
        const moving = relocate || projectId !== undefined;
        if (moving) {
          const target = relocate
            ? {
                parentId: parent && parent !== NONE ? taskOf(boot, parent).id : null,
                milestoneId: milestone && milestone !== NONE ? milestoneOf(boot, milestone).id : null,
                groupId: group ?? null,
              }
            : { parentId: t.parentId, milestoneId: t.milestoneId, groupId: t.groupId };
          const moved = move(ctx, t.id, version, {
            ...target,
            ...(projectId !== undefined ? { projectId: projectOf(boot, projectId) } : {}),
          }) as Task;
          changed({ type: 'reload', reason: tx('mcp.movedViaMcp') }, t.projectId, moved.projectId);
          version = moved.version;
          boot = load();
        }

        const changes: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(fields)) if (v !== undefined) changes[k] = v;
        if (deps) changes['deps'] = deps.map((d) => taskOf(boot, d).id);

        // Wer über MCP etwas geändert hat, hinterlässt ein Label. Die KI-Labels
        // bleiben auch dann, wenn `tags` die Liste ersetzt.
        if (moving || Object.keys(changes).length) {
          const kept = t.tags.filter((x) => x === AI_CREATED || x === AI_UPDATED);
          const tags = withLabel([...((changes['tags'] as string[] | undefined) ?? t.tags), ...kept], AI_UPDATED);
          if (changes['tags'] || !t.tags.includes(AI_UPDATED)) changes['tags'] = tags;
        }

        if (Object.keys(changes).length) {
          const updated = patch(ctx, 'task', t.id, version, changes);
          changed(
            // Der Status einer Unteraufgabe kann den der Eltern-Aufgaben mitziehen.
            inBootstrap(ctx, 'task', t.id) && !('status' in changes && (updated as Task).parentId)
              ? { type: 'upsert', kind: 'task', object: updated }
              : { type: 'reload', reason: tx('mcp.changedViaMcp') },
            (updated as Task).projectId,
          );
          boot = load();
        }
        return detail(boot, taskOf(boot, t.id));
      }),
  );

  return server;
}
