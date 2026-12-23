import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { tx } from '../shared/i18n/index.js';
import type { BulkAction, BulkItem } from '../shared/api.js';
import type { Task } from '../shared/model.js';
import { sizeOf } from '../server/imageSize.js';
import type { Api } from '../server/mcpBasics.js';
import { buildServer } from '../server/mcpServer.js';
import type { Bootstrap } from '../server/repo.js';

/** The web client keeps things here. This process forgets them when it ends. */
function memory(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}

/** Name under which the client keeps the account key. Here there is only one person. */
const ME = 'me';

/** The tools on top of the web client's own requests, so there is one place that seals and opens. */
export async function connect(url: string, token: string, recoveryKey: string, send: typeof fetch = fetch): Promise<McpServer> {
  Object.assign(globalThis, { location: { pathname: '/', search: '', hash: '' }, localStorage: memory(), sessionStorage: memory() });
  const base = url.replace(/\/(mcp)?\/*$/, '');
  globalThis.fetch = ((path: string, init?: RequestInit) =>
    send(`${base}/mcp${path}`, { ...init, headers: { ...(init?.headers as Record<string, string>), authorization: `Bearer ${token}` } })) as typeof fetch;
  // Only now: they look for the browser when they are loaded.
  const { api: client, request, ApiError } = await import('../client/api.js');
  const keyring = await import('../client/keyring.js');
  const { checklistToSubtasks } = await import('../client/sealedWork.js');
  const { sealer } = await import('../client/sealer.js');
  if (!(await keyring.enterAccountKey(ME, recoveryKey))) throw new Error('TASKER_RECOVERY_KEY is not the recovery key of this account.');

  const load = async (): Promise<Bootstrap> => (await client.bootstrap(null, (body) => keyring.unlock(ME, body))) as unknown as Bootstrap;

  /** What the server does by reading a text, the client has to do in an encrypted project. */
  const instead = async (method: string, path: string, body: unknown): Promise<unknown> => {
    const { pathname, searchParams: q } = new URL(path, 'http://x');
    const at = `${method} ${pathname}`;
    if (at === 'GET /archive') {
      const [text, projectId] = [q.get('q'), q.get('projectId')];
      return client.archivePage({ offset: Number(q.get('offset') ?? 0), ...(text ? { q: text } : {}), ...(projectId ? { projectId } : {}) });
    }
    if (body instanceof FormData) {
      const file = body.get(at === 'POST /bilder' ? 'bild' : 'file') as File;
      const projectId = String(body.get(at === 'POST /bilder' ? 'projekt' : 'projectId'));
      if (at === 'POST /files') return client.addFile(projectId, file);
      const size = sizeOf(Buffer.from(await file.arrayBuffer()));
      if (!size) throw new Error('This is not a PNG or WebP picture.');
      return client.addImage({ projectId, name: file.name, blob: file, thumb: file, ...size });
    }
    if (at === 'POST /bulk') {
      const { items, action } = body as { items: BulkItem[]; action: BulkAction };
      return client.bulk(items, action);
    }
    const { id } = (body ?? {}) as { id?: string };
    if (id && sealer.projectOf(id) && (at === 'POST /checklist' || at === 'POST /duplicate')) {
      const task = (await load()).tasks.find((t) => t.id === id) as Task;
      return at === 'POST /checklist' ? checklistToSubtasks(task) : client.duplicate(id, tx('repo.copy', task.title).slice(0, 500));
    }
    return request(`/api${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  };
  const api: Api = async (method, path, body) => {
    try {
      return await instead(method, path, body);
    } catch (e) {
      throw e instanceof ApiError && e.status === 409 ? new Error(tx('mcp.changedElsewhereInTheMeantime')) : e;
    }
  };

  // What is encrypted has to be known before the first tool runs.
  await load();
  return buildServer(load, api);
}
