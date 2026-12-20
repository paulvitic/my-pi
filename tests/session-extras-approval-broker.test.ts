import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApprovalBroker, type ApprovalEvent } from '../services/agent-session/src/session-extras/approval-broker.ts';

const spec = { tool: 'github_create_branch', description: 'Create branch x' };

test('broker: approve and reject resolve the waiting request and emit events', async () => {
  const b = new ApprovalBroker();
  const events: ApprovalEvent[] = [];
  b.subscribe((e) => events.push(e));
  const p1 = b.request(spec);
  const id1 = b.pending()[0]!.id;
  assert.equal(b.decide(id1, 'approve'), 'ok');
  assert.equal(await p1, 'approved');
  const p2 = b.request(spec);
  assert.equal(b.decide(b.pending()[0]!.id, 'reject'), 'ok');
  assert.equal(await p2, 'rejected');
  assert.deepEqual(events.map((e) => e.type === 'requested' ? 'requested' : e.outcome), ['requested', 'approved', 'requested', 'rejected']);
  assert.equal(b.pending().length, 0);
});

test('broker: an unanswered request times out', async () => {
  const b = new ApprovalBroker();
  assert.equal(await b.request({ ...spec, timeoutMs: 30 }), 'timeout');
  assert.equal(b.pending().length, 0);
});

test('broker: unknown and already-decided ids are told apart and change nothing', async () => {
  const b = new ApprovalBroker();
  assert.equal(b.decide('nope', 'approve'), 'unknown');
  const p = b.request(spec);
  const id = b.pending()[0]!.id;
  b.decide(id, 'reject');
  assert.equal(await p, 'rejected');
  assert.equal(b.decide(id, 'approve'), 'already-decided');
});

test('broker: aborting the signal or cancelAll cancels; an aborted signal never opens a proposal', async () => {
  const b = new ApprovalBroker();
  const ac = new AbortController();
  const p = b.request(spec, ac.signal);
  ac.abort();
  assert.equal(await p, 'cancelled');
  const q = b.request(spec);
  b.cancelAll();
  assert.equal(await q, 'cancelled');
  const events: ApprovalEvent[] = [];
  b.subscribe((e) => events.push(e));
  const pre = new AbortController(); pre.abort();
  assert.equal(await b.request(spec, pre.signal), 'cancelled');
  assert.equal(events.some((e) => e.type === 'requested'), false);
});

test('broker: a throwing listener does not break approvals', async () => {
  const b = new ApprovalBroker();
  b.subscribe(() => { throw new Error('boom'); });
  const p = b.request(spec);
  b.decide(b.pending()[0]!.id, 'approve');
  assert.equal(await p, 'approved');
});
