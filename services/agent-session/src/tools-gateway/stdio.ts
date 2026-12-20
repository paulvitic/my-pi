/**
 * Stdio entry for the tools gateway MCP server. The agent session spawns this as an MCP
 * server (see ENABLE_TOOLS_GATEWAY). stdout is the protocol channel: diagnostics go to stderr.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createGatewayServer, GATEWAY_SERVER_NAME } from './index.ts';

console.log = console.error;
console.info = console.error;

const server = createGatewayServer();
await server.connect(new StdioServerTransport());
console.error(`[${GATEWAY_SERVER_NAME}] ready`);

const shutdown = (): void => { void server.close().finally(() => process.exit(0)); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
