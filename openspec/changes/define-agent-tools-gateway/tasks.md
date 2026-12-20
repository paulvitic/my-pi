# Tasks

## 1. Gateway Module Structure and MCP Server Setup

- [x] 1.1 Create `services/agent-session/src/tools-gateway/` directory with module structure: `index.ts`, `types.ts`, `registry.ts`, `router.ts`, `credential-store.ts`. Verify files compile with `pnpm typecheck`.
- [x] 1.2 Define TypeScript interfaces in `types.ts`: `ToolRegistration`, `ToolBackend` (in-process vs http-service union type), `ToolClassification` (read-only vs mutation-gated), `CredentialType` enum. Verify types are exported and usable.
- [x] 1.3 _(superseded by 10.1: removed)_ Implement MCP server initialization using `@modelcontextprotocol/sdk` stdio transport in `index.ts`. Export a factory function that creates the gateway server instance. Verify the server starts and responds to tool listing requests (write a smoke test).

- [x] 1.4 _(superseded by 10.1: removed)_ Make the gateway core transport-independent: expose a `createGatewayCore({ registry, router options })` used by both the MCP adapter (`index.ts`) and the extension adapter (task 7.1). Keep the existing tests passing.
- [x] 1.5 Spike (design D1/D4): in a throwaway test, build a session with an inline extension that calls `pi.registerTool()` using a JSON Schema from the config, and confirm (a) the schema is accepted and shown to the model, (b) a tool named `gateway__x` passes the `tools` allowlist with a `gateway__*` pattern, (c) `execute` can await a promise for several seconds. Record the findings in design.md Open Questions; if any fail, pause and revise the design.

## 2. Tool Registry and Config Loading

- [x] 2.1 Create `tools-gateway.config.yaml` at repo root or `services/agent-session/` with initial structure: empty tools array plus metadata comment block explaining the format. Validate YAML parses correctly.
- [x] 2.2 Implement config loader in `registry.ts` that reads the YAML file, validates each tool entry against the `ToolRegistration` interface, and returns a typed registry map. Add error handling for invalid configs (missing fields, bad URLs). Write unit tests covering valid config, missing handler, and unreachable service URL cases.
- [x] 2.3 _(reworked in 10.2)_ Wire config loading into gateway startup so tools appear in the MCP tool list after registration. Write integration test that spawns the gateway, queries its tool list, and verifies expected tools are present.

## 3. In-Process Tool Handler Infrastructure

- [x] 3.1 Define `ToolHandler` type signature in `types.ts`: async function accepting `(params: Record<string, unknown>, context: ToolContext)` where `ToolContext` includes `{ userId, credentials }`. Document the contract.
- [x] 3.2 Implement handler resolution logic in `router.ts` that maps in-process tool registrations to their handler functions via dynamic import or module reference. Verify handlers can be invoked with mock params and return results.
- [x] 3.3 Create one proof-of-concept in-process tool module: `modules/echo-tool.ts` that accepts a message parameter and returns it echoed back with metadata. Register it in config and verify it appears in agent's tool list and executes correctly end-to-end.

## 4. HTTP Service Proxy Implementation

