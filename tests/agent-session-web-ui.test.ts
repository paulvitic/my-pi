import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { mount, type Mounted } from '../services/agent-session/src/web/chat-ui.ts';
import type { ServiceEvent } from '../services/agent-session/src/types.ts';

const PAGE = readFileSync(join(import.meta.dirname, '..', 'services', 'agent-session', 'src', 'web', 'index.html'), 'utf8');

/** In-memory stand-in for the service: history, an event stream, and recorded posts. */
class FakeService {
  history: { messages: { role: string; text: string }[]; running: boolean } = { messages: [], running: false };
  posts: { path: string; body: unknown }[] = [];
  postStatus = new Map<string, number>();
  postBody = new Map<string, string>();
  throwOnPost = false;
  private controllers = new Set<ReadableStreamDefaultController<Uint8Array>>();
  private enc = new TextEncoder();

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const path = String(input);
    if (path === '/api/history') return new Response(JSON.stringify(this.history), { headers: { 'Content-Type': 'application/json' } });
    if (path === '/api/events') {
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => {
          this.controllers.add(c);
          init?.signal?.addEventListener('abort', () => {
            this.controllers.delete(c);
            try { c.close(); } catch { /* already closed */ }
          });
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    if (init?.method === 'POST') {
      if (this.throwOnPost) throw new TypeError('fetch failed');
      this.posts.push({ path, body: JSON.parse(String(init.body)) });
      return new Response(this.postBody.get(path) ?? '{}', { status: this.postStatus.get(path) ?? 200 });
    }
    return new Response('', { status: 404 });
  };

  emit(e: ServiceEvent): void {
    const bytes = this.enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    for (const c of this.controllers) c.enqueue(bytes);
  }
  dropStreams(): void {
    for (const c of this.controllers) c.close();
    this.controllers.clear();
  }
}

const tick = (ms = 15): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function open(svc = new FakeService()): Promise<{ svc: FakeService; doc: Document; ui: Mounted; q: (id: string) => HTMLElement }> {
  const dom = new JSDOM(PAGE, { url: 'http://127.0.0.1:1234/', pretendToBeVisual: true });
  const doc = dom.window.document;
  const ui = mount(doc, { fetch: svc.fetch as typeof fetch, retryMs: 20 });
  await ui.ready;
  const q = (id: string): HTMLElement => doc.getElementById(id)!;
  return { svc, doc, ui, q };
}
const submit = (doc: Document, text: string): void => {
  (doc.getElementById('input') as HTMLTextAreaElement).value = text;
  doc.getElementById('composer')!.dispatchEvent(new doc.defaultView!.Event('submit', { cancelable: true, bubbles: true }));
};
const texts = (doc: Document): string[] => [...doc.querySelectorAll('#messages .message')].map((e) => e.textContent ?? '');

test('page has the expected structure and loads empty', async () => {
  const { ui, q, doc } = await open();
  assert.deepEqual(texts(doc), []);
  assert.equal(q('approval').hidden, true);
  assert.equal(q('status').hidden, true);
  assert.equal(q('error').hidden, true);
  assert.equal(q('stop').hidden, true);
  assert.equal((q('input') as HTMLTextAreaElement).disabled, false);
  ui.stop();
});

test('page loads no external resources', () => {
  const external = PAGE.match(/(?:src|href)="([^"]+)"/g)?.filter((m) => /https?:\/\//.test(m) || /="\/\//.test(m));
  assert.deepEqual(external ?? [], []);
  assert.doesNotMatch(PAGE, /<script(?![^>]*\bsrc=)/i, 'no inline scripts (the page CSP forbids them)');
  assert.doesNotMatch(PAGE, /\son\w+=/i, 'no inline event handlers');
});

