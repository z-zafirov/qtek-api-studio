import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { StudioClient } from './studio-client.js';
import { registerStudioTools } from './tools.js';
import { APP_VERSION, SERVER_NAME } from './version.js';

export function createStudioMcpServer(deps: { client: StudioClient }): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: APP_VERSION });
  registerStudioTools(server, deps.client);
  return server;
}
