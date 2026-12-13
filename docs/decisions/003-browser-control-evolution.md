# ADR 003: Browser Control Evolution — Connection Manager + MCP Split

## Status

✅ Accepted

## Date

2026-12-13

## Context

The browser control POC delivered a working WebSocket path from a local Node server to a Chrome MV3 extension, with pairing, command dispatch, approval proposals, audit logging, and dual-layer safety controls.

That POC is now the foundation for a larger capability. Three pressures shape what it becomes:

1. **AI agents need a standard interface.** The Pi SDK and MCP-based agents speak Model Context Protocol, not raw WebSocket frames.
2. **Connection lifecycle ≠ tool semantics.** Keeping N browsers paired, alive, and auditable is a different job from deciding which tool an agent may call and how approval is surfaced.
3. **The code already has natural seams.** Server, extension, and shared message types are separate concerns that have drifted apart in rate of change.

We need to decide the target shape before building the MCP layer, so the POC moves to names and boundaries that match the destination rather than requiring a second restructure.

## Decision

Split browser control into **two services with one protocol between them**:

### Connection Manager Service (`services/connection-manager/`)

Owns the **connection lifecycle and execution channel**:

- WebSocket server bound to loopback
- Pairing handshake and session tracking
- Command dispatch with correlation IDs and timeouts
- Approval proposal lifecycle (create → surface → decide → execute/reject)
- Audit log of all commands, proposals, and outcomes
- Server-side safety controls

**Knows nothing about MCP, tools, or agent reasoning.** It speaks the existing wire protocol.

### Browser Control MCP Service (future, `services/browser-control-mcp/`)

Owns the **agent-facing tool interface**:

- Exposes browser capabilities as MCP tools (`navigate`, `read_field`, `write_field`, `list_tabs`, …)
- Translates MCP tool calls into Connection Manager commands
- Shapes results and errors into MCP-appropriate responses
- Surfaces approval proposals to the agent in a form the harness can present to the user

**Knows nothing about WebSocket frames or pairing.** It is a client of the Connection Manager.

### Shared Package (`packages/types/`)

Message type definitions and serialization shared by both sides of the protocol. This is the contract that keeps the split honest.

### Extension (`packages/browser-extension/`)

Unchanged in role: executes commands in the user's browser tab, enforces client-side safety, detects challenges. It remains a pure executor with no knowledge of MCP or agents.

## Rationale

### Why split instead of one service?

**Different change drivers.** The MCP layer changes whenever the agent harness or tool surface changes. The connection layer changes whenever transport, pairing, or audit requirements change. Merging them couples those release cycles for no benefit.

**Testability.** The POC's 87 tests exercise the protocol directly against the Connection Manager. Keeping that boundary means the connection layer stays testable without spinning up an MCP host, and the MCP layer stays testable with a stubbed Connection Manager.

**Reuse.** Anything else that wants to drive a browser (a CLI, a scheduled job, a non-MCP agent) can use the Connection Manager directly. An MCP wrapper would be dead weight for those callers.

**Honest layering.** The POC already refuses submit-like commands at two layers. That safety model maps cleanly onto "transport validates, tool layer shapes UX" — but only if the layers are separate.

### Why not wrap MCP around the existing server as-is?

Because the POC's server is simultaneously the transport, the session store, the approval broker, and the audit sink. Adding MCP semantics on top without separating them produces a service with four responsibilities and four reasons to break. The move to `services/connection-manager/` in this change is what makes the future split cheap.

### Why not put MCP in the extension?

The extension runs in the user's browser with the user's credentials and tabs. It must stay minimal and auditable. Protocol translation is a server-side concern.

## Alternatives Considered

### Single monolithic browser-control service
**Rejected.** Couples agent-interface churn to connection-lifecycle churn; blocks non-MCP consumers; makes the safety boundary harder to reason about.

### MCP wrapper added immediately in this change
**Rejected.** Premature. This change is restructuring, not feature work. The ADR records the destination so the current move lands in the right place; implementation belongs to a later change.

### Keep `src/server/` naming and add MCP there
**Rejected.** `src/` implies a single application. `services/connection-manager/` states what the unit is and where it sits in the target architecture.

### Extend the extension to speak MCP directly
**Rejected.** Violates least-privilege and auditability; the browser should not hold agent credentials.

## Consequences

### Positive

- Clear ownership: transport vs tool interface
- POC tests remain valid at the protocol layer after the move
- Future MCP change is additive — no further restructure needed
- Non-MCP consumers (CLI, tests, scripts) can use Connection Manager directly
- Safety controls have an unambiguous home for each layer

### Negative / Costs

- **Two deployables instead of one** once the MCP service exists
- **An extra network hop** between agent and browser
- **Protocol must be maintained** as a first-class contract in `packages/types/`
- Slight indirection when reading code paths end-to-end

### Mitigations

- `packages/types/` is the single source of truth for the wire protocol; changes to it require updating both sides
- The MCP service is a thin translator; keep business logic (safety, audit) in the Connection Manager
- Document the protocol in `docs/browser-control.md` as it evolves

## Migration Plan

### Phase 1: Restructure ✅ (this change)

- `src/server/` → `services/connection-manager/`
- `src/extension/` → `packages/browser-extension/`
- `src/shared/` → `packages/types/`
- Update imports and test paths; verify all tests pass
- **No behavior change** — same protocol, same safety controls, same pairing

### Phase 2: Browser Control MCP (future change)

- Create `services/browser-control-mcp/`
- Implement MCP tool surface over the Connection Manager protocol
- Approval proposal surfacing through the harness
- No changes to extension or wire protocol unless a gap is found

### Phase 3: Hardening (future)

- Audit log persistence (PostgreSQL, per [ADR 002](002-database-choice.md))
- Multi-browser / multi-tab coordination
- Auth model integration ([auth-model.md](../auth-model.md))

## Boundaries (Rules for Future Changes)

1. The Connection Manager never imports MCP types.
2. The MCP service never opens a WebSocket to the browser directly — only to the Connection Manager.
3. Safety controls live in **both** layers, but each enforces its own: transport validates command shape, tool layer shapes approval UX. Neither delegates safety to the other.
4. The extension stays a pure executor. No agent reasoning, no MCP, no credentials at rest.
5. Wire protocol changes go through `packages/types/` and update both sides in the same change.

## References

- [Browser Control POC](../browser-control.md) — what was built and how to run it
- [Architecture Overview](../architecture.md) — where these services sit in the platform
- [Auth Model](../auth-model.md) — pairing and identity design
- [ADR 001: Monorepo Structure](001-monorepo-structure.md) — why `services/` and `packages/`
- OpenSpec specs: `action-approval`, `action-audit-log`, `browser-action-execution`, `extension-command-channel`, `safety-controls`

## Review History

- **2026-12-13:** Initial decision recorded during project restructure
- **Review scheduled:** When the Browser Control MCP change begins