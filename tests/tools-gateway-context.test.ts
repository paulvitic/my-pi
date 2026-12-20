import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createContextFor } from '../services/agent-session/src/tools-gateway/context.ts';
import { PostgresCredentialStore, type CredentialStore } from '../services/agent-session/src/tools-gateway/credential-store.ts';
import { buildRegistry } from '../services/agent-session/src/tools-gateway/registry.ts';
import { ToolRouter } from '../services/agent-session/src/tools-gateway/router.ts';
import type { CredentialType } from '../services/agent-session/src/tools-gateway/types.ts';
import { startMockMcpServer } from './helpers/mock-mcp-server.ts';

const base = join(import.meta.dirname, '..', 'services', 'agent-session');
const mock = await startMockMcpServer();
after(() => mock.close());

const memStore = (data: Record<string, string>): CredentialStore => ({
  async storeCredential() {},
  async getCredential(u: string, t: CredentialType) { return data[`${u}:${t}`] ?? null; },
  async deleteCredential() {},
});

const tool = { name: 'mock_search', description: 'd', inputSchema: { type: 'object' }, classification: 'read-only', credentialType: 'github_pat', backend: { type: 'http-service', url: mock.url } };
const routerFor = (userId: string | null, store: CredentialStore) =>
  new ToolRouter(buildRegistry({ tools: [tool] }, base), { baseDir: base, contextFor: createContextFor({ getUserId: () => userId, credentials: store }) });

test('credentials: the signed-in user\'s credential is sent to the backend as a bearer token', async () => {
  const before = mock.seenHeaders.length;
  const r = await routerFor('A', memStore({ 'A:github_pat': 'pat-A' })).call('mock_search', { query: 'x' });
  assert.equal(r.isError, false);
  const sent = mock.seenHeaders.slice(before);
  assert.ok(sent.length > 0 && sent.every((h) => h['authorization'] === 'Bearer pat-A'));
});

test('credentials: a missing credential blocks the call without contacting the backend', async () => {
  const before = mock.seenHeaders.length;
  const r = await routerFor('B', memStore({ 'A:github_pat': 'pat-A' })).call('mock_search', { query: 'x' });
  assert.equal(r.isError, true);
  assert.match(r.text, /not connected your github_pat account/);
  assert.equal(mock.seenHeaders.length, before);
  assert.doesNotMatch(r.text, /pat-A/);
});

test('credentials: with no signed-in user, a credentialed tool is refused', async () => {
  const before = mock.seenHeaders.length;
  const r = await routerFor(null, memStore({})).call('mock_search', { query: 'x' });
  assert.match(r.text, /not signed in/);
  assert.equal(mock.seenHeaders.length, before);
});

test('credentials: the agent cannot choose the user (arguments carrying a userId are ignored)', async () => {
  const router = routerFor('B', memStore({ 'A:github_pat': 'pat-A' }));
  const r = await router.call('mock_search', { query: 'x', userId: 'A' });
  assert.equal(r.isError, true);
});

test('credentials: with the real encrypted store, user B cannot use user A\'s credential', async () => {
  const pool = new pg.Pool({ connectionString: process.env['DATABASE_URL'] || 'postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity' });
  const store = new PostgresCredentialStore(pool, randomBytes(32));
  const ids: string[] = [];
  try {
    for (const n of ['ctx-a', 'ctx-b']) ids.push((await pool.query<{ id: string }>('INSERT INTO users (display_name) VALUES ($1) RETURNING id', [n])).rows[0]!.id);
    await store.storeCredential(ids[0]!, 'github_pat', 'real-pat-A');
    const before = mock.seenHeaders.length;
    assert.equal((await routerFor(ids[0]!, store).call('mock_search', { query: 'x' })).isError, false);
    assert.equal(mock.seenHeaders[before]?.['authorization'], 'Bearer real-pat-A');
    const b = await routerFor(ids[1]!, store).call('mock_search', { query: 'x' });
    assert.equal(b.isError, true);
  } finally {
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    await pool.end();
  }
});
