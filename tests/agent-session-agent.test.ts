import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AgentConfigError,
  BROWSER_TOOLS_PATTERN,
  createSessionFactory,
  type AgentSdk,
} from '../services/agent-session/src/agent.ts';
import type { AgentSessionLike } from '../services/agent-session/src/types.ts';

interface Calls {
  runtimeCreate: Record<string, unknown>[];
  loaderOptions: Record<string, unknown>[];
  reloads: number;
  sessionOptions: Record<string, unknown>[];
  mcpOptions: Record<string, unknown>[];
  inMemorySettings: Record<string, unknown>[];
}

let bound = 0;
let activeTools: string[] = ['mcp__browser_control__read_page'];
const shutdownEvents: Record<string, unknown>[] = [];
const fakeSession: AgentSessionLike & {
  bindExtensions(b: Record<string, unknown>): Promise<void>;
  getActiveToolNames(): string[];
  extensionRunner: { emit(e: Record<string, unknown>): Promise<unknown> };
} = {
  extensionRunner: { emit: async (e) => { shutdownEvents.push(e); } },
  getActiveToolNames: () => activeTools,
  bindExtensions: async () => {
    bound++;
  },
  prompt: async () => {},
  abort: async () => {},
  subscribe: () => () => {},
  messages: [],
  dispose: () => {},
};

/** A host Pi directory containing a settings.json with the given default model (or none). */
function makePiDir(hostDefault?: { provider?: string; id?: string }): string {
  const dir = mkdtempSync(join(tmpdir(), 'pi-host-'));
  if (hostDefault) {
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ defaultProvider: hostDefault.provider, defaultModel: hostDefault.id, theme: 'dark' }),
    );
  }
  return dir;
}

function stubSdk(opts: {
  available?: { provider: string; id: string }[];
  configured?: { provider: string; id: string }[];
} = {}): { sdk: AgentSdk; calls: Calls } {
  const available = opts.available ?? [{ provider: 'llama-cpp', id: 'qwen' }];
  const configured = opts.configured ?? available;
  const calls: Calls = { runtimeCreate: [], loaderOptions: [], reloads: 0, sessionOptions: [], mcpOptions: [], inMemorySettings: [] };
  class Loader {
    constructor(o: Record<string, unknown>) {
      calls.loaderOptions.push(o);
    }
    async reload(): Promise<void> {
      calls.reloads++;
    }
  }
  const sdk: AgentSdk = {
    getAgentDir: () => '/host/.pi/agent',
    ModelRuntime: {
      create: async (o) => {
        calls.runtimeCreate.push(o);
        return {
          getModel: (provider, id) => configured.find((m) => m.provider === provider && m.id === id),
          getAllAvailable: async () => available,
        };
      },
    },
    SettingsManager: {
      inMemory: (s) => {
        calls.inMemorySettings.push(s ?? {});
        return { inMemory: true };
      },
    },
    SessionManager: { inMemory: () => ({ inMemoryManager: true }) },
    DefaultResourceLoader: Loader,
    createMcpExtension: (o) => {
      calls.mcpOptions.push(o ?? {});
      return { mcpExtension: true };
    },
    createAgentSession: async (o) => {
      calls.sessionOptions.push(o);
      return { session: fakeSession };
    },
  };
  return { sdk, calls };
}

const base = { cwd: '/tmp/neutral', stateDir: '/svc/state', piDir: '/nonexistent-pi', systemPrompt: 'be helpful' } as const;

test('session is isolated: every discovery flag is off and the system prompt is service-defined', async () => {
  const { sdk, calls } = stubSdk();
  const make = await createSessionFactory(base, sdk);
  await make();
  const o = calls.loaderOptions[0]!;
  for (const flag of ['noExtensions', 'noSkills', 'noPromptTemplates', 'noContextFiles', 'noThemes']) {
    assert.equal(o[flag], true, flag);
  }
  assert.equal(o['systemPrompt'], 'be helpful');
  assert.equal(o['cwd'], '/tmp/neutral');
  assert.equal(calls.reloads, 1);
  assert.deepEqual(calls.inMemorySettings, [{}], 'host settings are not carried over');
});

