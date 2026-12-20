import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionHost, canonicalToolName, friendlyError, isApprovalTool } from '../services/agent-session/src/session-host.ts';
import type { AgentSessionLike, RawSessionEvent, ServiceEvent } from '../services/agent-session/src/types.ts';

/** A scriptable fake of a Pi session. */
class FakeSession implements AgentSessionLike {
  readonly listeners = new Set<(e: RawSessionEvent) => void>();
  readonly messages: unknown[] = [];
  disposed = false;
  abortCalls = 0;
  script: (text: string, s: FakeSession) => Promise<void> = async () => {};
  private release: (() => void) | undefined;

  emit(event: RawSessionEvent): void {
    for (const l of [...this.listeners]) l(event);
  }
  delta(delta: string): void {
    this.emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta } });
  }
  /** Blocks the run until `finish()` or `abort()`. */
  hold(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.release = resolve;
    });
  }
  finish(): void {
    this.release?.();
  }
  async prompt(text: string): Promise<void> {
    this.messages.push({ role: 'user', content: text });
    await this.script(text, this);
  }
  async abort(): Promise<void> {
    this.abortCalls++;
    this.release?.();
  }
  subscribe(l: (e: RawSessionEvent) => void): () => void {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  }
  dispose(): void {
    this.disposed = true;
  }
}

function setup(script?: FakeSession['script']) {
  const sessions: FakeSession[] = [];
  const host = new SessionHost(async () => {
    const s = new FakeSession();
    if (script) s.script = script;
    sessions.push(s);
    return s;
  });
  const events: ServiceEvent[] = [];
  host.subscribe((e) => events.push(e));
  return { host, sessions, events };
}
const types = (events: ServiceEvent[]): string[] => events.map((e) => e.type);

test('text-only run: run-start, text deltas, run-end', async () => {
  const { host, events } = setup(async (_t, s) => {
    s.delta('Hel');
    s.delta('lo');
    s.messages.push({ role: 'assistant', content: [{ type: 'text', text: 'Hello' }] });
  });
  assert.deepEqual(host.send('hi'), { ok: true });
  await host.whenIdle();
  assert.deepEqual(events, [
    { type: 'run-start' },
    { type: 'text-delta', delta: 'Hel' },
    { type: 'text-delta', delta: 'lo' },
    { type: 'run-end', aborted: false },
  ]);
  assert.equal(host.state, 'idle');
});

test('browser tool call: tool-start precedes and tool-end follows; propose tools are marked as awaiting approval', async () => {
  const { host, events } = setup(async (_t, s) => {
    s.emit({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'mcp__browser-control__read-page', args: { secret: 'x' } });
    s.emit({ type: 'tool_execution_end', toolCallId: 'c1', toolName: 'mcp__browser-control__read-page', result: { page: 'PRIVATE' }, isError: false });
    s.emit({ type: 'tool_execution_start', toolCallId: 'c2', toolName: 'mcp__browser-control__propose-write-field', args: { value: 'hunter2' } });
    s.emit({ type: 'tool_execution_end', toolCallId: 'c2', toolName: 'mcp__browser-control__propose-write-field', result: 'rejected', isError: true });
  });
  host.send('go');
  await host.whenIdle();
  assert.deepEqual(events.filter((e) => e.type.startsWith('tool')), [
    { type: 'tool-start', id: 'c1', name: 'mcp__browser-control__read-page', approval: false },
    { type: 'tool-end', id: 'c1', name: 'mcp__browser-control__read-page', ok: true },
    { type: 'tool-start', id: 'c2', name: 'mcp__browser-control__propose-write-field', approval: true },
    { type: 'tool-end', id: 'c2', name: 'mcp__browser-control__propose-write-field', ok: false },
  ]);
});

