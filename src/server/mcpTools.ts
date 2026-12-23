import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Hono } from 'hono';
import { z } from 'zod';
import { KINDS, bulkBody, createSchemas, patchSchemas, type Kind } from '../shared/api.js';
import type { Task } from '../shared/model.js';
import type { User } from './auth.js';
import { AI_CREATED, AI_UPDATED, find, key, milestoneOf, opt, projectOf, safely, taskOf, unlessNone, withLabel, type Api } from './mcpBasics.js';
import { GUIDE } from './mcpGuide.js';
import type { Bootstrap } from './repo.js';
import { tx } from '../shared/i18n/index.js';

/** The data routes, called as this person without going through the network. */
export function apiFor(data: Hono, user: User): Api {
  const app = new Hono<{ Variables: { user: User; viaToken: boolean } }>();
  app.use('*', async (c, next) => {
    c.set('user', user);
    // Not `viaToken`: that is the narrow set for editor add-ons.
    c.set('viaToken', false);
    await next();
  });
  app.route('/', data);
  return async (method, path, body) => {
    const form = body instanceof FormData;
    const res = await app.request(path, {
      method,
      ...(body === undefined ? {} : form ? { body } : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    });
    const answer = (await res.json().catch(() => null)) as { error?: string } | null;
    if (!res.ok) throw new Error(res.status === 409 ? tx('mcp.changedElsewhereInTheMeantime') : (answer?.error ?? tx('mcp.error')));
    return answer;
  };
}

/** Where the objects of a kind stand in the start package. */
const LISTS = {
  project: 'projects',
  mark: 'marks',
  group: 'groups',
  release: 'releases',
  stage: 'stages',
  heading: 'headings',
  milestone: 'milestones',
  task: 'tasks',
  pillar: 'pillars',
  term: 'terms',
  catalog: 'catalogs',
  note: 'notes',
} as const satisfies Record<Kind, keyof Bootstrap>;

type Item = { id: string; version: number; projectId?: string; releaseId?: string | null; title?: string; name?: string; desc?: string; tags?: string[] };
const listOf = (boot: Bootstrap, kind: Kind): Item[] => boot[LISTS[kind]] as unknown as Item[];

function itemOf(boot: Bootstrap, kind: Kind, k: string): Item {
  if (kind === 'task') return taskOf(boot, k);
  if (kind === 'milestone') return milestoneOf(boot, k);
  const id = kind === 'project' ? projectOf(boot, k) : k;
  const item = listOf(boot, kind).find((x) => x.id === id);
  if (!item) throw new Error(tx('mcp.unknownId', k));
  return item;
}

const REFS = new Set(['projectId', 'parentId', 'milestoneId', 'groupId', 'releaseId', 'sectionId', 'markId', 'deps', 'pillars']);

/** Turns names, $numbers and the keys of `create_many` in the fields that hold ids into ids. */
function withIds(boot: Bootstrap, fields: Record<string, unknown>, made = new Map<string, string>()): Record<string, unknown> {
  const one = (field: string, v: unknown): unknown => {
    if (typeof v !== 'string') return v;
    if (v.startsWith('@')) {
      const id = made.get(v.slice(1));
      if (!id) throw new Error(tx('mcp.unknownKey', v));
      return id;
    }
    if (field === 'projectId') return projectOf(boot, v);
    if (v.startsWith('$')) return (find(boot.tasks, v) ?? milestoneOf(boot, v)).id;
    return v;
  };
  return Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k, !REFS.has(k) ? v : Array.isArray(v) ? v.map((x) => one(k, x)) : one(k, v)]),
  );
}

const CUT = 200;
const cut = (item: Item): Item =>
  item.desc && item.desc.length > CUT ? { ...item, desc: `${item.desc.slice(0, CUT)}…` } : item;

const kind = z.enum(KINDS);
const fieldsOf = z.record(z.string(), z.unknown());
const READ = { readOnlyHint: true };
/** Can be taken back: it goes to the trash or the archive. */
const REMOVES = { destructiveHint: true };

