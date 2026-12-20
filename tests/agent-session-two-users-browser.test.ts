/**
 * Real Pi SDK and real browser-control child processes (no model is ever answered): with two
 * users, only one session at a time can have the browser tools; the other runs without them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionFactory } from '../services/agent-session/src/agent.ts';
import { browserControlPreflight, browserControlServer, type ServiceConfig } from '../services/agent-session/src/index.ts';
import { SessionRegistry } from '../services/agent-session/src/session-registry.ts';
import { BROWSER_TOOLS_UNAVAILABLE_NOTE, SYSTEM_PROMPT } from '../services/agent-session/src/system-prompt.ts';
import { freePort, makeHostPiDir, mkTmp, portAccepts, until } from './helpers/agent-session-env.ts';
import { join } from 'node:path';

test('two users: the first conversation has the browser tools, the second runs without them and is told; they free up when the first ends', async () => {
  const config: ServiceConfig = { port: 0, browserControlPort: await freePort(), stateDir: mkTmp('two-state-') };
  const told: string[] = [];
  const factory = await createSessionFactory({
    cwd: mkTmp('two-cwd-'), stateDir: config.stateDir, piDir: makeHostPiDir(join(mkTmp('two-m-'), 'm')), systemPrompt: SYSTEM_PROMPT,
    mcpServers: [browserControlServer(config)], toolsUnavailableNote: BROWSER_TOOLS_UNAVAILABLE_NOTE,
    preflight: browserControlPreflight(config), toolsTimeoutMs: 15_000, onToolsUnavailable: (m) => told.push(m),
  });
  const registry = new SessionRegistry({ factory });
  const alice = registry.getOrCreate('alice', 'Alice');
  const bob = registry.getOrCreate('bob', 'Bob');
  try {
    assert.equal(alice.send('hello').ok, true);
    await alice.whenIdle();
    assert.deepEqual(alice.toolsStatus(), { available: true });
    assert.equal(await portAccepts(config.browserControlPort), true, "alice's browser-control server is running");

    assert.equal(bob.send('hello').ok, true);
    await bob.whenIdle();
    assert.equal(bob.toolsStatus()?.available, false);
    assert.match(bob.toolsStatus()?.message ?? '', /another browser-control program is already running/);
    assert.ok(told.some((m) => new RegExp(`port ${config.browserControlPort} is already in use`).test(m)), told.join('\n'));
    assert.deepEqual(alice.toolsStatus(), { available: true }, "alice keeps her tools");

    // Alice starts a new conversation: her server stops, so the next conversation that starts can have the tools.
    assert.equal(alice.reset(), 'ok');
    await until(async () => !(await portAccepts(config.browserControlPort)), 15_000);
    assert.equal(bob.reset(), 'ok');
    assert.equal(bob.send('again').ok, true);
    await bob.whenIdle();
    assert.deepEqual(bob.toolsStatus(), { available: true });
  } finally {
    await registry.disposeAll();
  }
});
