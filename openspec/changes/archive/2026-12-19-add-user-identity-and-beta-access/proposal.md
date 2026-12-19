# Proposal: Add User Identity and Beta Access

## Why

The platform currently has no concept of "user" — it is a single-user local tool. To collect family feedback, we need to invite a small set of people (Paul + one technically-patient family member first, then more) and let each have their own authenticated session. Without identity, there is no way to scope audit logs, knowledge, or browser-control sessions per person, and no safe way to open the app to anyone beyond Paul.

## What Changes

- **New capability: `user-identity`** — user accounts, passkey registration/authentication, one-time invite links, and session management. This is the keystone prerequisite for all multi-user work.
- **New capability: `beta-access-control`** — who can join during beta (invite-only), basic onboarding flow, and rate limiting / abuse prevention for the invite system.
- **Modified capability: `chat-http-api`** — add authentication middleware to existing endpoints; reject unauthenticated requests once identity is live.
- **Modified capability: `agent-session-runtime`** — bind each agent conversation to an authenticated user; enforce per-user session isolation.

### Out of scope (explicitly deferred)

- Third-party identity provider integration (Auth0, Clerk, Supabase Auth, etc.) — this change builds a minimal self-hosted identity service using WebAuthn/passkeys directly. Rationale: the household has ~6 users, no email deliverability requirements, and passkeys avoid password management entirely. A third-party IdP adds cost and complexity without benefit at this scale. If the project grows beyond household size or needs social login, revisit then.
- OAuth / social sign-in (Google, GitHub)
- Role-based access control (RBAC) beyond "authenticated vs not"
- Admin UI for user management (invite minting is CLI/script-only for now)
- Multi-factor authentication beyond passkeys
- Knowledge service per-user scoping (depends on identity but is separate work)

## Capabilities

### New Capabilities

- `user-identity`: User accounts, passkey-based authentication, one-time invite links, session tokens, and basic profile (display name only). Boundaries: pure domain logic in `packages/identity/`, HTTP surface mounted by consuming services. No Pi SDK imports, no browser-control coupling.
- `beta-access-control`: Invite-only enrollment during beta phase; invite lifecycle (create, consume, expire); rate limiting on auth endpoints; audit trail of who invited whom.

### Modified Capabilities

- `chat-http-api`: Add Bearer token validation middleware. Existing endpoints (`/api/messages`, `/api/events`, etc.) require a valid session token once identity is enabled. Loopback-only restriction remains for local dev; LAN/remote access gated by ADR 005 decisions (not implemented here).
- `agent-session-runtime`: Each conversation is scoped to a user ID. Session host refuses to start a conversation without an authenticated user context. Audit log entries carry user attribution.

## Impact

- **Code**: New package `packages/identity/`; modifications to `services/agent-session/` (auth middleware, user-scoped sessions); new CLI script for invite minting.
- **Dependencies**: WebAuthn library (likely `@simplewebauthn/*` or similar minimal TS implementation); PostgreSQL for user/session storage (per ADR 002). Note: ADR 002 decided Neo4j + PostgreSQL but neither database is provisioned yet — this change will be the first to require PostgreSQL.
- **APIs**: Breaking change to `chat-http-api` (unauthenticated requests rejected once identity enabled). Feature flag or config toggle to allow gradual rollout during beta.
- **Systems**: First service to depend on an external database. Deployment complexity increases (need Postgres running). This is intentional and aligns with the long-term architecture, but it means beta cannot run on a machine without Postgres.
- **Security**: Passkey registration requires HTTPS (LAN cert via ADR 005 spike S1/S2 pending). Until that spike passes, passkeys may not work on LAN hostnames — fallback to localhost-only for initial testing.
- **Documentation**: ADR 006 status updates; new vault page for identity service design; update `auth-model.md` to reflect built state.

## Open Questions (for design phase)

1. Which WebAuthn library? Need one that works in Node.js for server-side verification and provides clear TypeScript types. Candidates: `@simplewebauthn/server`, `webauthn-pure`, or hand-rolled against the W3C spec.
2. Session token format and lifetime? JWT vs opaque tokens; short-lived access + refresh, or single long-lived session?
3. Invite link mechanics: how does Paul mint an invite? CLI command? What entropy/expiry? Can invites be revoked before use?
4. Database schema: minimal users/sessions/invites tables now, or anticipate future columns (email, roles, preferences)?
5. How does the extension pair with an authenticated user? Does D7's web-app-driven pairing land in this change, or is it separate?
6. Feature flag strategy: how do we run with identity disabled during development/testing but enabled for beta? Env var? Config file?