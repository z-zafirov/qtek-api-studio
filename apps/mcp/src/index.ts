import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { McpConfigError, loadMcpConfig, type McpConfig } from './config.js';
import { createStudioMcpServer } from './server.js';
import { createStudioClient } from './studio-client.js';

// stdout is the MCP channel: anything for a person goes to stderr.
let config: McpConfig;
try {
  config = loadMcpConfig(process.env);
} catch (error) {
  if (!(error instanceof McpConfigError)) throw error;
  console.error(error.message);
  process.exit(1);
}
const server = createStudioMcpServer({ client: createStudioClient({ baseUrl: config.studioUrl }) });
await server.connect(new StdioServerTransport());
