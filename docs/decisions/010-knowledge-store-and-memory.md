---
type: Reference
title: "ADR 010: Knowledge Store and User Memory"
tags: [my-pi]
status: partially-built
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-21T12:00:00Z }
sources:
  - id: store-change
    resource: ../../openspec/changes/add-knowledge-store/design.md
    title: add-knowledge-store design (D1-D6)
  - id: store-code
    resource: ../../services/knowledge/src/store.ts
    title: The page store (shipped code)
  - id: store-tests
    resource: ../../tests/knowledge-store.test.ts
    title: Store tests, including two-user isolation
  - id: mcp-change
    resource: ../../openspec/changes/add-knowledge-mcp-endpoint/design.md
    title: add-knowledge-mcp-endpoint design (D1-D7)
  - id: mcp-tests
    resource: ../../tests/knowledge-mcp.test.ts
    title: MCP and token tests, including isolation through the wire
  - id: wiring-change
    resource: ../../openspec/changes/connect-knowledge-to-sessions/design.md
    title: connect-knowledge-to-sessions design (D1-D5)
  - id: wiring-tests
    resource: ../../tests/session-extras-knowledge-e2e.test.ts
    title: End to end with a scripted model, real knowledge service and two real users
---

# ADR 010: Knowledge Store and User Memory

## Status

🟡 Partially built. The **page store**, the **MCP endpoint with token authentication** and the **session wiring with
approval cards** exist (`services/knowledge/`, `packages/service-token`, session extras), tested against a real Neo4j and
Postgres. The product seed, the memory viewer, lint, the agent guidance and the maintenance skill are drafted as OpenSpec
changes but not built.

## Context

The second main product feature is a per-user memory the default agent can read and, when the user asks, add to,
plus a shared body of product knowledge. [ADR 002](/decisions/002-database-choice.md) chose Neo4j for knowledge;
[ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md) D6 requires the store to be scoped per user
with the scope enforced inside the service, and left "database or partition" to this design.

Scope is deliberately small: user-written pages and links with full-text search. Document ingestion, embeddings and
RAG are out; an earlier reference project (`neo4j-okf`, Python) covers those and is used only as a source of the
mapping idea.

## Decision

1. **A page is an OKF concept stored as a Neo4j node.** Frontmatter fields are properties, the markdown is the
   `body`, and markdown links to other pages become `LINKS_TO` edges. Page paths are OKF concept ids
   (`preferences/food`).
2. **Users are separated by partition, not by database.** Neo4j Community has one database. Every page has a `scope`
   (`user` or `product`) and a `userId`. Reads see the caller's pages plus product pages; writes touch only the
   caller's pages. The store is the only code that builds queries and callers pass values only, so a caller cannot
   widen a query. A synthetic `key` (`scope:user:path`) carries the uniqueness constraint.
3. **Product pages are a shared, read-only scope.** Only an internal admin class can write them (for the later
   seeder); the tool-facing store refuses.
4. **Search is Neo4j full-text over title, description, tags and body.** No embeddings; a user's memory is hundreds of
   pages and the agent navigates by search and links.
5. **Unresolved links are kept.** A page keeps its link targets; a link to a missing page resolves when that page is
   created, and returns to unresolved when it is deleted.

6. **The store is a standalone Knowledge MCP service** (built), so only that service holds Neo4j credentials. It serves
   six tools over stateless Streamable HTTP at `/mcp`; no tool takes a user, a scope or a database query, and input
   schemas are strict so a stray `userId` argument is rejected.
7. **The caller is identified by a signed token** (built). Agent-session and the service share `KNOWLEDGE_TOKEN_SECRET`
   (at least 32 bytes); the session service mints a short-lived HS256 JWT (`sub` = user, `aud` = `knowledge`, default
   lifetime 8 hours, 30 s clock skew allowed) and the service takes the user only from it. The algorithm is pinned and
   the helper is `packages/service-token`. The service listens on loopback by default and refuses to start without a
   valid secret. Rejected alternative: per-user keys in `user_credentials`, which would couple the service to Postgres.
8. **Provenance is set by the service.** A page written through the tools has author `agent` by default, cannot claim a
   `human:` author and has no `verified` field, so tool-written pages are never marked as confirmed by a person.

9. **Agent sessions reach memory through session extras** (built). A service entry can use `identityToken` instead of a
   stored credential: when a user's conversation is built, a token naming that user is minted and sent as the bearer
   header; the secret comes from an environment variable named in the config, never from the file. The `knowledge` entry
   is active only when `KNOWLEDGE_URL` is set, and is left out (with a console warning) when no user is signed in or the
   secret is missing. A token that expires during a conversation is reported to the agent as "start a new chat".
10. **Reads are free; every change shows a card.** `kb_read`, `kb_search` and `kb_list` are read-only; `kb_write`,
    `kb_deprecate` and `kb_delete` are gated by default, because remote tools are gated unless listed read-only. The card
    for a save shows the page path and the full text (a scrollable block fed from the tool's own arguments, not from
    anything the model writes separately), so the owner approves exactly what is stored. This is the hard control behind
    "the agent never records on its own".

Decided in the drafted follow-up changes, not built yet: the agent's instructions say to save only on request; the
shared product seed; a read-only memory viewer; maintenance runs as a user-invoked Pi skill.

## Consequences

- Isolation depends on one module; it is covered by a two-user test for every operation and a test that no query is
  built elsewhere.
- Full-text hits are filtered by user after the index lookup (a 500-hit window), which is fine for a household
  and would need a per-owner index or a vector leg at much larger scale.
- The shared secret means anyone who can mint a token can act as any user: keep it a deployment secret, keep the service
  on loopback, and rotate it by restarting both services. A token cannot be revoked before it expires.
- Tests need a running Neo4j (`docker compose -f docker-compose.dev.yml up -d neo4j`, `pnpm test:knowledge`); without
  `NEO4J_URL` they are skipped with a message. The repository has no CI yet.

## Related

- [ADR 002](/decisions/002-database-choice.md) — Neo4j for knowledge
- [ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md) — the tenancy rule this implements
- [ADR 009](/decisions/009-session-extras.md) — how remote services reach a conversation
- [Architecture Overview](/architecture.md#knowledge-mcp-service)