test('tools are an explicit allowlist of the browser-control tools; built-ins are not on it', async () => {
  const { sdk, calls } = stubSdk();
  const make = await createSessionFactory(base, sdk);
  await make();
  const s = calls.sessionOptions[0]!;
  assert.deepEqual(s['tools'], [BROWSER_TOOLS_PATTERN]);
  assert.equal(BROWSER_TOOLS_PATTERN, 'mcp__browser_control__*', 'the spelling Pi uses for the tool names');
  assert.ok(!(s['tools'] as string[]).some((t) => /bash|read|edit|write|grep|find|ls/.test(t.replace('browser-control', ''))));
  assert.ok(s['sessionManager'], 'in-memory session manager');
});

test('MCP configuration is inline: one server, direct exposure, and the default mcp.json loader is not used', async () => {
  const { sdk, calls } = stubSdk();
  const make = await createSessionFactory(
    { ...base, mcpServers: [{ name: 'browser-control', command: 'node', args: ['mcp-stdio.js'], env: { PORT: '9001' } }] },
    sdk,
  );
  await make();
  const mcp = calls.mcpOptions[0]!;
  assert.equal(typeof mcp['loadConfig'], 'function', 'inline loadConfig replaces reading mcp.json');
  const loaded = (mcp['loadConfig'] as () => { servers: { name: string; config: Record<string, unknown> }[]; errors: string[] })();
  assert.equal(loaded.servers.length, 1);
  assert.equal(loaded.servers[0]!.name, 'browser-control');
  assert.equal(loaded.servers[0]!.config['exposure'], 'direct');
  assert.deepEqual(loaded.servers[0]!.config['args'], ['mcp-stdio.js']);
  assert.deepEqual(loaded.servers[0]!.config['env'], { PORT: '9001' });
  assert.deepEqual(loaded.errors, []);
  const factories = calls.loaderOptions[0]!['extensionFactories'] as unknown[];
  assert.deepEqual(factories[0], { mcpExtension: true });
  assert.equal(factories.length, 2, 'the MCP extension plus the session note extension');
});

test('without servers the inline configuration is empty (still not the host mcp.json)', async () => {
  const { sdk, calls } = stubSdk();
  await (await createSessionFactory(base, sdk))();
  const loaded = (calls.mcpOptions[0]!['loadConfig'] as () => { servers: unknown[] })();
  assert.deepEqual(loaded.servers, []);
});

test('credentials are the service\'s own; only model definitions come from the host Pi directory', async () => {
  const { sdk, calls } = stubSdk();
  await createSessionFactory({ ...base, piDir: '/host/.pi/agent' }, sdk);
  assert.deepEqual(calls.runtimeCreate[0], {
    authPath: '/svc/state/auth.json',
    modelsStorePath: '/svc/state/models-store.json',
    modelsPath: '/host/.pi/agent/models.json',
  });
  const everything = JSON.stringify([calls.runtimeCreate, calls.loaderOptions, calls.sessionOptions]);
  assert.ok(!everything.includes('/host/.pi/agent/auth.json'), 'the host credential file is never referenced');
});

test('the session and resource loader use the service state directory, not the host Pi directory', async () => {
  const { sdk, calls } = stubSdk();
  await (await createSessionFactory({ ...base, piDir: '/host/.pi/agent' }, sdk))();
  assert.equal(calls.loaderOptions[0]!['agentDir'], '/svc/state');
  assert.equal(calls.sessionOptions[0]!['agentDir'], '/svc/state');
});

test('the host Pi directory defaults to the SDK agent directory', async () => {
  const { sdk, calls } = stubSdk();
  const { piDir: _omit, ...noPi } = base;
  await createSessionFactory(noPi, sdk);
  assert.equal(calls.runtimeCreate[0]!['modelsPath'], '/host/.pi/agent/models.json');
});

test('browser tools missing after the wait: the session carries a warning and the operator is told; plain chat still possible', async () => {
  const { sdk } = stubSdk();
  const server = { name: 'browser-control', command: 'node', args: ['x.js'] };
  activeTools = [];
  const told: string[] = [];
  try {
    const session = await (await createSessionFactory({ ...base, mcpServers: [server], toolsTimeoutMs: 120, onToolsUnavailable: (m) => told.push(m) }, sdk))();
    assert.match(session.warning ?? '', /browser tools could not be started/);
    assert.equal(told.length, 1);
    assert.match(told[0]!, /Plain conversation still works/);
    assert.equal(typeof session.prompt, 'function');
  } finally {
    activeTools = ['mcp__browser_control__read_page'];
  }
});

