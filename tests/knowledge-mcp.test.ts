/** Spec knowledge-mcp. Tests that read or write pages need NEO4J_URL (see knowledge-store.test.ts). */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { mintToken } from '../packages/service-token/src/index.ts';
import { ConfigError, createDriver, ensureSchema, loadKnowledgeConfig, PageStore, startKnowledgeServer, type Driver, type RunningKnowledgeServer } from '../services/knowledge/src/index.ts';

const SECRET = 's'.repeat(40);
const url = process.env['NEO4J_URL'];
const skip = url ? false : 'NEO4J_URL is not set; start Neo4j with `docker compose -f docker-compose.dev.yml up -d neo4j` and set NEO4J_URL=bolt://localhost:7687';
const uid = (): string => `test-${randomUUID()}`;
const prefix = `tst-${randomUUID().slice(0, 8)}`;
const p = (name: string): string => `${prefix}/${name}`;

const token = (sub: string, extra: Record<string, unknown> = {}): Promise<string> => mintToken({ secret: SECRET, sub, aud: 'knowledge', ...extra });

async function connect(server: RunningKnowledgeServer, userId: string): Promise<Client> {
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: { Authorization: `Bearer ${await token(userId)}` } } }));
  return client;
}

type Out = { isError: boolean; text: string; json: () => any };
/** Calls a tool; a protocol-level rejection (bad arguments) counts as an error result. */
async function call(client: Client, name: string, args: Record<string, unknown>): Promise<Out> {
  try {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as Array<{ text: string }>)[0]?.text ?? '';
    return { isError: res.isError === true, text, json: () => JSON.parse(text) };
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    return { isError: true, text, json: () => { throw new Error(text); } };
  }
}

// ------------------------------------------------ authentication and inventory (no database needed)

describe('identification by token', () => {
  const touched: string[] = [];
  // A store that records any use: a refused request must never reach it.
  const store = new Proxy({}, { get: (_t, prop) => () => { touched.push(String(prop)); throw new Error('store used'); } }) as PageStore;
  let server: RunningKnowledgeServer;
  before(async () => { server = await startKnowledgeServer({ store, secret: SECRET }); });
  after(async () => { await server.close(); });

  const rpc = (headers: Record<string, string>, method = 'POST') =>
    fetch(server.url, {
      method,
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
      ...(method === 'POST' ? { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'kb_list', arguments: {} } }) } : {}),
    });

  test('missing, malformed and forged credentials get 401 and run nothing', async () => {
    const day = 24 * 3600 * 1000;
    const cases: Array<[string, Record<string, string>]> = [
      ['no header', {}],
      ['not bearer', { authorization: 'Basic abc' }],
      ['garbage', { authorization: 'Bearer garbage' }],
      ['wrong secret', { authorization: `Bearer ${await mintToken({ secret: 'x'.repeat(40), sub: 'u', aud: 'knowledge' })}` }],
      ['expired', { authorization: `Bearer ${await token('u', { now: new Date(Date.now() - 2 * day), ttlSeconds: 3600 })}` }],
      ['other audience', { authorization: `Bearer ${await token('u', { aud: 'browser-control' })}` }],
    ];
    for (const [name, headers] of cases) {
      const res = await rpc(headers);
      assert.equal(res.status, 401, name);
      assert.equal(res.headers.get('www-authenticate'), 'Bearer', name);
      assert.deepEqual(await res.json(), { error: 'unauthorized' }, name);
    }
    assert.equal((await rpc({}, 'GET')).status, 401);
    assert.deepEqual(touched, []);
  });

  test('other paths are not found, and a valid token with GET is refused', async () => {
    assert.equal((await fetch(server.url.replace('/mcp', '/other'))).status, 404);
    assert.equal((await rpc({ authorization: `Bearer ${await token('u')}` }, 'GET')).status, 405);
  });

  test('a valid token with bad JSON gets 400', async () => {
    const res = await fetch(server.url, { method: 'POST', headers: { authorization: `Bearer ${await token('u')}`, 'content-type': 'application/json' }, body: '{nope' });
    assert.equal(res.status, 400);
  });

  test('the tool inventory is the six page tools without user, scope or query-language parameters', async () => {
    const client = await connect(server, 'u');
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ['kb_delete', 'kb_deprecate', 'kb_list', 'kb_read', 'kb_search', 'kb_write']);
    for (const t of tools) {
      const props = Object.keys((t.inputSchema as { properties?: object }).properties ?? {});
      assert.ok(!props.some((n) => /^(user|user_?id|owner|scope|cypher|sql|statement|query_language)$/i.test(n)), `${t.name}: ${props}`);
      assert.equal((t.inputSchema as { additionalProperties?: unknown }).additionalProperties, false, `${t.name} must reject extra arguments`);
    }
    await client.close();
    assert.deepEqual(touched, []);
  });
});

