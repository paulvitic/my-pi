/**
 * Server-side mutation gating: direct commands for page mutations are
 * refused and audited; the same actions are proposable and flow through the
 * approval path. Also covers read-page dispatch and the local status snapshot.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import WebSocket from 'ws';
import { ControlServer } from '../services/connection-manager/index.js';
import { MUTATION_ACTIONS } from '../packages/types/messages.js';

const TOKEN = 'gate-token';

async function setup(port, { onCommand, onPropose } = {}) {
  const server = new ControlServer({ port, pairingToken: TOKEN });
  await new Promise((r) => setTimeout(r, 100));
  const ext = new WebSocket(`ws://127.0.0.1:${port}`);
  const seen = { commands: [], proposals: [] };
  await new Promise((res, rej) => { ext.on('open', res); ext.on('error', rej); });
  await new Promise((res) => { ext.once('message', () => res()); ext.send(JSON.stringify({ type: 'pair', token: TOKEN })); });
  ext.on('message', (data) => {
    const m = JSON.parse(data.toString());
    if (m.type === 'command') {
      seen.commands.push(m);
      const r = onCommand ? onCommand(m) : { outcome: 'success', data: { ok: true } };
      ext.send(JSON.stringify({ type: 'result', id: m.id, ...r }));
    } else if (m.type === 'propose') {
      seen.proposals.push(m);
      const r = onPropose ? onPropose(m) : { outcome: 'success', data: { ok: true } };
      ext.send(JSON.stringify({ type: 'result', id: m.id, ...r }));
    }
  });
  return { server, ext, seen };
}
const done = async ({ server, ext }) => { ext.close(); await server.close(); };

test('direct dispatch of every mutation action is refused, audited, and never reaches the extension', async () => {
  const ctx = await setup(8841);
  try {
    for (const name of MUTATION_ACTIONS) {
      await assert.rejects(() => ctx.server.dispatchCommand(name, { selector: '#a', value: 'v' }), /submit-refused|approval-required/, name);
    }
    assert.strictEqual(ctx.seen.commands.length, 0);
    const refusals = ctx.server.auditLog.getEntries().filter((e) => e.commandId === 'refused');
    assert.strictEqual(refusals.length, MUTATION_ACTIONS.length);
    assert.deepStrictEqual(
      refusals.map((e) => e.error).sort(),
      MUTATION_ACTIONS.map((n) => (n === 'submit' ? 'submit-refused-server' : 'approval-required-server')).sort()
    );
    assert.ok(refusals.every((e) => e.dispatchOutcome === 'failure'));
  } finally { await done(ctx); }
});

test('each mutation action can be proposed; accepted proposals are audited with execution outcome', async () => {
  const ctx = await setup(8842);
  try {
    for (const name of MUTATION_ACTIONS) {
      const r = await ctx.server.proposeCommand(name, { index: 3, value: 'v' }, `do ${name}`, 2000);
      assert.strictEqual(r.outcome, 'success', name);
    }
    assert.deepStrictEqual(ctx.seen.proposals.map((p) => p.name), [...MUTATION_ACTIONS]);
    const entries = ctx.server.auditLog.getEntries();
    assert.strictEqual(entries.length, MUTATION_ACTIONS.length);
    for (const e of entries) {
      assert.strictEqual(e.approvalDecision, 'accepted');
      assert.strictEqual(e.executionOutcome, 'success');
    }
  } finally { await done(ctx); }
});

test('rejected mutation proposal leaves an audit entry without an execution outcome', async () => {
  const ctx = await setup(8843, { onPropose: () => ({ outcome: 'rejected' }) });
  try {
    const r = await ctx.server.proposeCommand('click', { index: 1 }, 'Click Next', 2000);
    assert.strictEqual(r.outcome, 'rejected');
    const e = ctx.server.auditLog.getEntries()[0];
    assert.strictEqual(e.approvalDecision, 'rejected');
    assert.ok(!e.executionOutcome);
  } finally { await done(ctx); }
});

test('expired mutation proposal is audited as expired', async () => {
  const server = new ControlServer({ port: 8844, pairingToken: TOKEN });
  await new Promise((r) => setTimeout(r, 100));
  const ext = new WebSocket('ws://127.0.0.1:8844');
  await new Promise((res) => ext.on('open', res));
  await new Promise((res) => { ext.once('message', () => res()); ext.send(JSON.stringify({ type: 'pair', token: TOKEN })); });
  try {
    const r = await server.proposeCommand('write-field', { selector: '#a', value: 'x' }, 'Fill', 150);
    assert.strictEqual(r.data.error, 'proposal-timeout');
    assert.strictEqual(server.auditLog.getEntries()[0].approvalDecision, 'expired');
  } finally { ext.close(); await server.close(); }
});

test('unknown submit-like names remain refused even as proposals', async () => {
  const ctx = await setup(8845);
  try {
    await assert.rejects(() => ctx.server.proposeCommand('submit-form', {}, 'x'), /submit-refused/);
    assert.strictEqual(ctx.seen.proposals.length, 0);
  } finally { await done(ctx); }
});

test('read-page dispatches directly as a read-only command and returns the payload', async () => {
  const payload = { url: 'u', title: 't', text: 'hi', elements: [] };
  const ctx = await setup(8846, { onCommand: () => ({ outcome: 'success', data: payload }) });
  try {
    const r = await ctx.server.dispatchCommand('read-page', {});
    assert.strictEqual(r.outcome, 'success');
    assert.deepStrictEqual(r.data, payload);
    assert.strictEqual(ctx.seen.commands[0].name, 'read-page');
    assert.strictEqual(ctx.server.auditLog.getEntries()[0].executionOutcome, 'success');
  } finally { await done(ctx); }
});

test('read-page with no executor fails with no-executor-available and is audited', async () => {
  const server = new ControlServer({ port: 8847, pairingToken: TOKEN });
  try {
    await new Promise((r) => setTimeout(r, 100));
    await assert.rejects(() => server.dispatchCommand('read-page', {}), /no-executor-available/);
    assert.strictEqual(server.auditLog.getEntries()[0].error, 'no-executor-available');
  } finally { await server.close(); }
});

test('getStatus reports pairing and pending state without contacting the extension', async () => {
  const server = new ControlServer({ port: 8848, pairingToken: TOKEN });
  try {
    await new Promise((r) => setTimeout(r, 100));
    assert.deepStrictEqual(server.getStatus(), { paired: false, pendingProposals: 0, pendingCommands: 0 });
    const ext = new WebSocket('ws://127.0.0.1:8848');
    await new Promise((res) => ext.on('open', res));
    await new Promise((res) => { ext.once('message', () => res()); ext.send(JSON.stringify({ type: 'pair', token: TOKEN })); });
    assert.strictEqual(server.getStatus().paired, true);
    const p = server.proposeCommand('click', { index: 1 }, 'c', 5000);
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(server.getStatus().pendingProposals, 1);
    ext.close();
    await server.close();
    await p;
  } finally { /* closed above */ }
});
