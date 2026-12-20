import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { buildRegistry } from '../services/agent-session/src/tools-gateway/registry.ts';
import { ToolRouter } from '../services/agent-session/src/tools-gateway/router.ts';
import { MOCK_RESULTS, startMockMcpServer } from './helpers/mock-mcp-server.ts';

const base = join(import.meta.dirname, '..', 'services', 'agent-session');
const mock = await startMockMcpServer();
after(() => mock.close());

const tool = (url: string, timeoutMs?: number) => ({
  name: 'mock_search', description: 'Search', inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
  classification: 'read-only', backend: { type: 'http-service', url, ...(timeoutMs ? { timeoutMs } : {}) },
});
const routerFor = (url: string, timeoutMs?: number) => new ToolRouter(buildRegistry({ tools: [tool(url, timeoutMs)] }, base), { baseDir: base });

test('http: a call is proxied to the standalone MCP service and the result relayed', async () => {
  mock.mode = 'ok';
  const r = await routerFor(mock.url).call('mock_search', { query: 'cats' });
  assert.equal(r.isError, false);
  assert.deepEqual(JSON.parse(r.text), { query: 'cats', results: MOCK_RESULTS });
});

test('http: an upstream tool error comes back as an error result', async () => {
  mock.mode = 'error';
  const r = await routerFor(mock.url).call('mock_search', { query: 'x' });
  assert.equal(r.isError, true);
  assert.match(r.text, /upstream exploded/);
});

test('http: a backend that is down gives a clear error, not a crash', async () => {
  const dead = await startMockMcpServer();
  const url = dead.url;
  await dead.close();
  const r = await routerFor(url).call('mock_search', { query: 'x' });
  assert.equal(r.isError, true);
  assert.match(r.text, /unavailable|refused/);
});

test('http: a backend that never answers is cut off at the timeout', async () => {
  mock.mode = 'hang';
  const started = Date.now();
  const r = await routerFor(mock.url, 400).call('mock_search', { query: 'x' });
  assert.equal(r.isError, true);
  assert.match(r.text, /timed out/);
  assert.ok(Date.now() - started < 3000, 'returned promptly');
  mock.mode = 'ok';
});
