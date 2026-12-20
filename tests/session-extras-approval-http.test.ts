import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { startServer, type RunningServer } from '../services/agent-session/src/server.ts';
import { SessionHost } from '../services/agent-session/src/session-host.ts';
import { SessionRegistry } from '../services/agent-session/src/session-registry.ts';
import type { ServiceEvent } from '../services/agent-session/src/types.ts';

const noSession = async () => ({ prompt: async () => {}, abort: async () => {}, subscribe: () => () => {}, messages: [], dispose: async () => {} });

function staticDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ap-static-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  return dir;
}

async function boot(t: TestContext, host = new SessionHost(noSession)): Promise<{ srv: RunningServer; host: SessionHost }> {
  const srv = await startServer({ host, staticDir: staticDir(), port: 0, heartbeatMs: 50 });
  t.after(() => srv.close());
  return { srv, host };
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

test('approvals endpoint: approve, reject, and the error cases', async (t) => {
  const { srv, host } = await boot(t);
  const waiting = host.approvals.request({ tool: 't', description: 'Do it' });
  const id = host.approvals.pending()[0]!.id;
  assert.equal((await post(srv, '{ nope')).status, 400);
  assert.equal((await post(srv, { id, decision: 'maybe' })).status, 400);
  assert.equal((await post(srv, { id: 5, decision: 'approve' })).status, 400);
  assert.equal((await post(srv, { id: 'unknown', decision: 'approve' })).status, 404);
  assert.equal((await post(srv, { id, decision: 'approve' })).status, 200);
  assert.equal(await waiting, 'approved');
  assert.equal((await post(srv, { id, decision: 'reject' })).status, 409);

  const second = host.approvals.request({ tool: 't', description: 'Again' });
  assert.equal((await post(srv, { id: host.approvals.pending()[0]!.id, decision: 'reject' })).status, 200);
  assert.equal(await second, 'rejected');
});

test('event stream: pending proposals are replayed to a late page, then requests and outcomes stream', async (t) => {
  const { srv, host } = await boot(t);
  const early = host.approvals.request({ tool: 't', description: 'Early one', hint: 'careful' });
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
        if (frames.length === 1) void host.approvals.request({ tool: 't', description: 'Late one' });
        if (frames.length === 2) host.approvals.decide(host.approvals.pending()[0]!.id, 'approve');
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
  host.approvals.cancelAll();
  await early;
});

test('approvals with identity on: you can only decide proposals of your own conversation', async (t) => {
  const { InMemoryDatabaseAdapter } = await import('../packages/identity/src/index.ts');
  const adapter = new InMemoryDatabaseAdapter();
  const alice = await adapter.createUser('Alice');
  const bob = await adapter.createUser('Bob');
  const aliceToken = await adapter.createSession(alice.id);
  const bobToken = await adapter.createSession(bob.id);
  const registry = new SessionRegistry({ factory: noSession });
  const srv = await startServer({ hosts: registry, staticDir: staticDir(), port: 0, auth: { enabled: true, adapter } });
  t.after(() => srv.close());
  const decide = (id: string, token?: string): Promise<Response> =>
    fetch(`${srv.url}/api/approvals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ id, decision: 'approve' }),
    });

  const aliceHost = registry.getOrCreate(alice.id, 'Alice');
  const waiting = aliceHost.approvals.request({ tool: 't', description: 'Do it' });
  const id = aliceHost.approvals.pending()[0]!.id;
  assert.equal((await decide(id)).status, 401);
  assert.equal((await decide(id, bobToken)).status, 404, "bob cannot see alice's proposal");
  assert.equal(aliceHost.approvals.pending().length, 1, 'proposal unchanged by the refused decision');
  assert.equal((await decide(id, aliceToken)).status, 200);
  assert.equal(await waiting, 'approved');
});
