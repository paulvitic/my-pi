# Design

> First draft. Items marked **Open** need a decision before apply.

## Context

Today (`services/connection-manager/`, `packages/browser-extension/`, `services/agent-session/`):

- `ControlServer` (`index.js`) owns one `WebSocketServer` on one port, one `pairingCode`, a `connectedClients` map (each client is paired against the single code), and global `pendingCommands`, `pendingProposals` and `AuditLog`. Commands go to "the" paired client.
- `mcp-stdio.js` constructs a `ControlServer` and an MCP server over stdio in one process (ADR 003); `createMcpServer(controlServer)` registers the tools (`status`, `navigate`, `read-page`, `propose-*`).
- The agent session starts that process as a child for each conversation (`browserControlServer()`), after a port probe; one wins the port, others run without browser tools.
- The extension background worker connects to a constant `ws://127.0.0.1:8765`, sends `pair` with the code the user typed, and keeps a single connection.
- The agent session already supports HTTP MCP servers with headers (`HttpMcpServerDefinition`), and a spike showed Pi's MCP client sends a per-session bearer header and that a `tool_call` hook can gate MCP tools.
- ADR 006 D11 sets the direction; D7 (pairing via the web app, configurable URL) builds on it; ADR 004 wants TypeScript.

## Goals / Non-Goals

**Goals:** each user has an isolated browser-control session; many sessions at once; one stable pairing per user across chats; the code reaches the user via the app and never the agent; extension connection survives short drops; the stopgap (single holder, per-conversation code) disappears.

**Non-Goals:** see the proposal (TLS and remote exposure, store distribution, approval semantics, identity changes, protocol rewrite).

## Decisions

### D1: A long-lived connection-manager service with a session registry

`services/connection-manager` runs on its own (`pnpm start:server`), listening on loopback for: the extension WebSocket, a small HTTP API for sessions (service to service), and the MCP endpoint. State is `Map<sessionId, Session>`; a session holds its user id, pairing state, the extension connection, pending commands and proposals, and its audit entries. `ControlServer`'s single-session logic becomes the per-session object, so existing behaviour (timeouts, limits, ping loop) is kept per session.

*Alternative:* keep a process per conversation and add ports. Rejected: needs the extension URL change anyway and still has no routing by user.

### D2: Session API between agent-session and the connection manager

`POST /sessions { userId }` returns `{ sessionId, pairingCode, mcpUrl, token }` (or the existing session if the user has one); `GET /sessions/:id` returns `pending | paired | disconnected` and the bridged tab's title/origin for display; `DELETE /sessions/:id` closes it. Authentication is a shared secret (`CONNECTION_MANAGER_SECRET`) over loopback in v1. The pairing code appears only in this API's response to agent-session, which passes it to the owner's page, never to the model.

### D3: MCP over Streamable HTTP with a session-scoped token

The MCP surface is served at `/mcp` on the connection manager. The bearer token identifies one session and is useless for any other. The agent session adds it as a header on the HTTP MCP server definition; the tool inventory and behaviour are unchanged. The stdio entry stays for standalone use (Pi's own `mcp.json`, the CLI, tests) as a single implicit session.

### D4: Pairing: one-time short-lived code bound to a session

A code is random, valid once, expires (draft: 10 minutes), and maps to exactly one session. The extension sends `pair { code }`; on success the server binds that WebSocket to the session, burns the code, and returns a **resume token**. A paired session rejects further pairing; re-pairing needs a new code from the owner.

### D5: Reconnect and resume

On a drop the extension reconnects with `resume { token }` and is rebound to its session if the session is still alive; pending proposals survive a grace period (draft: 2 minutes) before they fail as "extension disconnected". The extension adds a keep-alive suited to Manifest V3 (the worker is suspended when idle, which closes the socket) and shows its connection state. The session state is `pending` (no extension yet), `paired`, or `disconnected` (grace or beyond).

### D6: The pairing code reaches the user through the app

agent-session creates the user's session when a conversation first needs browser control and exposes the code and state to that user only (an authenticated endpoint and an event on their own stream). The chat page shows a small pairing panel (code, state, "close browser session"). The agent's `status` tool tells it only pending, paired or disconnected. The code is never in the model's context, the history, or the console.

### D7: Session lifetime is separate from conversation lifetime

A session belongs to the user, not to a conversation: "New chat" keeps it and its pairing. It ends on explicit close, after an idle timeout with no extension traffic and no agent calls (draft: 8 hours), on user sign-out, or when the connection manager restarts (sessions are in memory in v1; users re-pair).

### D8: Per-session limits, audit and approvals

The pending-proposal limit, timeouts and the site-access policy become per session. Audit entries carry `sessionId` and `userId`. Approval stays in the extension, unchanged; the server still never approves anything.

### D9: What agent-session drops

The stdio child, `browserControlServer()`, the port probe and the single-holder behaviour from `add-per-user-agent-sessions` and `surface-browser-tools-availability`. The tools-status event is derived from the session state (no session / pending / paired / disconnected) with the matching plain notice, so users see "browser not paired yet: enter this code" instead of a port error.

### D10: Standalone and Pi-personal use keep working

Starting `mcp-stdio.js` by itself (Pi `mcp.json`, CLI, tests) creates one implicit session with a printed code, as today. This keeps ADR 003's single-process use without a second code path in the session logic.

## Risks / Trade-offs

- **[Risk] One more process to run and keep healthy** → one documented start command; the agent session reports clearly when the connection manager is unreachable (tools unavailable, plain chat works).
- **[Risk] Cross-session leakage** (a command or proposal reaching the wrong extension) → routing keyed by session; tests that pair two extensions and prove isolation in both directions, including a token or code from the other session.
- **[Risk] Service-to-service secret on loopback** → acceptable for v1; TLS and stronger auth with ADR 005.
- **[Risk] MV3 suspension makes resume unreliable** → keep-alive plus resume tokens; the first task reproduces the drop before designing around a guess.
- **[Trade-off] In-memory sessions** → a connection-manager restart means re-pairing; persistence is not needed for the household.

## Migration Plan

1. Reproduce and understand the connection drops (task 1.1) before changing the protocol.
2. Introduce the per-session object inside the existing server behind the stdio entry (single implicit session), with all existing tests unchanged.
3. Add the session registry, HTTP API and MCP-over-HTTP; add the extension URL setting and resume.
4. Switch agent-session to the session API and HTTP MCP; remove the child, probe and lease behaviour; add the pairing panel.
5. Docs and ADR updates. Rollback: revert; the stdio path remains until step 4.

## Open Questions

1. **Who starts the connection manager?** A separate documented command, or launched by the agent session in development with a flag? (Draft: separate, documented.)
2. **TypeScript migration:** do it first as its own change, as part of this one, or after? ADR 004 puts shared wire types first.
3. **Pairing hand-off:** keep typing the code, or add the D7 hand-off from the web app in this change? (Draft: typing stays.)
4. **Defaults:** code lifetime, resume grace and session idle timeout.
5. **Service-to-service auth:** shared secret on loopback now; what replaces it with TLS (ADR 005)?
6. **Order with `improve-extension-approval-ux`:** the extension changes overlap (popup, background worker); which lands first?
