import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createGatewayCore, type GatewayCoreOptions } from './core.ts';

/** The MCP server name; Pi exposes its tools as `mcp__agent_tools_gateway__<tool>`. */
export const GATEWAY_SERVER_NAME = 'agent-tools-gateway';

export type GatewayOptions = GatewayCoreOptions;

/** Builds the gateway MCP server. The caller connects it to a transport (stdio in production). */
export function createGatewayServer(options: GatewayOptions = {}): Server {
  const core = createGatewayCore(options);
  const server = new Server({ name: GATEWAY_SERVER_NAME, version: '0.1.0' }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: core.tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: { readOnlyHint: t.classification === 'read-only' },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const result = await core.call(request.params.name, request.params.arguments ?? {});
    return { isError: result.isError, content: [{ type: 'text' as const, text: result.text }] };
  });

  return server;
}
