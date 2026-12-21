/**
 * End to end, no real model: the real Pi agent loop with a scripted model, the real session extras
 * configuration, the real Knowledge MCP service on Neo4j, and real signed-in users (Postgres).
 * Needs NEO4J_URL (and the dev Postgres from docker-compose.dev.yml).
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { PostgresDatabaseAdapter } from '../packages/identity/src/index.ts';
import { createDriver, ensureSchema, PageStore, startKnowledgeServer, type Driver, type RunningKnowledgeServer } from '../services/knowledge/src/index.ts';
import { startService, type RunningService } from '../services/agent-session/src/index.ts';
import { startFakeModel, type FakeModel } from './helpers/fake-model-server.ts';
import { mkTmp } from './helpers/agent-session-env.ts';

const url = process.env['NEO4J_URL'];
const skip = url ? false : 'NEO4J_URL is not set; start Neo4j with `docker compose -f docker-compose.dev.yml up -d neo4j` and set NEO4J_URL=bolt://localhost:7687';
const DATABASE_URL = process.env['DATABASE_URL'] || 'postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity';
const SECRET = 'e2e-secret-'.padEnd(40, 'x');
const SHIPPED = join(import.meta.dirname, '..', 'services', 'agent-session', 'session-extras.config.yaml');
const prefix = `tst-${randomUUID().slice(0, 8)}`;
const p = (name: string): string => `${prefix}/${name}`;

interface Frame { type: string; [k: string]: unknown }
interface User { id: string; token: string }

describe('memory through session extras, end to end', { skip }, () => {
  let driver: Driver;
  let store: PageStore;
  let knowledge: RunningKnowledgeServer;
  let model: FakeModel;
  let service: RunningService;
  let pool: pg.Pool;
  const users: User[] = [];
  const lines: string[] = [];

  async function newUser(): Promise<User> {
    const adapter = new PostgresDatabaseAdapter(pool);
    const u = await adapter.createUser(`e2e-${randomUUID().slice(0, 6)}`);
    const user = { id: u.id, token: await adapter.createSession(u.id) };
    users.push(user);
    return user;
  }

  /** Sends a message as `user`; `decide` answers any approval that appears. */
  async function chat(user: User, text: string, decide?: 'approve' | 'reject'): Promise<{ events: Frame[]; reply: string; proposals: Frame[] }> {
    const auth = { Authorization: `Bearer ${user.token}` };
    const events: Frame[] = [];
    const ac = new AbortController();
    const stream = await fetch(`${service.url}/api/events`, { headers: auth, signal: ac.signal });
    const done = (async () => {
      const reader = stream.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) return;
        buf += dec.decode(value);
        for (;;) {
          const i = buf.indexOf('\n\n');
          if (i < 0) break;
          const data = buf.slice(0, i).split('\n').find((l) => l.startsWith('data:'));
          buf = buf.slice(i + 2);
          if (!data) continue;
          const f = JSON.parse(data.slice(5)) as Frame;
          events.push(f);
          if (f.type === 'approval-request' && decide) {
            void fetch(`${service.url}/api/approvals`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: f['id'], decision: decide }) });
          }
          if (f.type === 'run-end') return;
        }
      }
    })();
    const sent = await fetch(`${service.url}/api/messages`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text }) });
    assert.equal(sent.status, 202);
    await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error(`no run-end; events: ${JSON.stringify(events)}\nlog: ${lines.join('\n')}`)), 30_000))]);
    ac.abort();
    const hist = (await (await fetch(`${service.url}/api/history`, { headers: auth })).json()) as { messages: { role: string; text: string }[] };
    return { events, reply: hist.messages.filter((m) => m.role === 'assistant').at(-1)?.text ?? '', proposals: events.filter((e) => e.type === 'approval-request') };
  }
  const call = (tool: string, args: Record<string, unknown>): string => `CALL mcp__knowledge__${tool} ${JSON.stringify(args)}`;

  before(async () => {
    driver = createDriver({ url: url as string, ...(process.env['NEO4J_USER'] ? { user: process.env['NEO4J_USER'] } : {}), ...(process.env['NEO4J_PASSWORD'] ? { password: process.env['NEO4J_PASSWORD'] } : {}) });
    await ensureSchema(driver);
    store = new PageStore(driver);
    knowledge = await startKnowledgeServer({ store, secret: SECRET });
    model = await startFakeModel();
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    const piDir = mkTmp('ke-pi-');
    writeFileSync(join(piDir, 'models.json'), JSON.stringify({ providers: { test: { baseUrl: model.baseUrl, api: 'openai-completions', apiKey: 'none', models: [{ id: 'm', name: 'm', contextWindow: 8192, maxTokens: 1024 }] } } }));
    writeFileSync(join(piDir, 'settings.json'), JSON.stringify({ defaultProvider: 'test', defaultModel: 'm' }));
    service = await startService(
      { port: 0, browserControlPort: 1, stateDir: mkTmp('ke-state-'), piDir, sessionExtrasEnabled: true, sessionExtrasConfig: SHIPPED, identityEnabled: true, databaseUrl: DATABASE_URL },
      { mcpServers: [], staticDir: mkTmp('ke-static-'), log: (l) => lines.push(l), env: { KNOWLEDGE_URL: knowledge.url, KNOWLEDGE_TOKEN_SECRET: SECRET } },
    );
  });

  after(async () => {
    await service?.close();
    await knowledge?.close();
    await model?.close();
    const s = driver?.session();
    await s?.run('MATCH (p:Page) WHERE p.path STARTS WITH $prefix DETACH DELETE p', { prefix });
    await s?.close();
    await driver?.close();
    for (const u of users) {
      await pool.query('DELETE FROM sessions WHERE user_id = $1', [u.id]);
      await pool.query('DELETE FROM users WHERE id = $1', [u.id]);
    }
    await pool?.end();
  });

  test('reading and searching memory needs no card', async () => {
    const a = await newUser();
    await store.write({ userId: a.id }, { path: p('fruit'), type: 'Note', title: 'Fruit', body: 'My favourite fruit is the persimmon.' });
    const { events, reply, proposals } = await chat(a, call('kb_search', { query: 'persimmon' }));
    assert.equal(proposals.length, 0);
    assert.equal(events.find((e) => e.type === 'tool-start')?.['name'], 'mcp__knowledge__kb_search');
    assert.match(reply, new RegExp(p('fruit')));
    assert.ok(lines.some((l) => /Session extras: .*mcp__knowledge__\*/.test(l)), lines.join('\n'));
  });

  test('a save shows a card with the full text, and is stored only after approval', async () => {
    const a = await newUser();
    const body = `# Trip notes\n\n${'We want to visit the coast. '.repeat(120)}\nFinal line with "quotes" and <b>tags</b>.`;
    const args = { path: p('trip'), type: 'Note', title: 'Trip notes', body, tags: ['travel'] };
    const pending = chat(a, call('kb_write', args), 'approve');
    const { proposals, reply } = await pending;
    assert.equal(proposals.length, 1);
    assert.equal(proposals[0]?.['description'], `Save the page ${p('trip')}: Trip notes`);
    assert.equal(proposals[0]?.['details'], `Path: ${p('trip')}\nTitle: Trip notes\nType: Note\n\n${body}`);
    assert.match(String(proposals[0]?.['hint']), /stored in your memory/);
    assert.match(reply, /saved/);
    const stored = await store.read({ userId: a.id }, p('trip'));
    assert.equal(stored?.body, body);
    assert.equal(stored?.generated.by, 'agent');
  });

  test('a rejected save stores nothing and the agent is told not to retry', async () => {
    const a = await newUser();
    const { proposals, reply } = await chat(a, call('kb_write', { path: p('nope'), type: 'Note', title: 'Nope', body: 'x' }), 'reject');
    assert.equal(proposals.length, 1);
    assert.match(reply, /rejected this action.*Do not try it again/);
    assert.equal(await store.read({ userId: a.id }, p('nope')), null);
  });

  test('deprecating and deleting each need a card; delete says it is permanent', async () => {
    const a = await newUser();
    const w = { userId: a.id };
    await store.write(w, { path: p('old'), type: 'Note', title: 'Old', body: 'zebrafish' });
    const dep = await chat(a, call('kb_deprecate', { path: p('old') }), 'reject');
    assert.equal(dep.proposals.length, 1);
    assert.equal((await store.read(w, p('old')))?.status, 'stable');
    const del = await chat(a, call('kb_delete', { path: p('old') }), 'reject');
    assert.equal(del.proposals.length, 1);
    assert.match(String(del.proposals[0]?.['hint']), /cannot be restored/);
    assert.ok(await store.read(w, p('old')));
    await chat(a, call('kb_delete', { path: p('old') }), 'approve');
    assert.equal(await store.read(w, p('old')), null);
  });

  test('two users, two conversations: each sees and changes only their own memory', async () => {
    const [a, b] = [await newUser(), await newUser()];
    const secretText = 'A private mangosteen plan';
    await chat(a, call('kb_write', { path: p('plan'), type: 'Note', title: 'Plan', body: secretText }), 'approve');
    await chat(b, call('kb_write', { path: p('plan'), type: 'Note', title: 'Plan', body: 'B plan' }), 'approve');
    assert.equal((await store.read({ userId: a.id }, p('plan')))?.body, secretText);
    assert.equal((await store.read({ userId: b.id }, p('plan')))?.body, 'B plan');
    const search = await chat(b, call('kb_search', { query: 'mangosteen' }));
    assert.equal(search.proposals.length, 0);
    assert.doesNotMatch(search.reply, /mangosteen/);
    const read = await chat(b, call('kb_read', { path: p('plan') }));
    assert.match(read.reply, /B plan/);
    assert.doesNotMatch(read.reply, /mangosteen/);
  });

  test('a token that expires during a conversation is reported plainly, and the conversation carries on', async () => {
    // The service's clock can be moved: the first message builds the session (tools listed with a valid token),
    // then the clock jumps past the token's lifetime, so the next call is refused with 401.
    let offsetMs = 0;
    const aging = await startKnowledgeServer({ store, secret: SECRET, now: () => new Date(Date.now() + offsetMs) });
    const piDir = mkTmp('ke-pi2-');
    writeFileSync(join(piDir, 'models.json'), JSON.stringify({ providers: { test: { baseUrl: model.baseUrl, api: 'openai-completions', apiKey: 'none', models: [{ id: 'm', name: 'm', contextWindow: 8192, maxTokens: 1024 }] } } }));
    writeFileSync(join(piDir, 'settings.json'), JSON.stringify({ defaultProvider: 'test', defaultModel: 'm' }));
    const svc2 = await startService(
      { port: 0, browserControlPort: 1, stateDir: mkTmp('ke-state2-'), piDir, sessionExtrasEnabled: true, sessionExtrasConfig: SHIPPED, identityEnabled: true, databaseUrl: DATABASE_URL },
      { mcpServers: [], staticDir: mkTmp('ke-static2-'), log: (l) => lines.push(l), env: { KNOWLEDGE_URL: aging.url, KNOWLEDGE_TOKEN_SECRET: SECRET } },
    );
    const saved = service;
    service = svc2;
    try {
      const a = await newUser();
      assert.equal((await chat(a, 'Just say hello')).reply, 'Hello there.');
      const fresh = await chat(a, call('kb_list', { prefix: p('nothing-') }));
      assert.equal(fresh.events.find((e) => e.type === 'tool-end')?.['ok'], true, 'works while the token is valid');
      offsetMs = 9 * 3600 * 1000;
      const failed = await chat(a, call('kb_search', { query: 'anything' }));
      assert.equal(failed.events.find((e) => e.type === 'tool-end' && e['ok'] === false) !== undefined, true, `tool failed; reply: ${failed.reply}`);
      assert.match(failed.reply, /start a new chat/);
      assert.doesNotMatch(failed.reply, /401|Unauthorized/i);
      offsetMs = 0;
      assert.equal((await chat(a, 'Just say hello')).reply, 'Hello there.', 'the conversation carries on');
    } finally {
      service = saved;
      await svc2.close();
      await aging.close();
    }
  });
});

