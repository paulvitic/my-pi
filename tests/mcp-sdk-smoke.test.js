import { test } from 'node:test';
import assert from 'node:assert';

test('MCP SDK server and stdio transport resolve from connection-manager', async () => {
  const { McpServer } = await import('../services/connection-manager/node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.js');
  const { StdioServerTransport } = await import('../services/connection-manager/node_modules/@modelcontextprotocol/sdk/dist/esm/server/stdio.js');
  assert.strictEqual(typeof McpServer, 'function');
  assert.strictEqual(typeof StdioServerTransport, 'function');
});
