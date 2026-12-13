/**
 * Approved page mutations (write-field, select-option, set-checkbox, click,
 * submit): page-side execution against a jsdom fixture, element-index
 * addressing (incl. stale snapshots), and extension-side routing.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(__dirname, '..', 'packages', 'browser-extension', 'background.js'), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));

const HOOK = `globalThis.__t = { pageReadPage, pageMutate, executeMutation, handleCommand, handleMessage, executeApprovedProposal,
  setBridgedTabId: (i) => { bridgedTabId = i; },
  sim: (sent) => { ws = { readyState: 1, send: (d) => sent.push(JSON.parse(d)), close() {} }; paired = true; } };`;

function sandbox({ executeScript, tabs = { 1: { id: 1 } } } = {}) {
  const chrome = {
    runtime: { onMessage: { addListener() {} }, onSuspend: { addListener() {} }, sendMessage: () => Promise.resolve() },
    tabs: { get: async (id) => { if (!tabs[id]) throw new Error('no tab'); return tabs[id]; }, onRemoved: { addListener() {} }, update: async () => {} },
    scripting: { executeScript: executeScript || (async () => [{ result: { detected: false } }]) },
    notifications: { create() {} }
  };
  const ctx = vm.createContext({ chrome, WebSocket: class { static OPEN = 1; }, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout });
  vm.runInContext(source + HOOK, ctx);
  return ctx.__t;
}

const t = sandbox();
function page(html, url = 'https://example.test/form') {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
  const w = dom.window;
  const read = () => plain(w.eval(`(${t.pageReadPage})`)({ maxTextChars: 20000, maxElements: 300 }));
  const mutate = (action, params) => plain(w.eval(`(${t.pageMutate})`)(action, params));
  return { w, read, mutate };
}

const FORM = `<body>
  <form id="f"><input id="name" aria-label="Name"><input id="pw" type="password" aria-label="Pw">
  <select id="c" aria-label="Country"><option value="de">Germany</option><option value="tr">Turkey</option></select>
  <input id="agree" type="checkbox" aria-label="Agree">
  <input type="radio" name="r" id="r1" aria-label="R1"><input type="radio" name="r" id="r2" aria-label="R2" checked>
  <textarea id="t" aria-label="Notes"></textarea>
  <button id="send" type="submit">Send</button></form>
  <a id="l" href="/next">Next</a><div id="ce" contenteditable="true">x</div></body>`;

const idx = (els, name) => els.find((e) => e.name === name).index;

test('write-field by index sets value and fires input/change', () => {
  const p = page(FORM);
  const els = p.read().elements;
  const events = [];
  p.w.document.getElementById('name').addEventListener('input', () => events.push('input'));
  p.w.document.getElementById('name').addEventListener('change', () => events.push('change'));
  assert.deepStrictEqual(p.mutate('write-field', { index: idx(els, 'Name'), value: 'Ada' }), { written: true });
  assert.strictEqual(p.w.document.getElementById('name').value, 'Ada');
  assert.deepStrictEqual(events, ['input', 'change']);
});

test('write-field by selector works without a snapshot; textarea and contenteditable supported', () => {
  const p = page(FORM);
  assert.deepStrictEqual(p.mutate('write-field', { selector: '#t', value: 'hello' }), { written: true });
  assert.strictEqual(p.w.document.getElementById('t').value, 'hello');
  assert.deepStrictEqual(p.mutate('write-field', { selector: '#ce', value: 'y' }), { written: true });
  assert.deepStrictEqual(p.mutate('write-field', { selector: '#l', value: 'y' }), { error: 'not-writable' });
  assert.deepStrictEqual(p.mutate('write-field', { selector: '#nope', value: 'y' }), { error: 'field-not-found' });
  assert.strictEqual(p.mutate('write-field', { selector: '#t' }).error, 'missing-params');
  assert.strictEqual(p.mutate('write-field', { value: 'x' }).error, 'missing-target');
});

test('select-option matches by value then label; unknown option fails', () => {
  const p = page(FORM);
  const els = p.read().elements;
  assert.deepStrictEqual(p.mutate('select-option', { index: idx(els, 'Country'), value: 'tr' }), { selected: 'tr' });
  assert.deepStrictEqual(p.mutate('select-option', { index: idx(els, 'Country'), value: 'Germany' }), { selected: 'de' });
  assert.strictEqual(p.mutate('select-option', { index: idx(els, 'Country'), value: 'FR' }).error, 'option-not-found');
  assert.strictEqual(p.mutate('select-option', { index: idx(els, 'Name'), value: 'x' }).error, 'not-a-select');
});

test('set-checkbox toggles checkboxes, checks radios, refuses to uncheck a radio', () => {
  const p = page(FORM);
  const els = p.read().elements;
  assert.deepStrictEqual(p.mutate('set-checkbox', { index: idx(els, 'Agree'), checked: true }), { checked: true });
  assert.deepStrictEqual(p.mutate('set-checkbox', { index: idx(els, 'Agree'), checked: false }), { checked: false });
  assert.deepStrictEqual(p.mutate('set-checkbox', { index: idx(els, 'R1'), checked: true }), { checked: true });
  assert.strictEqual(p.w.document.getElementById('r2').checked, false);
  assert.strictEqual(p.mutate('set-checkbox', { index: idx(els, 'R1'), checked: false }).error, 'cannot-uncheck-radio');
  assert.strictEqual(p.mutate('set-checkbox', { index: idx(els, 'Name') }).error, 'not-a-checkbox');
});

test('click activates the indexed element and reports its href', () => {
  const p = page(FORM);
  const els = p.read().elements;
  let clicked = 0;
  p.w.document.getElementById('l').addEventListener('click', (e) => { clicked++; e.preventDefault(); });
  assert.deepStrictEqual(p.mutate('click', { index: idx(els, 'Next') }), { clicked: true, href: 'https://example.test/next' });
  assert.strictEqual(clicked, 1);
});

test('submit: form target, submit-control target, implicit single form, ambiguity', () => {
  const p = page(FORM);
  let submits = 0;
  p.w.document.getElementById('f').addEventListener('submit', (e) => { submits++; e.preventDefault(); });
  p.w.HTMLFormElement.prototype.requestSubmit = function () { this.dispatchEvent(new p.w.Event('submit', { cancelable: true })); };
  const els = p.read().elements;
  assert.deepStrictEqual(p.mutate('submit', { index: idx(els, 'Send') }), { submitted: true }); // control click -> jsdom submit event
  assert.deepStrictEqual(p.mutate('submit', { selector: '#f' }), { submitted: true });
  assert.deepStrictEqual(p.mutate('submit', {}), { submitted: true });
  assert.ok(submits >= 2);
  assert.strictEqual(p.mutate('submit', { selector: '#l' }).error, 'not-submittable');

  const two = page('<body><form></form><form></form></body>');
  assert.strictEqual(two.mutate('submit', {}).error, 'ambiguous-form');
});

test('index addressing fails loudly without a snapshot', () => {
  const p = page(FORM);
  assert.strictEqual(p.mutate('write-field', { index: 1, value: 'x' }).error, 'no-page-snapshot');
});

test('stale snapshot: element removed, out-of-range index, or URL changed (simulated navigation)', () => {
  const p = page(FORM);
  const els = p.read().elements;
  const nameIdx = idx(els, 'Name');

  p.w.document.getElementById('name').remove();
  assert.strictEqual(p.mutate('write-field', { index: nameIdx, value: 'x' }).error, 'stale-element-index');
  assert.strictEqual(p.mutate('write-field', { index: 999, value: 'x' }).error, 'stale-element-index');

  const q = page(FORM);
  const qels = q.read().elements;
  q.w.history.pushState({}, '', '/other'); // SPA-style route change keeps the DOM but changes the URL
  assert.strictEqual(q.mutate('click', { index: idx(qels, 'Next') }).error, 'stale-element-index');
});

// --- extension side ---

test('executeMutation maps page errors to failure outcomes and success to data', async () => {
  const ok = sandbox({ executeScript: async () => [{ result: { clicked: true, href: null } }] });
  assert.deepStrictEqual(plain(await ok.executeMutation({ id: 1 }, 'click', { index: 1 })), { outcome: 'success', data: { clicked: true, href: null } });

  const stale = sandbox({ executeScript: async () => [{ result: { error: 'stale-element-index', message: 'm' } }] });
  assert.deepStrictEqual(plain(await stale.executeMutation({ id: 1 }, 'click', { index: 1 })), { outcome: 'failure', data: { error: 'stale-element-index', message: 'm' } });

  const boom = sandbox({ executeScript: async () => { throw new Error('nope'); } });
  assert.strictEqual((await boom.executeMutation({ id: 1 }, 'click', {})).data.error, 'page-not-writable');
});

test('direct mutation commands are refused by the extension with approval-required', async () => {
  const sent = [];
  let scripted = 0;
  const x = sandbox({ executeScript: async () => { scripted++; return [{ result: {} }]; } });
  x.sim(sent);
  x.setBridgedTabId(1);
  for (const name of ['write-field', 'select-option', 'set-checkbox', 'click']) {
    await x.handleCommand({ id: name, name, params: { selector: '#a', value: 'v' } });
  }
  assert.deepStrictEqual(sent.map((m) => m.data.error), ['approval-required', 'approval-required', 'approval-required', 'approval-required']);
  await x.handleCommand({ id: 's', name: 'submit', params: {} });
  assert.strictEqual(sent[4].data.error, 'submit-refused'); // pre-existing refusal code preserved
  assert.strictEqual(scripted, 0, 'page was never touched');
});

test('accepted proposals for each mutation action execute and return correlated results', async () => {
  for (const [name, params, data] of [
    ['write-field', { index: 2, value: 'Ada' }, { written: true }],
    ['select-option', { index: 3, value: 'tr' }, { selected: 'tr' }],
    ['set-checkbox', { index: 4, checked: true }, { checked: true }],
    ['click', { index: 5 }, { clicked: true, href: 'https://example.test/next' }],
    ['submit', { index: 6 }, { submitted: true }]
  ]) {
    const sent = [];
    let call = null;
    const x = sandbox({ executeScript: async (inj) => { call = inj; return [{ result: data }]; } });
    x.sim(sent);
    x.setBridgedTabId(1);
    x.handleMessage({ type: 'propose', id: `p-${name}`, name, params, description: `d ${name}` });
    assert.deepStrictEqual(plain(await x.executeApprovedProposal()), { success: true });
    assert.deepStrictEqual(plain(sent[sent.length - 1]), { type: 'result', id: `p-${name}`, outcome: 'success', data });
    assert.deepStrictEqual(plain(call.args), [name, params]);
  }
});

// --- proposal summaries computed by the extension (trusted description) ---

const HOOK2 = `globalThis.__d = { describeProposal, handleMessage, publicProposalState, getPendingProposal: () => pendingProposal, rejectPendingProposal,
  setBridgedTabId: (i) => { bridgedTabId = i; }, executeReadPage, sim: (sent) => { ws = { readyState: 1, send: (d) => sent.push(JSON.parse(d)), close() {} }; paired = true; } };`;
function describeSandbox(executeScript) {
  const chrome = {
    runtime: { onMessage: { addListener() {} }, onSuspend: { addListener() {} }, sendMessage: () => Promise.resolve() },
    tabs: { get: async (id) => ({ id }), onRemoved: { addListener() {} }, update: async () => {} },
    scripting: { executeScript }, notifications: { create() {} }
  };
  const ctx = vm.createContext({ chrome, WebSocket: class { static OPEN = 1; }, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout });
  vm.runInContext(source + HOOK2, ctx);
  return ctx.__d;
}

const SNAP = { url: 'https://example.test/', title: 't', text: '', elementCount: 4, elements: [
  { index: 1, tag: 'input', type: 'email', name: 'Email' },
  { index: 2, tag: 'input', type: 'password', name: 'Password', redacted: true },
  { index: 3, tag: 'a', name: 'Next', href: 'https://example.test/next' },
  { index: 4, tag: 'select', name: 'Country' }
] };

test('describeProposal uses the last read-page snapshot to name targets', async () => {
  const d = describeSandbox(async () => [{ result: SNAP }]);
  d.setBridgedTabId(1);
  assert.deepStrictEqual(plain(d.describeProposal('write-field', { index: 1, value: 'a@b.c' })), ['Enter "a@b.c" into: element #1 (details unavailable \u2014 page was not read in this tab)']);
  await d.executeReadPage({ id: 1 });
  assert.deepStrictEqual(plain(d.describeProposal('write-field', { index: 1, value: 'a@b.c' })), ['Enter "a@b.c" into: Email (input, email)']);
  assert.deepStrictEqual(plain(d.describeProposal('select-option', { index: 4, value: 'tr' })), ['Choose "tr" in: Country (select)']);
  assert.deepStrictEqual(plain(d.describeProposal('set-checkbox', { index: 4, checked: false })), ['Set Country (select) to unchecked']);
  assert.deepStrictEqual(plain(d.describeProposal('click', { index: 3 })), ['Click: Next (a)', 'Link destination: https://example.test/next']);
  assert.deepStrictEqual(plain(d.describeProposal('submit', {})), ['Submit the only form on the page']);
  assert.deepStrictEqual(plain(d.describeProposal('click', { selector: '#go' })), ['Click: selector #go']);
});

test('describeProposal masks values typed into password fields', async () => {
  const d = describeSandbox(async () => [{ result: SNAP }]);
  d.setBridgedTabId(1);
  await d.executeReadPage({ id: 1 });
  const [line] = plain(d.describeProposal('write-field', { index: 2, value: 'hunter22' }));
  assert.match(line, /hidden, 8 characters/);
  assert.ok(!line.includes('hunter22'));
});

test('snapshot summary is ignored once the bridged tab changes', async () => {
  const d = describeSandbox(async () => [{ result: SNAP }]);
  d.setBridgedTabId(1);
  await d.executeReadPage({ id: 1 });
  d.setBridgedTabId(2);
  assert.match(d.describeProposal('click', { index: 3 })[0], /details unavailable/);
});

test('pending proposal exposes the extension-derived summary to the popup', async () => {
  const d = describeSandbox(async () => [{ result: SNAP }]);
  d.sim([]);
  d.setBridgedTabId(1);
  await d.executeReadPage({ id: 1 });
  d.handleMessage({ type: 'propose', id: 'p1', name: 'click', params: { index: 3 }, description: 'agent text' });
  const pub = plain(d.publicProposalState(d.getPendingProposal()));
  assert.strictEqual(pub.description, 'agent text');
  assert.deepStrictEqual(pub.summary, ['Click: Next (a)', 'Link destination: https://example.test/next']);
  d.rejectPendingProposal(); // clears the 60s expiry timer so the test process can exit
});
