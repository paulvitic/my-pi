/**
 * End to end, no real model: the real Pi agent loop talks to a scripted model, the gateway routes
 * `gateway__mock_search` to a mock MCP backend over HTTP, and the result comes back to the chat.
 * (Tasks 9.1-9.3.) A real-model run is a manual check; the model's choice to call a tool is the
 * only thing the scripted model stands in for.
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
const cfgDir = mkTmp('e2e-cfg-');
const cfg = join(cfgDir, 'gateway.yaml');
writeFileSync(cfg, `tools:
  - name: mock_search
    description: Search the mock backend
    inputSchema: { type: object, properties: { query: { type: string } }, required: [query] }
    classification: read-only
    backend: { type: http-service, url: "http://127.0.0.1:${mockPort}/mcp", timeoutMs: 3000 }
`);

const lines: string[] = [];
const svc = await startService(
  { port: 0, browserControlPort: 1, stateDir: mkTmp('e2e-state-'), piDir, toolsGatewayEnabled: true, toolsGatewayConfig: cfg },
  { mcpServers: [], staticDir: mkTmp('e2e-static-'), log: (l) => lines.push(l) },
);
after(async () => { await svc.close(); await mock.close(); await model.close(); });

interface Frame { type: string; [k: string]: unknown }

/** Sends a message and returns the events of that run, plus the final history. */
async function chat(text: string): Promise<{ events: Frame[]; reply: string }> {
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
        if (f.type === 'run-end') return;
      }
    }
  })();
  const sent = await fetch(`${svc.url}/api/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text }) });
  assert.equal(sent.status, 202);
  await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error(`no run-end; events: ${JSON.stringify(events)}`)), 20_000))]);
  ac.abort();
  const hist = (await (await fetch(`${svc.url}/api/history`)).json()) as { messages: { role: string; text: string }[] };
  return { events, reply: hist.messages.filter((m) => m.role === 'assistant').at(-1)?.text ?? '' };
}

test('e2e: the gateway tool is loaded and the startup log says so', async () => {
  for (let i = 0; i < 50 && !lines.some((l) => /Tools gateway: 1 tool/.test(l)); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(lines.some((l) => /Tools gateway: 1 tool\(s\) available: gateway__mock_search/.test(l)), lines.join('\n'));
});

test('e2e 9.2: agent calls gateway__mock_search, the backend answers, and the agent replies with the result', async () => {
  const { events, reply } = await chat('Please search for cats');
  const start = events.find((e) => e.type === 'tool-start');
  assert.equal(start?.['name'], 'gateway__mock_search');
  assert.equal(events.find((e) => e.type === 'tool-end')?.['ok'], true);
  assert.match(reply, /RESULT:/);
  assert.match(reply, new RegExp(MOCK_RESULTS[0]!));
});

test('e2e 9.3: with the backend stopped the tool fails gracefully, the chat continues, and it recovers after a restart', async () => {
  await mock.close();
  const failed = await chat('Search again please');
  assert.equal(failed.events.find((e) => e.type === 'tool-end')?.['ok'], false);
  assert.match(failed.reply, /RESULT:.*(unavailable|refused|failed)/s);

  const plain = await chat('Just say hello');
  assert.equal(plain.reply, 'Hello there.', 'the conversation carries on after the failure');

  mock = await startMockMcpServer(mockPort);
  const recovered = await chat('Search one more time');
  assert.equal(recovered.events.find((e) => e.type === 'tool-end')?.['ok'], true);
  assert.match(recovered.reply, new RegExp(MOCK_RESULTS[0]!));
});
