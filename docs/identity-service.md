---
type: Reference
title: "Identity Service"
tags: [my-pi, identity, auth]
status: stable
generated: { by: pi/claude-opus-4-6, at: 2026-12-20T10:00:00Z }
sources:
  - id: change-design
    resource: ../openspec/changes/add-user-identity-and-beta-access/design.md
    title: add-user-identity-and-beta-access design decisions
---

# Identity Service

Package: `packages/identity/` — pure domain logic with injected `DatabaseAdapter`.
Mounted by consuming services (currently `agent-session`).

## Package Structure

```
packages/identity/
  src/
    domain.ts          — Core types: User, PasskeyCredential, Invite
    adapter.ts         — DatabaseAdapter interface (persistence contract)
    auth.ts            — Challenge generation, WebAuthn registration/assertion verification
    verify.ts          — verifyBearerToken() public API for consuming services
    invites.ts         — Invite minting and consumption
    rate-limit.ts      — SlidingWindowRateLimiter (in-memory, household scale)
    index.ts           — Barrel export
    adapters/
      memory.ts        — InMemoryDatabaseAdapter (testing)
      postgres.ts      — PostgresDatabaseAdapter (production)
```

## Database Adapter Contract

The `DatabaseAdapter` interface isolates persistence from domain logic. Two implementations ship:

| Method | Purpose |
|--------|---------|
| `getUserById(id)` | Retrieve user by UUID |
| `createUser(displayName)` | Create new user row |
| `getPasskeyByCredentialId(credentialId)` | Look up stored passkey |
| `savePasskey(userId, cred)` | Store WebAuthn credential |
| `createSession(userId)` | Issue opaque session token (returns raw once) |
| `validateSession(token)` | Validate + sliding expiration update |
| `revokeSession(token)` | Delete single session |
| `revokeAllSessionsForUser(userId)` | Bulk revoke (admin/owner) |
| `consumeInvite(tokenHash, userId)` | Mark invite used, bind to user |
| `createInvite(expiresAt, note?)` | Mint one-time invite (returns raw token once) |
| `getInvite(tokenHash)` | Look up invite for validation |

## Deployment Requirements

### PostgreSQL Setup

1. Start dev database: `docker compose -f docker-compose.dev.yml up -d`
2. Apply migrations: `pnpm migrate:identity` (runs `migrations/*.sql` in order)
3. Production: bare-metal/systemd per [ADR 005](/decisions/005-deployment-domain-and-network.md); same migration runner applies

### Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `IDENTITY_ENABLED` | `false` | Feature flag enabling passkey authentication. When `true`, `src/index.ts` builds the Postgres adapter, mounts `authRoutes`, and requires a reachable database at startup (refuses to start otherwise). |
| `DATABASE_URL` | — | Postgres connection string for identity persistence; required when `IDENTITY_ENABLED=true` (also used by `migrate:identity` and `mint-invite`) |
| `IDENTITY_ORIGIN` | `http://localhost:<PORT>` | Origin WebAuthn verifies against; override for non-loopback deployments |

### Rate Limiting

The `SlidingWindowRateLimiter` provides in-memory rate limiting for identity endpoints.
It is designed for household scale (~6 users) with no external dependencies.

**Configuration** (via constructor options):

| Option | Default | Description |
|--------|---------|-------------|
| `maxRequests` | — | Maximum requests allowed in the window |
| `windowMs` | `60000` | Window size in milliseconds (default: 1 minute) |

**Behavior**:
- Sliding window tracks request timestamps per key (e.g., IP + endpoint)
- `isAllowed(key)` checks if request is permitted without consuming a slot
- `consume(key)` records a request after allowing it
- `retryAfterSeconds(key)` returns seconds until oldest request expires (for Retry-After header)
- Automatic cleanup when map exceeds 1000 entries

**Current wiring status**: The rate limiter is implemented and tested but not yet mounted on `/api/auth/*` endpoints in the agent-session server. This will be wired in a follow-up task before beta exposure to non-local devices.

## Security Properties

- **No passwords**: Passkeys only; no password storage or reset flow
- **Session tokens**: 256-bit random hex, stored as SHA-256 hash in DB; raw token returned once at creation
- **Sliding expiration**: Sessions expire 30 days after last use; validated on each request
- **Invite system**: One-time tokens with expiry; consumed atomically during registration
- **CSP enforced**: Strict Content-Security-Policy on all pages (`script-src 'self'; style-src 'self'`)
- **Origin checks**: Server validates Host and Origin headers to prevent DNS rebinding

## Related Documentation

- [Auth Model](/auth-model.md) — What exists now vs. what's decided
- [ADR 006: Identity, Tenancy, Sessions](/decisions/006-identity-tenancy-and-browser-control-sessions.md) — Decided direction
- [Database Strategy](/database-strategy.md) — Polyglot persistence decision