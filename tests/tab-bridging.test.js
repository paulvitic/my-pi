/**
 * Tab-bridging tests for the background service worker logic.
 *
 * The service worker (background.js) is not an ES module and uses Chrome
 * APIs directly, so these tests mock the `chrome` namespace on globalThis
 * and evaluate background.js source with a small test hook appended.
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

/**
 * Build a chrome API mock and a sandbox context for background.js.
 */
function createSandbox({ tabs = {}, notifications = [], runtimeMessages = [] } = {}) {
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
    scripting: { executeScript: async () => [{ result: { detected: false } }] },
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

// --- Task 1.2: select-tab message handler ---

test('select-tab sets bridgedTabId and responds with tab-selected shape', async () => {
  const sandbox = createSandbox({ tabs: { 7: { id: 7, url: 'https://example.com' } } });
  const handler = sandbox.messageHandlers[0];

  let response = null;
  const keepOpen = handler({ type: 'select-tab', tabId: 7 }, {}, (r) => { response = r; });

  assert.strictEqual(keepOpen, true, 'should keep message channel open for async response');
  // Flush microtasks for the async tabs.get promise chain
  await new Promise((resolve) => setImmediate(resolve));

  // Cross-realm objects: compare via JSON to avoid prototype mismatch
  assert.strictEqual(JSON.stringify(response), JSON.stringify({ type: 'tab-selected', tabId: 7 }));
  assert.strictEqual(sandbox.testApi.getBridgedTabId(), 7);
});

test('select-tab returns failure response when tab does not exist', async () => {
  const sandbox = createSandbox({ tabs: {} });
  const handler = sandbox.messageHandlers[0];

  let response = null;
  handler({ type: 'select-tab', tabId: 99 }, {}, (r) => { response = r; });
  await new Promise((resolve) => setImmediate(resolve));

  assert.strictEqual(JSON.stringify(response), JSON.stringify({ success: false, error: 'tab-not-found' }));
  assert.strictEqual(sandbox.testApi.getBridgedTabId(), null);
});

// --- Task 1.3: get-status includes bridgedTabId ---

test('get-status response includes bridgedTabId (null when unset)', async () => {
  const sandbox = createSandbox({ tabs: {} });
  const handler = sandbox.messageHandlers[0];

  let response = null;
  handler({ type: 'get-status' }, {}, (r) => { response = r; });

  assert.strictEqual(response.bridgedTabId, null);

  // After selecting a tab, get-status reflects it
  sandbox.testApi.setBridgedTabId(5);
  let response2 = null;
  handler({ type: 'get-status' }, {}, (r) => { response2 = r; });
  assert.strictEqual(response2.bridgedTabId, 5);
});

// --- Task 2.1: onRemoved clears bridge and notifies ---

test('onRemoved clears bridgedTabId and fires notification when bridged tab closes', () => {
  const sandbox = createSandbox({ tabs: { 7: { id: 7 } } });
  sandbox.testApi.setBridgedTabId(7);

  assert.ok(sandbox.tabRemovedListeners.length > 0, 'onRemoved listener should be registered');

  sandbox.tabRemovedListeners[0](7, {});
  assert.strictEqual(sandbox.testApi.getBridgedTabId(), null);
  assert.strictEqual(sandbox.notifications.length, 1);
  assert.match(sandbox.notifications[0].message, /Bridged tab was closed/);
});

test('onRemoved does not clear bridge for other tabs', () => {
  const sandbox = createSandbox({ tabs: { 7: { id: 7 } } });
  sandbox.testApi.setBridgedTabId(7);

  sandbox.tabRemovedListeners[0](8, {});
  assert.strictEqual(sandbox.testApi.getBridgedTabId(), 7);
  assert.strictEqual(sandbox.notifications.length, 0);
});

// --- Task 3.1: commands target the bridged tab; no-target outcome ---

test('command with no bridged tab returns no-target-tab failure', async () => {
  const sandbox = createSandbox({ tabs: {} });
  const api = sandbox.testApi;

  // Simulate a paired connection so handleCommand proceeds past the guard
  api.simulatePairedConnection(sandbox.sentMessages);

  await api.handleCommand({ id: 'cmd-1', name: 'navigate', params: { url: 'https://example.com' } });

  const resultMsg = sandbox.sentMessages.find((m) => m.type === 'result');
  assert.ok(resultMsg, 'a result message should have been sent');
  assert.strictEqual(resultMsg.outcome, 'failure');
  assert.strictEqual(resultMsg.data.error, 'no-target-tab');
});

test('command executes against the bridged tab, not the active tab', async () => {
  const targetTab = { id: 42, url: 'https://target.example.com' };
  const sandbox = createSandbox({ tabs: { 42: targetTab } });
  const api = sandbox.testApi;
  api.setBridgedTabId(42);

  // Track which tab ids scripting targets
  const targetedTabIds = [];
  sandbox.chrome.scripting.executeScript = async ({ target }) => {
    targetedTabIds.push(target.tabId);
    return [{ result: { found: true, value: 'hello' } }];
  };

  api.simulatePairedConnection(sandbox.sentMessages);

  await api.handleCommand({ id: 'cmd-2', name: 'read-field', params: { selector: '#x' } });

  const resultMsg = sandbox.sentMessages.find((m) => m.type === 'result');
  assert.strictEqual(resultMsg.outcome, 'success');
  assert.deepStrictEqual(targetedTabIds, [42], 'scripting should target the bridged tab');
});

// --- Task 3.2: in-flight command when bridged tab closes fails gracefully ---

test('command while bridged tab is gone returns failure (no crash)', async () => {
  const sandbox = createSandbox({ tabs: {} }); // tab 99 does not exist
  const api = sandbox.testApi;
  api.setBridgedTabId(99);

  api.simulatePairedConnection(sandbox.sentMessages);

  await api.handleCommand({ id: 'cmd-3', name: 'read-field', params: { selector: '#x' } });

  const resultMsg = sandbox.sentMessages.find((m) => m.type === 'result');
  assert.ok(resultMsg, 'a result message should have been sent');
  assert.strictEqual(resultMsg.outcome, 'failure');
  assert.strictEqual(resultMsg.data.error, 'no-target-tab');
  // Actionable hint so a server-side agent knows how to recover
  assert.match(resultMsg.data.message, /select a new tab/i);
  // Bridge state cleared so subsequent commands also fail with no-target
  assert.strictEqual(api.getBridgedTabId(), null);
});