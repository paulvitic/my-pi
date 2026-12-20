# Proposal

> **First draft, written alongside `define-agent-tools-gateway` so the context is not lost.** The Open Questions in design.md need decisions before this is applied.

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
- **Bounded and self-cleaning.** A cap on concurrent sessions and idle eviction free memory and helper processes.
- **Browser tools, stopgap:** until the always-on connection manager (ADR 006 D11) exists, the browser-control server is attached to **one user's session at a time** (a "browser lease"); other users chat without browser tools and are told why. (See Open Questions: this is the main decision to confirm.)
- **Running models:** runs of different users may overlap or queue; the draft proposes a simple configurable limit on concurrent runs (see Open Questions).

### Non-Goals

- The always-on connection manager with browser-control sessions, HTTP transport, per-user pairing and TypeScript migration (ADR 006 D11): a separate, larger change.
- Showing the pairing code in the web app instead of the console (D7/D11 item 3).
- Per-user provider settings and the inference queue (ADR 007).
- Persisting conversations across service restarts.
- A user-facing flow to connect third-party accounts.

## Capabilities

### New Capabilities

- `per-user-sessions`: how sessions are created, isolated, bounded and cleaned up per authenticated user, and how the browser tools are attached while the connection manager is still single-session.

### Modified Capabilities

- `agent-session-runtime`: "One agent conversation per service" becomes one conversation per user; session creation moves to the user's first message; one run at a time becomes per user. (Delta drafted below; the "browser tools" and "eager start" requirements also change and still need delta text. See design.md.)
- `chat-http-api`: stream events, read the conversation, stop and reset become per authenticated user. (Delta not yet drafted.)

## Impact

- **Code**: `services/agent-session/src/session-host.ts` (becomes per user), a new session registry, `server.ts` (resolve the user's host per request; scope SSE and `/api/approvals`), `index.ts` (no eager warm-up; browser lease; limits), `tools-gateway` (owner known at session build), chat page (a user without browser tools sees why).
- **Tests**: server, host, identity and tools-gateway tests gain multi-user cases; new isolation tests.
- **Docs**: `docs/agent-session-service.md`, `docs/architecture.md` (2b), ADR 006 status note, ADR 008 consequences; a new ADR only if the browser-lease or concurrency decision is architectural.
- **Related changes**: `surface-browser-tools-availability` (tool-availability status becomes per session; apply after or fold in), `define-agent-tools-gateway` (its documented owner-at-start limitation is lifted here).
- **Breaking**: with identity enabled, `403 session-owned-by-another-user` goes away (each user has their own). Identity-off behaviour is unchanged.
