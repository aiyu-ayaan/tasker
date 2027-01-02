import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import { readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { DATABASE_PATH, HOST, LIVE_SECRET, LIVE_URL, LOCAL_KEY, PORT, PRODUCTION, warnIfNotPersistent } from './env.js';
import { appDb, getMeta, recordBoot, restored, setMeta } from './db.js';
import { forgetLive, uploadRestored } from './afterRestore.js';
import { startBackups } from './backup.js';
import { startGithub } from './github.js';
import { buildApp } from './app.js';
import { claimUnowned } from './access.js';
import { packStoredDrawings } from './drawings.js';
import { ensureSidequestGroups, repairStamps } from './sidequests.js';
import { appEvents } from './events.js';
import { startLive } from './live.js';
import { runMigrations } from './migrate.js';
import { flattenSections } from './design.js';
import { adoptAll, kickSync, sweepStore, syncImages } from './images.js';
import { imageStore } from './imageStore.js';
import { serverOwner, createResetLink, createUser, listUsers, purgeExpiredSessions } from './auth.js';
import { startTrash } from './trash.js';
import { tx } from '../shared/i18n/index.js';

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
      tx('index.abortImagesAreStillIn', stranded) +
        tx('index.startOnceWithTheVersion'),
    );
    process.exit(1);
  }
}
runMigrations();
if (process.argv[2] === 'reset-password') {
  // For an administrator who is locked out: whoever can run this on the server owns it anyway.
  const email = process.argv[3]?.trim().toLowerCase();
  const user = email ? listUsers(appDb).find((u) => u.email === email) : serverOwner(appDb);
  console.log(user ? tx('auth.resetLink', user.email, createResetLink(appDb, user.id)) : tx('auth.noSuchAccount'));
  process.exit(user ? 0 : 1);
}
// Nach dem Entfernen der Bildspalten einmal aufräumen – erst dann wird die Datei kleiner.
if (!getMeta('bildspaltenVacuum')) {
  appDb.sqlite.exec('VACUUM');
  // Im WAL-Betrieb landet das Ergebnis erst mit dem Checkpoint in der Datei selbst.
  appDb.sqlite.pragma('wal_checkpoint(TRUNCATE)');
  setMeta('bildspaltenVacuum', new Date().toISOString());
  console.log(tx('index.databaseShrunkAfterMovingThe'));
}
purgeExpiredSessions(appDb);
// On Android the user is only a number the system gave the app.
if (LOCAL_KEY && !serverOwner(appDb)) await createUser(appDb, { email: 'me@tasker.local', name: process.platform === 'android' ? 'Me' : userInfo().username, password: null });
{
  // What was there before there were several accounts belongs to the owner of the server.
  const owner = serverOwner(appDb);
  if (owner) claimUnowned(appDb, owner.id);
  else console.warn(tx('auth.noAccountYet'));
}
{
  // Zeichnungen gepackt ablegen – einmalig für den Bestand, danach ohne Wirkung.
  const packed = packStoredDrawings(appDb);
  if (packed.drawings || packed.trash) {
    console.log(tx('index.drawingsPackedInStockIn', packed.drawings, packed.trash));
  }
}
// Jedes Projekt hat seine Nebenquests – auch die von vor dieser Version.
ensureSidequestGroups(appDb);
// Das Designbuch kennt höchstens drei Ebenen – was aus der alten Doku tiefer steht, rückt hoch.
flattenSections(appDb);
{
  const repaired = repairStamps(appDb);
  if (repaired) console.log(tx('index.releaseStampsCleanedUp', repaired));
}
const boot = recordBoot();
{
  // Bilder bleiben in ihrem Projekt: Verweise über Projektgrenzen werden zu Kopien.
  const adopted = adoptAll(appDb);
  if (adopted) console.log(tx('index.imagesOfOtherProjectsAdopted', adopted));
}
const store = imageStore(appDb);
if (restored) console.log(tx('backup.restored'));
await uploadRestored(DATABASE_PATH, store);
if (PRODUCTION && store.kind !== 'bucket') {
  console.warn(
    tx('index.warningNoImageStoreBucket') +
      tx('index.inRailwayConnectTheBucket'),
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
        tx('index.imageStoreCopied', store.kind, r.copied) +
          tx('index.deletedWithoutProjectRemovedErrors', r.deleted, r.orphans, r.errors),
      );
    }
    const swept = await sweepStore(appDb);
    if (swept) console.log(tx('index.imageStoreOrphanedFilesRemoved', swept));
  } catch (e) {
    console.error(tx('index.imageSyncAtStartupFailed'), e);
  }
})();
// Was ein fehlgeschlagener Durchgang liegen ließ, holt der nächste nach.
setInterval(() => kickSync(appDb, 0), 5 * 60_000).unref();

const live = LIVE_SECRET ? startLive(appDb, appEvents, { url: new URL(LIVE_URL), secret: LIVE_SECRET }) : null;
if (!live) console.warn(tx('index.noLiveServer'));
else if (restored) void forgetLive(appDb, live.live);

// Whatever started the server (Docker, for instance) starts it again, and that puts the backup in place.
const backups = startBackups(appDb, { restart: () => setTimeout(() => process.exit(0), 1000) });

const github = startGithub(appDb, appEvents, { clientId: process.env['TASKER_GITHUB_CLIENT_ID']?.trim(), alone: !!LOCAL_KEY });
// What has lain in the trash for 30 days goes for good.
startTrash(appDb, appEvents);

const app = buildApp(appDb, appEvents, {
  ...(live ? { live: live.live } : {}),
  signup: process.env['TASKER_SIGNUP'] !== '0',
  backups,
  github,
  localKey: LOCAL_KEY,
  address: (c) => getConnInfo(c).remote.address,
  status: { database: DATABASE_PATH, imageStore: store.kind, boots: boot.boots, firstBootAt: boot.firstBootAt },
});

/* ------------------------------------------------------------- Oberfläche */

// Im Produktivbetrieb liefert dieser Server auch das gebaute Frontend aus –
// ein einziger Railway-Service statt zweier. In der Entwicklung macht das Vite.
if (PRODUCTION) {
  // Read each time: after a build under a running server, a page from before would ask for files that are gone.
  const html = (name: string): string => readFileSync(`dist/client/${name}`, 'utf8');
  // Names in `assets` carry a hash and never change; everything else is asked for again, so that an update arrives.
  app.use('/*', async (c, next) => {
    await next();
    if (!c.res.headers.has('cache-control')) c.header('cache-control', c.req.path.startsWith('/assets/') && c.res.ok ? 'public, max-age=31536000, immutable' : 'no-cache');
  });
  app.get('/admin', (c) => c.html(html('admin/index.html')));
  app.use('/*', serveStatic({ root: './dist/client', precompressed: true }));
  // One of an older version must not get the page: the browser would remember that as the file.
  app.get('/assets/*', (c) => c.notFound());
  app.get('/*', (c) => c.html(html('index.html'))); // SPA-Fallback
}

const server = serve({ fetch: app.fetch, hostname: HOST, port: PORT }, (info) => {
  console.log(tx('index.taskerIsRunningOnHttp', HOST, info.port, DATABASE_PATH));
});
if (live) server.on('upgrade', live.upgrade);
