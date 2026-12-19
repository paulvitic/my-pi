# Tasks

Conventions: all changes are in the browser extension and its tests; the extension is classic JavaScript, so its code stays JavaScript (ADR 004: migration is separate), while new test files are TypeScript. Extension tests load `background.js` into a `vm` sandbox with a mocked `chrome` object and use jsdom for pages. Docs under `docs/` are edited with the `okf-knowledge` skill only. Commit per task group.

## 1. The rule and the session state

- [x] 1.1 In `packages/browser-extension/background.js` add the pure helpers from design D1: parse a target address into `{ origin }` or `{ error: 'invalid-url' | 'unsupported-scheme' }`, and decide whether an origin is allowed given the tab's current address and the allowed set. Verify with a table-driven unit test: same origin allowed; default-port normalisation (`https://a.example:443` equals `https://a.example`); different scheme, host, port, `www.` and lookalike hosts refused; `https://example.com@evil.net/` resolved to `evil.net`; `//evil.net`, relative and empty addresses `invalid-url`; `javascript:`, `data:`, `blob:`, `file:`, `view-source:`, `about:blank`, `chrome:` `unsupported-scheme`; a blank or browser-internal current page gives no current origin.
- [x] 1.2 Add the in-memory session state from design D2 (`allowedOrigins`, `siteRequests` capped at five, no duplicates, newest last) with `resetSiteAccess()` called from `disconnect()`, the `select-tab` handler and the bridged-tab-closed handler. Verify with tests: each trigger clears both structures; automatic reconnect does not; the cap drops the oldest; a duplicate origin is recorded once; nothing is written to any storage API (the mocked `chrome.storage` is never touched).

## 2. Enforcement

- [x] 2.1 Make `executeNavigate` apply the rule with the tab's address read from the browser at that moment (design D3, D4): refuse with `origin-not-allowed` (origin and message), `unsupported-scheme`, or `invalid-url`, before any call to `chrome.tabs.update`; record a request and raise a notification for a new `http(s)` origin only. Verify with tests: a refused navigation never calls `tabs.update` or `scripting.executeScript`; the result carries the origin and the "ask the user" message; same-site and allowed-site navigations behave exactly as before, including the existing challenge-detection results; non-web and malformed addresses create no request and no notification.
- [x] 2.2 Handle accepted navigate proposals (design D3): the navigation proceeds and its origin joins the allowed set; a `javascript:` or other non-web proposal is still refused even if accepted. Verify with tests on the proposal path, including that a rejected or expired proposal changes nothing.
- [x] 2.3 Confirm the server cannot change the allowed set (design D6): send hostile variants through the extension's message handler (commands and proposals with `allowOrigin`-style parameters, unknown message types). Verify the allowed set and request list are unchanged afterwards and the navigation is still refused.

## 3. The popup

- [x] 3.1 Extend `get-status` with `siteRequests` and `allowedOrigins`, and handle `allow-origin` and `dismiss-origin` (design D5, D6): allowing requires the origin to be in the request list; both are accepted only from the extension's own pages (sender id matches and the sender is not a tab). Verify with tests: allow moves an origin from requests to allowed; allowing an origin that was never requested does nothing; messages from a sender with a tab, or from another extension id, are ignored.
- [x] 3.2 Add the request list to the connected view of `popup.html` and `popup.js`: each request shows the origin and the *Allow for this session* and *Not now* buttons; allowed sites for this session are listed read-only; nothing is rendered as HTML. Verify with popup tests (extend the existing stubbed-DOM harness, adding the new element ids): a request appears and disappears with the status; the buttons send the right messages; an origin containing markup is shown as text; with no requests the section is hidden.

## 4. The injection suite and the whole chain

- [x] 4.1 Add the table-driven hostile-address suite from design D7 as a TypeScript test over the real command path (`handleCommand` with a mocked `chrome`), asserting for every entry that no navigation call is made and the outcome is the expected refusal. Verify the suite passes and that deleting the enforcement (temporarily, locally) makes it fail.
- [x] 4.2 Add hostile-page cases in jsdom (visible and hidden instruction text, a malicious link) driven through `read-page` and then a navigate command, and extend the end-to-end chain test: MCP client, server, real `background.js`, jsdom page. Verify: the exfiltrating navigation is refused; the text the agent receives contains the origin and the instruction to ask the user; after the popup's allow message a retry succeeds; after the session is cleared (disconnect, or a different tab bridged) it is refused again.
- [x] 4.3 Run the whole suite and the type check. Verify `pnpm test` and `pnpm typecheck` pass and the previous test count has not dropped.

