# Design

## Context

See proposal.md — Why. This is a greenfield proof of concept: no source exists in this workspace yet. The goal is to prove the Option-B control channel (local server driving a browser extension over WebSocket) with deterministic commands, audit logging, and channel-level safety rails. No LLM or autonomous decision-making is in scope.

Constraints carried from the prior architecture exploration: credentials, 2FA, and session cookies must stay on the user's machine; sensitive financial data stays in memory only; never auto-submit; pause on CAPTCHA/OTP.

## Goals / Non-Goals

**Goals**
- Prove that a local server can dispatch commands to, and receive structured results from, an extension running in the user's real browser tab.
- Establish the command/result message contract and connection lifecycle that later agentic work will build on.
- Demonstrate the safety rails end-to-end at the channel level (no auto-submit, pause-on-challenge, in-memory-only sensitive values).

**Non-Goals**
- Any page-content understanding, LLM reasoning, or action selection.
- Real tax-portal integration or production hardening.
- Multi-tab orchestration, persistent form storage, or packaging/distribution of the extension.

## Decisions

### D1: Transport — WebSocket over a local loopback server
The extension connects to a small local server over WebSocket (`ws://localhost`). Rationale: full-duplex, low-latency, and a natural fit for a request/response command loop with correlation ids. Alternative considered: Chrome native messaging (tighter browser coupling, but awkward for a server that may run separately and wants to stream many commands); HTTP polling (higher latency, no push). WebSocket keeps the server process independent of the browser's lifecycle.

### D2: Command model — typed, correlation-id'd messages
Every command carries `{ id, name, params }`; every result carries `{ id, outcome, data? }`. Rationale: the correlation id makes results matchable to commands and lets the audit log tie dispatch to outcome. Alternatives considered: fire-and-forget (no result traceability) and free-form payloads (hard to validate and log). A fixed, enumerated command set (navigate / read-field / write-field) keeps the POC deterministic.

### D3: Pairing — shared-secret handshake before any command is honored
The extension and server complete a pairing handshake (a shared token presented at connection time) before the extension accepts commands. Rationale: prevents an unrelated local process from driving the user's browser. Alternative considered: trusting any localhost connection (rejected — too permissive for a tool that touches authenticated sessions).

### D4: Execution boundary — extension runs commands in the active tab via content scripting
The extension executes commands against the active tab using the page's existing DOM and session; it never requests credentials. Sensitive values are held in memory for the session only and cleared on disconnect. Rationale: this is the core privacy property of Option B and must be structural, not incidental.

### D5: Safety rails enforced in the extension, not just the server
The "no auto-submit" and "pause on challenge" rules are enforced where execution happens (the extension), with the server refusing to dispatch submit-like commands as a second layer. Rationale: defense in depth — a buggy or compromised server cannot cause a submission. Challenge detection in the POC is a conservative heuristic (e.g., presence of known CAPTCHA/OTP markers); full fidelity is out of scope.

### D6: Audit log — in-memory append-only structure, surfaced on failure
Entries are appended in memory keyed by correlation id and updated with outcomes. Persistence is deliberately out of scope for the POC; logging failures are surfaced rather than swallowed. Rationale: keeps the POC free of storage/privacy surface while still demonstrating traceability.

## Risks / Trade-offs

- [WebSocket server must run locally and be reachable] → Bind to loopback only; pairing token limits exposure.
- [Challenge detection is heuristic and may miss or false-positive] → Acceptable for POC; fail safe by pausing on any suspected challenge rather than proceeding.
- [DOM-based field targeting is brittle across pages] → POC targets a controlled demo page; robust selectors are deferred to the agentic phase.
- [In-memory-only audit log loses history on restart] → Intentional for POC; persistence is a later decision once the data model is proven.
- [Extension permissions broad enough to script pages could concern users] → Scope manifest permissions minimally; document exactly what access is granted.

## Migration Plan

Not applicable — this is an initial scaffold with no prior behavior. Rollout is simply: run the local server, load the unpacked extension, pair, and run the demo command script. Rollback is stopping the server and disabling the extension; no state persists.

## Open Questions

- Exact demo-page target and command script contents (can be chosen during implementation without changing specs).
- Whether the pairing token is generated per-run or fixed for local dev convenience.