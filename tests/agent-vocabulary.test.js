import { test } from 'node:test';
import assert from 'node:assert';
import {
  MUTATION_ACTIONS, READ_ONLY_ACTIONS, isMutationAction, createStatusSnapshot,
  createProposal, createResult, ELEMENT_ERRORS, READ_PAGE_LIMITS
} from '../packages/types/messages.js';

test('mutation actions cover entry, selection, click and submit', () => {
  for (const a of ['write-field', 'select-option', 'set-checkbox', 'click', 'submit']) {
    assert.ok(isMutationAction(a), a);
  }
});

test('read-only and mutation vocabularies are disjoint', () => {
  for (const a of READ_ONLY_ACTIONS) assert.ok(!isMutationAction(a), a);
  assert.ok(READ_ONLY_ACTIONS.includes('read-page'));
});

test('isMutationAction rejects non-strings and unknown names', () => {
  assert.strictEqual(isMutationAction(undefined), false);
  assert.strictEqual(isMutationAction('navigate'), false);
});

test('proposal and result keep the correlation-id envelope for new actions', () => {
  const p = createProposal('id-1', 'click', { index: 4 }, 'Click "Send"');
  assert.deepStrictEqual(p, { type: 'propose', id: 'id-1', name: 'click', params: { index: 4 }, description: 'Click "Send"' });
  assert.strictEqual(createResult('id-1', 'success', { clicked: true }).id, p.id);
});

test('status snapshot normalises fields', () => {
  assert.deepStrictEqual(createStatusSnapshot({ paired: 1 }), { paired: true, pendingProposals: 0, pendingCommands: 0 });
});

test('limits and error codes are defined', () => {
  assert.ok(READ_PAGE_LIMITS.maxTextChars > 0 && READ_PAGE_LIMITS.maxElements > 0);
  assert.strictEqual(ELEMENT_ERRORS.STALE_INDEX, 'stale-element-index');
});
