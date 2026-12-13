/**
 * MCP surface: tool inventory, translation onto ControlServer, and the
 * agent-visible outcomes (approved / rejected / expired / failures).
 * Uses a real ControlServer + fake paired extension, and an in-memory MCP client.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import WebSocket from 'ws';
import { ControlServer } from '../services/connection-manager/index.js';
import { createMcpServer, TOOL_NAMES, renderPage } from '../services/connection-manager/mcp-server.js';

const SDK = '../services/connection-manager/node_modules/@modelcontextprotocol/sdk/dist/esm';
const { Client } = await import(`${SDK}/client/index.js`);
const { InMemoryTransport } = await import(`${SDK}/inMemory.js`);

const TOKEN = 'mcp-token';

/** Boot server + MCP client; `ext` handlers decide how the fake extension replies. */
async function boot(port, { pair = true, onCommand, onPropose, proposalTimeoutMs } = {}) {
  const control = new ControlServer({ port, pairingToken: TOKEN });
  await new Promise((r) => setTimeout(r, 100));
  const seen = { commands: [], proposals: [] };
  let ext = null;
  if (pair) {
    ext = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise((res, rej) => { ext.on('open', res); ext.on('error', rej); });
    await new Promise((res) => { ext.once('message', () => res()); ext.send(JSON.stringify({ type: 'pair', token: TOKEN })); });
    ext.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type !== 'command' && m.type !== 'propose') return;
      const bucket = m.type === 'command' ? seen.commands : seen.proposals;
      bucket.push(m);
      const handler = m.type === 'command' ? onCommand : onPropose;
      const reply = handler ? handler(m) : { outcome: 'success', data: { ok: true } };
      if (reply) ext.send(JSON.stringify({ type: 'result', id: m.id, ...reply }));
    });
  }
  const mcp = createMcpServer(control, { proposalTimeoutMs });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([mcp.connect(a), client.connect(b)]);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const body = (r) => r.content.map((c) => c.text).join('\n');
  const stop = async () => { await client.close(); if (ext) ext.close(); await control.close(); };
  return { control, client, call, body, seen, stop };
}

test('lists exactly the seven browser-control tools', async () => {
  const t = await boot(8851);
  try {
    const { tools } = await t.client.listTools();
    assert.deepStrictEqual(tools.map((x) => x.name).sort(), [...TOOL_NAMES].sort());
    assert.strictEqual(tools.length, 7);
    assert.ok(!tools.some((x) => /^(write|select|click|submit)/.test(x.name)), 'no direct mutation tool exists');
  } finally { await t.stop(); }
});

test('status reports pairing state', async () => {
  const t = await boot(8852);
  try {
    assert.deepStrictEqual(JSON.parse(t.body(await t.call('status'))), { paired: true, pendingProposals: 0, pendingCommands: 0 });
  } finally { await t.stop(); }
  const u = await boot(8853, { pair: false });
  try {
    assert.strictEqual(JSON.parse(u.body(await u.call('status'))).paired, false);
  } finally { await u.stop(); }
});

test('navigate sends a direct navigate command and reports success', async () => {
  const t = await boot(8854, { onCommand: (m) => ({ outcome: 'success', data: { url: m.params.url } }) });
  try {
    const r = await t.call('navigate', { url: 'https://example.com/x' });
    assert.ok(!r.isError);
    assert.match(t.body(r), /Navigated to https:\/\/example\.com\/x/);
    assert.strictEqual(t.seen.commands[0].name, 'navigate');
    assert.strictEqual(t.seen.proposals.length, 0, 'navigate is not approval-gated');
  } finally { await t.stop(); }
});

test('navigate surfaces a challenge for the user', async () => {
  const t = await boot(8855, { onCommand: () => ({ outcome: 'failure', data: { error: 'challenge-detected', challengeType: 'captcha' } }) });
  try {
    const r = await t.call('navigate', { url: 'https://example.com' });
    assert.strictEqual(r.isError, true);
    assert.match(t.body(r), /challenge-detected.*CAPTCHA/);
  } finally { await t.stop(); }
});

