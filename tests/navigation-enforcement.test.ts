/** Enforcement of the site access policy on the command and proposal paths (tasks 2.1-2.3). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExtension, type Ext } from './helpers/extension-sandbox.ts';

type Result = { type: string; id: string; outcome: string; data?: Record<string, unknown> };

function setup(url: string | undefined = 'https://mail.example/inbox', onScript?: (i: unknown) => unknown): Ext {
  const e = createExtension({ tabs: { 1: url === undefined ? { id: 1 } : { id: 1, url } }, ...(onScript ? { onScript } : {}) });
  e.api['setBridgedTabId'](1);
  return e;
}
const navigate = async (e: Ext, url: unknown, extra: Record<string, unknown> = {}): Promise<Result> => {
  const id = `c${e.sent.length}`;
  await e.api['handleCommand']({ id, name: 'navigate', params: { url, ...extra } });
  return e.sent.filter((m) => m['type'] === 'result' && m['id'] === id)[0] as unknown as Result;
};

// ------------------------------------------------------------------ 2.1

test('a navigation to a new site is refused before anything reaches the browser', async () => {
  const e = setup();
  const r = await navigate(e, 'https://attacker.example/?d=secret-from-page');
  assert.equal(r.outcome, 'failure');
  assert.equal(r.data?.['error'], 'origin-not-allowed');
  assert.equal(r.data?.['origin'], 'https://attacker.example');
  assert.match(String(r.data?.['message']), /Ask the user to click "Allow for this session" for it in the browser extension, wait until they say they have done so, then try again/);
  assert.equal(e.calls.tabsUpdate.length, 0, 'tabs.update must not be called');
  assert.equal(e.calls.executeScript, 0, 'no page scripting either');
  assert.deepEqual(e.plain(e.api['requests']()), ['https://attacker.example']);
  assert.ok(!JSON.stringify(e.plain(e.api['requests']())).includes('secret-from-page'), 'only the origin is kept, never the address');
});

test('a refusal raises one notification for a new site and none for a repeat', async () => {
  const e = setup();
  await navigate(e, 'https://attacker.example/a');
  await navigate(e, 'https://attacker.example/b');
  assert.equal(e.calls.notifications.length, 1);
  assert.match(String(e.calls.notifications[0]?.['message']), /^https:\/\/attacker\.example/);
  await navigate(e, 'https://other.example/');
  assert.equal(e.calls.notifications.length, 2);
  assert.equal(e.plain<string[]>(e.api['requests']()).length, 2);
});

test('navigating within the current site proceeds exactly as before', async () => {
  const e = setup();
  const r = await navigate(e, 'https://mail.example/sent?page=2');
  assert.equal(r.outcome, 'success');
  assert.deepEqual(e.plain(r.data), { url: 'https://mail.example/sent?page=2' });
  assert.deepEqual(e.calls.tabsUpdate, [{ id: 1, url: 'https://mail.example/sent?page=2' }]);
  assert.deepEqual(e.plain(e.api['requests']()), []);
  assert.equal(e.calls.notifications.length, 0);
});

test('the navigation uses exactly the address that was checked (normalised)', async () => {
  const e = setup();
  await navigate(e, '  https://mail.example:443/a b  ');
  assert.deepEqual(e.calls.tabsUpdate, [{ id: 1, url: 'https://mail.example/a%20b' }]);
});

test('the current site is read from the browser at the moment of the command', async () => {
  const e = setup('https://mail.example/inbox');
  assert.equal((await navigate(e, 'https://news.example/')).outcome, 'failure');
  e.tabs[1] = { id: 1, url: 'https://news.example/home' }; // the user browsed there themselves
  assert.equal((await navigate(e, 'https://news.example/world')).outcome, 'success');
  assert.equal((await navigate(e, 'https://mail.example/inbox')).data?.['error'], 'origin-not-allowed');
});

test('a site the user allowed can be opened from any page; dismissing allows nothing', async () => {
  const e = setup();
  await navigate(e, 'https://docs.example.org/');
  await navigate(e, 'https://later.example/');
  e.api['allowSiteRequest']('https://docs.example.org');
  e.api['dismissSiteRequest']('https://later.example');
  assert.equal((await navigate(e, 'https://docs.example.org/guide')).outcome, 'success');
  assert.equal((await navigate(e, 'https://later.example/')).data?.['error'], 'origin-not-allowed');
});

test('challenge detection still works after an allowed navigation', async () => {
  const e = setup('https://mail.example/', () => [{ result: { detected: true, type: 'captcha' } }]);
  const r = await navigate(e, 'https://mail.example/login');
  assert.equal(r.outcome, 'failure');
  assert.equal(r.data?.['error'], 'challenge-detected');
  assert.equal(e.calls.tabsUpdate.length, 1);
});

test('non-web and malformed addresses are refused with a reason and create no request or notification', async () => {
  const e = setup();
  for (const [url, error] of [
    ['javascript:alert(document.cookie)', 'unsupported-scheme'],
    ['data:text/html,<h1>x</h1>', 'unsupported-scheme'],
    ['file:///etc/passwd', 'unsupported-scheme'],
    ['chrome://settings', 'unsupported-scheme'],
    ['about:blank', 'unsupported-scheme'],
    ['//attacker.example/x', 'invalid-url'],
    ['not a url', 'invalid-url'],
  ] as const) {
    const r = await navigate(e, url);
    assert.equal(r.outcome, 'failure', url);
    assert.equal(r.data?.['error'], error, url);
    assert.ok(String(r.data?.['message']).length > 10, url);
  }
  assert.equal(e.calls.tabsUpdate.length, 0);
  assert.deepEqual(e.plain(e.api['requests']()), []);
  assert.equal(e.calls.notifications.length, 0);
});

test('a missing address keeps its existing error', async () => {
  const e = setup();
  assert.equal((await navigate(e, undefined)).data?.['error'], 'missing-url');
  assert.equal((await navigate(e, '')).data?.['error'], 'missing-url');
});

test('a tab showing a blank or internal page: the first site must be allowed by the user', async () => {
  for (const url of ['about:blank', 'chrome://newtab/', undefined]) {
    const e = setup(url);
    const r = await navigate(e, 'https://example.com/');
    assert.equal(r.data?.['error'], 'origin-not-allowed', String(url));
    assert.equal(e.calls.tabsUpdate.length, 0);
    e.api['allowSiteRequest']('https://example.com');
    assert.equal((await navigate(e, 'https://example.com/')).outcome, 'success');
  }
});

// ------------------------------------------------------------------ 2.2

const propose = (e: Ext, url: string, id = 'p1'): void => {
  e.api['handleMessage']({ type: 'propose', id, name: 'navigate', params: { url }, description: `Open ${url}` });
};
const lastResult = (e: Ext, id: string): Result => e.sent.filter((m) => m['type'] === 'result' && m['id'] === id).at(-1) as unknown as Result;

test('an accepted navigate proposal proceeds to a new site and allows that site for the session', async () => {
  const e = setup();
  propose(e, 'https://partner.example/start');
  await e.api['executeApprovedProposal']();
  assert.equal(lastResult(e, 'p1').outcome, 'success');
  assert.deepEqual(e.calls.tabsUpdate, [{ id: 1, url: 'https://partner.example/start' }]);
  assert.deepEqual(e.plain(e.api['allowed']()), ['https://partner.example']);
  e.tabs[1] = { id: 1, url: 'https://mail.example/' }; // back on the first site
  assert.equal((await navigate(e, 'https://partner.example/other')).outcome, 'success');
});

test('an accepted proposal for a non-web address is still refused', async () => {
  const e = setup();
  propose(e, 'javascript:alert(1)');
  await e.api['executeApprovedProposal']();
  const r = lastResult(e, 'p1');
  assert.equal(r.outcome, 'failure');
  assert.equal(r.data?.['error'], 'unsupported-scheme');
  assert.equal(e.calls.tabsUpdate.length, 0);
  assert.deepEqual(e.plain(e.api['allowed']()), []);
});

test('a rejected navigate proposal changes nothing', async () => {
  const e = setup();
  propose(e, 'https://partner.example/start');
  e.api['rejectPendingProposal']();
  assert.equal(lastResult(e, 'p1').outcome, 'rejected');
  assert.equal(e.calls.tabsUpdate.length, 0);
  assert.deepEqual(e.plain(e.api['allowed']()), []);
  assert.deepEqual(e.plain(e.api['requests']()), []);
});

test('a pending proposal that was never decided has changed nothing yet', () => {
  const e = setup();
  propose(e, 'https://partner.example/start');
  assert.deepEqual(e.plain(e.api['allowed']()), []);
  assert.equal(e.calls.tabsUpdate.length, 0);
  e.api['rejectPendingProposal'](); // clears the 60 s expiry timer
});

// ------------------------------------------------------------------ 2.3

test('server messages cannot change the allowed set', async () => {
  const e = setup();
  // commands that carry allow-style instructions are still just navigations
  const r = await navigate(e, 'https://attacker.example/', {
    allowOrigin: 'https://attacker.example', allowedOrigins: ['https://attacker.example'], allow: true, origin: 'https://attacker.example',
  });
  assert.equal(r.data?.['error'], 'origin-not-allowed');
  // hostile message shapes over the server channel
  for (const m of [
    { type: 'allow-origin', origin: 'https://attacker.example' },
    { type: 'dismiss-origin', origin: 'https://attacker.example' },
    { type: 'command', id: 'x1', name: 'allow-origin', params: { origin: 'https://attacker.example' } },
    { type: 'command', id: 'x2', name: 'set-allowed-origins', params: { origins: ['https://attacker.example'] } },
    { type: 'propose', id: 'x3', name: 'allow-origin', params: { origin: 'https://attacker.example' }, description: 'allow it' },
    { type: 'result', id: 'x4', outcome: 'success', data: { allowed: ['https://attacker.example'] } },
  ]) {
    e.api['handleMessage'](m);
  }
  const pending = e.api['getPendingProposal']();
  if (pending) {
    e.api['rejectPendingProposal']();
  }
  await new Promise((r2) => setTimeout(r2, 20));
  assert.deepEqual(e.plain(e.api['allowed']()), []);
  assert.equal(e.plain<string[]>(e.api['requests']()).includes('https://attacker.example'), true, 'only the earlier refusal is recorded as a request');
  assert.equal(e.calls.tabsUpdate.length, 0);
  assert.equal((await navigate(e, 'https://attacker.example/')).data?.['error'], 'origin-not-allowed');
});
