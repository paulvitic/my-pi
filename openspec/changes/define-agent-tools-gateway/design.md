# Design

## Context

See proposal.md — Why. The current state: `services/agent-session/` hosts one conversation (`SessionHost`) backed by one in-process Pi SDK `AgentSession` object (not a process per user). Browser-control tools reach it through the Pi MCP extension, which spawns connection-manager as a stdio child. The session is built by `createSessionFactory` in `agent.ts` with an inline `DefaultResourceLoader` (`extensionFactories`, `noExtensions`, `noSkills`, `noContextFiles`) and a tool allowlist (`tools: [BROWSER_TOOLS_PATTERN]`). The conversation owner (`host.ownerUserId`) is set when the first authenticated message arrives. The Pi SDK lets a host add tools in-process: an inline extension registers them with `pi.registerTool()` (see Pi `docs/sdk.md` and `docs/extensions.md`). ADR 003 prefers embedding over extra deployables at this scale. ADR 006 requires per-user scoping enforced inside services, never trusting agent-provided identifiers.

Constraints from project config:
- Architecture decisions live in `docs/decisions/` as ADRs. A new ADR will be needed for the gateway pattern decision.
- PostgreSQL per ADR 002 for operational data (credential store).
- No containerization or orchestration selected yet; deployment remains local/LAN-first.

## Goals / Non-Goals

**Goals:**
- Establish a gateway layer between the agent session and external tool providers.
- Support hybrid routing: in-process modules for lightweight tools, standalone HTTP services for heavy capabilities.
- Define the tool classification model (read-only vs mutation-gated) consistent with existing specs.
- Create a per-user credential storage interface scoped by the authenticated session owner.
- Enable progressive delivery: adding a tool needs no change to the agent session's session-building code.

**Non-Goals:**
- Implementing specific integrations (Gmail, Calendar, Drive, GitHub). Those are separate changes.
- Full credential key-management infrastructure (this change defines the interface; minimal implementation acceptable).
- Changing the agent isolation architecture or the browser-control MCP surface.
- Multi-tenant scaling or one-session-per-user hosting (the service still has one conversation; the gateway is per-conversation and so is ready for it).
- Hot reload within a running conversation (configuration is re-read when a new conversation starts).

## Decisions

### D1: Gateway is an inline Pi extension inside the agent-session process

**Choice**: The gateway is a function, `createGatewayExtension(options)`, that returns an inline Pi extension factory. It is passed in `extensionFactories` alongside the MCP extension and registers every configured tool with `pi.registerTool()`. A fresh extension is built for each conversation, so it closes over that conversation's state. Tools are named `gateway__<tool>`; the allowlist in `agent.ts` gains a matching `gateway__*` pattern. There is no gateway child process and no stdio hop.

**Alternatives considered:**
- *Stdio MCP child process (the first draft of this design)*: mirrors connection-manager but the child is started once, before the conversation owner is known, and cannot reach the chat page for approvals. It would need an env-var user hand-off and an HTTP callback to the service.
- *Standalone microservice*: deployment overhead disproportionate to 1–10 users.
- *Pi `customTools` option*: not used; extensions are the documented route for host-defined tools and give event hooks.

**Rationale**: The SDK runs the session in our process, so in-process tools are the shortest path and keep the user, the credential store and the approval channel one function call away. The extension is a thin adapter over a transport-independent core (registry + router), so it can be extracted later.

### D1b: The acting user is read at call time from the session owner

**Choice**: The extension receives a getter (`getUserId: () => string | null`) backed by `host.ownerUserId`. Each call builds its `ToolContext` from that value. The agent's arguments are never consulted for identity. With identity disabled the value is `null`, and tools that need credentials fail with a missing-credential error.

**Rationale**: The owner is only known after the first message, but a tool can only run after a message, so call-time resolution is always sufficient.

### D2: Hybrid routing model (in-process + HTTP)

**Choice**: Tools are registered with metadata indicating their backend type:
```typescript
type ToolBackend =
  | { type: 'in-process'; handler: string }            // "<file>#<export>"
  | { type: 'http-service'; url: string; timeoutMs?: number };
```
In-process tools execute directly. HTTP tools are proxied by the gateway's own MCP client over Streamable HTTP, so classification, credential injection and approval behave the same for both kinds.

**Rationale**: Lightweight tools (knowledge vault queries, OpenSpec artifact creation) need no external dependencies. Heavy tools (Google Workspace with OAuth refresh, GitHub with aggressive rate limits) warrant independent lifecycle and scaling. Decision framework: own credential lifecycle, significant compute/memory, independent scaling or complex state means a standalone service; otherwise in-process.

### D3: Credential store uses PostgreSQL with application-layer encryption

**Choice**: Credentials live in `user_credentials`, keyed by `(user_id, credential_type)`. Values are encrypted with AES-256-GCM before insertion, bound to the user and type as additional authenticated data. The key comes from `CREDENTIAL_ENCRYPTION_KEY` (32 bytes, base64 or hex). Implemented in tasks 5.1–5.3; migration is `migrations/002_user_credentials.sql`.