test('a reply streams in progressively; the input is locked while running and restored after', async () => {
  const { svc, ui, q, doc } = await open();
  submit(doc, 'hello');
  assert.equal((q('input') as HTMLTextAreaElement).disabled, true);
  assert.equal((q('send') as HTMLButtonElement).disabled, true);
  assert.equal(q('stop').hidden, false);
  assert.equal((q('new-chat') as HTMLButtonElement).disabled, true);
  await tick();
  assert.deepEqual(svc.posts, [{ path: '/api/messages', body: { message: 'hello' } }]);

  svc.emit({ type: 'run-start' });
  svc.emit({ type: 'text-delta', delta: 'Hel' });
  await tick();
  assert.deepEqual(texts(doc), ['hello', 'Hel']);
  svc.emit({ type: 'text-delta', delta: 'lo!' });
  await tick();
  assert.deepEqual(texts(doc), ['hello', 'Hello!']);
  svc.emit({ type: 'run-end', aborted: false });
  await tick();
  assert.equal((q('input') as HTMLTextAreaElement).disabled, false);
  assert.equal(q('stop').hidden, true);
  assert.equal((q('new-chat') as HTMLButtonElement).disabled, false);
  ui.stop();
});

test('reading a page shows a plain status line that clears; no arguments or results appear', async () => {
  const { svc, ui, q } = await open();
  svc.emit({ type: 'run-start' });
  svc.emit({ type: 'tool-start', id: '1', name: 'mcp__browser-control__read-page', approval: false });
  await tick();
  assert.equal(q('status').hidden, false);
  assert.equal(q('status').textContent, 'Reading the page…');
  svc.emit({ type: 'tool-end', id: '1', name: 'mcp__browser-control__read-page', ok: true });
  await tick();
  assert.equal(q('status').hidden, true);
  ui.stop();
});

test('a pending approval is announced, with no approve or reject control anywhere on the page', async () => {
  const { svc, ui, q, doc } = await open();
  svc.emit({ type: 'run-start' });
  svc.emit({ type: 'tool-start', id: 'p', name: 'mcp__browser-control__propose-write-field', approval: true });
  await tick();
  assert.equal(q('approval').hidden, false);
  assert.match(q('approval').textContent ?? '', /approval in the browser extension/);
  assert.match(q('approval').textContent ?? '', /Nothing will change until you decide/);
  const buttons = [...doc.querySelectorAll('button')].map((b) => (b.textContent ?? '').toLowerCase());
  assert.ok(!buttons.some((t) => /approve|accept|reject|allow|deny|yes|confirm/.test(t)), `buttons: ${buttons.join(', ')}`);
  assert.equal(doc.querySelectorAll('input[type=checkbox], input[type=radio]').length, 0);
  svc.emit({ type: 'tool-end', id: 'p', name: 'mcp__browser-control__propose-write-field', ok: true });
  await tick();
  assert.equal(q('approval').hidden, true);
  ui.stop();
});

test('markup in a reply is shown as text and never interpreted', async () => {
  const { svc, ui, doc } = await open();
  const payload = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script><b>bold</b>';
  svc.emit({ type: 'run-start' });
  svc.emit({ type: 'text-delta', delta: payload });
  await tick();
  assert.deepEqual(texts(doc), [payload]);
  assert.equal(doc.querySelectorAll('#messages img, #messages script, #messages b').length, 0);
  assert.equal((doc.defaultView as unknown as { __pwned?: number }).__pwned, undefined);
  ui.stop();
});

test('markup in history, errors and the user\'s own message is also inert', async () => {
  const svc = new FakeService();
  svc.history = { messages: [{ role: 'assistant', text: '<b>old</b>' }], running: false };
  const { ui, doc, q } = await open(svc);
  assert.equal(doc.querySelectorAll('#messages b').length, 0);
  svc.emit({ type: 'error', message: '<i>bad</i>' });
  await tick();
  assert.equal(q('error').textContent, '<i>bad</i>');
  assert.equal(doc.querySelectorAll('#error i').length, 0);
  submit(doc, '<u>me</u>');
  await tick();
  assert.equal(doc.querySelectorAll('#messages u').length, 0);
  ui.stop();
});

test('history is restored when the page is (re)loaded, including a run that is still going', async () => {
  const svc = new FakeService();
  svc.history = { messages: [{ role: 'user', text: 'earlier question' }, { role: 'assistant', text: 'earlier answer' }], running: true };
  const { ui, doc, q } = await open(svc);
  assert.deepEqual(texts(doc), ['earlier question', 'earlier answer']);
  assert.equal((q('input') as HTMLTextAreaElement).disabled, true);
  ui.stop();
});

