# Design

## Context

See proposal.md — Why. The current state: `services/agent-session/` hosts one isolated Pi SDK conversation per user, with browser-control tools exposed via the connection-manager MCP surface (stdio transport). The agent session spawns or connects to MCP servers listed in `AgentOptions.mcpServers`. Existing isolation constraints (`noExtensions`, `noSkills`, `noContextFiles`) must be preserved. ADR 003 established that embedding MCP surfaces inside existing services is preferred over standalone proxies when the service has few consumers and low operational weight. ADR 006 requires per-user credential scoping enforced inside services, never trusting agent-provided identifiers.

Constraints from project config:
- Architecture decisions live in `docs/decisions/` as ADRs. A new ADR will be needed for the gateway pattern decision.
- PostgreSQL per ADR 002 for operational data (credential store).
- No containerization or orchestration selected yet; deployment remains local/LAN-first.

## Goals / Non-Goals

**Goals:**
- Establish a gateway layer that sits between the agent session and external tool providers.
- Support hybrid routing: in-process modules for lightweight tools, standalone HTTP services for heavy capabilities.
- Define the tool classification model (read-only vs mutation-gated) consistent with existing specs.
- Create a per-user credential storage interface scoped by authenticated userId.
- Enable progressive delivery: adding new tools should not require changes to the agent session service.

**Non-Goals:**
- Implementing specific integrations (Gmail, Calendar, Drive, GitHub). Those are separate changes.
- Building full credential encryption/key-management infrastructure (this change defines the interface; minimal implementation acceptable).
- Changing the agent isolation architecture or browser-control MCP surface.
- Multi-tenant scaling or horizontal sharding of the gateway (single-instance is fine initially).
- Hot-reload of gateway configuration without restart (nice-to-have, not required for v1).

## Decisions

### D1: Gateway Lives Inside Agent Session Service (In-Process Module)

**Choice**: The tools gateway runs as an in-process module within `services/agent-session/`, not as a separate deployable service. It exposes an MCP server over stdio that the agent connects to, similar to how connection-manager works today.

**Alternatives considered:**
- *Standalone microservice*: Cleaner separation but adds deployment complexity disproportionate to current scale (1-10 users). Operational overhead of N services vs 1.
- *Child process spawned by agent session*: Middle ground — still one deployment artifact but isolated failure domain. Adds IPC complexity without clear benefit at this stage.

**Rationale**: This follows ADR 003's reasoning: "a 780-line service with one consumer does not justify a second deployable." The gateway will start small (<500 lines estimated), serve one primary consumer (agent session), and can be extracted later if multiple consumers emerge or operational demands justify it. In-process execution also means zero network latency for in-process tool modules and simpler credential management (direct database access).

### D2: Hybrid Routing Model (In-Process + HTTP)

**Choice**: Tools are registered with metadata indicating their backend type:
```typescript
type ToolBackend = 
  | { type: 'in-process'; handler: ToolHandler }
  | { type: 'http-service'; url: string; auth?: CredentialType };
```

In-process tools execute directly. HTTP tools are proxied via MCP Streamable HTTP transport or a simple JSON-RPC contract.

**Rationale**: Lightweight tools (knowledge vault queries, OpenSpec artifact creation) don't need external dependencies and benefit from fast local execution. Heavy tools (Google Workspace with OAuth refresh, GitHub with aggressive rate limits) warrant independent lifecycle, caching, and scaling. The decision framework from our exploration applies:
- Own credential lifecycle? → Standalone service
- Significant compute/memory? → Standalone service  
- Independent scaling needs? → Standalone service
- Complex state management? → Standalone service
- All no? → In-process module

### D3: Credential Store Uses PostgreSQL with Application-Layer Encryption

**Choice**: Credentials stored in a `user_credentials` table keyed by `(userId, credentialType)`. Values encrypted at application layer using AES-256-GCM before insertion. Encryption key managed via environment variable (`CREDENTIAL_ENCRYPTION_KEY`) for v1.

**Schema sketch:**
```sql
CREATE TABLE user_credentials (
  user_id UUID NOT NULL REFERENCES users(id),
  credential_type VARCHAR(50) NOT NULL, -- 'google_oauth', 'github_pat', etc.
  encrypted_value BYTEA NOT NULL,
  iv BYTEA NOT NULL,
  auth_tag BYTEA NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  PRIMARY KEY (user_id, credential_type)
);
```

**Alternatives considered:**
- *Plaintext storage*: Unacceptable per security requirements.
- *External vault (HashiCorp Vault, AWS Secrets Manager)*: Overkill for current deployment model (local/LAN-first). Can adopt later without changing the interface.
- *Per-service credential files*: Fragile, hard to rotate, no audit trail.

