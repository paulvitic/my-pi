# Proposal: Wire Identity Startup in Agent Session

## Why

The `add-user-identity-and-beta-access` change shipped the full identity stack — auth middleware, `/api/auth/*` routes, PostgreSQL adapter, migrations, and a login UI overlay — but **never wired it into the production startup path**. `services/agent-session/src/index.ts` does not read `IDENTITY_ENABLED`, never constructs a `DatabaseAdapter`, and calls `startServer()` without `auth` or `authRoutes` options. Result: setting `IDENTITY_ENABLED=true` has zero effect; the service always starts unauthenticated and users see no login screen (discovered during Quick Start testing, PR #20/#22).

The specs already require this behavior (`beta-access-control`: "The system SHALL support a configuration flag (`IDENTITY_ENABLED`…) that controls whether authentication is enforced"; `chat-http-api`: protected endpoints require bearer when identity is enabled). The implementation exists at the server layer but is unreachable from production startup — this change closes that gap so the feature flag actually toggles authentication end-to-end.

## What Changes

- **Read identity config at startup**: `loadConfig()` in `index.ts` gains `identityEnabled` (from `IDENTITY_ENABLED`) and `databaseUrl` (from `DATABASE_URL`) fields.
- **Fail fast on misconfiguration**: when `IDENTITY_ENABLED=true` and `DATABASE_URL` is unset or the database is unreachable, the service refuses to start with a plain-language error (no silent downgrade to unauthenticated mode — that would be a security footgun).
- **Construct the adapter + routes**: when identity is enabled, build a `pg.Pool` from `DATABASE_URL`, wrap it in `PostgresDatabaseAdapter`, create auth routes via `createAuthRoutes()` (WebAuthn relying-party derived from the listen origin), and pass `auth: { enabled: true, adapter }` + `authRoutes` to `startServer()`.
- **Wire audit attribution and bulk revocation**: pass `onAudit` (structured log line per authenticated request) and `revokeSessions` (delegates to adapter) so tasks 5.2/5.3 of the prior change become reachable in production, not just tests.
- **Graceful shutdown closes the pool**: the service's `close()` ends the Postgres pool.
- **Docs alignment**: update the Quick Start guide (remove the "Known gap" callout added in PR #22 once merged) and `docs/identity-service.md` env-var table.
- No breaking changes: when `IDENTITY_ENABLED` is false/unset, behavior is byte-for-byte identical to today (no DB connection attempted, no middleware).

## Capabilities

### New Capabilities

(none — this change completes an existing capability rather than introducing a new one)

### Modified Capabilities

- `beta-access-control`: add requirement that the feature flag is honored at the *service entry point* — startup constructs the persistence backend and mounts auth routes when enabled; refuses to start when enabled but misconfigured. The existing flag-toggling requirement stays as-is; this adds the missing startup-time enforcement requirement.
- `agent-session-runtime`: add requirement that session ownership (`userId` attribution) flows from the authenticated request through to the conversation host in production startup (today only the test harness exercises this path).