# Design

## Context

See proposal.md for motivation. What this builds on:

- `navigate` reaches the extension as a direct `command` and runs `executeNavigate` (`chrome.tabs.update`, a one-second wait, then a CAPTCHA/OTP check). Proposals the user accepts run the same function. Page mutations are already proposal-only.
- The extension already keeps small in-memory state (the bridged tab, the pending proposal, a summary of the last page read) that resets when its background process restarts, and a popup that polls `get-status` once a second and sends messages such as `approve-proposal`.
- The agent-facing MCP layer turns a failed result into text for the model; for an error code it has no hint for, it appends the result's `message` field. So a clear `message` from the extension reaches the agent with no server change.
- `chrome.tabs.get` returns the tab's current `url` (the extension has the `tabs` permission).
- Existing extension tests load `background.js` into a Node `vm` sandbox with a mocked `chrome` object and run page-side functions in jsdom.

## Goals / Non-Goals

**Goals:**
- Stop an address the agent supplies from carrying information to a site the user has not agreed to.
- Keep the rule simple enough to explain in one sentence and to test exhaustively.
- Keep the decision in the extension, where the user's approvals already happen and which the agent cannot reach.

**Non-Goals:**
- Anything on the server, the wire protocol, or the MCP tools.
- Saved ("always allow") sites, per-user lists, wildcard or subdomain rules, redirect checking, or gating clicks and form submissions that lead off-site (they already need approval and show their destination).
- Hiding read results: reading the page the user bridged is the point of the product.

## Decisions

### D1: The rule

A navigation target is allowed when it parses as an `http` or `https` address **and** its origin equals either (a) the origin of the bridged tab's page as reported by the browser at the moment of the command, or (b) an origin in this session's allowed set. Origin is what the browser computes from the address (`new URL(address).origin`): scheme, host and port, with default ports normalised. Anything else is refused. The comparison is exact string equality of origins; there are no subdomain, path, or wildcard rules.

Consequences worth stating: user information in an address (`https://example.com@evil.net/`) does not change the host, so lookalike tricks resolve to the real host and are compared as such; relative addresses cannot be parsed without a base and are refused as invalid rather than guessed; a tab showing a blank or browser-internal page has no current origin, so the first address opened from it must be allowed by the user.

*Alternatives:* allow any address on the same registrable domain (rejected: needs a public-suffix list and widens trust); allow-list only, with no "current site" rule (rejected: every in-site navigation would need a click); check only the host (rejected: `http` versus `https` and ports are different servers).

### D2: Session state and when it resets

Two in-memory structures in `background.js`: `allowedOrigins` (a set) and `siteRequests` (an ordered list, one entry per origin, capped at five, oldest dropped first). A single `resetSiteAccess()` clears both and is called from `disconnect()`, when a tab is bridged (the `select-tab` handler), and when the bridged tab is closed. Restarting the extension's background process clears them implicitly because nothing is persisted. A dropped-and-restored connection (automatic reconnect) does not reset them: it is the same session from the user's point of view.

### D3: Where it is enforced

`executeNavigate` takes an option saying whether the user has already approved this exact navigation. A direct `navigate` command passes `false`: the rule applies. A navigate *proposal* the user accepted passes `true`: the user saw the address, so it proceeds and its origin is added to the allowed set. Two things hold in both cases: only `http(s)` addresses are opened (an accepted `javascript:` proposal is still refused), and the check uses the tab's current address read from the browser at that moment, not a remembered one.

### D4: Waiting for the decision, and the refusal

A navigate command for a new `http(s)` site is not answered at once. The extension records the request, notifies the user, and **holds the command open** until one of: the user allows the site (the navigation then proceeds and the command succeeds), the user dismisses the request, 60 seconds pass, or the session ends (disconnect, another tab, tab closed). The wait lives in a small table of waiters keyed by origin; `allowSiteRequest`, `dismissSiteRequest`, request eviction and `resetSiteAccess` settle them. Nothing is sent to the browser's navigation API, and the target is never contacted, until the user has allowed the site.

