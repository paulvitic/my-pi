/**
 * Proposal flow tests for the control server.
 *
 * Covers proposeCommand (safety checks, busy guard, happy path), result
 * handling for proposal ids (accepted / rejected / timeout), and audit log
 * integration for each decision path.
 */

import { test } from 'node:test';
import assert from 'node:assert';
import WebSocket from 'ws';
import { ControlServer } from '../services/connection-manager/index.js';

const TEST_TOKEN = 'test-token-abc';

/**
 * Start a server + paired fake extension. The fake extension:
 * - auto-responds to `command` messages with a success result
 * - calls onPropose(ext, msg) for `propose` messages (or auto-accepts)
 */
async function setupServerAndExtension(port, onPropose = null) {
  const server = new ControlServer({ port, pairingToken: TEST_TOKEN });
  await new Promise(resolve => setTimeout(resolve, 100));

  const extension = new WebSocket(`ws://127.0.0.1:${port}`);
  const proposals = []; // captured propose messages

  await new Promise((resolve, reject) => {
    extension.on('open', resolve);
    extension.on('error', reject);
  });

  await new Promise((resolve) => {
    extension.once('message', () => resolve());
    extension.send(JSON.stringify({ type: 'pair', token: TEST_TOKEN }));
  });

  extension.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.type === 'command') {
      // Direct commands always auto-succeed (backward-compat path)
      extension.send(JSON.stringify({
        type: 'result',
        id: msg.id,
        outcome: 'success',
        data: { value: 'executed' }
      }));
    } else if (msg.type === 'propose') {
      proposals.push(msg);
      if (onPropose) {
        onPropose(extension, msg);
      } else {
        // Default: accept immediately with a success execution result
        extension.send(JSON.stringify({
          type: 'result',
          id: msg.id,
          outcome: 'success',
          data: { value: 'executed' }
        }));
      }
    }
  });

  return { server, extension, proposals };
}

test('proposeCommand resolves with success when user accepts', async () => {
  const { server, extension } = await setupServerAndExtension(8791);

  try {
    const result = await server.proposeCommand(
      'navigate',
      { url: 'https://example.com' },
      'Open example.com in the bridged tab',
      2000
    );

    assert.strictEqual(result.outcome, 'success');
    assert.strictEqual(result.data.value, 'executed');

    // Audit log: proposal recorded at propose time, acceptance + execution result under one id
    const entry = server.auditLog.findByCommandId(result.id);
    assert.ok(entry, 'audit entry should exist for the proposal id');
    assert.strictEqual(entry.name, 'navigate');
    assert.strictEqual(entry.dispatchOutcome, 'proposed');
    assert.strictEqual(entry.description, 'Open example.com in the bridged tab');
    assert.strictEqual(entry.approvalDecision, 'accepted');
    assert.strictEqual(entry.executionOutcome, 'success');
    assert.deepStrictEqual(entry.executionData, { value: 'executed' });
  } finally {
    extension.close();
    await server.close();
  }
});

test('proposeCommand resolves with rejected outcome when user rejects (no crash)', async () => {
  const { server, extension } = await setupServerAndExtension(8792, (ext, msg) => {
    ext.send(JSON.stringify({ type: 'result', id: msg.id, outcome: 'rejected' }));
  });

  try {
    const result = await server.proposeCommand(
      'write-field',
      { selector: '#username', value: 'alice' },
      'Fill the username field as alice',
      2000
    );

    // Rejection is a normal resolution, not an exception
    assert.strictEqual(result.outcome, 'rejected');
    assert.strictEqual(result.data, undefined);

    // Audit: recorded proposal + rejection, and NO execution outcome
    const entry = server.auditLog.findByCommandId(result.id);
    assert.ok(entry, 'audit entry should exist for the proposal id');
    assert.strictEqual(entry.dispatchOutcome, 'proposed');
    assert.strictEqual(entry.approvalDecision, 'rejected');
    assert.strictEqual(entry.executionOutcome, undefined);
    assert.strictEqual(entry.executionData, undefined);
  } finally {
    extension.close();
    await server.close();
  }
});