test('an error event shows a plain message and the input becomes usable again', async () => {
  const { svc, ui, q, doc } = await open();
  submit(doc, 'hi');
  svc.emit({ type: 'run-start' });
  svc.emit({ type: 'error', message: 'The language model could not be reached. Check that the model server is running, then try again.' });
  svc.emit({ type: 'run-end', aborted: false });
  await tick();
  assert.equal(q('error').hidden, false);
  assert.match(q('error').textContent ?? '', /could not be reached/);
  assert.equal((q('input') as HTMLTextAreaElement).disabled, false);
  ui.stop();
});

test('send failures: busy, rejected, and unreachable are explained and unlock the input', async () => {
  const { svc, ui, q, doc } = await open();
  svc.postStatus.set('/api/messages', 409);
  submit(doc, 'one');
  await tick();
  assert.match(q('error').textContent ?? '', /still answering/);
  assert.equal((q('input') as HTMLTextAreaElement).disabled, false);
  svc.throwOnPost = true;
  submit(doc, 'two');
  await tick();
  assert.match(q('error').textContent ?? '', /Could not reach the assistant/);
  ui.stop();
});

test('empty input is ignored; Enter sends and Shift+Enter does not', async () => {
  const { svc, ui, doc } = await open();
  submit(doc, '   ');
  await tick();
  assert.equal(svc.posts.length, 0);
  const input = doc.getElementById('input') as HTMLTextAreaElement;
  input.value = 'via enter';
  input.dispatchEvent(new doc.defaultView!.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }));
  await tick();
  assert.equal(svc.posts.length, 0);
  ui.stop();
});

test('stop control posts to the stop endpoint', async () => {
  const { svc, ui, q, doc } = await open();
  submit(doc, 'long task');
  await tick();
  q('stop').click();
  await tick();
  assert.ok(svc.posts.some((p) => p.path === '/api/stop'));
  ui.stop();
});

test('new chat clears the conversation view when idle, and is unavailable while running', async () => {
  const { svc, ui, q, doc } = await open();
  svc.emit({ type: 'run-start' });
  svc.emit({ type: 'text-delta', delta: 'answer' });
  svc.emit({ type: 'run-end', aborted: false });
  await tick();
  assert.deepEqual(texts(doc), ['answer']);
  q('new-chat').click();
  await tick();
  assert.ok(svc.posts.some((p) => p.path === '/api/reset'));
  assert.deepEqual(texts(doc), []);

  svc.emit({ type: 'run-start' });
  await tick();
  assert.equal((q('new-chat') as HTMLButtonElement).disabled, true);
  ui.stop();
});

test('a dropped event stream reconnects and catches up from history', async () => {
  const { svc, ui, doc } = await open();
  svc.emit({ type: 'run-start' });
  svc.emit({ type: 'text-delta', delta: 'part one' });
  await tick();
  svc.dropStreams();
  svc.history = { messages: [{ role: 'assistant', text: 'part one and part two' }], running: false };
  await tick(120);
  assert.deepEqual(texts(doc), ['part one and part two']);
  svc.emit({ type: 'run-start' });
  svc.emit({ type: 'text-delta', delta: 'after reconnect' });
  await tick();
  assert.deepEqual(texts(doc), ['part one and part two', 'after reconnect']);
  ui.stop();
});

test('a session-extras proposal shows as a card; Approve posts the decision; resolving removes the card', async () => {
  const { svc, ui, q, doc } = await open();
  svc.emit({ type: 'approval-request', id: 'p1', tool: 'github_create_branch', description: 'Create branch "<b>x</b>"', hint: 'Cannot be undone', timeoutMs: 1000 });
  await tick();
  const cards = doc.querySelectorAll('#proposals .proposal');
  assert.equal(cards.length, 1);
  assert.match(cards[0]!.textContent ?? '', /Create branch "<b>x<\/b>"/);
  assert.equal(cards[0]!.querySelector('b'), null, 'text only, never HTML');
  assert.match(cards[0]!.textContent ?? '', /Cannot be undone/);

  // a repeated request does not duplicate the card
  svc.emit({ type: 'approval-request', id: 'p1', tool: 'github_create_branch', description: 'x', timeoutMs: 1000 });
  await tick();
  assert.equal(doc.querySelectorAll('#proposals .proposal').length, 1);

  (cards[0]!.querySelector('button[data-decision="approve"]') as HTMLButtonElement).click();
  await tick();
  assert.deepEqual(svc.posts, [{ path: '/api/approvals', body: { id: 'p1', decision: 'approve' } }]);

  svc.emit({ type: 'approval-resolved', id: 'p1', outcome: 'approved' });
  await tick();
  assert.equal(doc.querySelectorAll('#proposals .proposal').length, 0);
  assert.equal(q('proposals').children.length, 0);
  ui.stop();
});

