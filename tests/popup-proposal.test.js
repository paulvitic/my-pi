/**
 * Popup approval-view tests.
 *
 * Loads popup.js in a minimal DOM stub and verifies the view transition
 * logic: pending proposal -> approval panel; decision/expiry -> back to
 * normal view with feedback banner.
 */

import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POPUP_PATH = path.join(__dirname, '..', 'packages', 'browser-extension', 'popup.js');
const popupSource = fs.readFileSync(POPUP_PATH, 'utf8');

const ALL_IDS = [
  'pairing-panel', 'connected-panel', 'code-input', 'error-message',
  'status-dot', 'status-text', 'btn-connect', 'btn-cancel', 'btn-disconnect',
  'tab-list', 'tab-entries', 'no-tab-selected',
  'approval-panel', 'proposal-description', 'proposal-target', 'proposal-raw',
  'proposal-countdown', 'btn-accept', 'btn-reject', 'decision-feedback',
  'last-decision'
];

/** Elements that start hidden in popup.html (class="hidden"). */
const INITIAL_HIDDEN = new Set([
  'connected-panel', 'tab-list', 'approval-panel'
]);

/** Minimal DOM element stub. */
function makeElement(id) {
  // Seed the class set from the initial HTML state so assertions about
  // which panels start hidden behave like the real page.
  const classes = new Set(INITIAL_HIDDEN.has(id) ? ['hidden'] : []);
  return {
    id,
    textContent: '',
    style: {},
    value: '',
    disabled: false,
    className: [...classes].join(' '),
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (name) => classes.has(name),
      _set: classes
    },
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    appendChild() {},
    focus() {}
  };
}

/** Build a sandbox with popup.js + stubbed chrome APIs and DOM. */
function createPopupSandbox() {
  const elements = {};
  for (const id of ALL_IDS) elements[id] = makeElement(id);

  const documentListeners = {};
  const windowListeners = {};

  const sentMessages = [];
  let statusResponse = null; // what get-status replies with

  const chrome = {
    runtime: {
      sendMessage: async (msg) => {
        sentMessages.push(msg);
        if (msg.type === 'get-status') {
          return statusResponse;
        }
        return { success: true };
      }
    },
    tabs: {
      query: async () => []
    }
  };

  const timers = { intervals: [], timeouts: [] };

  // Track interval handles by callback identity so fireInterval can invoke
  // the real polling tick even though popup.js stores handles internally.
  let nextHandle = 1;
  const context = vm.createContext({
    chrome,
    console,
    URL,
    setInterval: (fn, ms) => {
      const entry = { handle: nextHandle++, fn, ms, cleared: false };
      timers.intervals.push(entry);
      return entry.handle;
    },
    clearInterval: (handle) => {
      const entry = timers.intervals.find((e) => e.handle === handle);
      if (entry) entry.cleared = true;
    },
    setTimeout: (fn, ms) => { const t = { fn, ms }; timers.timeouts.push(t); return t; },
    clearTimeout: (t) => { const i = timers.timeouts.indexOf(t); if (i >= 0) timers.timeouts.splice(i, 1); },
    document: {
      addEventListener: (type, fn) => { documentListeners[type] = fn; },
      visibilityState: 'visible',
      getElementById: (id) => elements[id] || null,
      createElement: () => makeElement('created')
    },
    window: {
      addEventListener: (type, fn) => { windowListeners[type] = fn; }
    }
  });

  // popup.js registers a DOMContentLoaded handler
  vm.runInContext(popupSource, context);
  const domReady = documentListeners['DOMContentLoaded'];
  assert.ok(domReady, 'popup.js should register DOMContentLoaded');
  domReady();

  return { context, elements, sentMessages, statusResponse: () => statusResponse, setStatus: (r) => { statusResponse = r; }, timers };
}

/** Run the active status-polling interval tick (1s cadence) and await it. */
async function fireInterval(sandbox) {
  const t = sandbox.timers.intervals.find((x) => !x.cleared && x.ms === 1000);
  if (t) await t.fn();
  // Let any chained async work (refreshTabList etc.) settle
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
}