export function registerMore(server: McpServer, load: () => Bootstrap, api: Api): void {
  const about = <N extends 'guide' | 'list_items' | 'get_item' | 'create_item' | 'create_many' | 'update_item' | 'delete_item' | 'archive' | 'move_task' | 'bulk_tasks' | 'convert' | 'list_archive' | 'get_changelog' | 'list_trash' | 'restore_trash' | 'set_outline' | 'section_history' | 'people' | 'list_images' | 'get_drawings' | 'upload'>(name: N) => ({
    title: tx(`mcp.tool.${name}`),
    description: tx(`mcp.tool.${name}.d`),
  });

  server.registerTool(
    'guide',
    { ...about('guide'), inputSchema: { topic: opt(z.enum(['overview', 'markdown', 'migrate', 'fields'])) }, annotations: READ },
    ({ topic = 'overview' }) =>
      safely(() =>
        topic === 'fields'
          ? Object.fromEntries(
              KINDS.map((k) => [
                k,
                { create: z.toJSONSchema(createSchemas[k], { io: 'input' }), update: z.toJSONSchema(patchSchemas[k], { io: 'input' }) },
              ]),
            )
          : GUIDE[topic],
      ),
  );

  /* ------------------------------------------------------- Any kind of object */

  server.registerTool(
    'list_items',
    { ...about('list_items'), inputSchema: { kind, projectId: opt(z.string()), query: opt(z.string().max(200)) }, annotations: READ },
    (a) =>
      safely(() => {
        const boot = load();
        const project = a.projectId ? projectOf(boot, a.projectId) : null;
        const releases = new Set(boot.releases.filter((r) => r.projectId === project).map((r) => r.id));
        const q = a.query?.toLowerCase();
        const items = listOf(boot, a.kind).filter(
          (x) =>
            (!project || x.projectId === project || x.id === project || ((a.kind === 'stage' || a.kind === 'heading') && releases.has(x.releaseId ?? ''))) &&
            (!q || `${x.title ?? x.name ?? ''}\n${x.desc ?? ''}`.toLowerCase().includes(q)),
        );
        return { total: items.length, items: items.map(cut) };
      }),
  );

  server.registerTool('get_item', { ...about('get_item'), inputSchema: { kind, id: key }, annotations: READ }, (a) =>
    safely(() => itemOf(load(), a.kind, a.id)),
  );

  const make = async (k: Kind, fields: Record<string, unknown>, made?: Map<string, string>): Promise<Item> => {
    const input = withIds(load(), fields, made);
    if (k === 'task') input['tags'] = withLabel((input['tags'] as string[] | undefined) ?? [], AI_CREATED);
    return (await api('POST', `/kind/${k}`, input)) as Item;
  };

  server.registerTool('create_item', { ...about('create_item'), inputSchema: { kind, fields: fieldsOf } }, (a) => safely(() => make(a.kind, a.fields)));

  server.registerTool(
    'create_many',
    { ...about('create_many'), inputSchema: { items: z.array(z.object({ kind, key: opt(z.string().min(1).max(60)), fields: fieldsOf })).min(1).max(100) } },
    (a) =>
      safely(async () => {
        const made = new Map<string, string>();
        const created: { kind: Kind; id: string; ref?: number; title: string; key?: string }[] = [];
        for (const [i, item] of a.items.entries()) {
          try {
            const x = (await make(item.kind, item.fields, made)) as Item & { ref?: number };
            if (item.key) made.set(item.key, x.id);
            created.push({ kind: item.kind, id: x.id, title: x.title ?? x.name ?? '', ...(x.ref ? { ref: x.ref } : {}), ...(item.key ? { key: item.key } : {}) });
          } catch (e) {
            return { created, error: tx('mcp.stoppedAt', i, item.kind, e instanceof Error ? e.message : '') };
          }
        }
        return { created };
      }),
  );

  server.registerTool(
    'update_item',
    {
      ...about('update_item'),
      inputSchema: { kind, id: key, changes: opt(fieldsOf), append: opt(z.string().max(200_000)), version: opt(z.number().int().positive()) },
    },
    (a) =>
      safely(async () => {
        const boot = load();
        const item = itemOf(boot, a.kind, a.id);
        const changes = withIds(boot, a.changes ?? {});
        if (a.append !== undefined) {
          if (item.desc === undefined) throw new Error(tx('mcp.onlyWithText', a.kind));
          const before = (changes['desc'] as string | undefined) ?? item.desc;
          changes['desc'] = before ? `${before.trimEnd()}\n\n${a.append}` : a.append;
        }
        if (a.kind === 'task') {
          const kept = (item as Task).tags.filter((x) => x === AI_CREATED || x === AI_UPDATED);
          changes['tags'] = withLabel([...((changes['tags'] as string[] | undefined) ?? (item as Task).tags), ...kept], AI_UPDATED);
        }
        return cut((await api('PATCH', `/kind/${a.kind}/${item.id}`, { version: a.version ?? item.version, changes })) as Item);
      }),
  );

  server.registerTool('delete_item', { ...about('delete_item'), inputSchema: { kind, id: key }, annotations: REMOVES }, (a) =>
    safely(async () => {
      await api('DELETE', `/kind/${a.kind}/${itemOf(load(), a.kind, a.id).id}`);
      return { ok: true, note: tx('mcp.trashed') };
    }),
  );

  /* ---------------------------------------------------------------- Planning */

  server.registerTool(
    'archive',
    { ...about('archive'), inputSchema: { kind: z.enum(['task', 'milestone']), id: key, restore: opt(z.boolean()) }, annotations: REMOVES },
    (a) =>
      safely(async () => {
        // What is archived is not among the active ones, so there it has to be the id.
        await api('POST', `/kind/${a.kind}/${a.restore ? a.id : itemOf(load(), a.kind, a.id).id}/${a.restore ? 'restore' : 'archive'}`);
        return { ok: true };
      }),
  );

  server.registerTool(
    'move_task',
    {
      ...about('move_task'),
      inputSchema: {
        task: key,
        parent: opt(key),
        milestone: opt(key),
        groupId: opt(key),
        projectId: opt(z.string()),
        releaseId: opt(key),
        doc: opt(z.boolean()),
        index: opt(z.number().int().min(0)),
      },
    },
    (a) =>
      safely(async () => {
        const boot = load();
        const t = taskOf(boot, a.task);
        const [parent, milestone] = [unlessNone(a.parent), unlessNone(a.milestone)];
        return api('POST', '/move', {
          id: t.id,
          version: t.version,
          parentId: parent ? taskOf(boot, parent).id : null,
          milestoneId: milestone ? milestoneOf(boot, milestone).id : null,
          groupId: unlessNone(a.groupId) ?? null,
          ...(a.projectId ? { projectId: projectOf(boot, a.projectId) } : {}),
          ...(a.releaseId ? { releaseId: unlessNone(a.releaseId) } : {}),
          ...(a.doc !== undefined ? { doc: a.doc } : {}),
          ...(a.index !== undefined ? { index: a.index } : {}),
        });
      }),
  );

  server.registerTool(
    'bulk_tasks',
    { ...about('bulk_tasks'), inputSchema: { tasks: z.array(key).min(1).max(1000), action: bulkBody.shape.action }, annotations: REMOVES },
    (a) =>
      safely(async () => {
        const boot = load();
        const items = a.tasks.map((k) => taskOf(boot, k)).map(({ id, version }) => ({ id, version }));
        const done = (await api('POST', '/bulk', { items, action: a.action })) as { count: number };
        return { count: done.count };
      }),
  );

  server.registerTool('convert', { ...about('convert'), inputSchema: { id: key, to: z.enum(['milestone', 'task', 'subtasks', 'duplicate']) } }, (a) =>
    safely(() => {
      const { id, version } = itemOf(load(), a.to === 'task' ? 'milestone' : 'task', a.id);
      if (a.to === 'duplicate') return api('POST', '/duplicate', { id });
      return api('POST', { milestone: '/convert', task: '/convert-milestone', subtasks: '/checklist' }[a.to], { id, version });
    }),
  );

  server.registerTool('get_changelog', { ...about('get_changelog'), inputSchema: { releaseId: key }, annotations: READ }, (a) =>
    safely(() => api('GET', `/changelog/${encodeURIComponent(a.releaseId)}`)),
  );

  server.registerTool(
    'list_archive',
    {
      ...about('list_archive'),
      inputSchema: { query: opt(z.string().max(200)), projectId: opt(z.string()), offset: opt(z.number().int().min(0)) },
      annotations: READ,
    },
    (a) =>
      safely(() => {
        const q = new URLSearchParams({ offset: String(a.offset ?? 0) });
        if (a.query) q.set('q', a.query);
        if (a.projectId) q.set('projectId', projectOf(load(), a.projectId));
        return api('GET', `/archive?${q}`);
      }),
  );

  server.registerTool('list_trash', { ...about('list_trash'), annotations: READ }, () => safely(() => api('GET', '/trash')));

  server.registerTool('restore_trash', { ...about('restore_trash'), inputSchema: { id: key } }, (a) =>
    safely(async () => {
      await api('POST', `/trash/${encodeURIComponent(a.id)}/restore`);
      return { ok: true };
    }),
  );

  /* ------------------------------------------------------------- Design book */

  server.registerTool(
    'set_outline',
    { ...about('set_outline'), inputSchema: { projectId: z.string(), rows: z.array(z.object({ section: key, level: z.number().int().min(1).max(3) })).max(5000) } },
    (a) =>
      safely(async () => {
        const boot = load();
        const rows = a.rows.map((r) => ({ id: taskOf(boot, r.section).id, level: r.level }));
        await api('POST', '/design/gliederung', { projectId: projectOf(boot, a.projectId), rows });
        return { ok: true };
      }),
  );

  server.registerTool('section_history', { ...about('section_history'), inputSchema: { section: key }, annotations: READ }, (a) =>
    safely(() => api('GET', `/design/verlauf/${taskOf(load(), a.section).id}`)),
  );

  /* ------------------------------------------------------- People and uploads */

  server.registerTool('people', { ...about('people'), inputSchema: { projectId: z.string() }, annotations: READ }, (a) =>
    safely(() => api('GET', `/people/${projectOf(load(), a.projectId)}`)),
  );

  server.registerTool('list_images', { ...about('list_images'), inputSchema: { projectId: z.string() }, annotations: READ }, (a) =>
    safely(async () => {
      const id = projectOf(load(), a.projectId);
      const all = (await api('GET', '/bilder')) as { images: { projectId: string }[]; folders: { projectId: string | null }[] };
      return { images: all.images.filter((x) => x.projectId === id), folders: all.folders.filter((x) => x.projectId === id) };
    }),
  );

  server.registerTool('get_drawings', { ...about('get_drawings'), inputSchema: { of: key }, annotations: READ }, (a) =>
    safely(() => {
      const boot = load();
      const task = find(boot.tasks, a.of);
      return api('GET', task ? `/drawings?taskId=${task.id}` : `/drawings?milestoneId=${milestoneOf(boot, a.of).id}`);
    }),
  );

  server.registerTool(
    'upload',
    { ...about('upload'), inputSchema: { projectId: z.string(), name: z.string().min(1).max(200), base64: z.base64().max(8_000_000) } },
    (a) =>
      safely(async () => {
        const project = projectOf(load(), a.projectId);
        const image = /\.(png|webp)$/i.exec(a.name)?.[1]?.toLowerCase();
        const file = new File([Buffer.from(a.base64, 'base64')], a.name, image ? { type: `image/${image}` } : {});
        const form = new FormData();
        const label = a.name.replace(/[[\]\n]/g, '');
        if (image) {
          form.set('bild', file);
          form.set('projekt', project);
          form.set('name', a.name);
          const { id } = (await api('POST', '/bilder', form)) as { id: string };
          return { id, markdown: `![${label}](/api/bilder/${id})` };
        }
        form.set('file', file);
        form.set('projectId', project);
        const { id, url } = (await api('POST', '/files', form)) as { id: string; url: string };
        return { id, markdown: `[${label}](${url})` };
      }),
  );
}
