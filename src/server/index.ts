import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { DATABASE_PATH, HOST, PORT, PRODUCTION, warnIfNotPersistent } from './env.js';
import { appDb, getMeta, recordBoot, setMeta } from './db.js';
import { dataRoutes } from './routes.js';
import { packStoredDrawings } from './drawings.js';
import { ensureSidequestGroups, repairStamps } from './sidequests.js';
import { appEvents } from './events.js';
import { handleMcp } from './mcp.js';
import { createToken, listTokens, revokeToken, tokenValid } from './tokens.js';
import { runMigrations } from './migrate.js';
import { flattenSections } from './design.js';
import { adoptAll, kickSync, sweepStore, syncImages } from './images.js';
import { imageStore } from './imageStore.js';
import { getSettings } from './settings.js';
import {
  SESSION_COOKIE,
  bootstrapAccount,
  changePassword,
  checkPassword,
  createSession,
  destroySession,
  getAccount,
  loginLocked,
  purgeExpiredSessions,
  sessionValid,
  updateAccount,
} from './auth.js';

warnIfNotPersistent();
{
  /**
   * Die Migration 0027 wirft die Bildspalten der Datenbank weg. Stehen darin
   * noch Bytes, die nie in die Ablage umgezogen sind, wären sie verloren –
   * dann lieber gar nicht starten.
   */
  const hasBlobs = (appDb.sqlite.prepare("SELECT name FROM pragma_table_info('image')").all() as { name: string }[])
    .some((c) => c.name === 'bytes');
  const stranded = hasBlobs
    ? (appDb.sqlite.prepare('SELECT COUNT(*) AS n FROM image WHERE bytes IS NOT NULL').get() as { n: number }).n
    : 0;
  if (stranded) {
    console.error(
      `ABBRUCH: ${stranded} Bilder liegen noch in der Datenbank und nicht in der Ablage. ` +
        'Erst mit dem Stand vor dem Entfernen der Bildspalten starten, damit sie umziehen.',
    );
    process.exit(1);
  }
}
runMigrations();
// Nach dem Entfernen der Bildspalten einmal aufräumen – erst dann wird die Datei kleiner.
if (!getMeta('bildspaltenVacuum')) {
  appDb.sqlite.exec('VACUUM');
  // Im WAL-Betrieb landet das Ergebnis erst mit dem Checkpoint in der Datei selbst.
  appDb.sqlite.pragma('wal_checkpoint(TRUNCATE)');
  setMeta('bildspaltenVacuum', new Date().toISOString());
  console.log('Datenbank nach dem Umzug der Bilder verkleinert.');
}
await bootstrapAccount();
purgeExpiredSessions();
{
  // Zeichnungen gepackt ablegen – einmalig für den Bestand, danach ohne Wirkung.
  const packed = packStoredDrawings(appDb);
  if (packed.drawings || packed.trash) {
    console.log(`Zeichnungen gepackt: ${packed.drawings} im Bestand, ${packed.trash} im Papierkorb.`);
  }
}
// Jedes Projekt hat seine Nebenquests – auch die von vor dieser Version.
ensureSidequestGroups(appDb);
// Das Designbuch kennt höchstens drei Ebenen – was aus der alten Doku tiefer steht, rückt hoch.
flattenSections(appDb);
{
  const repaired = repairStamps(appDb);
  if (repaired) console.log(`Release-Stempel aufgeräumt: ${repaired}`);
}
const boot = recordBoot();
{
  // Bilder bleiben in ihrem Projekt: Verweise über Projektgrenzen werden zu Kopien.
  const adopted = adoptAll(appDb);
  if (adopted) console.log(`Bilder anderer Projekte als Kopie übernommen: ${adopted} Einträge.`);
}
const store = imageStore(appDb);
if (PRODUCTION && store.kind !== 'bucket') {
  console.warn(
    'WARNUNG: Keine Bild-Ablage (Bucket) eingerichtet – Bilder landen im Ordner neben der Datenbank. ' +
      'Verbinde in Railway den Bucket mit diesem Dienst (Stil „AWS SDK (Generic)“).',
  );
}
/**
 * Der Abgleich mit der Ablage läuft im Hintergrund: er holt nach, was ein
 * früherer Durchgang liegen ließ, und räumt verwaiste Dateien weg.
 */
