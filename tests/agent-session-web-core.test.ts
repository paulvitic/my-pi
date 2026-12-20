import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APPROVAL_MESSAGE, awaitingApproval, createSseParser, describeModelBusy, describeSendFailure, initialState, reduce, statusLine, toolLabel,
  type ChatEvent, type ChatState, type ClientAction,
} from '../services/agent-session/src/web/chat-core.ts';
import type { ServiceEvent } from '../services/agent-session/src/types.ts';

// Compile-time guard: every service event is a valid page event (the page mirrors the type).
const _assignable = (e: ServiceEvent): ChatEvent => e;
void _assignable;

const run = (events: (ChatEvent | ClientAction)[], from: ChatState = initialState()): ChatState => events.reduce(reduce, from);

test('streamed text accumulates into one assistant message', () => {
  const s = run([{ type: 'user-message', text: 'hi' }, { type: 'run-start' }, { type: 'text-delta', delta: 'Hel' }, { type: 'text-delta', delta: 'lo' }, { type: 'run-end', aborted: false }]);
  assert.deepEqual(s.messages, [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello' }]);
  assert.equal(s.running, false);
  assert.equal(s.error, null);
});

test('text after a tool call starts a new assistant message', () => {
  const s = run([
    { type: 'run-start' }, { type: 'text-delta', delta: 'Let me look.' },
    { type: 'tool-start', id: '1', name: 'mcp__browser-control__read-page', approval: false },
    { type: 'tool-end', id: '1', name: 'mcp__browser-control__read-page', ok: true },
    { type: 'text-delta', delta: 'Done.' },
  ]);
  assert.deepEqual(s.messages.map((m) => m.text), ['Let me look.', 'Done.']);
});

test('input is locked from sending until the run ends', () => {
  let s = run([{ type: 'user-message', text: 'x' }]);
  assert.equal(s.running, true);
  s = run([{ type: 'run-start' }], s);
  assert.equal(s.running, true);
  s = run([{ type: 'run-end', aborted: true }], s);
  assert.equal(s.running, false);
});

test('tool activity: read-page shows a plain status line while running and clears when it finishes', () => {
  let s = run([{ type: 'run-start' }, { type: 'tool-start', id: 'a', name: 'mcp__browser-control__read-page', approval: false }]);
  assert.equal(statusLine(s), 'Reading the page…');
  assert.equal(awaitingApproval(s), false);
  s = run([{ type: 'tool-end', id: 'a', name: 'mcp__browser-control__read-page', ok: true }], s);
  assert.equal(statusLine(s), null);
});

test('tool arguments and results are never part of the state', () => {
  const s = run([{ type: 'tool-start', id: 'a', name: 'mcp__browser-control__propose-write-field', approval: true }]);
  assert.ok(!JSON.stringify(s).includes('hunter2'));
  assert.deepEqual(Object.keys(s.tools[0]!).sort(), ['approval', 'done', 'id', 'name', 'ok']);
});

test('approval tools show the approval message, and it clears when the tool finishes or the run ends', () => {
  let s = run([{ type: 'run-start' }, { type: 'tool-start', id: 'p', name: 'mcp__browser-control__propose-click', approval: true }]);
  assert.equal(awaitingApproval(s), true);
  assert.equal(statusLine(s), null, 'the approval notice replaces the status line');
  assert.match(APPROVAL_MESSAGE, /approval in the browser extension/);
  assert.match(APPROVAL_MESSAGE, /Nothing will change until you decide/);
  s = run([{ type: 'tool-end', id: 'p', name: 'mcp__browser-control__propose-click', ok: true }], s);
  assert.equal(awaitingApproval(s), false);
  s = run([{ type: 'tool-start', id: 'q', name: 'mcp__browser-control__propose-submit', approval: true }, { type: 'run-end', aborted: true }], s);
  assert.equal(awaitingApproval(s), false);
});

test('tool labels work for the spelling Pi really uses (underscores) and the hyphenated one', () => {
  assert.equal(toolLabel('mcp__browser_control__read_page'), 'Reading the page…');
  assert.equal(toolLabel('mcp__browser_control__navigate'), 'Opening a page…');
  assert.match(toolLabel('mcp__browser_control__propose_write_field'), /^Preparing to fill in/);
  assert.equal(toolLabel('mcp__browser-control__read-page'), 'Reading the page…');
});

test('tool labels are plain language, with a safe fallback', () => {
  assert.equal(toolLabel('mcp__browser-control__navigate'), 'Opening a page…');
  assert.equal(toolLabel('mcp__browser-control__status'), 'Checking the browser connection…');
  assert.equal(toolLabel('mcp__other__thing'), 'Working…');
  for (const n of ['propose-write-field', 'propose-select', 'propose-click', 'propose-submit']) {
    assert.match(toolLabel(`mcp__browser-control__${n}`), /^Preparing to /);
  }
});

test('an error event shows a message and the next run clears it', () => {
  let s = run([{ type: 'run-start' }, { type: 'error', message: 'The language model could not be reached.' }, { type: 'run-end', aborted: false }]);
  assert.equal(s.error, 'The language model could not be reached.');
  assert.equal(s.running, false, 'input is usable again');
  s = run([{ type: 'user-message', text: 'retry' }], s);
  assert.equal(s.error, null);
});

test('history restores the conversation (and a running flag) after a reload', () => {
  const s = run([{ type: 'history', messages: [{ role: 'user', text: 'q' }, { role: 'assistant', text: 'a' }], running: false }]);
  assert.equal(s.messages.length, 2);
  assert.equal(s.running, false);
  const r = run([{ type: 'history', messages: [], running: true }]);
  assert.equal(r.running, true);
});

test('a failed send re-enables input and shows why; reset clears everything', () => {
  let s = run([{ type: 'user-message', text: 'x' }, { type: 'send-failed', message: 'Could not reach the assistant.' }]);
  assert.equal(s.running, false);
  assert.equal(s.error, 'Could not reach the assistant.');
  s = run([{ type: 'reset' }], s);
  assert.deepEqual(s, initialState());
});

test('failure descriptions are plain language', () => {
  assert.match(describeSendFailure(409), /still answering/);
  assert.match(describeSendFailure(400), /type something/);
  assert.match(describeSendFailure(403), /not allowed/);
  assert.match(describeSendFailure(undefined), /Could not reach/);
  assert.match(describeSendFailure(500), /Something went wrong/);
});

// ---- server-sent events parsing

const frame = (e: ServiceEvent): string => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;

test('SSE parser: whole frames, split chunks, comments and retry hints', () => {
  const p = createSseParser();
  const a = frame({ type: 'text-delta', delta: 'Hi' });
  assert.deepEqual(p.push('retry: 2000\n\n: ping\n\n' + a.slice(0, 15)), []);
  assert.deepEqual(p.push(a.slice(15) + frame({ type: 'run-end', aborted: false })), [{ type: 'text-delta', delta: 'Hi' }, { type: 'run-end', aborted: false }]);
});

test('SSE parser: CRLF, unknown events, malformed JSON and mismatched types are ignored', () => {
  const p = createSseParser();
  assert.deepEqual(p.push('event: text-delta\r\ndata: {"type":"text-delta","delta":"x"}\r\n\r\n'), [{ type: 'text-delta', delta: 'x' }]);
  assert.deepEqual(p.push('event: surprise\ndata: {"type":"surprise"}\n\n'), []);
  assert.deepEqual(p.push('event: text-delta\ndata: {oops\n\n'), []);
  assert.deepEqual(p.push('event: run-start\ndata: {"type":"run-end","aborted":true}\n\n'), []);
  assert.deepEqual(p.push(frame({ type: 'run-start' })), [{ type: 'run-start' }]);
});


test('tools-status: unavailable sets a notice (with a default sentence), available clears it, and reset keeps it', () => {
  const down = reduce(initialState(), { type: 'tools-status', available: false, message: 'Browser in use.' });
  assert.equal(down.toolsNotice, 'Browser in use.');
  assert.match(reduce(initialState(), { type: 'tools-status', available: false }).toolsNotice ?? '', /not available right now/);
  assert.equal(reduce(down, { type: 'reset' }).toolsNotice, 'Browser in use.');
  assert.equal(reduce(down, { type: 'tools-status', available: true }).toolsNotice, null);
});


test('describeModelBusy: uses the service sentence, falls back to naming the holder, ignores other answers', () => {
  assert.equal(describeModelBusy({ error: 'model-busy', message: 'Alice has it.' }), 'Alice has it.');
  assert.match(describeModelBusy({ error: 'model-busy', holder: { displayName: 'Bob' } }) ?? '', /^Bob is using the local model right now/);
  assert.match(describeModelBusy({ error: 'model-busy' }) ?? '', /^Someone else is using the local model/);
  assert.equal(describeModelBusy({ error: 'busy' }), undefined);
  assert.equal(describeModelBusy(null), undefined);
  assert.equal(describeModelBusy('x'), undefined);
});
