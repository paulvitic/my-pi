---
type: Reference
title: "Authentication & Authorization Model"
tags: [my-pi]
status: stable
generated: { by: pi/claude-opus-4-6, at: 2026-12-19T12:03:59Z }
sources:
  - id: identity-wiring-change
    resource: ../openspec/changes/wire-identity-startup-in-agent-session/proposal.md
    title: wire-identity-startup-in-agent-session change (identity startup wiring)
  - id: change-design
    resource: ../openspec/changes/platform-foundations-decisions/design.md
    title: platform-foundations-decisions design (D5-D7, D11)
    author: human:paul
    last_modified: 2026-12-19T00:00:00Z
  - id: adr-006
    resource: /decisions/006-identity-tenancy-and-browser-control-sessions.md
    title: ADR 006 Identity, Tenancy, Sessions and Extension Pairing
  - id: cm-code
    resource: ../../services/connection-manager/index.js
    title: Connection Manager pairing implementation (shipped code)
---

# Authentication & Authorization Model

> **Status:** Partially implemented. Only the browser-extension pairing handshake exists
> today, described below from shipped code. The multi-user identity direction is now
> **decided** ([ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md)). Passkeys,
> invites and per-user sessions are **built** (the identity package plus agent-session startup
> wiring, behind `IDENTITY_ENABLED=true`, off by default); session-scoped extension pairing remains
> design, not code.
>
> **Sources:** `services/connection-manager/index.js`,
> `openspec/specs/safety-controls/spec.md`, and the `platform-foundations-decisions`
> change record. An earlier draft of this document described a full identity architecture
> that was never agreed; it has been removed.

## What Exists Now

### Browser Extension Pairing

The Connection Manager authenticates extension connections with a shared pairing code.

```
1. Server starts and generates a pairing code (randomBytes(4), 8 hex chars)
2. CLI prints the code to the terminal
3. User loads the extension in Chrome and enters the code
4. Extension sends { type: 'pair', token }
5. Server compares against its code; replies pair-ack success|invalid-token
6. Unpaired clients are rejected for subsequent commands
```

**Actual properties** (from `index.js`):

- The code is **static for the server's lifetime** — there is no expiry, no TTL, and no
  rotation while the process runs. A restart mints a new one.
- It is a **shared secret**, not one-time. The same code pairs any number of clients;
  there is no per-user limit and no consumption-on-use.
- The token **is transmitted over the WebSocket** in the `pair` message and stored on the
  connected-client state. The connection is loopback-bound (`127.0.0.1:8765`), which is
  the actual mitigation, not secrecy of the token in transit.
- Pairing state is **in-memory only** and lost on restart.
- When run as the MCP server (`mcp-stdio.js`), the code is printed to stderr and written to a
  0600 file (`$XDG_RUNTIME_DIR/my-pi/pairing-code`, removed on exit) because the harness may
  hide stderr. No MCP tool returns it: tool output passes through an agent that reads
  untrusted pages.

This is appropriate for a local POC where the trust boundary is the user's own machine.
It is not an authentication model for a multi-user service. Under the agent session
service each conversation spawns its own Connection Manager child, so the code changes with
every conversation — the single-session special case that [ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md)
(D11) redesigns away.

### Safety Controls (Enforced, Not Authentication)

Distinct from identity, but enforced at the same layer per
[`specs/safety-controls/spec.md`](../openspec/specs/safety-controls/spec.md):

- No page mutation runs without the user's explicit approval in the extension popup; direct
  mutation commands are refused server-side (`index.js`, `dispatchCommand`) and by the extension
- Execution pauses on CAPTCHA/OTP challenges and resumes only after the user resolves them
- Sensitive field values stay in memory for the session; never persisted to disk

## Decided and Built (Identity Core)

The following items were decided in ADR 006 and are now implemented in the identity package:

| Area | Implementation | Status |
|---|---|---|
| User identity | Passkeys with one-time invite links; no passwords, no email service ([ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md) D5) | ✅ Built: WebAuthn registration + assertion via `@simplewebauthn/server`; opaque session tokens stored as SHA-256 hashes |
| Tenancy rule | Nothing may assume a single user: per-user routing, per-user audit logs, knowledge scope enforced inside the service (D6) | ⚠️ Partially built: userId flows end-to-end in the agent-session service (conversation ownership + attributed audit log); cross-service session scoping still ahead |
| Extension pairing | Web app hands the extension a session pairing token via `externally_connectable` (D7) | 📋 Deferred: spike S2 required for LAN cert setup before exposing to non-local devices |
| Browser-control sessions | Always-on connection manager; per-user, per-session one-time short-lived pairing codes (D11) | 📋 Deferred: current single-session service kept until client side settles |

**Package location**: `packages/identity/` — pure domain logic with injected DatabaseAdapter.
**Database**: PostgreSQL 16+ (dev/test via Docker Compose). Schema: users, passkey_credentials, sessions, invites.
**Env vars**: `IDENTITY_ENABLED`, `DATABASE_URL` (and optional `IDENTITY_ORIGIN`). Startup wiring is live — see [Identity Service docs](/identity-service.md).

### Still Not Decided

| Area | Open question |
|---|---|
| Agent identity | Do AI agents need distinct credentials beyond the session bearer token, and how are they scoped? (Spike S3 touches this for MCP credential scoping.) |
| Authorization model | RBAC? Scopes? Which resources exist to protect? D6 sets the tenancy principle; role/scope design is future work. |
| IdP selection | None chosen; passkeys-first (D5) means Google sign-in is an optional later addition, not a requirement. |
| Compliance posture | No regulatory target has been set for this project. |
| Extension distribution | Unlisted Chrome Web Store listing vs alternatives — must be decided before any family member is onboarded. |

If any of these become real requirements, propose them in an OpenSpec change and record the
outcome here or as an ADR. Do not backfill them from this file.

## Related Documentation

- [Architecture Overview](/architecture.md) - System design context
- [Browser Control](/browser-control.md) - Current implementation details
- [ADR 006: Identity, Tenancy, Sessions and Extension Pairing](/decisions/006-identity-tenancy-and-browser-control-sessions.md) - The decided direction
- [ADR 002: Database Choice](/decisions/002-database-choice.md) - Where session data would live