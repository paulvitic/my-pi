# Proposal

## Why

With the knowledge service available (`add-knowledge-mcp-endpoint`), each user's conversation must reach *their* memory and nobody else's, and the user must stay in control of what gets stored. The product rule is: the agent does not record anything continuously; a save happens only when the user asks, or agrees to a suggestion, and every write is confirmed by the user in the chat page.

## What Changes

- **Session-extras can send the session owner's signed identity token** to a configured remote service (new service option next to `credentialType`), minted when the conversation's session is built.
- A `knowledge` entry in `session-extras.config.yaml`. Reads (`kb_read`, `kb_search`, `kb_list`) are read-only; **every other tool (`kb_write`, `kb_deprecate`, `kb_delete`) asks the owner for approval first**, with a card showing exactly what would be saved or changed.
- If the owner is unknown (identity off), `KNOWLEDGE_TOKEN_SECRET` is missing, or the service is unreachable, the knowledge tools are left out of the conversation with an operator warning; chat keeps working.
- An expired token surfaces as a clear tool result ("memory session expired, start a new chat").
- Settings: `KNOWLEDGE_TOKEN_SECRET`, `KNOWLEDGE_URL`.

### Non-Goals

- Agent instructions about *when* to use memory (`add-memory-agent-guidance`), the product seed, the memory viewer, skills.
- Changing the approval mechanism itself; this change reuses it.

## Capabilities

### New Capabilities
- `user-memory`: the user-facing rules for the agent's memory: whose memory it is, reads free, every change confirmed.

### Modified Capabilities
- `session-extras`: a remote service can be configured to receive the owner's identity token (ADDED requirement).

## Impact

- `services/agent-session/src/session-extras/` (service option, token minting via `packages/service-token`), `session-extras.config.yaml`, `index.ts` settings, approval card content; tests with the real knowledge service or a stand-in.
- Depends on: `add-knowledge-mcp-endpoint`. Docs at apply time: `docs/agent-session-service.md` (settings, runbook), `docs/architecture.md` section 2c/4.
