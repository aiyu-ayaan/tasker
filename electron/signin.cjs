// Signing in with Google and the like happens in the system's browser (RFC 8252): the providers refuse
// windows of apps, and there the person is signed in already. The browser hands a code back to a port
// that is open here only for this; the server takes it from nobody without the secret it began with.
const { createHash, randomBytes } = require('node:crypto');
const { createServer } = require('node:http');

const WAIT_MS = 10 * 60_000;
let waiting = null;

/** The provider's address on the server if `url` begins such a sign-in, otherwise `null`. */
const signInUrl = (url) => (/^\/api\/oauth\/\w+$/.test(new URL(url).pathname) ? new URL(url) : null);

/**
 * Opens the browser and waits. Resolves to `null` when `session` is signed in, or to what went wrong.
 * Beginning again gives up the earlier attempt, which then never resolves.
 */
function signInOutside({ url, session, open, done, failed }) {
  waiting?.close();
  const verifier = randomBytes(32).toString('base64url');
  return new Promise((resolve, reject) => {
    const http = createServer(async (req, res) => {
      const code = new URL(req.url, 'http://127.0.0.1').searchParams.get('code');
      if (!code) return void res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' }).end(done);
      http.close();
      try {
        const answer = await session.fetch(`${url.origin}/api/oauth/exchange`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code, verifier, link: url.searchParams.get('link') === '1' }),
        });
        resolve(answer.ok ? null : ((await answer.json().catch(() => null))?.error ?? failed));
      } catch {
        resolve(failed);
      }
    });
    waiting = http;
    http.on('error', reject);
    http.listen(0, '127.0.0.1', () => {
      const to = new URL(url);
      to.searchParams.set('app', `http://127.0.0.1:${http.address().port}/`);
      to.searchParams.set('challenge', createHash('sha256').update(verifier).digest('base64url'));
      open(to.href);
      setTimeout(() => http.close(), WAIT_MS).unref();
    });
  });
}

module.exports = { signInOutside, signInUrl };
