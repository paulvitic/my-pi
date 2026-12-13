# Design

## Context

See proposal.md — Why. Currently `background.js` executes all commands via `chrome.tabs.query({ active: true, currentWindow: true })`, targeting whichever tab is active. There is no concept of a persistent tab binding. The extension already has the `tabs` permission in its manifest, so querying open tabs requires no permission changes.

## Goals / Non-Goals

**Goals:**
- Introduce `bridgedTabId` as explicit execution target state
- Popup lists open tabs with title + URL for selection
- Tab switch without WebSocket disruption
- Graceful handling when bridged tab is closed

**Non-Goals:**
- Server-initiated tab selection (future work, will layer on top)
- Tab grouping or filtering
- Persisting tab selection across sessions or restarts
- Multiple simultaneous bridges (one tab at a time)

## Decisions

### 1. State storage: module-level variable in service worker

`bridgedTabId` lives as a `let` variable in `background.js`, same pattern as existing `ws` and `paired` variables. Service worker suspension clears it; user must re-select after wake. This matches current behavior where connection state also resets on suspension.

**Alternative considered**: `chrome.storage.session` — would survive suspension but adds async complexity and storage API surface for marginal benefit in a POC. Can revisit if suspension becomes painful.

### 2. Tab list refresh strategy

Popup queries `chrome.tabs.query({})` on load and via polling (every 2 seconds, matching existing status poll interval). Each tab entry shows favicon + title (truncated) + URL hostname. The currently bridged tab is highlighted.

**Alternative considered**: Push-based updates via `chrome.tabs.onUpdated/onRemoved/onCreated` listeners forwarded to popup — more responsive but requires message plumbing between service worker and popup. Polling is simpler and sufficient for POC.

### 3. Tab-closed detection

Service worker registers `chrome.tabs.onRemoved` listener. When the removed tab ID matches `bridgedTabId`:
- Clear `bridgedTabId` to null
- Send Chrome notification: "Bridged tab was closed. Please select a new tab."
- Popup will reflect the cleared state on next poll

**Alternative considered**: Check tab validity before every command execution — defensive but adds latency per command. The event listener approach catches it proactively.

### 4. Command execution target change

Replace:
```javascript
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
```

With:
```javascript
if (!bridgedTabId) { return { outcome: 'failure', data: { error: 'no-target-tab' } }; }
const tab = await chrome.tabs.get(bridgedTabId); // throws if tab closed
```

This makes the dependency on explicit selection mandatory — no silent fallback to active tab.

### 5. Message type for tab selection

Add `{ type: 'select-tab', tabId }` from popup to service worker. Service worker validates the tab exists, sets `bridgedTabId`, responds with confirmation. No server-side message needed — tab selection is purely extension-internal.

## Risks / Trade-offs

- **Service worker suspension loses bridgedTabId** → User sees "No tab selected" in popup and must re-select. Acceptable for POC; document as known limitation. Fix: `chrome.storage.session` persistence.
- **Race between tab close and command execution** → If a command is in-flight when the tab closes, `chrome.scripting.executeScript` will fail with a tab-not-found error. This is already handled by the existing try/catch in `handleCommand`. The result returns as a failure, which is correct.
- **Many open tabs make list unwieldy** → For POC, show all tabs sorted by last-accessed. Future: search/filter or pinned-tabs-only mode.
- **Polling overhead** → 2-second poll of `chrome.tabs.query({})` is lightweight. Not a concern.