describe('starting safely', () => {
  test('a missing or short secret is refused with a message naming the setting', () => {
    assert.throws(() => loadKnowledgeConfig({}), (e) => e instanceof ConfigError && /KNOWLEDGE_TOKEN_SECRET is required/.test(e.message));
    assert.throws(() => loadKnowledgeConfig({ KNOWLEDGE_TOKEN_SECRET: 'short' }), (e) => e instanceof ConfigError && /too short/.test(e.message));
    return assert.rejects(startKnowledgeServer({ store: {} as PageStore, secret: 'short' }), ConfigError);
  });

  test('the service process exits before listening when the secret is missing', () => {
    const env = { ...process.env };
    delete env['KNOWLEDGE_TOKEN_SECRET'];
    const res = spawnSync(process.execPath, ['services/knowledge/src/main.ts'], { env: { ...env, KNOWLEDGE_PORT: '0' }, encoding: 'utf8', timeout: 20_000 });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /KNOWLEDGE_TOKEN_SECRET/);
    assert.doesNotMatch(res.stdout, /listening/);
  });

  test('by default it accepts connections only on the loopback address', async () => {
    const server = await startKnowledgeServer({ store: {} as PageStore, secret: SECRET });
    try {
      assert.equal(server.host, '127.0.0.1');
      assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
      assert.equal(loadKnowledgeConfig({ KNOWLEDGE_TOKEN_SECRET: SECRET }).host, '127.0.0.1');
    } finally {
      await server.close();
    }
  });
});

// ------------------------------------------------ tools against a real store

