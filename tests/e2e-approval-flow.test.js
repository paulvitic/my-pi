/**
 * Full-stack approval-flow integration test (task 5.1).
 *
 * Wires the REAL background service worker into the REAL control server over
 * an in-process WebSocket bridge and walks the complete acceptance sequence:
 *
 *   server.proposeCommand → extension receives propose → user accepts via
 *   approve-proposal message → action executes against the bridged tab →
 *   result flows back to the server → audit log shows accepted + execution
 *   outcome under one id.
 *
 * Also covers reject (no execution) and expiry (audit expired), plus backward
 * compatibility: a direct command dispatch while a proposal is pending still
 * behaves exactly as before (task 5.2).
 */

import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { ControlServer } from '../services/connection-manager/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKGROUND_PATH = path.join(__dirname, '..', 'packages', 'browser-extension', 'background.js');
const backgroundSource = fs.readFileSync(BACKGROUND_PATH, 'utf8');

const TEST_TOKEN = 'itok-approval-flow';

// --- Background sandbox with real bridged-tab behavior ------------------

/** Track scripting calls across the VM boundary (see proposal-background.test.js). */
let scriptHook = { calls: 0, targetedTabIds: [], onScript: null };

function createSandbox({ tabs = {}, onScript = null } = {}) {
  scriptHook = { calls: 0, targetedTabIds: [], onScript };
  const messageHandlers = [];
  const tabRemovedListeners = [];

  const chrome = {
    runtime: {
      onMessage: { addListener: (fn) => messageHandlers.push(fn) },
      onSuspend: { addListener: () => {} },
      sendMessage: async () => {}
    },
    tabs: {
      get: async (tabId) => {
        if (tabs[tabId] === undefined || tabs[tabId] === null) {
          throw new Error(`No tab with id: ${tabId}`);
        }
        return tabs[tabId];
      },
      query: async () => [],
      update: async () => {},
      onRemoved: { addListener: (fn) => tabRemovedListeners.push(fn) }
    },
    scripting: {
      executeScript: async (injection) => {
        scriptHook.calls++;
        if (injection && injection.target && injection.target.tabId !== undefined) {
          scriptHook.targetedTabIds.push(injection.target.tabId);
        }
        if (scriptHook.onScript) return scriptHook.onScript(injection);
        return [{ result: { found: true, value: 'executed', detected: false } }];
      }
    },
    notifications: { create: () => {} }
  };

  // Capture what the service worker sends over the wire so the test bridge
  // can forward it to the server.
  const sentMessages = [];

  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0; // CONNECTING until open() is invoked
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
    }
    send(data) { sentMessages.push(JSON.parse(data)); }
    close() { this.readyState = 3; }
  }

  const context = vm.createContext({
    chrome,
    WebSocket: FakeWebSocket,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    URL: globalThis.URL,
    crypto: globalThis.crypto
  });

  const TEST_HOOK = `
globalThis.__test = {
  setBridgedTabId: (id) => { bridgedTabId = id; },
  handleMessage,
  handleCommand,
  getPendingProposal: () => pendingProposal,
  executeApprovedProposal,
  rejectPendingProposal,
  publicProposalState,
  setWs: (socket) => { ws = socket; paired = true; },
  openSocket: (url) => {
    // Simulate the service worker opening the WS to the given URL. The test
    // supplies a real ws instance as the constructor target.
    ws = new RealWebSocket(url);
    return ws;
  }
};
`;

  vm.runInContext(backgroundSource + TEST_HOOK, context);

  return { context, testApi: context.__test, chrome, sentMessages, messageHandlers };
}

/**
 * Start a server and connect a real background.js sandbox through a live
 * WebSocket bridge. The extension's FakeWebSocket is replaced with the real
 * `ws` client so messages actually cross the wire into ControlServer.
 */
async function setupFullStack(port, options = {}) {
  const server = new ControlServer({ port, pairingToken: TEST_TOKEN });
  await new Promise((resolve) => setTimeout(resolve, 100));

  const sandbox = createSandbox(options);
  const api = sandbox.testApi;

  // Connect the REAL server-side websocket client that will act as the
  // extension's transport. background.js creates its own WebSocket via the
  // injected constructor — we intercept by pointing it at our real client.
  const extSocket = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise((resolve, reject) => {
    extSocket.on('open', resolve);
    extSocket.on('error', reject);
  });

  // Pair over the real socket
  await new Promise((resolve) => {
    extSocket.once('message', () => resolve());
    extSocket.send(JSON.stringify({ type: 'pair', token: TEST_TOKEN }));
  });

  // Bridge: deliver server -> extension frames to the background message
  // handlers, and record every frame that crosses the wire in either direction.
  // Outbound (extension -> server) frames are captured here rather than via
  // sandbox.sentMessages because the SW's ws object is replaced by the real
  // socket below.
  const wireMessages = [];
  const originalSend = extSocket.send.bind(extSocket);
  extSocket.send = (data) => {
    try { wireMessages.push(JSON.parse(data)); } catch { /* non-JSON, ignore */ }
    return originalSend(data);
  };
  extSocket.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    wireMessages.push(msg);
    if (msg.type === 'propose' || msg.type === 'command') {
      // Deliver to background.js handleMessage (the runtime message path used
      // for propose; commands arrive through the WS handler in the real SW).
      api.handleMessage(msg);
    }
  });

  // Replace the sandbox's ws with the real socket so sendResult reaches the server.
  api.setWs(extSocket);

  // Drive pairing state inside background.js: the SW sets paired=true on
  // pair-ack. Simulate that by calling its internal path — setWs already
  // flips paired, so nothing else is needed.

  return { server, extSocket, sandbox, api, wireMessages };
}

