# Design

## Context

ADR 002 puts knowledge in Neo4j. ADR 006 D6 requires per-user scope enforced inside the service and leaves "database or partition" to this design. The reference project `neo4j-okf` (Python) maps OKF to a property graph in much more depth (sections, sources, actors, embeddings); only its core idea (concept = node, link = edge) is reused. Neo4j Community has a single user database.

## Decisions

### D1: Partition by `userId` on every node
Community has no multi-database. Every page has `scope` (`user` or `product`) and `userId` (null for product). Reads match `(scope = 'product') OR (userId = $caller)`; writes match `scope = 'user' AND userId = $caller`. The store is the only code that builds queries and callers pass only values, so a caller cannot widen a query. Alternative (database per user) needs Enterprise.

### D2: Identity of a page: a synthetic `key`
Composite uniqueness over a nullable `userId` is not enforced for product pages, and node-key constraints are Enterprise. Each node has `key = "<scope>:<userId or ->:<path>"` with a uniqueness constraint.

### D3: Model
`(:Page {key, scope, userId, path, type, title, description, tags, status, generatedBy, generatedAt, verified (JSON), staleAfter, sources (JSON), body, links (string[])})` and `(:Page)-[:LINKS_TO]->(:Page)`. Links are parsed from markdown (`[text](/a/b.md)` or relative) and resolved within the caller's visible pages (own plus product); a user page may link to a product page. Every page keeps its link targets in a `links` list; an edge exists for each target that resolves, and a target without an edge is unresolved. Edges are recomputed when a page is written or deleted, so a link resolves when its target is created later. No `Section`, `Source` or `Actor` nodes yet.

### D4: Search is a Neo4j full-text index
One index over `title, description, tags, body` (Lucene, built in). The scope predicate is applied to the index results, so other users' hits never leave the store. No embeddings: a user's memory is hundreds of pages and the agent navigates by search and links. `search` can later gain a vector leg behind the same signature.

### D5: Library first, no network
The package exports a `PageStore` created from a Neo4j driver. Keeping it a library lets the tenancy tests run directly against it; the MCP layer is a thin adapter in the next change.

### D6: Tests against a real Neo4j
Tests need a Neo4j (docker-compose service, `NEO4J_URL`); when it is unset they are skipped with a visible message, so `pnpm test` stays green without Docker. `pnpm test:knowledge` runs them against the compose Neo4j. The repository has no CI yet; a CI job is to be added with the first CI setup.

## Risks

- **A query bug leaks across users** → one isolation test per operation with two users and identical paths; a test that greps the store for any Cypher built outside the store module.
- **Large memories slow `list`** → list returns metadata only and is limited (default 200); revisit if memories grow.
- **Schema drift with the OKF skill** → the field names match OKF v0.2 frontmatter; a round-trip test (page in, same fields out) guards it.