**Rationale**: PostgreSQL is already part of the stack (ADR 002). Application-layer encryption keeps keys under our control and avoids external dependencies. The interface abstracts storage details, so migrating to a dedicated vault later requires only swapping the implementation, not callers.

### D4: Tool Registration via Declarative Config File

**Choice**: Tools registered through a YAML/JSON config file (`tools-gateway.config.yaml`) that lists each tool's name, classification (read-only/mutation-gated), backend type, and handler reference or service URL. Gateway loads this at startup.

**Example:**
```yaml
tools:
  - name: knowledge_vault_query
    classification: read-only
    backend: in-process
    handler: ./modules/knowledge-vault.ts#queryVault
    
  - name: gmail_search
    classification: read-only
    backend: http-service
    url: http://localhost:3001/mcp
    credential_type: google_oauth
    
  - name: github_create_branch
    classification: mutation-gated
    backend: http-service
    url: http://localhost:3002/mcp
    credential_type: github_pat
```

**Alternatives considered:**
- *Programmatic registration (code only)*: More flexible but couples configuration to deployment; harder for non-developers to understand what tools exist.
- *Dynamic discovery from HTTP services*: Elegant but adds complexity (service registry, health checks). Defer until multiple services are live.

**Rationale**: Config file makes the tool inventory visible and auditable. Developers edit code for in-process handlers; ops edits config for service URLs. Separation of concerns without introducing runtime configuration infrastructure.

### D5: Approval Flow Reuses Existing Extension Popup Pattern

**Choice**: Mutation-gated tools use the same proposal/approval mechanism as browser-control mutations: create a proposal record, send it to the frontend (chat UI or extension popup), wait for user decision, proceed only on approval. Timeout defaults to 5 minutes.

**Rationale**: Consistency with existing UX reduces cognitive load. Users already understand "approve this action" semantics from browser control. Implementation can reuse or adapt the `action-approval` capability patterns.

### D6: Transport Protocol — Stdio for Gateway, Streamable HTTP for Backend Services

**Choice**: 
- Agent ↔ Gateway: **stdio transport** (same as connection-manager today)
- Gateway ↔ Standalone backend services: **Streamable HTTP transport** (MCP spec-compliant)

**Rationale**: Stdio is proven, simple, and works well for parent-child process communication within one deployment. Streamable HTTP is the future direction per MCP spec and enables independent service lifecycles. Using both leverages each transport's strengths.

## Risks / Trade-offs

- **[Risk] Gateway becomes monolithic bottleneck** → Mitigation: Keep in-process modules thin; extract to standalone services early if any module grows beyond ~300 lines or needs independent scaling. Config-driven registration makes extraction additive.
  
- **[Risk] Credential encryption key leakage** → Mitigation: Key stored in environment variable, never logged or exposed in errors. Rotate periodically via admin command. Document key management runbook. For production, consider migrating to OS-level keychain or external vault.

- **[Risk] Config file drifts from actual tool availability** → Mitigation: Gateway validates config at startup and fails fast if handlers/URLs are invalid. Add health-check endpoint that reports registered tools and their status.

- **[Trade-off] Single point of failure** → Acceptable tradeoff: If gateway crashes, agent loses all tools but remains functional for chat-only mode. This matches current behavior when connection-manager is unavailable (`TOOLS_UNAVAILABLE_WARNING`). Recovery is automatic on restart.

- **[Trade-off] No hot-reload in v1** → Deferrable: Requires restart to add/remove tools. Acceptable for initial implementation; can add file-watcher or SIGHUP handler later without changing the spec.

## Migration Plan

This is net-new infrastructure with no existing users, so migration is straightforward:

1. **Deploy gateway alongside agent session**: Add gateway initialization to `agent-session/index.ts`. Gate behind feature flag initially (`ENABLE_TOOLS_GATEWAY=true`).
2. **Register initial in-process tool(s)**: Start with one simple tool (e.g., "collect user feedback" that logs to database) to validate the routing pattern end-to-end.
3. **Test with mock HTTP backend**: Create a dummy MCP server that echoes requests back, verify HTTP routing works before wiring real services.
4. **Enable for UAT users**: Once validated, flip feature flag for beta/UAT cohort.
5. **Extract to standalone service if needed**: Monitor operational metrics. If gateway process exceeds memory/CPU budgets or multiple consumers emerge, extract to separate deployable. Config-driven design makes this additive.

Rollback strategy: Disable feature flag; agent session falls back to no-gateway mode (browser-control only). No data loss since credentials are stored independently.

## Open Questions

None requiring resolution now. Future questions deferrable until specific integrations are implemented:
- Exact OAuth flow details for Google Workspace (will depend on whether we use official APIs or leverage existing MCP servers like in pi setup).
- GitHub MCP implementation choice (build custom vs adopt existing open-source server).
- Whether knowledge vault queries need Neo4j connection pooling or can use single connection initially.