- [x] 4.1 _(superseded by 10.1: removed)_ Add HTTP client dependency (e.g., `undici` or native `fetch`) to `services/agent-session/package.json`. Install and verify import works.
- [x] 4.2 _(superseded by 10.1: replaced by Pi's MCP client, see 10.3)_ Implement HTTP proxy function in `router.ts` that forwards MCP tool invocations to standalone service endpoints using Streamable HTTP transport or JSON-RPC. Handle connection errors, timeouts (default 30s), and upstream error responses. Write unit tests with mocked HTTP server.
- [x] 4.3 Create a minimal mock MCP server for testing: simple Node.js script that exposes one read-only tool (`mock_search`) returning canned results. Place in `tests/helpers/mock-mcp-server.ts`. Verify the gateway can proxy calls to it successfully.

## 5. Per-User Credential Store

- [x] 5.1 Design PostgreSQL schema for `user_credentials` table per design D3: `(user_id, credential_type)` composite primary key, encrypted value columns, timestamps. Create migration file. Apply migration to local dev database and verify table exists.
- [x] 5.2 Implement encryption/decryption utilities in `credential-store.ts` using AES-256-GCM. Key loaded from `CREDENTIAL_ENCRYPTION_KEY` environment variable. Add validation that key is present and correctly sized (32 bytes). Write unit tests for encrypt→decrypt round-trip and tamper detection.
- [x] 5.3 Implement credential store interface with methods: `storeCredential(userId, type, plaintextValue)`, `getCredential(userId, type): Promise<string | null>`, `deleteCredential(userId, type)`. Back with PostgreSQL. Write integration tests verifying storage, retrieval, and user isolation (User A cannot access User B's credentials).
- [x] 5.4 Wire credential injection into the router: `contextFor` resolves the credential for the tool's `credentialType` from the store using the userId returned by the session-owner getter (design D1b), puts it in `ToolContext`, and HTTP calls send it as an `Authorization: Bearer` header. Missing credential returns an error result without calling the backend. Tests: credential appears in outbound headers; missing credential blocks; user B cannot use user A's credential.

## 6. Approval Flow for Mutation-Gated Tools

- [x] 6.1 Review the `action-approval` spec and the browser-control approval path for semantics to keep (nothing runs before approval; a rejection is final). Record the mapping in a short note in design.md.
- [x] 6.2 Extend the registry for approval metadata on mutation-gated tools: description template, timeout (default 5 minutes), presentation hints. Update validation and tests.
- [x] 6.3 Implement `ApprovalBroker` in the service: create a proposal, wait for a decision with timeout, resolve approve/reject/timeout, refuse unknown or already decided ids. Unit-test all outcomes.
- [x] 6.4 Surface proposals to the user: add an `approval-request` service event (and a matching resolved event) on the SSE stream, and an owner-only decision endpoint on the HTTP server (unauthenticated and non-owner callers refused). Add server tests.
- [x] 6.5 Show an approve/reject card in the chat page and send the decision. Add or extend a UI test.
- [x] 6.6 _(reworked in 10.4: now a `tool_call` hook)_ In the router/extension, make mutation-gated tools wait on the broker and run only on approval; rejection and timeout return a result telling the agent not to retry. Integration tests for approve, reject and timeout.

## 7. Agent Session Integration and Feature Flag

- [x] 7.1 _(reworked in 10.2)_ Implement `createGatewayExtension` (design D1): an inline extension factory that loads the registry when the conversation starts and registers each tool as `gateway__<tool>` with `pi.registerTool()`, calling the core router and passing the session-owner getter. Report an invalid config without registering any gateway tool.
- [x] 7.2 Wire it in: `agent.ts` accepts extra extension factories and adds `gateway__*` to the tool allowlist; `index.ts` enables it only when `ENABLE_TOOLS_GATEWAY=true`, passing a getter backed by `host.ownerUserId`. Log whether the gateway is active and which tools are loaded, matching the browser-tools reporting.
- [x] 7.3 Verify that with the flag off behaviour is unchanged (browser-control only, no `gateway__*` tool). Run the full test suite to confirm no regressions.

## 8. Documentation and ADR

- [x] 8.1 Draft new ADR documenting the gateway architecture decision: in-process Pi extension (and why not a stdio child), hybrid routing, in-process vs standalone criteria, chat-page approval, credential storage approach. Relate it to ADR 003. Follow existing ADR format in `docs/decisions/`. Number it appropriately (next sequential number).
- [x] 8.2 Update `docs/architecture.md` to include a section describing the tools gateway layer between agent and external providers. Include diagram showing the routing flow. Reference the new ADR.
- [x] 8.3 Create runbook section in `docs/` (or extend existing agent-session runbook) covering: how to register a new tool, how to configure service URLs, how to rotate encryption keys, troubleshooting common errors. Use okf-knowledge skill per project config.

## 9. End-to-End Validation with Mock Backend

- [x] 9.1 _(reworked in 10.7)_ Wire up the mock MCP server from task 4.3 as a real HTTP backend for one test tool (`mock_search`). Configure it in `tools-gateway.config.yaml` pointing to localhost port.
- [x] 9.2 Start the agent session with `ENABLE_TOOLS_GATEWAY=true`, send a chat message asking the agent to use `mock_search`, verify the full flow works: agent invokes `gateway__mock_search` → gateway routes to mock backend → result returned to agent → agent responds to user. Document observation in PR description.
- [x] 9.3 Test error handling: stop the mock backend mid-conversation, invoke the tool again, verify gateway returns graceful error and agent can continue chatting. Restart backend, verify recovery.

## 10. Rework: Pi's MCP client and one approval hook (design D0-D5)

- [x] 10.0 Spike: Pi MCP over HTTP carries a per-session bearer header, and one `tool_call` hook can hold and block MCP tools (`tests/pi-mcp-hook-spike.test.ts`).
- [x] 10.1 Remove the gateway's own HTTP proxy, MCP stdio server and core (`index.ts`, `stdio.ts`, `core.ts`, the `http-service` backend in the registry and router) and the tests that only covered them. Keep tests for what remains.
- [x] 10.2 Config and extras: extend the config with `services:` (`name`, `url`, `credentialType`, `timeoutMs`, `readOnlyTools`, per-tool `approval`); implement `createGatewayExtras()` returning per-conversation `{ extensionFactories, mcpServers, toolPatterns }` (in-process tools registered as `gateway__<tool>`; services as Pi MCP servers with the owner's bearer header, left out with a console reason when the credential is missing). Add `sessionExtras` to `AgentOptions` (replacing `extensionFactories`/`extraToolPatterns`) and wire it in `index.ts`.
- [x] 10.3 Remote services through Pi: allowlist `mcp__<service>__*`, request timeout from `timeoutMs` (default 30 s). Test against the mock backend: tool reachable, bearer header sent, backend down gives an error result and the conversation continues, recovery.
- [x] 10.4 Approval as one `tool_call` hook: gate in-process tools by declared classification and remote tools unless listed in `readOnlyTools`; reject, timeout and cancel block the call with a plain reason; no approval channel blocks it. Move description rendering with it. Tests for approve, reject, timeout, cancel, read-only, fail-closed.
- [x] 10.5 Credential context for in-process tools stays (`createContextFor`); update its tests (no HTTP header path).
- [x] 10.6 Update the integration tests (flag off identical, flag on, bad key, config re-read per conversation, invalid config, unreachable service warning).
- [x] 10.7 End to end with the scripted model and the mock backend through `services:` (approved read-only call, backend stopped, recovery); update the dev mock config.
- [x] 10.8 Update ADR 008, the architecture section and the runbook for the simpler design (including the owner-known-at-start limitation); append to the vault log.

## Workflow follow-up

- After implementation, review whether any in-process tools should be extracted to standalone services based on complexity or scaling needs.
- At archive time, update `docs/architecture.md` via okf-knowledge skill if the shipped result differs materially from this design.
- Consider adding health-check endpoint to gateway in future change (not required for v1).