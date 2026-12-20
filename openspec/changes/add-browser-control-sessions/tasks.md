# Tasks

> First draft. Groups 1 and 2 come first; the rest depends on the Open Questions in design.md.

## 1. Understand and decide

- [ ] 1.1 Reproduce the extension connection drops (status then "no extension connected", and during an approval) with the connection-manager log and the extension service worker console; confirm or replace the MV3 suspension suspicion. Record the findings in design.md D5.
- [ ] 1.2 Close the Open Questions in design.md (who starts the service, TypeScript order, pairing hand-off, defaults, service-to-service auth, order with `improve-extension-approval-ux`).
- [ ] 1.3 Draft the remaining spec deltas: `action-audit-log`, `browser-action-execution` (per-session limits), `chat-http-api` and `chat-web-ui` (pairing panel and state), `agent-session-runtime` tools-status per session.

## 2. Per-session core (no protocol change)

- [ ] 2.1 Extract the single-session logic of `ControlServer` into a per-session object; keep the stdio entry working as one implicit session. All existing connection-manager tests pass unchanged.
- [ ] 2.2 Add the session registry with creation, lookup, close and idle expiry; sessions keyed by user.

## 3. Pairing, routing and resume

- [ ] 3.1 One-time, short-lived codes bound to a session; pairing binds the connection and returns a resume token. Tests: wrong, used, expired and other-session codes.
- [ ] 3.2 Route commands, proposals and results by session; per-session limits and timeouts; audit entries carry session and user. Isolation tests with two paired extensions.
- [ ] 3.3 Resume protocol with a grace period for pending proposals; session states pending, paired, disconnected.

## 4. Service surface

- [ ] 4.1 Session HTTP API (create, status, close) with the shared secret, loopback only.
- [ ] 4.2 MCP over Streamable HTTP at `/mcp` with the session token; the same tools; refused without a valid token. Tests with the mock client used for the session-extras work.

## 5. Extension

- [ ] 5.1 Configurable server URL (default unchanged), connection state shown in the popup, reconnect with resume, keep-alive for the MV3 worker.

## 6. Agent session integration

- [ ] 6.1 A session-API client; build the HTTP MCP server definition with the session token; remove the stdio child, the port probe and the single-holder behaviour.
- [ ] 6.2 Pairing panel on the chat page (code, state, close) over the owner's authenticated endpoint and stream; tools-status derived from the session state with plain notices; the code never in the agent's context, history, other streams or the console. Tests including a second user.

## 7. Docs and verification

- [ ] 7.1 Update ADR 006 (D11 built, D7 progress), ADR 003 note, architecture, runbooks, quick-start and troubleshooting through the okf-knowledge skill.
- [ ] 7.2 `pnpm typecheck` and `pnpm test`. Manual check with two users and two Chrome profiles: separate sessions, one code each, resume after a dropped connection, "New chat" keeps the pairing.
