# Proposal

> **Draft, updated after exploration.** Decisions made so far are recorded in design.md; the few remaining open points are listed there.

## Why

The agent session service hosts **one conversation for the whole service**, owned by whoever sends the first message. Building the tools gateway (PR #31) and the UAT of `define-default-agent-foundations` exposed what that costs:

- **Only one person can use the service.** `SessionHost` holds a single session, a single `ownerUserId`, one event stream, one history. A second signed-in user gets `403` on reset and shares the first user's run state. The product direction (ADR 006, ADR 007) is about six family members, each with their own conversation.
- **The session is created before anyone has signed in.** The service warms up the session at start so the browser tools and pairing code are ready (`agent-session-runtime`: pairing code visible without a message). So the conversation owner is unknown when the session is built. That is why credentialed remote services in the tools gateway are available only after "New chat", and why their token cannot follow the user.
- **The browser tools cannot be shared.** Every conversation starts its own browser-control child on fixed port 8765 and the extension is fixed to that port. The UAT showed what a second holder of the port does (no tools, no warning). Two users' sessions cannot both have browser tools until the connection manager can route by user (ADR 006 D11).
- **Approvals, history and events are global.** Gateway approvals, the SSE stream and `GET /api/history` have no notion of "whose".

## What Changes

- **One conversation per user.** A session registry maps `userId` to a session host. Each user gets their own session, history, run state, event stream, stop and reset, and approvals. With identity disabled, one implicit local user keeps today's behaviour.
- **Sessions are created when the user sends their first message** (not at service start), so the owner is known when the session is built. The tools gateway then builds credentialed services for the right user from the first message.
- **Events and approvals are scoped to their owner.** A user only receives their own events and proposals; only they can decide them. Leakage across users is a tested security property.
- **Bounded.** A cap on concurrent sessions is a safety net. Ordinary sessions are not evicted when idle (they hold only memory and there is no persistence to restore them from).
- **Browser tools, stopgap:** until the always-on connection manager (ADR 006 D11) exists, the browser-control server is attached to **one user's session at a time** (a "browser lease"), released on that user's "New chat" or after about 30 minutes idle. Other users chat without browser tools and are told why. The connection manager is single-tenant (one port, one pairing code, global commands, proposals and audit log), so it cannot yet tell two users apart.
- **The local model is exclusive.** The inference server cannot run several sessions in parallel, so an `InferenceGate` lets one run use the local model at a time, first come first served. A user who tries to start a run while another holds it gets a plain "busy, try later" message (not queued). The hold lasts for the whole run, approval waits included.

### Non-Goals

- The always-on connection manager with browser-control sessions, HTTP transport, per-user pairing and TypeScript migration (ADR 006 D11): a separate, larger change.
- Showing the pairing code in the web app instead of the console (D7/D11 item 3).
- Per-user provider settings, the Anthropic path with the user's own key and spend cap (ADR 007 D8/D9; those users would bypass the gate), showing who currently holds the local model, and per-turn release of the model (spike S4).
- Persisting conversations (restart still clears every chat) and a conversations list or resume API; the API keeps its shape, with an implicit current chat per user.
- A user-facing flow to connect third-party accounts.

## Capabilities

### New Capabilities

- `per-user-sessions`: how sessions are created, isolated, bounded and cleaned up per authenticated user, and how the browser tools are attached while the connection manager is still single-session.

### Modified Capabilities

- `agent-session-runtime`: one conversation per user; sessions created at the user's first message; browser tools attach to one session at a time; one run at a time per conversation with exclusive use of the local model.
- `chat-http-api`: send, stream, history, stop and reset are per authenticated user; a message is refused with a distinct "local model busy" answer while another user's run holds the model.

## Impact

- **Code**: `services/agent-session/src/session-host.ts` (becomes per user), a new session registry, `server.ts` (resolve the user's host per request; scope SSE and `/api/approvals`), `index.ts` (no eager warm-up; browser lease; limits), `tools-gateway` (owner known at session build), chat page (a user without browser tools sees why).
- **Tests**: server, host, identity and tools-gateway tests gain multi-user cases; new isolation tests.
- **Docs**: `docs/agent-session-service.md`, `docs/architecture.md` (2b), ADR 006 status note, ADR 008 consequences; a new ADR only if the browser-lease or concurrency decision is architectural.
- **Related changes**: `surface-browser-tools-availability` (tool-availability status becomes per session; apply it first, then adapt it here), `define-agent-tools-gateway` (its documented owner-at-start limitation is lifted here).
- **ADR 007**: D8 says local-model users wait in a shared queue; this change refuses instead ("busy, try later") by decision. Record the deviation in ADR 007 at archive.
- **Breaking**: with identity enabled, `403 session-owned-by-another-user` goes away (each user has their own). Identity-off behaviour is unchanged.
