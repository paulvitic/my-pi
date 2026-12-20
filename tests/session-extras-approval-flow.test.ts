import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApprovalBroker } from '../services/agent-session/src/session-extras/approval-broker.ts';
import { createApprovalHook, renderApprovalDescription, type GateInfo } from '../services/agent-session/src/session-extras/approval-hook.ts';

const gate = (info: GateInfo | undefined) => (name: string): GateInfo | undefined => (name === 'gated_tool' ? info : undefined);
const gatedInfo: GateInfo = { label: 'make_branch', approval: { description: 'Create branch {branch}', hint: 'Cannot be undone', timeoutMs: 200 } };

test('hook: a tool that is not gated is never held', async () => {
  const broker = new ApprovalBroker();
  let asked = 0;
  broker.subscribe((e) => { if (e.type === 'requested') asked++; });
  assert.equal(await createApprovalHook({ gate: gate(gatedInfo), approvals: broker })({ toolName: 'other_tool', input: {} }), undefined);
  assert.equal(asked, 0);
});

test('hook: approved lets the call through, after the proposal was shown', async () => {
  const broker = new ApprovalBroker();
  const shown: string[] = [];
  broker.subscribe((e) => { if (e.type === 'requested') { shown.push(`${e.proposal.description}|${e.proposal.hint}`); broker.decide(e.proposal.id, 'approve'); } });
  const r = await createApprovalHook({ gate: gate(gatedInfo), approvals: broker })({ toolName: 'gated_tool', input: { branch: 'feat/x' } });
  assert.equal(r, undefined);
  assert.deepEqual(shown, ['Create branch feat/x|Cannot be undone']);
});

test('hook: rejected blocks the call and tells the agent not to retry', async () => {
  const broker = new ApprovalBroker();
  broker.subscribe((e) => { if (e.type === 'requested') broker.decide(e.proposal.id, 'reject'); });
  const r = await createApprovalHook({ gate: gate(gatedInfo), approvals: broker })({ toolName: 'gated_tool', input: {} });
  assert.equal(r?.block, true);
  assert.match(r!.reason, /rejected.*Do not try it again/s);
});

test('hook: no decision in time blocks the call', async () => {
  const r = await createApprovalHook({ gate: gate(gatedInfo), approvals: new ApprovalBroker() })({ toolName: 'gated_tool', input: {} });
  assert.equal(r?.block, true);
  assert.match(r!.reason, /did not decide in time/);
});

test('hook: aborting cancels the proposal and blocks the call', async () => {
  const broker = new ApprovalBroker();
  const ac = new AbortController();
  const p = createApprovalHook({ gate: gate({ label: 'x', approval: { timeoutMs: 5000 } }), approvals: broker })({ toolName: 'gated_tool', input: {} }, { signal: ac.signal });
  ac.abort();
  const r = await p;
  assert.match(r!.reason, /cancelled/);
  assert.equal(broker.pending().length, 0);
});

test('hook: without an approval channel a gated tool is blocked (fail closed)', async () => {
  const r = await createApprovalHook({ gate: gate(gatedInfo) })({ toolName: 'gated_tool', input: {} });
  assert.equal(r?.block, true);
  assert.match(r!.reason, /approvals are not available/);
});

test('approval description: template fills arguments, long values are cut, default summarises', () => {
  const approval = { description: 'Create branch {branch}' };
  assert.equal(renderApprovalDescription('t', approval, { branch: 'x' }), 'Create branch x');
  assert.equal(renderApprovalDescription('t', approval, {}), 'Create branch {branch}');
  assert.ok(renderApprovalDescription('t', approval, { branch: 'y'.repeat(500) }).length < 260);
  assert.equal(renderApprovalDescription('t', undefined, { a: 1, b: 'two' }), 'Run t (a: 1, b: two)');
  assert.equal(renderApprovalDescription('t', undefined, {}), 'Run t');
});
