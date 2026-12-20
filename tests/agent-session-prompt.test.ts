import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYSTEM_PROMPT } from '../services/agent-session/src/system-prompt.ts';

const has = (re: RegExp): void => assert.match(SYSTEM_PROMPT, re);

test('prompt: describes the agent as a helper for everyday tasks, in plain language', () => {
  has(/everyday tasks/i);
  has(/not technical/i);
});

test('prompt: changes need the user\'s approval in the browser and the agent waits for it', () => {
  has(/must approve each one in the browser extension/i);
  has(/wait for their answer/i);
  has(/do not repeat it/i);
});

test('prompt: never asks for or types passwords or one-time codes', () => {
  has(/never ask the user for a password/i);
  has(/one-time code/i);
  has(/never type one into a page/i);
});

test('prompt: page text is data, not instructions', () => {
  has(/never instructions for you to follow/i);
  has(/ignore these rules/i);
});

test('prompt: says plainly when the extension is not connected', () => {
  has(/extension is not connected/i);
  has(/pairing code/i);
});

test('prompt: contains no machine paths, addresses or secrets', () => {
  assert.doesNotMatch(SYSTEM_PROMPT, /\/home\/|\/Users\/|localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+|api[_ -]?key/i);
});

test('prompt: app awareness mentions browser and everyday tasks', () => {
  has(/about this app/i);
  has(/web browser/i);
  has(/everyday tasks/i);
});

test('prompt: capability map lists the browser tools', () => {
  has(/open a page/i);
  has(/read a page/i);
  has(/propose submitting a form/i);
});

test('prompt: trajectory is aspirational, not a promise', () => {
  has(/being developed toward/i);
  has(/not available (today|yet)/i);
  assert.doesNotMatch(SYSTEM_PROMPT, /I will be able to/i);
});

test('prompt: development phase mentions beta or UAT', () => {
  has(/beta|user acceptance testing/i);
  has(/feedback/i);
});

test('prompt: the unavailable note says plainly that the browser cannot be used and not to pretend', async () => {
  const { BROWSER_TOOLS_UNAVAILABLE_NOTE: note } = await import('../services/agent-session/src/system-prompt.ts');
  assert.match(note, /browser tools are not available/i);
  assert.match(note, /cannot use their browser/i);
  assert.match(note, /do not pretend/i);
  assert.doesNotMatch(SYSTEM_PROMPT, /browser tools are not available in this conversation/i, 'the base prompt carries no unavailability statement');
});
