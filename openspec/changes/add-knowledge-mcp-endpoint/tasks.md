## 1. Token helper
- [ ] 1.1 `packages/service-token`: `mintToken` / `verifyToken` (HS256 pinned, audience, expiry, 30 s skew) on `jose`
- [ ] 1.2 Tests: valid, wrong signature, expired, wrong audience, `alg: none`, wrong secret length

## 2. MCP server
- [ ] 2.1 Streamable HTTP server at `/mcp`, stateless, with bearer verification middleware (401 before any tool)
- [ ] 2.2 Tools `kb_read`, `kb_search`, `kb_list`, `kb_write`, `kb_deprecate`, `kb_delete` with strict input schemas (`additionalProperties: false`)
- [ ] 2.3 Map store errors to tool errors with readable reasons
- [ ] 2.4 Startup checks: secret length, loopback default, clear console messages

## 3. Verification
- [ ] 3.1 MCP client tests for each scenario, with minted tokens
- [ ] 3.2 Two-user isolation through the wire (write, read, list, search, delete)
- [ ] 3.3 A stray `userId` argument cannot change the acting user
- [ ] 3.4 Start-up refusal tests

## 4. Docs
- [ ] 4.1 `docs/architecture.md` section 4 and ADR 010 addendum (service shape, token); runbook for running the service
