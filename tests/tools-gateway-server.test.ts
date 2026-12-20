import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createGatewayServer, GATEWAY_SERVER_NAME } from '../services/agent-session/src/tools-gateway/index.ts';
import type { ToolRegistration } from '../services/agent-session/src/tools-gateway/types.ts';

async function connect(registry?: ReadonlyMap<string, ToolRegistration>) {
  const server = createGatewayServer(registry ? { registry } : {});
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, close: () => client.close() };
}

test('gateway: starts and answers a tool listing (empty registry)', async () => {
  const { client, close } = await connect();
  assert.equal(GATEWAY_SERVER_NAME, 'agent-tools-gateway');
  assert.deepEqual((await client.listTools()).tools, []);
  await close();
});

test('gateway: lists registered tools with their read-only hint', async () => {
  const reg = new Map<string, ToolRegistration>([
    ['x_read', { name: 'x_read', description: 'd', inputSchema: { type: 'object' }, classification: 'read-only', backend: { type: 'in-process', handler: 'h' } }],
    ['x_write', { name: 'x_write', description: 'd', inputSchema: { type: 'object' }, classification: 'mutation-gated', backend: { type: 'in-process', handler: 'h' } }],
  ]);
  const { client, close } = await connect(reg);
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map((t) => [t.name, t.annotations?.readOnlyHint]), [['x_read', true], ['x_write', false]]);
  await close();
});

test('gateway: calling an unknown tool returns an error result, not a crash', async () => {
  const { client, close } = await connect();
  const res = await client.callTool({ name: 'nope', arguments: {} });
  assert.equal(res.isError, true);
  await close();
});

test('gateway: the stdio entry starts and responds to a tool listing', async () => {
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'test', version: '0.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [new URL('../services/agent-session/src/tools-gateway/stdio.ts', import.meta.url).pathname],
    stderr: 'ignore',
  });
  await client.connect(transport);
  assert.deepEqual((await client.listTools()).tools, []);
  await client.close();
});

test('gateway: tools from the config file appear in the tool list; an invalid config stops it', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const dir = mkdtempSync(join(tmpdir(), 'gw-'));
  const entry = new URL('../services/agent-session/src/tools-gateway/stdio.ts', import.meta.url).pathname;
  const cfg = join(dir, 'c.yaml');
  writeFileSync(cfg, `tools:
  - name: mock_search
    description: Search
    inputSchema: { type: object }
    classification: read-only
    backend: { type: http-service, url: "http://127.0.0.1:9/mcp" }
`);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env: { ...process.env, TOOLS_GATEWAY_CONFIG: cfg } as Record<string, string>, stderr: 'ignore' }));
  assert.deepEqual((await client.listTools()).tools.map((t) => t.name), ['mock_search']);
  await client.close();

  const bad = join(dir, 'bad.yaml');
  writeFileSync(bad, 'tools: [{ name: Bad }]\n');
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [entry], { env: { ...process.env, TOOLS_GATEWAY_CONFIG: bad }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /lower_snake_case/);
});
