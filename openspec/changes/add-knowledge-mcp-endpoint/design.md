# Design

## Context

`session-extras` hands a remote MCP service to Pi's MCP client with a fixed bearer header per conversation (ADR 008). Credentials today are stored third-party secrets; the knowledge service needs the *user's identity* instead. The in-flight `add-browser-control-sessions` also plans a session-scoped token for `/mcp`; the token helper here should be reusable there.

## Decisions

### D1: Signed short-lived JWT with a shared secret
agent-session and the knowledge service share `KNOWLEDGE_TOKEN_SECRET`. agent-session mints `{ sub: userId, aud: "knowledge", iat, exp }` (HS256) when it builds the user's session; the service verifies it and takes `userId` from `sub`. The service stays stateless (no Postgres). Rejected alternative: per-user API keys in `user_credentials` — revocable per user, but couples the service to Postgres and the credential encryption key, and the store was designed for outside credentials.

### D2: Standard JWT via `jose`, not a bespoke format
A well-reviewed library for sign/verify, algorithm pinned to HS256 (no `alg` negotiation, no `none`). Wrapped in `packages/service-token` with `mintToken({ secret, sub, aud, ttl })` and `verifyToken(...)` so both services and tests use one implementation.

### D3: TTL and expiry
Pi's MCP client sends a fixed header for the conversation (ADR 008 consequence), so the token lives for the conversation: default TTL 8 hours (`KNOWLEDGE_TOKEN_TTL`, set on the minting side). After expiry calls get 401 and the agent is told memory needs a new chat. Conversations are in memory only, so a new chat gets a fresh token.

### D4: Trust boundary
The shared secret means anyone who can mint tokens is every user, so the service is bound to loopback and the secret is a deployment secret, never in the repo. This matches the household LAN-first scope; per-user keys remain a later option behind the same tool surface.

### D5: Tools are a thin adapter
Tool handlers validate input, call `PageStore` with the token's user and map errors to MCP tool errors. Inputs are JSON Schema with `additionalProperties: false` so a stray `userId` argument is rejected, not silently used.

### D6: Transport
Stateless Streamable HTTP (no server-side MCP session state), so any request stands on its token alone.

### D7: Provenance is set by the service, not claimed by the model
`kb_write` has no `verified` field and refuses a `human:` author, so a page written through the tools is never marked as confirmed by a person; the default author is `agent`. This keeps the trust tiers in OKF meaningful and is part of the defence against the agent saving something a web page told it to save.

## Risks

- **Secret leak = full access** → ≥32-byte minimum, loopback default, documented as a deployment secret, rotate by restarting both services.
- **Token outlives the user's sign-out** → acceptable at 8 h in the household model; shorten the TTL if that changes.
- **Pi's MCP client may not refresh headers** → verified in the existing ADR 008 spike; the TTL design depends on it.
