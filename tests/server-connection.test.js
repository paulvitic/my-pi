import { test } from 'node:test';
import assert from 'node:assert';
import WebSocket from 'ws';
import { ControlServer } from '../services/connection-manager/index.js';

test('server accepts connection and tracks client', async (t) => {
  const server = new ControlServer();
  
  // Give server time to start
  await new Promise(resolve => setTimeout(resolve, 100));
  
  const client = new WebSocket('ws://127.0.0.1:8765');
  
  await new Promise((resolve, reject) => {
    client.on('open', resolve);
    client.on('error', reject);
  });
  
  // Verify server tracked the connection
  assert.strictEqual(server.connectedClients.size, 1);
  
  client.close();
  await server.close();
});

test('server removes client on disconnect', async (t) => {
  const server = new ControlServer();
  
  await new Promise(resolve => setTimeout(resolve, 100));
  
  const client = new WebSocket('ws://127.0.0.1:8765');
  
  await new Promise((resolve, reject) => {
    client.on('open', resolve);
    client.on('error', reject);
  });
  
  assert.strictEqual(server.connectedClients.size, 1);
  
  client.close();
  
  // Wait for close event to propagate
  await new Promise(resolve => setTimeout(resolve, 100));
  
  assert.strictEqual(server.connectedClients.size, 0);
  
  await server.close();
});