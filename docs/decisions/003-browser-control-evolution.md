---
type: Reference
title: "ADR 003: Browser Control Evolution — Convert the Service to MCP Rather Than Wrapping It"
tags: [my-pi]
status: stable
sources:
  - id: design-md
    resource: ../../openspec/changes/archive/2026-12-13-project-restructure-and-documentation/design.md
    title: Restructure design.md (lines 62, 68)
    author: human:paul
    last_modified: 2025-12-13T00:00:00Z
  - id: decision-convert
    resource: conversation
    title: Decision to convert rather than wrap
    author: human:paul
    last_modified: 2025-12-13T00:00:00Z
---

# ADR 003: Browser Control Evolution — Convert the Service to MCP Rather Than Wrapping It

## Status

✅ Accepted (2025-12-13). **Implemented** by the `add-browser-control-mcp-surface` change (see
[Implementation note](#implementation-note)). **Supersedes** the direction recorded at `design.md:62`, which
said the browser control MCP would be "a separate service that proxies to connection
manager". That line is now stale; see [Reversal](#reversal-of-the-recorded-direction).

## Context

The browser control POC delivered a working WebSocket path from a local Node server to a
Chrome MV3 extension, with pairing, command dispatch, approval proposals, audit logging,
and dual-layer safety controls. It is **780 lines** across three files
(`index.js` 455, `cli.js` 195, `audit-log.js` 130) and has no other consumers.

Agents need to reach it through MCP tool calls instead of raw WebSocket frames. The open
question was *where* the MCP surface should live: bolted onto the existing service, or in
a second runtime that proxies to it.

## Decision

**Convert the connection manager itself into an MCP service.** Add an MCP tool surface to
`services/connection-manager/`; do not introduce a separate proxying service.

One process holds both ends:

- the outbound WebSocket connection to the Chrome extension (stateful, long-lived,
  carrying pairing state), and
- the inbound MCP surface for agents (request/response, per-session).

`packages/types/` remains the shared contract for the wire protocol between this service
and the extension. The extension stays a pure executor with no MCP knowledge.

## Rationale

This decision is human-recorded, not inferred from the artifacts. The supporting argument:

**There is no weight on the separation side.** A 780-line service with one consumer does
not justify a second deployable, a doubled request path, and error semantics duplicated
across two codebases. A wrapper's costs are immediate; its benefits are speculative until
something demands them.

**A single process can hold both shapes cleanly.** "MCP is stateless, the extension
connection is stateful" is a real distinction, but it is an internal one. One process can
maintain the WebSocket client while exposing an MCP surface — that is a normal shape, not
a compromise.

**The wrapper only pays off under multi-client load.** A proxy earns its keep when several
agents share one pool of browsers with independent lifecycles. Nothing in the artifacts
commits to that, and if it arrives later it is an additive change.

**Fewer places for a schema change to land.** Tool definitions and their translation live
in one codebase, so they cannot drift apart.

## Reversal of the recorded direction

`design.md:62` states: *"Browser control MCP (future) will be a separate service that
proxies to connection manager."* This ADR reverses that.

What was **not** reversed is `design.md:68` — *"Immediate MCP wrapper: Premature."* That
still holds, and the distinction matters: building no MCP layer yet is different from
putting the MCP layer inside the existing service when it is built. The restructuring
change remains pure restructuring.

The original wording was recorded as a direction during early sketching. It was never
weighed against the convert option, which is why this review happened.

## Implementation note

Implemented as `mcp-server.js` / `mcp-stdio.js` in `services/connection-manager/`: the stdio
process hosts `ControlServer` itself and calls `dispatchCommand` / `proposeCommand`, the same
path the CLI uses. The server has no controller role over the WebSocket, so a loopback client
was not used. Boundaries 1–5 held. Two existing assertions changed deliberately: direct page
mutations are now refused (all mutations are proposals), and an accepted `write-field`
reports `{ written: true }`. See [Browser Control](/browser-control.md).

## Alternatives Considered

### Separate MCP proxy service *(the previously recorded direction)*
**Superseded by this decision.** Costs an extra network hop, duplicated error semantics,
two deployables, and two places to update on any tool-schema change — before anyone has
shown they need shared multi-client access. Revisit only if multi-browser coordination
or per-agent isolation becomes a requirement.

### Extend the extension to speak MCP directly
**Rejected.** The extension runs with the user's credentials and tabs; it must stay
minimal and auditable. Protocol translation is server-side.

### Keep `src/server/` naming
**Rejected.** Superseded by [ADR 001](/decisions/001-monorepo-structure.md); the move to
`services/connection-manager/` already landed in the restructuring change.

## Consequences

### Positive

- No second deployable, no added hop between agent and browser
- Tool definitions and their translation cannot drift apart
- The existing 87 tests keep covering the protocol layer unchanged
- Non-MCP consumers (CLI, tests, scripts) keep working — MCP is additive, not a replacement

### Negative / Costs

- The service accumulates two responsibilities: connection lifecycle and agent interface.
  This is accepted deliberately at current scale; it is the cost being bought to avoid the
  wrapper's overhead.
- If multi-client needs arrive later, splitting then means extracting an MCP surface from
  a combined service rather than pointing a new one at a stable API.

### Trigger for revisiting

Reopen this ADR when any of these becomes real:

1. More than one agent or client needs concurrent access to a shared browser pool
2. Per-agent isolation or credential scoping is required
3. The MCP tool surface grows large enough to have its own release cadence

Until then, the convert approach stands and no wrapper is built.

## Boundaries (Rules for Future Changes)

1. The extension stays a pure executor: no MCP, no agent reasoning, no credentials at rest.
2. Safety controls stay where they are — server-side refusal in the service, client-side
   refusal in the extension. Adding MCP does not relocate either layer.
3. Wire protocol changes go through `packages/types/` and update both sides in the same change.
4. Adding the MCP surface must not break existing CLI or test consumers.
5. Do not build any proxying service as part of MCP work without reopening this ADR first.

## References

- [Browser Control](/browser-control.md) — what was built and how to run it
- [Architecture Overview](/architecture.md) — where this service sits in the platform
- [ADR 001: Monorepo Structure](/decisions/001-monorepo-structure.md) — why `services/` and `packages/`
- OpenSpec specs: `action-approval`, `action-audit-log`, `browser-action-execution`,
  `extension-command-channel`, `safety-controls`

## Addendum: Re-examined under multi-user foundations (2026-12-19)

The `platform-foundations-decisions` change re-examined this ADR because two of its reopen
triggers are now arguably met in spirit: concurrent clients (several family members will use
the platform) and per-agent isolation (each user's agent conversation needs its own browser
scope). See [ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md) (D6, D11).

**Outcome: this ADR stands.** The reasoning:

- Each user has their own browser, not a shared pool, so the "shared browser pool" scenario
  that would justify a proxy never materialises.
- Per-user routing inside the one connection-manager process is simpler than a proxy: no
  extra hop, no duplicated error semantics.
- The proposed always-on redesign ([ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md),
  D11) keeps the MCP surface **inside** the connection manager, now over streamable HTTP with
  session scope — exactly what this ADR decided, extended rather than reversed.

What changes when D11 lands: transport moves from stdio to HTTP, a session registry maps
users/sessions to extension connections, and the audit log becomes per-user. None of that
moves the MCP surface out of the connection manager.

## Review History

- **2025-12-13:** Initial direction recorded during project restructure (`design.md:62`)
  — separate proxying service.
- **2025-12-13:** Provenance audit found the expanded rationale behind that direction was
  agent-added analysis rather than a recorded decision. Marked supplementary.
- **2025-12-13:** Reviewed on the question *"why not convert the current service to an MCP
  service rather than wrapping it?"* Decision changed to **convert**, for the reasons
  above. Recorded by human:paul.
- **2026-12-19:** Re-examined under `platform-foundations-decisions` (D6/D11): stands, with
  the addendum above.