/** Status fields and the popup's allow/dismiss messages (task 3.1). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExtension, EXTENSION_ID, POPUP_SENDER, type Ext } from './helpers/extension-sandbox.ts';

type Status = { siteRequests: string[]; allowedOrigins: string[]; bridgedTabId: number | null };
const status = async (e: Ext): Promise<Status> => (await e.runtimeMessage({ type: 'get-status' })) as Status;

function withRequests(...origins: string[]): Ext {
  const e = createExtension({ tabs: { 1: { id: 1, url: 'https://mail.example/' } } });
  e.api['setBridgedTabId'](1);
  for (const o of origins) e.api['recordSiteRequest'](o);
  return e;
}

test('get-status reports the pending site requests and the sites allowed for this session', async () => {
  const e = withRequests('https://a.example', 'https://b.example');
  e.api['allowSiteRequest']('https://a.example');
  const s = await status(e);
  assert.deepEqual(s.siteRequests, ['https://b.example']);
  assert.deepEqual(s.allowedOrigins, ['https://a.example']);
});

test('get-status starts with empty lists', async () => {
  const s = await status(createExtension());
  assert.deepEqual(s.siteRequests, []);
  assert.deepEqual(s.allowedOrigins, []);
});

test('allow-origin from the popup moves a requested origin to the allowed set', async () => {
  const e = withRequests('https://a.example', 'https://b.example');
  assert.deepEqual(await e.runtimeMessage({ type: 'allow-origin', origin: 'https://a.example' }), { success: true });
  const s = await status(e);
  assert.deepEqual(s.allowedOrigins, ['https://a.example']);
  assert.deepEqual(s.siteRequests, ['https://b.example']);
});

test('dismiss-origin removes the request and allows nothing', async () => {
  const e = withRequests('https://a.example');
  assert.deepEqual(await e.runtimeMessage({ type: 'dismiss-origin', origin: 'https://a.example' }), { success: true });
  const s = await status(e);
  assert.deepEqual(s.siteRequests, []);
  assert.deepEqual(s.allowedOrigins, []);
});

test('allowing an origin that was never requested does nothing (the popup cannot be made to allow an arbitrary site)', async () => {
  const e = withRequests('https://a.example');
  assert.deepEqual(await e.runtimeMessage({ type: 'allow-origin', origin: 'https://never-asked.example' }), { success: false, error: 'unknown-request' });
  assert.deepEqual(await e.runtimeMessage({ type: 'allow-origin' }), { success: false, error: 'unknown-request' });
  assert.deepEqual(await e.runtimeMessage({ type: 'allow-origin', origin: { toString: () => 'https://a.example' } }), { success: false, error: 'unknown-request' });
  assert.deepEqual((await status(e)).allowedOrigins, []);
});

test('messages from a tab (a content script or injected frame) are ignored', async () => {
  const e = withRequests('https://a.example');
  const fromTab = { id: EXTENSION_ID, tab: { id: 7, url: 'https://evil.example/' } };
  assert.deepEqual(await e.runtimeMessage({ type: 'allow-origin', origin: 'https://a.example' }, fromTab), { success: false, error: 'forbidden' });
  assert.deepEqual(await e.runtimeMessage({ type: 'dismiss-origin', origin: 'https://a.example' }, fromTab), { success: false, error: 'forbidden' });
  const s = await status(e);
  assert.deepEqual(s.allowedOrigins, []);
  assert.deepEqual(s.siteRequests, ['https://a.example']);
});

test('messages from another extension or an unknown sender are ignored', async () => {
  const e = withRequests('https://a.example');
  for (const sender of [{ id: 'some-other-extension' }, {}, null as unknown as Record<string, unknown>, { id: undefined }]) {
    assert.deepEqual(await e.runtimeMessage({ type: 'allow-origin', origin: 'https://a.example' }, sender), { success: false, error: 'forbidden' });
  }
  assert.deepEqual((await status(e)).allowedOrigins, []);
});

test('the popup\'s own sender is accepted (control)', async () => {
  const e = withRequests('https://a.example');
  assert.deepEqual(await e.runtimeMessage({ type: 'allow-origin', origin: 'https://a.example' }, POPUP_SENDER), { success: true });
});

test('get-status says when the background process started, and it does not change between polls', async () => {
  const e = createExtension();
  const a = (await e.runtimeMessage({ type: 'get-status' })) as { startedAt: number };
  await new Promise((r) => setTimeout(r, 15));
  const b = (await e.runtimeMessage({ type: 'get-status' })) as { startedAt: number };
  assert.equal(typeof a.startedAt, 'number');
  assert.ok(a.startedAt > 1_700_000_000_000);
  assert.equal(a.startedAt, b.startedAt);
  const other = createExtension(); // a restarted background process
  await new Promise((r) => setTimeout(r, 5));
  const later = (await other.runtimeMessage({ type: 'get-status' })) as { startedAt: number };
  assert.ok(later.startedAt >= a.startedAt);
});