test('read-page returns rendered text and numbered elements without approval', async () => {
  const page = {
    url: 'https://example.test/', title: 'T', text: 'Hello', textTruncated: false, elementCount: 4, elementsTruncated: false,
    elements: [
      { index: 1, tag: 'input', type: 'email', name: 'Email', value: 'a@b.c' },
      { index: 2, tag: 'input', type: 'password', name: 'Password', redacted: true },
      { index: 3, tag: 'a', name: 'Next', href: 'https://example.test/n' },
      { index: 4, tag: 'select', name: 'Country', value: 'Turkey', options: [{ value: 'de', label: 'Germany' }] }
    ]
  };
  const t = await boot(8856, { onCommand: () => ({ outcome: 'success', data: page }) });
  try {
    const out = t.body(await t.call('read-page'));
    assert.match(out, /URL: https:\/\/example\.test\//);
    assert.match(out, /Hello/);
    assert.match(out, /\[1\] input:email "Email" = "a@b\.c"/);
    assert.match(out, /\[2\] input:password "Password" \(value hidden\)/);
    assert.match(out, /\[3\] link "Next" -> https:\/\/example\.test\/n/);
    assert.match(out, /\[4\] select "Country" = "Turkey" options: "de" \(Germany\)/);
    assert.strictEqual(t.seen.commands[0].name, 'read-page');
    assert.strictEqual(t.seen.proposals.length, 0);
  } finally { await t.stop(); }
});

test('renderPage discloses truncation', () => {
  const out = renderPage({ url: 'u', title: 't', text: 'x', textTruncated: true, elements: [{ index: 1, tag: 'a', name: 'A' }], elementCount: 5, elementsTruncated: true });
  assert.match(out, /4 more elements not listed/);
  assert.match(out, /page text was truncated/);
});

test('each propose-* tool sends the right proposal and returns the approved outcome', async () => {
  const t = await boot(8857);
  try {
    const cases = [
      ['propose-write-field', { index: 2, value: 'Ada', reason: 'name' }, 'write-field', { index: 2, value: 'Ada' }, /Enter "Ada" into element #2 \u2014 name/, /Entered/],
      ['propose-select', { selector: '#c', option: 'tr' }, 'select-option', { selector: '#c', value: 'tr' }, /Choose "tr" in selector #c/, /Selected/],
      ['propose-select', { index: 4, checked: true }, 'set-checkbox', { index: 4, checked: true }, /Set element #4 to checked/, /Updated/],
      ['propose-click', { index: 3 }, 'click', { index: 3 }, /Click element #3/, /Clicked/],
      ['propose-submit', { index: 5 }, 'submit', { index: 5 }, /Submit element #5/, /Submitted/],
      ['propose-submit', {}, 'submit', {}, /Submit the page form/, /Submitted/]
    ];
    for (const [tool, args, action, params, desc, done] of cases) {
      const r = await t.call(tool, args);
      assert.ok(!r.isError, `${tool}: ${t.body(r)}`);
      assert.match(t.body(r), done);
      assert.match(t.body(r), /approved by the user/);
      const p = t.seen.proposals.at(-1);
      assert.strictEqual(p.name, action);
      assert.deepStrictEqual(p.params, params);
      assert.match(p.description, desc);
    }
    assert.strictEqual(t.seen.commands.length, 0, 'mutations never go out as direct commands');
  } finally { await t.stop(); }
});

test('a rejected proposal tells the agent nothing changed and not to retry', async () => {
  const t = await boot(8858, { onPropose: () => ({ outcome: 'rejected' }) });
  try {
    const r = await t.call('propose-click', { index: 1 });
    assert.ok(!r.isError);
    assert.match(t.body(r), /rejected.*Nothing was changed.*Do not retry/s);
  } finally { await t.stop(); }
});

test('an unanswered proposal expires with a timeout outcome', async () => {
  const t = await boot(8859, { onPropose: () => null, proposalTimeoutMs: 150 });
  try {
    const r = await t.call('propose-write-field', { index: 1, value: 'x' });
    assert.strictEqual(r.isError, true);
    assert.match(t.body(r), /proposal-timeout.*Nothing was changed/);
  } finally { await t.stop(); }
});

test('execution failures (stale index, no tab) are explained to the agent', async () => {
  const t = await boot(8860, { onPropose: () => ({ outcome: 'failure', data: { error: 'stale-element-index' } }) });
  try {
    const r = await t.call('propose-click', { index: 9 });
    assert.strictEqual(r.isError, true);
    assert.match(t.body(r), /Call read-page again/);
  } finally { await t.stop(); }
});

test('with no paired extension, tools explain how to connect', async () => {
  const t = await boot(8861, { pair: false });
  try {
    for (const [tool, args] of [['read-page', {}], ['navigate', { url: 'https://a.b' }], ['propose-click', { index: 1 }]]) {
      const r = await t.call(tool, args);
      assert.strictEqual(r.isError, true, tool);
      assert.match(t.body(r), /no-executor-available.*pairing code/s);
    }
  } finally { await t.stop(); }
});

test('argument validation: target required; index and selector exclusive; select needs one of option/checked', async () => {
  const t = await boot(8862);
  try {
    assert.match(t.body(await t.call('propose-click', {})), /element index.*or a selector/);
    assert.match(t.body(await t.call('propose-click', { index: 1, selector: '#a' })), /either index or selector/);
    assert.match(t.body(await t.call('propose-select', { index: 1 })), /exactly one of/);
    assert.match(t.body(await t.call('propose-select', { index: 1, option: 'a', checked: true })), /exactly one of/);
    assert.strictEqual(t.seen.proposals.length, 0, 'invalid calls never reach the extension');
  } finally { await t.stop(); }
});

test('only one proposal may await the user at a time; the second reports busy', async () => {
  let first;
  const t = await boot(8863, { onPropose: (m) => { if (!first) { first = m; return null; } return { outcome: 'success' }; } });
  try {
    const pending = t.call('propose-click', { index: 1 });
    await new Promise((r) => setTimeout(r, 100));
    const second = await t.call('propose-click', { index: 2 });
    assert.strictEqual(second.isError, true);
    assert.match(t.body(second), /busy.*awaiting the user/);
    t.control.pendingProposals.get(first.id)?.resolve({ type: 'result', id: first.id, outcome: 'rejected' });
    clearTimeout(t.control.pendingProposals.get(first.id)?.timeout);
    t.control.pendingProposals.delete(first.id);
    await pending;
  } finally { await t.stop(); }
});
