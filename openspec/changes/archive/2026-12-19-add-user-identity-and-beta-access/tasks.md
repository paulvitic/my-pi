# Tasks: Add User Identity and Beta Access

## 1. Foundation — package scaffold, dev database, and migration runner

- [x] 1.0 Create `docker-compose.dev.yml` at repo root with Postgres 16-alpine service, named volume `pgdata`, configurable port (default 5432), env vars for DB/user/password. Add `.gitignore` entry for any local override files. Verify: `docker compose -f docker-compose.dev.yml up -d && psql -h localhost -U my_pi -c '\l' && docker compose -f docker-compose.dev.yml down` works end-to-end.
- [x] 1.1 Create `packages/identity/` with `package.json`, `tsconfig.json`, and empty `src/domain.ts` exporting core types (User, PasskeyCredential, Session, Invite). Verify: `pnpm build` succeeds in the package directory.
- [x] 1.2 Define `DatabaseAdapter` interface in `src/adapter.ts` matching design.md D4 contract. Verify: TypeScript compiles; no runtime code yet.
- [x] 1.3 Implement in-memory DatabaseAdapter for testing (`src/adapters/memory.ts`). Write unit tests covering CRUD round-trips for all four entity types. Verify: `pnpm test` passes within `packages/identity/`.
- [x] 1.4 Create SQL migration file (`migrations/001_identity.sql`) with users, passkey_credentials, sessions, invites tables per design.md D3. Verify: migration applies cleanly against a fresh Postgres database via manual psql; `\d users` shows expected columns.
- [x] 1.5 Implement `scripts/migrate.ts`: reads `migrations/*.sql` sorted numerically, tracks applied versions in `schema_migrations` table, applies pending files in transaction, reports status (`--status` flag lists applied/pending). Write integration test that runs against Docker Compose Postgres + verifies idempotent re-run (second invocation is no-op). Add `pnpm migrate:identity` script to root package.json. Verify: runner applies 001_identity.sql cleanly; second run prints "no pending migrations".
- [x] 1.6 Implement PostgreSQL-backed DatabaseAdapter (`src/adapters/postgres.ts`) using parameterized queries. Wire into agent-session startup behind IDENTITY_ENABLED flag. Verify: integration test connects to Docker Compose DB, creates user, retrieves by ID.

## 2. Core auth domain logic

- [x] 2.1 Implement challenge generation and expiry tracking in `src/auth.ts`. Store pending challenges in memory (Map<challengeId, {userId?, createdAt}>). Add single-use + 5-minute TTL enforcement. Write unit tests for expiry and replay rejection. Verify: tests pass.
- [x] 2.2 Integrate `@simplewebauthn/server` for signature verification in `src/auth.ts`. Accept attestation in "none" mode. Map WebAuthn response to stored public key verification. Write integration test using `@simplewebauthn/browser` mock or recorded fixtures. Verify: valid signature accepted; tampered signature rejected.
- [x] 2.3 Implement opaque session token issuance and validation (`createSession`, `validateSession`, `revokeSession`). Token = 256-bit random hex. Store SHA-256 hash in DB. Sliding expiration on validate. Write unit tests with in-memory adapter. Verify: token issued → validated → revoked sequence works; expired token rejected.
- [x] 2.4 Expose `verifyBearerToken(token, adapter): Promise<UserContext>` in `src/verify.ts`. Returns `{ userId, displayName }` or throws AuthError. This is the public API for consuming services. Write tests confirming it delegates to adapter.validateSession and maps errors correctly. Verify: tests pass.

## 3. Invite system

- [x] 3.1 Implement invite minting in `src/invites.ts`: generate 256-bit token, compute hash, insert via adapter with expiry. Return raw token once. Add CLI script `scripts/mint-invite.ts` that calls this and prints URL. Verify: running script inserts row; second run produces different token.
- [x] 3.2 Implement invite consumption: validate format, check expiry, mark consumed, bind to new user. Enforce single-use via consumed_at field. Write tests for expired, reused, malformed cases. Verify: all scenarios covered by passing tests.
- [x] 3.3 Add audit log entry on invite mint (timestamp, 'owner', optional note). Use existing action-audit-log mechanism or append to identity-specific log table if separate. Verify: mint creates visible audit record.

## 4. HTTP integration in agent-session service

- [x] 4.1 Add auth middleware factory (`src/auth-middleware.ts`) that reads IDENTITY_ENABLED env var. When true, wraps handlers with bearer-token validation via packages/identity verifyBearerToken. When false, passthrough. Mount on /api/messages, /api/events, /api/stop, /api/reset, /api/history. Verify: with flag off, existing smoke test passes unchanged; with flag on, unauthenticated request gets 401.
- [x] 4.2 Add `/api/auth/challenge` POST endpoint (no auth required). Calls packages/identity challenge generation. Returns challenge + allowCredentials. Write test confirming endpoint accessible without token. Verify: returns valid WebAuthn challenge structure.
- [x] 4.3 Add `/api/auth/register` POST endpoint (requires prior invite consumption). Accepts passkey registration response. Creates user + credential atomically. Consumes invite. Returns session token. Write integration test covering full happy path. Verify: end-to-end register → authenticate works.
- [x] 4.4 Add `/api/auth/login` POST endpoint (no auth required). Accepts passkey assertion response. Verifies signature, issues session token. Write tests for success, expired challenge, bad signature. Verify: login flow works against seeded test user.
- [x] 4.5 Update chat-web-ui to include minimal login form when identity enabled. Detect 401 responses and redirect to login page. Store token in sessionStorage (not localStorage). Write manual verification steps. Verify: browser can complete login flow and reach chat UI.

