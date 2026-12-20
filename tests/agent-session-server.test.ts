import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { MAX_BODY_BYTES, startServer, type ChatHost, type RunningServer } from '../services/agent-session/src/server.ts';
import type { ResetResult, SendResult, StopResult } from '../services/agent-session/src/session-host.ts';
import type { HistoryEntry, ServiceEvent } from '../services/agent-session/src/types.ts';

class FakeHost implements ChatHost {
  state: 'idle' | 'running' = 'idle';
  sent: string[] = [];
  stops = 0;
  resets = 0;
  entries: HistoryEntry[] = [];
  private listeners = new Set<(e: ServiceEvent) => void>();
  subscribe(l: (e: ServiceEvent) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  get listenerCount(): number {
    return this.listeners.size;
  }
  emit(e: ServiceEvent): void {
    for (const l of this.listeners) l(e);
  }
  send(text: string): SendResult {
    if (this.state === 'running') return { ok: false, reason: 'busy' };
    if (!text.trim()) return { ok: false, reason: 'empty' };
    this.sent.push(text);
    this.state = 'running';
    return { ok: true };
  }
  async stop(): Promise<StopResult> {
    this.stops++;
    if (this.state === 'running') {
      this.state = 'idle';
      return 'stopped';
    }
    return 'idle';
  }
  reset(): ResetResult {
    if (this.state === 'running') return 'busy';
    this.resets++;
    this.entries = [];
    return 'ok';
  }
  history(): HistoryEntry[] {
    return this.entries;
  }
  status: { available: boolean; message?: string } | undefined;
  toolsStatus(): { available: boolean; message?: string } | undefined {
    return this.status;
  }
}

function staticDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'chat-static-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>chat</title>');
  writeFileSync(join(dir, 'chat.css'), 'body{}');
  writeFileSync(join(dir, 'chat-core.js'), 'export {};');
  writeFileSync(join(dir, 'secret.txt'), 'TOP SECRET');
  mkdirSync(join(dir, 'sub'));
  return dir;
}

async function boot(t: TestContext): Promise<{ host: FakeHost; srv: RunningServer }> {
  const host = new FakeHost();
  const srv = await startServer({ host, staticDir: staticDir(), port: 0, heartbeatMs: 50 });
  t.after(() => srv.close());
  return { host, srv };
}

