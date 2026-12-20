# Proposal

## Why

The "tools gateway" is not a gateway. ADR 008 decided there is no gateway process, proxy or MCP server of its own: the code is a per-conversation overlay on a Pi `AgentSession` (in-process tools, Pi-MCP services, one approval hook, per-user credentials). The name suggests the layer we deliberately did not build and misleads readers about where tool calls flow. The code already half-says so (`createGatewayExtras`, `SessionExtras`). Fix the name now, while only one service and no real integration use it.

## What Changes

- Rename the concept to **session extras**: `src/tools-gateway/` → `src/session-extras/`, `gateway-extension.ts` → `session-extras.ts`, `createGatewayExtras` → `createSessionExtras`, test files `tools-gateway-*` → `session-extras-*`.
- Rename operator-facing settings: `ENABLE_TOOLS_GATEWAY` → `ENABLE_SESSION_EXTRAS`, `TOOLS_GATEWAY_CONFIG` → `SESSION_EXTRAS_CONFIG`, `tools-gateway.config.yaml` → `session-extras.config.yaml` (and the mock config). The old env vars and default file name keep working for one release with a startup warning.
- **BREAKING** (model-visible): in-process tools are named `local__<tool>` instead of `gateway__<tool>`. No alias: conversations are not persisted, so nothing stored refers to the old name.
- Rename capability `agent-tools-gateway` → `session-extras`; update `per-user-sessions` wording.
- Docs: supersede ADR 008 with a renamed ADR (same decision, new name, link back); update `architecture.md`, `agent-session-service.md`, `index.md`.
- No behavior change otherwise: approval, credentials, config reading, and failure handling stay as they are.

## Capabilities

### New Capabilities
- `session-extras`: per-conversation tools, remote MCP services, approval and credentials layered onto a Pi session (the existing requirements, renamed).

### Modified Capabilities
- `agent-tools-gateway`: all requirements removed (moved to `session-extras`); the spec is deleted on archive.
- `per-user-sessions`: "Credentialed tools use the session's own user" no longer says "tools gateway".

## Impact

- Code: `services/agent-session/src/{tools-gateway,index.ts,agent.ts,types.ts,session-host.ts,server.ts,web/chat-core.ts}`, two config YAMLs, comment in `migrations/002_user_credentials.sql` (comment only; migrations are not edited, so leave it).
- Tests: ~15 files `tests/tools-gateway-*.test.ts`, `tests/helpers/mock-mcp-server.ts`, `tests/agent-session-web-ui.test.ts`.
- Docs: ADR 008, `docs/architecture.md`, `docs/agent-session-service.md`, `docs/index.md`; `docs/log.md` is history and stays.
- Archived OpenSpec changes are untouched. `add-browser-control-sessions/tasks.md` has one mention to update.
- Operators: env var and config file renames, with a deprecation fallback.
