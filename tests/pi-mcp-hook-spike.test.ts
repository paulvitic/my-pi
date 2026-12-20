/**
 * Spike for the simplification: can Pi's own MCP client carry remote services (with a per-session
 * bearer header), and can one `tool_call` hook hold or block any tool (including MCP tools)
 * for approval? Real Pi SDK, scripted model, mock MCP backend over HTTP.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createSessionFactory, loadSdk, type AgentOptions, type AgentSdk } from '../services/agent-session/src/agent.ts';
import { SYSTEM_PROMPT } from '../services/agent-session/src/system-prompt.ts';
import { startFakeModel } from './helpers/fake-model-server.ts';
import { makeHostPiDir, mkTmp } from './helpers/agent-session-env.ts';
import { startMockMcpServer } from './helpers/mock-mcp-server.ts';
import { writeFileSync } from 'node:fs';

const TOOL = 'mcp__remote__mock_search'; // Pi's naming: mcp__<server>__<tool>
const model = await startFakeModel(TOOL);
const mock = await startMockMcpServer();
after(async () => { await mock.close(); await model.close(); });

async function run(hook?: (pi: any) => void) {
  const real = await loadSdk();
  let captured: any;
  const sdk: AgentSdk = { ...real, createAgentSession: async (o) => { const r = await real.createAgentSession(o); captured = r.session; return r; } };
  const piDir = makeHostPiDir(join(mkTmp('sp-m-'), 'm'));
  writeFileSync(join(piDir, 'models.json'), JSON.stringify({ providers: { test: { baseUrl: model.baseUrl, api: 'openai-completions', apiKey: 'none', models: [{ id: 'm', name: 'm', contextWindow: 8192, maxTokens: 1024 }] } } }));
  const options: AgentOptions = {
    cwd: mkTmp('sp-c-'), stateDir: mkTmp('sp-s-'), piDir, systemPrompt: SYSTEM_PROMPT, toolsTimeoutMs: 50,
    sessionExtras: async () => ({
      mcpServers: [{ name: 'remote', url: mock.url, headers: { Authorization: 'Bearer per-session-token' } }],
      toolPatterns: ['mcp__remote__*'],
      ...(hook ? { extensionFactories: [hook] } : {}),
    }),
  };
  const make = await createSessionFactory(options, sdk);
  const session = await make();
  for (let i = 0; i < 100 && !captured.getActiveToolNames().includes(TOOL); i++) await new Promise((r) => setTimeout(r, 100));
  return { session, captured };
}

test('spike: Pi MCP reaches a remote HTTP server, sending the per-session bearer header', async () => {
  mock.seenHeaders.length = 0;
  const { session, captured } = await run();
  try {
    assert.ok(captured.getActiveToolNames().includes(TOOL), captured.getActiveToolNames().join());
    await session.prompt('please search');
    assert.ok(mock.seenHeaders.some((h) => h['authorization'] === 'Bearer per-session-token'), 'bearer header sent');
    const last = (session.messages as Array<{ role: string }>).filter((m) => m.role === 'toolResult');
    assert.ok(last.length > 0);
  } finally { await session.dispose(); }
});

test('spike: one tool_call hook can hold an MCP tool for a decision and block it (backend never called)', async () => {
  mock.seenHeaders.length = 0;
  let held = false;
  const { session } = await run((pi) => {
    pi.on('tool_call', async (event: { toolName: string }) => {
      if (event.toolName !== TOOL) return undefined;
      held = true;
      await new Promise((r) => setTimeout(r, 800)); // the user deciding
      return { block: true, reason: 'The user rejected this action. Do not try again.' };
    });
  });
  const before = mock.seenHeaders.length;
  try {
    const started = Date.now();
    await session.prompt('please search');
    assert.equal(held, true);
    assert.ok(Date.now() - started >= 700, 'the run waited for the hook');
    const callsToTool = mock.seenHeaders.slice(before).length;
    assert.equal(callsToTool, 0, 'blocked call never reached the backend');
    const results = JSON.stringify(session.messages);
    assert.match(results, /rejected this action/);
  } finally { await session.dispose(); }
});

test('spike: the same hook lets an approved call through', async () => {
  const { session } = await run((pi) => {
    pi.on('tool_call', async (event: { toolName: string }) => {
      if (event.toolName !== TOOL) return undefined;
      await new Promise((r) => setTimeout(r, 200));
      return undefined; // approved
    });
  });
  const before = mock.seenHeaders.length;
  try {
    await session.prompt('please search');
    assert.ok(mock.seenHeaders.length > before, 'approved call reached the backend');
    assert.match(JSON.stringify(session.messages), /alpha result/);
  } finally { await session.dispose(); }
});
