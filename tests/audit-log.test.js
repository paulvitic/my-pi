import { test } from 'node:test';
import assert from 'node:assert';
import { AuditLog } from '../services/connection-manager/audit-log.js';

test('audit log appends entries', async (t) => {
  const log = new AuditLog();
  
  const entry = log.append({
    commandId: 'cmd-123',
    name: 'navigate',
    target: 'https://example.com',
    dispatchOutcome: 'success'
  });
  
  assert.strictEqual(log.entries.length, 1);
  assert.strictEqual(entry.commandId, 'cmd-123');
  assert.strictEqual(entry.name, 'navigate');
  assert.ok(entry.timestamp); // Should have timestamp added
});

test('audit log tracks failed dispatches', async (t) => {
  const log = new AuditLog();
  
  log.append({
    commandId: 'cmd-456',
    name: 'read-field',
    target: '#field1',
    dispatchOutcome: 'failure'
  });
  
  const stats = log.getStats();
  assert.strictEqual(stats.total, 1);
  assert.strictEqual(stats.failure, 1);
});

test('audit log updates execution outcome', async (t) => {
  const log = new AuditLog();
  
  log.append({
    commandId: 'cmd-789',
    name: 'write-field',
    target: '#input1',
    dispatchOutcome: 'success'
  });
  
  const updated = log.updateExecutionOutcome('cmd-789', 'success', { value: 'test' });
  
  assert.strictEqual(updated, true);
  const entry = log.findByCommandId('cmd-789');
  assert.strictEqual(entry.executionOutcome, 'success');
  assert.deepStrictEqual(entry.executionData, { value: 'test' });
});

// --- Proposal flow audit coverage ---

test('appendProposal records entry with dispatchOutcome proposed and description', () => {
  const log = new AuditLog();

  const entry = log.appendProposal(
    'prop-1',
    'navigate',
    { url: 'https://example.com' },
    'Open example.com in the bridged tab'
  );

  assert.strictEqual(entry.commandId, 'prop-1');
  assert.strictEqual(entry.name, 'navigate');
  assert.strictEqual(entry.target, JSON.stringify({ url: 'https://example.com' }));
  assert.strictEqual(entry.description, 'Open example.com in the bridged tab');
  assert.strictEqual(entry.dispatchOutcome, 'proposed');
  assert.ok(entry.timestamp);
});

test('recordApprovalDecision sets accepted on a proposal', () => {
  const log = new AuditLog();
  log.appendProposal('prop-2', 'read-field', { selector: '#x' }, 'Read field');

  const updated = log.recordApprovalDecision('prop-2', 'accepted', { value: 'v' });

  assert.strictEqual(updated, true);
  const entry = log.findByCommandId('prop-2');
  assert.strictEqual(entry.approvalDecision, 'accepted');
  assert.deepStrictEqual(entry.approvalData, { value: 'v' });
});

test('recordApprovalDecision sets rejected without execution data', () => {
  const log = new AuditLog();
  log.appendProposal('prop-3', 'write-field', { selector: '#y' }, 'Write field');

  log.recordApprovalDecision('prop-3', 'rejected');

  const entry = log.findByCommandId('prop-3');
  assert.strictEqual(entry.approvalDecision, 'rejected');
  assert.strictEqual(entry.executionOutcome, undefined);
});

test('recordApprovalDecision sets expired for unanswered proposals', () => {
  const log = new AuditLog();
  log.appendProposal('prop-4', 'navigate', {}, 'Go somewhere');

  log.recordApprovalDecision('prop-4', 'expired', { error: 'proposal-timeout' });

  const entry = log.findByCommandId('prop-4');
  assert.strictEqual(entry.approvalDecision, 'expired');
  assert.deepStrictEqual(entry.approvalData, { error: 'proposal-timeout' });
});

test('recordApprovalDecision returns false for unknown command id', () => {
  const log = new AuditLog();
  assert.strictEqual(log.recordApprovalDecision('nope', 'accepted'), false);
});

test('full accepted-proposal audit path: proposed -> accepted + execution result under one id', () => {
  const log = new AuditLog();
  log.appendProposal('prop-5', 'navigate', { url: 'https://example.com' }, 'Open example.com');

  log.recordApprovalDecision('prop-5', 'accepted');
  log.updateExecutionOutcome('prop-5', 'success', { url: 'https://example.com' });

  const entries = log.getEntries({ commandId: 'prop-5' });
  assert.strictEqual(entries.length, 1, 'exactly one entry per correlation id');

  const entry = entries[0];
  assert.strictEqual(entry.dispatchOutcome, 'proposed');
  assert.strictEqual(entry.approvalDecision, 'accepted');
  assert.strictEqual(entry.executionOutcome, 'success');
  assert.deepStrictEqual(entry.executionData, { url: 'https://example.com' });
});

test('audit log can filter entries', async (t) => {
  const log = new AuditLog();
  
  log.append({ commandId: 'cmd-1', name: 'navigate', dispatchOutcome: 'success' });
  log.append({ commandId: 'cmd-2', name: 'read-field', dispatchOutcome: 'failure' });
  log.append({ commandId: 'cmd-3', name: 'navigate', dispatchOutcome: 'success' });
  
  const navigateEntries = log.getEntries({ name: 'navigate' });
  
  assert.strictEqual(navigateEntries.length, 2);
  assert.ok(navigateEntries.every(e => e.name === 'navigate'));
});

test('audit log stats are accurate', async (t) => {
  const log = new AuditLog();
  
  log.append({ commandId: 'cmd-1', dispatchOutcome: 'success' });
  log.append({ commandId: 'cmd-2', dispatchOutcome: 'success' });
  log.append({ commandId: 'cmd-3', dispatchOutcome: 'failure' });
  
  const stats = log.getStats();
  
  assert.strictEqual(stats.total, 3);
  assert.strictEqual(stats.success, 2);
  assert.strictEqual(stats.failure, 1);
});