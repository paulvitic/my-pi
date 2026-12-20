import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentConfigError } from '../services/agent-session/src/agent.ts';
import { ConfigError, DEFAULT_PORT, formatStartupError, loadConfig, startService } from '../services/agent-session/src/index.ts';
import type { AgentSessionLike, SessionFactory } from '../services/agent-session/src/types.ts';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'agent-index-'));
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

test('config: defaults', () => {
  const c = loadConfig({}, '/home/someone');
  assert.equal(c.port, DEFAULT_PORT);
  assert.equal(c.browserControlPort, 8765);
  assert.equal(c.stateDir, '/home/someone/.local/state/my-pi/agent-session');
  assert.equal(c.model, undefined);
  assert.equal(c.piDir, undefined);
});

test('config: environment overrides', () => {
  const c = loadConfig({
    PORT: '0', AGENT_SESSION_MODEL: 'p/m', AGENT_SESSION_STATE_DIR: '/s', AGENT_SESSION_PI_DIR: '/pi',
  });
  assert.deepEqual(c, { port: 0, browserControlPort: 8765, stateDir: '/s', model: 'p/m', piDir: '/pi' });
  assert.equal(loadConfig({ BROWSER_CONTROL_PORT: '9100' }).browserControlPort, 9100);
  assert.equal(loadConfig({ XDG_STATE_HOME: '/xdg' }, '/h').stateDir, '/xdg/my-pi/agent-session');
});

test('config: an invalid port is a clear configuration error', () => {
  for (const bad of ['abc', '-1', '70000', '1.5']) {
    assert.throws(() => loadConfig({ PORT: bad }), (e: unknown) => e instanceof ConfigError && /PORT/.test((e as Error).message), bad);
  }
  assert.throws(() => loadConfig({ BROWSER_CONTROL_PORT: '0' }), /BROWSER_CONTROL_PORT/);
  assert.throws(() => loadConfig({ BROWSER_CONTROL_PORT: 'x' }), /BROWSER_CONTROL_PORT/);
});

test('start: serves on an assigned port, creates a private state directory, and closes cleanly', async () => {
  const stateDir = join(tmp(), 'state');
  const lines: string[] = [];
  const svc = await startService({ port: 0, browserControlPort: 8765, stateDir }, { createFactory: okFactory, staticDir: staticDir(), mcpServers: [], log: (l) => lines.push(l) });
  assert.ok(svc.port > 0);
  assert.ok(existsSync(stateDir));
  assert.equal(statSync(stateDir).mode & 0o777, 0o700);
  assert.ok(lines.some((l) => l.includes(svc.url)));
  const res = await fetch(`${svc.url}/api/history`);
  assert.equal(res.status, 200);
  await svc.close();
  await assert.rejects(() => fetch(`${svc.url}/api/history`));
});

test('start: the agent is created with the service system prompt, state directory and model override', async () => {
  let seen: Record<string, unknown> = {};
  const svc = await startService(
    { port: 0, browserControlPort: 8765, stateDir: join(tmp(), 's'), model: 'p/m', piDir: '/pi' },
    { createFactory: async (o) => { seen = { ...o }; return async () => quietSession; }, staticDir: staticDir() },
  );
  await svc.close();
  assert.equal(seen['model'], 'p/m');
  assert.equal(seen['piDir'], '/pi');
  assert.equal(seen['stateDir'] !== undefined, true);
  assert.match(String(seen['systemPrompt']), /everyday tasks/);
  assert.ok(String(seen['cwd']).startsWith(tmpdir()), 'a neutral temporary working directory');
});

test('start: with no usable model it fails before binding any port, with a clear error', async () => {
  // Find a free port, release it, and show startup does not leave it bound.
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((r) => probe.close(() => r()));

  await assert.rejects(
    () => startService({ port, browserControlPort: 8765, stateDir: join(tmp(), 's') }, {
      createFactory: async () => { throw new AgentConfigError('No usable model is configured for Pi.'); },
      staticDir: staticDir(),
    }),
    (e: unknown) => e instanceof AgentConfigError,
  );
  const again = createServer();
  await new Promise<void>((resolve, reject) => { again.once('error', reject); again.listen(port, '127.0.0.1', () => resolve()); });
  await new Promise<void>((r) => again.close(() => r()));
});

test('start: a port already in use is reported and cleans up', async () => {
  const taken = createServer();
  await new Promise<void>((r) => taken.listen(0, '127.0.0.1', () => r()));
  const port = (taken.address() as { port: number }).port;
  try {
    await assert.rejects(
      () => startService({ port, browserControlPort: 8765, stateDir: join(tmp(), 's') }, { createFactory: okFactory, staticDir: staticDir() }),
      (e: unknown) => /already in use/.test(formatStartupError(e)),
    );
  } finally {
    await new Promise<void>((r) => taken.close(() => r()));
  }
});

test('startup errors are phrased for an operator', () => {
  assert.match(formatStartupError(new AgentConfigError('No usable model')), /^Cannot start: No usable model/);
  assert.match(formatStartupError(new ConfigError('PORT must be')), /^Cannot start: PORT must be/);
  assert.match(formatStartupError(new Error('boom')), /boom/);
});

test('start: no session is created until a message arrives, and the model is reported', async () => {
  let created = 0;
  const lines: string[] = [];
  const factory = Object.assign(async () => { created++; return quietSession; }, { modelName: 'llama.cpp/some-model' });
  const svc = await startService(
    { port: 0, browserControlPort: 8765, stateDir: join(tmp(), 's') },
    { createFactory: async () => factory, staticDir: staticDir(), mcpServers: [], log: (l) => lines.push(l) },
  );
  try {
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(created, 0, 'nothing is started before a user sends a message');
    assert.ok(lines.includes('Model: llama.cpp/some-model'), lines.join('\n'));
    assert.equal((await fetch(`${svc.url}/api/history`, { method: 'GET' })).status, 200);
    assert.equal(created, 0, 'reading the conversation does not start a session');
    const post = (path: string, body: unknown): Promise<Response> => fetch(`${svc.url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post('/api/messages', { message: 'hello' })).status, 202);
    await svc.host.whenIdle();
    assert.equal(created, 1, 'the first message creates the session');
    assert.equal((await post('/api/reset', {})).status, 200);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(created, 1, 'a new conversation also waits for the next message');
    assert.equal((await post('/api/messages', { message: 'again' })).status, 202);
    await svc.host.whenIdle();
    assert.equal(created, 2);
  } finally {
    await svc.close();
  }
});
