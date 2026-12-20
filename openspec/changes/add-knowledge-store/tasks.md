## 1. Package and database
- [ ] 1.1 Create `services/knowledge/` workspace package (TypeScript, native type stripping like agent-session) with `neo4j-driver`
- [ ] 1.2 Add a Neo4j `neo4j:2025.06-community` service to docker-compose; document `NEO4J_URL/USER/PASSWORD`
- [ ] 1.3 Schema bootstrap: uniqueness on `key`, full-text index; idempotent on every start

## 2. Page store
- [ ] 2.1 Page validation (path, type, title, status, tags, size)
- [ ] 2.2 Upsert with link extraction and `unresolved` handling; read; links in both directions
- [ ] 2.3 List by prefix and tag; full-text search with snippets and the deprecated filter
- [ ] 2.4 Deprecate and delete
- [ ] 2.5 Scope predicate on every query; product pages read-only; refuse a missing caller

## 3. Verification
- [ ] 3.1 Tests for each requirement scenario against a real Neo4j (skipped with a message when unset)
- [ ] 3.2 Two-user isolation test for every operation, including identical paths
- [ ] 3.3 Test that no Cypher is built outside the store module
- [ ] 3.4 CI job runs the Neo4j tests

## 4. Docs
- [ ] 4.1 ADR 010: page model and partition decision (use the okf-knowledge skill); update ADR 002 note, ADR 006 D6 mechanics, `docs/architecture.md` section 4
