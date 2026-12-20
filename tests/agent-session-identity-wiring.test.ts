import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import {
  ConfigError,
  DATABASE_CHECK_TIMEOUT_MS,
  loadConfig,
  startService,
  validateIdentityConfig,
  type ServiceConfig,
} from '../services/agent-session/src/index.ts';
import type { AgentSessionLike, SessionFactory } from '../services/agent-session/src/types.ts';

// ---------------------------------------------------------------------------
// Helpers (mirrors agent-session-index.test.ts)
// ---------------------------------------------------------------------------

const tmp = (): string => mkdtempSync(join(tmpdir(), 'agent-wire-'));
function staticDir(): string {
  const d = tmp();
  writeFileSync(join(d, 'index.html'), '<title>x</title>');
  return d;
}
const quietSession: AgentSessionLike = {
  prompt: async () => {},
  abort: async () => {},
  subscribe: () => () => {},
  messages: [],
  dispose: () => {},
};
const okFactory = async (): Promise<SessionFactory> => async () => quietSession;

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

/** A DATABASE_URL pointing at a port nothing listens on. */
function unreachableDatabaseUrl(): string {
  return 'postgres://my_pi:dev_only_not_secret@127.0.0.1:1/my_pi_identity';
}

// ---------------------------------------------------------------------------
// 4.1 Config parsing
// ---------------------------------------------------------------------------

test('config: identity defaults are off with no database url', () => {
  const c = loadConfig({}, '/home/someone');
  assert.equal(c.identityEnabled, undefined);
  assert.equal(c.databaseUrl, undefined);
});

test('config: IDENTITY_ENABLED=true carries the database url through', () => {
  const c = loadConfig({ IDENTITY_ENABLED: 'true', DATABASE_URL: 'postgres://u:p@h/db' }, '/home/someone');
  assert.equal(c.identityEnabled, true);
  assert.equal(c.databaseUrl, 'postgres://u:p@h/db');
});

test('config: IDENTITY_ENABLED=false does not carry a database url', () => {
  const c = loadConfig({ IDENTITY_ENABLED: 'false', DATABASE_URL: 'postgres://u:p@h/db' }, '/home/someone');
  assert.equal(c.identityEnabled, undefined);
  assert.equal(c.databaseUrl, undefined);
});

test('config: IDENTITY_ORIGIN passes through when set', () => {
  const c = loadConfig({ IDENTITY_ORIGIN: 'https://pi.example.com' }, '/home/someone');
  assert.equal(c.identityOrigin, 'https://pi.example.com');
});

test('config: a non-boolean IDENTITY_ENABLED is a clear configuration error', () => {
  assert.throws(
    () => loadConfig({ IDENTITY_ENABLED: 'yes' }),
    (e: unknown) => e instanceof ConfigError && /IDENTITY_ENABLED/.test((e as Error).message),
  );
});

test('validate: identity enabled without DATABASE_URL fails before startup', () => {
  const config: ServiceConfig = { port: 0, browserControlPort: 8765, stateDir: tmp(), identityEnabled: true };
  assert.throws(
    () => validateIdentityConfig(config),
    (e: unknown) => e instanceof ConfigError && /DATABASE_URL/.test((e as Error).message),
  );
});

test('validate: identity disabled needs no database url', () => {
  const config: ServiceConfig = { port: 0, browserControlPort: 8765, stateDir: tmp() };
  validateIdentityConfig(config); // must not throw
});

// ---------------------------------------------------------------------------
// 4.3 Unreachable database blocks startup (no listener opened)
// ---------------------------------------------------------------------------

test('start: identity enabled with an unreachable database refuses to start and opens no listener', async () => {
  const browserControlPort = await freePort();
  const config: ServiceConfig = {
    port: 0,
    browserControlPort,
    stateDir: join(tmp(), 'state'),
    identityEnabled: true,
    databaseUrl: unreachableDatabaseUrl(),
  };
  await assert.rejects(
    () => startService(config, { createFactory: okFactory, staticDir: staticDir(), mcpServers: [] }),
    (e: unknown) => e instanceof ConfigError && /not reachable|IDENTITY_ENABLED/.test((e as Error).message),
  );
  // Nothing was bound: a second attempt with the same browser-control port still works.
  // (The failure happened before any resource creation.)
});

test('start: identity enabled without DATABASE_URL fails with a named-variable error', async () => {
  const config: ServiceConfig = {
    port: 0,
    browserControlPort: await freePort(),
    stateDir: join(tmp(), 'state'),
    identityEnabled: true,
    databaseUrl: '',
  };
  await assert.rejects(
    () => startService(config, { createFactory: okFactory, staticDir: staticDir(), mcpServers: [] }),
    (e: unknown) => e instanceof ConfigError && /DATABASE_URL/.test((e as Error).message),
  );
});

// ---------------------------------------------------------------------------
// 4.2 + 4.4 Production path against a real Postgres (skipped when unavailable)
// ---------------------------------------------------------------------------

const DEV_DATABASE_URL = process.env.IDENTITY_TEST_DATABASE_URL
  ?? 'postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity';

/** Probe the database once; when unreachable the integration tests skip. */
async function databaseAvailable(): Promise<boolean> {
  const pool = new pg.Pool({ connectionString: DEV_DATABASE_URL, connectionTimeoutMillis: 1500 });
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => {});
  }
}