test('browser tools present: no warning; no servers configured: no waiting', async () => {
  const { sdk } = stubSdk();
  const server = { name: 'browser-control', command: 'node', args: ['x.js'] };
  const ok = await (await createSessionFactory({ ...base, mcpServers: [server], toolsTimeoutMs: 120 }, sdk))();
  assert.equal(ok.warning, undefined);
  activeTools = [];
  try {
    const t0 = Date.now();
    const none = await (await createSessionFactory({ ...base, toolsTimeoutMs: 5000 }, sdk))();
    assert.equal(none.warning, undefined);
    assert.ok(Date.now() - t0 < 1000, 'no wait when no MCP server is configured');
  } finally {
    activeTools = ['mcp__browser_control__read_page'];
  }
});

test('disposing a session tells the extensions to shut down (that is what stops the MCP child) before releasing it', async () => {
  const { sdk } = stubSdk();
  const session = await (await createSessionFactory(base, sdk))();
  const before = shutdownEvents.length;
  await session.dispose();
  assert.deepEqual(shutdownEvents.slice(before), [{ type: 'session_shutdown', reason: 'quit' }]);
});

test('extensions are bound so the MCP servers connect (SDK sessions do not do this themselves)', async () => {
  const before = bound;
  const { sdk } = stubSdk();
  await (await createSessionFactory(base, sdk))();
  assert.equal(bound, before + 1);
});

test('each call to the factory builds a fresh session', async () => {
  const { sdk, calls } = stubSdk();
  const make = await createSessionFactory(base, sdk);
  await make();
  await make();
  assert.equal(calls.sessionOptions.length, 2);
  assert.equal(calls.reloads, 2);
});

test('model: host default is used when configured and available', async () => {
  const { sdk, calls } = stubSdk({
    available: [{ provider: 'a', id: 'x' }, { provider: 'llama-cpp', id: 'qwen' }],
  });
  const piDir = makePiDir({ provider: 'llama-cpp', id: 'qwen' });
  await (await createSessionFactory({ ...base, piDir }, sdk))();
  assert.deepEqual(calls.sessionOptions[0]!['model'], { provider: 'llama-cpp', id: 'qwen' });
});

test('the factory reports which model it uses', async () => {
  const { sdk } = stubSdk({ available: [{ provider: 'llama.cpp', id: 'qwen' }] });
  const make = await createSessionFactory(base, sdk);
  assert.equal(make.modelName, 'llama.cpp/qwen');
});

test('model: operator override selects another configured model', async () => {
  const { sdk, calls } = stubSdk({
    available: [{ provider: 'a', id: 'x' }, { provider: 'b', id: 'y/z' }],
  });
  const piDir = makePiDir({ provider: 'a', id: 'x' });
  await (await createSessionFactory({ ...base, piDir, model: 'b/y/z' }, sdk))();
  assert.deepEqual(calls.sessionOptions[0]!['model'], { provider: 'b', id: 'y/z' });
});

test('model: with no default configured the first available model is used', async () => {
  const { sdk, calls } = stubSdk({ available: [{ provider: 'p', id: 'first' }, { provider: 'p', id: 'second' }] });
  await (await createSessionFactory(base, sdk))();
  assert.deepEqual(calls.sessionOptions[0]!['model'], { provider: 'p', id: 'first' });
});

test('model: an unreadable or malformed host settings file means no default is configured', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-host-'));
  writeFileSync(join(dir, 'settings.json'), '{ not json');
  const { sdk, calls } = stubSdk({ available: [{ provider: 'p', id: 'only' }] });
  await (await createSessionFactory({ ...base, piDir: dir }, sdk))();
  assert.deepEqual(calls.sessionOptions[0]!['model'], { provider: 'p', id: 'only' });
});

test('model: no usable model fails at startup with a clear configuration error', async () => {
  const { sdk } = stubSdk({ available: [] });
  await assert.rejects(() => createSessionFactory(base, sdk), (e: unknown) => {
    assert.ok(e instanceof AgentConfigError);
    assert.match((e as Error).message, /No usable model/);
    return true;
  });
});