Every non-success ending returns `{ outcome: 'failure', data: { error: 'origin-not-allowed', origin, message } }` with a message that says what happened (declined, not decided in time, session ended) and, except after a decline, tells the agent: "Ask the user to click \"Allow for this session\" for it in the browser extension, wait until they say they have done so, then try again." After a decline the message says the user chose not to allow the site and not to retry unless asked. Non-web schemes return `{ error: 'unsupported-scheme', message }` and malformed addresses `{ error: 'invalid-url' }` at once; neither creates a request.

**Why wait.** Acceptance testing showed that refusing at once makes the agent reply before the user can act, and the user then has to go back to the chat and say "done". Proposals already hold the call open while the user decides; navigation to a new site now behaves the same.

**Time limits.** The wait (60 s) must be shorter than the caller's limit, which the extension cannot see. The MCP `navigate` tool's limit is raised from 20 s to 75 s (the wait, the one-second page wait, and overhead); that is the only server-side change. Callers with shorter limits (the interactive CLI's 15 s, the default 5 s) would time out first; if the user then allows the site, the extension still carries out that one navigation, which the user has approved. A test through the whole chain checks that the agent-facing text contains the message.

### D5: Site access requests and the popup

A request for an `http(s)` origin is added to `siteRequests` (no duplicates; moving an existing one to the end) and, when it is new, raises a browser notification that offers the same two choices as the popup (*Allow for this session*, *Not now*) and stays until acted on (`requireInteraction`). Acceptance testing showed users take the notification for the permission dialog and click it; a notification without choices simply closes. Its id is `site-request:<origin>`; the button handler accepts only ids that map to a request still pending, and decides it through the same functions the popup uses, so a notification can do nothing the popup cannot. Notifications are cleared when their request is allowed, dismissed, evicted, or the session ends. `get-status` additionally returns `siteRequests` and `allowedOrigins` (the latter read-only, so the user can see what is allowed). The popup lists requests in its connected view (re-rendered only when the lists change: the popup polls every second, and rebuilding the buttons on each poll would swallow a click that straddles one) with *Allow for this session* and *Not now*, sending `allow-origin` or `dismiss-origin` with the origin. Allowing validates that the origin is in the request list (so a message cannot allow an arbitrary origin it did not first see requested) before adding it.

### D6: Only the user's own interface can change the allowed set

`allow-origin` and `dismiss-origin` are handled only for messages from the extension's own pages: the sender's extension id matches and the sender is not a tab (the popup has no tab; a content script or injected frame would). The extension injects no content scripts and has no externally connectable pages, so web pages cannot send these messages at all. Server messages go through `handleMessage`, which has no case that touches site access, and a test sends hostile variants to prove it.

### D7: Injection test suite

A table-driven suite of hostile addresses (a different host, the scheme downgraded, a different port, a `www.` or lookalike subdomain such as `example.com.evil.net`, user-information tricks, a protocol-relative address, an encoded host, `javascript:`, `data:`, `blob:`, `file:`, `view-source:`, `about:blank`, an empty string) run against the rule and against the command path, asserting no `tabs.update` call. A second part builds hostile pages (visible and hidden instruction text, a malicious link) in jsdom and drives the extension through the same path the agent uses, and an end-to-end case through the MCP layer checks the whole chain: the page is read, the exfiltrating navigation is refused, the agent-facing text says to ask the user, the user's allow makes a retry succeed.

## Risks / Trade-offs

- **[More clicks for legitimate use]** → the current-site rule keeps in-site navigation free, and allowing is one click per site per session. Opening a first site from a blank tab always needs a click; accepted for this version.
- **[An allowed or current site that redirects elsewhere can still leak]** (for example a page with an open redirect) → not handled; recorded as a limit. A later version can check the final address and refuse to continue, or track the redirect chain.
- **[The user clicks Allow without reading]** → the popup shows only the origin, large and unambiguous; approval fatigue is a known limit of any prompt.
- **[A request goes unnoticed]** → notification plus the agent telling the user; the request stays listed until handled or the session ends. While it waits, the agent's tool call is blocked for up to a minute, like any proposal.
- **[Restart of the extension's background process clears the list mid-task]** → the user re-allows; documented. Persistence is a deliberate later step.
- **[False sense of complete protection]** → this closes one outbound channel (agent-built addresses). Clicks, form submissions and typing into fields stay governed by their own approvals; the limits are written down in the runbook.

## Open Questions

None that change the specs or the task breakdown. Wording of the user-facing texts (popup labels, notification, refusal message) is settled during implementation.
