# Design

## Context

See proposal.md — Why. The current POC auto-connects on install/startup with a hardcoded `PAIRING_TOKEN = 'dev-token-12345'` in both server and extension. The server's `ControlServer` class validates pairing tokens in `handleMessage()`. The extension's `background.js` calls `connect()` unconditionally at service worker startup and on `onInstalled`/`onStartup`.

## Goals / Non-Goals

**Goals:**
- Replace hardcoded token with runtime-generated code
- Gate connection behind explicit user action (code entry + Connect button)
- Provide clean disconnect path that stops all automatic reconnection
- Keep existing test infrastructure working with minimal changes

**Non-Goals:**
- Code rotation during an active session
- Multi-user or multi-server pairing
- Persisting codes across server restarts
- Encrypting the WebSocket connection (still loopback-only)

## Decisions

### 1. Code generation: `crypto.randomBytes(4).toString('hex')` → 8-char hex string

**Rationale**: Short enough to type manually (8 chars), sufficiently random for a POC (4 billion combinations), no external dependencies. Generated once in the `ControlServer` constructor, stored as instance property.

**Alternative considered**: UUID — too long to type manually. Numeric PIN — less secure, harder to read from terminal alongside other output.

### 2. Connection state machine in background.js

States: `disconnected` → `connecting` → `paired` → `disconnecting` → `disconnected`

The `connect()` function is only called from the popup's message handler (when user clicks Connect with a code). Auto-reconnect on unexpected drop is preserved but gated: if the user explicitly disconnected, `reconnectTimer` is never scheduled.

A new `userDisconnected` flag distinguishes "connection dropped unexpectedly" (reconnect) from "user clicked Disconnect" (don't reconnect).

**Alternative considered**: Event-driven state machine library — overkill for 4 states in a POC.

### 3. Popup ↔ service worker communication

Popup sends `{ type: 'connect', token: enteredCode }` to the service worker via `chrome.runtime.sendMessage`. Service worker attempts connection and pairs. Response indicates success/failure. Popup polls status as it does today.

For disconnect: popup sends `{ type: 'disconnect' }`, service worker closes WebSocket and sets `userDisconnected = true`.

**Alternative considered**: Popup opens WebSocket directly — rejected because the service worker owns the connection lifecycle and command execution; splitting would create two sources of truth.

### 4. Server code display

On startup, after creating the `WebSocketServer`, log: `Pairing code: <code>` alongside the existing listening message. The code is available via `server.pairingCode` property for programmatic access in tests.

## Risks / Trade-offs

- **Code visible in terminal scrollback** → Acceptable for POC; document that users should clear terminal or restart server if concerned. Production would use QR codes or ephemeral display.
- **No rate limiting on wrong guesses** → Acceptable for loopback-only POC. An attacker with local access already has bigger problems. Note as future hardening.
- **Service worker suspension during pending connection** → Chrome MV3 service workers can suspend after ~30s idle. The connect attempt is fast (<1s), so this is unlikely to be an issue. If it becomes one, use `chrome.alarms` to keep alive during connection attempts.
- **Breaking change for existing tests** → Tests that rely on auto-connect or static token need updating. This is expected and tracked in tasks.