test('tool events never carry arguments or results', async () => {
  const { host, events } = setup(async (_t, s) => {
    s.emit({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'mcp__browser-control__propose-write-field', args: { value: 'hunter2' } });
    s.emit({ type: 'tool_execution_end', toolCallId: 'c1', toolName: 'mcp__browser-control__propose-write-field', result: 'PRIVATE-PAGE-TEXT', isError: false });
  });
  host.send('go');
  await host.whenIdle();
  const wire = JSON.stringify(events);
  assert.ok(!wire.includes('hunter2'));
  assert.ok(!wire.includes('PRIVATE-PAGE-TEXT'));
  for (const e of events.filter((x) => x.type.startsWith('tool'))) {
    assert.deepEqual(Object.keys(e).sort(), e.type === 'tool-start' ? ['approval', 'id', 'name', 'type'] : ['id', 'name', 'ok', 'type']);
  }
});

test('isApprovalTool recognises only browser-control propose tools, in either spelling', () => {
  assert.equal(isApprovalTool('mcp__browser-control__propose-click'), true);
  assert.equal(isApprovalTool('mcp__browser_control__propose_click'), true, 'the spelling Pi really uses');
  assert.equal(isApprovalTool('mcp__browser_control__propose_write_field'), true);
  assert.equal(isApprovalTool('mcp__browser-control__read-page'), false);
  assert.equal(isApprovalTool('mcp__browser_control__read_page'), false);
  assert.equal(isApprovalTool('mcp__other__propose-click'), false);
  assert.equal(isApprovalTool('propose-click'), false);
});

test('canonicalToolName normalises the underscore spelling and leaves other names alone', () => {
  assert.equal(canonicalToolName('mcp__browser_control__read_page'), 'mcp__browser-control__read-page');
  assert.equal(canonicalToolName('mcp__browser-control__read-page'), 'mcp__browser-control__read-page');
  assert.equal(canonicalToolName('bash'), 'bash');
  assert.equal(canonicalToolName('mcp__only'), 'mcp__only');
});

test('a degraded session (browser tools did not start) tells the user once, then still answers', async () => {
  const session = new FakeSession();
  session.script = async (_t, s) => s.delta('plain answer');
  Object.defineProperty(session, 'warning', { value: 'The browser tools could not be started.' });
  const host = new SessionHost(async () => session);
  const events: ServiceEvent[] = [];
  host.subscribe((e) => events.push(e));
  host.send('hi');
  await host.whenIdle();
  assert.deepEqual(types(events), ['run-start', 'error', 'text-delta', 'run-end']);
  assert.equal((events[1] as { message: string }).message, 'The browser tools could not be started.');
  events.length = 0;
  host.send('again');
  await host.whenIdle();
  assert.ok(!types(events).includes('error'), 'warned once per conversation');
});

