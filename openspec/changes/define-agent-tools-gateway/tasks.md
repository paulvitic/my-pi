# Tasks

## 1. Gateway Module Structure and MCP Server Setup

- [x] 1.1 Create `services/agent-session/src/tools-gateway/` directory with module structure: `index.ts`, `types.ts`, `registry.ts`, `router.ts`, `credential-store.ts`. Verify files compile with `pnpm typecheck`.
- [x] 1.2 Define TypeScript interfaces in `types.ts`: `ToolRegistration`, `ToolBackend` (in-process vs http-service union type), `ToolClassification` (read-only vs mutation-gated), `CredentialType` enum. Verify types are exported and usable.
- [x] 1.3 Implement MCP server initialization using `@modelcontextprotocol/sdk` stdio transport in `index.ts`. Export a factory function that creates the gateway server instance. Verify the server starts and responds to tool listing requests (write a smoke test).

## 2. Tool Registry and Config Loading

- [ ] 2.1 Create `tools-gateway.config.yaml` at repo root or `services/agent-session/` with initial structure: empty tools array plus metadata comment block explaining the format. Validate YAML parses correctly.
- [ ] 2.2 Implement config loader in `registry.ts` that reads the YAML file, validates each tool entry against the `ToolRegistration` interface, and returns a typed registry map. Add error handling for invalid configs (missing fields, bad URLs). Write unit tests covering valid config, missing handler, and unreachable service URL cases.
- [ ] 2.3 Wire config loading into gateway startup so tools appear in the MCP tool list after registration. Write integration test that spawns the gateway, queries its tool list, and verifies expected tools are present.

## 3. In-Process Tool Handler Infrastructure

- [ ] 3.1 Define `ToolHandler` type signature in `types.ts`: async function accepting `(params: Record<string, unknown>, context: ToolContext)` where `ToolContext` includes `{ userId, credentials }`. Document the contract.
- [ ] 3.2 Implement handler resolution logic in `router.ts` that maps in-process tool registrations to their handler functions via dynamic import or module reference. Verify handlers can be invoked with mock params and return results.
- [ ] 3.3 Create one proof-of-concept in-process tool module: `modules/echo-tool.ts` that accepts a message parameter and returns it echoed back with metadata. Register it in config and verify it appears in agent's tool list and executes correctly end-to-end.

## 4. HTTP Service Proxy Implementation

- [ ] 4.1 Add HTTP client dependency (e.g., `undici` or native `fetch`) to `services/agent-session/package.json`. Install and verify import works.
- [ ] 4.2 Implement HTTP proxy function in `router.ts` that forwards MCP tool invocations to standalone service endpoints using Streamable HTTP transport or JSON-RPC. Handle connection errors, timeouts (default 30s), and upstream error responses. Write unit tests with mocked HTTP server.
- [ ] 4.3 Create a minimal mock MCP server for testing: simple Node.js script that exposes one read-only tool (`mock_search`) returning canned results. Place in `tests/helpers/mock-mcp-server.ts`. Verify the gateway can proxy calls to it successfully.

## 5. Per-User Credential Store

- [ ] 5.1 Design PostgreSQL schema for `user_credentials` table per design D3: `(user_id, credential_type)` composite primary key, encrypted value columns, timestamps. Create migration file. Apply migration to local dev database and verify table exists.
- [ ] 5.2 Implement encryption/decryption utilities in `credential-store.ts` using AES-256-GCM. Key loaded from `CREDENTIAL_ENCRYPTION_KEY` environment variable. Add validation that key is present and correctly sized (32 bytes). Write unit tests for encrypt→decrypt round-trip and tamper detection.
- [ ] 5.3 Implement credential store interface with methods: `storeCredential(userId, type, plaintextValue)`, `getCredential(userId, type): Promise<string | null>`, `deleteCredential(userId, type)`. Back with PostgreSQL. Write integration tests verifying storage, retrieval, and user isolation (User A cannot access User B's credentials).
- [ ] 5.4 Wire credential injection into router so HTTP service tools receive credentials from the store based on session's authenticated userId. Pass credentials through `ToolContext`. Write test that verifies credential appears in outbound request headers/body.

## 6. Approval Flow Integration for Mutation-Gated Tools

- [ ] 6.1 Review existing `action-approval` capability spec and browser-control approval implementation to understand the proposal/approval pattern. Document key integration points in design notes.
- [ ] 6.2 Extend gateway registry to support approval metadata for mutation-gated tools: description template, timeout duration, UI presentation hints. Update config schema and validation.
- [ ] 6.3 Implement approval request creation in router: when a mutation-gated tool is invoked, create a proposal record instead of executing immediately. Send proposal to frontend via existing event channel (SSE or WebSocket). Wait for user decision with configurable timeout.
- [ ] 6.4 Add approval status polling/callback mechanism so the gateway knows when a user has approved/rejected. Execute the tool only on approval; return rejection outcome otherwise. Write integration test simulating approve and reject flows.

## 7. Agent Session Integration and Feature Flag

- [ ] 7.1 Modify `agent-session/index.ts` to optionally initialize and connect to the tools gateway at startup. Gate behind feature flag `ENABLE_TOOLS_GATEWAY=true`. When enabled, add gateway's MCP server definition to `AgentOptions.mcpServers`.
- [ ] 7.2 Update agent session startup logging to indicate whether gateway is active and which tools are available. Match existing pattern for browser-control tool availability reporting.
- [ ] 7.3 Verify that disabling the feature flag restores previous behavior exactly (browser-control only, no gateway tools). Run existing test suite to confirm no regressions.

## 8. Documentation and ADR

- [ ] 8.1 Draft new ADR documenting the gateway architecture decision: hybrid routing model, in-process vs standalone criteria, credential storage approach. Follow existing ADR format in `docs/decisions/`. Number it appropriately (next sequential number).
- [ ] 8.2 Update `docs/architecture.md` to include a section describing the tools gateway layer between agent and external providers. Include diagram showing the routing flow. Reference the new ADR.
- [ ] 8.3 Create runbook section in `docs/` (or extend existing agent-session runbook) covering: how to register a new tool, how to configure service URLs, how to rotate encryption keys, troubleshooting common errors. Use okf-knowledge skill per project config.

## 9. End-to-End Validation with Mock Backend

- [ ] 9.1 Wire up the mock MCP server from task 4.3 as a real HTTP backend for one test tool (`mock_search`). Configure it in `tools-gateway.config.yaml` pointing to localhost port.
- [ ] 9.2 Start agent session with gateway enabled, send a chat message asking the agent to use `mock_search`, verify the full flow works: agent invokes tool → gateway routes to mock backend → result returned to agent → agent responds to user. Document observation in PR description.
- [ ] 9.3 Test error handling: stop the mock backend mid-conversation, invoke the tool again, verify gateway returns graceful error and agent can continue chatting. Restart backend, verify recovery.

## Workflow follow-up

- After implementation, review whether any in-process tools should be extracted to standalone services based on complexity or scaling needs.
- At archive time, update `docs/architecture.md` via okf-knowledge skill if the shipped result differs materially from this design.
- Consider adding health-check endpoint to gateway in future change (not required for v1).