# Design: Add User Identity and Beta Access

## Context

See `proposal.md` — Why. The platform is single-user, loopback-only, no identity concept. ADR 006 (D5/D6) decided passkeys + one-time invites and per-user tenancy but nothing is built. No database exists yet despite ADR 002 deciding Neo4j + PostgreSQL. This change introduces the first external dependency (Postgres) and the first bounded-context package (`packages/identity/`).

Constraints carried from prior changes:
- Exploration established: **packages-first, services-when-earned**. Identity lives in `packages/identity/` as pure domain logic; agent-session mounts it via HTTP routes. Extraction to a standalone service later = rewire mounting, not rewrite.
- Navigation-origin-policy (archived) shipped Origin checks, CSP, DNS-rebinding protection. Auth must layer on top without breaking those defenses.
- Beta strategy: Paul + one technically-patient family member first. Invite-only. No email infrastructure.
- Third-party IdP explicitly ruled out in proposal (household scale, no social login need, passkeys avoid password ops).

## Goals / Non-Goals

### Design-level goals
- Establish a clean module boundary that survives extraction to a separate service without code movement.
- Make authentication optional at runtime so local development and testing never require Postgres or HTTPS.
- Keep the attack surface minimal: no passwords, no sessions stored in cookies, no CORS relaxation.
- Prove the WebAuthn flow works end-to-end before expanding to more users.

### Design-level non-goals
- Per-user model selection, roles, preferences — future work.
- Extension pairing redesign (D7) — separate change; this change only ensures userId is available for it.
- Knowledge service scoping — depends on identity but is its own change.
- Production deployment hardening (rate-limit tuning, backup strategy) — addressed when beta goes live, not now.

## Decisions

### D1: WebAuthn library → `@simplewebauthn/server`

**Choice:** `@simplewebauthn/server` for server-side verification. Client-side uses the browser's native `navigator.credentials.create()` / `.get()` — no client library needed.

**Rationale:** Most mature TypeScript WebAuthn implementation with active maintenance, good type safety, and explicit support for attestation verification. Alternatives considered:
- `webauthn-pure`: smaller but less battle-tested; fewer examples for Node.js server patterns.
- Hand-rolled against W3C spec: rejected — attestation format parsing and COSE key handling are error-prone edge cases that a maintained library handles correctly. Security-critical crypto is exactly where "don't roll your own" applies.
- Third-party IdP (Auth0/Clerk/Supabase): ruled out in proposal. Adds vendor dependency, cost, and network hop for zero benefit at 6-user scale. Also conflicts with LAN-first deployment (ADR 005 D1).

