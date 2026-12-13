# Proposal

## Why

Currently all commands execute against whatever tab happens to be active in the browser. This is fragile: if the user switches tabs while a command is in flight, it hits the wrong page. The user should explicitly select which tab the extension bridges with the server, and should be able to change that selection without tearing down the connection.

## What Changes

- After pairing, the popup displays a list of open browser tabs (title + URL). User selects one to bridge.
- Commands execute against the selected bridged tab (`bridgedTabId`) instead of the active tab.
- User can switch the bridged tab at any time without disconnecting. The WebSocket connection stays alive; only the execution target changes.
- If the bridged tab is closed, the extension notifies the user via notification and clears the binding. No further commands execute until a new tab is selected.
- New `select-tab` message type allows the popup to communicate tab selection to the service worker.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `browser-action-execution`: The "Commands execute in the user's active tab" requirement changes: commands now execute against a user-selected bridged tab rather than the active tab. The requirement text and scenarios are modified to reflect explicit tab binding.

## Impact

- `src/extension/background.js`: Add `bridgedTabId` state; change command execution to target bridged tab; add tab selection handler; handle tab-closed edge case via `chrome.tabs.onRemoved`.
- `src/extension/popup.html` + `popup.js`: Add tab list UI with selection; show current bridged tab; handle tab-closed notification.
- `src/shared/messages.js`: Add `select-tab` message type.
- `tests/`: New tests for tab selection, switching, and tab-closed edge case.
- No new manifest permissions (already has `tabs`). No server changes required.