test('no pending proposal keeps normal connected view', async () => {
  const s = createPopupSandbox();
  s.setStatus({ connected: true, paired: true, url: 'ws://x', bridgedTabId: 7, pendingProposal: null });

  await fireInterval(s); // run the polling tick with the new status

  const approval = s.elements['approval-panel'];
  assert.ok(approval.classList.contains('hidden'), 'approval panel stays hidden when nothing is pending');
  assert.ok(!s.elements['connected-panel'].classList.contains('hidden'), 'connected panel visible');
});

test('pending proposal switches popup to approval view with details and countdown', async () => {
  const s = createPopupSandbox();
  const expiresAt = Date.now() + 30_000;
  s.setStatus({
    connected: true,
    paired: true,
    url: 'ws://x',
    bridgedTabId: 7,
    pendingProposal: {
      id: 'prop-popup-1',
      name: 'write-field',
      params: { selector: '#email', value: 'a@b.c' },
      description: 'Set email to a@b.c',
      expiresAt
    }
  });

  await fireInterval(s);

  const approval = s.elements['approval-panel'];
  assert.ok(!approval.classList.contains('hidden'), 'approval panel shown when proposal pending');
  assert.ok(s.elements['pairing-panel'].classList.contains('hidden'), 'pairing panel hidden');
  assert.ok(s.elements['connected-panel'].classList.contains('hidden'), 'connected panel hidden while approving');
  assert.strictEqual(s.elements['proposal-description'].textContent, 'Set email to a@b.c');
  assert.ok(s.elements['proposal-target'].textContent.includes('#7'), 'target info shows bridged tab');
  const raw = JSON.parse(s.elements['proposal-raw'].textContent);
  assert.strictEqual(raw.name, 'write-field');
  assert.deepStrictEqual(raw.params, { selector: '#email', value: 'a@b.c' });
  assert.match(s.elements['proposal-countdown'].textContent, /Expires in \d+s/);
});

test('accept click sends approve-proposal and returns to normal view', async () => {
  const s = createPopupSandbox();
  const proposal = { id: 'p1', name: 'navigate', params: {}, description: 'Go', expiresAt: Date.now() + 30_000 };
  s.setStatus({
    connected: true, paired: true, url: 'ws://x', bridgedTabId: 7,
    pendingProposal: proposal
  });
  await fireInterval(s);

  // Clear the pending proposal BEFORE clicking so that any subsequent
  // queryStatus() inside the click handler sees the post-decision state
  // (mirrors the background clearing the proposal once decided).
  s.setStatus({ connected: true, paired: true, url: 'ws://x', bridgedTabId: 7, pendingProposal: null });
  await s.elements['btn-accept'].listeners.click();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));

  const sent = s.sentMessages.filter((m) => m.type === 'approve-proposal');
  assert.strictEqual(sent.length, 1, 'approve-proposal message should be sent once');
  assert.ok(s.elements['approval-panel'].classList.contains('hidden'), 'approval panel hidden after decision');
  assert.ok(!s.elements['connected-panel'].classList.contains('hidden'), 'normal view restored');
});

test('reject click sends reject-proposal and shows feedback banner', async () => {
  const s = createPopupSandbox();
  s.setStatus({
    connected: true, paired: true, url: 'ws://x', bridgedTabId: 7,
    pendingProposal: { id: 'p2', name: 'navigate', params: {}, description: 'Go', expiresAt: Date.now() + 30_000 }
  });
  await fireInterval(s);

  // Background clears the proposal on rejection before the popup re-polls.
  s.setStatus({ connected: true, paired: true, url: 'ws://x', bridgedTabId: 7, pendingProposal: null });
  await s.elements['btn-reject'].listeners.click();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));

  const sent = s.sentMessages.filter((m) => m.type === 'reject-proposal');
  assert.strictEqual(sent.length, 1, 'reject-proposal message should be sent once');
  assert.ok(s.elements['approval-panel'].classList.contains('hidden'), 'approval panel hidden after reject');

  const banner = s.elements['last-decision'];
  assert.ok(banner.classList.contains('rejected'), 'rejection feedback banner shown');
  assert.match(banner.textContent, /rejected/i);
});

