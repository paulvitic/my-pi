# Tasks

## 1. Background Service Worker State & Message Handler

- [x] 1.1 Add `let bridgedTabId = null` to background.js alongside existing state vars; verify it resets cleanly on service worker suspension (check `onSuspend` listener clears or documents reset behavior)
- [x] 1.2 Add `select-tab` case to the `chrome.runtime.onMessage` listener in background.js: validate tab exists via `chrome.tabs.get(tabId)`, set `bridgedTabId`, respond with `{ type: 'tab-selected', tabId }`; return failure response if tab does not exist — verify by sending a mock `select-tab` message in a test and asserting the response shape
- [x] 1.3 Extend `get-status` response to include `bridgedTabId` (null when unset) so the popup can reflect current selection — verify popup receives the field after pairing

## 2. Background Service Worker Tab-Closed Detection

- [x] 2.1 Register a `chrome.tabs.onRemoved` listener in background.js that clears `bridgedTabId` when the removed tab matches the current bridge; trigger a Chrome notification ("Bridged tab was closed. Please select a new tab.") — verify listener fires correctly by simulating tab removal in a test (mock `chrome.tabs.onRemoved`)

## 3. Command Execution Target Change

- [x] 3.1 Replace `chrome.tabs.query({ active: true, currentWindow: true })` in `handleCommand` with `bridgedTabId` lookup: return `{ outcome: 'failure', data: { error: 'no-target-tab' } }` when `bridgedTabId` is null, otherwise call `chrome.tabs.get(bridgedTabId)` — verify "no target" path with a test that dispatches a command while no tab is bridged
- [x] 3.2 Verify that an in-flight command when the bridged tab closes returns a failure outcome (not an unhandled crash) — check that existing try/catch in `handleCommand` covers the `chrome.tabs.get` throw; add a unit test if coverage is missing

## 4. Popup UI — Tab List & Selection

- [x] 4.1 Add a `<div id="tab-list">` section to popup.html that appears after pairing; include a heading and container for tab entries — verify it renders without errors when the extension is loaded
- [x] 4.2 In popup.js, on DOMContentLoaded and every 2 seconds (matching design poll interval), call `chrome.tabs.query({})` and render each tab as a clickable row showing favicon + title (truncated) + URL hostname — verify tab list populates when popup opens with tabs open
- [x] 4.3 Highlight the currently bridged tab in the list using the `bridgedTabId` from the `get-status` response; show "No tab selected" notice when null — verify highlight clears/updates after selecting a different tab

## 5. Shared Messages Module

- [x] 5.1 Add `select-tab` and `tab-selected` message shape constants/helpers to `src/shared/messages.js` — verify messages.test.js passes and covers the new shapes

## 6. Integration Verification

- [x] 6.1 Manually load unpacked extension, pair, select a tab, issue a command via server — verify command executes in the selected tab not the active tab; switch bridged tab mid-session and confirm WebSocket stays alive and next command targets the new tab; close the bridged tab and confirm notification fires and popup shows "No tab selected"