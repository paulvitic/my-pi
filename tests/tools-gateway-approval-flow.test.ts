import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApprovalBroker } from '../services/agent-session/src/tools-gateway/approval-broker.ts';
import { createContextFor } from '../services/agent-session/src/tools-gateway/context.ts';
import { buildRegistry } from '../services/agent-session/src/tools-gateway/registry.ts';
import { renderApprovalDescription, ToolRouter } from '../services/agent-session/src/tools-gateway/router.ts';
import type { ToolRegistration } from '../services/agent-session/src/tools-gateway/types.ts';

// A mutation handler that records that it ran.
const dir = mkdtempSync(join(tmpdir(), 'flow-'));
writeFileSync(join(dir, 'mut.ts'), `export const ran: string[] = [];
export async function make(p: Record<string, unknown>): Promise<string> { ran.push(String(p['branch'])); return 'created ' + String(p['branch']); }
`);
const mod = await import(join(dir, 'mut.ts')) as { ran: string[] };

const gated = (extra: Record<string, unknown> = {}) => ({
  name: 'make_branch', description: 'Create a branch', inputSchema: { type: 'object' }, classification: 'mutation-gated',
  backend: { type: 'in-process', handler: `${join(dir, 'mut.ts')}#make` },
  approval: { description: 'Create branch {branch}', hint: 'Cannot be undone', timeoutMs: 200 }, ...extra,
});
const router = (tools: unknown[], approvals?: ApprovalBroker, extra = {}) =>
  new ToolRouter(buildRegistry({ tools }, dir), { baseDir: dir, ...(approvals ? { approvals } : {}), ...extra });

test('approval flow: approved runs the tool once, after the proposal was shown', async () => {
  mod.ran.length = 0;
  const broker = new ApprovalBroker();
  const shown: string[] = [];
  broker.subscribe((e) => { if (e.type === 'requested') { shown.push(e.proposal.description + '|' + e.proposal.hint); assert.deepEqual(mod.ran, []); broker.decide(e.proposal.id, 'approve'); } });
  const r = await router([gated()], broker).call('make_branch', { branch: 'feat/x' });
  assert.deepEqual([r.isError, r.text], [false, 'created feat/x']);
  assert.deepEqual(shown, ['Create branch feat/x|Cannot be undone']);
  assert.deepEqual(mod.ran, ['feat/x']);
});

test('approval flow: rejected does not run and tells the agent not to retry', async () => {
  mod.ran.length = 0;
  const broker = new ApprovalBroker();
  broker.subscribe((e) => { if (e.type === 'requested') broker.decide(e.proposal.id, 'reject'); });
  const r = await router([gated()], broker).call('make_branch', { branch: 'b' });
  assert.equal(r.isError, true);
  assert.match(r.text, /rejected.*Do not try it again/s);
  assert.deepEqual(mod.ran, []);
});

test('approval flow: no decision in time does not run', async () => {
  mod.ran.length = 0;
  const r = await router([gated()], new ApprovalBroker()).call('make_branch', { branch: 'b' });
  assert.equal(r.isError, true);
  assert.match(r.text, /did not decide in time/);
  assert.deepEqual(mod.ran, []);
});

test('approval flow: aborting the call cancels the proposal and does not run', async () => {
  mod.ran.length = 0;
  const broker = new ApprovalBroker();
  const ac = new AbortController();
  const p = router([gated({ approval: { timeoutMs: 5000 } })], broker).call('make_branch', { branch: 'b' }, ac.signal);
  ac.abort();
  const r = await p;
  assert.match(r.text, /cancelled/);
  assert.deepEqual(mod.ran, []);
  assert.equal(broker.pending().length, 0);
});

test('approval flow: without an approval channel a mutation-gated tool is refused (fail closed)', async () => {
  mod.ran.length = 0;
  const r = await router([gated()]).call('make_branch', { branch: 'b' });
  assert.equal(r.isError, true);
  assert.match(r.text, /approvals are not available/);
  assert.deepEqual(mod.ran, []);
});

test('approval flow: read-only tools never ask; a missing credential is reported before any proposal', async () => {
  const broker = new ApprovalBroker();
  let proposals = 0;
  broker.subscribe((e) => { if (e.type === 'requested') proposals++; });
  const readOnly = gated({ name: 'peek', classification: 'read-only', approval: undefined });
  assert.equal((await router([readOnly], broker).call('peek', { branch: 'q' })).isError, false);
  assert.equal(proposals, 0);

  const needsCred = gated({ credentialType: 'github_pat' });
  const r = await router([needsCred], broker, { contextFor: createContextFor({ getUserId: () => 'u' }) }).call('make_branch', { branch: 'b' });
  assert.match(r.text, /not connected your github_pat account/);
  assert.equal(proposals, 0);
});

test('approval description: template fills arguments, long values are cut, default summarises', () => {
  const tool = buildRegistry({ tools: [gated()] }, dir).get('make_branch') as ToolRegistration;
  assert.equal(renderApprovalDescription(tool, { branch: 'x' }), 'Create branch x');
  assert.equal(renderApprovalDescription(tool, {}), 'Create branch {branch}');
  assert.ok(renderApprovalDescription(tool, { branch: 'y'.repeat(500) }).length < 260);
  const plain = { ...tool, approval: undefined } as ToolRegistration;
  assert.equal(renderApprovalDescription(plain, { a: 1, b: 'two' }), 'Run make_branch (a: 1, b: two)');
  assert.equal(renderApprovalDescription(plain, {}), 'Run make_branch');
});
