# Design

> Draft. Decisions below were made in exploration; the remaining open points are at the end.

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

**Non-Goals:** see the proposal (D11 connection manager, pairing in the web app, provider settings and the cloud path, persistence, session limits and leasing).

## Decisions

### D1: A session registry of per-user hosts

`SessionRegistry` holds `Map<userId, SessionHost>`. `getOrCreate(userId)` returns the user's host; a host is the existing `SessionHost` with its owner fixed at construction (so `ownerUserId` stops being mutable state). Each host has its own `ApprovalBroker`, so approvals are isolated by construction, not by filtering. With identity off the registry has one host under the implicit user `local`.

*Alternative:* one host multiplexing users internally. Rejected: it spreads user checks through run state, history and listeners; a host per user makes isolation structural.

### D2: Create the session at the user's first message

The Pi session is built when a user first sends a message. The tools gateway then sees the real owner at build time, lifting its credentialed-service limitation. Reading history or opening the event stream for a user without a session returns empty/idle and creates nothing. There is no service-start warm-up for users.

*Alternative:* create on page load. Rejected: it spawns helpers for visits that never chat.

### D3: Events, history, stop, reset and approvals resolve the caller's host

`server.ts` resolves the caller's host per request. `/api/events` subscribes to that host and its broker only. `POST /api/approvals` decides against the caller's own broker. An unknown host yields empty results (events, history) or not-found (stop, reset, approvals), never another user's data. The API keeps its shape: the user's current chat is implicit.

### D4: No cap, no idle eviction, no leasing

Decided for internal family use: nothing limits or reclaims sessions. A session without helper processes costs little memory, and a restart clears every chat as today. Who uses what is a matter of trust between family members.

### D5: Browser tools: no new mechanism, the port is the limit

The connection manager is single-tenant: one WebSocket port the extension is pinned to, one pairing code, and one global set of pending commands, proposals and audit log with no user or session id. So only one session at a time can have the browser tools. The browser-control child already exits when its port is taken, and the session then runs without browser tools (the existing tools-unavailable path). This change adds no lease and no release logic. A session that could not get the browser tools says so to the agent and the user through `surface-browser-tools-availability`, which this change builds on. The first session to start the browser-control server keeps it until that session ends (reset, shutdown, or its server exits); someone who needs it can start a new chat after the other person is done. The pairing code stays on the console and now appears when a user's first message creates the session that starts the server. ADR 006 D11 is the real fix.

### D6: The local model is exclusive and users are told who holds it: `InferenceGate` (decided)

The local inference server cannot run sessions in parallel, and the product documentation says so. An `InferenceGate` admits one run at a time, first come first served. `host.send()` asks the gate before starting a run. If another user's run holds it, the message is **refused** with a distinct "local model busy" answer ("busy, try later"; not queued) that names the holder by display name (from the identity user context) and says in one sentence why. The chat page shows that sentence. The hold is released when the run ends, aborts or errors, and spans the whole run including approval waits (bounded by the approval timeout). The gate covers only the model run: gateway tools, the browser tools and reading the conversation are unaffected. A refusal leaves no half-started run and the user's own session untouched. Other signed-in users see a holder's display name only in this message. Users on a paid provider (ADR 007) will bypass the gate once a provider setting exists; until then every session uses the local model.

*Deviation from ADR 007 D8* (shared queue, users wait): refusing is simpler and honest for a household; a queue can be added later. Per-turn release of the model (spike S4) is left for later.

### D6b: The busy answer (decided)

HTTP **409** with `{ "error": "model-busy", "holder": { "displayName": "Alice" }, "message": "Alice is using the local model right now. It can serve one person at a time, so please try again in a moment." }`. The existing "your own run is active" answer stays `409 { "error": "busy" }`; the two are told apart by `error`. The page shows `message` as is.

### D6c: A stuck run is stopped automatically (decided)

A run that exceeds a maximum run time is stopped by the service exactly as if the user had pressed stop: the run is aborted, the model is released, the conversation stays usable, and the user sees "That took too long, so I stopped it." Default 20 minutes (configurable; long enough for slow local model turns with page reads and a few approvals, short enough that nobody is blocked for hours). This applies to every run, so it also unsticks a single user, not only the model gate. The holder's own "stop" remains the normal way out.

### D7: Identity off is the single-user case

With identity disabled the registry maps to the implicit `local` user. The bearer-token flow is unchanged.

### D8: Tools gateway adaptation

`createGatewayExtras` takes the host's fixed owner (`getUserId`) and the host's own broker. Credentialed services are built for the right user on the first message; the owner-unknown path and its first-conversation console warning go away. Token refresh within a conversation remains a limitation.

## Risks / Trade-offs

- **[Risk] Cross-user leakage** (SSE, history, approvals) → host-per-user makes it structural; add explicit multi-user tests for every endpoint, including a user with no session and a decision naming another user's proposal.
- **[Risk] A stuck run holds the model for everyone** → the hold ends with the run; stop works for the holder; approval waits are time-bounded; and a maximum run time stops any run that goes on too long (D6c).
- **[Risk] Someone keeps the browser tools while away** → accepted for family use; they free up when that person starts a new chat or the service restarts; D11 removes it.
- **[Trade-off] Refusing instead of queueing** → a busy household sees "try later", with the holder's name so people can ask each other.
- **[Trade-off] Lazy creation removes the pairing code at service start** → printed when the first message creates the session that starts the browser-control server; the service prints at start where to look.

## Migration Plan

1. Land the registry with identity off behaving as today (one `local` host); all existing tests pass.
2. Switch the server to per-user resolution; add multi-user isolation tests.
3. Move to lazy creation.
4. Add the `InferenceGate` and the busy answer naming the holder, and show it on the chat page.
5. Adapt the tools gateway; update docs and ADR notes.

Rollback: revert the change; sessions return to a single host. No data migration.

## Open Questions

None blocking. Decided in exploration: maximum run time (D6c), apply `surface-browser-tools-availability` first, busy answer (D6b). To confirm while applying: the 20-minute default after seeing real run times.