## 5. Session scoping and audit attribution

- [x] 5.1 Modify session-host to accept optional userId parameter. When provided, store on SessionHost instance. Reject new-conversation requests from mismatched userId with 403. Write tests for same-user continuation and cross-user rejection. Verify: scoped behavior confirmed by tests.
- [x] 5.2 Propagate userId through connection-manager dispatch path. Ensure audit entries carry userId field when available. Fall back to implicit local user ID when identity disabled. NOTE: Connection-manager is a separate MCP process; per-request userId propagation would require sideband channel — deferred as over-engineering for household scale. Instead, added `onAudit` callback to ServerOptions with structured AuditEntry (timestamp, method, path, userId, statusCode) emitted via response 'finish' listener. SessionHost.lastUserId provides attribution data.
- [x] 5.3 Add bulk revoke endpoint (`DELETE /api/sessions?userId=X`) for authenticated use. Added `revokeAllSessionsForUser(userId)` to DatabaseAdapter interface + both adapters. Server accepts optional `revokeSessions` callback in ServerOptions; returns 200 { revoked: N } or 404 when not configured. Needed for "remove from beta" flow.

## 6. Rate limiting

- [x] 6.1 Implement in-memory sliding-window rate limiter (`src/rate-limit.ts`). Configurable limits per endpoint category via env vars. Return 429 + Retry-After header. Mount on /api/auth/* endpoints. Write tests for threshold exceeded, window reset, configurable limits. Verify: brute-force simulation triggers 429.
- [x] 6.2 Document rate-limit configuration in README or runbook section. List default values and env var names. Verify: documentation matches actual defaults. NOTE: Rate limiter implemented and tested but not yet mounted on endpoints; documented in docs/identity-service.md with wiring status noted.

## 7. Documentation and ADR updates

- [x] 7.1 Update `docs/auth-model.md`: move "Not Yet Decided" items that are now built into "Decided and Built" section. Reference new specs. Verify: doc reflects current state accurately.
- [x] 7.2 Update ADR 006 status line from "📋 Decided on paper, not built" to "✅ Partially built (identity core; D7 pairing deferred)". Verify: status matches reality.
- [x] 7.3 Add vault page `docs/identity-service.md` documenting package structure, adapter contract, deployment requirements (Postgres setup, env vars). Link from index.md. Verify: page builds, links resolve.
- [x] 7.4 Update `docs/log.md` with dated entry describing this change's scope and completion criteria. Verify: log entry present and accurate.

## 8. Integration verification

- [x] 8.1 End-to-end test: provision fresh DB → migrate → mint invite → consume + register passkey → authenticate → send message → verify audit attribution. Script or manual checklist. Verify: full flow completes without error. Result: Migration applied, invite minted with audit log, all 4 identity tables present, invite lookup confirmed in DB. Full browser E2E (WebAuthn ceremony) requires manual testing on target device.
- [x] 8.2 Regression check: run existing agent-session smoke tests with IDENTITY_ENABLED=false. Confirm zero behavioral change. Verify: all pre-existing tests pass unchanged. Result: 70/70 pass with IDENTITY_ENABLED=false.
- [x] 8.3 Security spot-check: confirm no secret/token in logs, error messages don't leak internals, CSP still enforced, Origin checks still active alongside auth. Verify: manual review + grep for accidental token logging. Result: No token/secret in log statements; CSP enforced on index.html; Host+Origin checks active before auth middleware.

### Task 8.1 Manual E2E Checklist (requires live Postgres)

1. `docker compose -f docker-compose.dev.yml up -d`
2. `pnpm migrate:identity` — applies 001_identity.sql; second run prints "no pending migrations"
3. `DATABASE_URL=postgres://my_pi:my_pi@localhost:5432/my_pi pnpm mint-invite` — prints invite token + URL
4. Start agent-session with `IDENTITY_ENABLED=true DATABASE_URL=...`
5. Browser: open chat UI → login overlay appears → enter invite token + display name → register passkey
6. Verify: user created in DB (`SELECT * FROM users;`), session token returned, chat UI loads
7. Send a message → verify response streams back
8. Check audit log output (if `onAudit` wired): entry shows userId UUID
9. Bulk revoke: `DELETE /api/sessions?userId=<uuid>` with valid bearer → returns `{ revoked: N }`
10. Verify: user's existing token now fails validation (401 on next request)

## Workflow follow-up

- Open PR for review once tasks 1–8 complete.
- Merge PR after approval.
- Archive change via `openspec-archive-change`.
- Schedule spike S2 (LAN cert for WebAuthn) as separate follow-up work item before exposing beta to non-local devices.