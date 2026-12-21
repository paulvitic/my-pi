# Design

## Context

`session-extras` builds the Pi session for each conversation with the owner known (ADR 008, `add-per-user-agent-sessions`). Remote services get a header; approvals are one `tool_call` hook with an `ApprovalBroker` and a chat-page card. The knowledge service (previous change) wants the owner's identity, not a stored third-party credential.

## Decisions

### D1: New service option `identityToken` beside `credentialType`
In `session-extras.config.yaml`: `identityToken: { audience: knowledge, secretEnv: KNOWLEDGE_TOKEN_SECRET, ttlMs: 28800000 }`; the entry also uses `urlEnv: KNOWLEDGE_URL`, so the service is simply not configured (no warning) until that variable is set. Mutually exclusive with `credentialType`. The secret comes from the environment variable named in `secretEnv`, never the YAML. Built where the credential header is built today, so the existing "owner unknown → service left out" path applies unchanged.

### D2: Gating by the existing rule
Remote tools are mutation-gated unless listed in `readOnlyTools`. The entry lists only `kb_read`, `kb_search`, `kb_list`, so writes, deprecations and deletes are gated by default (fail closed): a tool added to the service later is gated until someone marks it read-only.

### D3: What the card shows
The existing approval proposal carries a description and a hint. For `kb_write` the description names the path and the card must show the whole text being saved. The current card could not show multi-line content, so approvals gain an optional `details` text (a template like `description`, filled in full and capped at 80,000 characters) shown in a scrollable block; the text shown comes from the tool arguments, not from anything the model writes separately, so the user sees exactly what is stored.

### D4: Expiry
A failed result from a service configured for identity tokens that looks like a rejected token (Pi words a 401 as "MCP server requires authentication") is rewritten by a `tool_result` handler into a plain result telling the agent memory needs a new chat. The message does not leak token details. Verified with a real expiry in the end-to-end test (the service's clock jumps past the token's lifetime after the tools were listed).

### D5: Verification without a model
The end-to-end test uses the scripted model used by earlier session-extras tests against the real knowledge service (or a stand-in on the same wire): save requires the card, reject stores nothing, read needs no card, two users are isolated.

## Risks

- **The card is the only protection against a page-injected write** → the card shows the full content and path, the approval timeout rejects by default, and the guidance change tells the agent to write only on the user's request.
- **Large pages in a card** → page size is capped at 64 KB by the store; the card scrolls.
- **Token TTL shorter than a conversation** → handled by D4; TTL is configurable.