/** Wait until predicate is true or timeout ms elapses. */
async function waitFor(predicate, timeoutMs = 2000, intervalMs = 10) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

// --- Task 5.1: accept path -------------------------------------------------

test('e2e: propose → accept executes against bridged tab and audits accepted+executed', async () => {
  const { server, extSocket, api } = await setupFullStack(8801, {
    tabs: { 42: { id: 42, url: 'https://shop.example.com' } },
    onScript: () => [{ result: { found: true, value: 'written-ok', detected: false } }]
  });

  try {
    api.setBridgedTabId(42);

    // User proposes an action from the CLI side
    const proposalPromise = server.proposeCommand(
      'write-field',
      { selector: '#email', value: 'shopper@example.com' },
      'Set the email field to shopper@example.com',
      5000
    );

    // Wait for the extension to store the pending proposal
    const stored = await waitFor(() => api.getPendingProposal() !== null);
    assert.ok(stored, 'extension should receive and store the proposal');
    assert.strictEqual(api.getPendingProposal().id.length > 0, true);

    // Popup sees the pending proposal via get-status
    const state = api.publicProposalState(api.getPendingProposal());
    assert.ok(state && state.id === api.getPendingProposal().id, 'public state exposes the pending proposal');

    // User accepts — popup sends approve-proposal through the runtime channel.
    // In the real SW this goes through chrome.runtime.onMessage; here we call
    // the exposed function directly (same code path the handler invokes).
    await api.executeApprovedProposal();

    // The result must flow back over the wire to the server
    const settled = await waitFor(() => server.pendingProposals.size === 0);
    assert.ok(settled, 'server should clear the pending proposal after the result arrives');

    const result = await proposalPromise;
    assert.strictEqual(result.outcome, 'success', `proposal should succeed: ${JSON.stringify(result)}`);
    // executeWriteField returns { selector } on success — mirror the real shape
    assert.deepStrictEqual(result.data, { selector: '#email' });

    // Execution targeted the bridged tab
    assert.deepStrictEqual(scriptHook.targetedTabIds, [42], 'action executed against the bridged tab');
    assert.ok(scriptHook.calls >= 1, 'scripting API was invoked');

    // Audit log: one entry under the proposal id — accepted + execution outcome
    const entry = server.auditLog.findByCommandId(result.id);
    assert.ok(entry, 'audit entry exists under the proposal id');
    assert.strictEqual(entry.name, 'write-field');
    assert.strictEqual(entry.dispatchOutcome, 'proposed');
    assert.strictEqual(entry.approvalDecision, 'accepted');
    assert.strictEqual(entry.executionOutcome, 'success');
    assert.deepStrictEqual(entry.executionData, { selector: '#email' });

    // Pending state fully cleared on the extension side
    assert.strictEqual(api.getPendingProposal(), null);
  } finally {
    extSocket.close();
    await server.close();
  }
});

// --- Task 5.1: reject path -------------------------------------------------

test('e2e: propose → reject sends rejected result with no execution and audits rejected', async () => {
  const { server, extSocket, api } = await setupFullStack(8802, {
    tabs: { 43: { id: 43, url: 'https://shop.example.com' } },
    onScript: () => [{ result: { found: true, value: 'ok', detected: false } }]
  });

  try {
    api.setBridgedTabId(43);

    const proposalPromise = server.proposeCommand(
      'read-field',
      { selector: '#password' },
      'Read the password field',
      5000
    );

    await waitFor(() => api.getPendingProposal() !== null);

    // User rejects — rejectPendingProposal is exactly what the runtime
    // message handler calls for a reject-proposal popup message.
    const response = api.rejectPendingProposal();
    assert.strictEqual(response.success, true);

    const settled = await waitFor(() => server.pendingProposals.size === 0);
    assert.ok(settled);

    const result = await proposalPromise;
    assert.strictEqual(result.outcome, 'rejected');
    assert.strictEqual(result.data, undefined);

    // No execution happened at all
    assert.strictEqual(scriptHook.calls, 0, 'no scripting should run on rejection');

    // Audit: rejected, no execution outcome recorded
    const entry = server.auditLog.findByCommandId(result.id);
    assert.ok(entry);
    assert.strictEqual(entry.dispatchOutcome, 'proposed');
    assert.strictEqual(entry.approvalDecision, 'rejected');
    assert.strictEqual(entry.executionOutcome, undefined);
    assert.strictEqual(entry.executionData, undefined);

    assert.strictEqual(api.getPendingProposal(), null);
  } finally {
    extSocket.close();
    await server.close();
  }
});

