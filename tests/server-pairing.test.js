import { test } from 'node:test';
import assert from 'node:assert';
import WebSocket from 'ws';
import { ControlServer } from '../services/connection-manager/index.js';

test('paired client can pair successfully with server pairingCode', async (t) => {
  const server = new ControlServer({ port: 8766 });

  try {
    await new Promise(resolve => setTimeout(resolve, 100));

    const client = new WebSocket('ws://127.0.0.1:8766');

    await new Promise((resolve, reject) => {
      client.on('open', resolve);
      client.on('error', reject);
    });

    // Pair using the dynamically generated code
    const pairResponse = await new Promise((resolve) => {
      client.once('message', (data) => resolve(JSON.parse(data.toString())));
      client.send(JSON.stringify({ type: 'pair', token: server.pairingCode }));
    });

    assert.strictEqual(pairResponse.type, 'pair-ack');
    assert.strictEqual(pairResponse.success, true);

    client.close();
  } finally {
    await server.close();
  }
});

test('unpaired client command is rejected', async (t) => {
  const server = new ControlServer({ port: 8767 });

  try {
    await new Promise(resolve => setTimeout(resolve, 100));

    const client = new WebSocket('ws://127.0.0.1:8767');

    await new Promise((resolve, reject) => {
      client.on('open', resolve);
      client.on('error', reject);
    });

    // Try to send command without pairing
    const response = await new Promise((resolve) => {
      client.once('message', (data) => resolve(JSON.parse(data.toString())));
      client.send(JSON.stringify({ type: 'command', id: 'cmd-2', name: 'navigate' }));
    });

    assert.strictEqual(response.type, 'error');
    assert.strictEqual(response.code, 'not-paired');

    client.close();
  } finally {
    await server.close();
  }
});

test('invalid pairing code is rejected', async (t) => {
  const server = new ControlServer({ port: 8768 });

  try {
    await new Promise(resolve => setTimeout(resolve, 100));

    const client = new WebSocket('ws://127.0.0.1:8768');

    await new Promise((resolve, reject) => {
      client.on('open', resolve);
      client.on('error', reject);
    });

    // Try to pair with wrong code
    const response = await new Promise((resolve) => {
      client.once('message', (data) => resolve(JSON.parse(data.toString())));
      client.send(JSON.stringify({ type: 'pair', token: 'wrong-code' }));
    });

    assert.strictEqual(response.type, 'pair-ack');
    assert.strictEqual(response.success, false);
    assert.strictEqual(response.reason, 'invalid-token');

    client.close();
  } finally {
    await server.close();
  }
});

test('server generates a unique 8-char hex pairing code at startup', async (t) => {
  const server1 = new ControlServer({ port: 8780 });
  const server2 = new ControlServer({ port: 8781 });

  try {
    // Verify code is 8-character hex string
    assert.match(server1.pairingCode, /^[0-9a-f]{8}$/);
    assert.match(server2.pairingCode, /^[0-9a-f]{8}$/);

    // Verify codes are different between instances
    assert.notStrictEqual(server1.pairingCode, server2.pairingCode);
  } finally {
    await server1.close();
    await server2.close();
  }
});