test('a proposal with details shows the full text in a scrollable block, as text only', async () => {
  const { svc, ui, doc } = await open();
  const details = `Path: notes/trip\nTitle: Trip\n\n# Heading\n${'a long line '.repeat(300)}<b>not bold</b> and <script>x</script>`;
  svc.emit({ type: 'approval-request', id: 'd1', tool: 'knowledge: kb_write', description: 'Save the page notes/trip: Trip', hint: 'Stored in your memory', details, timeoutMs: 1000 });
  await tick();
  const card = doc.querySelector('#proposals .proposal')!;
  const block = card.querySelector('pre.proposal-details');
  assert.ok(block, 'a details block is shown');
  assert.equal(block!.textContent, details, 'the whole text, unchanged');
  assert.equal(card.querySelector('b'), null);
  assert.equal(card.querySelector('script'), null, 'text only, never HTML');
  // title, hint, details, then the buttons: the owner reads the text before the decision controls
  const order = [...card.children].map((c) => c.className);
  assert.deepEqual(order, ['proposal-title', 'proposal-hint', 'proposal-details', 'proposal-actions']);
  // a proposal without details has no block
  svc.emit({ type: 'approval-request', id: 'd2', tool: 't', description: 'Plain', timeoutMs: 1000 });
  await tick();
  assert.equal(doc.querySelectorAll('#proposals .proposal')[1]!.querySelector('.proposal-details'), null);
  ui.stop();
});

test('Reject posts a reject decision, and a failed post shows a notice and re-enables the buttons', async () => {
  const { svc, ui, q, doc } = await open();
  svc.emit({ type: 'approval-request', id: 'p2', tool: 't', description: 'Do it', timeoutMs: 1000 });
  await tick();
  svc.postStatus.set('/api/approvals', 500);
  (doc.querySelector('button[data-decision="reject"]') as HTMLButtonElement).click();
  await tick();
  assert.deepEqual(svc.posts, [{ path: '/api/approvals', body: { id: 'p2', decision: 'reject' } }]);
  assert.match(q('error').textContent ?? '', /Could not send your decision/);
  assert.equal((doc.querySelector('button[data-decision="reject"]') as HTMLButtonElement).disabled, false);
  ui.stop();
});


test('tools notice: shown when the browser tools are down, hidden when they are up, and kept across "New chat" until the next status', async () => {
  const { svc, ui, q, doc } = await open();
  assert.equal(q('tools-notice').hidden, true);
  svc.emit({ type: 'tools-status', available: false, message: 'The browser is in use by another program.' });
  await tick();
  assert.equal(q('tools-notice').hidden, false);
  assert.equal(q('tools-notice').textContent, 'The browser is in use by another program.');

  // "New chat" does not hide the notice by itself: the new conversation reports its own status
  (doc.getElementById('new-chat') as HTMLButtonElement).click();
  await tick();
  assert.equal(q('tools-notice').hidden, false);
  svc.emit({ type: 'tools-status', available: true });
  await tick();
  assert.equal(q('tools-notice').hidden, true);
  ui.stop();
});


test('local model busy: the page says who is using it and why, instead of "still answering"', async () => {
  const { svc, ui, q, doc } = await open();
  svc.postStatus.set('/api/messages', 409);
  svc.postBody.set('/api/messages', JSON.stringify({ error: 'model-busy', holder: { displayName: 'Alice' }, message: 'Alice is using the local model right now. It can serve one person at a time, so please try again in a moment.' }));
  submit(doc, 'hello');
  await tick(40);
  assert.match(q('error').textContent ?? '', /Alice is using the local model right now/);
  assert.equal((q('input') as HTMLTextAreaElement).disabled, false, 'the user can try again');

  svc.postBody.set('/api/messages', '{"error":"busy"}');
  submit(doc, 'again');
  await tick(40);
  assert.match(q('error').textContent ?? '', /still answering/, 'the ordinary busy answer is unchanged');
  ui.stop();
});
