# Proposal

## Why

Memory the user cannot see is memory the user cannot trust. The approval card shows each save as it happens, but users also need to look at everything that is stored about them, and to see which pages are shared product pages. This change adds a read-only view in the chat page. It is also the user's check on whether the agent has remembered what they expected.

## What Changes

- Owner-authenticated HTTP endpoints on the agent session service: list memory pages (own and product, marked) and read one page. The service calls the knowledge service with a token minted for the signed-in owner (same token mechanism as the agent's tools); the browser never talks to the knowledge service and never holds its token.
- A **Memory** panel in the chat page: the list grouped by folder, with title, status (draft/stable/deprecated), a stale marker, and the page text when selected; product pages labelled "shared".
- Read-only: no editing or deleting here. (Deleting from the viewer is a natural follow-up; it would need its own confirmation design.)

### Non-Goals

- Editing or deleting in the viewer, search box (list and select is enough at hundreds of pages), memory actions and skills (`add-memory-maintenance-skill`).

## Capabilities

### New Capabilities
- `memory-viewer`: what users can see of their stored memory, and the guarantee that they see only their own.

### Modified Capabilities
<!-- none -->

## Impact

- `services/agent-session/src/server.ts` (two endpoints), a small knowledge client in agent-session (MCP client call with a minted token), `services/agent-session/src/web/` (panel), tests in the HTTP and web-UI harnesses.
- Depends on: `connect-knowledge-to-sessions`. Docs at apply time: `docs/agent-session-service.md`.