// --- Task 5.1: expiry path -------------------------------------------------

test('e2e: unanswered proposal expires and audits expired with no execution', async () => {
  const { server, extSocket, api } = await setupFullStack(8803, {
    tabs: { 44: { id: 44, url: 'https://shop.example.com' } }
  });

  try {
    api.setBridgedTabId(44);

    // Very short server-side timeout so the test finishes quickly
    const proposalPromise = server.proposeCommand(
      'navigate',
      { url: 'https://example.com' },
      'Open example.com',
      200
    );

    await waitFor(() => api.getPendingProposal() !== null);

    // Nobody responds — wait for the server-side timeout to fire
    const result = await proposalPromise;
    assert.strictEqual(result.outcome, 'failure');
    assert.strictEqual(result.data.error, 'proposal-timeout');

    // No execution happened
    assert.strictEqual(scriptHook.calls, 0, 'expired proposal must never execute');

    // Audit: expired, no execution outcome
    const entry = server.auditLog.findByCommandId(result.id);
    assert.ok(entry);
    assert.strictEqual(entry.approvalDecision, 'expired');
    assert.strictEqual(entry.executionOutcome, undefined);

    assert.strictEqual(server.pendingProposals.size, 0);
  } finally {
    extSocket.close();
    await server.close();
  }
});

// --- Task 5.2: backward compatibility ---------------------------------------

test('e2e: direct command dispatch works unchanged while a proposal is pending', async () => {
  const { server, extSocket, sandbox, api } = await setupFullStack(8804, {
    tabs: { 45: { id: 45, url: 'https://shop.example.com' } },
    onScript: () => [{ result: { found: true, value: 'direct-cmd', detected: false } }]
  });

  try {
    api.setBridgedTabId(45);

    // Hold a proposal open (no responder)
    const proposalPromise = server.proposeCommand(
      'write-field',
      { selector: '#x', value: 'pending' },
      'Pending action',
      5000
    );
    await waitFor(() => api.getPendingProposal() !== null);

    // Dispatch a direct command — must behave exactly as before
    // executeReadField returns { value } on success — mirror the real shape
    const cmdResult = await server.dispatchCommand('read-field', { selector: '#y' }, 2000);
    assert.strictEqual(cmdResult.outcome, 'success');
    assert.deepStrictEqual(cmdResult.data, { value: 'direct-cmd' });

    // The direct command executed against the bridged tab and did not touch
    // the pending proposal
    assert.ok(scriptHook.targetedTabIds.includes(45), 'direct command targets the bridged tab');
    assert.ok(api.getPendingProposal(), 'proposal still pending after direct command');

    // Audit: direct command entry has execution outcome but no approval fields
    const cmdEntry = server.auditLog.findByCommandId(cmdResult.id);
    assert.ok(cmdEntry, 'direct command audited under its own id');
    assert.strictEqual(cmdEntry.executionOutcome, 'success');
    assert.strictEqual(cmdEntry.approvalDecision, undefined);

    // Clean up: reject the held proposal
    api.rejectPendingProposal();
    const proposalResult = await proposalPromise;
    assert.strictEqual(proposalResult.outcome, 'rejected');
  } finally {
    extSocket.close();
    await server.close();
  }
});

test('e2e: submit-like commands are refused by both layers before proposing', async () => {
  const { server, extSocket, sandbox, api, wireMessages } = await setupFullStack(8805);

  try {
    // Server-side safety check throws before anything is proposed
    await assert.rejects(
      () => server.proposeCommand('submit-form', {}, 'Submit the form'),
      /submit-refused/
    );
    assert.strictEqual(server.pendingProposals.size, 0);
    assert.strictEqual(api.getPendingProposal(), null);

    // Extension-side guard also refuses (defense in depth). The command id is
    // required so sendResult can correlate; use a known id. Outbound frames are
    // recorded on the bridge's wireMessages array.
    await api.handleCommand({ id: 'cmd-safety-1', name: 'press-enter', params: {} });
    await new Promise((r) => setTimeout(r, 50));
    const results = wireMessages.filter((m) => m.type === 'result');
    assert.strictEqual(results.length, 1);
    assert.strictEqual(results[0].id, 'cmd-safety-1');
    assert.strictEqual(results[0].outcome, 'failure');
    assert.strictEqual(results[0].data.error, 'submit-refused');
  } finally {
    extSocket.close();
    await server.close();
  }
});