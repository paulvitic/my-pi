## 1. Queries
- [ ] 1.1 One store query per finding kind, restricted to the caller's user scope
- [ ] 1.2 Counts per kind, severity ordering, cap and `truncated`
- [ ] 1.3 Settings: aging threshold, cap

## 2. Tool and wiring
- [ ] 2.1 `kb_lint` MCP tool with a strict, empty input schema
- [ ] 2.2 Add `kb_lint` to `readOnlyTools` in `session-extras.config.yaml`

## 3. Verification
- [ ] 3.1 Fixture memories for every kind; scenario tests against Neo4j
- [ ] 3.2 Isolation test with two users; read-only test (store contents unchanged)
- [ ] 3.3 Test that `kb_lint` runs without an approval card through the session wiring
