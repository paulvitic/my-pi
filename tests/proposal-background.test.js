/**
 * Proposal-flow tests for the background service worker.
 *
 * Covers: propose message handling (state storage, busy guard), timeout
 * expiry (fake timers), get-status exposure of pending-proposal state, and
 * accept/reject wiring from popup messages.
 */

import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKGROUND_PATH = path.join(__dirname, '..', 'packages', 'browser-extension', 'background.js');
const backgroundSource = fs.readFileSync(BACKGROUND_PATH, 'utf8');

// Test-only export hook so we can reach module-level functions/state.
const TEST_HOOK = `
globalThis.__test = {
  getBridgedTabId: () => bridgedTabId,
  setBridgedTabId: (id) => { bridgedTabId = id; },
  handleMessage,
  handleCommand,
  getPendingProposal: () => pendingProposal,
  setPendingProposal: (p) => { pendingProposal = p; },
  executeApprovedProposal,
  rejectPendingProposal,
  publicProposalState,
  // Simulate an established paired connection without a real WebSocket:
  // sets ws to a minimal send-capturing stub and flips paired=true.
  simulatePairedConnection: (sentMessages) => {
    ws = { readyState: 1, send: (data) => sentMessages.push(JSON.parse(data)), close: () => {} };
    paired = true;
  }
};
`;

// Mutable hook so tests can observe/override scripting behavior. Reset in
// createSandbox() so each test starts from a clean slate (node:test runs
// top-level tests sequentially).
let scriptHook = { calls: 0, targetedTabIds: [], onScript: null };

/**
 * Build a chrome API mock and a sandbox context for background.js.
 */
function createSandbox({ tabs = {}, notifications = [], runtimeMessages = [], onScript = null } = {}) {
  scriptHook = { calls: 0, targetedTabIds: [], onScript };
  const messageHandlers = [];
  const tabRemovedListeners = [];

  const chrome = {
    runtime: {
      onMessage: { addListener: (fn) => messageHandlers.push(fn) },
      onSuspend: { addListener: () => {} },
      sendMessage: (msg) => { runtimeMessages.push(msg); return Promise.resolve(); }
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
      // Delegates through the module-level hook so tests can override
      // behavior after sandbox creation without replacing the chrome object.
      executeScript: async (injection) => {
        scriptHook.calls++;
        if (injection && injection.target && injection.target.tabId !== undefined) {
          scriptHook.targetedTabIds.push(injection.target.tabId);
        }
        if (scriptHook.onScript) return scriptHook.onScript(injection);
        return [{ result: { detected: false, found: true, value: 'ok' } }];
      }
    },
    notifications: {
      create: (opts) => { notifications.push(opts); }
    }
  };

  const sentMessages = [];
  class FakeWebSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 1; }
    send(data) { sentMessages.push(JSON.parse(data)); }
    close() {}
  }

  const context = vm.createContext({
    chrome,
    WebSocket: FakeWebSocket,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    URL: globalThis.URL
  });

  vm.runInContext(backgroundSource + TEST_HOOK, context);

  return {
    context,
    testApi: context.__test,
    chrome,
    sentMessages,
    messageHandlers,
    tabRemovedListeners,
    notifications,
    runtimeMessages
  };
}

// --- Task 3.1: propose message handling ---

test('propose stores pending proposal state and notifies popup', () => {
  const sandbox = createSandbox();
  const api = sandbox.testApi;
  api.simulatePairedConnection(sandbox.sentMessages);

  api.handleMessage({
    type: 'propose',
    id: 'prop-1',
    name: 'navigate',
    params: { url: 'https://example.com' },
    description: 'Open example.com in the bridged tab'
  });

  const pending = api.getPendingProposal();
  assert.ok(pending, 'pending proposal should be stored');
  assert.strictEqual(pending.id, 'prop-1');
  assert.strictEqual(pending.name, 'navigate');
  assert.deepStrictEqual(pending.params, { url: 'https://example.com' });
  assert.strictEqual(pending.description, 'Open example.com in the bridged tab');
  assert.ok(typeof pending.expiresAt === 'number' && pending.expiresAt > Date.now());
  assert.ok(pending.timer, 'expiry timer should be armed');

  // Popup was notified so it can render the approval panel
  const notice = sandbox.runtimeMessages.find((m) => m.type === 'proposal-pending');
  assert.ok(notice, 'popup should receive a proposal-pending notification');
  assert.strictEqual(notice.id, 'prop-1');
  assert.strictEqual(notice.description, 'Open example.com in the bridged tab');

  // No result sent back yet — nothing executed
  assert.strictEqual(sandbox.sentMessages.filter((m) => m.type === 'result').length, 0);

  clearTimeout(pending.timer);
});