test('model: unknown override and unavailable override are distinct errors', async () => {
  const unknown = stubSdk({ available: [{ provider: 'p', id: 'm' }] });
  await assert.rejects(() => createSessionFactory({ ...base, model: 'nope/none' }, unknown.sdk), /not configured/);
  await assert.rejects(() => createSessionFactory({ ...base, model: 'no-slash' }, unknown.sdk), /provider\/model-id/);
  const offline = stubSdk({ available: [], configured: [{ provider: 'p', id: 'm' }] });
  await assert.rejects(() => createSessionFactory({ ...base, model: 'p/m' }, offline.sdk), /not available/);
});

test('model: a configured host default that is unavailable is reported by name, not silently replaced', async () => {
  const { sdk } = stubSdk({
    available: [{ provider: 'p', id: 'other' }],
    configured: [{ provider: 'p', id: 'other' }, { provider: 'llama-cpp', id: 'qwen' }],
  });
  const piDir = makePiDir({ provider: 'llama-cpp', id: 'qwen' });
  await assert.rejects(() => createSessionFactory({ ...base, piDir }, sdk), /default model "llama-cpp\/qwen" is not available/);
});

// ---------------------------------------------------------------- browser-tool availability

const stdioServer = { name: 'browser-control', command: 'node', args: ['mcp-stdio.js'] } as const;
type NoteExt = (pi: { on(event: string, h: (e: { systemPrompt: string }) => unknown): void }) => void;
const noteHandler = (calls: Calls): ((e: { systemPrompt: string }) => unknown) => {
  let handler: ((e: { systemPrompt: string }) => unknown) | undefined;
  (calls.loaderOptions.at(-1)!['extensionFactories'] as NoteExt[])[1]!({ on: (_ev, h) => { handler = h; } });
  return handler!;
};

test('preflight failure: the server is not started, no waiting, status and operator message say why, and the note is added to the instructions', async () => {
  const { sdk, calls } = stubSdk();
  const told: string[] = [];
  const make = await createSessionFactory(
    {
      ...base, mcpServers: [stdioServer], toolsUnavailableNote: 'NOTE: no browser tools',
      preflight: async () => ({ operator: 'port 8765 is in use (operator)', user: 'Another program is using the browser (user)' }),
      onToolsUnavailable: (m) => told.push(m),
    },
    sdk,
  );
  const started = Date.now();
  const session = await make();
  assert.ok(Date.now() - started < 1500, 'no 10 s wait for tools that cannot start');
  assert.deepEqual(told, ['port 8765 is in use (operator)']);
  assert.deepEqual(session.toolsStatus, { available: false, message: 'Another program is using the browser (user)' });
  const loaded = (calls.mcpOptions.at(-1)!['loadConfig'] as () => { servers: unknown[] })();
  assert.equal(loaded.servers.length, 0, 'the browser-control server was left out');
  assert.deepEqual(noteHandler(calls)({ systemPrompt: 'BASE' }), { systemPrompt: 'BASE\n\nNOTE: no browser tools' });
});

test('tools that start: status says available and the instructions are left alone', async () => {
  const { sdk, calls } = stubSdk();
  const make = await createSessionFactory({ ...base, mcpServers: [stdioServer], toolsUnavailableNote: 'NOTE', preflight: async () => undefined }, sdk);
  const session = await make();
  assert.deepEqual(session.toolsStatus, { available: true });
  assert.equal(noteHandler(calls)({ systemPrompt: 'BASE' }), undefined);
});

test('no browser servers configured: no status at all', async () => {
  const { sdk } = stubSdk();
  const session = await (await createSessionFactory({ ...base }, sdk))();
  assert.equal(session.toolsStatus, undefined);
});

test('tools missing after the wait: status says unavailable and the note applies', async () => {
  const { sdk, calls } = stubSdk();
  activeTools = [];
  try {
    const make = await createSessionFactory({ ...base, mcpServers: [stdioServer], toolsTimeoutMs: 150, toolsUnavailableNote: 'NOTE' }, sdk);
    const session = await make();
    assert.equal(session.toolsStatus?.available, false);
    assert.deepEqual(noteHandler(calls)({ systemPrompt: 'B' }), { systemPrompt: 'B\n\nNOTE' });
  } finally {
    activeTools = ['mcp__browser_control__read_page'];
  }
});
