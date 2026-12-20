---
type: Reference
title: "ADR 009: Session Extras"
tags: [my-pi]
status: stable
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-21T09:00:00Z }
sources:
  - id: change-design
    resource: ../../openspec/changes/rename-tools-gateway-to-session-extras/design.md
    title: rename-tools-gateway-to-session-extras design (D1-D5)
  - id: session-extras-code
    resource: ../../services/agent-session/src/session-extras/session-extras.ts
    title: Per-conversation session extras (shipped code)
---

# ADR 009: Session Extras

## Status

Built. Supersedes the **name** used in [ADR 008](/decisions/008-agent-tools-gateway.md); the decision in ADR 008 is unchanged.

## Context

ADR 008 decided there is no gateway layer: each conversation is an in-process Pi `AgentSession`, and the service only
configures it. The code and docs still called this the "tools gateway", which suggests the process or proxy that was
deliberately not built, and misled readers about where tool calls flow. The code already used `SessionExtras`.

## Decision

Call it **session extras**: the per-conversation tools, remote MCP services, approval hook and per-user credentials layered
onto a Pi session. Everything in ADR 008 still applies. Renames:

| Before | After |
|---|---|
| `src/tools-gateway/`, `createGatewayExtras` | `src/session-extras/`, `createSessionExtras` |
| `tools-gateway.config.yaml` | `session-extras.config.yaml` |
| `ENABLE_TOOLS_GATEWAY`, `TOOLS_GATEWAY_CONFIG` | `ENABLE_SESSION_EXTRAS`, `SESSION_EXTRAS_CONFIG` (old names work for one release, with a warning) |
| `gateway__<tool>` (visible to the model) | `local__<tool>` (no alias; conversations are not persisted) |
| spec `agent-tools-gateway` | spec `session-extras` |

## Consequences

- Operators using the old env vars or file name get a startup warning; remove the fallback after one release.
- ADR 008 and archived OpenSpec changes keep the old name as history.

## Related

- [ADR 008](/decisions/008-agent-tools-gateway.md) — the decision this renames
- [Architecture Overview](/architecture.md#session-extras)
- [Agent Session Service](/agent-session-service.md#session-extras)
