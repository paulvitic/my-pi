# Proposal

## Why

The default agent currently has access only to browser-control tools via the connection-manager MCP surface. As requirements emerge — cloud productivity integration (Gmail, Drive, Calendar), GitHub repository access for OpenSpec workflows, knowledge vault queries, and other capabilities — the agent needs a progressive mechanism to acquire new tool surfaces without architectural rework. Without a gateway pattern, each new capability risks either polluting the agent session service with domain-specific logic or requiring N standalone services that create operational overhead disproportionate to current scale. This change establishes the **MCP Tools Gateway** as the foundation for progressive capability delivery.

## What Changes

- Introduce a **Tools Gateway** that sits between the agent session and external tool providers. It is thin and in-process: an inline Pi extension that registers in-process tools in each conversation's Pi session, one approval hook, and a credential resolver. Remote services use Pi's own MCP client; there is no gateway process, proxy or MCP server of our own.
- The agent gets in-process tools as `gateway__<tool>` and remote services as `mcp__<service>__<tool>` (Pi's MCP client), under one set of rules:
  - **In-process modules** for lightweight tools (no external dependencies, fast path)
  - **Standalone HTTP MCP services**, added through the `services:` config, for heavy capabilities (OAuth complexity, rate limits, independent scaling)
- Establish a **per-user credential store** pattern for secure token management (Google OAuth, GitHub PATs, etc.), scoped by authenticated userId and enforced inside the gateway.
- Define the **tool classification model** (read-only vs mutation-gated, approval flows) consistent with existing `agent-mcp-interface` and `browser-action-execution` specs.
- Create the structural foundation for future capability additions (Gmail/Drive/Calendar integration, GitHub MCP, knowledge vault queries) without implementing any specific integrations in this change.

### Non-Goals (Explicitly Out of Scope)

- Implementing specific tool integrations (Gmail, Calendar, Drive, GitHub). Those are separate changes that build on this gateway.
- Building the credential encryption/key-management system in depth (this change defines the interface and storage pattern; implementation may be minimal).
- Changing the isolation architecture (`noExtensions`, `noSkills`, `noContextFiles`) — the gateway respects these constraints.
- Modifying the connection-manager MCP surface or browser-control tools — they continue to work as-is.

## Capabilities

### New Capabilities

- `agent-tools-gateway`: The gateway architecture itself — how the agent session connects to it, how tools are registered and classified, how routing decisions are made (in-process vs standalone service), and how progressive delivery works when new capabilities emerge.

### Modified Capabilities

None. This change adds new infrastructure; it does not modify existing requirement-level behavior in `agent-session-runtime`, `agent-mcp-interface`, or other specs. The existing browser-control flow continues unchanged. Future changes that add specific integrations through the gateway will create new capability specs or modify `agent-session-runtime` if needed.

## Impact

- **Code**: New directory `services/agent-session/src/tools-gateway/` containing the registry, the Pi extension (in-process tools and the approval hook), an `ApprovalBroker`, and the credential store. `agent.ts` accepts per-conversation session extras (extensions, MCP servers, allowlist patterns) and supports HTTP MCP servers; the server and chat page gain approval events and a decision endpoint.
- **Relation to other changes**: independent of `surface-browser-tools-availability` (that change can later report gateway tool availability through the same status).
- **Architecture Docs**: `docs/architecture.md` should be updated to describe the gateway layer between agent and tools. A new ADR documents the gateway decision: in-process Pi extension, hybrid routing, credential storage.
- **No Breaking Changes**: Existing browser-control tools and connection-manager integration remain untouched. The gateway is additive infrastructure.
- **Dependencies**: May require new packages for HTTP MCP server/client implementations (e.g., `@modelcontextprotocol/sdk` streamable HTTP transport support). Credential storage will use PostgreSQL per ADR 002.
- **Testing Strategy**: Gateway itself can be tested with mock tool providers. Future integration changes (Gmail, GitHub) will add end-to-end tests against real APIs.

## Related Architecture Decisions

This proposal builds on:
- **ADR 003** (browser control evolution): Established embedding over extra deployables at this scale. The gateway follows it by running in the agent-session process.
- **ADR 006** (identity, tenancy, browser control sessions): Per-user scoping principle applies directly — credential store and tool access must be user-scoped, enforced inside the gateway.
- **ADR 002** (database choice): PostgreSQL for operational data (credential store), Neo4j for knowledge graph (future capability).