test('a message while a run is active is rejected as busy and does not disturb the run', async () => {
  const { host, sessions, events } = setup(async (_t, s) => {
    s.delta('a');
    await s.hold();
    s.delta('b');
  });
  assert.deepEqual(host.send('first'), { ok: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(host.state, 'running');
  assert.deepEqual(host.send('second'), { ok: false, reason: 'busy' });
  sessions[0]!.finish();
  await host.whenIdle();
  assert.deepEqual(events.filter((e) => e.type === 'text-delta').map((e) => (e as { delta: string }).delta), ['a', 'b']);
  assert.equal(sessions[0]!.messages.filter((m) => (m as { role: string }).role === 'user').length, 1);
});

test('empty and whitespace-only messages are rejected without starting a run', () => {
  const { host, events } = setup();
  assert.deepEqual(host.send(''), { ok: false, reason: 'empty' });
  assert.deepEqual(host.send('   \n'), { ok: false, reason: 'empty' });
  assert.equal(events.length, 0);
  assert.equal(host.state, 'idle');
});

test('stop aborts the active run: run-end reports aborted, and the conversation is usable afterwards', async () => {
  const { host, sessions, events } = setup(async (_t, s) => {
    await s.hold();
  });
  host.send('long task');
  await new Promise((r) => setImmediate(r));
  assert.equal(await host.stop(), 'stopped');
  await host.whenIdle();
  assert.deepEqual(events.at(-1), { type: 'run-end', aborted: true });
  assert.ok(!types(events).includes('error'));
  assert.equal(sessions[0]!.abortCalls, 1);
  // usable again, same session
  sessions[0]!.script = async (_t, s) => s.delta('ok');
  assert.deepEqual(host.send('again'), { ok: true });
  await host.whenIdle();
  assert.equal(sessions.length, 1);
  assert.deepEqual(events.at(-1), { type: 'run-end', aborted: false });
});

test('stop when idle does nothing', async () => {
  const { host } = setup();
  assert.equal(await host.stop(), 'idle');
});

test('reset clears the conversation only when idle; it rejects while running', async () => {
  const { host, sessions } = setup(async (text, s) => {
    if (text !== 'hello') return; // the post-reset message answers immediately
    s.messages.push({ role: 'assistant', content: [{ type: 'text', text: 'hi there' }] });
    await s.hold();
  });
  host.send('hello');
  await new Promise((r) => setImmediate(r));
  assert.equal(host.reset(), 'busy');
  assert.equal(sessions[0]!.disposed, false);
  sessions[0]!.finish();
  await host.whenIdle();
  assert.equal(host.history().length, 2);
  assert.equal(host.reset(), 'ok');
  assert.equal(sessions[0]!.disposed, true);
  assert.deepEqual(host.history(), []);
  // next message starts a fresh session with no prior context
  host.send('new topic');
  await host.whenIdle();
  assert.equal(sessions.length, 2);
  assert.deepEqual(sessions[1]!.messages, [{ role: 'user', content: 'new topic' }]);
});

test('a new session is not created until the previous one has finished shutting down', async () => {
  const order: string[] = [];
  let releaseShutdown: () => void = () => {};
  let n = 0;
  const host = new SessionHost(async () => {
    n++;
    order.push(`create-${n}`);
    const s = new FakeSession();
    s.script = async (_t, ss) => ss.delta('x');
    if (n === 1) {
      s.dispose = (): Promise<void> => new Promise<void>((resolve) => {
        order.push('dispose-1-started');
        releaseShutdown = () => { order.push('dispose-1-finished'); resolve(); };
      });
    }
    return s;
  });
  host.send('a');
  await host.whenIdle();
  assert.equal(host.reset(), 'ok');
  host.send('b');
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(order, ['create-1', 'dispose-1-started'], 'second session waits for the first to finish shutting down');
  releaseShutdown();
  await host.whenIdle();
  assert.deepEqual(order, ['create-1', 'dispose-1-started', 'dispose-1-finished', 'create-2']);
});

test('history is user and assistant text only, in order', async () => {
  const { host } = setup(async (text, s) => {
    s.messages.push({ role: 'assistant', content: [
      { type: 'thinking', thinking: 'secret reasoning' },
      { type: 'toolCall', name: 'mcp__browser-control__read-page', arguments: { token: 'abc' } },
    ] });
    s.messages.push({ role: 'toolResult', content: [{ type: 'text', text: 'PRIVATE PAGE TEXT' }] });
    s.messages.push({ role: 'assistant', content: [{ type: 'text', text: `You said ${text}` }, { type: 'text', text: '!' }] });
  });
  host.send('hello');
  await host.whenIdle();
  assert.deepEqual(host.history(), [
    { role: 'user', text: 'hello' },
    { role: 'assistant', text: 'You said hello!' },
  ]);
  assert.ok(!JSON.stringify(host.history()).includes('PRIVATE'));
});

test('history supports user messages given as text parts', async () => {
  const { host, sessions } = setup();
  host.send('x');
  await host.whenIdle();
  sessions[0]!.messages.push({ role: 'user', content: [{ type: 'text', text: 'part one ' }, { type: 'text', text: 'two' }] });
  assert.deepEqual(host.history().at(-1), { role: 'user', text: 'part one two' });
});

test('an error thrown by the model becomes an error event, run-end, and a usable host', async () => {
  let fail = true;
  const { host, events } = setup(async (_t, s) => {
    if (fail) throw new Error('fetch failed: ECONNREFUSED 10.0.0.1:8081');
    s.delta('fine');
  });
  host.send('hi');
  await host.whenIdle();
  const err = events.find((e) => e.type === 'error') as { message: string };
  assert.match(err.message, /could not be reached/);
  assert.ok(!err.message.includes('10.0.0.1'), 'no internals in the message');
  assert.deepEqual(events.at(-1), { type: 'run-end', aborted: false });
  assert.equal(host.state, 'idle');
  fail = false;
  events.length = 0;
  host.send('again');
  await host.whenIdle();
  assert.ok(types(events).includes('text-delta'));
});

test('a model error reported in the message (not thrown) is surfaced once', async () => {
  const { host, events } = setup(async (_t, s) => {
    s.emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: 'connect ECONNREFUSED' } });
    s.emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: 'connect ECONNREFUSED' } });
  });
  host.send('hi');
  await host.whenIdle();
  assert.equal(events.filter((e) => e.type === 'error').length, 1);
});

