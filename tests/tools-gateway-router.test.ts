import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { buildRegistry } from '../services/agent-session/src/tools-gateway/registry.ts';
import { ToolRouter } from '../services/agent-session/src/tools-gateway/router.ts';

const base = join(import.meta.dirname, '..', 'services', 'agent-session');
const echoTool = {
  name: 'echo', description: 'Echo a message', inputSchema: { type: 'object', properties: { message: { type: 'string' } } },
  classification: 'read-only', backend: { type: 'in-process', handler: './src/tools-gateway/modules/echo-tool.ts#echo' },
};
const router = (tools: unknown[], contextFor?: ConstructorParameters<typeof ToolRouter>[1]) =>
  new ToolRouter(buildRegistry({ tools }, base), { baseDir: base, ...contextFor });

test('router: an in-process handler runs with mock params and returns its result', async () => {
  const r = await router([echoTool]).call('echo', { message: 'hi' });
  assert.equal(r.isError, false);
  assert.deepEqual(JSON.parse(r.text), { echoed: 'hi', userId: null, length: 2 });
});

test('router: the handler receives the user context set by the gateway', async () => {
  const r = await router([echoTool], { contextFor: () => ({ userId: 'u1', credentials: {} }) }).call('echo', { message: 'x' });
  assert.equal(JSON.parse(r.text).userId, 'u1');
});

test('router: unknown tool, missing export and a throwing handler are error results', async () => {
  assert.equal((await router([echoTool]).call('nope', {})).isError, true);
  const noExport = { ...echoTool, backend: { type: 'in-process', handler: './src/tools-gateway/modules/echo-tool.ts#missing' } };
  const r1 = await router([noExport]).call('echo', {});
  assert.match(r1.text, /not a function/);
  const dir = mkdtempSync(join(tmpdir(), 'h-'));
  writeFileSync(join(dir, 'boom.ts'), 'export async function boom(): Promise<string> { throw new Error("kaput"); }\n');
  const boom = { ...echoTool, backend: { type: 'in-process', handler: join(dir, 'boom.ts') + '#boom' } };
  const r2 = await router([boom]).call('echo', {});
  assert.deepEqual([r2.isError, /kaput/.test(r2.text)], [true, true]);
});

test('gateway end to end: echo registered in config is listed and executes over stdio', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gw-'));
  const cfg = join(dir, 'c.yaml');
  writeFileSync(cfg, `tools:
  - name: echo
    description: Echo a message
    inputSchema: { type: object, properties: { message: { type: string } } }
    classification: read-only
    backend: { type: in-process, handler: ${join(base, 'src/tools-gateway/modules/echo-tool.ts')}#echo }
`);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [join(base, 'src/tools-gateway/stdio.ts')],
    env: { ...process.env, TOOLS_GATEWAY_CONFIG: cfg } as Record<string, string>,
    stderr: 'ignore',
  }));
  assert.deepEqual((await client.listTools()).tools.map((t) => t.name), ['echo']);
  const res = await client.callTool({ name: 'echo', arguments: { message: 'hello' } });
  assert.equal(res.isError, false);
  const first = (res.content as Array<{ text: string }>)[0];
  assert.equal(JSON.parse(first!.text).echoed, 'hello');
  await client.close();
});