**Consequence:** Server verifies signatures; private keys never leave the authenticator. Attestation is accepted in "none" mode for self-hosted (no need to verify device manufacturer attestation since we trust the user's own hardware). This simplifies verification significantly.

### D2: Session tokens → opaque random strings stored in Postgres

**Choice:** Cryptographically random 256-bit token (hex-encoded), stored as-is in a `sessions` table alongside userId, createdAt, lastUsedAt. Sent via `Authorization: Bearer <token>`. No JWT.

**Rationale:** Opaque tokens are simpler than JWTs for this use case: no signing key management, instant revocation by row deletion, smaller payload, easier debugging. JWTs earn their complexity when you need stateless cross-service verification — which we may want *later* if identity extracts into its own service. But even then, an opaque token validated against a central endpoint is fine at household scale. Sliding expiration: update `lastUsedAt` on each valid request; reject if `now - lastUsedAt > 30 days`.

Alternatives considered:
- JWT with RS256: adds key rotation, clock-skew handling, and claim-validation complexity without benefit at this scale.
- Cookie-based sessions: rejected — CSP and Origin model already assume Bearer auth; cookies would require CSRF protection we don't otherwise need.

### D3: Database schema → minimal, forward-compatible

**Choice:** Three tables now:

```sql
users (id UUID PK, display_name TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())

passkey_credentials (
  id UUID PK,
  user_id UUID NOT NULL REFERENCES users(id),
  credential_id BYTEA NOT NULL UNIQUE,   -- base64url in API, raw bytes in DB
  public_key BYTEA NOT NULL,
  sign_count BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)

sessions (
  token_hash BYTEA PK,                     -- SHA-256 of the bearer token, not the token itself
  user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMEDMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMEDMPTZ NOT NULL DEFAULT now()
)

invites (
  token_hash BYTEA PK,                     -- SHA-256 of invite token
  created_by TEXT NOT NULL,                -- 'owner' or owner identifier
  note TEXT,
  expires_at TIMEDMPTZ NOT NULL,
  consumed_at TIMEDMPTZ,                   -- NULL until used
  consumed_by_user_id UUID REFERENCES users(id),
  created_at TIMEDMPTZ NOT NULL DEFAULT now()
)
```

**Rationale:** Only columns needed by the specs today. No email, no roles, no preferences — add them when a spec demands them. Storing hashes (not raw tokens) means a database leak doesn't expose live credentials. UUIDs align with ADR 002's Postgres choice and avoid sequential-ID enumeration attacks.

**Migration tooling:** Lightweight SQL file applied at startup via a tiny migration runner (no ORM). Reason: the project values explicitness over magic; Prisma/Drizzle add abstraction we don't need for four tables. Can revisit if schema complexity grows.

### D4: Package structure → `packages/identity/` with injected adapter

**Choice:**

```
packages/identity/
  src/
    domain.ts        types: User, PasskeyCredential, Session, Invite
    errors.ts        AuthError subclasses
    verify.ts        verifyBearerToken(token, adapter): Promise<UserContext>
    auth.ts          challenge generation, signature verification, token issuance
    invites.ts       mint, consume, validate invite tokens
    adapter.ts       DatabaseAdapter interface (CRUD operations)
  package.json       deps: @simplewebauthn/server only
  tsconfig.json
```

No HTTP handler inside the package. The consuming service (`agent-session`) wires routes that call into this package. This keeps the package testable without an HTTP server and makes extraction trivial: mount the same package in a future identity service.

**DatabaseAdapter interface** isolates persistence behind a contract:

```typescript
interface DatabaseAdapter {
  getUserById(id: string): Promise<User | null>;
  createUser(displayName: string): Promise<User>;
  getPasskeyByCredentialId(credentialId: Buffer): Promise<PasskeyCredential | null>;
  savePasskey(userId: string, cred: Omit<PasskeyCredential, 'id' | 'createdAt'>): Promise<void>;
  createSession(userId: string): Promise<string>;  // returns raw token
  validateSession(token: string): Promise<{ userId: string } | null>;
  revokeSession(token: string): Promise<void>;
  consumeInvite(tokenHash: string, userId: string): Promise<void>;
  createInvite(expiresAt: Date, note?: string): Promise<string>;  // returns raw token
  getInvite(tokenHash: string): Promise<Invite | null>;
}
```

Agent-session provides a Postgres-backed implementation; tests provide an in-memory one.

### D5: Feature flag → environment variable `IDENTITY_ENABLED`

**Choice:** Single env var read at startup. Default: `false`. When false, no auth middleware runs, no DB connection required. When true, middleware activates and all protected endpoints require bearer tokens.

**Rationale:** Simplest possible toggle. No config file parsing, no database-stored settings (chicken-and-egg with "DB needed for identity"). Aligns with existing env-var-driven configuration (`PORT`, `AGENT_SESSION_MODEL`, etc.). The spec requires this be toggleable without migration — satisfied because the flag controls middleware registration, not schema.

**Alternative considered:** Config file entry. Rejected — adds file-watching complexity for no benefit over env vars.

### D6: Invite minting → CLI script, owner-only by convention

**Choice:** A Node.js script (`scripts/mint-invite.ts`) that connects directly to Postgres and inserts an invite row. Only runnable by someone with DB access (= platform owner). Prints the one-time URL once.

**Rationale:** No API endpoint means no attack surface for invite creation. The owner already has shell access to the server; requiring them to use a CLI is a feature, not friction. Matches the spec's "no web UI for invite management" constraint. Future admin UI can wrap this same logic.

**Entropy:** 256-bit random token, base64url-encoded in the URL. Expiry default 7 days, configurable via `--expires-days N` flag.

### D7: Rate limiting → in-memory sliding window per IP

**Choice:** Simple Map<IP, timestamps[]> with periodic cleanup. Limits from env vars (`RATE_LIMIT_CHALLENGE_PER_MIN`, etc.). Returns 429 + Retry-After.

**Rationale:** At household scale (≤10 users), Redis or a distributed rate limiter is overkill. In-memory is sufficient and adds zero dependencies. If the project scales beyond one host, swap the adapter — the interface stays the same. Configurable via env vars satisfies the spec requirement.

**Trade-off accepted:** Restarts reset counters. Acceptable for beta; note as known limitation.

### D8: Local development database → Docker Compose + hand-rolled migration runner

**Choice:** `docker-compose.dev.yml` provides Postgres 16-alpine for local dev and testing only (not production). A minimal TypeScript migration runner (`scripts/migrate.ts`) applies numbered `.sql` files from a `migrations/` directory, tracking applied versions in a `schema_migrations` table. No ORM, no external migration framework.

**Rationale:** Matches project values (explicit, minimal deps, full control). At current schema complexity (<5 tables), tooling overhead exceeds benefit. Docker Compose chosen over Testcontainers because it serves both dev workflow AND test infrastructure; Testcontainers would only serve tests. Hand-rolled runner avoids adding a dependency to the package that handles auth credentials — zero CVEs by definition. Escape path documented: swap to Flyway or node-pg-migrate if migration count grows beyond ~5 or rollback requirements emerge. The SQL files themselves remain compatible with standard tools.

**Dev/test scope confirmed:** Production deployment follows systemd/bare-metal per ADR 005 LAN decision, not Docker. Compose is strictly for developer machines and CI.

**Consequence:** Developers must have Docker installed for identity work. CI uses same compose file or ephemeral containers. The `IDENTITY_ENABLED=false` path remains dependency-free for contributors who don't need auth locally.

## Risks / Trade-offs

| Risk | Mitigation |
|------|------------|
| WebAuthn on LAN requires HTTPS; cert setup may block initial testing | Ship with localhost-only fallback documented. Spike S2 validates LAN cert separately. Initial beta can test on localhost before LAN exposure. |
| Postgres becomes a hard dependency even for dev when IDENTITY_ENABLED=true | Document that IDENTITY_ENABLED=false keeps zero-dependency dev flow. CI tests use in-memory adapter. |
| Opaque tokens require DB lookup on every request | Acceptable at household scale (<100 req/min). Add caching layer only if measured latency becomes a problem. |
| Invite CLI requires direct DB access | Owner already has server shell access. This is intentional per spec. Document in runbook. |
| In-memory rate limiter resets on restart | Known limitation. Sufficient for beta. Note for production hardening backlog. |
| `@simplewebauthn/server` adds third-party dependency | Minimal surface (server-side verification only). Pinned version. Audit on update. Alternative rejected per D1 rationale. |

## Migration Plan

This is a greenfield feature, not a migration of existing data. Deployment steps:

1. Provision PostgreSQL on the target machine (documented in tasks).
2. Run schema migration (`pnpm migrate:identity`).
3. Mint first invite via CLI.
4. Set `IDENTITY_ENABLED=true` and restart agent-session.
5. Consume invite + register passkey on test device.
6. Verify authenticated flow works; verify unauthenticated rejection works.

**Rollback:** Set `IDENTITY_ENABLED=false`, restart. System reverts to pre-change behavior. Database tables remain but are unused. No destructive operations.

## Open Questions

1. Should the session token be rotated on privilege change (e.g., user removed from beta)? Current design says no — revoke all sessions for that user instead. Confirm during implementation whether "revoke all" needs a bulk endpoint or is just DELETE WHERE user_id = ?.
2. What display name characters are allowed? Spec says 1–64 chars but doesn't restrict charset. Emoji? RTL text? Defer to implementation; sanitize conservatively (strip control chars, allow Unicode letters).
3. Should expired invites be purged automatically or left for audit? Leaning toward purge-after-consumption-or-expiry with a background job, but deferrable — can add later without spec change.