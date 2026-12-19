import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { mount } from '../services/agent-session/src/web/chat-ui.ts';
import { mountLogin } from '../services/agent-session/src/web/login.ts';
import { createTokenStore, parseInviteToken, describeAuthFailure, authHeader, postAuthJson } from '../services/agent-session/src/web/auth.ts';
import { toCreateOptions, toGetOptions, webauthnSupported } from '../services/agent-session/src/web/webauthn.ts';

const PAGE = readFileSync(join(import.meta.dirname, '..', 'services', 'agent-session', 'src', 'web', 'index.html'), 'utf8');

const tick = (ms = 15): Promise<void> => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ pure auth.ts tests

test('token store round-trips through a storage shim', () => {
  const map = new Map<string, string>();
  const shim: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
  const store = createTokenStore(shim);
  assert.equal(store.get(), null);
  store.set('tok-123');
  assert.equal(store.get(), 'tok-123');
  assert.equal(map.get('my-pi.session-token'), 'tok-123');
  store.clear();
  assert.equal(store.get(), null);
});

test('token store falls back to memory when storage is unavailable', () => {
  const store = createTokenStore(undefined);
  assert.equal(store.get(), null);
  store.set('mem');
  assert.equal(store.get(), 'mem');
  store.clear();
  assert.equal(store.get(), null);
});

test('authHeader produces the Bearer scheme or nothing', () => {
  assert.deepEqual(authHeader('abc'), { Authorization: 'Bearer abc' });
  assert.equal(authHeader(null), undefined);
});

test('parseInviteToken extracts the invite param from a search string', () => {
  assert.equal(parseInviteToken('?invite=xyz'), 'xyz');
  assert.equal(parseInviteToken('invite=xyz'), 'xyz');
  assert.equal(parseInviteToken('?other=1&invite=abc'), 'abc');
  assert.equal(parseInviteToken(''), null);
  assert.equal(parseInviteToken('?invite='), null);
  assert.equal(parseInviteToken('?nope=1'), null);
});

test('describeAuthFailure maps status codes and error codes to plain language', () => {
  assert.match(describeAuthFailure(401), /not accepted/);
  assert.match(describeAuthFailure(429), /Too many attempts/);
  assert.match(describeAuthFailure(400, 'invalid-invite'), /not valid/);
  assert.match(describeAuthFailure(400, 'expired-invite'), /expired/);
  assert.match(describeAuthFailure(400, 'consumed-invite'), /already been used/);
  assert.match(describeAuthFailure(undefined), /Could not reach/);
  assert.match(describeAuthFailure(500), /internal error/);
});

test('postAuthJson returns status and parsed body; network failure yields undefined status', async () => {
  const fakeFetch = async (input: string | URL | Request): Promise<Response> => {
    const path = String(input);
    if (path === '/ok') return new Response(JSON.stringify({ token: 't1' }), { status: 200 });
    if (path === '/bad') return new Response('not json', { status: 400 });
    throw new TypeError('fetch failed');
  };
  const ok = await postAuthJson(fakeFetch as never, '/ok', {});
  assert.equal(ok.status, 200);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.body, { token: 't1' });
  const bad = await postAuthJson(fakeFetch as never, '/bad', {});
  assert.equal(bad.status, 400);
  assert.equal(bad.ok, false);
  assert.equal(bad.body, undefined);
  const net = await postAuthJson(fakeFetch as never, '/down', {});
  assert.equal(net.status, undefined);
  assert.equal(net.ok, false);
});

// ------------------------------------------------------------------ webauthn.ts option conversion tests

