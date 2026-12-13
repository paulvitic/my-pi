import { test } from 'node:test';
import assert from 'node:assert';
import WebSocket from 'ws';
import { ControlServer } from '../services/connection-manager/index.js';

test('extension refuses commands when unpaired', async (t) => {
  const server = new ControlServer({ port: 8773 });

  try {
    await new Promise(resolve => setTimeout(resolve, 100));

    // Connect but don't pair
    const client = new WebSocket('ws://127.0.0.1:8773');

    await new Promise((resolve, reject) => {
      client.on('open', resolve);
      client.on('error', reject);
    });

    // Try to dispatch a command - should fail with no executor
    try {
      await server.dispatchCommand('navigate', { url: 'https://example.com' });
      assert.fail('Should have thrown');
    } catch (err) {
      assert.strictEqual(err.message, 'no-executor-available');
    }

    client.close();
  } finally {
    await server.close();
  }
});

test('extension accepts commands after pairing with correct code', async (t) => {
  const server = new ControlServer({ port: 8774 });
  let extension = null;

  try {
    await new Promise(resolve => setTimeout(resolve, 100));

    extension = new WebSocket('ws://127.0.0.1:8774');

    await new Promise((resolve, reject) => {
      extension.on('open', resolve);
      extension.on('error', reject);
    });

    // Pair the extension using the server's dynamically generated code
    await new Promise((resolve) => {
      extension.once('message', () => resolve());
      extension.send(JSON.stringify({ type: 'pair', token: server.pairingCode }));
    });

    // Set up command handler
    extension.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'command') {
        extension.send(JSON.stringify({
          type: 'result',
          id: msg.id,
          outcome: 'success'
        }));
      }
    });

    // Now dispatch should work
    const result = await server.dispatchCommand('navigate', { url: 'https://example.com' });

    assert.strictEqual(result.outcome, 'success');
  } finally {
    if (extension) extension.close();
    await server.close();
  }
});

test('extension pairing with wrong code is rejected', async (t) => {
  const server = new ControlServer({ port: 8782 });
  let extension = null;

  try {
    await new Promise(resolve => setTimeout(resolve, 100));

    extension = new WebSocket('ws://127.0.0.1:8782');

    await new Promise((resolve, reject) => {
      extension.on('open', resolve);
      extension.on('error', reject);
    });

    // Try to pair with wrong code
    const response = await new Promise((resolve) => {
      extension.once('message', () => resolve());
      extension.send(JSON.stringify({ type: 'pair', token: 'wrong-code' }));
    });

    // Server should reject and not have an executor
    assert.strictEqual(server.hasExecutor(), false);
  } finally {
    if (extension) extension.close();
    await server.close();
  }
});

test('user-initiated disconnect removes executor and does not allow re-dispatch', async (t) => {
  const server = new ControlServer({ port: 8783 });
  let extension = null;

  try {
    await new Promise(resolve => setTimeout(resolve, 100));

    // Connect and pair
    extension = new WebSocket('ws://127.0.0.1:8783');

    await new Promise((resolve, reject) => {
      extension.on('open', resolve);
      extension.on('error', reject);
    });

    await new Promise((resolve) => {
      extension.once('message', () => resolve());
      extension.send(JSON.stringify({ type: 'pair', token: server.pairingCode }));
    });

    assert.strictEqual(server.hasExecutor(), true);

    // User-initiated disconnect: close the connection (simulating ws.close from extension)
    extension.close(1000, 'User disconnected');
    await new Promise(resolve => setTimeout(resolve, 100));

    // Server should no longer have an executor
    assert.strictEqual(server.hasExecutor(), false);

    // Attempting to dispatch should fail
    try {
      await server.dispatchCommand('navigate', { url: 'https://example.com' });
      assert.fail('Should have thrown');
    } catch (err) {
      assert.strictEqual(err.message, 'no-executor-available');
    }
  } finally {
    if (extension) extension.close();
    await server.close();
  }
});

test('extension pairing state resets on reconnect', async (t) => {
  const server = new ControlServer({ port: 8775 });
  let extension1 = null;
  let extension2 = null;

  try {
    await new Promise(resolve => setTimeout(resolve, 100));

    // First connection - pair it
    extension1 = new WebSocket('ws://127.0.0.1:8775');

    await new Promise((resolve, reject) => {
      extension1.on('open', resolve);
      extension1.on('error', reject);
    });

    await new Promise((resolve) => {
      extension1.once('message', () => resolve());
      extension1.send(JSON.stringify({ type: 'pair', token: server.pairingCode }));
    });

    assert.strictEqual(server.hasExecutor(), true);

    // Disconnect first extension
    extension1.close();
    await new Promise(resolve => setTimeout(resolve, 100));

    // Should have no executor now
    assert.strictEqual(server.hasExecutor(), false);

    // Second connection - must pair again with same code
    extension2 = new WebSocket('ws://127.0.0.1:8775');

    await new Promise((resolve, reject) => {
      extension2.on('open', resolve);
      extension2.on('error', reject);
    });

    // Before pairing, should still have no executor
    assert.strictEqual(server.hasExecutor(), false);

    // Now pair with the server's code (same instance, same code)
    await new Promise((resolve) => {
      extension2.once('message', () => resolve());
      extension2.send(JSON.stringify({ type: 'pair', token: server.pairingCode }));
    });

    // After pairing, should have executor
    assert.strictEqual(server.hasExecutor(), true);
  } finally {
    if (extension1) extension1.close();
    if (extension2) extension2.close();
    await server.close();
  }
});