describe('knowledge tools through the wire (Neo4j)', { skip }, () => {
  let driver: Driver;
  let server: RunningKnowledgeServer;

  before(async () => {
    driver = createDriver({ url: url as string, ...(process.env['NEO4J_USER'] ? { user: process.env['NEO4J_USER'] } : {}), ...(process.env['NEO4J_PASSWORD'] ? { password: process.env['NEO4J_PASSWORD'] } : {}) });
    await ensureSchema(driver);
    server = await startKnowledgeServer({ store: new PageStore(driver), secret: SECRET });
  });
  after(async () => {
    await server.close();
    const s = driver.session();
    await s.run(`MATCH (p:Page) WHERE p.userId STARTS WITH 'test-' OR p.path STARTS WITH 'tst-' DETACH DELETE p`);
    await s.close();
    await driver.close();
  });

  const page = (name: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ path: p(name), type: 'Note', title: `Title ${name}`, body: `Body ${name}`, ...extra });

  test('write, then search finds it; read returns the page with its links', async () => {
    const c = await connect(server, uid());
    assert.equal((await call(c, 'kb_write', page('fruit', { body: 'I like the persimmon.' }))).isError, false);
    await call(c, 'kb_write', page('menu', { body: `See [fruit](/${p('fruit')}.md).` }));
    const hits = (await call(c, 'kb_search', { query: 'persimmon' })).json();
    assert.deepEqual(hits.map((h: { path: string }) => h.path), [p('fruit')]);
    const read = (await call(c, 'kb_read', { path: p('fruit') })).json();
    assert.equal(read.body, 'I like the persimmon.');
    assert.deepEqual(read.links.backlinks.map((l: { path: string }) => l.path), [p('menu')]);
    assert.equal((await call(c, 'kb_list', { prefix: p('') })).json().length, 2);
    await c.close();
  });

  test('an invalid write returns a tool error naming the problem and stores nothing', async () => {
    const c = await connect(server, uid());
    const bad = await call(c, 'kb_write', { ...page('x'), path: 'Not/Valid.md' });
    assert.equal(bad.isError, true);
    assert.match(bad.text, /invalid path/);
    const noTitle = await call(c, 'kb_write', { path: p('y'), type: 'Note', body: 'b' });
    assert.equal(noTitle.isError, true);
    assert.match(noTitle.text, /title/i);
    assert.equal((await call(c, 'kb_list', { prefix: p('') })).json().length, 0);
    assert.equal((await call(c, 'kb_read', { path: p('missing') })).isError, true);
    await c.close();
  });

  test('deprecate and delete work through the wire', async () => {
    const c = await connect(server, uid());
    await call(c, 'kb_write', page('old', { body: 'zebrafish' }));
    assert.equal((await call(c, 'kb_deprecate', { path: p('old') })).isError, false);
    assert.deepEqual((await call(c, 'kb_search', { query: 'zebrafish' })).json(), []);
    assert.equal((await call(c, 'kb_search', { query: 'zebrafish', include_deprecated: true })).json().length, 1);
    assert.equal((await call(c, 'kb_delete', { path: p('old') })).isError, false);
    assert.equal((await call(c, 'kb_delete', { path: p('old') })).isError, true);
    await c.close();
  });

  test('two users never see each other\'s pages through any tool, even with the same path', async () => {
    const [a, b] = [await connect(server, uid()), await connect(server, uid())];
    await call(a, 'kb_write', page('todo', { body: 'A has a secret mangosteen plan', tags: ['plans'] }));
    await call(b, 'kb_write', page('todo', { body: 'B plan' }));
    assert.equal((await call(a, 'kb_read', { path: p('todo') })).json().body, 'A has a secret mangosteen plan');
    assert.equal((await call(b, 'kb_read', { path: p('todo') })).json().body, 'B plan');
    assert.deepEqual((await call(b, 'kb_search', { query: 'mangosteen' })).json(), []);
    assert.deepEqual((await call(b, 'kb_list', { tag: 'plans' })).json(), []);
    await call(a, 'kb_write', page('only-a'));
    assert.equal((await call(b, 'kb_read', { path: p('only-a') })).isError, true);
    assert.equal((await call(b, 'kb_deprecate', { path: p('only-a') })).isError, true);
    assert.equal((await call(b, 'kb_delete', { path: p('only-a') })).isError, true);
    assert.equal((await call(a, 'kb_read', { path: p('only-a') })).isError, false);
    await a.close(); await b.close();
  });

  test('an argument naming another user is rejected and cannot change who acts', async () => {
    const [a, b] = [uid(), uid()];
    const ca = await connect(server, a);
    await call(ca, 'kb_write', page('private', { body: 'A private text' }));
    const cb = await connect(server, b);
    for (const [tool, args] of [['kb_read', { path: p('private'), userId: a }], ['kb_search', { query: 'private', user: a }], ['kb_list', { scope: 'user', userId: a }], ['kb_write', { ...page('private'), userId: a }]] as const) {
      const r = await call(cb, tool, args as Record<string, unknown>);
      assert.equal(r.isError, true, tool);
    }
    assert.equal((await call(ca, 'kb_read', { path: p('private') })).json().body, 'A private text');
    await ca.close(); await cb.close();
  });

  test('written pages record the agent as author by default and never claim a human or verification', async () => {
    const c = await connect(server, uid());
    await call(c, 'kb_write', page('p1'));
    assert.equal((await call(c, 'kb_read', { path: p('p1') })).json().generated.by, 'agent');
    await call(c, 'kb_write', page('p2', { generated_by: 'pi/some-model' }));
    assert.equal((await call(c, 'kb_read', { path: p('p2') })).json().generated.by, 'pi/some-model');
    const human = await call(c, 'kb_write', page('p3', { generated_by: 'human:paul' }));
    assert.equal(human.isError, true);
    const verified = await call(c, 'kb_write', page('p4', { verified: { by: 'human:paul', at: '2026-01-01T00:00:00Z' } }));
    assert.equal(verified.isError, true);
    assert.deepEqual((await call(c, 'kb_list', { prefix: p('p3') })).json(), []);
    assert.deepEqual((await call(c, 'kb_list', { prefix: p('p4') })).json(), []);
    await c.close();
  });
});
