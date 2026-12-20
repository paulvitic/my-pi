# Design

## Context

See proposal.md — Why. The current state: `services/agent-session/` hosts one conversation (`SessionHost`) backed by one in-process Pi SDK `AgentSession` object (not a process per user). Browser-control tools reach it through the Pi MCP extension, which spawns connection-manager as a stdio child. The same extension can also reach remote MCP servers over Streamable HTTP with headers, and Pi's `tool_call` hook can hold or block any tool call. The session is built by `createSessionFactory` in `agent.ts` with an inline `DefaultResourceLoader` (`extensionFactories`, `noExtensions`, `noSkills`, `noContextFiles`) and a tool allowlist (`tools: [BROWSER_TOOLS_PATTERN]`). The conversation owner (`host.ownerUserId`) is set when the first authenticated message arrives. The Pi SDK lets a host add tools in-process: an inline extension registers them with `pi.registerTool()` (see Pi `docs/sdk.md` and `docs/extensions.md`). ADR 003 prefers embedding over extra deployables at this scale. ADR 006 requires per-user scoping enforced inside services, never trusting agent-provided identifiers.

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

### D0: There is no separate gateway layer (rework)

The first version of this design (and its first implementation) proxied standalone services through the gateway's own MCP client and added an MCP stdio server. A spike (`tests/pi-mcp-hook-spike.test.ts`, real SDK, scripted model, mock HTTP backend) showed Pi already does both jobs: its MCP client reaches a remote HTTP server and sends a per-session bearer header, and one `tool_call` hook can hold any tool (MCP tools included) for a decision and block it. What remains is thin and in-process: an in-process tool registry, one approval hook, and a credential resolver. The code keeps the name "tools gateway", but it is not a layer between the agent and its tools.

### D1: Gateway is an inline Pi extension inside the agent-session process

**Choice**: `createGatewayExtras()` returns, per conversation, the extras for that session: (a) an inline extension that registers each in-process tool as `gateway__<tool>` with `pi.registerTool()` and installs the approval hook, (b) the remote services as Pi MCP server definitions, (c) the tool-name patterns the allowlist must admit (`gateway__*`, `mcp__<service>__*`). `agent.ts` accepts these through one `sessionExtras` callback invoked when each conversation's session is built. There is no gateway process and no gateway MCP server.

**Alternatives considered:** a stdio MCP child (no owner, no chat channel); a gateway-owned HTTP proxy (duplicates Pi's MCP client); a standalone microservice (operational weight).

### D1b: The acting user is read from the session owner

In-process tools read `host.ownerUserId` through a getter when called. Remote-service credentials are resolved when the conversation's session is built, for the owner known then. Consequence: a service that needs a credential is available only when the owner is known at conversation start (after "New chat", not for the very first conversation after a service start, because that session is created before anyone signs in). Such a service is left out of that conversation and the console says why. Lazy session creation would lift this and is a follow-up. Tokens are not refreshed within a conversation.

### D2: Two kinds of tool, one set of rules

- **In-process tools**: `handler: <file>#<export>` in config; run in the service process with `(params, context)`.
- **Remote services**: `services:` entries `{ name, url, credentialType?, timeoutMs? }`, reached by Pi's MCP client (Streamable HTTP; `timeoutMs` becomes the client's request timeout, default 30 s) and named `mcp__<name>__<tool>`. Use a standalone service when a capability has its own credential lifecycle, significant compute or memory, independent scaling or complex state; otherwise in-process.

### D3: Credential store uses PostgreSQL with application-layer encryption

Unchanged: `user_credentials` keyed by `(user_id, credential_type)`, AES-256-GCM bound to user and type as additional authenticated data, key from `CREDENTIAL_ENCRYPTION_KEY` (migration `002_user_credentials.sql`). The credential goes to in-process tools in `context.credentials` and to a service as an `Authorization: Bearer` header.

### D4: Tool registration via declarative config file

`services/agent-session/tools-gateway.config.yaml` has `tools:` (in-process) and `services:` (remote). It is validated and read when a conversation starts; an invalid file registers nothing and is reported. For `tools`, `inputSchema` is used as the tool's `parameters` unchanged (spike 1.5).

### D5: Approval is one `tool_call` hook, in the chat page

**Choice**: Classification is `read-only` or `mutation-gated`. In-process tools declare it. For a remote service, every tool is **mutation-gated unless listed in the service's `readOnlyTools`** (fail closed), with optional per-tool `approval` wording. One `tool_call` hook holds a gated call, asks the `ApprovalBroker`, and blocks the call with a plain reason on reject, timeout or cancel. The service emits `approval-request` over SSE; the chat page shows an approve/reject card; only the conversation's owner can answer (`POST /api/approvals`); default timeout 5 minutes. The hook, not the tool, owns approval, so in-process and remote tools behave identically. Nothing runs before approval.

**Alternatives considered:** approval inside a gateway router (only reaches tools the gateway proxies); the extension popup (tied to a paired tab); Pi `ctx.ui` (no UI bound in SDK sessions).

### Mapping to `action-approval`

Kept from the browser-control flow: a proposal carries an id, the action name, its parameters and a human description; nothing executes without an explicit accept; rejection and timeout both end in "did not run" outcomes the agent is told about. Different on purpose: the decision is made in the chat page and only by the owner. Not covered: recording these approvals in the audit log (the proposal id makes that a small follow-up).

## Risks / Trade-offs

- **[Risk] A faulty in-process tool runs inside the service process** → handler errors become error results and calls are time-bounded; heavy or risky tools belong in standalone services.
- **[Risk] A remote tool missing from `readOnlyTools` asks for approval needlessly** → that is the safe direction; list read-only tools explicitly.
- **[Risk] Credential key leakage** → read from the environment, never logged; the runbook documents rotation by re-connecting accounts.
- **[Risk] Bearer token fixed per conversation** → documented limitation (D1b); lazy session creation is the follow-up.
- **[Trade-off] No hot reload inside a conversation** → a new conversation picks up config changes.

## Migration Plan

Net-new, behind `ENABLE_TOOLS_GATEWAY=true`. Rollback: unset the flag. The rework replaces the first implementation's proxy and MCP server; nothing outside this change used them.

## Open Questions

Resolved by spikes: JSON Schema is accepted as tool parameters and `gateway__*` matches the allowlist (1.5); Pi MCP carries a per-session bearer header to an HTTP service, and a `tool_call` hook can hold and block MCP tools (`tests/pi-mcp-hook-spike.test.ts`). Deferred: user-facing flow to connect accounts, audit logging of approvals, lazy session creation, specific integrations.
