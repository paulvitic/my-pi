# Spec Delta: beta-access-control

## ADDED Requirements

### Requirement: Startup honors the identity flag end-to-end

The agent-session service entry point SHALL read `IDENTITY_ENABLED` at startup and construct the persistence backend and authentication routes when it is enabled, passing them to the HTTP server so that protected endpoints enforce bearer-token authentication without any additional wiring. When the flag is disabled or unset, the service SHALL start exactly as it does today, with no database connection attempted and no authentication middleware registered.

#### Scenario: Identity enabled starts an authenticated service
- **WHEN** the service is started with `IDENTITY_ENABLED=true` and a reachable `DATABASE_URL`
- **THEN** the HTTP server enforces bearer-token authentication on protected endpoints and serves the `/api/auth/*` login flow

#### Scenario: Identity disabled keeps current behavior
- **WHEN** the service is started with `IDENTITY_ENABLED` unset or `false`
- **THEN** no database connection is attempted and all endpoints behave as before (unauthenticated)

### Requirement: Enabled identity refuses to start when misconfigured

When `IDENTITY_ENABLED=true` but `DATABASE_URL` is unset or the database cannot be reached, the service SHALL refuse to start with a plain-language diagnostic. It SHALL NOT silently fall back to unauthenticated mode, because an unauthenticated fallback under a configuration that explicitly requested authentication would expose the agent to anyone able to reach the port.

#### Scenario: Missing DATABASE_URL blocks startup
- **WHEN** the service is started with `IDENTITY_ENABLED=true` and no `DATABASE_URL`
- **THEN** startup fails with an error naming the missing variable, and no HTTP listener is opened

#### Scenario: Unreachable database blocks startup
- **WHEN** the service is started with identity enabled and `DATABASE_URL` pointing at a database that cannot accept connections
- **THEN** startup fails with a diagnostic identifying the connection failure, and no HTTP listener is opened

### Requirement: Authenticated identity flows to conversation ownership in production

When identity is enabled, the user id authenticated on a request SHALL flow through the production startup path to the conversation host, so audit records attribute runs to the owning user rather than to an anonymous or synthetic owner. This requirement covers the production wiring; the test harness already exercises the underlying behavior.

#### Scenario: Run attributed to authenticated user
- **WHEN** an authenticated request starts a run while identity is enabled
- **THEN** the resulting run is owned by the authenticated user's id

### Requirement: Operational documentation matches enforced behavior

The Quick Start guide and identity service documentation SHALL describe the identity flag as enforced at startup once this change lands: no "known gap" warnings about the flag being ignored, and env-var tables marking `IDENTITY_ENABLED` as wired.

#### Scenario: Quick Start scenario 2 works as documented
- **WHEN** a developer follows the Quick Start identity scenario (start Postgres, mint invite, migrate, start service with identity enabled)
- **THEN** the login screen appears and passkey registration completes without workarounds