test('failure to create the session is reported and leaves the host usable', async () => {
  let n = 0;
  const host = new SessionHost(async () => {
    n++;
    if (n === 1) throw new Error('could not start the browser tools');
    return new FakeSession();
  });
  const events: ServiceEvent[] = [];
  host.subscribe((e) => events.push(e));
  host.send('hi');
  await host.whenIdle();
  assert.deepEqual(types(events), ['run-start', 'error', 'run-end']);
  assert.equal(host.state, 'idle');
  host.send('retry');
  await host.whenIdle();
  assert.equal(n, 2);
});

test('a throwing listener does not break the run; unsubscribe stops delivery', async () => {
  const { host } = setup(async (_t, s) => s.delta('x'));
  const seen: string[] = [];
  host.subscribe(() => {
    throw new Error('bad listener');
  });
  const off = host.subscribe((e) => seen.push(e.type));
  host.send('a');
  await host.whenIdle();
  assert.deepEqual(seen, ['run-start', 'text-delta', 'run-end']);
  off();
  seen.length = 0;
  host.send('b');
  await host.whenIdle();
  assert.deepEqual(seen, []);
});

test('dispose stops a running run and releases the session', async () => {
  const { host, sessions } = setup(async (_t, s) => {
    await s.hold();
  });
  host.send('x');
  await new Promise((r) => setImmediate(r));
  await host.dispose();
  assert.equal(host.state, 'idle');
  assert.equal(sessions[0]!.disposed, true);
});

test('friendlyError maps common failures to plain language and trims the rest', () => {
  assert.match(friendlyError(new Error('ECONNREFUSED')), /could not be reached/);
  assert.match(friendlyError(new Error('401 Unauthorized')), /credentials/);
  assert.equal(friendlyError(undefined), 'Something went wrong while answering.');
  assert.ok(friendlyError(new Error('x'.repeat(1000))).length < 260);
});

// ---- eager start (browser tools and pairing code before the first message)

test('warmUp creates the session once, without any run, and a message then reuses it', async () => {
  let created = 0;
  const host = new SessionHost(async () => {
    created++;
    const s = new FakeSession();
    s.script = async (_t, ss) => ss.delta('hi');
    return s;
  });
  const events: ServiceEvent[] = [];
  host.subscribe((e) => events.push(e));
  await host.warmUp();
  assert.equal(created, 1);
  assert.deepEqual(events, [], 'no run events for a warm-up');
  assert.equal(host.state, 'idle');
  host.send('hello');
  await host.whenIdle();
  assert.equal(created, 1, 'the warmed session was used');
});

test('a message sent while the session is still starting shares that start (one session, not two)', async () => {
  let created = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const host = new SessionHost(async () => {
    created++;
    await gate;
    return new FakeSession();
  });
  const warming = host.warmUp();
  host.send('early');
  await new Promise((r) => setTimeout(r, 20));
  release();
  await warming;
  await host.whenIdle();
  assert.equal(created, 1);
});

test('a degraded session warns once per conversation at the first run, not at warm-up', async () => {
  const mk = (): FakeSession => {
    const s = new FakeSession();
    Object.defineProperty(s, 'warning', { value: 'tools down' });
    return s;
  };
  const host = new SessionHost(async () => mk(), { eager: true });
  const events: ServiceEvent[] = [];
  host.subscribe((e) => events.push(e));
  const errorCount = (): number => events.filter((e) => e.type === 'error').length;
  await host.warmUp();
  assert.equal(events.length, 0);
  host.send('a');
  await host.whenIdle();
  assert.equal(errorCount(), 1);
  events.length = 0;
  assert.equal(host.reset(), 'ok');
  await host.whenIdle();
  host.send('b');
  await host.whenIdle();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(errorCount(), 1, 'warned again for the new conversation');
});

