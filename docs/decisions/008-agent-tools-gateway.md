---
type: Reference
title: "ADR 008: Agent Tools Gateway"
tags: [my-pi]
status: stable
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-20T17:04:26Z }
sources:
  - id: change-design
    resource: ../../openspec/changes/define-agent-tools-gateway/design.md
    title: define-agent-tools-gateway design (D1-D6)
  - id: change-spec
    resource: ../../openspec/changes/define-agent-tools-gateway/specs/agent-tools-gateway/spec.md
    title: agent-tools-gateway spec delta
  - id: gateway-code
    resource: ../../services/agent-session/src/tools-gateway/gateway-extension.ts
    title: Per-conversation session extras (shipped code)
  - id: spike
    resource: ../../tests/pi-mcp-hook-spike.test.ts
    title: Spike - Pi MCP over HTTP with a bearer header, and a tool_call hook that gates MCP tools
---

# ADR 008: Agent Tools Gateway

## Status

✅ Built and archived (`define-agent-tools-gateway`, 2026-12-20), behind `ENABLE_TOOLS_GATEWAY=true`
(off by default). No real integration (Gmail, Calendar, GitHub, knowledge vault) uses it yet, and it
has been exercised end to end only with a scripted model; a run with a real model is still to be done.
Not human-verified yet.

## Context

The agent has only the browser-control tools. Planned capabilities (cloud mail, drive and calendar,
GitHub, the knowledge vault) need a way to reach the agent without putting domain logic in the agent
session service and without one deployable per capability at household scale. They also need
per-user credentials and, when they change something, the user's approval.

The Pi SDK runs a conversation as an in-process `AgentSession` object, not a process. A host adds
tools with an inline extension (`pi.registerTool()`), connects MCP servers (stdio or Streamable
HTTP, with headers) through Pi's own MCP client, and can hold or block any tool call with a
`tool_call` hook.

Two earlier drafts were dropped. A stdio MCP gateway child could not know the conversation's owner
or reach the chat page. A gateway with its own HTTP proxy and MCP server duplicated what Pi's MCP
client already does; a spike showed Pi's client carries a per-session bearer header and the hook
can gate MCP tools.

## Decision

There is **no separate gateway layer**. The "tools gateway" is a thin, in-process piece:

1. **In-process tools** are listed in `tools-gateway.config.yaml` (`handler: <file>#<export>`) and
   registered with Pi as `gateway__<tool>` for each conversation.
2. **Remote services** are listed under `services:` and handed to Pi's MCP client over Streamable
   HTTP (default 30 s timeout), appearing as `mcp__<service>__<tool>`. Use a standalone service when
   a capability has its own credential lifecycle, significant compute or memory, independent scaling
   or complex state; otherwise an in-process tool.
3. **Approval is one `tool_call` hook.** In-process tools declare `read-only` or `mutation-gated`;
   every tool of a remote service is mutation-gated unless listed in its `readOnlyTools` (fail
   closed). A gated call waits for the conversation owner in the chat page: an `ApprovalBroker`, an
   `approval-request` SSE event, an approve/reject card, and an owner-only `POST /api/approvals`.
   Reject, a 5-minute timeout or cancellation block the call and tell the agent not to retry.
4. **Credentials are per user and resolved by the service.** The user is the session owner, never an
   agent argument ([ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md) tenancy
   rule). They live in PostgreSQL ([ADR 002](/decisions/002-database-choice.md)), AES-256-GCM
   encrypted with `CREDENTIAL_ENCRYPTION_KEY`, bound to user and type. In-process tools receive the
   credential in their context at call time; a remote service receives it as a bearer header when the
   conversation's session is built.
5. **Configuration is read when a conversation starts**, so a new tool needs no change to the
   session-building code and no hot reload. Everything is behind `ENABLE_TOOLS_GATEWAY=true`.

## Alternatives considered

- **Stdio MCP gateway child process** — no owner known at start, no chat channel for approvals.
- **A gateway with its own HTTP proxy and MCP server** — duplicates Pi's MCP client for no gain.
- **Standalone gateway microservice** — disproportionate for about six users.
- **Reuse the extension popup for approvals** — tied to a paired browser tab.
- **Plaintext or per-service credential files; an external vault now** — unacceptable, fragile, and
  overkill for a LAN-first deployment. The store interface allows a later vault.

## Consequences

- A faulty in-process tool runs inside the service process. Mitigation: handler errors become error
  results; heavy or risky tools go to standalone services.
- A remote service's bearer token is fixed for the conversation (no refresh inside it), and a service
  that needs a credential is available only when the owner is known when the conversation starts
  (after "New chat", not for the first conversation after a service start). Lazy session creation
  would lift this.
- Invalid configuration adds no gateway tools and is logged; chat and browser tools keep working.
- Not decided here: the user-facing flow for connecting an account, audit logging of gateway
  approvals, key rotation tooling, and any specific integration.

## Related

- [ADR 003](/decisions/003-browser-control-evolution.md) — same preference: embed rather than add a deployable at this scale
- [Architecture Overview](/architecture.md#tools-gateway) — where the gateway sits
- [Agent Session Service](/agent-session-service.md#tools-gateway) — how to register a tool and run it
