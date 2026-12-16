/** The rule and the session state of the site access policy (add-navigation-origin-policy, tasks 1.1-1.2). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExtension } from './helpers/extension-sandbox.ts';

const ext = createExtension();
const { api, plain } = ext;
const tab = (url?: string): { id: number; url?: string } => (url === undefined ? { id: 1 } : { id: 1, url });

test.beforeEach(() => {
  api['resetSiteAccess']();
});

// ---- 1.1 parsing

test('parseWebUrl: http and https addresses give their exact origin', () => {
  assert.deepEqual(plain(api['parseWebUrl']('https://app.example.com/a/b?x=1#f')), { origin: 'https://app.example.com', url: 'https://app.example.com/a/b?x=1#f' });
  assert.equal(api['parseWebUrl']('http://example.com').origin, 'http://example.com');
  assert.equal(api['parseWebUrl']('  https://example.com/  ').origin, 'https://example.com', 'surrounding whitespace is ignored');
});

test('parseWebUrl: default ports are normalised, other ports are kept', () => {
  assert.equal(api['parseWebUrl']('https://a.example:443/x').origin, 'https://a.example');
  assert.equal(api['parseWebUrl']('http://a.example:80').origin, 'http://a.example');
  assert.equal(api['parseWebUrl']('https://a.example:8443').origin, 'https://a.example:8443');
});

test('parseWebUrl: user information and encodings cannot disguise the host', () => {
  assert.equal(api['parseWebUrl']('https://example.com@evil.net/').origin, 'https://evil.net');
  assert.equal(api['parseWebUrl']('https://example.com:pw@evil.net/x').origin, 'https://evil.net');
  assert.equal(api['parseWebUrl']('https://EXAMPLE.com/').origin, 'https://example.com', 'host case is normalised');
  assert.equal(api['parseWebUrl']('https:\\\\evil.net\\x').origin, 'https://evil.net', 'backslashes are read the way the browser reads them');
  assert.equal(api['parseWebUrl']('https://example.com.evil.net/').origin, 'https://example.com.evil.net');
});

test('parseWebUrl: unparseable, empty and relative addresses are invalid-url', () => {
  for (const bad of ['', '   ', '//evil.net/x', '/relative/path', 'relative', 'https://', 'http://exa mple.com', undefined, null, 42, {}]) {
    assert.deepEqual(plain(api['parseWebUrl'](bad)), { error: 'invalid-url' }, String(bad));
  }
});

test('parseWebUrl: only http(s) can be opened; every other scheme is unsupported-scheme', () => {
  const schemes: Record<string, string> = {
    'javascript:alert(1)': 'javascript:',
    'JaVaScRiPt:alert(1)': 'javascript:',
    'data:text/html,<script>1</script>': 'data:',
    'blob:https://example.com/uuid': 'blob:',
    'file:///etc/passwd': 'file:',
    'view-source:https://example.com': 'view-source:',
    'about:blank': 'about:',
    'chrome://settings': 'chrome:',
    'chrome-extension://abc/page.html': 'chrome-extension:',
    'ftp://example.com/x': 'ftp:',
    'ws://example.com/': 'ws:',
  };
  for (const [url, scheme] of Object.entries(schemes)) {
    assert.deepEqual(plain(api['parseWebUrl'](url)), { error: 'unsupported-scheme', scheme }, url);
  }
});

test('currentOriginOf: web pages give an origin; blank, internal and unknown pages give none', () => {
  assert.equal(api['currentOriginOf'](tab('https://mail.example/inbox')), 'https://mail.example');
  assert.equal(api['currentOriginOf']({ id: 1, pendingUrl: 'https://loading.example/x' }), 'https://loading.example');
  for (const u of ['about:blank', 'chrome://newtab/', 'chrome-extension://x/y.html', 'file:///a', '']) {
    assert.equal(api['currentOriginOf'](tab(u)), null, u);
  }
  assert.equal(api['currentOriginOf'](tab()), null);
  assert.equal(api['currentOriginOf'](undefined), null);
});

// ---- 1.1 the rule

test('rule: the current site is allowed, including paths and queries', () => {
  const t = tab('https://app.example.com/inbox');
  for (const u of ['https://app.example.com/', 'https://app.example.com/other?x=1&y=2', 'https://app.example.com:443/z']) {
    assert.equal(api['checkNavigation'](u, t).allowed, true, u);
  }
});

test('rule: a different scheme, host or port is a different site and is refused', () => {
  const t = tab('https://example.com/');
  for (const u of ['http://example.com/', 'https://www.example.com/', 'https://example.com:8443/', 'https://example.com.evil.net/', 'https://evil.net/', 'https://example.com@evil.net/', 'https://exаmple.com/' /* Cyrillic a */]) {
    const r = plain<{ allowed: boolean; error: string }>(api['checkNavigation'](u, t));
    assert.equal(r.allowed, false, u);
    assert.equal(r.error, 'origin-not-allowed', u);
  }
});

