/**
 * End-to-end over real stdio: spawn the MCP entry as a child process (as Pi
 * would), drive it with an MCP client, and play the browser extension with a
 * stub WebSocket client that pairs using the code printed on stderr.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const SDK = '../services/connection-manager/node_modules/@modelcontextprotocol/sdk/dist/esm';
const { Client } = await import(`${SDK}/client/index.js`);
const { StdioClientTransport } = await import(`${SDK}/client/stdio.js`);

const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'services', 'connection-manager', 'mcp-stdio.js');
const PORT = 8871;
const CODE_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-it-')), 'sub', 'pairing-code');

test('stdio: status → navigate → read-page → propose-write-field (accepted) → rejected click', async () => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [ENTRY], env: { ...process.env, PORT: String(PORT), PAIRING_CODE_FILE: CODE_FILE }, stderr: 'pipe' });
  const client = new Client({ name: 'it', version: '0' });

  // Capture the pairing code the server prints on stderr.
  let stderr = '';
  const codeSeen = new Promise((resolve) => {
    transport.stderr.on('data', (d) => {
      stderr += d.toString();
      const m = stderr.match(/Pairing code: ([0-9a-f]+)/);
      if (m) resolve(m[1]);
    });
  });
  const connected = client.connect(transport); // stdout must carry only MCP frames, or this fails
  const code = await Promise.race([codeSeen, new Promise((_, rej) => setTimeout(() => rej(new Error('no pairing code on stderr')), 8000))]);
  await connected;

  // The code is also readable from a private file (the harness may hide stderr).
  assert.strictEqual(fs.readFileSync(CODE_FILE, 'utf8').trim(), code);
  assert.strictEqual(fs.statSync(CODE_FILE).mode & 0o777, 0o600);

  const call = async (name, args = {}) => (await client.callTool({ name, arguments: args }));
  const body = (r) => r.content.map((c) => c.text).join('\n');
  let ext;
  try {
    // Before the extension pairs, tools explain what is missing.
    assert.strictEqual(JSON.parse(body(await call('status'))).paired, false);
    assert.match(body(await call('read-page')), /no-executor-available/);

    // Stub extension pairs with the code from stderr.
    const frames = [];
    ext = new WebSocket(`ws://127.0.0.1:${PORT}`);
    await new Promise((res, rej) => { ext.on('open', res); ext.on('error', rej); });
    await new Promise((res) => { ext.once('message', () => res()); ext.send(JSON.stringify({ type: 'pair', token: code })); });
    ext.on('message', (d) => {
      const m = JSON.parse(d.toString());
      frames.push(m);
      if (m.type === 'command' && m.name === 'navigate') ext.send(JSON.stringify({ type: 'result', id: m.id, outcome: 'success', data: { url: m.params.url } }));
      if (m.type === 'command' && m.name === 'read-page') ext.send(JSON.stringify({ type: 'result', id: m.id, outcome: 'success', data: {
        url: 'https://example.test/f', title: 'Form', text: 'Fill me', elements: [{ index: 1, tag: 'input', type: 'text', name: 'Name' }, { index: 2, tag: 'a', name: 'Next', href: 'https://example.test/n' }], elementCount: 2 } }));
      if (m.type === 'propose' && m.name === 'write-field') ext.send(JSON.stringify({ type: 'result', id: m.id, outcome: 'success', data: { written: true } }));
      if (m.type === 'propose' && m.name === 'click') ext.send(JSON.stringify({ type: 'result', id: m.id, outcome: 'rejected' }));
    });

    assert.strictEqual(JSON.parse(body(await call('status'))).paired, true);
    assert.match(body(await call('navigate', { url: 'https://example.test/f' })), /Navigated to https:\/\/example\.test\/f/);
    assert.match(body(await call('read-page')), /\[1\] input:text "Name"/);

    const w = await call('propose-write-field', { index: 1, value: 'Ada' });
    assert.match(body(w), /Entered the value \(approved by the user\)/);
    const proposal = frames.find((f) => f.type === 'propose' && f.name === 'write-field');
    assert.deepStrictEqual(proposal.params, { index: 1, value: 'Ada' });
    assert.ok(proposal.id, 'correlation id present');

    const c = await call('propose-click', { index: 2 });
    assert.match(body(c), /rejected/);

    // Everything the extension saw: direct commands for reads, proposals for mutations.
    assert.deepStrictEqual(frames.filter((f) => f.type === 'command').map((f) => f.name), ['navigate', 'read-page']);
    assert.deepStrictEqual(frames.filter((f) => f.type === 'propose').map((f) => f.name), ['write-field', 'click']);
  } finally {
    if (ext) ext.close();
    await client.close();
    // Child removes the file on exit.
    for (let i = 0; i < 50 && fs.existsSync(CODE_FILE); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(!fs.existsSync(CODE_FILE), 'pairing code file is removed when the server exits');
  }
});