interface Raw {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** Plain http request so tests control Host/Origin/Content-Type exactly. */
function raw(srv: RunningServer, opts: { method?: string; path: string; headers?: Record<string, string>; body?: string }): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: srv.port, method: opts.method ?? 'GET', path: opts.path, headers: opts.headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const own = (srv: RunningServer): string => `127.0.0.1:${srv.port}`;
const post = (srv: RunningServer, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Raw> =>
  raw(srv, { method: 'POST', path, headers: { ...JSON_HEADERS, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

// ---------------------------------------------------------------- 2.1 API

test('listens on loopback only, on an operating-system-assigned port when asked for 0', async (t) => {
  const { srv } = await boot(t);
  assert.ok(srv.port > 0);
  const addr = srv.server.address();
  assert.ok(addr && typeof addr === 'object' && addr.address === '127.0.0.1');
  assert.equal(srv.url, `http://127.0.0.1:${srv.port}`);
});

test('send message: accepted while idle and handed to the host', async (t) => {
  const { host, srv } = await boot(t);
  const r = await post(srv, '/api/messages', { message: 'hello there' });
  assert.equal(r.status, 202);
  assert.deepEqual(JSON.parse(r.body), { ok: true });
  assert.deepEqual(host.sent, ['hello there']);
});

test('send message: busy conflict while a run is active', async (t) => {
  const { host, srv } = await boot(t);
  host.state = 'running';
  const r = await post(srv, '/api/messages', { message: 'again' });
  assert.equal(r.status, 409);
  assert.deepEqual(JSON.parse(r.body), { error: 'busy' });
  assert.deepEqual(host.sent, []);
});

test('send message: invalid JSON, wrong shape, and empty messages are client errors that start no run', async (t) => {
  const { host, srv } = await boot(t);
  assert.equal((await post(srv, '/api/messages', '{ not json')).status, 400);
  assert.equal((await post(srv, '/api/messages', { nope: 1 })).status, 400);
  assert.equal((await post(srv, '/api/messages', { message: 42 })).status, 400);
  assert.equal((await post(srv, '/api/messages', '[]')).status, 400);
  const empty = await post(srv, '/api/messages', { message: '   ' });
  assert.equal(empty.status, 400);
  assert.deepEqual(JSON.parse(empty.body), { error: 'empty-message' });
  assert.deepEqual(host.sent, []);
  assert.equal(host.state, 'idle');
});

test('send message: oversized bodies are refused', async (t) => {
  const { host, srv } = await boot(t);
  const big = JSON.stringify({ message: 'x'.repeat(MAX_BODY_BYTES + 10) });
  let status = 0;
  try {
    status = (await post(srv, '/api/messages', big)).status;
  } catch {
    status = 413; // connection dropped by the server after refusing the body
  }
  assert.equal(status, 413);
  assert.deepEqual(host.sent, []);
});

test('stop: reports whether a run was stopped', async (t) => {
  const { host, srv } = await boot(t);
  assert.deepEqual(JSON.parse((await post(srv, '/api/stop', {})).body), { stopped: false });
  host.state = 'running';
  assert.deepEqual(JSON.parse((await post(srv, '/api/stop', {})).body), { stopped: true });
  assert.equal(host.stops, 2);
});

test('reset: works while idle and is rejected while running', async (t) => {
  const { host, srv } = await boot(t);
  host.entries = [{ role: 'user', text: 'hi' }];
  assert.equal((await post(srv, '/api/reset', {})).status, 200);
  assert.deepEqual(host.entries, []);
  host.state = 'running';
  const r = await post(srv, '/api/reset', {});
  assert.equal(r.status, 409);
  assert.equal(host.resets, 1);
});

test('history: returns the conversation text and the running flag', async (t) => {
  const { host, srv } = await boot(t);
  host.entries = [{ role: 'user', text: 'q' }, { role: 'assistant', text: 'a' }];
  const r = await raw(srv, { path: '/api/history', headers: { Host: own(srv) } });
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.body), { messages: host.entries, running: false });
  host.state = 'running';
  assert.equal(JSON.parse((await raw(srv, { path: '/api/history' })).body).running, true);
});

/** Opens the event stream and yields parsed frames as they arrive. */
async function openStream(srv: RunningServer): Promise<{ next(): Promise<{ event: string; data: unknown }>; close(): void; headers: Headers }> {
  const ctrl = new AbortController();
  const res = await fetch(`${srv.url}/api/events`, { signal: ctrl.signal });
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    headers: res.headers,
    close: () => ctrl.abort(),
    async next() {
      for (;;) {
        const sep = buffer.indexOf('\n\n');
        if (sep >= 0) {
          const frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          const ev = /^event: (.+)$/m.exec(frame);
          const data = /^data: (.+)$/m.exec(frame);
          if (ev && data) return { event: ev[1]!, data: JSON.parse(data[1]!) };
          continue; // retry:/comment frames
        }
        const { value, done } = await reader.read();
        if (done) throw new Error('stream ended');
        buffer += decoder.decode(value, { stream: true });
      }
    },
  };
}

test('events: arrive on the stream in order as they happen', async (t) => {
  const { host, srv } = await boot(t);
  const s = await openStream(srv);
  t.after(() => s.close());
  assert.match(String(s.headers.get('content-type')), /text\/event-stream/);
  await new Promise((r) => setTimeout(r, 30));
  const sequence: ServiceEvent[] = [
    { type: 'run-start' },
    { type: 'text-delta', delta: 'Hi' },
    { type: 'tool-start', id: 't1', name: 'mcp__browser-control__read-page', approval: false },
    { type: 'tool-end', id: 't1', name: 'mcp__browser-control__read-page', ok: true },
    { type: 'run-end', aborted: false },
  ];
  for (const e of sequence) host.emit(e);
  for (const e of sequence) {
    const got = await s.next();
    assert.equal(got.event, e.type);
    assert.deepEqual(got.data, e);
  }
});

test('events: every connected stream receives each event, and closing a stream unsubscribes it', async (t) => {
  const { host, srv } = await boot(t);
  const a = await openStream(srv);
  const b = await openStream(srv);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(host.listenerCount, 2);
  host.emit({ type: 'text-delta', delta: 'x' });
  assert.deepEqual((await a.next()).data, { type: 'text-delta', delta: 'x' });
  assert.deepEqual((await b.next()).data, { type: 'text-delta', delta: 'x' });
  a.close();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(host.listenerCount, 1);
  b.close();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(host.listenerCount, 0);
});

test('events: a reconnecting page receives later events and can catch up from history', async (t) => {
  const { host, srv } = await boot(t);
  const first = await openStream(srv);
  await new Promise((r) => setTimeout(r, 30));
  first.close();
  await new Promise((r) => setTimeout(r, 80));
  host.entries = [{ role: 'user', text: 'before reconnect' }];
  const second = await openStream(srv);
  t.after(() => second.close());
  await new Promise((r) => setTimeout(r, 30));
  host.emit({ type: 'text-delta', delta: 'later' });
  assert.deepEqual((await second.next()).data, { type: 'text-delta', delta: 'later' });
  assert.deepEqual(JSON.parse((await raw(srv, { path: '/api/history' })).body).messages, host.entries);
});

test('unknown routes and wrong methods', async (t) => {
  const { srv } = await boot(t);
  assert.equal((await raw(srv, { path: '/nope' })).status, 404);
  assert.equal((await raw(srv, { path: '/api/nope' })).status, 404);
  assert.equal((await raw(srv, { method: 'GET', path: '/api/messages' })).status, 405);
  assert.equal((await raw(srv, { method: 'POST', path: '/api/history', headers: JSON_HEADERS, body: '{}' })).status, 405);
  assert.equal((await raw(srv, { method: 'POST', path: '/', headers: JSON_HEADERS, body: '{}' })).status, 405);
});

test('page: index and listed assets are served; unlisted files are not', async (t) => {
  const { srv } = await boot(t);
  const index = await raw(srv, { path: '/' });
  assert.equal(index.status, 200);
  assert.match(String(index.headers['content-type']), /text\/html/);
  assert.match(index.body, /<title>chat<\/title>/);
  assert.equal((await raw(srv, { path: '/chat.css' })).status, 200);
  assert.match(String((await raw(srv, { path: '/chat-core.js' })).headers['content-type']), /javascript/);
  assert.equal((await raw(srv, { path: '/chat-ui.js' })).status, 404, 'listed but not present on disk');
  assert.equal((await raw(srv, { path: '/secret.txt' })).status, 404, 'present on disk but not on the allow-list');
});

// ------------------------------------------------------------ 2.2 guards

test('guard: a foreign Host header is rejected on every kind of route', async (t) => {
  const { host, srv } = await boot(t);
  for (const bad of ['evil.example', `evil.example:${srv.port}`, 'localhost', '127.0.0.1', `127.0.0.1:${srv.port + 1}`, `192.168.1.5:${srv.port}`]) {
    const hdrs: Record<string, string> = { ...JSON_HEADERS, Host: bad };
    const r = await raw(srv, { method: 'POST', path: '/api/messages', headers: hdrs, body: '{"message":"x"}' });
    assert.equal(r.status, 403, `Host "${bad}"`);
    assert.equal((await raw(srv, { path: '/api/history', headers: { Host: bad } })).status, 403);
    assert.equal((await raw(srv, { path: '/', headers: { Host: bad } })).status, 403);
  }
  assert.deepEqual(host.sent, [], 'no run was started');
});

test('guard: loopback names with the right port are accepted', async (t) => {
  const { srv } = await boot(t);
  for (const ok of [`127.0.0.1:${srv.port}`, `localhost:${srv.port}`, `LOCALHOST:${srv.port}`]) {
    assert.equal((await raw(srv, { path: '/api/history', headers: { Host: ok } })).status, 200, ok);
  }
});

test('guard: a foreign Origin is rejected and starts no run', async (t) => {
  const { host, srv } = await boot(t);
  for (const origin of ['https://evil.example', 'http://evil.example', 'null', `http://localhost:${srv.port + 1}`, `https://127.0.0.1:${srv.port}`, `http://127.0.0.1.evil.example:${srv.port}`]) {
    const r = await post(srv, '/api/messages', { message: 'do something' }, { Origin: origin });
    assert.equal(r.status, 403, origin);
    const s = await raw(srv, { path: '/api/events', headers: { Origin: origin } });
    assert.equal(s.status, 403, `events with ${origin}`);
  }
  assert.deepEqual(host.sent, []);
});

test('guard: the service\'s own origin is accepted', async (t) => {
  const { host, srv } = await boot(t);
  const r = await post(srv, '/api/messages', { message: 'from my own page' }, { Origin: `http://127.0.0.1:${srv.port}` });
  assert.equal(r.status, 202);
  const r2 = await post(srv, '/api/stop', {}, { Origin: `http://localhost:${srv.port}` });
  assert.equal(r2.status, 200);
  assert.deepEqual(host.sent, ['from my own page']);
});

test('guard: writes need a JSON content type (a cross-site simple request cannot qualify)', async (t) => {
  const { host, srv } = await boot(t);
  for (const ct of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', '']) {
    const hdrs: Record<string, string> = {};
    if (ct) hdrs['Content-Type'] = ct;
    const r = await raw(srv, { method: 'POST', path: '/api/messages', headers: hdrs, body: '{"message":"x"}' });
    assert.equal(r.status, 415, ct || '(none)');
  }
  assert.equal((await post(srv, '/api/messages', { message: 'ok' }, { 'Content-Type': 'application/json; charset=utf-8' })).status, 202);
  assert.deepEqual(host.sent, ['ok']);
});

test('guard: no cross-origin response headers are ever sent, and preflights are not approved', async (t) => {
  const { srv } = await boot(t);
  const responses = [
    await raw(srv, { path: '/' }),
    await raw(srv, { path: '/api/history' }),
    await post(srv, '/api/messages', { message: 'x' }),
    await raw(srv, { path: '/api/history', headers: { Origin: 'https://evil.example' } }),
    await raw(srv, { method: 'OPTIONS', path: '/api/messages', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } }),
  ];
  for (const r of responses) {
    const names = Object.keys(r.headers).filter((h) => h.toLowerCase().startsWith('access-control-'));
    assert.deepEqual(names, []);
  }
  const preflight = responses.at(-1)!;
  assert.ok(preflight.status === 405 || preflight.status === 403, `preflight not approved (got ${preflight.status})`);
});

test('guard: the event stream carries no cross-origin headers either', async (t) => {
  const { srv } = await boot(t);
  const s = await openStream(srv);
  t.after(() => s.close());
  assert.equal(s.headers.get('access-control-allow-origin'), null);
});

test('page: security headers (CSP, framing, sniffing, caching) are set on the page', async (t) => {
  const { srv } = await boot(t);
  const r = await raw(srv, { path: '/' });
  const csp = String(r.headers['content-security-policy']);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.equal(r.headers['x-frame-options'], 'DENY');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['cache-control'], 'no-store');
});

