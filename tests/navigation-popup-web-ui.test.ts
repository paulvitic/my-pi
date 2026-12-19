/** The popup's site access section, in the real popup.html under jsdom (task 3.2). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const dir = join(import.meta.dirname, '..', 'packages', 'browser-extension');
const HTML = readFileSync(join(dir, 'popup.html'), 'utf8');
const SCRIPT = readFileSync(join(dir, 'popup.js'), 'utf8');

type Status = Record<string, unknown>;

async function openPopup(initial: Status, respond?: (m: Record<string, unknown>) => unknown): Promise<{
  doc: Document;
  sent: Record<string, unknown>[];
  setStatus(s: Status): Promise<void>;
  close(): void;
}> {
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', pretendToBeVisual: true });
  await new Promise<void>((r) => (dom.window.document.readyState === 'complete' ? r() : dom.window.addEventListener('load', () => r())));
  let status: Status = initial;
  const sent: Record<string, unknown>[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (dom.window as any).chrome = {
    runtime: {
      sendMessage: async (m: Record<string, unknown>) => {
        sent.push(m);
        if (m['type'] === 'get-status') return status;
        if (respond) {
          const r = respond(m);
          if (r instanceof Error) throw r;
          return r;
        }
        return { success: true };
      },
    },
    tabs: { query: async () => [] },
  };
  dom.window.eval(SCRIPT);
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 30));
  await settle();
  return {
    doc: dom.window.document,
    sent,
    setStatus: async (s) => {
      status = s;
      // the popup polls once a second; trigger an immediate refresh instead of waiting
      dom.window.dispatchEvent(new dom.window.Event('focus'));
      await settle();
    },
    close: () => dom.window.close(),
  };
}

const connected = (extra: Status = {}): Status => ({ connected: true, paired: true, url: 'ws://x', bridgedTabId: 1, pendingProposal: null, siteRequests: [], allowedOrigins: [], ...extra });
const hidden = (doc: Document, id: string): boolean => doc.getElementById(id)!.classList.contains('hidden');

test('with no requests and no allowed sites the section is hidden', async () => {
  const p = await openPopup(connected());
  assert.equal(hidden(p.doc, 'site-requests'), true);
  assert.equal(hidden(p.doc, 'allowed-sites'), true);
  p.close();
});

test('a request is listed with its origin and the two choices, and disappears when the status no longer has it', async () => {
  const p = await openPopup(connected({ siteRequests: ['https://example.org'] }));
  assert.equal(hidden(p.doc, 'site-requests'), false);
  const rows = p.doc.querySelectorAll('#site-request-entries .site-request');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.querySelector('.site-origin')!.textContent, 'https://example.org');
  assert.deepEqual([...rows[0]!.querySelectorAll('button')].map((b) => b.textContent), ['Allow for this session', 'Not now']);
  await p.setStatus(connected());
  assert.equal(hidden(p.doc, 'site-requests'), true);
  assert.equal(p.doc.querySelectorAll('#site-request-entries .site-request').length, 0);
  p.close();
});

test('Allow and Not now send the matching message for that origin', async () => {
  const p = await openPopup(connected({ siteRequests: ['https://a.example', 'https://b.example'] }));
  const rows = [...p.doc.querySelectorAll<HTMLElement>('#site-request-entries .site-request')];
  rows[0]!.querySelectorAll('button')[0]!.click();
  rows[1]!.querySelectorAll('button')[1]!.click();
  await new Promise((r) => setTimeout(r, 30));
  const decisions = JSON.parse(JSON.stringify(p.sent.filter((m) => m['type'] === 'allow-origin' || m['type'] === 'dismiss-origin'))) as unknown;
  assert.deepEqual(decisions, [{ type: 'allow-origin', origin: 'https://a.example' }, { type: 'dismiss-origin', origin: 'https://b.example' }]);
  p.close();
});

test('an origin containing markup is shown as text and nothing is interpreted', async () => {
  const evil = '<img src=x onerror="window.__pwned=1"><b>https://a.example</b>';
  const p = await openPopup(connected({ siteRequests: [evil], allowedOrigins: ['<script>window.__pwned=2</script>'] }));
  assert.equal(p.doc.querySelector('#site-request-entries .site-origin')!.textContent, evil);
  assert.equal(p.doc.querySelectorAll('#site-request-entries img, #site-request-entries b, #allowed-site-entries script').length, 0);
  assert.equal((p.doc.defaultView as unknown as { __pwned?: number }).__pwned, undefined);
  p.close();
});

test('sites allowed for this session are listed read-only', async () => {
  const p = await openPopup(connected({ allowedOrigins: ['https://docs.example.org', 'https://x.example:8443'] }));
  assert.equal(hidden(p.doc, 'allowed-sites'), false);
  assert.deepEqual([...p.doc.querySelectorAll('#allowed-site-entries li')].map((li) => li.textContent), ['https://docs.example.org', 'https://x.example:8443']);
  assert.equal(p.doc.querySelectorAll('#allowed-sites button, #allowed-sites input').length, 0);
  p.close();
});

test('the list is not rebuilt on every status poll, so a click that straddles a poll is not lost', async () => {
  const p = await openPopup(connected({ siteRequests: ['https://a.example'] }));
  const button = p.doc.querySelector('#site-request-entries button')!;
  await p.setStatus(connected({ siteRequests: ['https://a.example'] })); // same content, a new poll
  await p.setStatus(connected({ siteRequests: ['https://a.example'] }));
  assert.equal(button.isConnected, true, 'the same button element is still on the page');
  assert.equal(p.doc.querySelector('#site-request-entries button'), button);
  // a real change still re-renders
  await p.setStatus(connected({ siteRequests: ['https://a.example', 'https://b.example'] }));
  assert.equal(p.doc.querySelectorAll('#site-request-entries .site-request').length, 2);
  p.close();
});

const feedback = (doc: Document): string => doc.getElementById('last-decision')!.textContent ?? '';

test('after allowing, the popup says what happened', async () => {
  const p = await openPopup(connected({ siteRequests: ['https://a.example'] }));
  p.doc.querySelectorAll<HTMLButtonElement>('#site-request-entries button')[0]!.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(feedback(p.doc), 'Allowed https://a.example for this session.');
  assert.ok(p.doc.getElementById('last-decision')!.classList.contains('success'));
  p.close();
});

test('after dismissing, the popup says so', async () => {
  const p = await openPopup(connected({ siteRequests: ['https://a.example'] }));
  p.doc.querySelectorAll<HTMLButtonElement>('#site-request-entries button')[1]!.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(feedback(p.doc), 'Dismissed https://a.example.');
  p.close();
});

test('a choice that could not be applied is explained, not silently dropped', async () => {
  const cases: [unknown, RegExp][] = [
    [{ success: false, error: 'unknown-request' }, /Could not allow https:\/\/a\.example: that request is no longer waiting/],
    [{ success: false, error: 'forbidden' }, /the extension refused the message/],
    [new Error('Could not establish connection'), /the extension did not answer/],
    [{ success: false }, /unknown reason/],
  ];
  for (const [response, expected] of cases) {
    const p = await openPopup(connected({ siteRequests: ['https://a.example'] }), (m) => (m['type'] === 'allow-origin' ? response : { success: true }));
    p.doc.querySelectorAll<HTMLButtonElement>('#site-request-entries button')[0]!.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.match(feedback(p.doc), expected);
    assert.ok(p.doc.getElementById('last-decision')!.classList.contains('expired'));
    p.close();
  }
});
