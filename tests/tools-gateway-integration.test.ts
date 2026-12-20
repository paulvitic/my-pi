/** Gateway wired into the real Pi SDK session (no model call) and into service startup. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSessionFactory, loadSdk, type AgentOptions, type AgentSdk } from '../services/agent-session/src/agent.ts';
import { loadConfig, startService, type ServiceConfig } from '../services/agent-session/src/index.ts';
import { ApprovalBroker } from '../services/agent-session/src/tools-gateway/approval-broker.ts';
import { createGatewayExtension, GATEWAY_TOOLS_PATTERN } from '../services/agent-session/src/tools-gateway/gateway-extension.ts';
import { SYSTEM_PROMPT } from '../services/agent-session/src/system-prompt.ts';
import { makeHostPiDir, mkTmp } from './helpers/agent-session-env.ts';

const echoModule = join(import.meta.dirname, '..', 'services', 'agent-session', 'src', 'tools-gateway', 'modules', 'echo-tool.ts');

function writeConfig(body: string): string {
  const dir = mkTmp('gw-int-');
  const path = join(dir, 'c.yaml');
  writeFileSync(path, body);
  return path;
}
const echoConfig = () => writeConfig(`tools:
  - name: echo
    description: Echo a message
    inputSchema: { type: object, properties: { message: { type: string } }, required: [message] }
    classification: read-only
    backend: { type: in-process, handler: "${echoModule}#echo" }
  - name: make_thing
    description: Make a thing
    inputSchema: { type: object, properties: { name: { type: string } } }
    classification: mutation-gated
    approval: { description: "Make {name}", timeoutMs: 2000 }
    backend: { type: in-process, handler: "${echoModule}#echo" }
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
  const stateDir = mkTmp('gw-state-');
  const make = await createSessionFactory(
    { cwd: mkTmp('gw-cwd-'), stateDir, piDir: makeHostPiDir(join(mkTmp('gw-m-'), 'm')), systemPrompt: SYSTEM_PROMPT, mcpServers: [], ...options },
    sdk,
  );
  const s = await make();
  return { s, sdk: captured() };
}

test('gateway in a real session: tools are registered as gateway__<tool>, run with the owner as user, and gated tools wait for approval', async () => {
  const approvals = new ApprovalBroker();
  const loaded: string[][] = [];
  const gateway = createGatewayExtension({ configPath: echoConfig(), getUserId: () => 'owner-1', approvals, onLoaded: (n) => loaded.push([...n]) });
  const { s, sdk } = await session({ extensionFactories: [gateway], extraToolPatterns: [GATEWAY_TOOLS_PATTERN] });
  try {
    assert.deepEqual(sdk.getActiveToolNames().sort(), ['gateway__echo', 'gateway__make_thing']);
    assert.deepEqual(loaded, [['gateway__echo', 'gateway__make_thing']]);
    for (const t of ['bash', 'read', 'write', 'edit']) assert.ok(!sdk.getActiveToolNames().includes(t));

    const echo = sdk.getToolDefinition('gateway__echo');
    const res = await echo.execute('c1', { message: 'hi' });
    assert.deepEqual(JSON.parse(res.content[0].text), { echoed: 'hi', userId: 'owner-1', length: 2 });

    // gated: waits for approval, runs only after it
    approvals.subscribe((e) => { if (e.type === 'requested') { assert.equal(e.proposal.description, 'Make cup'); approvals.decide(e.proposal.id, 'approve'); } });
    const made = await sdk.getToolDefinition('gateway__make_thing').execute('c2', { message: 'cup', name: 'cup' });
    assert.match(made.content[0].text, /echoed/);

    // a refusal reaches the model as a failed tool result (thrown error)
    const rejecting = new ApprovalBroker();
    rejecting.subscribe((e) => { if (e.type === 'requested') rejecting.decide(e.proposal.id, 'reject'); });
    const g2 = createGatewayExtension({ configPath: echoConfig(), getUserId: () => null, approvals: rejecting });
    const second = await session({ extensionFactories: [g2], extraToolPatterns: [GATEWAY_TOOLS_PATTERN] });
    try {
      await assert.rejects(second.sdk.getToolDefinition('gateway__make_thing').execute('c3', { name: 'x' }), /rejected/);
    } finally { await second.s.dispose(); }
  } finally {
    await s.dispose();
  }
});

test('gateway: an invalid configuration registers no tools and reports why; the session still works', async () => {
  const errors: string[] = [];
  const gateway = createGatewayExtension({ configPath: writeConfig('tools: [{ name: Bad }]\n'), getUserId: () => null, onError: (m) => errors.push(m) });
  const { s, sdk } = await session({ extensionFactories: [gateway], extraToolPatterns: [GATEWAY_TOOLS_PATTERN] });
  try {
    assert.deepEqual(sdk.getActiveToolNames(), []);
    assert.equal(errors.length, 1);
    assert.match(errors[0]!, /lower_snake_case/);
  } finally { await s.dispose(); }
});

test('gateway: configuration is re-read when a new conversation starts', async () => {
  const path = writeConfig('tools: []\n');
  const gateway = createGatewayExtension({ configPath: path, getUserId: () => null });
  const { sdk: spied, captured } = await spiedSdk();
  const make = await createSessionFactory(
    { cwd: mkTmp('c-'), stateDir: mkTmp('s-'), piDir: makeHostPiDir(join(mkTmp('m-'), 'm')), systemPrompt: SYSTEM_PROMPT, mcpServers: [], extensionFactories: [gateway], extraToolPatterns: [GATEWAY_TOOLS_PATTERN] },
    spied,
  );
  const first = await make();
  assert.deepEqual(captured().getActiveToolNames(), []);
  writeFileSync(path, readFileSyncText(echoConfig()));
  const second = await make();
  assert.deepEqual(captured().getActiveToolNames().sort(), ['gateway__echo', 'gateway__make_thing']);
  await first.dispose(); await second.dispose();
});
const readFileSyncText = (p: string): string => readFileSync(p, 'utf8');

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

test('flag: ENABLE_TOOLS_GATEWAY is parsed; off by default', () => {
  assert.equal(loadConfig({}).toolsGatewayEnabled, undefined);
  assert.equal(loadConfig({ ENABLE_TOOLS_GATEWAY: 'true' }).toolsGatewayEnabled, true);
  assert.equal(loadConfig({ ENABLE_TOOLS_GATEWAY: 'false' }).toolsGatewayEnabled, undefined);
  assert.throws(() => loadConfig({ ENABLE_TOOLS_GATEWAY: 'yes' }), /ENABLE_TOOLS_GATEWAY/);
  assert.equal(loadConfig({ TOOLS_GATEWAY_CONFIG: '/x.yaml' }).toolsGatewayConfig, '/x.yaml');
});

test('flag off: the agent gets exactly what it had before (no gateway extension, no extra tool patterns)', async () => {
  const { opts, deps } = capture();
  const svc = await startService(baseConfig(), deps);
  try {
    assert.equal(opts.length, 1);
    assert.equal(opts[0]!.extensionFactories, undefined);
    assert.equal(opts[0]!.extraToolPatterns, undefined);
  } finally { await svc.close(); }
});

test('flag on: the gateway extension and tool pattern are passed, and startup logs what loaded', async () => {
  const { opts, deps } = capture();
  const lines: string[] = [];
  const cfgPath = echoConfig();
  const svc = await startService({ ...baseConfig(), toolsGatewayEnabled: true, toolsGatewayConfig: cfgPath }, { ...deps, log: (l) => lines.push(l) });
  try {
    assert.equal(opts[0]!.extensionFactories?.length, 1);
    assert.deepEqual(opts[0]!.extraToolPatterns, ['gateway__*']);
    // running the extension as Pi would reports the loaded tools through the log
    const registered: string[] = [];
    (opts[0]!.extensionFactories![0] as (pi: unknown) => void)({ registerTool: (d: { name: string }) => registered.push(d.name) });
    assert.deepEqual(registered.sort(), ['gateway__echo', 'gateway__make_thing']);
    assert.ok(lines.some((l) => /Tools gateway: 2 tool\(s\) available: gateway__echo, gateway__make_thing/.test(l)), lines.join('\n'));
    assert.ok(lines.some((l) => /no credential store/.test(l)));
  } finally { await svc.close(); }
});

test('flag on with a bad encryption key (identity on) refuses to start with a clear message', async () => {
  const { deps } = capture();
  await assert.rejects(
    startService({ ...baseConfig(), toolsGatewayEnabled: true, identityEnabled: true, databaseUrl: process.env['DATABASE_URL'] || 'postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity', credentialEncryptionKey: 'c2hvcnQ=' }, deps),
    /CREDENTIAL_ENCRYPTION_KEY must decode to 32 bytes/,
  );
});

test('a conversation ending (reset or shutdown) cancels waiting approvals', async () => {
  const { SessionHost } = await import('../services/agent-session/src/session-host.ts');
  const broker = new ApprovalBroker();
  const host = new SessionHost(async () => ({ prompt: async () => {}, abort: async () => {}, subscribe: () => () => {}, messages: [], dispose: async () => {} }), { onConversationEnd: () => broker.cancelAll() });
  const waiting = broker.request({ tool: 't', description: 'd', timeoutMs: 5000 });
  assert.equal(host.reset(), 'ok');
  assert.equal(await waiting, 'cancelled');
  const again = broker.request({ tool: 't', description: 'd', timeoutMs: 5000 });
  await host.dispose();
  assert.equal(await again, 'cancelled');
});

test('gateway: an unreachable standalone backend is reported as a warning but its tool is still registered', async () => {
  const cfg = writeConfig(`tools:
  - name: mock_search
    description: Search
    inputSchema: { type: object }
    classification: read-only
    backend: { type: http-service, url: "http://127.0.0.1:9/mcp" }
`);
  const warnings: string[] = [];
  const registered: string[] = [];
  let done: () => void = () => {};
  const warned = new Promise<void>((r) => { done = r; });
  createGatewayExtension({ configPath: cfg, getUserId: () => null, probe: async () => false, onWarning: (m) => { warnings.push(m); done(); } })(
    { registerTool: (d) => registered.push(d.name) },
  );
  await warned;
  assert.deepEqual(registered, ['gateway__mock_search']);
  assert.match(warnings[0]!, /not reachable for: mock_search/);
});