test('static: path traversal attempts never read outside the allow-list', async (t) => {
  const { srv } = await boot(t);
  for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/./index.html/../secret.txt', '/chat.css/../../etc/passwd', '//etc/passwd', '/index.html%00.js']) {
    const r = await raw(srv, { path: p });
    assert.ok(![200].includes(r.status) || !r.body.includes('TOP SECRET'), p);
    assert.ok(!r.body.includes('TOP SECRET') && !r.body.includes('root:'), p);
  }
});

test('close: shuts down the server and ends open event streams', async () => {
  const host = new FakeHost();
  const srv = await startServer({ host, staticDir: staticDir(), port: 0 });
  const s = await openStream(srv);
  await new Promise((r) => setTimeout(r, 30));
  await srv.close();
  await assert.rejects(() => s.next());
  await assert.rejects(() => raw(srv, { path: '/api/history' }));
  assert.equal(host.listenerCount, 0);
});


test('event stream: a page that connects after the conversation started is told at once whether the browser tools are up', async (t) => {
  const { host, srv } = await boot(t);
  host.status = { available: false, message: 'No browser right now.' };
  const frames = await new Promise<string>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: srv.port, path: '/api/events' }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => {
        buf += c;
        if (buf.includes('event: tools-status')) { req.destroy(); resolve(buf); }
      });
    });
    req.on('error', (e) => { if ((e as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(e); });
    req.end();
  });
  assert.match(frames, /event: tools-status\ndata: \{"type":"tools-status","available":false,"message":"No browser right now."\}/);
});