test('proposal cleared by background returns popup to normal view', async () => {
  const s = createPopupSandbox();
  // Start with a pending proposal
  s.setStatus({
    connected: true, paired: true, url: 'ws://x', bridgedTabId: 7,
    pendingProposal: { id: 'p3', name: 'navigate', params: {}, description: 'Go', expiresAt: Date.now() + 30_000 }
  });
  await fireInterval(s);
  assert.ok(!s.elements['approval-panel'].classList.contains('hidden'));

  // Background cleared the proposal (expired or decided elsewhere)
  s.setStatus({ connected: true, paired: true, url: 'ws://x', bridgedTabId: 7, pendingProposal: null });
  await fireInterval(s);

  assert.ok(s.elements['approval-panel'].classList.contains('hidden'), 'approval panel hidden when proposal clears');
  assert.ok(!s.elements['connected-panel'].classList.contains('hidden'), 'normal view restored');
});
// --- add-browser-control-mcp-surface: entry / selection / click proposals ---

async function showProposal(proposal) {
  const s = createPopupSandbox();
  s.setStatus({ connected: true, paired: true, url: 'ws://x', bridgedTabId: 7, pendingProposal: proposal });
  await fireInterval(s);
  return s;
}

test('write-field proposal shows target element and the full value to be entered', async () => {
  const s = await showProposal({
    id: 'w1', name: 'write-field', params: { index: 2, value: 'ada@example.org' },
    description: 'Fill email', summary: ['Enter "ada@example.org" into: Email (input, email)'],
    expiresAt: Date.now() + 30_000
  });
  const text = s.elements['proposal-target'].textContent;
  assert.ok(!s.elements['approval-panel'].classList.contains('hidden'));
  assert.match(text, /bridged tab #7/);
  assert.match(text, /Enter "ada@example\.org" into: Email \(input, email\)/);
});

test('select-option proposal shows the control and chosen option', async () => {
  const s = await showProposal({
    id: 's1', name: 'select-option', params: { index: 3, value: 'tr' }, description: 'Pick country',
    summary: ['Choose "tr" in: Country (select)'], expiresAt: Date.now() + 30_000
  });
  assert.match(s.elements['proposal-target'].textContent, /Choose "tr" in: Country \(select\)/);
});

test('click proposal shows the target name and link destination', async () => {
  const s = await showProposal({
    id: 'c1', name: 'click', params: { index: 5 }, description: 'Go on',
    summary: ['Click: Next (a)', 'Link destination: https://example.test/next'], expiresAt: Date.now() + 30_000
  });
  const text = s.elements['proposal-target'].textContent;
  assert.match(text, /Click: Next/);
  assert.match(text, /Link destination: https:\/\/example\.test\/next/);
});

test('legacy proposals without a summary still render (bridged tab line only)', async () => {
  const s = await showProposal({ id: 'l1', name: 'navigate', params: {}, description: 'Go', expiresAt: Date.now() + 30_000 });
  assert.strictEqual(s.elements['proposal-target'].textContent, 'Will act on bridged tab #7');
});

test('entry proposal expiry clears the approval view like any other proposal', async () => {
  const s = await showProposal({
    id: 'e1', name: 'write-field', params: { index: 1, value: 'x' }, description: 'd',
    summary: ['Enter "x" into: Name (input)'], expiresAt: Date.now() + 30_000
  });
  assert.ok(!s.elements['approval-panel'].classList.contains('hidden'));
  s.setStatus({ connected: true, paired: true, url: 'ws://x', bridgedTabId: 7, pendingProposal: null }); // extension timed it out
  await fireInterval(s);
  assert.ok(s.elements['approval-panel'].classList.contains('hidden'));
  assert.ok(!s.elements['connected-panel'].classList.contains('hidden'));
});