**Alternatives considered:** plaintext (unacceptable), external vault (overkill for local/LAN-first; the interface allows a later swap), per-service credential files (fragile, no audit trail).

### D4: Tool registration via declarative config file

**Choice**: `services/agent-session/tools-gateway.config.yaml` lists each tool's name, description, input schema, classification, backend and optional credential type. It is validated and loaded each time a conversation starts; an invalid file stops the gateway tools from loading and is reported (no partial registry). The JSON Schema in `inputSchema` becomes the tool's `parameters`; how it is converted to Pi's parameter type is settled by the spike in task 1.5.

**Alternatives considered:** programmatic-only registration (couples config to deployment), dynamic discovery from HTTP services (needs a registry and health checks; defer).

**Rationale**: The inventory is visible and auditable. Re-reading at conversation start gives "add a tool, start a new conversation" without a hot-reload mechanism.

### D5: Approval for mutation-gated tools is requested in the chat page

**Choice**: The service gets an `ApprovalBroker`. When a mutation-gated tool is called, its `execute` creates a proposal (id, tool, a human description built from the tool's template and arguments) and waits on the broker. The service emits an `approval-request` event on the existing SSE stream; the chat page shows an approve/reject card; the conversation owner answers through a new decision endpoint. Approval runs the tool. Rejection, or a timeout (default 5 minutes, per-tool override), returns a rejection result and the agent is told not to retry. Only the owner can decide; an unknown or already-decided id is rejected.

**Alternatives considered:** reuse the browser-extension popup (tied to the browser-control WebSocket and a paired tab, unavailable for non-browser tools); a Pi `ctx.ui` confirm (SDK sessions have no UI bound).

**Rationale**: The chat page is the one surface every tool shares. The semantics match `action-approval`: nothing runs before approval, and a rejection is final for that call.

### D6: Transports

**Choice**: Agent to gateway is an in-process call (D1). Gateway to standalone backends is Streamable HTTP (MCP spec). The MCP stdio server built in tasks 1.3 and 2.3 is kept as an optional adapter over the same core (for tests, tooling or another MCP client) and is not wired to the agent.

### Mapping to `action-approval` (task 6.1)

Kept from the browser-control flow: a proposal carries a correlation id, the action name, its parameters and a human-readable description; no action executes without an explicit accept; a rejection and an unanswered timeout both end in "did not run" outcomes the agent is told about. Different on purpose: the decision is made in the chat page, not the extension popup, because gateway tools have no bridged tab; the decision endpoint is owner-only. Not covered by this change: recording gateway approvals in the audit log that `action-audit-log` keeps for browser actions. The proposal id makes that a small follow-up (log proposal, decision and outcome under one id).

## Risks / Trade-offs

- **[Risk] A faulty tool affects the service process** (no child isolation) → Mitigation: every handler call is wrapped (errors become error results) and bounded by a timeout; heavy or risky tools belong in standalone services (D2).
- **[Risk] Credential encryption key leakage** → Mitigation: the key is read from the environment, never logged or put in errors. Runbook covers rotation. Later: OS keychain or external vault.
- **[Risk] Config drifts from reality** → Mitigation: validation at conversation start fails clearly; the startup probe reports unreachable backends.
- **[Risk] Pi extension API assumptions** (schema conversion, allowlist matching) → Mitigation: spike task 1.5 before building on them.
- **[Trade-off] Gateway tools are unavailable if the extension fails to load** → The agent stays usable for chat and browser tools; the failure is logged. Same posture as `TOOLS_UNAVAILABLE_WARNING`.
- **[Trade-off] No hot reload inside a conversation** → A new conversation picks up changes.

## Migration Plan

Net-new infrastructure with no existing users:

1. Add the extension behind `ENABLE_TOOLS_GATEWAY=true`.
2. Prove routing with the `echo` in-process tool and the HTTP mock backend.
3. Add approval and credential injection, each with tests.
4. Enable for UAT users when ready.
5. Extract a heavy tool into a standalone service when needed; the config makes that additive.

Rollback: unset the flag; the session returns to browser-control only. Stored credentials are unaffected.

## Open Questions

Resolved by spike 1.5 (`tests/tools-gateway-pi-spike.test.ts`, real SDK, no model call): `registerTool` takes the config's plain JSON Schema as `parameters` unchanged (Pi validates arguments against any JSON Schema, with coercion), a `tools: ['gateway__*']` allowlist admits `gateway__` tools and excludes other registered tools, and `execute` can wait for seconds (needed for approval). Deferred to later integration changes: Google OAuth flow, GitHub MCP choice, Neo4j connection use for vault queries. Relationship to `surface-browser-tools-availability`: independent; if that change lands first, gateway tools can report through the same availability status.