describe('memory is left out without breaking the chat', () => {
  async function run(config: { identity: boolean }, env: Record<string, string | undefined>) {
    const model = await startFakeModel();
    const piDir = mkTmp('ke-pi3-');
    writeFileSync(join(piDir, 'models.json'), JSON.stringify({ providers: { test: { baseUrl: model.baseUrl, api: 'openai-completions', apiKey: 'none', models: [{ id: 'm', name: 'm', contextWindow: 8192, maxTokens: 1024 }] } } }));
    writeFileSync(join(piDir, 'settings.json'), JSON.stringify({ defaultProvider: 'test', defaultModel: 'm' }));
    const lines: string[] = [];
    const svc = await startService(
      { port: 0, browserControlPort: 1, stateDir: mkTmp('ke-state3-'), piDir, sessionExtrasEnabled: true, sessionExtrasConfig: SHIPPED, ...(config.identity ? { identityEnabled: true, databaseUrl: DATABASE_URL } : {}) },
      { mcpServers: [], staticDir: mkTmp('ke-static3-'), log: (l) => lines.push(l), env },
    );
    return { svc, model, lines };
  }
  const say = async (svc: RunningService, headers: Record<string, string>): Promise<string> => {
    const ac = new AbortController();
    const stream = await fetch(`${svc.url}/api/events`, { headers, signal: ac.signal });
    const done = (async () => {
      const reader = stream.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) return;
        buf += dec.decode(value);
        if (buf.includes('"run-end"')) return;
      }
    })();
    await fetch(`${svc.url}/api/messages`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'Just say hello' }) });
    await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error('no run-end')), 30_000))]);
    ac.abort();
    const hist = (await (await fetch(`${svc.url}/api/history`, { headers })).json()) as { messages: { role: string; text: string }[] };
    return hist.messages.filter((m) => m.role === 'assistant').at(-1)?.text ?? '';
  };

  test('identity off: no owner, memory tools are left out, the operator is told, chat works', async () => {
    const { svc, model, lines } = await run({ identity: false }, { KNOWLEDGE_URL: 'http://127.0.0.1:9/mcp', KNOWLEDGE_TOKEN_SECRET: SECRET });
    try {
      assert.equal(await say(svc, {}), 'Hello there.');
      assert.ok(lines.some((l) => /no user is signed in.*left out of this conversation/.test(l)), lines.join('\n'));
      assert.ok(!lines.some((l) => /mcp__knowledge/.test(l)));
    } finally { await svc.close(); await model.close(); }
  });

  test('KNOWLEDGE_URL not set: memory is simply absent, with no warning', async () => {
    const { svc, model, lines } = await run({ identity: false }, {});
    try {
      assert.equal(await say(svc, {}), 'Hello there.');
      assert.ok(!lines.some((l) => /knowledge/i.test(l)), lines.join('\n'));
    } finally { await svc.close(); await model.close(); }
  });

  test('service down at conversation start: the chat works and the console says it is not reachable', async () => {
    const pool = new pg.Pool({ connectionString: DATABASE_URL });
    const adapter = new PostgresDatabaseAdapter(pool);
    const u = await adapter.createUser(`e2e-${randomUUID().slice(0, 6)}`);
    const token = await adapter.createSession(u.id);
    const { svc, model, lines } = await run({ identity: true }, { KNOWLEDGE_URL: 'http://127.0.0.1:9/mcp', KNOWLEDGE_TOKEN_SECRET: SECRET });
    try {
      assert.equal(await say(svc, { Authorization: `Bearer ${token}` }), 'Hello there.');
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(lines.some((l) => /not reachable for: knowledge/.test(l)), lines.join('\n'));
    } finally {
      await svc.close(); await model.close();
      await pool.query('DELETE FROM sessions WHERE user_id = $1', [u.id]);
      await pool.query('DELETE FROM users WHERE id = $1', [u.id]);
      await pool.end();
    }
  });
});
