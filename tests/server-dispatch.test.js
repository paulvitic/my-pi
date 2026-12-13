import { test } from 'node:test';
import assert from 'node:assert';
import WebSocket from 'ws';
import { ControlServer } from '../services/connection-manager/index.js';

const TEST_TOKEN = 'test-token-abc';

test('dispatchCommand returns result from paired extension', async (t) => {
  const server = new ControlServer({ port: 8769, pairingToken: TEST_TOKEN });
  let extension = null;
  
  try {
    await new Promise(resolve => setTimeout(resolve, 100));
    
    // Simulate paired extension client
    extension = new WebSocket('ws://127.0.0.1:8769');
    
    await new Promise((resolve, reject) => {
      extension.on('open', resolve);
      extension.on('error', reject);
    });
    
    // Pair the extension
    await new Promise((resolve) => {
      extension.once('message', () => resolve());
      extension.send(JSON.stringify({ type: 'pair', token: TEST_TOKEN }));
    });
    
    // Set up command handler on extension side
    extension.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'command') {
        // Send back a result
        extension.send(JSON.stringify({
          type: 'result',
          id: msg.id,
          outcome: 'success',
          data: { value: 'test-result' }
        }));
      }
    });
    
    // Dispatch a command
    const result = await server.dispatchCommand('navigate', { url: 'https://example.com' });
    
    assert.strictEqual(result.outcome, 'success');
    assert.strictEqual(result.data.value, 'test-result');
  } finally {
    if (extension) extension.close();
    await server.close();
  }
});

test('dispatchCommand throws when no executor available', async (t) => {
  const server = new ControlServer({ port: 8770, pairingToken: TEST_TOKEN });
  
  try {
    await new Promise(resolve => setTimeout(resolve, 100));
    
    // No extension connected - dispatch should fail
    try {
      await server.dispatchCommand('navigate', { url: 'https://example.com' });
      assert.fail('Should have thrown');
    } catch (err) {
      assert.strictEqual(err.message, 'no-executor-available');
    }
  } finally {
    await server.close();
  }
});

test('hasExecutor returns false when no paired client', async (t) => {
  const server = new ControlServer({ port: 8771, pairingToken: TEST_TOKEN });
  
  try {
    await new Promise(resolve => setTimeout(resolve, 100));
    
    assert.strictEqual(server.hasExecutor(), false);
  } finally {
    await server.close();
  }
});

test('hasExecutor returns true when paired client connected', async (t) => {
  const server = new ControlServer({ port: 8772, pairingToken: TEST_TOKEN });
  let extension = null;
  
  try {
    await new Promise(resolve => setTimeout(resolve, 100));
    
    extension = new WebSocket('ws://127.0.0.1:8772');
    
    await new Promise((resolve, reject) => {
      extension.on('open', resolve);
      extension.on('error', reject);
    });
    
    // Pair the extension
    await new Promise((resolve) => {
      extension.once('message', () => resolve());
      extension.send(JSON.stringify({ type: 'pair', token: TEST_TOKEN }));
    });
    
    assert.strictEqual(server.hasExecutor(), true);
  } finally {
    if (extension) extension.close();
    await server.close();
  }
});