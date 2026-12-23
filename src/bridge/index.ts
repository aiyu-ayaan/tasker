import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { connect } from './connect.js';

/**
 * Tasker's tools for agents, run on one's own computer: the server stores the texts of encrypted
 * projects sealed, and its own MCP endpoint hands them out like that. This process opens and seals them.
 */
async function main(): Promise<void> {
  const { TASKER_URL: url, TASKER_TOKEN: token } = process.env;
  if (!url || !token) throw new Error('TASKER_URL and TASKER_TOKEN have to be set.');
  const server = await connect(url, token);
  await server.connect(new StdioServerTransport());
}

// Standard output belongs to the protocol.
main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