test('eager reset starts the next session right away, after the old one has shut down', async () => {
  const order: string[] = [];
  let n = 0;
  const host = new SessionHost(async () => {
    const id = ++n;
    order.push(`create-${id}`);
    const s = new FakeSession();
    s.dispose = async (): Promise<void> => {
      await new Promise((r) => setTimeout(r, 20));
      order.push(`disposed-${id}`);
    };
    return s;
  }, { eager: true });
  await host.warmUp();
  assert.equal(host.reset(), 'ok');
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(order, ['create-1', 'disposed-1', 'create-2']);
});

test('without the eager option a reset does not create a session', async () => {
  let n = 0;
  const host = new SessionHost(async () => { n++; return new FakeSession(); });
  host.send('x');
  await host.whenIdle();
  host.reset();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(n, 1);
});

test('resetting while the session is still starting discards that session and starts a fresh one', async () => {
  const sessions: FakeSession[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const host = new SessionHost(async () => {
    const s = new FakeSession();
    sessions.push(s);
    if (sessions.length === 1) await gate;
    return s;
  }, { eager: true });
  const first = host.warmUp();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(host.reset(), 'ok');
  release();
  await first;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0]!.disposed, true, 'the abandoned session was released');
  assert.equal(sessions[1]!.disposed, false);
});

test('dispose while a session is starting releases it (no helper processes left behind)', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const session = new FakeSession();
  const host = new SessionHost(async () => { await gate; return session; });
  void host.warmUp();
  await new Promise((r) => setTimeout(r, 10));
  const closing = host.dispose();
  release();
  await closing;
  assert.equal(session.disposed, true);
});

test('a failed warm-up is reported, and the first message retries', async () => {
  let n = 0;
  const errors: string[] = [];
  const host = new SessionHost(async () => {
    n++;
    if (n === 1) throw new Error('browser tools could not start');
    const s = new FakeSession();
    s.script = async (_t, ss) => ss.delta('ok');
    return s;
  }, { onStartError: (e) => errors.push((e as Error).message) });
  await host.warmUp();
  assert.deepEqual(errors, ['browser tools could not start']);
  const events: ServiceEvent[] = [];
  host.subscribe((e) => events.push(e));
  host.send('retry');
  await host.whenIdle();
  assert.equal(n, 2);
  assert.ok(events.some((e) => e.type === 'text-delta'));
});

// ---------------------------------------------------------------------------
// One conversation per user: owner fixed at construction, own approvals, shared model gate

import { InferenceGate } from '../services/agent-session/src/inference-gate.ts';
import type { SessionContext } from '../services/agent-session/src/types.ts';

const okScript: FakeSession['script'] = async (_t, s) => { s.messages.push({ role: 'assistant', content: [{ type: 'text', text: 'ok' }] }); };

function hostFor(owner: string | undefined, gate: InferenceGate | undefined, session: FakeSession, extra: Record<string, unknown> = {}) {
  const contexts: SessionContext[] = [];
  const host = new SessionHost(async (ctx) => { contexts.push(ctx); return session; }, {
    ...(owner !== undefined ? { owner, ownerName: owner.toUpperCase() } : {}),
    ...(gate ? { gate } : {}),
    ...extra,
  });
  return { host, contexts };
}

test('the owner is fixed at construction and never changed by who sends or resets', async () => {
  const s = new FakeSession(); s.script = okScript;
  const { host } = hostFor('alice', undefined, s);
  assert.equal(host.ownerUserId, 'alice');
  host.send('hello', 'someone-else');
  await host.whenIdle();
  assert.equal(host.ownerUserId, 'alice');
  assert.equal(host.lastUserId, 'someone-else');
  assert.equal(host.reset(), 'ok');
  assert.equal(host.ownerUserId, 'alice');
});

