# Design

> First draft. Items marked **Open** need a decision before apply.

## Context

Today (`services/agent-session/`):

- `SessionHost` wraps one `AgentSessionLike` created by a single `SessionFactory`. It tracks `ownerUserId` (set on first `send` or `reset`), `lastUserId`, run state, history and the SSE listeners.
- `startService` builds one factory and one host, calls `host.warmUp()` at start (eager), and again after each `reset`. Eager creation exists so the browser-control child starts and prints its pairing code without a message (`agent-session-runtime` scenarios).
- `server.ts` passes `user?.userId` into `host.send/reset` and treats the host as global for `/api/events`, `/api/history`, `/api/stop`, and (new in PR #31) `/api/approvals`.
- Each session starts its own browser-control MCP child (stdio) on `BROWSER_CONTROL_PORT` (8765). The extension is fixed to that port. Pairing code goes to the console.
- The tools gateway (PR #31) builds per-conversation extras with `getUserId: () => host.ownerUserId`. Credentialed services need the owner at session build; with eager creation it is unknown on the first conversation.
- ADR 006 D11 describes the real fix for browser control (always-on connection manager, per-user browser-control sessions, HTTP MCP with a session token). It is deliberately deferred.

## Goals / Non-Goals

**Goals:** each authenticated user has an isolated conversation; the session is built once the owner is known; no data crosses between users (events, history, approvals, stop/reset); resource use is bounded; identity-off keeps working as today.

**Non-Goals:** see the proposal (D11 connection manager, pairing in the web app, provider settings and inference queue, persistence).

## Decisions

### D1: A session registry of per-user hosts

`SessionRegistry` holds `Map<userId, SessionHost>`. `getOrCreate(userId)` returns the user's host; a host is the existing `SessionHost` with its owner fixed at construction (so `ownerUserId` stops being mutable state). Each host has its own `ApprovalBroker` (so approvals are isolated by construction, not by filtering). With identity off the registry has one host under the implicit user `local`.

*Alternative:* a single host that multiplexes users internally. Rejected: it spreads user checks through run state, history and listeners; a host per user makes isolation structural.

### D2: Create the session at the user's first message

The Pi session is built when a user first sends a message (the registry creates the host; the host creates the session as it already does lazily when not eager). Consequences: no service-start warm-up for users; the tools gateway sees the real owner at build time, lifting the credentialed-service limitation; `GET /api/history` and `GET /api/events` for a user without a session return empty/idle without creating one.

*Alternative:* create on first page load. Rejected: it spawns helper processes for visits that never chat.

### D3: Events, history, stop, reset and approvals resolve the caller's host

`server.ts` resolves `registry.get(user.userId)` per request. `/api/events` subscribes to that host (and its broker) only. `POST /api/approvals` decides against the caller's own broker, so "only the owner can decide" becomes "you can only decide your own". An unknown host yields an empty result (events, history) or a not-found (stop/reset/approvals), never another user's data.

### D4: Limits and eviction

A configurable cap on concurrent sessions (default 8, comfortably above the household size) and idle eviction (default 30 minutes with no run and no connected stream) dispose a host and everything it started. A returning user simply starts a new conversation. **Open:** exact defaults; whether eviction warns the user.

### D5: Browser tools while the connection manager is single-session (Open: confirm)

Until D11, only one browser-control child can hold port 8765. Draft: a **browser lease**. The first session that needs browser tools gets the browser-control server; the lease is released when that session ends (reset, eviction, disposal). Other sessions are built without the browser server and the agent is told so for that conversation (the capability map says what is and is not available; see `surface-browser-tools-availability`). The chat page shows a plain notice. The pairing code stays on the console, now printed when the lease is taken instead of at service start.

*Alternatives:* (a) per-user ports plus an extension setting, which needs the extension's configurable URL (ADR 006 D7) and still leaves pairing on the console; (b) do D11 first; (c) first-come lease. Recommended: the lease as a stopgap, D11 as its own change.

### D6: Concurrent runs across users (Open)

Runs of different users can overlap. A local model server may serialize or degrade under concurrency. Draft: a small semaphore on concurrent runs (default 1 for a single local model, configurable), with a "waiting for your turn" event. **Open:** whether to queue at all in this change or leave it to ADR 007's inference queue and allow overlap for now.

### D7: Identity off is the single-user case

`user` is undefined when identity is disabled; the registry maps that to the implicit `local` user. The bearer-token flow is unchanged.

### D8: Tools gateway adaptation

`createGatewayExtras` takes the host's fixed owner (`getUserId: () => owner`) and `approvals` is the host's own broker. Credentialed services are now built for the right user on the first message; the "owner known at conversation start" limitation and its console warning for the first conversation go away. Token refresh within a conversation remains a limitation.

## Risks / Trade-offs

- **[Risk] Cross-user leakage** (SSE, history, approvals) → host-per-user makes it structural; add explicit multi-user tests for every endpoint, including a user with no session.
- **[Risk] Resource growth** (a session may hold helper processes) → cap and idle eviction; dispose releases the browser lease.
- **[Risk] Browser lease surprises users** (someone else holds the browser) → plain notice, and the follow-up D11 change removes it.
- **[Risk] Local model overload** → D6.
- **[Trade-off] Lazy creation removes the pairing code at service start** → printed when the lease is taken; documented.

## Migration Plan

1. Land the registry with identity off behaving as today (one `local` host); all existing tests pass.
2. Switch the server to per-user resolution behind identity; add multi-user tests.
3. Move to lazy creation, add the browser lease, limits and eviction.
4. Adapt the tools gateway; update docs and ADR notes.

Rollback: revert the change; sessions return to a single host. No data migration (conversations are in memory).

## Open Questions

1. Browser lease (D5) as the stopgap, or do D11 first / per-user ports?
2. Concurrent runs (D6): semaphore with a queue message, or allow overlap until ADR 007?
3. Defaults for the session cap and idle timeout (D4); warn on eviction?
4. Should a user be able to reconnect to a running session from a second tab or device (yes by design: same host), and should a second tab share the SSE stream (yes)?
5. Does `surface-browser-tools-availability` get applied first, or is its status event reworked here per session?
