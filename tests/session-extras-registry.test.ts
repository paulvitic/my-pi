import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { buildSessionExtrasConfig, buildRegistry, findUnreachableServices, loadSessionExtrasConfig, RegistryConfigError } from '../services/agent-session/src/session-extras/registry.ts';

const base = join(import.meta.dirname, '..', 'services', 'agent-session');
const schema = { type: 'object' };
const tool = { name: 'echo', description: 'd', inputSchema: schema, classification: 'read-only', handler: './src/session-extras/types.ts#x' };
const service = { name: 'github', url: 'http://127.0.0.1:9/mcp', credentialType: 'github_pat', readOnlyTools: ['search'], approvals: { create_branch: { description: 'Create {branch}', hint: 'Cannot be undone', timeoutMs: 1000 } } };

test('registry: the shipped config file is valid and starts empty', () => {
  const cfg = loadSessionExtrasConfig(join(base, 'session-extras.config.yaml'));
  assert.equal(cfg.tools.size, 0);
  assert.equal(cfg.services.length, 0);
});

test('registry: the development mock config is valid', () => {
  const cfg = loadSessionExtrasConfig(join(base, 'session-extras.config.mock.yaml'));
  assert.deepEqual(cfg.services.map((s) => s.name), ['mock']);
  assert.deepEqual(cfg.services[0]!.readOnlyTools, ['mock_search']);
});

test('registry: in-process tools and services load; both lists are optional', () => {
  const cfg = buildSessionExtrasConfig({ tools: [tool], services: [service] }, base);
  assert.deepEqual([...cfg.tools.keys()], ['echo']);
  assert.equal(cfg.services[0]!.credentialType, 'github_pat');
  assert.deepEqual(cfg.services[0]!.approvals['create_branch'], { description: 'Create {branch}', hint: 'Cannot be undone', timeoutMs: 1000 });
  assert.equal(buildSessionExtrasConfig({}, base).services.length, 0);
  assert.equal(buildSessionExtrasConfig({ services: [{ name: 'x', url: 'http://h/mcp' }] }, base).services[0]!.readOnlyTools.length, 0);
});

test('registry: handler problems are rejected, and remote services must go under services', () => {
  const bad = (handler: unknown) => buildRegistry({ tools: [{ ...tool, handler }] }, base);
  assert.throws(() => bad('./nope.ts#x'), /handler file not found/);
  assert.throws(() => bad('./src/session-extras/types.ts'), /<file>#<export>/);
  assert.throws(() => bad(undefined), /services:/);
});

test('registry: bad fields and duplicates are rejected with the tool or service named', () => {
  assert.throws(() => buildRegistry({ tools: [{ ...tool, name: 'Bad-Name' }] }, base), /lower_snake_case/);
  assert.throws(() => buildRegistry({ tools: [{ ...tool, classification: 'x' }] }, base), /classification/);
  assert.throws(() => buildRegistry({ tools: [{ ...tool, credentialType: 'x' }] }, base), /credentialType/);
  assert.throws(() => buildRegistry({ tools: [tool, tool] }, base), /registered twice/);
  assert.throws(() => buildSessionExtrasConfig({ services: [{ ...service, url: 'not a url' }] }, base), /valid http\(s\) "url"/);
  assert.throws(() => buildSessionExtrasConfig({ services: [{ ...service, url: 'ftp://x' }] }, base), /valid http\(s\) "url"/);
  assert.throws(() => buildSessionExtrasConfig({ services: [{ ...service, name: 'Bad' }] }, base), /lower_snake_case/);
  assert.throws(() => buildSessionExtrasConfig({ services: [service, service] }, base), /registered twice/);
  assert.throws(() => buildSessionExtrasConfig({ services: [{ ...service, timeoutMs: -1 }] }, base), /timeoutMs/);
  assert.throws(() => buildSessionExtrasConfig({ services: [{ ...service, readOnlyTools: 'search' }] }, base), /readOnlyTools/);
  assert.throws(() => buildSessionExtrasConfig({ services: [{ ...service, approvals: { search: {} } }] }, base), /read-only, so it cannot have approval/);
  assert.throws(() => buildSessionExtrasConfig('nope', base), RegistryConfigError);
});

test('registry: approval metadata on in-process tools is for mutation-gated tools only, and validated', () => {
  const gated = { ...tool, name: 'make', classification: 'mutation-gated' };
  const reg = buildRegistry({ tools: [{ ...gated, approval: { description: 'Create {branch}', hint: 'h', timeoutMs: 1000 } }] }, base);
  assert.deepEqual(reg.get('make')?.approval, { description: 'Create {branch}', hint: 'h', timeoutMs: 1000 });
  assert.throws(() => buildRegistry({ tools: [{ ...tool, approval: {} }] }, base), /only applies to mutation-gated/);
  assert.throws(() => buildRegistry({ tools: [{ ...gated, approval: { timeoutMs: -1 } }] }, base), /timeoutMs/);
  assert.throws(() => buildRegistry({ tools: [{ ...gated, approval: { description: '' } }] }, base), /description/);
});

test('registry: an unreachable service still loads but is reported by the startup probe', async () => {
  const cfg = buildSessionExtrasConfig({ services: [service] }, base);
  assert.deepEqual(await findUnreachableServices(cfg.services, async () => false), ['github']);
  assert.deepEqual(await findUnreachableServices(cfg.services, async () => true), []);
});
