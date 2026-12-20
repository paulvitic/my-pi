# Design

## Context

The browser talks only to agent-session. Agent-session already knows the signed-in owner and (after `connect-knowledge-to-sessions`) can mint the knowledge token. The knowledge service exposes only MCP, so the viewer must call tools, not a separate REST surface.

## Decisions

### D1: Agent-session is the only client of the knowledge service
Two endpoints: `GET /api/memory` (list) and `GET /api/memory/page?path=...` (read). Each mints a short-lived token (minutes, not the conversation TTL) for the authenticated owner and calls `kb_list` / `kb_read` through an MCP client. The browser holds no knowledge token and no secret. Alternative (a REST API on the knowledge service) would add a second surface that must enforce the same tenancy.

### D2: The user comes from the request's own authentication
Same bearer-token check as the other endpoints (`chat-http-api`). The viewer never takes a user id from the request.

### D3: Read-only on purpose
Deleting is irreversible and the agent's approval cards already cover deletion by the agent; a user-initiated delete deserves its own confirmation design. Keeping the viewer read-only makes this change small and safe.

### D4: Panel is plain TypeScript like the rest of the chat page
No framework; follows the existing static page build.

## Risks

- **Path in the query string is user-supplied** → validated by the same page-path rules as the store; the service only passes it on.
- **Knowledge service down makes the panel error** → mapped to the "memory is not available" state.
- **Product page text is shown as text** → rendered as plain text or the same safe renderer as chat messages, never as raw HTML.
