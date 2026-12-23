import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { TASK_STATUS, type Task } from '../shared/model.js';
import { readable } from './access.js';
import type { User } from './auth.js';
import type { DbCtx } from './db.js';
import {
  AI_CREATED,
  AI_UPDATED,
  NONE,
  key,
  known,
  milestoneOf,
  opt,
  projectOf,
  safely,
  taskOf,
  unlessNone,
  withLabel,
  type Api,
} from './mcpBasics.js';
import { registerMore } from './mcpTools.js';
import { loadBootstrap, type Bootstrap } from './repo.js';
import { tx } from '../shared/i18n/index.js';

/**
 * Der MCP-Endpunkt: Tasker für Claude Code und andere MCP-Clients. Die
 * Anmeldung (Bearer-Token) liegt davor, siehe index.ts.
 *
 * Zustandslos: jede Anfrage bekommt ihren eigenen Server samt Transport. Das
 * kostet fast nichts und erspart Sitzungen, die ein Neustart ohnehin verlöre.
 *
 * Writing goes through the data routes (`api`), so an agent is allowed exactly what its
 * person is, and an open app sees the change at once. Deleting only moves to the trash;
 * what an agent could be tricked into and nobody could take back is left out: sharing,
 * accounts and emptying the trash.
 */
export async function handleMcp(ctx: DbCtx, user: User, api: Api, req: Request): Promise<Response> {
  const server = buildServer(ctx, user, api);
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

/* ------------------------------------------------------------- Werkzeuge */

function buildServer(ctx: DbCtx, user: User, api: Api): McpServer {
  /** Everything the tools see and accept comes from here: the user's own projects and those shared with them. */
  const load = (): Bootstrap => loadBootstrap(ctx, readable(ctx, user.id));
  const server = new McpServer(
    { name: 'tasker', version: '0.2.0' },
    {
      instructions:
        tx('mcp.taskerIsTheUserS') +
        tx('mcp.byWhichTheyAreReferenced') +
        tx('mcp.listTasksOrGetTask') +
        tx('mcp.newTasksAlwaysLandIn'),
    },
  );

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
            mode: p.mode,
            releases: boot.releases.filter((r) => r.projectId === p.id && !r.archivedAt).map((r) => ({ id: r.id, name: r.name, title: r.title })),
            notes: boot.notes.filter((x) => x.projectId === p.id).length,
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
        parent: opt(z.string().max(64)).describe(tx('mcp.underThisTask')),
        milestone: opt(z.string().max(64)).describe(tx('mcp.inThisMilestone')),
        groupId: opt(z.string().max(64)).describe(tx('mcp.inThisGroup')),
      },
    },
    (a) =>
      safely(async () => {
        const boot = load();
        if (!a.projectId) throw new Error(tx('mcp.projectidIsMissing'));

        const [parent, milestone, group] = [unlessNone(a.parent), unlessNone(a.milestone), unlessNone(a.groupId)];
        if (group) known(boot.groups, group);
        const input: Record<string, unknown> = {
          projectId: projectOf(boot, a.projectId),
          title: a.title,
          parentId: parent ? taskOf(boot, parent).id : null,
          milestoneId: milestone ? milestoneOf(boot, milestone).id : null,
          groupId: group ?? null,
          doc: false,
        };
        if (a.markId) known(boot.marks, a.markId);
        for (const f of ['desc', 'status', 'prio', 'markId'] as const) {
          if (a[f] !== undefined) input[f] = a[f];
        }
        input['tags'] = withLabel(a.tags ?? [], AI_CREATED);
        if (a.deps) input['deps'] = a.deps.map((d) => taskOf(boot, d).id);

        const created = (await api('POST', '/kind/task', input)) as Task;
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
      safely(async () => {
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
          const moved = (await api('POST', '/move', {
            id: t.id,
            version,
            ...target,
            ...(projectId !== undefined ? { projectId: projectOf(boot, projectId) } : {}),
          })) as Task;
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
          await api('PATCH', `/kind/task/${t.id}`, { version, changes });
          boot = load();
        }
        return detail(boot, taskOf(boot, t.id));
      }),
  );

  registerMore(server, load, api);
  return server;
}
