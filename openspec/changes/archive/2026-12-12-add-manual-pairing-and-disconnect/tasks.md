# Tasks

## 1. Server: dynamic pairing code generation

- [x] 1.1 Replace hardcoded `PAIRING_TOKEN` constant in `src/server/index.js` with `crypto.randomBytes(4).toString('hex')` generated at startup; expose as `server.pairingCode` property. Verify: server starts and `console.log` shows an 8-char hex code alongside the listening message.
- [x] 1.2 Update `handleMessage()` to validate pair messages against the runtime-generated code instead of the static token. Verify: server rejects pair messages with wrong codes (test assertion).
- [x] 1.3 Confirm no other references to the old `PAIRING_TOKEN` remain in the codebase. Verify: `grep -r PAIRING_TOKEN src/` returns nothing.

## 2. Extension: remove auto-connect, add manual connect/disconnect

- [x] 2.1 Remove `chrome.runtime.onInstalled` and `chrome.runtime.onStartup` listeners that call `connect()` from `src/extension/background.js`. Verify: service worker no longer calls `connect()` on install/startup (no WS connection observed in DevTools after install).
- [x] 2.2 Add a `userDisconnected` flag and update `connect()` so it is only called from the popup message handler. Guard reconnect timer: skip scheduling if `userDisconnected` is true. Verify: manual test — connect, disconnect, simulate drop; no automatic reconnect after user-initiated disconnect.
- [x] 2.3 Implement disconnect handler: close WebSocket, set `userDisconnected = true`, reset connection state to `disconnected`. Respond to `{ type: 'disconnect' }` message from popup. Verify: after disconnect message, WS is closed and extension shows disconnected state in popup.
- [x] 2.4 Handle `{ type: 'connect', token: <code> }` message from popup: attempt WebSocket connection, send pair message with entered code, respond success/failure to popup. Verify: wrong code produces error response; correct code produces success response and paired state.

## 3. Extension popup: UI for manual pairing and disconnect

- [x] 3.1 Replace auto-connect UI in `src/extension/popup.html` / `popup.js` with a code input field, Connect button, and Cancel button. Show Disconnect button when connected and paired. Show error message on failed pairing. Verify: popup renders correctly in all states (pre-connect, connecting, paired, error).
- [x] 3.2 Wire up popup Connect button: send `{ type: 'connect', token: enteredCode }` to service worker, display result (success → show disconnect button, failure → show error). Verify: clicking Connect with valid code transitions popup to connected state; invalid code shows error.
- [x] 3.3 Wire up popup Disconnect button: send `{ type: 'disconnect' }` to service worker, reset popup to pre-connect state. Verify: clicking Disconnect returns popup to code-entry view.
- [x] 3.4 Wire up Cancel button: clear input field and return to initial popup state (or close if appropriate). Verify: Cancel clears the code input.

## 4. Update tests

- [x] 4.1 Update `tests/server-pairing.test.js`: replace static token references with dynamic code from `server.pairingCode`. Verify: all server pairing tests pass.
- [x] 4.2 Update `tests/extension-pairing.test.js`: remove auto-connect assumptions; test manual connect flow with correct/wrong codes. Verify: all extension pairing tests pass.
- [x] 4.3 Add test for user-initiated disconnect: verify reconnect timer is NOT scheduled after explicit disconnect. Verify: new test passes and old reconnect-on-disconnect test is updated or removed.

## 5. Integration verification

- [x] 5.1 End-to-end smoke test: start server, read displayed code, enter it in extension popup, confirm connection pairs successfully, issue a command, click Disconnect, confirm extension stops accepting commands. Verify: full manual flow completes without errors.