void (async () => {
  try {
    const r = await syncImages(appDb);
    if (r.copied || r.deleted || r.orphans || r.errors) {
      console.log(
        `Bild-Ablage (${store.kind}): ${r.copied} kopiert, ` +
          `${r.deleted} gelöscht, ${r.orphans} ohne Projekt entfernt, ${r.errors} Fehler.`,
      );
    }
    const swept = await sweepStore(appDb);
    if (swept) console.log(`Bild-Ablage: ${swept} verwaiste Dateien entfernt.`);
  } catch (e) {
    console.error('Bild-Abgleich beim Start fehlgeschlagen:', e);
  }
})();
// Was ein fehlgeschlagener Durchgang liegen ließ, holt der nächste nach.
setInterval(() => kickSync(appDb, 0), 5 * 60_000).unref();

const app = new Hono<{ Variables: { viaToken: boolean } }>();

/**
 * Sicherheits-Header für alles. Die CSP ist das Netz unter der Beschreibung:
 * die kommt auch von außen (MCP, Token, Import) und wird als HTML gezeigt.
 * Freigegeben ist nur, was die Oberfläche braucht – Google Fonts, dazu esm.sh,
 * von wo Excalidraw Schriften nachlädt, die nicht im Bündel liegen. Für dessen
 * Schrift-Untermengen beim Export braucht es WASM und `new Function`; das
 * Wichtigste bleibt trotzdem verboten: Skripte im HTML und Event-Attribute.
 */
app.use(
  '*',
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-eval'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://esm.sh'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'", 'data:', 'blob:', 'https://esm.sh'],
      workerSrc: ["'self'", 'blob:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
  }),
);

/**
 * Der Absender für die Login-Sperre. Auf Railway steht er im letzten Eintrag
 * von X-Forwarded-For – den hängt der Proxy selbst an, davor kann der Absender
 * schreiben, was er will. Ohne Proxy gilt die Adresse der Verbindung.
 */
const clientOf = (c: Context): string =>
  c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim() || getConnInfo(c).remote.address || '?';

/* ------------------------------------------------------------ Öffentliches */

// Railway prüft damit, ob der Container lebt – bewusst ohne Details.
app.get('/api/health', (c) => c.json({ ok: true, now: new Date().toISOString() }));

const loginBody = z.object({
  email: z.string().min(1).max(200),
  password: z.string().min(1).max(200),
  keepSignedIn: z.boolean().default(false),
});

app.post('/api/login', async (c) => {
  const client = clientOf(c);
  const locked = loginLocked(client);
  if (locked) {
    return c.json({ error: `Zu viele Versuche. Bitte in ${Math.ceil(locked / 60)} Minuten erneut.` }, 429);
  }

  const parsed = loginBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Ungültige Anfrage.' }, 400);

  const { email, password, keepSignedIn } = parsed.data;
  if (!(await checkPassword(email, password, client))) {
    return c.json({ error: 'E-Mail oder Passwort stimmt nicht.' }, 401);
  }

  const session = createSession(keepSignedIn, c.req.header('user-agent'));
  setCookie(c, SESSION_COOKIE, session.token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: PRODUCTION,
    path: '/',
    ...(session.maxAgeSeconds ? { maxAge: session.maxAgeSeconds } : {}),
  });
  return c.json({ account: getAccount() });
});

/* ------------------------------------------------------------------- MCP */

/**
 * Für Claude Code und andere MCP-Clients. Statt der Sitzung gilt hier ein
 * Zugangs-Token aus dem Profil, als `Authorization: Bearer tsk_…`.
 */
app.all('/mcp', async (c) => {
  if (!tokenValid(appDb, c.req.header('authorization'))) {
    return c.json({ error: 'Ungültiges oder fehlendes Token.' }, 401, {
      'WWW-Authenticate': 'Bearer realm="tasker"',
    });
  }
  return handleMcp(appDb, appEvents, c.req.raw);
});

/* ------------------------------------------------- Ab hier nur angemeldet */

/**
 * Clients ohne Browser (etwa das Godot-Addon) kommen statt mit der Sitzung mit
 * einem Zugangs-Token. Das gilt nur für die hier genannten Routen, je Methode:
 * eine neue Route ist damit von selbst der Sitzung vorbehalten, bis sie jemand
 * bewusst freigibt – Konto, Passwort und Tokens gehören nie dazu. Freigegeben
 * ist, was das Addon tatsächlich braucht.
 *
 * - GET: Startpaket und Änderungs-Strom; die Einstellungen, von denen ein Token
 *   nur einen Ausschnitt sieht; eine Zeichnung als fertiges Bild, aber nicht
 *   ihre Szene; die Bytes eines Bildes, aber weder Galerie noch Hochladen.
 * - POST: verschieben; eine Aufgabe hereinreichen (der Server legt sie ab);
 *   melden, wie es um „In Godot verfeinern“ steht – den Auftrag gibt nur die
 *   Web-App, mit Sitzung.
 * - PATCH: nur Aufgaben und Milestones, und davon nur die Felder aus
 *   `TOKEN_PATCH_FIELDS` (geprüft in routes.ts).
 * - DELETE: nur über den Eingang Angelegtes, solange es unberührt ist.
 */
