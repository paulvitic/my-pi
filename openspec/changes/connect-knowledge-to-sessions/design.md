# Design

## Context

`session-extras` builds the Pi session for each conversation with the owner known (ADR 008, `add-per-user-agent-sessions`). Remote services get a header; approvals are one `tool_call` hook with an `ApprovalBroker` and a chat-page card. The knowledge service (previous change) wants the owner's identity, not a stored third-party credential.

## Decisions

### D1: New service option `identityToken` beside `credentialType`
In `session-extras.config.yaml`: `identityToken: { audience: knowledge, ttlMs: 28800000 }`. Mutually exclusive with `credentialType`. The secret comes from the service environment (`KNOWLEDGE_TOKEN_SECRET`), never the YAML. Built where the credential header is built today, so the existing "owner unknown → service left out" path applies unchanged.

### D2: Gating by the existing rule
Remote tools are mutation-gated unless listed in `readOnlyTools`. The entry lists only `kb_read`, `kb_search`, `kb_list`, so writes, deprecations and deletes are gated by default (fail closed): a tool added to the service later is gated until someone marks it read-only.

### D3: What the card shows
The existing approval proposal carries a description and a hint. For `kb_write` the description names the path and the card must show the whole text being saved. If the current card cannot show multi-line content, extending it is part of this change (task 2.3); the text shown comes from the tool arguments, not from anything the model writes separately, so the user sees exactly what is stored.

### D4: Expiry
A 401 from the service is mapped to a tool result telling the agent memory needs a new chat. The message is generic enough not to leak token details.

### D5: Verification without a model
The end-to-end test uses the scripted model used by earlier session-extras tests against the real knowledge service (or a stand-in on the same wire): save requires the card, reject stores nothing, read needs no card, two users are isolated.

## Risks

- **The card is the only protection against a page-injected write** → the card shows the full content and path, the approval timeout rejects by default, and the guidance change tells the agent to write only on the user's request.
- **Large pages in a card** → page size is capped at 64 KB by the store; the card scrolls.
- **Token TTL shorter than a conversation** → handled by D4; TTL is configurable.
