import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { channelBody, isBackupName, scheduleBody, targetBody } from '../shared/backup.js';
import { tx } from '../shared/i18n/index.js';
import { BackupError } from './backupZip.js';
import { UPLOAD, type Backups } from './backup.js';

/** Setting backups up, making and fetching them. `app.ts` lets only administrators in; `owner` checks more for what replaces everything. */
export function backupRoutes(b: Backups, owner: (c: Context, password: string | null) => Promise<Response | null>): Hono {
  const app = new Hono();
  const invalid = (c: Context): Response => c.json({ error: tx('index.invalidRequest') }, 400);
  const missing = (c: Context): Response => c.json({ error: tx('index.notFound') }, 404);
  const busy = (c: Context): Response => c.json({ error: tx('backup.busy') }, 409);
  const read = async <T extends z.ZodType>(c: Context, body: T): Promise<z.infer<T> | null> => {
    const parsed = body.safeParse(await c.req.json().catch(() => null));
    return parsed.success ? parsed.data : null;
  };
  /** Answers with everything as it is then. */
  const change = (c: Context, what: () => boolean | void): Response => {
    try {
      return what() === false ? missing(c) : c.json(b.overview());
    } catch (e) {
      if (e instanceof BackupError) return c.json({ error: e.message }, 400);
      throw e;
    }
  };

  app.get('/', (c) => c.json(b.overview()));
  app.put('/schedule', async (c) => {
    const s = await read(c, scheduleBody);
    return s ? change(c, () => b.setSchedule(s)) : invalid(c);
  });

  for (const [list, body] of [['targets', targetBody], ['channels', channelBody]] as const) {
    const saved = async (c: Context, id: string | null): Promise<Response> => {
      const x = await read(c, body);
      return x ? change(c, () => b.save(list, id, x as never)) : invalid(c);
    };
    app.post(`/${list}`, (c) => saved(c, null));
    app.put(`/${list}/:id`, (c) => saved(c, c.req.param('id')));
    app.delete(`/${list}/:id`, (c) => change(c, () => b.remove(list, c.req.param('id'))));
    app.post(`/${list}/:id/test`, async (c) => c.json({ error: await b.test(list, c.req.param('id')), overview: b.overview() }));
  }

  /** It goes on by itself; `running` in the overview says for how long. */
  app.post('/run', (c) => (b.backUp() ? c.json(b.overview(), 202) : busy(c)));

  app.get('/files', async (c) => c.json({ places: await b.files() }));
  app.get('/files/:target/:name', async (c) => {
    const [place, name] = [b.placeAt(c.req.param('target')), c.req.param('name')];
    if (!place || !isBackupName(name)) return missing(c);
    try {
      return c.body(await place.get(name), 200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${name}"` });
    } catch (e) {
      console.error('backup:', e);
      return missing(c);
    }
  });

  app.post('/upload', async (c) => {
    const refused = await owner(c, null);
    if (refused) return refused;
    if (b.overview().running) return busy(c);
    if (!c.req.raw.body) return invalid(c);
    return c.json({ size: await b.receive(c.req.raw.body) });
  });
  app.post('/restore', async (c) => {
    const r = await read(c, z.object({ target: z.string().max(64), name: z.string().max(200), password: z.string().min(1).max(200) }));
    if (!r) return invalid(c);
    if (r.target !== UPLOAD && !isBackupName(r.name)) return missing(c);
    const refused = await owner(c, r.password);
    if (refused) return refused;
    return b.restore(r.target, r.name) ? c.json(b.overview(), 202) : busy(c);
  });

  return app;
}