const TOKEN_ROUTES: Record<string, RegExp> = {
  GET: /^\/api\/(bootstrap|events|settings|zeichnungsbild|bilder\/[^/]+)$/,
  POST: /^\/api\/(move|intake\/task|godot\/status)$/,
  PATCH: /^\/api\/kind\/(task|milestone)\/[^/]+$/,
  DELETE: /^\/api\/intake\/task\/[^/]+$/,
};

app.use('/api/*', async (c, next) => {
  const forToken = TOKEN_ROUTES[c.req.method]?.test(c.req.path) ?? false;
  const session = sessionValid(getCookie(c, SESSION_COOKIE));
  const viaToken = !session && forToken && tokenValid(appDb, c.req.header('authorization'));
  if (!session && !viaToken) return c.json({ error: 'Nicht angemeldet.' }, 401);
  c.set('viaToken', viaToken);
  await next();
});

/**
 * Per Token gibt es von den Einstellungen nur, was ein Client ausdrücklich
 * braucht – einzeln aufgezählt, damit ein neues Feld nicht von selbst mitgeht.
 * Mit Sitzung antwortet die Route in routes.ts.
 */
app.get('/api/settings', (c, next) =>
  c.get('viaToken') ? c.json({ velocity: getSettings(appDb).velocity }) : next(),
);

app.get('/api/me', (c) => c.json({ account: getAccount() }));

app.post('/api/logout', (c) => {
  destroySession(getCookie(c, SESSION_COOKIE));
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

const accountBody = z.object({
  name: z.string().max(80).optional(),
  avatar: z.string().max(8).optional(),
});

app.patch('/api/account', async (c) => {
  const parsed = accountBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Ungültige Anfrage.' }, 400);
  return c.json({ account: updateAccount(parsed.data) });
});

const passwordBody = z.object({
  current: z.string().min(1).max(200),
  next: z.string().min(8, 'Mindestens 8 Zeichen.').max(200),
});

app.post('/api/password', async (c) => {
  const parsed = passwordBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Ungültige Anfrage.' }, 400);
  }
  if (!(await changePassword(parsed.data.current, parsed.data.next, getCookie(c, SESSION_COOKIE)))) {
    return c.json({ error: 'Aktuelles Passwort stimmt nicht.' }, 403);
  }
  return c.json({ ok: true });
});

const tokenBody = z.object({ name: z.string().min(1).max(80) });

app.get('/api/tokens', (c) => c.json({ tokens: listTokens(appDb) }));

app.post('/api/tokens', async (c) => {
  const parsed = tokenBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Name fehlt.' }, 400);
  return c.json(createToken(appDb, parsed.data.name), 201);
});

app.delete('/api/tokens/:id', (c) =>
  revokeToken(appDb, c.req.param('id')) ? c.json({ ok: true }) : c.json({ error: 'Nicht gefunden.' }, 404),
);

// Betriebsdaten – hinter der Anmeldung, weil sie den Datenbankpfad verraten.
app.get('/api/status', (c) =>
  c.json({
    database: DATABASE_PATH,
    imageStore: store.kind,
    boots: boot.boots,
    firstBootAt: boot.firstBootAt,
  }),
);

app.route('/api', dataRoutes(appDb));

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

/* ------------------------------------------------------------- Oberfläche */

// Im Produktivbetrieb liefert dieser Server auch das gebaute Frontend aus –
// ein einziger Railway-Service statt zweier. In der Entwicklung macht das Vite.
if (PRODUCTION) {
  const indexHtml = readFileSync('dist/client/index.html', 'utf8');
  app.use('/*', serveStatic({ root: './dist/client' }));
  app.get('/*', (c) => c.html(indexHtml)); // SPA-Fallback
}

serve({ fetch: app.fetch, hostname: HOST, port: PORT }, (info) => {
  console.log(`Tasker läuft auf http://${HOST}:${info.port} (Datenbank: ${DATABASE_PATH})`);
});