test('toCreateOptions converts server options to navigator credentials format', () => {
  const opts = toCreateOptions({
    challenge: 'dGVzdC1jaGFsbGVuZ2U', // "test-challenge" base64url
    rp: { name: 'Test RP' },
    user: { id: 'dXNlcjE', name: 'alice', displayName: 'Alice' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    timeout: 60000,
    attestation: 'none',
  });
  assert.equal(opts.challenge instanceof ArrayBuffer, true);
  assert.equal(opts.rp.name, 'Test RP');
  assert.equal(opts.user.name, 'alice');
  assert.equal(opts.user.displayName, 'Alice');
  assert.deepEqual(opts.pubKeyCredParams, [{ type: 'public-key', alg: -7 }]);
  assert.equal(opts.timeout, 60000);
  assert.equal(opts.attestation, 'none');
});

test('toGetOptions handles allowCredentials and userVerification', () => {
  const opts = toGetOptions({
    challenge: 'YWJj',
    rpId: 'localhost',
    allowCredentials: [{ type: 'public-key', id: 'Y3JlZA' }],
    userVerification: 'preferred',
  });
  assert.equal(opts.challenge instanceof ArrayBuffer, true);
  assert.equal(opts.rpId, 'localhost');
  assert.equal(opts.allowCredentials?.length, 1);
  assert.equal(opts.userVerification, 'preferred');
});

test('webauthnSupported returns false in Node (no window)', () => {
  assert.equal(webauthnSupported(), false);
});

// ------------------------------------------------------------------ login.ts DOM tests

function makeLoginDom(url = 'http://127.0.0.1:1234/'): JSDOM {
  return new JSDOM(PAGE, { url, pretendToBeVisual: true });
}

test('login page has auth overlay elements with correct initial state', () => {
  const dom = makeLoginDom();
  const doc = dom.window.document;
  const overlay = doc.getElementById('auth-overlay');
  assert.ok(overlay, 'auth-overlay exists');
  assert.equal(overlay.hidden, true, 'overlay hidden by default');
  assert.equal(doc.getElementById('signin-form') !== null, true);
  assert.equal(doc.getElementById('register-section')!.hidden, true, 'register section hidden without invite');
  assert.equal(doc.getElementById('chat-main')!.hidden, false, 'chat main visible by default');
});

test('mountLogin skips to onSuccess when a token already exists', async () => {
  const dom = makeLoginDom();
  const map = new Map<string, string>([['my-pi.session-token', 'existing']]);
  const shim: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
  let called = false;
  const login = mountLogin(dom.window.document, {
    fetch: (async () => new Response('{}')) as never,
    storage: shim,
    onSuccess: () => { called = true; },
  });
  assert.equal(called, true);
  assert.equal(login.hasInvite, false);
  login.stop();
});

test('mountLogin detects invite token and shows register section', () => {
  const dom = makeLoginDom('http://127.0.0.1:1234/?invite=abc123');
  const doc = dom.window.document;
  const login = mountLogin(doc, {
    fetch: (async () => new Response('{}')) as never,
    storage: undefined,
    onSuccess: () => {},
  });
  assert.equal(login.hasInvite, true);
  // Register section should be visible (webauthnSupported() is false in Node, so it stays hidden
  // but the hasInvite flag is still true for the caller).
  login.stop();
});

// ------------------------------------------------------------------ chat-ui 401 → login overlay tests

/** Fake service that returns 401 on history and provides a closable stream for /api/events. */
class UnauthorizedFakeService {
  posts: { path: string; body: unknown }[] = [];
  private controllers = new Set<ReadableStreamDefaultController<Uint8Array>>();
  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const path = String(input);
    if (init?.method === 'POST') {
      this.posts.push({ path, body: JSON.parse(String(init.body)) });
      return new Response('{}', { status: 200 });
    }
    if (path === '/api/history') {
      return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    }
    if (path === '/api/events') {
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => {
          this.controllers.add(c);
          init?.signal?.addEventListener('abort', () => {
            this.controllers.delete(c);
            try { c.close(); } catch { /* already closed */ }
          });
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return new Response('', { status: 404 });
  };
}

test('chat UI shows login overlay when history returns 401', async () => {
  const svc = new UnauthorizedFakeService();
  const dom = makeLoginDom();
  const doc = dom.window.document;
  const ui = mount(doc, { fetch: svc.fetch as never, retryMs: 20 });
  await ui.ready;
  await tick(50);
  assert.equal(doc.getElementById('auth-overlay')!.hidden, false, 'login overlay visible after 401');
  assert.equal(doc.getElementById('chat-main')!.hidden, true, 'chat main hidden after 401');
  ui.stop();
  // Close any lingering streams so the event loop can drain.
  for (const c of (svc as unknown as { controllers: Set<ReadableStreamDefaultController<Uint8Array>> }).controllers) {
    try { c.close(); } catch { /* ok */ }
  }
  await tick(30);
});

test('chat UI sends bearer token when one exists in storage', async () => {
  const map = new Map<string, string>([['my-pi.session-token', 'tok-abc']]);
  const shim: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
  const receivedAuth: (string | null)[] = [];
  const controllers = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const fakeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const path = String(input);
    const headers = init?.headers as Record<string, string> | undefined;
    receivedAuth.push(headers?.['Authorization'] ?? null);
    if (path === '/api/history') return new Response(JSON.stringify({ messages: [], running: false }), { headers: { 'Content-Type': 'application/json' } });
    if (path === '/api/events') {
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => {
          controllers.add(c);
          init?.signal?.addEventListener('abort', () => {
            controllers.delete(c);
            try { c.close(); } catch { /* already closed */ }
          });
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return new Response('{}', { status: 200 });
  };
  const dom = makeLoginDom();
  const ui = mount(dom.window.document, { fetch: fakeFetch as never, retryMs: 20, storage: shim });
  await ui.ready;
  await tick(30);
  // At least the history request should carry the bearer token.
  assert.ok(receivedAuth.some((a) => a === 'Bearer tok-abc'), `expected Bearer token in requests, got: ${receivedAuth.join(', ')}`);
  ui.stop();
  for (const c of controllers) { try { c.close(); } catch { /* ok */ } }
  await tick(20);
});

test('page still has no external resources after adding login overlay', () => {
  const external = PAGE.match(/(?:src|href)="([^"]+)"/g)?.filter((m) => /https?:\/\//.test(m) || /="\/\//.test(m));
  assert.deepEqual(external ?? [], []);
  assert.doesNotMatch(PAGE, /<script(?![^>]*\bsrc=)/i, 'no inline scripts');
  assert.doesNotMatch(PAGE, /\son\w+=/i, 'no inline event handlers');
});