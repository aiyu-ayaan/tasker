import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { connect } from './connect.js';

/**
 * Tasker's tools for agents, run on one's own computer: the server cannot read encrypted projects,
 * so its own MCP endpoint cannot either. The recovery key stays in this process.
 */
async function main(): Promise<void> {
  const { TASKER_URL: url, TASKER_TOKEN: token, TASKER_RECOVERY_KEY: key } = process.env;
  if (!url || !token || !key) throw new Error('TASKER_URL, TASKER_TOKEN and TASKER_RECOVERY_KEY have to be set.');
  const server = await connect(url, token, key);
  await server.connect(new StdioServerTransport());
}

// Standard output belongs to the protocol.
main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
