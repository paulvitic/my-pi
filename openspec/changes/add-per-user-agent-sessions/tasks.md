# Tasks

> Draft. Open questions remain at the end of design.md; groups 5-6 use their draft defaults.

## 1. Prerequisites

- [ ] 1.1 Apply `surface-browser-tools-availability` first (or fold its per-session status into group 5).
- [ ] 1.2 Close the remaining Open Questions in design.md (defaults, maximum run time, busy answer wording).

## 2. Session registry

- [ ] 2.1 Make `SessionHost` take its owner at construction and own its `ApprovalBroker`; remove mutable `ownerUserId` and the cross-user `forbidden` reset path.
- [ ] 2.2 Add `SessionRegistry` (`getOrCreate`, `get`, `dispose`, `disposeAll`) with the implicit `local` user when identity is off, and a session cap. All existing tests pass for identity off.

## 3. Server scoping

- [ ] 3.1 Resolve the caller's host per request in `server.ts` for `/api/messages`, `/api/stop`, `/api/reset`, `/api/history`, `/api/events`, `/api/approvals`; reading never creates a session.
- [ ] 3.2 Multi-user isolation tests for every endpoint, including a user with no session and a decision naming another user's proposal.

## 4. Lazy creation

- [ ] 4.1 Remove the service-start warm-up; create the session on the first message. Keep a start-up log line saying where the pairing code will appear.
- [ ] 4.2 Adapt the tools gateway: `getUserId` is the host's fixed owner, `approvals` its broker; delete the owner-unknown path; test a credentialed service on a first message.

## 5. Browser attachment (stopgap)

- [ ] 5.1 Browser lease: attach the browser-control server to one session at a time; release on reset, disposal and after the long idle (this ends that chat).
- [ ] 5.2 A session without the lease runs without browser tools, the agent is told for that conversation, and the chat page shows a plain notice. Tests with two users, including release on new chat and on idle (fake timers).

## 6. Exclusive local model

- [ ] 6.1 `InferenceGate`: one holder at a time, first come first served; acquire when a run starts, release when it ends, is stopped or fails (including approval waits). Unit tests.
- [ ] 6.2 `host.send()` asks the gate; when another user holds it return a distinct busy result; the server maps it to the "local model busy" answer; the chat page shows a plain "try later" message and no run is started. Tests: second user refused, released on end, on stop, on failure; read, stream and reset still work.
- [ ] 6.3 Expose the holder from the gate internally (no UI) so "who is using it" can be added later.

## 7. Docs and verification

- [ ] 7.1 Update `docs/agent-session-service.md`, `docs/architecture.md` (2b), ADR 006 and ADR 008 notes, and ADR 007 (record the refuse-instead-of-queue deviation) through the okf-knowledge skill. Product documentation states that only one user can use the local model at a time.
- [ ] 7.2 `pnpm typecheck` and `pnpm test`. Manual check with two signed-in users: separate conversations, private streams, one holds the browser tools, the second is told the local model is busy.