test('the session is built for the owner with the conversation\'s own approval channel', async () => {
  const s = new FakeSession(); s.script = okScript;
  const { host, contexts } = hostFor('alice', undefined, s);
  assert.equal(contexts.length, 0, 'nothing is created until the first message');
  host.send('hi');
  await host.whenIdle();
  assert.equal(contexts.length, 1);
  assert.equal(contexts[0]!.userId, 'alice');
  assert.equal(contexts[0]!.approvals, host.approvals);
  const noOwner = hostFor(undefined, undefined, Object.assign(new FakeSession(), { script: okScript }));
  noOwner.host.send('hi');
  await noOwner.host.whenIdle();
  assert.equal(noOwner.contexts[0]!.userId, null);
});

test('approval proposals reach only this conversation\'s listeners, and only its owner\'s decisions count', async () => {
  const a = hostFor('alice', undefined, new FakeSession()).host;
  const b = hostFor('bob', undefined, new FakeSession()).host;
  const seenA: ServiceEvent[] = [];
  const seenB: ServiceEvent[] = [];
  a.subscribe((e) => seenA.push(e));
  b.subscribe((e) => seenB.push(e));
  const waiting = a.approvals.request({ tool: 't', description: 'Do it', timeoutMs: 5000 });
  const id = a.approvals.pending()[0]!.id;
  assert.deepEqual(seenA.map((e) => e.type), ['approval-request']);
  assert.deepEqual(seenB, []);
  assert.deepEqual(a.pendingApprovals().map((e) => e.type), ['approval-request']);
  assert.deepEqual(b.pendingApprovals(), []);
  assert.equal(b.decideApproval(id, 'approve'), 'unknown', 'bob cannot decide alice\'s proposal');
  assert.equal(a.approvals.pending().length, 1);
  assert.equal(a.decideApproval(id, 'approve'), 'ok');
  assert.equal(await waiting, 'approved');
  assert.deepEqual(seenA.map((e) => e.type), ['approval-request', 'approval-resolved']);
});

test('a new conversation cancels proposals still waiting in it', async () => {
  const s = new FakeSession();
  const { host } = hostFor('alice', undefined, s);
  const waiting = host.approvals.request({ tool: 't', description: 'd', timeoutMs: 5000 });
  assert.equal(host.reset(), 'ok');
  assert.equal(await waiting, 'cancelled');
});

test('a session with a tools status tells the page when the conversation starts, before any message, and says so once', async () => {
  const make = (available: boolean): FakeSession => {
    const s = new FakeSession();
    s.script = async (_t, st) => st.delta('ok');
    Object.defineProperty(s, 'toolsStatus', { value: available ? { available: true } : { available: false, message: 'No browser right now.' } });
    Object.defineProperty(s, 'warning', { value: available ? undefined : 'No browser right now.' });
    return s;
  };
  const sessions = [make(false), make(true)];
  const host = new SessionHost(async () => sessions.shift()!, { eager: true });
  const events: ServiceEvent[] = [];
  host.subscribe((e) => events.push(e));
  await host.warmUp();
  assert.deepEqual(events, [{ type: 'tools-status', available: false, message: 'No browser right now.' }]);
  assert.deepEqual(host.toolsStatus(), { available: false, message: 'No browser right now.' });
  host.send('hi');
  await host.whenIdle();
  assert.ok(!types(events).includes('error'), 'no second, duplicate error on the first message');

  events.length = 0;
  host.reset();
  await host.warmUp();
  assert.deepEqual(events, [{ type: 'tools-status', available: true }], 'a new conversation reports its own status');
  assert.deepEqual(host.toolsStatus(), { available: true });
});

// ---------------------------------------------------------------------------
// The local model serves one run at a time (design D6) and a stuck run is stopped (D6c)

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 15));