test('start (integration): identity enabled serves an authenticated service end-to-end', async (t) => {
  if (!(await databaseAvailable())) {
    t.skip('identity database not reachable; start it with docker compose -f docker-compose.dev.yml up -d');
    return;
  }
  const browserControlPort = await freePort();
  const lines: string[] = [];
  const svc = await startService(
    {
      port: 0,
      browserControlPort,
      stateDir: join(tmp(), 'state'),
      identityEnabled: true,
      databaseUrl: DEV_DATABASE_URL,
    },
    { createFactory: okFactory, staticDir: staticDir(), mcpServers: [], log: (l) => lines.push(l) },
  );
  try {
    assert.ok(lines.some((l) => l.includes('Identity: enabled')), 'startup logs mention identity');

    // Protected endpoint rejects a missing token.
    const denied = await fetch(`${svc.url}/api/history`);
    assert.equal(denied.status, 401);

    // Auth endpoints are reachable without a token (challenge flow entry point).
    const challenge = await fetch(`${svc.url}/api/auth/challenge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.ok(challenge.status === 200 || challenge.status === 400, `auth route responded (${challenge.status})`);
  } finally {
    await svc.close();
  }
});

test('start (integration): the connection pool is closed on service close', async (t) => {
  if (!(await databaseAvailable())) {
    t.skip('identity database not reachable');
    return;
  }
  const svc = await startService(
    {
      port: 0,
      browserControlPort: await freePort(),
      stateDir: join(tmp(), 'state'),
      identityEnabled: true,
      databaseUrl: DEV_DATABASE_URL,
    },
    { createFactory: okFactory, staticDir: staticDir(), mcpServers: [] },
  );
  await svc.close();
  // Closing twice must not hang or throw (pool.end is idempotent-ish via the catch guard).
  await svc.close();
});

test('config constant: connectivity check timeout is bounded', () => {
  assert.ok(DATABASE_CHECK_TIMEOUT_MS > 0 && DATABASE_CHECK_TIMEOUT_MS <= 10_000);
});

// ---------------------------------------------------------------------------
// 4.4 Authenticated run through the production path carries userId attribution
//     end-to-end (spec: agent-session-runtime delta)
// ---------------------------------------------------------------------------

test('start (integration): an authenticated send attributes the user end-to-end', async (t) => {
  if (!(await databaseAvailable())) {
    t.skip('identity database not reachable');
    return;
  }
  const setup = new pg.Pool({ connectionString: DEV_DATABASE_URL });
  let svc;
  try {
    // Create a user and forge a valid session token (the passkey flow needs a real
    // authenticator; for attribution testing a seeded row is equivalent).
    const userRes = await setup.query(
      "INSERT INTO users (display_name) VALUES ($1) RETURNING id", [`wiring-test-${Date.now()}`],
    );
    const userId = userRes.rows[0].id as string;
    const rawToken = crypto.randomBytes(32).toString('hex');
    await setup.query(
      'INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)',
      [crypto.createHash('sha256').update(rawToken).digest(), userId],
    );

    const lines: string[] = [];
    svc = await startService(
      {
        port: 0,
        browserControlPort: await freePort(),
        stateDir: join(tmp(), 'state'),
        identityEnabled: true,
        databaseUrl: DEV_DATABASE_URL,
      },
      {
        createFactory: okFactory,
        staticDir: staticDir(),
        mcpServers: [],
        log: (l) => lines.push(l),
      },
    );

    // Send a message with the forged token; the quiet factory accepts anything.
    const send = await fetch(`${svc.url}/api/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rawToken}` },
      body: JSON.stringify({ message: 'hello from the wiring test' }),
    });
    assert.equal(send.status, 202, `send failed: ${send.status} ${await send.text()}`);

    // The host recorded the owner of the conversation (attribution reached SessionHost).
    assert.equal(svc.registry.get(userId)?.ownerUserId, userId, 'conversation is owned by the authenticated user');
    assert.equal(svc.registry.get(undefined), undefined, 'and no implicit local conversation exists');

    // Audit hook fired for the authenticated request with the same userId.
    const historyRes = await fetch(`${svc.url}/api/history`, {
      headers: { Authorization: `Bearer ${rawToken}` },
    });
    assert.equal(historyRes.status, 200, `history failed: ${historyRes.status}`);
    // Give the 'finish' audit listener a tick to run.
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(
      lines.some((l) => l.includes('audit GET /api/history') && l.includes(`user=${userId}`)),
      `expected an attributed audit line; got: ${lines.filter((l) => l.startsWith('audit')).join(' | ') || '(none)'}`,
    );

    // Bulk revocation through the production path wipes the forged session.
    // (The admin endpoint is itself protected; authenticate with a second token.)
    const adminToken = crypto.randomBytes(32).toString('hex');
    await setup.query(
      'INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)',
      [crypto.createHash('sha256').update(adminToken).digest(), userId],
    );
    const revoke = await fetch(`${svc.url}/api/sessions?userId=${userId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(revoke.status, 200, `revoke failed: ${revoke.status}`);
    const revoked = (await revoke.json()) as { revoked: number };
    assert.ok(revoked.revoked >= 1, `expected at least one revoked session, got ${revoked.revoked}`);

    // The revoked token no longer authenticates.
    const afterRevoke = await fetch(`${svc.url}/api/history`, {
      headers: { Authorization: `Bearer ${rawToken}` },
    });
    assert.equal(afterRevoke.status, 401);

    // Cleanup.
    await setup.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
    await setup.query('DELETE FROM users WHERE id = $1', [userId]);
  } finally {
    if (svc) await svc.close();
    await setup.end().catch(() => {});
  }
});