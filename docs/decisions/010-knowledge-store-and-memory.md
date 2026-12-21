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
---

# ADR 010: Knowledge Store and User Memory

## Status

🟡 Partially built. The **page store** (a library with tests against a real Neo4j) exists in `services/knowledge/`.
The MCP endpoint, the identity token, the session wiring, the product seed, the memory viewer and the maintenance
skill are drafted as OpenSpec changes but not built.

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

Decided in the drafted follow-up changes, not built yet: the store is exposed as a standalone Knowledge MCP service so
that only that service holds Neo4j credentials; the caller is identified by a short-lived HS256 token signed with a
secret shared with agent-session; every change to memory needs an approval card in the chat page; the agent never
records on its own; maintenance runs as a user-invoked Pi skill.

## Consequences

- Isolation depends on one module; it is covered by a two-user test for every operation and a test that no query is
  built elsewhere.
- Full-text hits are filtered by user after the index lookup (a 500-hit window), which is fine for a household
  and would need a per-owner index or a vector leg at much larger scale.
- Tests need a running Neo4j (`docker compose -f docker-compose.dev.yml up -d neo4j`, `pnpm test:knowledge`); without
  `NEO4J_URL` they are skipped with a message. The repository has no CI yet.

## Related

- [ADR 002](/decisions/002-database-choice.md) — Neo4j for knowledge
- [ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md) — the tenancy rule this implements
- [ADR 009](/decisions/009-session-extras.md) — how remote services reach a conversation
- [Architecture Overview](/architecture.md#knowledge-mcp-service)
