/** Two signed-in users against one service: separate conversations, private events, one shared local model. */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InMemoryDatabaseAdapter } from '../packages/identity/src/index.ts';
import { startServer, type RunningServer } from '../services/agent-session/src/server.ts';
import { SessionRegistry } from '../services/agent-session/src/session-registry.ts';
import type { AgentSessionLike, RawSessionEvent, ServiceEvent } from '../services/agent-session/src/types.ts';

/** A session whose run lasts until `finish()`, and that answers "re: <message>". */
class HeldSession implements AgentSessionLike {
  readonly messages: unknown[] = [];
  readonly listeners = new Set<(e: RawSessionEvent) => void>();
  aborted = 0;
  private release: (() => void) | undefined;
  async prompt(text: string): Promise<void> {
    this.messages.push({ role: 'user', content: text });
    await new Promise<void>((r) => { this.release = r; });
    this.messages.push({ role: 'assistant', content: [{ type: 'text', text: `re: ${text}` }] });
  }
  finish(): void { this.release?.(); }
  async abort(): Promise<void> { this.aborted++; this.release?.(); }
  subscribe(l: (e: RawSessionEvent) => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  dispose(): void {}
}

interface World { srv: RunningServer; registry: SessionRegistry; created: Array<{ userId: string | null; session: HeldSession }>; tokens: Record<'alice' | 'bob', string>; ids: Record<'alice' | 'bob', string> }

async function world(t: TestContext): Promise<World> {
  const adapter = new InMemoryDatabaseAdapter();
  const alice = await adapter.createUser('Alice');
  const bob = await adapter.createUser('Bob');
  const created: World['created'] = [];
  const registry = new SessionRegistry({
    factory: async (ctx) => { const session = new HeldSession(); created.push({ userId: ctx.userId, session }); return session; },
  });
  const dir = mkdtempSync(join(tmpdir(), 'pu-static-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  const srv = await startServer({ hosts: registry, staticDir: dir, port: 0, heartbeatMs: 50, auth: { enabled: true, adapter } });
  t.after(async () => { await srv.close(); await registry.disposeAll(); });
  return {
    srv, registry, created,
    tokens: { alice: await adapter.createSession(alice.id), bob: await adapter.createSession(bob.id) },
    ids: { alice: alice.id, bob: bob.id },
  };
}

const call = (w: World, who: 'alice' | 'bob', method: string, path: string, body?: unknown): Promise<Response> =>
  fetch(`${w.srv.url}${path}`, {
    method,
    headers: { Authorization: `Bearer ${w.tokens[who]}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
const history = async (w: World, who: 'alice' | 'bob'): Promise<{ messages: Array<{ role: string; text: string }>; running: boolean }> =>
  (await call(w, who, 'GET', '/api/history')).json() as Promise<{ messages: Array<{ role: string; text: string }>; running: boolean }>;
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 30));

/** Collects the events a user's stream receives. */
async function listen(w: World, who: 'alice' | 'bob'): Promise<{ events: ServiceEvent[]; stop(): void }> {
  const ac = new AbortController();
  const events: ServiceEvent[] = [];
  const res = await fetch(`${w.srv.url}/api/events`, { headers: { Authorization: `Bearer ${w.tokens[who]}` }, signal: ac.signal });
  void (async () => {
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buf += dec.decode(value);
        for (;;) {
          const i = buf.indexOf('\n\n');
          if (i < 0) break;
          const data = buf.slice(0, i).split('\n').find((l) => l.startsWith('data:'));
          buf = buf.slice(i + 2);
          if (data) events.push(JSON.parse(data.slice(5)) as ServiceEvent);
        }
      }
    } catch { /* aborted */ }
  })();
  await settle();
  return { events, stop: () => ac.abort() };
}

test('per-user: reading the conversation or opening the stream creates no session', async (t) => {
  const w = await world(t);
  assert.deepEqual(await history(w, 'alice'), { messages: [], running: false });
  const stream = await listen(w, 'bob');
  stream.stop();
  assert.equal(w.created.length, 0);
});

test('per-user: each user has their own conversation, built for them at their first message', async (t) => {
  const w = await world(t);
  assert.equal((await call(w, 'alice', 'POST', '/api/messages', { message: 'alice here' })).status, 202);
  await settle();
  assert.deepEqual(w.created.map((c) => c.userId), [w.ids.alice]);
  w.created[0]!.session.finish();
  await w.registry.get(w.ids.alice)!.whenIdle();
  assert.deepEqual((await history(w, 'alice')).messages.map((m) => m.text), ['alice here', 're: alice here']);
  assert.deepEqual((await history(w, 'bob')).messages, [], "bob sees none of alice's conversation");
  assert.equal(w.created.length, 1, "bob's read created no session");
});

test('per-user: events are private to their owner', async (t) => {
  const w = await world(t);
  const forAlice = await listen(w, 'alice');
  const forBob = await listen(w, 'bob');
  await call(w, 'alice', 'POST', '/api/messages', { message: 'hi' });
  await settle();
  w.created[0]!.session.finish();
  await w.registry.get(w.ids.alice)!.whenIdle();
  await settle();
  forAlice.stop(); forBob.stop();
  assert.ok(forAlice.events.some((e) => e.type === 'run-start') && forAlice.events.some((e) => e.type === 'run-end'));
  assert.deepEqual(forBob.events, [], 'no event of alice\'s run reached bob');
});

test('per-user: a second user is refused while the first holds the local model, told who, and everything else still works', async (t) => {
  const w = await world(t);
  await call(w, 'alice', 'POST', '/api/messages', { message: 'long job' });
  await settle();
  const refused = await call(w, 'bob', 'POST', '/api/messages', { message: 'me too' });
  assert.equal(refused.status, 409);
  const body = (await refused.json()) as { error: string; holder: { displayName: string }; message: string };
  assert.equal(body.error, 'model-busy');
  assert.deepEqual(body.holder, { displayName: 'Alice' });
  assert.match(body.message, /Alice is using the local model right now/);
  assert.match(body.message, /one person at a time/);
  assert.deepEqual((await history(w, 'bob')).messages, [], 'nothing was added to bob\'s conversation');
  assert.equal((await call(w, 'bob', 'POST', '/api/reset', {})).status, 200, 'bob can still start a new conversation');
  assert.equal(w.created.length, 1, 'no session was started for the refused message');
  // alice's own second message is the ordinary "busy", not the model answer
  const own = await call(w, 'alice', 'POST', '/api/messages', { message: 'again' });
  assert.equal(((await own.json()) as { error: string }).error, 'busy');
  w.created[0]!.session.finish();
  await w.registry.get(w.ids.alice)!.whenIdle();
  assert.equal((await call(w, 'bob', 'POST', '/api/messages', { message: 'my turn' })).status, 202);
  await settle();
  w.created[1]!.session.finish();
});

test('per-user: stop and reset only touch the caller\'s own conversation', async (t) => {
  const w = await world(t);
  await call(w, 'alice', 'POST', '/api/messages', { message: 'long job' });
  await settle();
  const stopBob = (await (await call(w, 'bob', 'POST', '/api/stop', {})).json()) as { stopped: boolean };
  assert.equal(stopBob.stopped, false, "bob's stop does not stop alice's run");
  assert.equal(w.created[0]!.session.aborted, 0);
  assert.equal((await history(w, 'alice')).running, true);
  assert.equal((await call(w, 'alice', 'POST', '/api/reset', {})).status, 409, 'alice cannot reset during her own run');
  const stopAlice = (await (await call(w, 'alice', 'POST', '/api/stop', {})).json()) as { stopped: boolean };
  assert.equal(stopAlice.stopped, true);
  await w.registry.get(w.ids.alice)!.whenIdle();
});

test('per-user: conversation endpoints refuse a caller without a valid token', async (t) => {
  const w = await world(t);
  for (const [method, path, body] of [['GET', '/api/history'], ['GET', '/api/events'], ['POST', '/api/messages', { message: 'x' }], ['POST', '/api/stop', {}], ['POST', '/api/reset', {}], ['POST', '/api/approvals', { id: 'x', decision: 'approve' }]] as const) {
    const res = await fetch(`${w.srv.url}${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    assert.equal(res.status, 401, `${method} ${path}`);
  }
  assert.equal(w.created.length, 0);
});