test('a second user is refused while another user\'s run holds the model, with the holder named; it is free again afterwards', async () => {
  const gate = new InferenceGate();
  const sa = new FakeSession(); sa.script = () => sa.hold();
  const sb = new FakeSession(); sb.script = okScript;
  const a = hostFor('alice', gate, sa).host;
  const b = hostFor('bob', gate, sb).host;
  assert.deepEqual(a.send('hello'), { ok: true });
  await settle();
  const refused = b.send('me too');
  assert.equal(refused.ok, false);
  assert.ok(!refused.ok && refused.reason === 'model-busy' && refused.holder.displayName === 'ALICE');
  assert.equal(b.state, 'idle', 'bob\'s conversation is unchanged and no run started');
  assert.equal(sb.messages.length, 0);
  // bob can still read his conversation and reset it while alice holds the model
  assert.deepEqual(b.history(), []);
  assert.equal(b.reset(), 'ok');
  sa.finish();
  await a.whenIdle();
  assert.equal(b.send('now?').ok, true);
  await b.whenIdle();
  assert.equal(gate.current(), undefined, 'released when bob\'s run ended');
});

test('the model is released when the holder stops the run or the run fails', async () => {
  const gate = new InferenceGate();
  const s1 = new FakeSession(); s1.script = () => s1.hold();
  const a = hostFor('alice', gate, s1).host;
  a.send('hi');
  assert.equal(gate.current()?.displayName, 'ALICE');
  await settle();
  await a.stop();
  await a.whenIdle();
  assert.equal(gate.current(), undefined);

  const s2 = new FakeSession(); s2.script = async () => { throw new Error('model exploded'); };
  const b = hostFor('bob', gate, s2).host;
  b.send('hi');
  await b.whenIdle();
  assert.equal(gate.current(), undefined);
});

test('the model stays held while a run waits for an approval', async () => {
  const gate = new InferenceGate();
  const s = new FakeSession();
  const a = hostFor('alice', gate, s).host;
  s.script = async () => { await a.approvals.request({ tool: 't', description: 'd', timeoutMs: 5000 }); };
  a.send('do it');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(a.approvals.pending().length, 1);
  assert.equal(gate.current()?.displayName, 'ALICE');
  assert.equal(hostFor('bob', gate, new FakeSession()).host.send('x').ok, false);
  a.decideApproval(a.approvals.pending()[0]!.id, 'approve');
  await a.whenIdle();
  assert.equal(gate.current(), undefined);
});

test('a run that goes on too long is stopped, the model is released and the conversation stays usable', async () => {
  const gate = new InferenceGate();
  const stuck = new FakeSession(); stuck.script = () => stuck.hold();
  const { host } = hostFor('alice', gate, stuck, { maxRunMs: 60 });
  const events: ServiceEvent[] = [];
  host.subscribe((e) => events.push(e));
  host.send('hang forever');
  await host.whenIdle();
  assert.equal(stuck.abortCalls, 1, 'the run was aborted like a stop');
  assert.equal(gate.current(), undefined);
  assert.equal(host.state, 'idle');
  assert.ok(events.some((e) => e.type === 'error' && /took too long/.test(e.message)), JSON.stringify(events));
  assert.deepEqual(events.at(-1), { type: 'run-end', aborted: true });
  const bob = hostFor('bob', gate, Object.assign(new FakeSession(), { script: okScript })).host;
  assert.equal(bob.send('x').ok, true, 'another user can proceed');
  await bob.whenIdle();
  stuck.script = okScript;
  assert.equal(host.send('again').ok, true, 'the same conversation accepts a new message');
  await host.whenIdle();
});

test('a run that ignores the abort is given up on after a grace period so the model is not held for good', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = new InferenceGate();
  const never = new FakeSession();
  never.script = () => new Promise<void>(() => {});
  never.abort = async () => { never.abortCalls++; };
  const { host } = hostFor('alice', gate, never, { maxRunMs: 1000 });
  const events: ServiceEvent[] = [];
  host.subscribe((e) => events.push(e));
  host.send('hang');
  await Promise.resolve();
  t.mock.timers.tick(1000);
  assert.equal(host.state, 'running', 'still waiting for the abort');
  t.mock.timers.tick(5000);
  assert.equal(host.state, 'idle');
  assert.equal(gate.current(), undefined);
  assert.deepEqual(events.at(-1), { type: 'run-end', aborted: true });
  never.script = okScript;
  assert.equal(host.send('later').ok, true, 'a later run is not ended by the abandoned one');
});
