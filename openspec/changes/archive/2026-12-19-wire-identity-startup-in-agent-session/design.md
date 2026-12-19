# Design: Wire Identity Startup in Agent Session

## Context

The identity stack (`packages/identity`) and its agent-session integration layer (`auth-middleware.ts`, `auth-routes.ts`, the login overlay in `web/login.ts`) are complete and tested — but only reachable when `startServer()` receives `auth`/`authRoutes` options. The production entry point (`index.ts` → `startService()`) passes neither, so `IDENTITY_ENABLED` is dead configuration. The test harness (`tests/agent-session-auth.test.ts`) proves the wiring works by injecting auth options directly; this change makes the same wiring happen at real startup.

Relevant existing pieces (all verified in code):
- `startServer(options)` already accepts `auth: AuthOptions`, `authRoutes: AuthRouteHandler`, `onAudit`, `revokeSessions`.
- `createAuthRoutes({ adapter, ... })` exists; `PostgresDatabaseAdapter(pool)` takes a `pg.Pool` (already an agent-session dependency).
- `buildAuthMiddleware` enforces tokens and returns `userId`; `auth-routes` issues tokens via `IdentityService.issueSessionToken`.
- Migrations live in `packages/identity/migrations/*.sql`; `scripts/migrate.ts` applies them (operator runs it before first start).
- `docs/decisions/002-database-choice.md`: PostgreSQL for operational data — no new ADR needed; this change follows ADR 002/006 decisions already made.

Constraints:
- Zero behavior change when identity is disabled (no DB connection attempted) — keeps local dev and tests free of Postgres.
- No silent security downgrade: enabled-but-broken must fail fast.
- WebAuthn requires origin consistency: relying-party ID/origin derive from the configured listen host/port.

## Goals / Non-Goals

**Goals:**
- `IDENTITY_ENABLED=true` + valid `DATABASE_URL` → authenticated service with working login flow at startup, no extra wiring by the operator beyond env vars.
- Fail-fast on misconfiguration (missing URL, unreachable DB) with actionable diagnostics.
- Audit attribution (`onAudit`) and bulk revocation (`revokeSessions`) reachable in production.
- Graceful shutdown closes the pool.
- Docs corrected to match (Quick Start callout removal, env table update).

**Non-Goals:**
- Rate limiting on `/api/auth/*` (limiter exists but mounting it is separate follow-up work; noted in tasks as a non-goal reminder).
- Standalone identity service extraction (future; the adapter/routes boundary already supports it).
- Invite minting or admin UI changes — unchanged from the shipped change.
- Changing loopback binding defaults (ADR 005 LAN binding stays out of scope).

## Decisions

### D1: Where the wiring lives — `loadConfig()` + `startService()`

**Choice:** Extend `LoadedConfig` with `identityEnabled` and `databaseUrl`; inside `startService()`, when enabled, construct the pool/adapter/routes and pass them to `startServer()`. The HTTP server layer stays unchanged (it already supports everything).

**Rationale:** Keeps the entry point thin and testable; `startService()` is already where config is resolved and resources are created. No new module needed for ~40 lines of composition.

**Alternative considered:** A separate `identity-startup.ts` module. Rejected for now — premature abstraction until a second consumer (e.g. the future standalone identity service) needs it. Revisit if extraction happens.

### D2: Fail-fast semantics

**Choice:** When `IDENTITY_ENABLED=true`:
- Missing/empty `DATABASE_URL` → throw before any listener opens, error names the variable and points at `docker-compose.dev.yml`.
- Database unreachable → attempt a lightweight connectivity check (one query, short timeout); on failure throw with the driver's message. Do NOT start unauthenticated.

**Rationale:** An unauthenticated fallback under explicit identity configuration is the dangerous case (port exposed, no gate). Failing fast makes misconfiguration loud and immediate.

**Alternative considered:** Warn-and-continue unauthenticated. Rejected — security footgun, contradicts the spec requirement that protected endpoints enforce auth when the flag is on.

### D3: WebAuthn relying-party derivation

**Choice:** Derive `rpName` from package name ("my-pi"), `rpID`/origin from the configured listen host/port at startup. Default local origin `http://localhost:<port>`; allow an optional `IDENTITY_ORIGIN` env override for non-local deployments (needed once ADR 005 LAN binding lands, since passkey verification is origin-bound).

**Rationale:** WebAuthn origins must match what the browser sees. Today loopback-only means localhost works; the override future-proofs LAN/TLS without rework.

**Alternative considered:** Hardcode localhost. Rejected — breaks the moment identity-enabled services run anywhere else, forcing a code change mid-deployment.

### D4: Pool lifecycle

**Choice:** `startService()` creates the pool only when identity is enabled; the returned `close()` path ends it. Migrations are NOT auto-run at startup (operator responsibility, documented) — consistent with how the shipped change treats them (`scripts/migrate.ts` is explicit).

**Rationale:** Auto-migration blurs deploy vs. run and can mask migration failures behind service boot. Keeping migrate explicit matches the existing operator workflow in docs.

## Risks / Trade-offs

- **[Risk] Startup check adds latency when DB is slow/unreachable.** Mitigation: connectivity check has a short timeout (~3s) and fails fast with a clear message; the service is not serving yet, so delayed failure is acceptable.
- **[Risk] Operators forget to migrate before first identity start.** Mitigation: fail-fast on missing tables? No — keep it simple: the login flow will error visibly; Quick Start documents `pnpm db:migrate` as a required step before scenario 2. (Auto-migrate rejected in D4.)
- **[Trade-off] ~40 lines of composition logic in `index.ts` rather than a module.** Accepted for simplicity; extraction later is mechanical.
- **[Trade-off] `IDENTITY_ORIGIN` override adds one env var.** Accepted — prevents an origin-mismatch dead end for non-loopback deployments.