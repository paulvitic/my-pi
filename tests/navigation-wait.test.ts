/** A navigation to a new site waits for the user's decision (task 6.1). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExtension, type Ext } from './helpers/extension-sandbox.ts';

type Result = { outcome: string; data?: Record<string, unknown> };

function setup(siteWaitMs = 5000): Ext {
  const e = createExtension({ tabs: { 1: { id: 1, url: 'https://mail.example/inbox' }, 2: { id: 2, url: 'https://news.example/' } }, siteWaitMs });
  e.api['setBridgedTabId'](1);
  return e;
}
const start = (e: Ext, url: string, id: string): Promise<Result> =>
  e.api['handleCommand']({ id, name: 'navigate', params: { url } }).then(() => e.sent.filter((m) => m['id'] === id).at(-1) as unknown as Result);
const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));
const requests = (e: Ext): string[] => e.plain(e.api['requests']());
const allowed = (e: Ext): string[] => e.plain(e.api['allowed']());

test('allowing during the wait lets the same command proceed and succeed; nothing is sent before', async () => {
  const e = setup();
  const pending = start(e, 'https://example.org/page', 'a');
  await tick();
  assert.equal(e.calls.tabsUpdate.length, 0, 'nothing sent to the new site while waiting');
  assert.deepEqual(requests(e), ['https://example.org']);
  assert.equal(e.sent.filter((m) => m['id'] === 'a').length, 0, 'no result yet: the command is held open');
  assert.deepEqual(await e.runtimeMessage({ type: 'allow-origin', origin: 'https://example.org' }), { success: true });
  const r = await pending;
  assert.equal(r.outcome, 'success');
  assert.deepEqual(e.calls.tabsUpdate, [{ id: 1, url: 'https://example.org/page' }]);
  assert.deepEqual(allowed(e), ['https://example.org']);
  assert.deepEqual(requests(e), []);
});

test('dismissing during the wait returns a decline the agent should not retry', async () => {
  const e = setup();
  const pending = start(e, 'https://example.org/', 'a');
  await tick();
  await e.runtimeMessage({ type: 'dismiss-origin', origin: 'https://example.org' });
  const r = await pending;
  assert.equal(r.outcome, 'failure');
  assert.equal(r.data?.['error'], 'origin-not-allowed');
  assert.equal(r.data?.['reason'], 'declined');
  assert.match(String(r.data?.['message']), /chose not to allow https:\/\/example\.org\. Do not try again unless the user asks/);
  assert.equal(e.calls.tabsUpdate.length, 0);
  assert.deepEqual(allowed(e), []);
});

test('no decision in time returns a refusal that says so; the request stays listed and can still be allowed later', async () => {
  const e = setup(60);
  const r = await start(e, 'https://example.org/', 'a');
  assert.equal(r.data?.['error'], 'origin-not-allowed');
  assert.equal(r.data?.['reason'], 'timeout');
  assert.match(String(r.data?.['message']), /did not decide in time/);
  assert.match(String(r.data?.['message']), /click "Allow for this session".*wait until they say they have done so, then try again/);
  assert.equal(e.calls.tabsUpdate.length, 0);
  assert.deepEqual(requests(e), ['https://example.org'], 'still listed');
  // allowing afterwards allows the site, but does not carry out the earlier command
  assert.deepEqual(await e.runtimeMessage({ type: 'allow-origin', origin: 'https://example.org' }), { success: true });
  assert.equal(e.calls.tabsUpdate.length, 0, 'the earlier command is not carried out');
  assert.equal((await start(e, 'https://example.org/', 'b')).outcome, 'success');
  assert.equal(e.calls.tabsUpdate.length, 1);
});

test('the session ending while waiting refuses the command: disconnect, a different tab, the tab closing', async () => {
  for (const end of ['disconnect', 'select-tab', 'close-tab'] as const) {
    const e = setup();
    const pending = start(e, 'https://example.org/', 'a');
    await tick();
    if (end === 'disconnect') e.api['disconnect']();
    else if (end === 'select-tab') await e.runtimeMessage({ type: 'select-tab', tabId: 2 });
    else e.closeTab(1);
    const r = await pending;
    if (end === 'disconnect') {
      // The connection is gone, so there is nobody to answer; the command still ends cleanly.
      assert.equal(r, undefined, 'no result can be delivered after a disconnect');
    } else {
      assert.equal(r.data?.['error'], 'origin-not-allowed', end);
      assert.equal(r.data?.['reason'], 'ended', end);
      assert.match(String(r.data?.['message']), /session ended before the site https:\/\/example\.org was allowed/, end);
    }
    assert.equal(e.calls.tabsUpdate.length, 0, end);
    assert.deepEqual(allowed(e), [], end);
    assert.deepEqual(requests(e), [], end);
  }
});

test('two commands waiting for the same site both settle on one decision, and the request is listed once', async () => {
  const e = setup();
  const first = start(e, 'https://example.org/a', 'a');
  const second = start(e, 'https://example.org/b', 'b');
  await tick();
  assert.deepEqual(requests(e), ['https://example.org']);
  assert.equal(e.calls.notifications.length, 1);
  await e.runtimeMessage({ type: 'allow-origin', origin: 'https://example.org' });
  assert.equal((await first).outcome, 'success');
  assert.equal((await second).outcome, 'success');
  assert.equal(e.calls.tabsUpdate.length, 2);
});

test('commands for different sites wait independently', async () => {
  const e = setup();
  const a = start(e, 'https://a.example/', 'a');
  const b = start(e, 'https://b.example/', 'b');
  await tick();
  await e.runtimeMessage({ type: 'dismiss-origin', origin: 'https://a.example' });
  assert.equal((await a).data?.['reason'], 'declined');
  await e.runtimeMessage({ type: 'allow-origin', origin: 'https://b.example' });
  assert.equal((await b).outcome, 'success');
  assert.deepEqual(e.calls.tabsUpdate, [{ id: 1, url: 'https://b.example/' }]);
});

test('a request pushed off the list by newer ones ends its waiting command', async () => {
  const e = setup();
  const first = start(e, 'https://s0.example/', 'a');
  await tick();
  for (let i = 1; i <= 5; i++) e.api['recordSiteRequest'](`https://s${i}.example`);
  const r = await first;
  assert.equal(r.data?.['reason'], 'ended');
  assert.equal(e.calls.tabsUpdate.length, 0);
});

test('other commands are not blocked while a navigation waits', async () => {
  const e = setup();
  const pending = start(e, 'https://example.org/', 'a');
  await tick();
  const same = await start(e, 'https://mail.example/other', 'b');
  assert.equal(same.outcome, 'success');
  await e.runtimeMessage({ type: 'dismiss-origin', origin: 'https://example.org' });
  await pending;
});

test('no timer is left running after a decision (the process can exit)', async () => {
  const e = setup(60_000);
  const pending = start(e, 'https://example.org/', 'a');
  await tick();
  await e.runtimeMessage({ type: 'allow-origin', origin: 'https://example.org' });
  await pending;
  // If the 60 s timer were still pending this file would not finish promptly; the runner's own
  // timeout would fail it. Reaching here quickly with nothing pending is the assertion.
  assert.ok(true);
});

test('a navigate proposal the user accepted never waits', async () => {
  const e = setup(60_000);
  e.api['handleMessage']({ type: 'propose', id: 'p1', name: 'navigate', params: { url: 'https://partner.example/' }, description: 'open' });
  const t0 = Date.now();
  await e.api['executeApprovedProposal']();
  assert.ok(Date.now() - t0 < 2000);
  assert.deepEqual(e.calls.tabsUpdate, [{ id: 1, url: 'https://partner.example/' }]);
});