test('propose while another is pending sends busy failure and does not store', () => {
  const sandbox = createSandbox();
  const api = sandbox.testApi;
  api.simulatePairedConnection(sandbox.sentMessages);

  api.handleMessage({ type: 'propose', id: 'prop-first', name: 'navigate', params: {}, description: 'First' });
  const firstTimer = api.getPendingProposal().timer;

  api.handleMessage({ type: 'propose', id: 'prop-second', name: 'read-field', params: {}, description: 'Second' });

  const results = sandbox.sentMessages.filter((m) => m.type === 'result');
  assert.strictEqual(results.length, 1, 'busy rejection should produce one result message');
  assert.strictEqual(results[0].id, 'prop-second');
  assert.strictEqual(results[0].outcome, 'failure');
  assert.strictEqual(results[0].data.error, 'busy');

  // Original proposal remains pending; the second was not stored
  assert.strictEqual(api.getPendingProposal().id, 'prop-first');

  clearTimeout(firstTimer);
});

// --- Task 3.2: timeout expiry (short fake timers via direct timer firing) ---

test('proposal expiry sends proposal-timeout failure and clears state', () => {
  const sandbox = createSandbox();
  const api = sandbox.testApi;
  api.simulatePairedConnection(sandbox.sentMessages);

  // Replace setTimeout so we control when the expiry fires without waiting 60s
  let capturedCallback = null;
  sandbox.context.setTimeout = (fn, ms) => {
    capturedCallback = fn;
    return 12345; // fake timer id
  };

  api.handleMessage({ type: 'propose', id: 'prop-expire', name: 'navigate', params: {}, description: 'Expiring action' });
  assert.ok(capturedCallback, 'expiry timer callback should have been registered');
  assert.strictEqual(api.getPendingProposal().timer, 12345);

  // Fire the expiry
  capturedCallback();

  const results = sandbox.sentMessages.filter((m) => m.type === 'result');
  assert.strictEqual(results.length, 1);
  assert.strictEqual(results[0].id, 'prop-expire');
  assert.strictEqual(results[0].outcome, 'failure');
  assert.strictEqual(results[0].data.error, 'proposal-timeout');

  // State cleared
  assert.strictEqual(api.getPendingProposal(), null);
});

test('stale expiry callback for a decided proposal does not fire again', () => {
  const sandbox = createSandbox();
  const api = sandbox.testApi;
  api.simulatePairedConnection(sandbox.sentMessages);

  let capturedCallback = null;
  sandbox.context.setTimeout = (fn) => { capturedCallback = fn; return 999; };

  api.handleMessage({ type: 'propose', id: 'prop-decided', name: 'navigate', params: {}, description: 'Decided action' });

  // User rejects before expiry
  const rejectResponse = rejectViaHandler(sandbox, 'prop-decided');
  assert.strictEqual(rejectResponse.success, true);

  // A late expiry callback (if one somehow fires) must not double-send
  capturedCallback();
  const results = sandbox.sentMessages.filter((m) => m.type === 'result');
  assert.strictEqual(results.length, 1, 'only the rejection result should be sent');
  assert.strictEqual(results[0].outcome, 'rejected');
});

/** Helper: drive the popup's reject-proposal message through the runtime handler. */
function rejectViaHandler(sandbox, proposalId) {
  const handler = sandbox.messageHandlers[0];
  let response = null;
  handler({ type: 'reject-proposal', id: proposalId }, {}, (r) => { response = r; });
  return response;
}

// --- Task 3.3: get-status exposes pending-proposal state ---

