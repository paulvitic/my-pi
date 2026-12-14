/**
 * The compiled page, served by the real HTTP server, driving a real SessionHost over a fake
 * agent session: open the root path, send a message through the real routes, see the streamed
 * reply render. Only the model is faked.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { startServer } from '../services/agent-session/src/server.ts';
import { SessionHost } from '../services/agent-session/src/session-host.ts';
import type { AgentSessionLike, RawSessionEvent } from '../services/agent-session/src/types.ts';

const root = join(import.meta.dirname, '..');
const svcDir = join(root, 'services', 'agent-session');

/** Compiles the page exactly as `pnpm build` does, into a temporary directory. */
function buildPage(): string {
  const out = mkdtempSync(join(tmpdir(), 'chat-dist-'));
  execFileSync(join(root, 'node_modules', '.bin', 'tsc'), ['-p', join(svcDir, 'tsconfig.web.json'), '--outDir', out], { stdio: 'pipe' });
  for (const f of ['index.html', 'chat.css']) copyFileSync(join(svcDir, 'src', 'web', f), join(out, f));
  return out;
}

class ScriptedSession implements AgentSessionLike {
  messages: unknown[] = [];
  private listeners = new Set<(e: RawSessionEvent) => void>();
  private gate: (() => void) | undefined;
  approvalReached: Promise<void>;
  private reachApproval: () => void = () => {};
  constructor() {
    this.approvalReached = new Promise((r) => { this.reachApproval = r; });
  }
  emit(e: RawSessionEvent): void { for (const l of this.listeners) l(e); }
  releaseApproval(): void { this.gate?.(); }
  async prompt(text: string): Promise<void> {
    this.messages.push({ role: 'user', content: text });
    if (/read/.test(text)) {
      this.emit({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'mcp__browser-control__read-page', args: { secret: 1 } });
      this.emit({ type: 'tool_execution_end', toolCallId: 't1', toolName: 'mcp__browser-control__read-page', result: 'PAGE', isError: false });
    }
    if (/fill/.test(text)) {
      this.emit({ type: 'tool_execution_start', toolCallId: 't2', toolName: 'mcp__browser-control__propose-write-field', args: { value: 'x' } });
      this.reachApproval();
      await new Promise<void>((r) => { this.gate = r; });
      this.emit({ type: 'tool_execution_end', toolCallId: 't2', toolName: 'mcp__browser-control__propose-write-field', result: 'ok', isError: false });
    }
    for (const delta of ['Hello', ', ', 'world']) this.emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta } });
    this.messages.push({ role: 'assistant', content: [{ type: 'text', text: 'Hello, world' }] });
  }
  async abort(): Promise<void> { this.gate?.(); }
  subscribe(l: (e: RawSessionEvent) => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  dispose(): void {}
}

const until = async (cond: () => boolean, ms = 3000): Promise<void> => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
};

