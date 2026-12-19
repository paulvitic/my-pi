/** The MCP navigate tool outlasts the extension's wait for the user (task 6.2). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = join(import.meta.dirname, '..');
const url = (...p: string[]): string => pathToFileURL(join(root, ...p)).href;
const SDK = ['services', 'connection-manager', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm'];

interface Call { name: string; params: Record<string, unknown>; timeoutMs: number | undefined }

async function run(): Promise<{ calls: Call[]; tools: { name: string; description?: string }[]; call(name: string, args?: Record<string, unknown>): Promise<unknown> }> {
  const mod = (await import(url('services', 'connection-manager', 'mcp-server.js'))) as {
    createMcpServer(c: unknown): { connect(t: unknown): Promise<void> };
    NAVIGATE_TIMEOUT_MS: number;
  };
  const { Client } = (await import(url(...SDK, 'client', 'index.js'))) as { Client: new (i: unknown) => { connect(t: unknown): Promise<void>; callTool(a: unknown): Promise<unknown>; listTools(): Promise<{ tools: { name: string; description?: string }[] }> } };
  const { InMemoryTransport } = (await import(url(...SDK, 'inMemory.js'))) as { InMemoryTransport: { createLinkedPair(): [unknown, unknown] } };
  const calls: Call[] = [];
  const control = {
    dispatchCommand: async (name: string, params: Record<string, unknown>, timeoutMs?: number) => {
      calls.push({ name, params, timeoutMs });
      return { outcome: 'success', data: { url: params['url'], title: 't', text: '', elements: [] } };
    },
    getStatus: () => ({ paired: true, pendingProposals: 0, pendingCommands: 0 }),
  };
  const server = mod.createMcpServer(control);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 't', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { calls, tools: (await client.listTools()).tools, call: (name, args = {}) => client.callTool({ name, arguments: args }) };
}

test('navigate gets a time limit longer than the extension\'s 60 s wait; read-page keeps the short one', async () => {
  const m = await run();
  await m.call('navigate', { url: 'https://example.org/' });
  await m.call('read-page');
  const nav = m.calls.find((c) => c.name === 'navigate')!;
  const read = m.calls.find((c) => c.name === 'read-page')!;
  assert.equal(nav.timeoutMs, 75_000);
  assert.ok(nav.timeoutMs! > 60_000 + 1_000, 'must exceed the wait plus the one-second page wait');
  assert.equal(read.timeoutMs, 20_000);
});

test('the navigate tool description tells the agent it may wait for the user', async () => {
  const m = await run();
  const nav = m.tools.find((t) => t.name === 'navigate')!;
  assert.match(nav.description ?? '', /needs the user's permission in the extension/);
  assert.match(nav.description ?? '', /waits up to a minute/);
});
