import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { buildRegistry, findUnreachableServices, loadRegistry, RegistryConfigError } from '../services/agent-session/src/tools-gateway/registry.ts';

const base = join(import.meta.dirname, '..', 'services', 'agent-session');
const schema = { type: 'object' };
const inProc = { name: 'echo', description: 'd', inputSchema: schema, classification: 'read-only', backend: { type: 'in-process', handler: './src/tools-gateway/types.ts#x' } };
const http = { name: 'search', description: 'd', inputSchema: schema, classification: 'read-only', backend: { type: 'http-service', url: 'http://127.0.0.1:9/mcp' }, credentialType: 'github_pat' };

test('registry: the shipped config file is valid and starts empty', () => {
  assert.equal(loadRegistry(join(base, 'tools-gateway.config.yaml')).size, 0);
});

test('registry: valid in-process and http tools load as a typed map', () => {
  const reg = buildRegistry({ tools: [inProc, http] }, base);
  assert.deepEqual([...reg.keys()], ['echo', 'search']);
  assert.equal(reg.get('search')?.credentialType, 'github_pat');
});

test('registry: missing handler file or malformed handler is rejected', () => {
  const bad = (handler: string) => buildRegistry({ tools: [{ ...inProc, backend: { type: 'in-process', handler } }] }, base);
  assert.throws(() => bad('./nope.ts#x'), /handler file not found/);
  assert.throws(() => bad('./src/tools-gateway/types.ts'), /<file>#<export>/);
});

test('registry: bad url, bad fields and duplicates are rejected with the tool named', () => {
  const withBackend = (backend: unknown) => buildRegistry({ tools: [{ ...http, backend }] }, base);
  assert.throws(() => withBackend({ type: 'http-service', url: 'not a url' }), /valid http\(s\) "url"/);
  assert.throws(() => withBackend({ type: 'http-service', url: 'ftp://x' }), /valid http\(s\) "url"/);
  assert.throws(() => buildRegistry({ tools: [{ ...http, name: 'Bad-Name' }] }, base), /lower_snake_case/);
  assert.throws(() => buildRegistry({ tools: [{ ...http, classification: 'x' }] }, base), /classification/);
  assert.throws(() => buildRegistry({ tools: [{ ...http, credentialType: 'x' }] }, base), /credentialType/);
  assert.throws(() => buildRegistry({ tools: [http, http] }, base), /registered twice/);
  assert.throws(() => buildRegistry({}, base), RegistryConfigError);
});

test('registry: an unreachable service URL still loads but is reported by the startup probe', async () => {
  const reg = buildRegistry({ tools: [inProc, http] }, base);
  assert.deepEqual(await findUnreachableServices(reg, async () => false), ['search']);
  assert.deepEqual(await findUnreachableServices(reg, async () => true), []);
});

test('registry: approval metadata is accepted on mutation-gated tools only and validated', () => {
  const gated = { ...http, name: 'make', classification: 'mutation-gated' };
  const reg = buildRegistry({ tools: [{ ...gated, approval: { description: 'Create {branch}', hint: 'Cannot be undone', timeoutMs: 1000 } }] }, base);
  assert.deepEqual(reg.get('make')?.approval, { description: 'Create {branch}', hint: 'Cannot be undone', timeoutMs: 1000 });
  assert.throws(() => buildRegistry({ tools: [{ ...http, approval: {} }] }, base), /only applies to mutation-gated/);
  assert.throws(() => buildRegistry({ tools: [{ ...gated, approval: { timeoutMs: -1 } }] }, base), /timeoutMs/);
  assert.throws(() => buildRegistry({ tools: [{ ...gated, approval: { description: '' } }] }, base), /description/);
  assert.equal(buildRegistry({ tools: [gated] }, base).get('make')?.approval, undefined);
});

test('registry: the development mock config is valid', () => {
  const reg = loadRegistry(join(base, 'tools-gateway.config.mock.yaml'));
  assert.deepEqual([...reg.keys()], ['mock_search']);
});
