import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { startServer, type ChatHost, type RunningServer } from '../services/agent-session/src/server.ts';
import { ApprovalBroker } from '../services/agent-session/src/tools-gateway/approval-broker.ts';
import type { ServiceEvent } from '../services/agent-session/src/types.ts';

const host: ChatHost = {
  state: 'idle',
  subscribe: () => () => {},
  send: () => ({ ok: true }),
  stop: async () => 'idle',
  reset: () => 'ok',
  history: () => [],
};

async function boot(t: TestContext, approvals?: ApprovalBroker): Promise<RunningServer> {
  const dir = mkdtempSync(join(tmpdir(), 'ap-static-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  const srv = await startServer({ host, staticDir: dir, port: 0, heartbeatMs: 50, ...(approvals ? { approvals } : {}) });
  t.after(() => srv.close());
  return srv;
}

const post = (srv: RunningServer, body: unknown): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: srv.port, method: 'POST', path: '/api/approvals', headers: { 'Content-Type': 'application/json' } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(typeof body === 'string' ? body : JSON.stringify(body));
  });

test('approvals endpoint: absent without a broker', async (t) => {
  const srv = await boot(t);
  assert.equal((await post(srv, { id: 'x', decision: 'approve' })).status, 404);
});

test('approvals endpoint: approve, reject, and the error cases', async (t) => {
  const broker = new ApprovalBroker();
  const srv = await boot(t, broker);
  const waiting = broker.request({ tool: 't', description: 'Do it' });
  const id = broker.pending()[0]!.id;
  assert.equal((await post(srv, '{ nope')).status, 400);
  assert.equal((await post(srv, { id, decision: 'maybe' })).status, 400);
  assert.equal((await post(srv, { id: 5, decision: 'approve' })).status, 400);
  assert.equal((await post(srv, { id: 'unknown', decision: 'approve' })).status, 404);
  assert.equal((await post(srv, { id, decision: 'approve' })).status, 200);
  assert.equal(await waiting, 'approved');
  assert.equal((await post(srv, { id, decision: 'reject' })).status, 409);

  const second = broker.request({ tool: 't', description: 'Again' });
  assert.equal((await post(srv, { id: broker.pending()[0]!.id, decision: 'reject' })).status, 200);
  assert.equal(await second, 'rejected');
});

test('event stream: pending proposals are replayed to a late page, then requests and outcomes stream', async (t) => {
  const broker = new ApprovalBroker();
  const srv = await boot(t, broker);
  const early = broker.request({ tool: 't', description: 'Early one', hint: 'careful' });
  const frames: ServiceEvent[] = [];
  await new Promise<void>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: srv.port, path: '/api/events' }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buf += chunk;
        for (;;) {
          const end = buf.indexOf('\n\n');
          if (end < 0) break;
          const frame = buf.slice(0, end); buf = buf.slice(end + 2);
          const data = frame.split('\n').find((l) => l.startsWith('data:'));
          if (data) frames.push(JSON.parse(data.slice(5)) as ServiceEvent);
        }
        if (frames.length === 1) void broker.request({ tool: 't', description: 'Late one' });
        if (frames.length === 2) broker.decide(broker.pending()[0]!.id, 'approve');
        if (frames.length === 3) { req.destroy(); resolve(); }
      });
    });
    req.on('error', (e) => { if ((e as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(e); });
    req.end();
  });
  assert.deepEqual(frames.map((f) => f.type), ['approval-request', 'approval-request', 'approval-resolved']);
  const first = frames[0];
  assert.ok(first && first.type === 'approval-request');
  assert.equal(first.hint, 'careful');
  broker.cancelAll();
  await early;
});

test('approvals endpoint with identity on: only the conversation owner may decide', async (t) => {
  const { InMemoryDatabaseAdapter } = await import('../packages/identity/src/index.ts');
  const adapter = new InMemoryDatabaseAdapter();
  const owner = await adapter.createUser('Owner');
  const other = await adapter.createUser('Other');
  const ownerToken = await adapter.createSession(owner.id);
  const otherToken = await adapter.createSession(other.id);
  const broker = new ApprovalBroker();
  const dir = mkdtempSync(join(tmpdir(), 'ap-static-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  const ownedHost: ChatHost = { ...host, ownerUserId: owner.id };
  const srv = await startServer({ host: ownedHost, staticDir: dir, port: 0, approvals: broker, auth: { enabled: true, adapter } });
  t.after(() => srv.close());
  const decide = (id: string, token?: string): Promise<Response> =>
    fetch(`${srv.url}/api/approvals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ id, decision: 'approve' }),
    });

  const waiting = broker.request({ tool: 't', description: 'Do it' });
  const id = broker.pending()[0]!.id;
  assert.equal((await decide(id)).status, 401);
  assert.equal((await decide(id, otherToken)).status, 403);
  assert.equal(broker.pending().length, 1, 'proposal unchanged by refused decisions');
  assert.equal((await decide(id, ownerToken)).status, 200);
  assert.equal(await waiting, 'approved');
});
