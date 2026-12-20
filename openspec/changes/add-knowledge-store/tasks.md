## 1. Package and database
- [x] 1.1 Create `services/knowledge/` workspace package (TypeScript, native type stripping like agent-session) with `neo4j-driver`
- [x] 1.2 Add a Neo4j `neo4j:2025.06-community` service to docker-compose; document `NEO4J_URL/USER/PASSWORD`
- [x] 1.3 Schema bootstrap: uniqueness on `key`, full-text index; idempotent on every start

## 2. Page store
- [x] 2.1 Page validation (path, type, title, status, tags, size)
- [x] 2.2 Upsert with link extraction and `unresolved` handling; read; links in both directions
- [x] 2.3 List by prefix and tag; full-text search with snippets and the deprecated filter
- [x] 2.4 Deprecate and delete
- [x] 2.5 Scope predicate on every query; product pages read-only; refuse a missing caller

## 3. Verification
- [x] 3.1 Tests for each requirement scenario against a real Neo4j (skipped with a message when unset)
- [x] 3.2 Two-user isolation test for every operation, including identical paths
- [x] 3.3 Test that no Cypher is built outside the store module
- [x] 3.4 `pnpm test:knowledge` runs the Neo4j tests (the repository has no CI yet; adding a CI job is left to when CI is set up)

## 4. Docs
- [x] 4.1 ADR 010: page model and partition decision (use the okf-knowledge skill); update ADR 002 note, ADR 006 D6 mechanics, `docs/architecture.md` section 4
