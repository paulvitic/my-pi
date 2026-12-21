# Proposal

## Why

The page store (`add-knowledge-store`) is a library. The agent reaches capabilities as MCP services (ADR 008, `session-extras`), and ADR 002 says the Knowledge MCP owns Neo4j so no other process needs database credentials. This change puts the store behind a narrow MCP tool surface and defines how the service knows who is calling, without trusting the agent.

## What Changes

- `services/knowledge/` gains an **MCP server over Streamable HTTP** (`/mcp`) exposing: `kb_read`, `kb_search`, `kb_list`, `kb_write`, `kb_deprecate`, `kb_delete`. No tool accepts a user id, a scope or a query language.
- **Caller identity from a signed token.** Every request must carry `Authorization: Bearer <token>`, a short-lived JWT (HS256) signed with a secret shared with agent-session (`KNOWLEDGE_TOKEN_SECRET`). The user id is the token's `sub`; audience is `knowledge`. Missing, forged, expired or wrongly addressed tokens get 401 and no tool runs.
- The service listens on loopback by default and is meant to be reachable only from agent-session.
- A small shared helper to mint tokens (used by tests here and by agent-session in `connect-knowledge-to-sessions`).

### Non-Goals

- Wiring into agent sessions, approvals, the chat page: `connect-knowledge-to-sessions`.
- Per-user revocable keys, key rotation tooling, TLS/remote exposure.
- `kb_lint`, seeding.

## Capabilities

### New Capabilities
- `knowledge-mcp`: the MCP tool surface of the knowledge service and the token-based identification of its caller.

### Modified Capabilities
<!-- none -->

## Impact

- New under `services/knowledge/`: server entry, tool definitions, token verification; a tiny `packages/service-token` (sign/verify, built on the `jose` library) so agent-session can mint the same format.
- New settings: `KNOWLEDGE_TOKEN_SECRET` (>= 32 bytes), `KNOWLEDGE_PORT`, `KNOWLEDGE_HOST` (default 127.0.0.1).
- Depends on: `add-knowledge-store`. Docs at apply time: `docs/architecture.md` section 4, ADR 010 addendum.
