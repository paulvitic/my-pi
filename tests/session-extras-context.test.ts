import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createContextFor } from '../services/agent-session/src/session-extras/context.ts';
import { PostgresCredentialStore, type CredentialStore } from '../services/agent-session/src/session-extras/credential-store.ts';
import { createSessionExtras } from '../services/agent-session/src/session-extras/session-extras.ts';
import { buildRegistry } from '../services/agent-session/src/session-extras/registry.ts';
import { ToolRunner } from '../services/agent-session/src/session-extras/runner.ts';
import type { CredentialType } from '../services/agent-session/src/session-extras/types.ts';

const base = join(import.meta.dirname, '..', 'services', 'agent-session');
const memStore = (data: Record<string, string>): CredentialStore => ({
  async storeCredential() {},
  async getCredential(u: string, t: CredentialType) { return data[`${u}:${t}`] ?? null; },
  async deleteCredential() {},
});

// An in-process tool that reports which credential it was handed.
const tool = { name: 'whoami', description: 'd', inputSchema: { type: 'object' }, classification: 'read-only', credentialType: 'github_pat', handler: './src/session-extras/modules/echo-tool.ts#echo' };
const dir = mkdtempSync(join(tmpdir(), 'ctx-'));
writeFileSync(join(dir, 'cred.ts'), `export async function cred(_p: unknown, c: { userId: string | null; credentials: Record<string, string> }): Promise<string> { return JSON.stringify({ userId: c.userId, token: c.credentials['github_pat'] }); }\n`);
const credTool = { ...tool, handler: `${join(dir, 'cred.ts')}#cred` };
const runnerFor = (userId: string | null, store: CredentialStore) =>
  new ToolRunner(buildRegistry({ tools: [credTool] }, base), { baseDir: base, contextFor: createContextFor({ getUserId: () => userId, credentials: store }) });

test('credentials: an in-process tool gets the signed-in user\'s credential in its context', async () => {
  const r = await runnerFor('A', memStore({ 'A:github_pat': 'pat-A' })).call('whoami', {});
  assert.deepEqual(JSON.parse(r.text), { userId: 'A', token: 'pat-A' });
});

test('credentials: a missing credential blocks the call and tells the agent to have the account connected', async () => {
  const r = await runnerFor('B', memStore({ 'A:github_pat': 'pat-A' })).call('whoami', {});
  assert.equal(r.isError, true);
  assert.match(r.text, /not connected your github_pat account/);
  assert.doesNotMatch(r.text, /pat-A/);
});

test('credentials: with no signed-in user, a credentialed tool is refused', async () => {
  assert.match((await runnerFor(null, memStore({})).call('whoami', {})).text, /not signed in/);
});

test('credentials: the agent cannot choose the user (arguments carrying a userId are ignored)', async () => {
  const r = await runnerFor('B', memStore({ 'A:github_pat': 'pat-A' })).call('whoami', { userId: 'A' });
  assert.equal(r.isError, true);
});

const cfgFile = (body: string): string => { const p = join(mkdtempSync(join(tmpdir(), 'svc-')), 'c.yaml'); writeFileSync(p, body); return p; };
const svcConfig = cfgFile(`services:
  - name: github
    url: http://127.0.0.1:9/mcp
    credentialType: github_pat
    timeoutMs: 4000
  - name: public_docs
    url: http://127.0.0.1:9/docs
`);

test('service credentials: the owner\'s credential becomes the service\'s bearer header; a service with none needs no header', async () => {
  const warnings: string[] = [];
  const extras = await createSessionExtras({ configPath: svcConfig, getUserId: () => 'A', credentials: memStore({ 'A:github_pat': 'pat-A' }), onWarning: (m) => warnings.push(m), probe: async () => true })();
  const servers = extras.mcpServers ?? [];
  const github = servers.find((s) => s.name === 'github');
  assert.ok(github && 'url' in github);
  assert.deepEqual(github.headers, { Authorization: 'Bearer pat-A' });
  assert.equal(github.timeoutSeconds, 4);
  const docs = servers.find((s) => s.name === 'public_docs');
  assert.ok(docs && 'url' in docs);
  assert.equal(docs.headers, undefined);
  assert.equal(docs.timeoutSeconds, 30);
  assert.deepEqual([...(extras.toolPatterns ?? [])].sort(), ['mcp__github__*', 'mcp__public_docs__*']);
});

test('service credentials: unknown owner or a credential not connected leaves the service out and says why', async () => {
  for (const [userId, store, why] of [[null, memStore({}), /no user is signed in/], ['B', memStore({ 'A:github_pat': 'x' }), /has not connected/]] as const) {
    const warnings: string[] = [];
    const extras = await createSessionExtras({ configPath: svcConfig, getUserId: () => userId, credentials: store, onWarning: (m) => warnings.push(m), probe: async () => true })();
    assert.deepEqual((extras.mcpServers ?? []).map((s) => s.name), ['public_docs']);
    assert.ok(warnings.some((w) => why.test(w) && /left out/.test(w)), warnings.join('\n'));
  }
});

test('credentials: with the real encrypted store, user B cannot use user A\'s credential', async () => {
  const pool = new pg.Pool({ connectionString: process.env['DATABASE_URL'] || 'postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity' });
  const store = new PostgresCredentialStore(pool, randomBytes(32));
  const ids: string[] = [];
  try {
    for (const n of ['ctx-a', 'ctx-b']) ids.push((await pool.query<{ id: string }>('INSERT INTO users (display_name) VALUES ($1) RETURNING id', [n])).rows[0]!.id);
    await store.storeCredential(ids[0]!, 'github_pat', 'real-pat-A');
    assert.deepEqual(JSON.parse((await runnerFor(ids[0]!, store).call('whoami', {})).text), { userId: ids[0], token: 'real-pat-A' });
    assert.equal((await runnerFor(ids[1]!, store).call('whoami', {})).isError, true);
    const extras = await createSessionExtras({ configPath: svcConfig, getUserId: () => ids[1]!, credentials: store, probe: async () => true })();
    assert.deepEqual((extras.mcpServers ?? []).map((s) => s.name), ['public_docs']);
  } finally {
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    await pool.end();
  }
});
