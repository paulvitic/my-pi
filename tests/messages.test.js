import { test } from 'node:test';
import assert from 'node:assert';
import {
  createCommand,
  createProposal,
  createResult,
  serializeCommand,
  deserializeCommand,
  serializeResult,
  deserializeResult,
  createSelectTab,
  createTabSelected
} from '../packages/types/messages.js';

test('command round-trips through serialization', () => {
  const original = createCommand('cmd-123', 'navigate', { url: 'https://example.com' });
  const serialized = serializeCommand(original);
  const restored = deserializeCommand(serialized);
  
  assert.deepStrictEqual(restored, original);
  assert.strictEqual(restored.id, 'cmd-123');
  assert.strictEqual(restored.name, 'navigate');
  assert.strictEqual(restored.params.url, 'https://example.com');
});

test('result round-trips through serialization', () => {
  const original = createResult('cmd-123', 'success', { value: 'field-value' });
  const serialized = serializeResult(original);
  const restored = deserializeResult(serialized);
  
  assert.deepStrictEqual(restored, original);
  assert.strictEqual(restored.id, 'cmd-123');
  assert.strictEqual(restored.outcome, 'success');
  assert.strictEqual(restored.data.value, 'field-value');
});

test('result without data omits data field', () => {
  const result = createResult('cmd-456', 'failure');
  const serialized = serializeResult(result);
  const restored = deserializeResult(serialized);
  
  assert.strictEqual(restored.id, 'cmd-456');
  assert.strictEqual(restored.outcome, 'failure');
  assert.strictEqual('data' in restored, false);
});

// --- Proposal flow message shapes ---

test('proposal round-trips through serialization', () => {
  const original = createProposal('prop-123', 'navigate', { url: 'https://example.com' }, 'Open example.com in the bridged tab');
  const serialized = serializeResult(original);
  const restored = deserializeResult(serialized);

  assert.deepStrictEqual(restored, original);
  assert.strictEqual(restored.type, 'propose');
  assert.strictEqual(restored.id, 'prop-123');
  assert.strictEqual(restored.name, 'navigate');
  assert.strictEqual(restored.params.url, 'https://example.com');
  assert.strictEqual(restored.description, 'Open example.com in the bridged tab');
});

test('proposal defaults params to empty object and keeps description field', () => {
  const msg = createProposal('prop-1', 'read-field', {}, 'Read a field value');
  assert.deepStrictEqual(msg, { type: 'propose', id: 'prop-1', name: 'read-field', params: {}, description: 'Read a field value' });
});

test('proposal result with success outcome (accepted + executed)', () => {
  const result = createResult('prop-1', 'success', { value: 'field-value' });
  assert.deepStrictEqual(result, { id: 'prop-1', outcome: 'success', data: { value: 'field-value' } });
});

test('proposal result with failure outcome (execution failed)', () => {
  const result = createResult('prop-1', 'failure', { error: 'execution-error', message: 'boom' });
  assert.strictEqual(result.outcome, 'failure');
  assert.strictEqual(result.data.error, 'execution-error');
});

test('proposal result with rejected outcome omits data when not provided', () => {
  const result = createResult('prop-1', 'rejected');
  assert.deepStrictEqual(result, { id: 'prop-1', outcome: 'rejected' });
  assert.strictEqual('data' in result, false);
});

test('proposal result with timeout-failure outcome carries proposal-timeout error', () => {
  const result = createResult('prop-1', 'failure', { error: 'proposal-timeout' });
  assert.strictEqual(result.outcome, 'failure');
  assert.strictEqual(result.data.error, 'proposal-timeout');

  const restored = deserializeResult(serializeResult(result));
  assert.deepStrictEqual(restored, result);
});

test('select-tab message shape', () => {
  const msg = createSelectTab(42);
  assert.deepStrictEqual(msg, { type: 'select-tab', tabId: 42 });
});

test('tab-selected message shape', () => {
  const msg = createTabSelected(42);
  assert.deepStrictEqual(msg, { type: 'tab-selected', tabId: 42 });
});