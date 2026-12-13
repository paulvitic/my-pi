# Proposal

## Why

The browser control POC successfully validated the WebSocket-based agent-to-browser communication pattern. However, the current flat project structure (`src/server/`, `src/extension/`, `src/shared/`) doesn't scale to the multi-service architecture we're building: session management with Pi SDK, OKF knowledge vault with Neo4j, and browser control as separate concerns. Additionally, documentation is scattered across ad-hoc markdown files (IMPLEMENTATION_SUMMARY.md, PORT_FIX.md, etc.) rather than consolidated in a structured docs/ folder that future changes can reference.

This change establishes the monorepo foundation, consolidates project documentation, and moves the POC code into its long-term service structure so subsequent changes build on a clean foundation.

## What Changes

- **Monorepo scaffolding**: Create pnpm workspace structure with `services/`, `packages/`, `api/`, and `apps/` directories
- **Documentation consolidation**: Move IMPLEMENTATION_SUMMARY.md, PORT_FIX.md, SHUTDOWN_FIX.md, TROUBLESHOOTING.md into `docs/` with proper structure
- **POC code migration**: Move `src/server/` → `services/browser-control-mcp/` (or `services/connection-manager/`), `src/extension/` → `packages/browser-extension/`
- **OpenSpec config update**: Add `context` section referencing `docs/` for future artifact generation
- **Initial architecture docs**: Capture high-level design decisions from exploration (database strategy, auth model, browser control evolution)
- **README update**: Replace POC-focused README with project overview linking to `docs/`

## Capabilities

### New Capabilities

None — this is pure restructuring and documentation. No new system behaviors are introduced. The existing browser control capabilities remain unchanged; only their file locations move.

### Modified Capabilities

None — no spec-level behavior changes. The POC's action-approval, action-audit-log, browser-action-execution, extension-command-channel, and safety-controls capabilities continue to function identically after the move.

## Impact

- **File structure**: All source files move to new locations under `services/`, `packages/`, `docs/`
- **Build/test commands**: `package.json` scripts need updating for new paths
- **Git history**: File moves will appear as deletes + adds unless using `git mv`
- **Future changes**: Subsequent changes (session management, knowledge MCP) will build on this structure
- **No runtime impact**: The WebSocket server and extension code remain functionally identical