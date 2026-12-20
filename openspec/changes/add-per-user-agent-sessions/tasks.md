# Tasks

> Draft; no open questions block applying. No cap, leasing or eviction (family use).

## 1. Prerequisites

- [x] 1.1 Apply `surface-browser-tools-availability` first (decided); this change then makes its status per session.

## 2. Session registry

- [x] 2.1 Make `SessionHost` take its owner at construction and own its `ApprovalBroker`; remove mutable `ownerUserId` and the cross-user `forbidden` reset path.
- [x] 2.2 Add `SessionRegistry` (`getOrCreate`, `get`, `dispose`, `disposeAll`) with the implicit `local` user when identity is off. All existing tests pass for identity off.

## 3. Server scoping

- [x] 3.1 Resolve the caller's host per request in `server.ts` for `/api/messages`, `/api/stop`, `/api/reset`, `/api/history`, `/api/events`, `/api/approvals`; reading never creates a session.
- [x] 3.2 Multi-user isolation tests for every endpoint, including a user with no session and a decision naming another user's proposal.

## 4. Lazy creation

- [x] 4.1 Remove the service-start warm-up; create the session on the first message. Keep a start-up log line saying where the pairing code will appear.
- [x] 4.2 Adapt the tools gateway: `getUserId` is the host's fixed owner, `approvals` its broker; delete the owner-unknown path; test a credentialed service on a first message.

## 5. Browser tools (no new mechanism)

- [x] 5.1 Verify with two sessions that the second one, whose browser-control server cannot start because the port is taken, runs without browser tools and the agent is told so; the first keeps its tools; after the first session resets or ends a later session can start the server. Rely on `surface-browser-tools-availability` for the user-facing notice; add a test with two users.

## 6. Exclusive local model

- [x] 6.1 `InferenceGate`: one holder at a time, first come first served; acquire when a run starts, release when it ends, is stopped or fails (including approval waits). Unit tests.
- [x] 6.2 `host.send()` asks the gate with the user's id and display name; when another user holds it return a distinct busy result carrying the holder's display name; the server answers 409 `{ error: "model-busy", holder: { displayName }, message }` (design D6b). Tests: second user refused, released on end, on stop, on failure; read, stream and reset still work.
- [x] 6.3 Maximum run time (design D6c): the host aborts a run that exceeds it (default 20 minutes, `MAX_RUN_MS`), releases the gate, emits an error event saying it took too long, and stays usable. Tests with fake timers, including the gate released for another user.
- [x] 6.4 The chat page shows a plain sentence naming who is using the local model and why only one person can at a time, and starts no run. Page test.

## 7. Docs and verification

- [x] 7.1 Update `docs/agent-session-service.md`, `docs/architecture.md` (2b), ADR 006 and ADR 008 notes, and ADR 007 (record the refuse-instead-of-queue deviation) through the okf-knowledge skill. Product documentation states that only one user can use the local model at a time.
- [x] 7.2 `pnpm typecheck` and `pnpm test`. Manual check with two signed-in users: separate conversations, private streams, one holds the browser tools, the second is told the local model is busy.
