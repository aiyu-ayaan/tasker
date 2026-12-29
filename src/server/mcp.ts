import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Hono } from 'hono';
import { tx } from '../shared/i18n/index.js';
import { readable } from './access.js';
import { seen, type Agent } from './agents.js';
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
export async function handleMcp(ctx: DbCtx, user: User, api: Api, req: Request, agent: Agent | null = null): Promise<Response> {
  /** Everything the tools see and accept comes from here: the user's own projects and those shared with them, as far as the agent may see them. */
  const server = buildServer(() => loadBootstrap(ctx, seen(ctx, agent, readable(ctx, user.id))), api);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

/** The data routes as this person. */
function dataAs(data: Hono, user: User, agent: Agent | null) {
  const app = new Hono<{ Variables: { user: User; viaToken: boolean; agent: Agent | null } }>();
  app.use('*', async (c, next) => {
    c.set('user', user);
    // Not `viaToken`: that is the narrow set for editor add-ons.
    c.set('viaToken', false);
    c.set('agent', agent);
    await next();
  });
  app.route('/', data);
  return app;
}

/** The data routes, called as this person without going through the network. */
export function apiFor(data: Hono, user: User, agent: Agent | null = null): Api {
  const app = dataAs(data, user, agent);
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
  GET: /^\/(bootstrap|agent\/access|trash|archive|bilder|drawings|changelog\/[^/]+|people\/[^/]+|design\/verlauf\/[^/]+)$/,
  POST: /^\/(agent\/requests|texts|move|bulk|duplicate|convert|convert-milestone|checklist|bilder|files|design\/gliederung|kind\/[^/]+(\/[^/]+\/(archive|restore))?|trash\/[^/]+\/restore)$/,
  PATCH: /^\/kind\/[^/]+\/[^/]+$/,
  DELETE: /^\/kind\/[^/]+\/[^/]+$/,
};

export async function handleBridge(data: Hono, user: User, req: Request, agent: Agent | null): Promise<Response> {
  const url = new URL(req.url);
  url.pathname = url.pathname.replace(/^\/mcp\/api/, '');
  if (!BRIDGE[req.method]?.test(url.pathname)) return Response.json({ error: tx('routes.notFound') }, { status: 404 });
  // Not `new Request(url, req)`: hono's request is not undici's, and Node 26 refuses it.
  const init = { method: req.method, headers: req.headers, body: req.body, signal: req.signal, duplex: 'half' };
  return dataAs(data, user, agent).fetch(new Request(url, init));
}
