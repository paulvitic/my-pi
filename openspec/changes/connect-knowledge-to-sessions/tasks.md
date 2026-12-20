## 1. Identity token for remote services
- [ ] 1.1 Config schema: `identityToken { audience, ttlMs }` on a service; reject use with `credentialType`
- [ ] 1.2 Mint the token with `packages/service-token` when the conversation's session is built; leave the service out (with a warning) when there is no owner or no secret
- [ ] 1.3 Map a 401 from the service to the "start a new chat" tool result

## 2. Knowledge service entry and approvals
- [ ] 2.1 Add the `knowledge` service to `session-extras.config.yaml` (commented example plus the real entry gated by `KNOWLEDGE_URL`); `readOnlyTools: [kb_read, kb_search, kb_list]`
- [ ] 2.2 Approval wording for `kb_write`, `kb_deprecate`, `kb_delete` (path, title, permanent-delete notice)
- [ ] 2.3 Show the full text to be saved on the approval card (extend the card if needed) with tests in the web-UI harness

## 3. Verification
- [ ] 3.1 Scripted-model e2e: read without a card; write shows the card with the full text; approve stores; reject stores nothing and the agent is told not to retry
- [ ] 3.2 Two users through two conversations: isolated
- [ ] 3.3 Identity off, secret missing, and service down: conversation works without memory tools and the console warns
- [ ] 3.4 Expired token reported plainly

## 4. Docs
- [ ] 4.1 `docs/agent-session-service.md`: new settings and runbook; ADR 010 addendum