## 5. Documentation

- [x] 5.1 Update `docs/browser-control.md` with the `okf-knowledge` skill: replace the known gap "navigate and read-page run without approval" by a short description of the policy (exact origin, current site or allowed for the session, user decides in the extension, nothing saved) and its limits (redirects not re-checked, no saved sites, a blank tab needs the first site allowed); add a line to the agent session service runbook so operators know why the agent may report that a site needs allowing. Verify all links in `docs/` resolve and no private details appear.

## 6. Wait for the user's decision (revision after acceptance testing)

Acceptance testing showed that answering at once makes the agent reply before the user can act. The design (D4) and the specs were revised: a navigation to a new site is held open while the user decides.

- [x] 6.1 Make `executeNavigate` hold the command open for up to 60 seconds (`SITE_DECISION_WAIT_MS`) when a site needs permission, settling on allow, dismiss, request eviction, timeout, or `resetSiteAccess()` (design D4). On allow the navigation proceeds and the command succeeds; otherwise return `origin-not-allowed` with a message that says declined, not decided in time, or session ended. Verify with tests (wait shortened through the sandbox): allow during the wait proceeds and calls `tabs.update` only afterwards; dismiss, timeout, disconnect, a different tab and a closed tab each return the right message and never navigate; two waiting commands for one origin both settle; allowing after a timeout allows the site without carrying out the earlier command; the request stays listed after a timeout and is removed on allow or dismiss; no timer is left running.
- [x] 6.2 Raise the MCP `navigate` tool's time limit to 75 seconds in `services/connection-manager/mcp-server.js` (read-page keeps 20), and mention in the tool description that opening a new site may wait for the user. Verify with a test that records the time limit passed to the control server for each tool, and that existing MCP tests still pass.
- [x] 6.3 Update the existing tests to the waiting behaviour: shorten the wait in the sandbox by default; keep the hostile-address and chain suites meaningful (the attack is still refused when the user does not allow it); add chain tests: the agent's `navigate` call stays pending until the user allows, then succeeds; it returns a refusal when the user dismisses; a call left undecided returns a refusal after the wait. Verify the suite passes and the meta-test still shows the injection suite fails without the check.
- [x] 6.4 Update the site access sections of `docs/browser-control.md` and `docs/agent-session-service.md` with the `okf-knowledge` skill: the agent now waits up to a minute for your click; the fallback when you do not decide in time; the time-limit note for other callers. Verify all links in `docs/` resolve.

## 7. Decide from the notification (revision after acceptance testing)

Users click the notification as if it were the permission dialog, and it only closed. It now offers the choices itself (design D5).

- [x] 7.1 Give the site request notification the two buttons and `requireInteraction` (design D5): `onButtonClicked` decides the matching pending request through `allowSiteRequest` / `dismissSiteRequest`; unknown ids, ids of requests no longer pending, and out-of-range button indexes do nothing; clicking the notification body opens the popup where the browser allows it; notifications are cleared on allow, dismiss, eviction and session reset. Verify with tests (the sandbox's notification mock supports ids, buttons, clearing and the click events): the buttons allow and dismiss and unblock a waiting navigation; stale and forged ids change nothing; clearing happens on every ending; repeated refusals do not create repeated notifications; existing notification uses (challenge, tab closed) are unchanged.
- [x] 7.2 Update the runbook text with the `okf-knowledge` skill: the notification carries the same choices. Verify all links in `docs/` resolve.
- [ ] 7.3 Manual check in the real browser, with the agent session service: bridge a tab on one site; ask the agent to open a second site; confirm the popup lists the request and a notification with two buttons appears while the agent waits, clicking Allow in either place lets the agent's call succeed in the same turn, a declined or ignored request makes the agent report that, and disconnecting then reconnecting clears the permission. Verify the observed behaviour for each step is recorded in the change notes.

## Workflow follow-up

- Open a pull request for the branch and merge it before archiving; archive on a separate branch through a pull request.
- At archive time run the vault sync check; most of it is done by task 5.1.
