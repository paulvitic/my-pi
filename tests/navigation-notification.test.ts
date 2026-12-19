/** Deciding a site access request from its notification (task 7.1). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExtension, type Ext } from './helpers/extension-sandbox.ts';

type Result = { outcome: string; data?: Record<string, unknown> };
const idOf = (origin: string): string => `site-request:${origin}`;

function setup(): Ext {
  const e = createExtension({ tabs: { 1: { id: 1, url: 'https://mail.example/' }, 2: { id: 2, url: 'https://news.example/' } }, siteWaitMs: 5000 });
  e.api['setBridgedTabId'](1);
  return e;
}
const start = (e: Ext, url: string, id = 'a'): Promise<Result> =>
  e.api['handleCommand']({ id, name: 'navigate', params: { url } }).then(() => e.sent.filter((m) => m['id'] === id).at(-1) as unknown as Result);
const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));
const allowed = (e: Ext): string[] => e.plain(e.api['allowed']());
const requests = (e: Ext): string[] => e.plain(e.api['requests']());

test('the notification names the site, offers the two choices, and stays until acted on', async () => {
  const e = setup();
  const pending = start(e, 'https://example.org/');
  await tick();
  assert.equal(e.calls.notifications.length, 1);
  const n = e.calls.notifications[0]!;
  assert.equal(n['id'], idOf('https://example.org'));
  assert.match(String(n['message']), /^https:\/\/example\.org/);
  assert.deepEqual(e.plain(n['buttons']), [{ title: 'Allow for this session' }, { title: 'Not now' }]);
  assert.equal(n['requireInteraction'], true);
  e.api['resetSiteAccess']();
  await pending;
});

test('Allow on the notification decides the request, unblocks the waiting navigation, and removes the notification', async () => {
  const e = setup();
  const pending = start(e, 'https://example.org/page');
  await tick();
  e.notificationButton(idOf('https://example.org'), 0);
  const r = await pending;
  assert.equal(r.outcome, 'success');
  assert.deepEqual(e.calls.tabsUpdate, [{ id: 1, url: 'https://example.org/page' }]);
  assert.deepEqual(allowed(e), ['https://example.org']);
  assert.ok(e.calls.cleared.includes(idOf('https://example.org')));
});

test('Not now on the notification declines, tells the agent, and removes the notification', async () => {
  const e = setup();
  const pending = start(e, 'https://example.org/');
  await tick();
  e.notificationButton(idOf('https://example.org'), 1);
  const r = await pending;
  assert.equal(r.data?.['reason'], 'declined');
  assert.equal(e.calls.tabsUpdate.length, 0);
  assert.deepEqual(allowed(e), []);
  assert.ok(e.calls.cleared.includes(idOf('https://example.org')));
});

test('a stale, forged or out-of-range notification choice changes nothing', async () => {
  const e = setup();
  const pending = start(e, 'https://example.org/');
  await tick();
  for (const [id, idx] of [
    [idOf('https://never-asked.example'), 0], // no such request
    ['site-request:', 0],
    ['something-else', 0], // not one of ours
    [idOf('https://example.org'), 2], // no such button
    [idOf('https://example.org'), -1],
    [idOf('https://example.org'), 99],
    [undefined as unknown as string, 0],
    [{ toString: () => idOf('https://example.org') } as unknown as string, 0],
  ] as const) {
    e.notificationButton(id, idx);
  }
  assert.deepEqual(allowed(e), []);
  assert.deepEqual(requests(e), ['https://example.org'], 'the real request is untouched');
  assert.equal(e.calls.tabsUpdate.length, 0);
  e.notificationButton(idOf('https://example.org'), 1); // finish the test cleanly
  await pending;
});

test('a button press on a request that was already decided elsewhere does nothing', async () => {
  const e = setup();
  const pending = start(e, 'https://example.org/');
  await tick();
  await e.runtimeMessage({ type: 'dismiss-origin', origin: 'https://example.org' }); // decided in the popup
  await pending;
  e.calls.cleared.length = 0;
  e.notificationButton(idOf('https://example.org'), 0); // the stale notification's Allow
  assert.deepEqual(allowed(e), [], 'a late Allow cannot resurrect a decided request');
});

test('a decision in the popup removes the notification', async () => {
  const e = setup();
  const pending = start(e, 'https://example.org/');
  await tick();
  await e.runtimeMessage({ type: 'allow-origin', origin: 'https://example.org' });
  await pending;
  assert.ok(e.calls.cleared.includes(idOf('https://example.org')));
});

test('eviction and the end of the session remove the notifications of the requests they end', async () => {
  const e = setup();
  const first = start(e, 'https://s0.example/', 'a');
  await tick();
  for (let i = 1; i <= 5; i++) e.api['recordSiteRequest'](`https://s${i}.example`); // pushes s0 off the list
  await first;
  assert.ok(e.calls.cleared.includes(idOf('https://s0.example')));
  e.calls.cleared.length = 0;
  e.api['disconnect']();
  for (let i = 1; i <= 5; i++) assert.ok(e.calls.cleared.includes(idOf(`https://s${i}.example`)), `s${i}`);
});

test('repeated refusals of the same site do not create repeated notifications', async () => {
  const e = setup();
  const a = start(e, 'https://example.org/1', 'a');
  const b = start(e, 'https://example.org/2', 'b');
  await tick();
  assert.equal(e.calls.notifications.length, 1);
  e.notificationButton(idOf('https://example.org'), 0);
  await Promise.all([a, b]);
});

test('clicking the body of a request notification asks the browser to open the popup; other ids are ignored', async () => {
  const e = setup();
  const pending = start(e, 'https://example.org/');
  await tick();
  e.notificationClick('some-other-notification');
  assert.equal(e.popupOpens(), 0);
  e.notificationClick(idOf('https://example.org'));
  assert.equal(e.popupOpens(), 1);
  assert.deepEqual(requests(e), ['https://example.org'], 'opening the popup decides nothing');
  e.api['resetSiteAccess']();
  await pending;
});

test('the extension\'s other notifications are unchanged', async () => {
  const e = setup();
  e.closeTab(1); // the bridged tab was closed
  const n = e.calls.notifications.at(-1)!;
  assert.equal(n['title'], 'Bridged tab was closed');
  assert.equal(n['buttons'], undefined);
  assert.equal(n['requireInteraction'], undefined);
});
