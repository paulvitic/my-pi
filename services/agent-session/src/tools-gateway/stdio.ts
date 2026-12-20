/**
 * Stdio entry for the tools gateway MCP server. The agent session spawns this as an MCP
 * server (see ENABLE_TOOLS_GATEWAY). stdout is the protocol channel: diagnostics go to stderr.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { dirname, join, resolve } from 'node:path';
import { createGatewayServer, GATEWAY_SERVER_NAME } from './index.ts';
import { findUnreachableServices, httpProbe, loadRegistry, RegistryConfigError } from './registry.ts';

/** Config file location: TOOLS_GATEWAY_CONFIG, else the file shipped next to the service. */
const configPath = process.env['TOOLS_GATEWAY_CONFIG'] || join(import.meta.dirname, '..', '..', 'tools-gateway.config.yaml');

console.log = console.error;
console.info = console.error;

// Fail fast: an invalid config must stop the gateway, not silently drop tools.
let registry;
try {
  registry = loadRegistry(configPath);
} catch (err) {
  console.error(`[${GATEWAY_SERVER_NAME}] ${err instanceof RegistryConfigError ? err.message : String(err)}`);
  process.exit(1);
}
const server = createGatewayServer({ registry, router: { baseDir: dirname(resolve(configPath)) } });
await server.connect(new StdioServerTransport());
console.error(`[${GATEWAY_SERVER_NAME}] ready with ${registry.size} tool(s): ${[...registry.keys()].join(', ') || 'none'}`);
void findUnreachableServices(registry, httpProbe).then((down) => {
  if (down.length > 0) console.error(`[${GATEWAY_SERVER_NAME}] warning: backend not reachable for: ${down.join(', ')}`);
});

const shutdown = (): void => { void server.close().finally(() => process.exit(0)); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
