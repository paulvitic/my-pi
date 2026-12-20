/** Session extras in a real Pi SDK session (no model call) and in service startup. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSessionFactory, loadSdk, type AgentOptions, type AgentSdk } from '../services/agent-session/src/agent.ts';
import { loadConfig, startService, type ServiceConfig } from '../services/agent-session/src/index.ts';
import { ApprovalBroker } from '../services/agent-session/src/session-extras/approval-broker.ts';
import { createSessionExtras } from '../services/agent-session/src/session-extras/session-extras.ts';
import { SYSTEM_PROMPT } from '../services/agent-session/src/system-prompt.ts';
import { makeHostPiDir, mkTmp } from './helpers/agent-session-env.ts';

const echoModule = join(import.meta.dirname, '..', 'services', 'agent-session', 'src', 'session-extras', 'modules', 'echo-tool.ts');

function writeConfig(body: string): string {
  const path = join(mkTmp('gw-int-'), 'c.yaml');
  writeFileSync(path, body);
  return path;
}
const echoConfig = () => writeConfig(`tools:
  - name: echo
    description: Echo a message
    inputSchema: { type: object, properties: { message: { type: string } }, required: [message] }
    classification: read-only
    handler: "${echoModule}#echo"
  - name: make_thing
    description: Make a thing
    inputSchema: { type: object, properties: { name: { type: string } } }
    classification: mutation-gated
    approval: { description: "Make {name}", timeoutMs: 2000 }
    handler: "${echoModule}#echo"
`);

async function spiedSdk(): Promise<{ sdk: AgentSdk; captured: () => any }> {
  const real = await loadSdk();
  let session: unknown;
  return {
    sdk: { ...real, createAgentSession: async (o) => { const r = await real.createAgentSession(o); session = r.session; return r; } },
    captured: () => session,
  };
}

async function session(options: Partial<AgentOptions>) {
  const { sdk, captured } = await spiedSdk();
  const make = await createSessionFactory(
    { cwd: mkTmp('gw-cwd-'), stateDir: mkTmp('gw-state-'), piDir: makeHostPiDir(join(mkTmp('gw-m-'), 'm')), systemPrompt: SYSTEM_PROMPT, ...options },
    sdk,
  );
  const s = await make();
  return { s, sdk: captured() };
}

test('session extras in a real session: in-process tools are registered as local__<tool> and run with the owner as user', async () => {
  const loaded: string[][] = [];
  const extras = createSessionExtras({ configPath: echoConfig(), getUserId: () => 'owner-1', onLoaded: (n) => loaded.push([...n]) });
  const { s, sdk } = await session({ sessionExtras: extras });
  try {
    assert.deepEqual(sdk.getActiveToolNames().sort(), ['local__echo', 'local__make_thing']);
    assert.deepEqual(loaded, [['local__echo', 'local__make_thing']]);
    for (const t of ['bash', 'read', 'write', 'edit']) assert.ok(!sdk.getActiveToolNames().includes(t));
    const res = await sdk.getToolDefinition('local__echo').execute('c1', { message: 'hi' });
    assert.deepEqual(JSON.parse(res.content[0].text), { echoed: 'hi', userId: 'owner-1', length: 2 });
  } finally { await s.dispose(); }
});

test('session extras: an invalid configuration adds nothing and reports why; the session still works', async () => {
  const errors: string[] = [];
  const { s, sdk } = await session({ sessionExtras: createSessionExtras({ configPath: writeConfig('tools: [{ name: Bad }]\n'), getUserId: () => null, onError: (m) => errors.push(m) }) });
  try {
    assert.deepEqual(sdk.getActiveToolNames(), []);
    assert.equal(errors.length, 1);
    assert.match(errors[0]!, /lower_snake_case/);
  } finally { await s.dispose(); }
});

test('session extras: a failure preparing the extras leaves the conversation working, and says so', async () => {
  const notes: string[] = [];
  const { s, sdk } = await session({ sessionExtras: async () => { throw new Error('boom'); }, onToolsUnavailable: (m) => notes.push(m) });
  try {
    assert.deepEqual(sdk.getActiveToolNames(), []);
    assert.match(notes.join(), /extra tools.*boom/);
  } finally { await s.dispose(); }
});

test('session extras: configuration is re-read when a new conversation starts', async () => {
  const path = writeConfig('tools: []\n');
  const { sdk: spied, captured } = await spiedSdk();
  const make = await createSessionFactory(
    { cwd: mkTmp('c-'), stateDir: mkTmp('s-'), piDir: makeHostPiDir(join(mkTmp('m-'), 'm')), systemPrompt: SYSTEM_PROMPT, sessionExtras: createSessionExtras({ configPath: path, getUserId: () => null }) },
    spied,
  );
  const first = await make();
  assert.deepEqual(captured().getActiveToolNames(), []);
  writeFileSync(path, readFileSync(echoConfig(), 'utf8'));
  const second = await make();
  assert.deepEqual(captured().getActiveToolNames().sort(), ['local__echo', 'local__make_thing']);
  await first.dispose(); await second.dispose();
});

test('session extras: an unreachable service is a warning, not a failure', async () => {
  const cfg = writeConfig(`services:\n  - name: mock\n    url: "http://127.0.0.1:9/mcp"\n`);
  const warnings: string[] = [];
  let done: () => void = () => {};
  const warned = new Promise<void>((r) => { done = r; });
  const extras = await createSessionExtras({ configPath: cfg, getUserId: () => null, probe: async () => false, onWarning: (m) => { warnings.push(m); done(); } })();
  await warned;
  assert.deepEqual((extras.mcpServers ?? []).map((s) => s.name), ['mock']);
  assert.match(warnings[0]!, /not reachable for: mock/);
});

// ---------------------------------------------------------------- service startup and the flag

const baseConfig = (): ServiceConfig => ({ port: 0, browserControlPort: 1, stateDir: mkTmp('svc-') });
const capture = (): { opts: AgentOptions[]; deps: Parameters<typeof startService>[1] } => {
  const opts: AgentOptions[] = [];
  return {
    opts,
    deps: {
      mcpServers: [],
      staticDir: mkTmp('static-'),
      createFactory: async (o: AgentOptions) => { opts.push(o); return async () => ({ prompt: async () => {}, abort: async () => {}, subscribe: () => () => {}, messages: [], dispose: async () => {} }); },
    },
  };
};

test('flag: ENABLE_SESSION_EXTRAS is parsed; off by default', () => {
  assert.equal(loadConfig({}).sessionExtrasEnabled, undefined);
  assert.equal(loadConfig({ ENABLE_SESSION_EXTRAS: 'true' }).sessionExtrasEnabled, true);
  assert.equal(loadConfig({ ENABLE_SESSION_EXTRAS: 'false' }).sessionExtrasEnabled, undefined);
  assert.throws(() => loadConfig({ ENABLE_SESSION_EXTRAS: 'yes' }), /ENABLE_SESSION_EXTRAS/);
  assert.equal(loadConfig({ SESSION_EXTRAS_CONFIG: '/x.yaml' }).sessionExtrasConfig, '/x.yaml');
});

test('flag off: the agent gets exactly what it had before (no session extras)', async () => {
  const { opts, deps } = capture();
  const svc = await startService(baseConfig(), deps);
  try {
    assert.equal(opts.length, 1);
    assert.equal(opts[0]!.sessionExtras, undefined);
  } finally { await svc.close(); }
});

test('flag on: session extras are passed and report what loaded through the log', async () => {
  const { opts, deps } = capture();
  const lines: string[] = [];
  const svc = await startService({ ...baseConfig(), sessionExtrasEnabled: true, sessionExtrasConfig: echoConfig() }, { ...deps, log: (l) => lines.push(l) });
  try {
    assert.equal(typeof opts[0]!.sessionExtras, 'function');
    const extras = await opts[0]!.sessionExtras!({ userId: null, approvals: new ApprovalBroker() });
    assert.deepEqual(extras.toolPatterns, ['local__*']);
    assert.equal(extras.extensionFactories?.length, 1);
    assert.ok(lines.some((l) => /Session extras: 2 tool\(s\) available: local__echo, local__make_thing/.test(l)), lines.join('\n'));
    assert.ok(lines.some((l) => /no credential store/.test(l)));
  } finally { await svc.close(); }
});

test('flag on with a bad encryption key (identity on) refuses to start with a clear message', async () => {
  const { deps } = capture();
  await assert.rejects(
    startService({ ...baseConfig(), sessionExtrasEnabled: true, identityEnabled: true, databaseUrl: process.env['DATABASE_URL'] || 'postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity', credentialEncryptionKey: 'c2hvcnQ=' }, deps),
    /CREDENTIAL_ENCRYPTION_KEY must decode to 32 bytes/,
  );
});

test('a conversation ending (reset or shutdown) cancels waiting approvals', async () => {
  const { SessionHost } = await import('../services/agent-session/src/session-host.ts');
  const host = new SessionHost(async () => ({ prompt: async () => {}, abort: async () => {}, subscribe: () => () => {}, messages: [], dispose: async () => {} }), {});
  const waiting = host.approvals.request({ tool: 't', description: 'd', timeoutMs: 5000 });
  assert.equal(host.reset(), 'ok');
  assert.equal(await waiting, 'cancelled');
  const again = host.approvals.request({ tool: 't', description: 'd', timeoutMs: 5000 });
  await host.dispose();
  assert.equal(await again, 'cancelled');
});

test('MAX_RUN_MS is parsed: a run limit in milliseconds, at least one second', () => {
  assert.equal(loadConfig({}).maxRunMs, undefined);
  assert.equal(loadConfig({ MAX_RUN_MS: '60000' }).maxRunMs, 60000);
  assert.throws(() => loadConfig({ MAX_RUN_MS: 'soon' }), /MAX_RUN_MS/);
  assert.throws(() => loadConfig({ MAX_RUN_MS: '10' }), /MAX_RUN_MS/);
});

test('credentialed service: built for each user\'s own session at their first message', async () => {
  const { SessionRegistry } = await import('../services/agent-session/src/session-registry.ts');
  const cfg = writeConfig(`services:\n  - name: github\n    url: "http://127.0.0.1:9/mcp"\n    credentialType: github_pat\n`);
  const store = {
    async storeCredential() {},
    async getCredential(userId: string, type: string) { return userId === 'alice' && type === 'github_pat' ? 'pat-alice' : null; },
    async deleteCredential() {},
  };
  const warnings: string[] = [];
  const built: Record<string, string[]> = {};
  const registry = new SessionRegistry({
    factory: async (ctx) => {
      const extras = await createSessionExtras({ configPath: cfg, getUserId: () => ctx.userId, approvals: ctx.approvals, credentials: store, probe: async () => true, onWarning: (m) => warnings.push(m) })();
      built[ctx.userId ?? 'none'] = (extras.mcpServers ?? []).map((s) => ('headers' in s && s.headers ? `${s.name}:${s.headers['Authorization']}` : s.name));
      return { prompt: async () => {}, abort: async () => {}, subscribe: () => () => {}, messages: [], dispose: async () => {} };
    },
  });
  try {
    registry.getOrCreate('alice', 'Alice').send('hello');
    await registry.getOrCreate('alice').whenIdle();
    registry.getOrCreate('bob', 'Bob').send('hello');
    await registry.getOrCreate('bob').whenIdle();
    assert.deepEqual(built['alice'], ['github:Bearer pat-alice'], "alice's first message builds the service with her own credential");
    assert.deepEqual(built['bob'], [], "bob has none connected: the service is left out for him");
    assert.ok(warnings.some((w) => /has not connected/.test(w) && /left out/.test(w)), warnings.join('\n'));
    assert.ok(!warnings.some((w) => /no user is signed in/.test(w)), 'the owner is always known when the session is built');
  } finally {
    await registry.disposeAll();
  }
});

test('deprecated ENABLE_TOOLS_GATEWAY / TOOLS_GATEWAY_CONFIG still work, with a warning; the new names win', async () => {
  const { loadConfig } = await import('../services/agent-session/src/index.ts');
  const old = loadConfig({ ENABLE_TOOLS_GATEWAY: 'true', TOOLS_GATEWAY_CONFIG: '/old.yaml' });
  assert.equal(old.sessionExtrasEnabled, true);
  assert.equal(old.sessionExtrasConfig, '/old.yaml');
  assert.equal(old.deprecations?.length, 2);
  const both = loadConfig({ ENABLE_SESSION_EXTRAS: 'false', ENABLE_TOOLS_GATEWAY: 'true', SESSION_EXTRAS_CONFIG: '/new.yaml', TOOLS_GATEWAY_CONFIG: '/old.yaml' });
  assert.equal(both.sessionExtrasEnabled, undefined);
  assert.equal(both.sessionExtrasConfig, '/new.yaml');
  assert.equal(both.deprecations, undefined);
});

test('the default config path falls back to tools-gateway.config.yaml only when the new file is absent', async () => {
  const m = await import('../services/agent-session/src/index.ts');
  assert.equal(m.resolveSessionExtrasConfigPath(undefined, () => true).warning, undefined);
  assert.equal(m.resolveSessionExtrasConfigPath(undefined, (p) => p === m.DEPRECATED_TOOLS_GATEWAY_CONFIG).path, m.DEPRECATED_TOOLS_GATEWAY_CONFIG);
  assert.ok(m.resolveSessionExtrasConfigPath(undefined, (p) => p === m.DEPRECATED_TOOLS_GATEWAY_CONFIG).warning);
  assert.equal(m.resolveSessionExtrasConfigPath('/x.yaml', () => false).path, '/x.yaml');
});
