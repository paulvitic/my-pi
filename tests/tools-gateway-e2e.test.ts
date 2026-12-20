/**
 * End to end, no real model: the real Pi agent loop talks to a scripted model. Remote services are
 * reached by Pi's own MCP client, in-process tools run in the service, and one approval hook gates
 * every mutation-gated call through the chat API. (Tasks 9.x and 10.7.) A real-model run is a manual
 * check; the model's choice to call a tool is the only thing the scripted model stands in for.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startService } from '../services/agent-session/src/index.ts';
import { startFakeModel } from './helpers/fake-model-server.ts';
import { MOCK_RESULTS, startMockMcpServer, type MockMcpServer } from './helpers/mock-mcp-server.ts';
import { mkTmp } from './helpers/agent-session-env.ts';

const model = await startFakeModel();
let mock: MockMcpServer = await startMockMcpServer();
const mockPort = mock.port;
const piDir = mkTmp('e2e-pi-');
writeFileSync(join(piDir, 'models.json'), JSON.stringify({ providers: { test: { baseUrl: model.baseUrl, api: 'openai-completions', apiKey: 'none', models: [{ id: 'm', name: 'm', contextWindow: 8192, maxTokens: 1024 }] } } }));
writeFileSync(join(piDir, 'settings.json'), JSON.stringify({ defaultProvider: 'test', defaultModel: 'm' }));
const echoModule = join(import.meta.dirname, '..', 'services', 'agent-session', 'src', 'tools-gateway', 'modules', 'echo-tool.ts');
const cfg = join(mkTmp('e2e-cfg-'), 'gateway.yaml');
const url = `http://127.0.0.1:${mockPort}/mcp`;
writeFileSync(cfg, `tools:
  - name: echo
    description: Echo a message
    inputSchema: { type: object, properties: { message: { type: string } }, required: [message] }
    classification: read-only
    handler: "${echoModule}#echo"
  - name: make_thing
    description: Make a thing
    inputSchema: { type: object, properties: { name: { type: string } } }
    classification: mutation-gated
    approval: { description: "Make {name}", hint: "Cannot be undone", timeoutMs: 3000 }
    handler: "${echoModule}#echo"
services:
  - name: mock
    url: "${url}"
    timeoutMs: 3000
    readOnlyTools: [mock_search]
  - name: gated
    url: "${url}"
    timeoutMs: 3000
`);

const lines: string[] = [];
const svc = await startService(
  { port: 0, browserControlPort: 1, stateDir: mkTmp('e2e-state-'), piDir, toolsGatewayEnabled: true, toolsGatewayConfig: cfg },
  { mcpServers: [], staticDir: mkTmp('e2e-static-'), log: (l) => lines.push(l) },
);
after(async () => { await svc.close(); await mock.close(); await model.close(); });

interface Frame { type: string; [k: string]: unknown }

/** Sends a message; `decide` answers any approval request that appears. Returns the run's events and the last reply. */
async function chat(text: string, decide?: 'approve' | 'reject'): Promise<{ events: Frame[]; reply: string; proposals: Frame[] }> {
  const events: Frame[] = [];
  const ac = new AbortController();
  const stream = await fetch(`${svc.url}/api/events`, { signal: ac.signal });
  const done = (async () => {
    const reader = stream.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) return;
      buf += dec.decode(value);
      for (;;) {
        const i = buf.indexOf('\n\n');
        if (i < 0) break;
        const data = buf.slice(0, i).split('\n').find((l) => l.startsWith('data:'));
        buf = buf.slice(i + 2);
        if (!data) continue;
        const f = JSON.parse(data.slice(5)) as Frame;
        events.push(f);
        if (f.type === 'approval-request' && decide) {
          void fetch(`${svc.url}/api/approvals`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: f['id'], decision: decide }) });
        }
        if (f.type === 'run-end') return;
      }
    }
  })();
  const sent = await fetch(`${svc.url}/api/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text }) });
  assert.equal(sent.status, 202);
  await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error(`no run-end; events: ${JSON.stringify(events)}`)), 20_000))]);
  ac.abort();
  const hist = (await (await fetch(`${svc.url}/api/history`)).json()) as { messages: { role: string; text: string }[] };
  return { events, reply: hist.messages.filter((m) => m.role === 'assistant').at(-1)?.text ?? '', proposals: events.filter((e) => e.type === 'approval-request') };
}
const toolEnd = (events: Frame[]): Frame | undefined => events.find((e) => e.type === 'tool-end');

test('e2e: tools and services are loaded and the startup log says so', async () => {
  for (let i = 0; i < 50 && !lines.some((l) => /Tools gateway: \d tool/.test(l)); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(lines.some((l) => /Tools gateway: 4 tool\(s\) available: gateway__echo, gateway__make_thing, mcp__mock__\*, mcp__gated__\*/.test(l)), lines.join('\n'));
});

test('e2e: a read-only remote tool runs through Pi\'s MCP client with no approval', async () => {
  const { events, reply, proposals } = await chat('Please search for cats');
  assert.equal(events.find((e) => e.type === 'tool-start')?.['name'], 'mcp__mock__mock_search');
  assert.equal(toolEnd(events)?.['ok'], true);
  assert.equal(proposals.length, 0);
  assert.match(reply, new RegExp(MOCK_RESULTS[0]!));
});

test('e2e: an unlisted remote tool asks first; approved it runs, rejected it never reaches the backend', async () => {
  const before = mock.seenHeaders.length;
  const rejected = await chat('Please use mcp__gated__mock_search', 'reject');
  assert.equal(rejected.proposals.length, 1);
  assert.equal(toolEnd(rejected.events)?.['ok'], false);
  assert.match(rejected.reply, /rejected this action/);
  assert.equal(mock.seenHeaders.length, before, 'backend untouched after a rejection');

  const approved = await chat('Please use mcp__gated__mock_search', 'approve');
  assert.equal(approved.proposals.length, 1);
  assert.equal(toolEnd(approved.events)?.['ok'], true);
  assert.match(approved.reply, new RegExp(MOCK_RESULTS[0]!));
  assert.ok(mock.seenHeaders.length > before);
});

test('e2e: a mutation-gated in-process tool shows its wording and runs only after approval', async () => {
  const { proposals, reply } = await chat('Please use gateway__make_thing', 'approve');
  assert.equal(proposals[0]?.['description'], 'Make cup');
  assert.equal(proposals[0]?.['hint'], 'Cannot be undone');
  assert.match(reply, /echoed/);
  const rejected = await chat('Please use gateway__make_thing', 'reject');
  assert.match(rejected.reply, /rejected this action/);
});

test('e2e: a read-only in-process tool runs with no approval', async () => {
  const { proposals, reply } = await chat('Please use gateway__echo');
  assert.equal(proposals.length, 0);
  assert.match(reply, /echoed/);
});

test('e2e: with the backend stopped the tool fails gracefully, the chat continues, and it recovers after a restart', async () => {
  await mock.close();
  const failed = await chat('Search again please');
  assert.equal(toolEnd(failed.events)?.['ok'], false);
  assert.match(failed.reply, /RESULT:/);

  const plain = await chat('Just say hello');
  assert.equal(plain.reply, 'Hello there.', 'the conversation carries on after the failure');

  mock = await startMockMcpServer(mockPort);
  const recovered = await chat('Search one more time');
  assert.equal(toolEnd(recovered.events)?.['ok'], true);
  assert.match(recovered.reply, new RegExp(MOCK_RESULTS[0]!));
});
