/**
 * End-to-end smoke test for manual pairing and disconnect flow.
 * 
 * Simulates the full user-driven flow:
 * 1. Start server, capture displayed pairing code
 * 2. Extension connects and pairs with that code
 * 3. Server dispatches a command successfully
 * 4. User disconnects — connection drops
 * 5. Server can no longer dispatch commands
 */

import { ControlServer } from '../services/connection-manager/index.js';
import WebSocket from 'ws';
import assert from 'node:assert';
import { test } from 'node:test';

test('e2e: full manual pairing and disconnect flow', async (t) => {
  const PORT = 8790;
  const server = new ControlServer({ port: PORT });

  // Step 1: Verify server generated a valid pairing code
  const code = server.pairingCode;
  assert.ok(code, 'Server should have a pairing code');
  assert.match(code, /^[0-9a-f]{8}$/, 'Pairing code should be 8-char hex');

  // Step 2: Extension connects and pairs with the code
  const extension = new WebSocket(`ws://127.0.0.1:${PORT}`);

  await new Promise((resolve, reject) => {
    extension.on('open', resolve);
    extension.on('error', reject);
  });

  // Send pair message with the correct code
  const pairAck = await new Promise((resolve) => {
    extension.once('message', (data) => resolve(JSON.parse(data.toString())));
    extension.send(JSON.stringify({ type: 'pair', token: code }));
  });

  assert.strictEqual(pairAck.type, 'pair-ack');
  assert.strictEqual(pairAck.success, true, 'Pairing should succeed with correct code');
  assert.strictEqual(server.hasExecutor(), true, 'Server should have executor after pairing');

  // Set up command handler on extension side
  extension.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.type === 'command') {
      // Auto-respond successfully
      setTimeout(() => {
        extension.send(JSON.stringify({
          type: 'result',
          id: msg.id,
          outcome: 'success',
          data: { executed: msg.name }
        }));
      }, 50);
    }
  });

  // Step 3: Dispatch a command — should succeed
  const result = await server.dispatchCommand('navigate', { url: 'https://example.com' });
  assert.strictEqual(result.outcome, 'success', 'Command should succeed while paired');

  // Step 4: User disconnects (simulates popup Disconnect button → ws.close)
  extension.close(1000, 'User disconnected');
  await new Promise(resolve => setTimeout(resolve, 200));

  // Step 5: Server should no longer have an executor
  assert.strictEqual(server.hasExecutor(), false, 'Server should have no executor after disconnect');

  // Attempting to dispatch should fail
  try {
    await server.dispatchCommand('navigate', { url: 'https://evil.com' });
    assert.fail('Should not be able to dispatch after disconnect');
  } catch (err) {
    assert.strictEqual(err.message, 'no-executor-available');
  }

  // Cleanup
  await server.close();
});

test('e2e: wrong pairing code is rejected end-to-end', async (t) => {
  const PORT = 8891; // was 8791, which server-proposal.test.js also binds (parallel runs collided)
  const server = new ControlServer({ port: PORT });

  const extension = new WebSocket(`ws://127.0.0.1:${PORT}`);

  await new Promise((resolve, reject) => {
    extension.on('open', resolve);
    extension.on('error', reject);
  });

  // Try to pair with wrong code
  const pairAck = await new Promise((resolve) => {
    extension.once('message', (data) => resolve(JSON.parse(data.toString())));
    extension.send(JSON.stringify({ type: 'pair', token: 'deadbeef' }));
  });

  assert.strictEqual(pairAck.success, false, 'Pairing with wrong code should fail');
  assert.strictEqual(server.hasExecutor(), false, 'No executor after failed pairing');

  extension.close();
  await server.close();
});