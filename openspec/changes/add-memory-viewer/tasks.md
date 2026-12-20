## 1. Backend
- [ ] 1.1 Small knowledge client in agent-session (MCP call with a freshly minted owner token)
- [ ] 1.2 `GET /api/memory` and `GET /api/memory/page` with the owner check; map failures to "unavailable"

## 2. Chat page
- [ ] 2.1 Memory panel: grouped list, status and stale markers, shared label, page text view
- [ ] 2.2 Unavailable state; no edit or delete controls; safe text rendering

## 3. Verification
- [ ] 3.1 HTTP tests: own plus product pages, two-user isolation, unauthenticated refusal, not found
- [ ] 3.2 Web-UI harness tests: browse, unavailable, no edit controls

## 4. Docs
- [ ] 4.1 `docs/agent-session-service.md`: endpoints and the panel
