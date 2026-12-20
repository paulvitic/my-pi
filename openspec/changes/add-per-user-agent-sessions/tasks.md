# Tasks

> First draft; groups 1 and 5 depend on the Open Questions in design.md.

## 1. Decide the open questions

- [ ] 1.1 Confirm the browser stopgap (lease vs per-user ports vs D11 first), the concurrent-run policy, and the cap and idle defaults (design Open Questions 1-3). Update design.md and the specs.
- [ ] 1.2 Draft the remaining spec deltas: `agent-session-runtime` (browser-tools and eager-start requirements) and `chat-http-api` (stream, read, stop and reset per user).

## 2. Session registry

- [ ] 2.1 Make `SessionHost` take its owner at construction and own its `ApprovalBroker`; remove mutable `ownerUserId` and the cross-user `forbidden` path.
- [ ] 2.2 Add `SessionRegistry` (`getOrCreate`, `get`, `dispose`, `disposeAll`) with the implicit `local` user when identity is off. All existing tests pass unchanged for identity off.

## 3. Server scoping

- [ ] 3.1 Resolve the caller's host per request in `server.ts` for `/api/messages`, `/api/stop`, `/api/reset`, `/api/history`, `/api/events`, `/api/approvals`; reading never creates a session.
- [ ] 3.2 Multi-user isolation tests for every endpoint, including a user with no session and a decision naming another user's proposal.

## 4. Lazy creation

- [ ] 4.1 Remove the service-start warm-up for users; create the session on the first message. Keep a start-up log line that says where the pairing code will appear.
- [ ] 4.2 Adapt the tools gateway: `getUserId` is the host's fixed owner and `approvals` its broker; delete the owner-unknown warning path; test a credentialed service on a first message.

## 5. Browser attachment (stopgap)

- [ ] 5.1 Implement the browser lease: attach the browser-control server to one session at a time, release on reset, eviction and disposal.
- [ ] 5.2 A session without the lease runs without browser tools, the agent is told for that conversation, and the chat page shows a plain notice. Tests for two users.

## 6. Limits

- [ ] 6.1 Session cap and idle eviction with configuration, disposing helper processes and the lease. Tests with fake timers.
- [ ] 6.2 Concurrent-run policy from the Open Question decision, with tests.

## 7. Docs and verification

- [ ] 7.1 Update `docs/agent-session-service.md`, `docs/architecture.md` (2b), ADR 006 and ADR 008 notes through the okf-knowledge skill; record the browser-lease decision (new ADR only if architectural).
- [ ] 7.2 `pnpm typecheck` and `pnpm test`. Manual check with two signed-in users: separate conversations, private streams, one holds the browser tools, idle eviction.
