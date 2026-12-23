import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Hono } from 'hono';
import { tx } from '../shared/i18n/index.js';
import { readable } from './access.js';
import type { User } from './auth.js';
import type { DbCtx } from './db.js';
import type { Api } from './mcpBasics.js';
import { buildServer } from './mcpServer.js';
import { loadBootstrap } from './repo.js';

/**
 * Der MCP-Endpunkt: Tasker für Claude Code und andere MCP-Clients. Die
 * Anmeldung (Bearer-Token) liegt davor, siehe app.ts.
 *
 * Zustandslos: jede Anfrage bekommt ihren eigenen Server samt Transport. Das
 * kostet fast nichts und erspart Sitzungen, die ein Neustart ohnehin verlöre.
 */
export async function handleMcp(ctx: DbCtx, user: User, api: Api, req: Request): Promise<Response> {
  /** Everything the tools see and accept comes from here: the user's own projects and those shared with them. */
  const server = buildServer(() => loadBootstrap(ctx, readable(ctx, user.id)), api);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

/** The data routes as this person. */
function dataAs(data: Hono, user: User): Hono<{ Variables: { user: User; viaToken: boolean } }> {
  const app = new Hono<{ Variables: { user: User; viaToken: boolean } }>();
  app.use('*', async (c, next) => {
    c.set('user', user);
    // Not `viaToken`: that is the narrow set for editor add-ons.
    c.set('viaToken', false);
    await next();
  });
  app.route('/', data);
  return app;
}

/** The data routes, called as this person without going through the network. */
export function apiFor(data: Hono, user: User): Api {
  const app = dataAs(data, user);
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

/**
 * What the bridge for encrypted projects (`src/bridge`) needs: the routes behind the tools. The start data has the keys.
 * As with the tools themselves, nothing that shares, touches accounts or cannot be taken back (`/steps` can purge).
 */
const BRIDGE: Record<string, RegExp> = {
  GET: /^\/(bootstrap|trash|archive|bilder|drawings|changelog\/[^/]+|people\/[^/]+|design\/verlauf\/[^/]+)$/,
  POST: /^\/(texts|move|bulk|duplicate|convert|convert-milestone|checklist|bilder|files|design\/gliederung|kind\/[^/]+(\/[^/]+\/(archive|restore))?|trash\/[^/]+\/restore)$/,
  PATCH: /^\/kind\/[^/]+\/[^/]+$/,
  DELETE: /^\/kind\/[^/]+\/[^/]+$/,
};

export async function handleBridge(data: Hono, user: User, req: Request): Promise<Response> {
  const url = new URL(req.url);
  url.pathname = url.pathname.replace(/^\/mcp\/api/, '');
  if (!BRIDGE[req.method]?.test(url.pathname)) return Response.json({ error: tx('routes.notFound') }, { status: 404 });
  return dataAs(data, user).fetch(new Request(url, req));
}