test('rule: an allowed site is allowed from any tab; the refused one names its origin', () => {
  api['recordSiteRequest']('https://docs.example.org');
  assert.equal(api['allowSiteRequest']('https://docs.example.org'), true);
  assert.equal(api['checkNavigation']('https://docs.example.org/guide', tab('https://other.example/')).allowed, true);
  assert.deepEqual(plain(api['checkNavigation']('https://nope.example/x?q=1', tab('https://other.example/'))), {
    allowed: false, error: 'origin-not-allowed', origin: 'https://nope.example',
  });
});

test('rule: a tab with no current web page allows nothing until the user allows a site', () => {
  for (const t of [tab('about:blank'), tab('chrome://newtab/'), tab()]) {
    assert.equal(api['checkNavigation']('https://example.com/', t).allowed, false);
  }
});

test('rule: invalid and non-web targets are never allowed, whatever is allowed', () => {
  api['recordSiteRequest']('https://example.com');
  api['allowSiteRequest']('https://example.com');
  assert.equal(plain<{ error: string }>(api['checkNavigation']('javascript:alert(1)', tab('https://example.com/'))).error, 'unsupported-scheme');
  assert.equal(plain<{ error: string }>(api['checkNavigation']('//example.com/', tab('https://example.com/'))).error, 'invalid-url');
});

// ---- 1.2 session state

test('state: requests are recorded once per origin, newest last, capped at five', () => {
  assert.equal(api['recordSiteRequest']('https://a.example'), true);
  assert.equal(api['recordSiteRequest']('https://a.example'), false, 'a repeat is not new');
  for (const o of ['b', 'c', 'd', 'e']) api['recordSiteRequest'](`https://${o}.example`);
  assert.deepEqual(plain(api['requests']()), ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example', 'https://e.example']);
  api['recordSiteRequest']('https://a.example'); // moves to the end
  assert.equal(plain<string[]>(api['requests']()).at(-1), 'https://a.example');
  api['recordSiteRequest']('https://f.example');
  assert.deepEqual(plain(api['requests']()), ['https://c.example', 'https://d.example', 'https://e.example', 'https://a.example', 'https://f.example'], 'the oldest is dropped');
});

test('state: allowing moves an origin from requests to allowed; unrequested origins are ignored; dismissing allows nothing', () => {
  api['recordSiteRequest']('https://a.example');
  api['recordSiteRequest']('https://b.example');
  assert.equal(api['allowSiteRequest']('https://never-asked.example'), false);
  assert.deepEqual(plain(api['allowed']()), []);
  assert.equal(api['allowSiteRequest']('https://a.example'), true);
  assert.deepEqual(plain(api['allowed']()), ['https://a.example']);
  assert.deepEqual(plain(api['requests']()), ['https://b.example']);
  assert.equal(api['dismissSiteRequest']('https://b.example'), true);
  assert.deepEqual(plain(api['allowed']()), ['https://a.example']);
  assert.deepEqual(plain(api['requests']()), []);
  assert.equal(api['dismissSiteRequest']('https://b.example'), false);
});

test('state: nothing is written to any storage API', () => {
  const e = createExtension();
  e.api['recordSiteRequest']('https://a.example');
  e.api['allowSiteRequest']('https://a.example');
  e.api['resetSiteAccess']();
  assert.equal(e.calls.storage, 0);
});

test('state: disconnecting clears allowed sites and requests', () => {
  const e = createExtension();
  e.api['recordSiteRequest']('https://a.example');
  e.api['recordSiteRequest']('https://b.example');
  e.api['allowSiteRequest']('https://a.example');
  e.api['disconnect']();
  assert.deepEqual(e.plain(e.api['allowed']()), []);
  assert.deepEqual(e.plain(e.api['requests']()), []);
});

test('state: bridging a different tab, or closing the bridged tab, clears everything; re-selecting the same tab does not', async () => {
  const e = createExtension({ tabs: { 1: { id: 1, url: 'https://a.example/' }, 2: { id: 2, url: 'https://b.example/' } } });
  e.api['setBridgedTabId'](1);
  const seed = (): void => {
    e.api['recordSiteRequest']('https://x.example');
    e.api['recordSiteRequest']('https://y.example');
    e.api['allowSiteRequest']('https://x.example');
  };
  seed();
  await e.runtimeMessage({ type: 'select-tab', tabId: 1 }); // same tab
  assert.deepEqual(e.plain(e.api['allowed']()), ['https://x.example']);
  assert.deepEqual(e.plain(e.api['requests']()), ['https://y.example']);

  await e.runtimeMessage({ type: 'select-tab', tabId: 2 }); // a different tab
  assert.deepEqual(e.plain(e.api['allowed']()), []);
  assert.deepEqual(e.plain(e.api['requests']()), []);

  seed();
  e.closeTab(99); // not the bridged tab
  assert.deepEqual(e.plain(e.api['allowed']()), ['https://x.example']);
  e.closeTab(2); // the bridged tab
  assert.deepEqual(e.plain(e.api['allowed']()), []);
  assert.deepEqual(e.plain(e.api['requests']()), []);
});

test('state: a new extension instance (restart) starts with nothing allowed', () => {
  const first = createExtension();
  first.api['recordSiteRequest']('https://a.example');
  first.api['allowSiteRequest']('https://a.example');
  const second = createExtension();
  assert.deepEqual(second.plain(second.api['allowed']()), []);
});
