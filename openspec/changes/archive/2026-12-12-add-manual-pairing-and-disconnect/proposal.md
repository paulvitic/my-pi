# Proposal

## Why

The current POC auto-connects the extension to the control server on install/startup with a hardcoded pairing token. This means any local process that knows the token can drive the browser without explicit user consent. The user should control when and whether the extension connects, and should be able to sever the connection at any time.

## What Changes

- **BREAKING**: Remove auto-connect on install/startup. Extension no longer opens a WebSocket until the user explicitly initiates it.
- Server generates a random pairing code at startup and displays it in the terminal output. The hardcoded `PAIRING_TOKEN` constant is removed.
- Popup UI gains a code input field with Connect and Cancel buttons. User enters the code shown by the server to initiate pairing.
- Popup shows a Disconnect button when connected and paired. Clicking it closes the WebSocket, resets extension state, and stops automatic reconnection.
- Wrong code results in a clear error message in the popup; user can retry.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `extension-command-channel`: Pairing requirement changes from implicit/auto to explicit user-initiated with server-generated code. Connection lifecycle gains a user-controlled disconnect path. The "Extension connects to the control server" requirement is modified: connection is no longer automatic but gated on user action. The "Extension pairing with a server instance" requirement is modified: pairing uses a server-generated one-time code entered by the user rather than a pre-shared static token.

## Impact

- `src/server/index.js`: Replace hardcoded token with runtime code generation; display code on startup; validate entered code against generated code.
- `src/extension/background.js`: Remove auto-connect listeners; add manual connect/disconnect handlers; manage connection state lifecycle.
- `src/extension/popup.html` + `popup.js`: Add code input form, connect/cancel buttons, disconnect button, error display.
- `tests/server-pairing.test.js`, `tests/extension-pairing.test.js`: Update for dynamic code flow.
- No new dependencies. No manifest permission changes.