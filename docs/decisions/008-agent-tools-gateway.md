---
type: Reference
title: "ADR 008: Agent Tools Gateway"
tags: [my-pi]
status: draft
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-20T16:30:32Z }
sources:
  - id: change-design
    resource: ../../openspec/changes/define-agent-tools-gateway/design.md
    title: define-agent-tools-gateway design (D1-D6)
  - id: change-spec
    resource: ../../openspec/changes/define-agent-tools-gateway/specs/agent-tools-gateway/spec.md
    title: agent-tools-gateway spec delta
  - id: gateway-code
    resource: ../../services/agent-session/src/tools-gateway/gateway-extension.ts
    title: The Pi extension adapter (shipped code)
---

# ADR 008: Agent Tools Gateway

## Status

⚠️ **Draft until the `define-agent-tools-gateway` change is archived.** Built behind
`ENABLE_TOOLS_GATEWAY=true` (off by default); no real integration (Gmail, Calendar, GitHub,
knowledge vault) uses it yet.

## Context

The agent has only the browser-control tools. Planned capabilities (cloud mail, drive and calendar,
GitHub, the knowledge vault) need a way to reach the agent without putting domain logic in the agent
session service and without one deployable per capability at household scale. They also need
per-user credentials and, when they change something, the user's approval.

The Pi SDK runs a conversation as an in-process `AgentSession` object, not a process, and lets a host
add tools with an inline extension (`pi.registerTool()`). A first design drafted the gateway as a
stdio MCP child process like the browser-control server. That fails here: the child starts once,
before the conversation's owner is known, and cannot reach the chat page to ask for approval.

## Decision

1. **The gateway is an inline Pi extension inside the agent-session process.** A fresh one is built
   for each conversation and registers each configured tool as `gateway__<tool>`. The tool allowlist
   gains `gateway__*`. There is no gateway process.
2. **Hybrid routing.** Each tool is registered in `tools-gateway.config.yaml` as either an
   *in-process* handler (`<file>#<export>`) or an *http-service* backend (MCP over Streamable HTTP,
   default 30 s timeout). Use a standalone service when a capability has its own credential
   lifecycle, significant compute or memory, independent scaling, or complex state; otherwise an
   in-process module.
3. **Classification.** Every tool is `read-only` (runs at once) or `mutation-gated` (needs approval).
   A mutation-gated tool with no approval channel is refused.
4. **Approval is requested in the chat page**, not the extension popup. An `ApprovalBroker` holds the
   proposal; the page shows an approve/reject card; only the conversation's owner can decide
   (`POST /api/approvals`); rejection or a 5-minute timeout means the tool does not run and the
   agent is told not to retry.
5. **Credentials are per user and resolved inside the gateway.** The acting user is the session owner,
   read when the tool is called, never an agent argument ([ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md)
   tenancy rule). Credentials live in PostgreSQL ([ADR 002](/decisions/002-database-choice.md)),
   encrypted with AES-256-GCM using `CREDENTIAL_ENCRYPTION_KEY`, bound to the user and type so a
   copied row does not decrypt.
6. **Configuration is read when a conversation starts**, so a new tool needs no change to the agent
   session code and no hot-reload mechanism.

## Alternatives considered

- **Stdio MCP gateway child process** — rejected for the reasons above (no owner, no chat channel).
- **Standalone gateway microservice** — disproportionate operational weight for about six users;
  extraction stays possible because the core (registry and router) is transport-independent.
- **Reuse the extension popup for approvals** — it is tied to a paired browser tab; most gateway
  tools have none.
- **Plaintext or per-service credential files; an external vault now** — unacceptable, fragile, and
  overkill for a LAN-first deployment. The store interface allows a later vault.

## Consequences

- A faulty in-process tool runs inside the service process. Mitigation: handler errors become error
  results and calls are time-bounded; heavy or risky tools go to standalone services.
- Gateway tools exist only while the extension loads; an invalid configuration registers none and is
  logged, and chat and browser tools keep working.
- The MCP stdio server over the same core is kept as an optional adapter, not wired to the agent.
- Not decided here: the user-facing flow for connecting an account (OAuth, token entry), audit
  logging of gateway approvals, key rotation tooling, and any specific integration.

## Related

- [ADR 003](/decisions/003-browser-control-evolution.md) — same preference: embed rather than add a deployable at this scale
- [Architecture Overview](/architecture.md#tools-gateway) — where the gateway sits
- [Agent Session Service](/agent-session-service.md#tools-gateway) — how to register a tool and run it
