# Proposal

## Why

We are building an AI agent that helps users complete web-based tax declarations inside their own already-authenticated tax portal. Before investing in an agentic decision loop, we need to de-risk the riskiest architectural assumption: that a local server can reliably drive a real, logged-in browser tab from outside the page, without ever handling the user's credentials or session cookies. This change builds the minimal proof-of-concept for **Option B** (browser extension as executor, driven by server-side commands over WebSocket), chosen in prior exploration because login, 2FA, and session cookies stay entirely on the user's machine.

## What Changes

- Add a local **control server** that exposes a WebSocket endpoint and dispatches deterministic, scripted browser-control commands to a connected extension.
- Add a **browser extension** that connects to the server over WebSocket, executes received commands against the active tab using the user's existing logged-in session, and returns structured results.
- Add an **audit log** of every command dispatched and executed (command, target, timestamp, outcome) so actions are traceable.
- Enforce **safety rails at the channel level**: no command may auto-submit a form; execution pauses and surfaces control back to the user when a CAPTCHA / OTP / challenge is detected; sensitive field values are kept in memory only and never persisted to disk or transmitted beyond what a command requires.
- Provide a fixed **demo script** of commands (e.g., navigate, read a field, type into a field) to demonstrate the loop end-to-end. No LLM, no autonomous decision-making, no real tax-portal integration.

Out of scope for this POC: any LLM/agent reasoning loop, page-content understanding beyond simple field read/write, real tax-portal automation, multi-tab orchestration, persistent storage of form data, and production hardening.

## Capabilities

### New Capabilities
- `extension-command-channel`: The WebSocket control channel between the local server and the browser extension — connection lifecycle, authentication/pairing of the extension to a server instance, and the command/result message contract.
- `browser-action-execution`: Execution of deterministic browser-control commands (navigate, read field, write field, etc.) inside the user's active tab using their existing session, with defined success/failure results.
- `action-audit-log`: A structured, append-only record of dispatched and executed commands for traceability.
- `safety-controls`: Channel-level safety rails — prohibition on auto-submit, pause-and-hand-back on CAPTCHA/OTP/challenge detection, and in-memory-only handling of sensitive values.

### Modified Capabilities
<!-- None: the project has no existing specs (openspec list --specs is empty). -->

## Impact

- **New code**: a control server component and a browser extension component (both greenfield; no source exists in this workspace yet).
- **Dependencies**: a WebSocket library/runtime on the server side; the browser extension manifest and messaging APIs on the client side. No external services.
- **Security/privacy**: credentials, 2FA, and session cookies remain on the user's machine and are never exposed to the server; sensitive form values stay in memory only.
- **No breaking changes**: this is an initial scaffold with no prior behavior to break.