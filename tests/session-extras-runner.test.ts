import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRegistry } from '../services/agent-session/src/session-extras/registry.ts';
import { ToolRunner } from '../services/agent-session/src/session-extras/runner.ts';

const base = join(import.meta.dirname, '..', 'services', 'agent-session');
const echoTool = {
  name: 'echo', description: 'Echo a message', inputSchema: { type: 'object', properties: { message: { type: 'string' } } },
  classification: 'read-only', handler: './src/session-extras/modules/echo-tool.ts#echo',
};
const runner = (tools: unknown[], contextFor?: ConstructorParameters<typeof ToolRunner>[1]) =>
  new ToolRunner(buildRegistry({ tools }, base), { baseDir: base, ...contextFor });

test('runner: an in-process handler runs with mock params and returns its result', async () => {
  const r = await runner([echoTool]).call('echo', { message: 'hi' });
  assert.equal(r.isError, false);
  assert.deepEqual(JSON.parse(r.text), { echoed: 'hi', userId: null, length: 2 });
});

test('runner: the handler receives the user context set by session extras', async () => {
  const r = await runner([echoTool], { contextFor: () => ({ userId: 'u1', credentials: {} }) }).call('echo', { message: 'x' });
  assert.equal(JSON.parse(r.text).userId, 'u1');
});

test('runner: unknown tool, missing export and a throwing handler are error results', async () => {
  assert.equal((await runner([echoTool]).call('nope', {})).isError, true);
  const noExport = { ...echoTool, handler: './src/session-extras/modules/echo-tool.ts#missing' };
  assert.match((await runner([noExport]).call('echo', {})).text, /not a function/);
  const dir = mkdtempSync(join(tmpdir(), 'h-'));
  writeFileSync(join(dir, 'boom.ts'), 'export async function boom(): Promise<string> { throw new Error("kaput"); }\n');
  const boom = { ...echoTool, handler: join(dir, 'boom.ts') + '#boom' };
  const r2 = await runner([boom]).call('echo', {});
  assert.deepEqual([r2.isError, /kaput/.test(r2.text)], [true, true]);
});
