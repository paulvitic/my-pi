# Proposal

## Why

The product's second main feature is a per-user memory the default agent can read and, on the user's request, add to. ADR 002 chose Neo4j for knowledge, and ADR 006 D6 requires that the store is scoped per user with the scope enforced inside the service. Nothing exists yet. This first change builds only the storage core, with no network surface, so the data model and the tenancy guarantee can be verified before anything else depends on them.

Scope is deliberately small: user-written OKF-style pages, links between them and full-text search. No document ingestion, no embeddings, no RAG.

## What Changes

- New workspace package `services/knowledge/` (TypeScript, per ADR 004) with a **page store** library: a page is an OKF concept (frontmatter fields and a markdown body) stored as a Neo4j node; markdown links become `LINKS_TO` edges.
- **Per-user partition inside the store:** every operation takes the caller's user id; a page belongs to exactly one user (`user` scope) or to the shared `product` scope (read-only here; seeding is a later change). Neo4j Community has one database, so separation is by `userId` on every node, enforced by the store's only query paths.
- Operations: read, list (by path prefix), full-text search, upsert, deprecate, delete.
- Neo4j for local development and tests via docker-compose (`neo4j:2025.06-community`).
- New ADR 010 recording the model and the partition decision (resolves the "database or partition" question left open in ADR 006).

### Non-Goals

- MCP, HTTP, tokens, tools: the next change (`add-knowledge-mcp-endpoint`).
- Product seed content (`add-product-knowledge-seed`), lint (`add-knowledge-lint`), embeddings, document ingestion.

## Capabilities

### New Capabilities
- `knowledge-store`: per-user page storage in Neo4j: page identity, frontmatter, links, search, lifecycle, and tenant isolation.

### Modified Capabilities
<!-- none -->

## Impact

- New: `services/knowledge/`, `docker-compose.yml` (or an addition to it), `docs/decisions/010-*`, `neo4j-driver` dependency, tests that need a running Neo4j (skipped with a clear message when `NEO4J_URL` is unset).
- Docs to update at apply time: `docs/architecture.md` (section 4), ADR 002 (ownership note), ADR 006 (D6 mechanics resolved).
