/**
 * read-page: page-side extraction (run against a jsdom fixture) and the
 * extension-side executor/command routing (mock chrome APIs).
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

const HOOK = `globalThis.__t = { pageReadPage, executeReadPage, handleCommand, setBridgedTabId: (i) => { bridgedTabId = i; }, sim: (sent) => { ws = { readyState: 1, send: (d) => sent.push(JSON.parse(d)), close() {} }; paired = true; } };`;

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

const plain = (x) => JSON.parse(JSON.stringify(x)); // normalise cross-realm objects

// Run the page-side function inside a jsdom window, as chrome.scripting would.
function runInPage(html, limits = { maxTextChars: 20000, maxElements: 300 }, url = 'https://example.test/form') {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const fn = sandbox().pageReadPage.toString();
  const result = dom.window.eval(`(${fn})`)(limits);
  return { result, window: dom.window };
}

const FIXTURE = `<!doctype html><html><head><title>Tax form</title><style>.x{}</style><script>var secret = 1;</script></head>
<body>
  <h1>Steuererklärung</h1>
  <p>Please fill   in your details.</p>
  <form>
    <label for="name">Full name</label><input id="name" name="name" value="Ada Lovelace">
    <label>Email <input type="email" name="email" placeholder="you@example.org"></label>
    <input type="password" id="pw" aria-label="Password" value="hunter2">
    <input type="hidden" name="csrf" value="tok">
    <select id="country" aria-label="Country"><option value="de">Germany</option><option value="tr" selected>Turkey</option></select>
    <label><input type="checkbox" name="agree" checked> I agree</label>
    <textarea aria-label="Notes">private note</textarea>
    <button type="submit">Send</button>
    <input type="submit" value="Go">
  </form>
  <a href="/help">Help</a>
  <a href="/gone" style="display:none">Hidden link</a>
  <div hidden><button>Invisible</button></div>
</body></html>`;

test('read-page returns visible text and excludes script/style/hidden content', () => {
  const { result } = runInPage(FIXTURE);
  assert.strictEqual(result.title, 'Tax form');
  assert.match(result.text, /Steuererklärung/);
  assert.match(result.text, /Please fill in your details\./);
  assert.doesNotMatch(result.text, /secret|\.x\{\}|Invisible|Hidden link|private note/);
  assert.strictEqual(result.textTruncated, false);
});

test('read-page lists numbered interactive elements with labels and types', () => {
  const { result } = runInPage(FIXTURE);
  const els = result.elements;
  assert.deepStrictEqual(els.map((e) => e.index), els.map((_, i) => i + 1));
  const byName = (n) => els.find((e) => e.name === n);
  assert.strictEqual(byName('Full name').value, 'Ada Lovelace');
  assert.strictEqual(byName('Email').type, 'email');
  assert.ok(els.find((e) => e.name === 'you@example.org' || e.name === 'Email'));
  assert.strictEqual(byName('Country').tag, 'select');
  assert.strictEqual(byName('Country').value, 'Turkey');
  assert.deepStrictEqual(plain(byName('Country').options.map((o) => o.value)), ['de', 'tr']);
  assert.strictEqual(byName('I agree').checked, true);
  assert.strictEqual(byName('Send').tag, 'button');
  assert.strictEqual(byName('Go').type, 'submit');
  const help = byName('Help');
  assert.strictEqual(help.href, 'https://example.test/help');
  assert.ok(!els.some((e) => e.name === 'Hidden link' || e.name === 'Invisible'), 'hidden elements are omitted');
  assert.ok(!els.some((e) => e.type === 'hidden'), 'hidden inputs are omitted');
});

test('password values are redacted: presence listed, value never returned', () => {
  const { result } = runInPage(FIXTURE);
  const pw = result.elements.find((e) => e.type === 'password');
  assert.ok(pw, 'password field is listed');
  assert.strictEqual(pw.redacted, true);
  assert.ok(!('value' in pw));
  assert.ok(!JSON.stringify(result).includes('hunter2'));
});

test('text and element caps truncate with disclosure', () => {
  const many = Array.from({ length: 10 }, (_, i) => `<a href="/p${i}">Link ${i}</a>`).join('');
  const { result } = runInPage(`<body><p>${'word '.repeat(200)}</p>${many}</body>`, { maxTextChars: 100, maxElements: 4 });
  assert.strictEqual(result.textTruncated, true);
  assert.match(result.text, /\[\.\.\.truncated\]$/);
  assert.strictEqual(result.elements.length, 4);
  assert.strictEqual(result.elementCount, 10);
  assert.strictEqual(result.elementsTruncated, true);
});

test('read-page stores an index snapshot in the page for later proposals', () => {
  const { result, window } = runInPage(FIXTURE);
  const snap = window.__myPiSnapshot;
  assert.strictEqual(snap.url, 'https://example.test/form');
  assert.strictEqual(snap.elements.length, result.elements.length);
  assert.strictEqual(snap.elements[0].id, 'name'); // index 1 -> first listed element
});

test('document without a body is reported as unreadable', () => {
  const dom = new JSDOM('<!doctype html>', { url: 'https://example.test/', runScripts: 'outside-only' });
  dom.window.document.documentElement.removeChild(dom.window.document.body);
  const fn = sandbox().pageReadPage.toString();
  assert.deepStrictEqual(plain(dom.window.eval(`(${fn})`)({ maxTextChars: 10, maxElements: 10 })), { unreadable: true });
});

// --- extension side ---

test('executeReadPage returns the page payload on success', async () => {
  const payload = { url: 'u', title: 't', text: 'x', elements: [] };
  const t = sandbox({ executeScript: async () => [{ result: payload }] });
  assert.deepStrictEqual(plain(await t.executeReadPage({ id: 1 })), { outcome: 'success', data: payload });
});

test('executeReadPage maps restricted pages and unreadable documents to page-not-readable', async () => {
  const thrower = sandbox({ executeScript: async () => { throw new Error('Cannot access a chrome:// URL'); } });
  const r1 = await thrower.executeReadPage({ id: 1 });
  assert.strictEqual(r1.outcome, 'failure');
  assert.strictEqual(r1.data.error, 'page-not-readable');

  const unreadable = sandbox({ executeScript: async () => [{ result: { unreadable: true } }] });
  assert.strictEqual((await unreadable.executeReadPage({ id: 1 })).data.error, 'page-not-readable');

  const empty = sandbox({ executeScript: async () => [] });
  assert.strictEqual((await empty.executeReadPage({ id: 1 })).data.error, 'page-not-readable');
});

test('read-page command routes through handleCommand and reports results', async () => {
  const sent = [];
  const payload = { url: 'u', title: 't', text: 'x', elements: [] };
  const t = sandbox({ executeScript: async () => [{ result: payload }] });
  t.sim(sent);
  t.setBridgedTabId(1);
  await t.handleCommand({ id: 'c1', name: 'read-page', params: {} });
  assert.deepStrictEqual(plain(sent[0]), { type: 'result', id: 'c1', outcome: 'success', data: payload });
});

test('read-page without a bridged tab or with a closed tab returns no-target-tab', async () => {
  const sent = [];
  const t = sandbox();
  t.sim(sent);
  await t.handleCommand({ id: 'c1', name: 'read-page', params: {} });
  assert.strictEqual(sent[0].data.error, 'no-target-tab');

  t.setBridgedTabId(99); // tab does not exist
  await t.handleCommand({ id: 'c2', name: 'read-page', params: {} });
  assert.strictEqual(sent[1].data.error, 'no-target-tab');
});
