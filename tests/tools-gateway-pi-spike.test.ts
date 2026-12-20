/**
 * Spike for design D1/D4 (task 1.5), kept as a regression test: real Pi SDK, no model call.
 * Confirms that an inline extension can register tools from a plain JSON Schema, that a
 * `gateway__*` allowlist pattern admits them (and nothing else), and that `execute` can wait.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { loadSdk } from '../services/agent-session/src/agent.ts';
import { makeHostPiDir, mkTmp } from './helpers/agent-session-env.ts';

interface Def {
  name: string;
  description: string;
  parameters: unknown;
  execute(id: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<{ content: Array<{ type: 'text'; text: string }>; details?: unknown }>;
}
interface PiLike { registerTool(def: Def & { label: string }): void }

const schema = { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] };

test('spike: inline extension tools from JSON Schema pass a gateway__* allowlist and execute can wait', async () => {
  const api = await loadSdk() as unknown as Record<string, any>;
  const stateDir = mkTmp('spike-state-');
  const cwd = mkTmp('spike-cwd-');
  const piDir = makeHostPiDir(join(mkTmp('spike-marker-'), 'm'));
  const runtime = await api['ModelRuntime'].create({
    authPath: join(stateDir, 'auth.json'), modelsStorePath: join(stateDir, 'models-store.json'), modelsPath: join(piDir, 'models.json'),
  });
  const model = runtime.getModel('test', 'm');
  const settingsManager = api['SettingsManager'].inMemory({});
  const gatewayExtension = (pi: PiLike): void => {
    pi.registerTool({
      name: 'gateway__echo', label: 'echo', description: 'Echo a message', parameters: schema,
      async execute(_id, params) {
        await new Promise((r) => setTimeout(r, 1500)); // e.g. waiting for the user's approval
        return { content: [{ type: 'text', text: `echo:${String(params['message'])}` }] };
      },
    });
    pi.registerTool({ name: 'other__thing', label: 'x', description: 'Not allowed', parameters: schema, async execute() { return { content: [] }; } });
  };
  const resourceLoader = new api['DefaultResourceLoader']({
    cwd, agentDir: stateDir, settingsManager,
    noExtensions: true, noSkills: true, noPromptTemplates: true, noContextFiles: true, noThemes: true,
    systemPrompt: 'test', extensionFactories: [gatewayExtension],
  });
  await resourceLoader.reload();
  const { session } = await api['createAgentSession']({
    cwd, agentDir: stateDir, modelRuntime: runtime, model, resourceLoader, settingsManager,
    sessionManager: api['SessionManager'].inMemory(cwd), tools: ['gateway__*'],
  });
  try {
    await session.bindExtensions({});
    // (b) the allowlist pattern admits gateway__ tools and nothing else
    assert.deepEqual(session.getActiveToolNames().sort(), ['gateway__echo']);
    // (a) the plain JSON Schema reaches the tool declaration the model sees
    const def = session.getToolDefinition('gateway__echo') as Def;
    assert.deepEqual(def.parameters, schema);
    // (c) execute may take a while
    const started = Date.now();
    const res = await def.execute('call-1', { message: 'hi' });
    assert.equal(res.content[0]?.text, 'echo:hi');
    assert.ok(Date.now() - started >= 1400);
  } finally {
    session.dispose();
  }
});