test('get-status returns null pendingProposal when none is pending', () => {
  const sandbox = createSandbox();
  const handler = sandbox.messageHandlers[0];

  let response = null;
  handler({ type: 'get-status' }, {}, (r) => { response = r; });

  assert.strictEqual(response.pendingProposal, null);
});

test('get-status returns proposal fields (id, description, expiresAt) when pending', () => {
  const sandbox = createSandbox();
  const api = sandbox.testApi;
  api.simulatePairedConnection(sandbox.sentMessages);

  api.handleMessage({
    type: 'propose',
    id: 'prop-status',
    name: 'write-field',
    params: { selector: '#user', value: 'bob' },
    description: 'Set username to bob'
  });

  const handler = sandbox.messageHandlers[0];
  let response = null;
  handler({ type: 'get-status' }, {}, (r) => { response = r; });

  assert.ok(response.pendingProposal, 'pendingProposal should be present');
  assert.strictEqual(response.pendingProposal.id, 'prop-status');
  assert.strictEqual(response.pendingProposal.name, 'write-field');
  assert.deepStrictEqual(response.pendingProposal.params, { selector: '#user', value: 'bob' });
  assert.strictEqual(response.pendingProposal.description, 'Set username to bob');
  assert.ok(typeof response.pendingProposal.expiresAt === 'number');

  clearTimeout(api.getPendingProposal().timer);
});

// --- Task 4.3 (extension side): accept executes, reject does not ---

test('approve-proposal executes the action against the bridged tab and sends result', async () => {
  const targetTab = { id: 55, url: 'https://target.example.com' };
  const sandbox = createSandbox({
    tabs: { 55: targetTab },
    onScript: () => [{ result: { found: true, value: 'written' } }]
  });
  const api = sandbox.testApi;
  api.simulatePairedConnection(sandbox.sentMessages);
  api.setBridgedTabId(55); // user has selected the tab for bridging

  api.handleMessage({
    type: 'propose',
    id: 'prop-accept',
    name: 'write-field',
    params: { selector: '#email', value: 'a@b.c' },
    description: 'Set email field'
  });

  // The approve handler is async; wait for it to settle before asserting.
  const response = await api.executeApprovedProposal();

  assert.strictEqual(response.success, true);
  assert.deepStrictEqual(scriptHook.targetedTabIds, [55], 'execution should target the bridged tab');

  const results = sandbox.sentMessages.filter((m) => m.type === 'result');
  assert.strictEqual(results.length, 1);
  assert.strictEqual(results[0].id, 'prop-accept');
  assert.strictEqual(results[0].outcome, 'success');

  // Proposal state cleared after decision
  assert.strictEqual(api.getPendingProposal(), null);
});

test('reject-proposal sends rejected result without executing', async () => {
  const sandbox = createSandbox();
  const api = sandbox.testApi;
  api.simulatePairedConnection(sandbox.sentMessages);

  api.handleMessage({
    type: 'propose',
    id: 'prop-reject',
    name: 'write-field',
    params: { selector: '#email', value: 'a@b.c' },
    description: 'Set email field'
  });

  const response = rejectViaHandler(sandbox, 'prop-reject');
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.strictEqual(response.success, true);
  assert.strictEqual(scriptHook.calls, 0, 'no scripting should run on rejection');

  const results = sandbox.sentMessages.filter((m) => m.type === 'result');
  assert.strictEqual(results.length, 1);
  assert.strictEqual(results[0].id, 'prop-reject');
  assert.strictEqual(results[0].outcome, 'rejected');

  assert.strictEqual(api.getPendingProposal(), null);
});

test('approve-proposal with no pending proposal returns failure', async () => {
  const sandbox = createSandbox();
  const api = sandbox.testApi;
  api.simulatePairedConnection(sandbox.sentMessages);

  const response = await api.executeApprovedProposal();

  assert.strictEqual(response.success, false);
  assert.strictEqual(response.error, 'no-pending-proposal');
});

test('reject-proposal with no pending proposal returns failure', () => {
  const sandbox = createSandbox();
  const api = sandbox.testApi;
  api.simulatePairedConnection(sandbox.sentMessages);

  const response = rejectViaHandler(sandbox, 'nonexistent');
  assert.strictEqual(response.success, false);
  assert.strictEqual(response.error, 'no-pending-proposal');
});