test('served page and compiled scripts are well-formed', async () => {
  const dist = buildPage();
  const session = new ScriptedSession();
  const host = new SessionHost(async () => session);
  const srv = await startServer({ host, staticDir: dist, port: 0 });
  try {
    const html = await (await fetch(`${srv.url}/`)).text();
    assert.match(html, /<script type="module" src="\/chat-ui\.js">/);
    const ui = await fetch(`${srv.url}/chat-ui.js`);
    assert.match(ui.headers.get('content-type') ?? '', /javascript/);
    const uiJs = await ui.text();
    const coreJs = await (await fetch(`${srv.url}/chat-core.js`)).text();
    assert.match(uiJs, /from ['"]\.\/chat-core\.js['"]/, 'imports were rewritten to .js');
    assert.doesNotMatch(uiJs + coreJs, /\.ts['"]/, 'no TypeScript specifiers remain');
    assert.doesNotMatch(uiJs + coreJs, /:\s*(string|number|boolean)\b\s*[,)=]/, 'types were stripped');
    assert.equal((await fetch(`${srv.url}/chat.css`)).status, 200);
  } finally {
    await srv.close();
    await host.dispose();
  }
});

test('end to end: open the page, send a message through the real routes, see the streamed reply', async () => {
  const dist = buildPage();
  const session = new ScriptedSession();
  const host = new SessionHost(async () => session);
  const srv = await startServer({ host, staticDir: dist, port: 0 });
  let mounted: { ready: Promise<void>; stop(): void } | undefined;
  try {
    const html = await (await fetch(`${srv.url}/`)).text();
    const dom = new JSDOM(html, { url: `${srv.url}/` });
    const doc = dom.window.document;
    // Import the compiled module the page would load; it exposes mount() and does not auto-start under Node.
    const mod = (await import(pathToFileURL(join(dist, 'chat-ui.js')).href)) as {
      mount(d: Document, o: { fetch: typeof fetch; retryMs?: number }): { ready: Promise<void>; stop(): void };
    };
    const absolute = ((input: string, init?: RequestInit) => fetch(`${srv.url}${input}`, init)) as typeof fetch;
    mounted = mod.mount(doc, { fetch: absolute, retryMs: 50 });
    await mounted.ready;

    (doc.getElementById('input') as HTMLTextAreaElement).value = 'please read the page';
    doc.getElementById('composer')!.dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true }));

    await until(() => [...doc.querySelectorAll('#messages .message')].some((e) => e.textContent === 'Hello, world'));
    const texts = [...doc.querySelectorAll('#messages .message')].map((e) => e.textContent);
    assert.deepEqual(texts, ['please read the page', 'Hello, world']);
    await until(() => (doc.getElementById('input') as HTMLTextAreaElement).disabled === false);
    assert.equal(doc.getElementById('status')!.hidden, true);
    assert.ok(!doc.body.textContent!.includes('PAGE'), 'tool results never reach the page');

    // reload: a new page instance gets the conversation back from the service
    const dom2 = new JSDOM(html, { url: `${srv.url}/` });
    const again = mod.mount(dom2.window.document, { fetch: absolute, retryMs: 50 });
    await again.ready;
    assert.deepEqual([...dom2.window.document.querySelectorAll('#messages .message')].map((e) => e.textContent), ['please read the page', 'Hello, world']);
    again.stop();
  } finally {
    mounted?.stop();
    await srv.close();
    await host.dispose();
  }
});

test('end to end: while a propose tool waits, the page says approval is needed and offers no way to approve', async () => {
  const dist = buildPage();
  const session = new ScriptedSession();
  const host = new SessionHost(async () => session);
  const srv = await startServer({ host, staticDir: dist, port: 0 });
  let mounted: { ready: Promise<void>; stop(): void } | undefined;
  try {
    const html = await (await fetch(`${srv.url}/`)).text();
    const dom = new JSDOM(html, { url: `${srv.url}/` });
    const doc = dom.window.document;
    const mod = (await import(pathToFileURL(join(dist, 'chat-ui.js')).href)) as {
      mount(d: Document, o: { fetch: typeof fetch; retryMs?: number }): { ready: Promise<void>; stop(): void };
    };
    mounted = mod.mount(doc, { fetch: ((i: string, init?: RequestInit) => fetch(`${srv.url}${i}`, init)) as typeof fetch, retryMs: 50 });
    await mounted.ready;
    (doc.getElementById('input') as HTMLTextAreaElement).value = 'please fill the name';
    doc.getElementById('composer')!.dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true }));

    await session.approvalReached;
    await until(() => doc.getElementById('approval')!.hidden === false);
    assert.match(doc.getElementById('approval')!.textContent ?? '', /Waiting for your approval in the browser extension/);
    assert.ok(![...doc.querySelectorAll('button')].some((b) => /approve|accept|reject/i.test(b.textContent ?? '')));

    session.releaseApproval();
    await until(() => doc.getElementById('approval')!.hidden === true);
    await until(() => [...doc.querySelectorAll('#messages .message')].some((e) => e.textContent === 'Hello, world'));
  } finally {
    mounted?.stop();
    await srv.close();
    await host.dispose();
  }
});
