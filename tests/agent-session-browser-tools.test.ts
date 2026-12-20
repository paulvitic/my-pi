/**
 * Real Pi SDK + real browser-control child process (no model is ever called).
 * Proves the session's tool set, isolation from the host's Pi setup, pairing-code visibility,
 * failure handling, and shutdown.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadSdk, createSessionFactory, type AgentSdk } from '../services/agent-session/src/agent.ts';
import { BROWSER_CONTROL_ENTRY, browserControlServer, startService, type ServiceConfig } from '../services/agent-session/src/index.ts';
import { SYSTEM_PROMPT } from '../services/agent-session/src/system-prompt.ts';
import type { AgentSessionLike } from '../services/agent-session/src/types.ts';
import { BROWSER_TOOL_NAMES, freePort, makeHostPiDir, mkTmp, occupy, portAccepts, until } from './helpers/agent-session-env.ts';

interface Env {
  config: ServiceConfig;
  piDir: string;
  cwd: string;
  marker: string;
}
async function env(): Promise<Env> {
  const marker = join(mkTmp('marker-'), 'host-mcp-started');
  const cwd = mkTmp('neutral-cwd-');
  return {
    piDir: makeHostPiDir(marker),
    cwd,
    marker,
    config: { port: 0, browserControlPort: await freePort(), stateDir: mkTmp('svc-state-') },
  };
}

/** The real SDK, with the underlying session captured so tests can look inside. */
async function spiedSdk(): Promise<{ sdk: AgentSdk; captured: () => Record<string, unknown> & { getActiveToolNames(): string[]; systemPrompt: string } }> {
  const real = await loadSdk();
  let session: unknown;
  const sdk: AgentSdk = {
    ...real,
    createAgentSession: async (o) => {
      const r = await real.createAgentSession(o);
      session = r.session;
      return r;
    },
  };
  return { sdk, captured: () => session as ReturnType<Awaited<ReturnType<typeof spiedSdk>>['captured']> };
}

test('the session has exactly the browser-control tools, and none of the host\'s Pi setup', async () => {
  const e = await env();
  const { sdk, captured } = await spiedSdk();
  const make = await createSessionFactory(
    { cwd: e.cwd, stateDir: e.config.stateDir, piDir: e.piDir, systemPrompt: SYSTEM_PROMPT, mcpServers: [browserControlServer(e.config)] },
    sdk,
  );
  const session: AgentSessionLike = await make();
  try {
    const names = captured().getActiveToolNames().sort();
    assert.deepEqual(names, BROWSER_TOOL_NAMES);
    for (const forbidden of ['bash', 'read', 'write', 'edit', 'grep', 'find', 'ls', 'codemode', 'tool_search']) {
      assert.ok(!names.includes(forbidden), forbidden);
    }
    assert.equal(session.warning, undefined);

    // Instructions are the service's own; host/cwd decoys are absent.
    const prompt = captured().systemPrompt;
    assert.ok(prompt.includes('friendly assistant that helps people with everyday tasks'));
    assert.ok(!prompt.includes('DECOY-HOST-INSTRUCTIONS'));
    assert.ok(!prompt.includes('DECOY-SKILL'));

    // The host's mcp.json server was never started (give it time to misbehave).
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(existsSync(e.marker), false, 'host MCP server must not start');
  } finally {
    session.dispose();
  }
});

test('the browser-control child writes its pairing code to the service-owned private location', async () => {
  const e = await env();
  const make = await createSessionFactory(
    { cwd: e.cwd, stateDir: e.config.stateDir, piDir: e.piDir, systemPrompt: SYSTEM_PROMPT, mcpServers: [browserControlServer(e.config)] },
    await loadSdk(),
  );
  const session = await make();
  try {
    const file = join(e.config.stateDir, 'pairing-code');
    await until(() => existsSync(file));
    assert.match(readFileSync(file, 'utf8').trim(), /^[0-9a-f]{8}$/);
  } finally {
    session.dispose();
  }
});

test('definition: the child is the repository\'s browser-control server on the configured port', async () => {
  const e = await env();
  const def = browserControlServer(e.config);
  assert.equal(def.name, 'browser-control');
  assert.equal(def.command, process.execPath);
  assert.deepEqual(def.args, [BROWSER_CONTROL_ENTRY]);
  assert.ok(existsSync(BROWSER_CONTROL_ENTRY));
  assert.equal(def.env?.['PORT'], String(e.config.browserControlPort));
  assert.equal(def.env?.['PAIRING_CODE_FILE'], join(e.config.stateDir, 'pairing-code'));
});

