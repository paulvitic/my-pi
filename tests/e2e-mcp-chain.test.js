/**
 * Whole-chain pass without Chrome: MCP client -> MCP server -> ControlServer
 * -> (real WebSocket) -> real background.js -> page-side functions running in
 * a jsdom fixture page. Only chrome.* and the user's popup click are stubbed.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { JSDOM } from 'jsdom';
import { ControlServer } from '../services/connection-manager/index.js';
import { createMcpServer } from '../services/connection-manager/mcp-server.js';

const SDK = '../services/connection-manager/node_modules/@modelcontextprotocol/sdk/dist/esm';
const { Client } = await import(`${SDK}/client/index.js`);
const { InMemoryTransport } = await import(`${SDK}/inMemory.js`);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(__dirname, '..', 'packages', 'browser-extension', 'background.js'), 'utf8');
const TOKEN = 'chain-token';
const PORT = 8881;

const PAGE = `<!doctype html><title>Contact</title><body><h1>Message to TK</h1>
<form id="f"><label for="subject">Subject</label><input id="subject">
<label for="msg">Message</label><textarea id="msg"></textarea>
<input type="password" aria-label="PIN" value="1234">
<button type="submit">Send</button></form><a id="more" href="/more">More info</a></body>`;

test('chain: read page, approved write-field lands in the page, rejected click does nothing', async () => {
  const dom = new JSDOM(PAGE, { url: 'https://portal.example.test/contact', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window;
  let clicked = 0;
  win.document.getElementById('more').addEventListener('click', (e) => { clicked++; e.preventDefault(); });

  const chrome = {
    runtime: { onMessage: { addListener() {} }, onSuspend: { addListener() {} }, sendMessage: () => Promise.resolve() },
    tabs: { get: async (id) => ({ id }), update: async () => {}, onRemoved: { addListener() {} } },
    scripting: {
      // Run the injected function inside the jsdom page, as Chrome would.
      executeScript: async ({ func, args = [] }) => [{ result: win.eval(`(${func})`)(...args) }]
    },
    notifications: { create() {} }
  };
  // The extension hardcodes ws://127.0.0.1:8765; point it at this test's port.
  class TestSocket extends WebSocket { constructor(url) { super(url.replace(':8765', `:${PORT}`)); } }
  const ctx = vm.createContext({ chrome, WebSocket: TestSocket, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, URL });
  vm.runInContext(source + `
    globalThis.__x = { connect, disconnect, setBridgedTabId: (i) => { bridgedTabId = i; },
      getPendingProposal: () => pendingProposal, publicProposalState, executeApprovedProposal, rejectPendingProposal };`, ctx);
  const ext = ctx.__x;

  const control = new ControlServer({ port: PORT, pairingToken: TOKEN });
  await new Promise((r) => setTimeout(r, 100));
  const mcp = createMcpServer(control);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'chain', version: '0' });
  await Promise.all([mcp.connect(a), client.connect(b)]);
  const call = async (name, args = {}) => (await client.callTool({ name, arguments: args }));
  const body = (r) => r.content.map((c) => c.text).join('\n');
  const until = async (fn) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(fn(), 'condition not met in time'); };

  try {
    // Pair like the popup does, then bridge a tab.
    assert.deepStrictEqual({ ...(await ext.connect(TOKEN)) }, { success: true });
    ext.setBridgedTabId(1);
    assert.strictEqual(JSON.parse(body(await call('status'))).paired, true);

    // 1. Read the page through MCP (direct, no approval).
    const page = body(await call('read-page'));
    assert.match(page, /Message to TK/);
    const idxOf = (label) => Number(page.match(new RegExp(`\\[(\\d+)\\] [^\\n]*"${label}"`))[1]);
    assert.match(page, /"PIN" \(value hidden\)/);
    assert.ok(!page.includes('1234'), 'password value never leaves the page');

    // 2. Propose a write; nothing changes until the user accepts.
    const subjectIdx = idxOf('Subject');
    const pending = call('propose-write-field', { index: subjectIdx, value: 'Anfrage Bescheinigung', reason: 'fill subject' });
    await until(() => ext.getPendingProposal() !== null);
    assert.strictEqual(win.document.getElementById('subject').value, '', 'page untouched while awaiting approval');
    const shown = JSON.parse(JSON.stringify(ext.publicProposalState(ext.getPendingProposal())));
    assert.deepStrictEqual(shown.summary, ['Enter "Anfrage Bescheinigung" into: Subject (input)']);
    assert.match(shown.description, /fill subject/);

    await ext.executeApprovedProposal(); // the user's Accept click
    const done = await pending;
    assert.match(body(done), /Entered the value \(approved by the user\)/);
    assert.strictEqual(win.document.getElementById('subject').value, 'Anfrage Bescheinigung');

    // 3. A click proposal the user rejects must not touch the page.
    const rejected = call('propose-click', { index: idxOf('More info') });
    await until(() => ext.getPendingProposal() !== null);
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(ext.publicProposalState(ext.getPendingProposal()).summary)),
      ['Click: More info (a)', 'Link destination: https://portal.example.test/more']
    );
    ext.rejectPendingProposal();
    assert.match(body(await rejected), /rejected.*Nothing was changed/s);
    assert.strictEqual(clicked, 0);

    // 4. Audit trail: reads are direct, mutations carry decisions.
    const entries = control.auditLog.getEntries();
    assert.deepStrictEqual(entries.map((e) => e.name), ['read-page', 'write-field', 'click']);
    assert.deepStrictEqual(entries.map((e) => e.approvalDecision), [undefined, 'accepted', 'rejected']);
  } finally {
    ext.disconnect();
    await client.close();
    await control.close();
  }
});