test('proposeCommand resolves with proposal-timeout failure when unanswered', async () => {
  const { server, extension } = await setupServerAndExtension(8793, () => {
    // Never respond — let the timeout fire
  });

  try {
    const result = await server.proposeCommand(
      'read-field',
      { selector: '#secret' },
      'Read a secret value',
      150 // very short timeout for test speed
    );

    assert.strictEqual(result.outcome, 'failure');
    assert.strictEqual(result.data.error, 'proposal-timeout');

    // Audit: proposal recorded + marked expired, no execution outcome
    const entry = server.auditLog.findByCommandId(result.id);
    assert.ok(entry, 'audit entry should exist for the proposal id');
    assert.strictEqual(entry.approvalDecision, 'expired');
    assert.strictEqual(entry.executionOutcome, undefined);

    // Internal state cleaned up
    assert.strictEqual(server.pendingProposals.size, 0);
  } finally {
    extension.close();
    await server.close();
  }
});

test('proposeCommand rejects with busy outcome while another proposal is pending', async () => {
  let firstProposalId = null;
  const { server, extension, proposals } = await setupServerAndExtension(8794, (ext, msg) => {
    // Hold the first proposal open until we've sent the second one
    firstProposalId = msg.id;
  });

  try {
    // First proposal stays pending (no auto-response)
    const firstPromise = server.proposeCommand(
      'navigate',
      { url: 'https://example.com' },
      'First action',
      5000
    );

    // Wait until the first proposal is actually in flight
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.strictEqual(server.pendingProposals.size, 1);

    // Second proposal must be refused with busy
    const busyResult = await server.proposeCommand(
      'read-field',
      { selector: '#x' },
      'Second action',
      2000
    );

    assert.strictEqual(busyResult.outcome, 'failure');
    assert.strictEqual(busyResult.data.error, 'busy');
    assert.strictEqual(proposals.length, 1, 'only the first propose should reach the extension');

    // Busy rejection is audited and does not create a proposal entry
    const busyEntry = server.auditLog.getEntries({ approvalDecision: 'rejected' })
      .find(e => e.error === 'busy');
    assert.ok(busyEntry, 'busy rejection should be audited');
    assert.strictEqual(busyEntry.name, 'read-field');

    // Clean up: accept the first proposal so its promise resolves
    extension.send(JSON.stringify({ type: 'result', id: firstProposalId, outcome: 'rejected' }));
    const firstResult = await firstPromise;
    assert.strictEqual(firstResult.outcome, 'rejected');
  } finally {
    extension.close();
    await server.close();
  }
});

test('proposeCommand throws submit-refused for submit-like commands', async () => {
  const { server, extension } = await setupServerAndExtension(8795);

  try {
    await assert.rejects(
      () => server.proposeCommand('submit-form', {}, 'Submit the form'),
      /submit-refused/
    );
    // Nothing proposed or pending
    assert.strictEqual(server.pendingProposals.size, 0);
  } finally {
    extension.close();
    await server.close();
  }
});

test('proposeCommand throws when no executor available', async () => {
  const server = new ControlServer({ port: 8796, pairingToken: TEST_TOKEN });

  try {
    await new Promise(resolve => setTimeout(resolve, 100));

    await assert.rejects(
      () => server.proposeCommand('navigate', { url: 'https://example.com' }, 'Nope'),
      /no-executor-available/
    );
  } finally {
    await server.close();
  }
});

test('direct command flow is unaffected while a proposal is pending (backward compat)', async () => {
  const { server, extension, proposals } = await setupServerAndExtension(8797, (ext, msg) => {
    // Hold the proposal open until the test releases it
  });

  try {
    // Hold a proposal pending
    const proposalPromise = server.proposeCommand('navigate', { url: 'https://a.example.com' }, 'Pending action', 5000);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.strictEqual(server.pendingProposals.size, 1);

    // Dispatch a direct command — must work exactly as before
    const result = await server.dispatchCommand('read-field', { selector: '#x' }, 2000);
    assert.strictEqual(result.outcome, 'success');
    assert.strictEqual(result.data.value, 'executed');

    // The proposal is still pending and untouched by the command round-trip
    assert.strictEqual(server.pendingProposals.size, 1);
    assert.strictEqual(proposals.length, 1);

    // Release the held proposal
    extension.send(JSON.stringify({ type: 'result', id: proposals[0].id, outcome: 'rejected' }));
    const proposalResult = await proposalPromise;
    assert.strictEqual(proposalResult.outcome, 'rejected');
    assert.strictEqual(server.pendingProposals.size, 0);
  } finally {
    extension.close();
    await server.close();
  }
});