test('the pairing code appears on the service console (after the first message) but in no HTTP response', async () => {
  const e = await env();
  const lines: string[] = [];
  const svc = await startService(e.config, { staticDir: mkTmp('static-'), log: (l) => lines.push(l) });
  try {
    // The browser tools start with the conversation's first message (the model is unreachable, which is fine).
    const res = await fetch(`${svc.url}/api/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'hello' }) });
    assert.equal(res.status, 202);
    await until(() => lines.some((l) => l.includes('pairing code:')), 20_000);
    const code = /pairing code: ([0-9a-f]{8})/.exec(lines.join('\n'))![1]!;
    await svc.host.whenIdle();

    const bodies = [
      await (await fetch(`${svc.url}/api/history`)).text(),
      await (await fetch(`${svc.url}/`)).text().catch(() => ''),
    ];
    const stream = await fetch(`${svc.url}/api/events`);
    const reader = stream.body!.getReader();
    const first = await Promise.race([reader.read(), new Promise<{ value: undefined }>((r) => setTimeout(() => r({ value: undefined }), 300))]);
    bodies.push(first.value ? new TextDecoder().decode(first.value) : '');
    await reader.cancel();
    for (const b of bodies) assert.ok(!b.includes(code), 'the pairing code must never be served');
    for (const m of svc.host.history()) assert.ok(!m.text.includes(code));
  } finally {
    await svc.close();
  }
});

// ------------------------------------------------------------------ 4.2

const postJson = (url: string, path: string, body: unknown): Promise<Response> =>
  fetch(`${url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('if the browser-control server cannot start, the service says so and plain conversation still works', async () => {
  const e = await env();
  const blocker = await occupy(e.config.browserControlPort); // the extension port is taken, as by a running Pi session
  const lines: string[] = [];
  const svc = await startService(e.config, { staticDir: mkTmp('static-'), toolsTimeoutMs: 2500, log: (l) => lines.push(l) });
  const events: string[] = [];
  svc.host.subscribe((ev) => events.push(ev.type === 'error' ? `error:${ev.message}` : ev.type));
  try {
    // The conversation (and so the browser tools) start with the first message; the operator is told, naming the port.
    assert.equal((await postJson(svc.url, '/api/messages', { message: 'hello' })).status, 202);
    await until(() => lines.some((l) => l.startsWith('Warning:') && new RegExp(`port ${e.config.browserControlPort} is already in use`).test(l)), 10_000);
    assert.deepEqual(svc.host.toolsStatus()?.available, false);
    assert.match(svc.host.toolsStatus()?.message ?? '', /another browser-control program is already running/);
    // A page that connects later learns it at once from the event stream replay.
    await svc.host.whenIdle();
    assert.ok(!events.some((x) => x.startsWith('error:The browser tools')), 'no duplicate error on the first message: the status already said it');
    // The conversation itself ran (the unreachable fake model produced its own, separate, error).
    assert.ok(events.includes('run-start') && events.includes('run-end'));
    assert.equal(svc.host.state, 'idle');
    assert.equal((await fetch(`${svc.url}/api/history`)).status, 200, 'service still up');
  } finally {
    await svc.close();
    await new Promise<void>((r) => blocker.close(() => r()));
  }
});

test('stopping the service stops the browser-control child (its port is released)', async () => {
  const e = await env();
  const lines: string[] = [];
  const svc = await startService(e.config, { staticDir: mkTmp('static-'), log: (l) => lines.push(l) });
  assert.equal(await portAccepts(e.config.browserControlPort), false, 'nothing listens before the first message');
  assert.equal((await postJson(svc.url, '/api/messages', { message: 'hello' })).status, 202);
  await until(() => lines.some((l) => l.includes('pairing code:')), 20_000);
  assert.equal(await portAccepts(e.config.browserControlPort), true, 'child is listening while the service runs');
  await svc.close();
  await until(async () => !(await portAccepts(e.config.browserControlPort)), 10_000);
  assert.equal(existsSync(join(e.config.stateDir, 'pairing-code')), false, 'pairing code file removed');
});

test('a new conversation restarts the browser tools cleanly (the extension port is free again in time)', async () => {
  const e = await env();
  const lines: string[] = [];
  const svc = await startService(e.config, { staticDir: mkTmp('static-'), toolsTimeoutMs: 15_000, log: (l) => lines.push(l) });
  try {
    assert.equal((await postJson(svc.url, '/api/messages', { message: 'hello' })).status, 202);
    await until(() => lines.filter((l) => l.includes('pairing code:')).length >= 1, 20_000);
    await svc.host.whenIdle();
    assert.equal((await postJson(svc.url, '/api/reset', {})).status, 200);
    // The old server stops with the old conversation; the next message starts a new one with a fresh code.
    assert.equal((await postJson(svc.url, '/api/messages', { message: 'again' })).status, 202);
    await until(() => lines.filter((l) => l.includes('pairing code:')).length >= 2, 20_000);
    const codes = [...lines.join('\n').matchAll(/pairing code: ([0-9a-f]{8})/g)].map((m) => m[1]);
    assert.notEqual(codes[0], codes[1], 'each conversation gets a new code (known limitation)');
    assert.ok(!lines.some((l) => l.startsWith('Warning:')), `unexpected warning:\n${lines.join('\n')}`);
  } finally {
    await svc.close();
  }
});
