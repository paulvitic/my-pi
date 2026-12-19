/**
 * Auth middleware + auth routes integration tests (task group 4).
 *
 * Verifies:
 *  - identity disabled => passthrough, no 401s (regression guard)
 *  - identity enabled  => missing/invalid bearer tokens get 401 on protected routes
 *  - valid bearer token => request proceeds
 *  - /api/auth/challenge mints challenges for register and authenticate modes
 *  - /api/auth/register rejects bad invites, accepts valid flow shape
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, type RunningServer } from '../services/agent-session/src/server.ts';
import { createAuthRoutes } from '../services/agent-session/src/auth-routes.ts';
import { InMemoryDatabaseAdapter, mintInvite } from '../packages/identity/src/index.ts';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const STATIC_DIR = new URL('../services/agent-session/src/web', import.meta.url).pathname;

import type { SendResult, StopResult, ResetResult } from '../services/agent-session/src/session-host.ts';
import type { HistoryEntry, ServiceEvent } from '../services/agent-session/src/types.ts';

class FakeHost {
  readonly state: 'idle' | 'running' = 'idle';
  private running = false;
  lastUserId?: string;
  private listeners = new Set<(e: ServiceEvent) => void>();
  send(_text: string, userId?: string): SendResult {
    if (this.running) return { ok: false, reason: 'busy' };
    this.lastUserId = userId;
    this.running = true;
    setTimeout(() => { this.running = false; }, 10);
    return { ok: true };
  }
  subscribe(listener: (event: ServiceEvent) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  async stop(): Promise<StopResult> { return 'stopped'; }
  reset(): ResetResult { return 'ok'; }
  history(): HistoryEntry[] { return []; }
}

async function boot(authEnabled: boolean, adapter?: InMemoryDatabaseAdapter): Promise<RunningServer> {
  const host = new FakeHost();
  const authRoutes = createAuthRoutes({
    adapter: adapter ?? new InMemoryDatabaseAdapter(),
    rpName: 'My Pi Test',
    rpID: 'localhost',
    origin: 'http://localhost:0',
  });
  return startServer({
    host,
    staticDir: STATIC_DIR,
    port: 0,
    auth: authEnabled ? { enabled: true, adapter } : { enabled: false },
    authRoutes,
  });
}

async function post(url: string, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

async function get(url: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url, { headers });
}

// ---------------------------------------------------------------------------
// Tests: identity disabled (regression guard)
// ---------------------------------------------------------------------------

test('identity disabled: /api/messages works without auth header', async () => {
  const srv = await boot(false);
  try {
    const res = await post(`${srv.url}/api/messages`, { message: 'hello' });
    assert.equal(res.status, 202);
  } finally {
    await srv.close();
  }
});

test('identity disabled: /api/auth/* returns 404', async () => {
  const srv = await boot(false);
  try {
    const res = await post(`${srv.url}/api/auth/challenge`, { mode: 'register' });
    assert.equal(res.status, 404);
  } finally {
    await srv.close();
  }
});

// ---------------------------------------------------------------------------
// Tests: identity enabled — protected routes require bearer
// ---------------------------------------------------------------------------

test('identity enabled: /api/messages without token returns 401', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/messages`, { message: 'hello' });
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error, 'unauthorized');
  } finally {
    await srv.close();
  }
});

test('identity enabled: /api/history without token returns 401', async () => {
  const srv = await boot(true);
  try {
    const res = await get(`${srv.url}/api/history`);
    assert.equal(res.status, 401);
  } finally {
    await srv.close();
  }
});

test('identity enabled: /api/events without token returns 401', async () => {
  const srv = await boot(true);
  try {
    const res = await get(`${srv.url}/api/events`);
    assert.equal(res.status, 401);
  } finally {
    await srv.close();
  }
});

test('identity enabled: /api/stop without token returns 401', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/stop`, {});
    assert.equal(res.status, 401);
  } finally {
    await srv.close();
  }
});

test('identity enabled: /api/reset without token returns 401', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/reset`, {});
    assert.equal(res.status, 401);
  } finally {
    await srv.close();
  }
});

test('identity enabled: invalid bearer token returns 401', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/messages`, { message: 'hi' }, { Authorization: 'Bearer garbage-token' });
    assert.equal(res.status, 401);
  } finally {
    await srv.close();
  }
});

test('identity enabled: valid bearer token allows /api/messages', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const user = await adapter.createUser('alice');
  const token = await adapter.createSession(user.id);

  const srv = await boot(true, adapter);
  try {
    const res = await post(`${srv.url}/api/messages`, { message: 'hello' }, { Authorization: `Bearer ${token}` });
    assert.equal(res.status, 202);
  } finally {
    await srv.close();
  }
});

// ---------------------------------------------------------------------------
// Tests: /api/auth/challenge
// ---------------------------------------------------------------------------

test('challenge: register mode returns options + challengeId', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/auth/challenge`, { mode: 'register' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.mode, 'register');
    assert.ok(typeof body.challengeId === 'string' && body.challengeId.length > 0);
    assert.ok(body.options);
    assert.ok(body.options.challenge);
  } finally {
    await srv.close();
  }
});

test('challenge: authenticate mode returns options + challengeId', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/auth/challenge`, { mode: 'authenticate' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.mode, 'authenticate');
    assert.ok(typeof body.challengeId === 'string');
  } finally {
    await srv.close();
  }
});

test('challenge: missing mode returns 400', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/auth/challenge`, {});
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'mode-required');
  } finally {
    await srv.close();
  }
});

test('challenge: wrong method returns 405', async () => {
  const srv = await boot(true);
  try {
    const res = await get(`${srv.url}/api/auth/challenge`);
    assert.equal(res.status, 405);
  } finally {
    await srv.close();
  }
});

// ---------------------------------------------------------------------------
// Tests: /api/auth/register
// ---------------------------------------------------------------------------

test('register: missing fields returns 400', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/auth/register`, {});
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'missing-fields');
  } finally {
    await srv.close();
  }
});

test('register: invalid invite returns 400', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/auth/register`, {
      challengeId: 'fake',
      inviteToken: 'not-a-real-token',
      displayName: 'Alice',
      response: {},
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.ok(body.error === 'invalid-invite' || body.error === 'expired-invite' || body.error === 'consumed-invite');
  } finally {
    await srv.close();
  }
});

test('register: display name too long returns 400', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/auth/register`, {
      challengeId: 'fake',
      inviteToken: 'fake',
      displayName: 'x'.repeat(101),
      response: {},
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'display-name-too-long');
  } finally {
    await srv.close();
  }
});

// ---------------------------------------------------------------------------
// Tests: /api/auth/login
// ---------------------------------------------------------------------------

test('login: missing fields returns 400', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/auth/login`, {});
    assert.equal(res.status, 400);
  } finally {
    await srv.close();
  }
});

test('login: invalid challenge returns 400', async () => {
  const srv = await boot(true);
  try {
    const res = await post(`${srv.url}/api/auth/login`, {
      challengeId: 'nonexistent',
      response: { id: 'x', rawId: 'x', response: {}, type: 'public-key' },
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'invalid-challenge');
  } finally {
    await srv.close();
  }
});

// ---------------------------------------------------------------------------
// Test: static assets still work with identity enabled
// ---------------------------------------------------------------------------

test('identity enabled: static page loads without auth', async () => {
  const srv = await boot(true);
  try {
    const res = await get(`${srv.url}/`);
    // Static files are served before the /api/ check; should not require auth.
    assert.ok(res.status === 200 || res.status === 404); // 404 if no index.html in test dir
  } finally {
    await srv.close();
  }
});

// ---------------------------------------------------------------------------
// Test: invite mint + full register flow shape (integration)
// ---------------------------------------------------------------------------

test('register: valid invite with missing WebAuthn response fails gracefully', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const token = await mintInvite(adapter, new Date(Date.now() + 86_400_000), 'test invite');

  const srv = await boot(true, adapter);
  try {
    // First get a challenge
    const challengeRes = await post(`${srv.url}/api/auth/challenge`, { mode: 'register' });
    const challengeBody = await challengeRes.json();

    // Try to register with valid invite but fake WebAuthn response
    const res = await post(`${srv.url}/api/auth/register`, {
      challengeId: challengeBody.challengeId,
      inviteToken: token,
      displayName: 'Alice',
      response: { id: 'fake', rawId: 'fake', response: {}, type: 'public-key', clientExtensionResults: {} },
    });
    // Should fail at WebAuthn verification, not at invite validation
    assert.ok(res.status === 400 || res.status === 500);
  } finally {
    await srv.close();
  }
});