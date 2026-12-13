# Tasks

## 1. Project scaffolding

- [x] 1.1 Initialize server and extension project structure (directories, package manifests, build/run scripts) and verify both projects install and a stub server starts without errors
- [x] 1.2 Define the shared command/result message type (id, name, params / id, outcome, data) in a shared module and verify a unit test round-trips a sample command and result through serialization

## 2. Control channel (server side)

- [x] 2.1 Implement the WebSocket control server bound to loopback with connection tracking, and verify a test client can connect and the server reports it as connected
- [x] 2.2 Implement the pairing handshake (shared-token check at connection time) and verify an unpaired client's command is rejected while a paired client's command is accepted
- [x] 2.3 Implement command dispatch with correlation ids and "no executor available" handling, and verify dispatch returns a result for a paired client and a clear error when no extension is connected

## 3. Browser extension (client side)

- [x] 3.1 Implement extension WebSocket client with connect/reconnect and connection-state reporting, and verify the extension reconnects after a simulated connection drop
- [x] 3.2 Implement pairing on the extension side so commands are only accepted from a paired server, and verify an unpaired command is refused
- [x] 3.3 Implement deterministic command execution in the active tab (navigate, read-field, write-field) using the existing session, and verify each command against a controlled demo page returns the correct structured result
- [x] 3.4 Implement structured failure outcomes (unknown command, no target, field not found) and verify each failure case returns the expected outcome without modifying the page

## 4. Audit logging

- [x] 4.1 Implement in-memory append-only audit logging of dispatched commands (id, name, target, timestamp, dispatch outcome), and verify an entry is appended per dispatch including failed dispatches
- [x] 4.2 Link execution outcomes back to dispatch entries by correlation id and verify success and failure outcomes are recorded against the right entry
- [x] 4.3 Surface audit-logging write failures instead of dropping entries, and verify a forced logging error is reported to the operator

## 5. Safety controls

- [x] 5.1 Enforce no-auto-submit in the extension (refuse submit-like commands) with a server-side refusal as second layer, and verify a submit-like command is refused and logged on both layers
- [x] 5.2 Implement pause-on-challenge detection (conservative CAPTCHA/OTP heuristic) that halts execution and notifies the user, and verify execution pauses on a simulated challenge and resumes only after user confirmation
- [x] 5.3 Keep sensitive values in memory only and clear them on disconnect/session end, and verify no sensitive value is written to persistent storage and state is discarded on disconnect

## 6. End-to-end demonstration

- [x] 6.1 Provide a fixed demo command script (navigate, read-field, write-field) that runs against a controlled demo page, and verify the full loop executes end-to-end: server dispatches, extension executes in a real tab, results return, and the audit log captures every action

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.