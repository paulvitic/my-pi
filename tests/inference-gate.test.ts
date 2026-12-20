import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InferenceGate } from '../services/agent-session/src/inference-gate.ts';

const alice = { key: 'a', displayName: 'Alice' };
const bob = { key: 'b', displayName: 'Bob' };

test('gate: the first user gets the model, the second is refused with the holder named', () => {
  const gate = new InferenceGate();
  const first = gate.tryAcquire(alice);
  assert.equal(first.ok, true);
  assert.deepEqual(gate.current(), alice);
  const second = gate.tryAcquire(bob);
  assert.equal(second.ok, false);
  assert.deepEqual(!second.ok && second.holder, alice);
});

test('gate: releasing frees it for the next user; release is idempotent and cannot free someone else\'s hold', () => {
  const gate = new InferenceGate();
  const a = gate.tryAcquire(alice);
  assert.ok(a.ok);
  a.release();
  assert.equal(gate.current(), undefined);
  const b = gate.tryAcquire(bob);
  assert.ok(b.ok);
  a.release();
  assert.deepEqual(gate.current(), bob, "alice's stale release does not free bob's hold");
  b.release();
  b.release();
  assert.equal(gate.current(), undefined);
});
