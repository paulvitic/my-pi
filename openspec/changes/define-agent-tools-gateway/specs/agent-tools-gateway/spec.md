# Spec Delta

## Purpose

Defines how the agent session service connects to external tool providers through a gateway layer that routes MCP tool calls to either in-process modules or standalone HTTP services, enabling progressive capability delivery without architectural rework.

## ADDED Requirements

### Requirement: Agent connects to tools gateway via MCP

The agent session SHALL connect to the tools gateway as an MCP client, discovering available tools through the standard MCP tool listing protocol. The gateway SHALL expose itself as an MCP server (stdio or Streamable HTTP transport) that the agent session can spawn or connect to at startup. Tools exposed by the gateway SHALL appear to the agent with the same naming convention as other MCP servers (`mcp__<server-name>__<tool-name>`).

#### Scenario: Gateway tools appear after session start
- **WHEN** the agent session starts and spawns or connects to the tools gateway
- **THEN** within the configured timeout (default 10 seconds), tools registered with the gateway become visible in the agent's active tool list

#### Scenario: Tool names follow MCP convention
- **WHEN** the agent requests a tool listing from the gateway
- **THEN** each tool name follows the pattern `mcp__agent-tools-gateway__<action>` where `<action>` is the tool identifier (e.g., `gmail_search`, `github_create_branch`)

### Requirement: Gateway routes tool calls based on registration

Each tool registered with the gateway SHALL be classified as either an **in-process module** or a **standalone HTTP service**. When the agent invokes a tool, the gateway SHALL route the call to the appropriate backend based on this classification. In-process modules execute directly within the gateway process; standalone services are invoked via HTTP using the MCP protocol or a defined RPC contract.

#### Scenario: In-process tool executes locally
- **WHEN** the agent invokes a tool registered as an in-process module (e.g., `knowledge_vault_query`)
- **THEN** the gateway executes the tool logic without making an outbound network call and returns the result to the agent

#### Scenario: Standalone service tool is proxied
- **WHEN** the agent invokes a tool registered as a standalone HTTP service (e.g., `gmail_search`)
- **THEN** the gateway forwards the tool invocation to the configured service endpoint, awaits the response, and relays it back to the agent

### Requirement: Tool classification includes read-only vs mutation-gated status

Every tool exposed through the gateway SHALL carry a classification of **read-only** or **mutation-gated**, consistent with the existing `agent-mcp-interface` and `browser-action-execution` specs. Read-only tools (queries, searches, status checks) SHALL execute immediately without user approval. Mutation-gated tools (create, update, delete actions) SHALL require explicit user approval before execution, following the same proposal/approval flow used by browser-control mutations.

#### Scenario: Read-only tool executes without approval
- **WHEN** the agent invokes `gmail_search` classified as read-only
- **THEN** the gateway routes the call and returns results without prompting for user approval

#### Scenario: Mutation-gated tool requires approval
- **WHEN** the agent invokes `github_create_branch` classified as mutation-gated
- **THEN** the gateway creates a proposal with a description of the action, presents it to the user for approval, and only proceeds if approved

### Requirement: Gateway enforces per-user credential scoping

The gateway SHALL maintain a per-user credential store scoped by the authenticated userId from the session context. When routing a tool call that requires credentials (OAuth tokens, API keys, PATs), the gateway SHALL retrieve the appropriate credential for the current user from the store and inject it into the outbound request. No tool implementation SHALL receive or trust a user-provided credential identifier; all credential resolution happens inside the gateway based on the session's authenticated identity.

#### Scenario: Credential injected for authenticated user
- **WHEN** an authenticated user triggers `gmail_search` and their Google OAuth token is stored in the credential store
- **THEN** the gateway retrieves that token using the session's userId and includes it in the HTTP request to the Gmail service backend

#### Scenario: Missing credential blocks execution
- **WHEN** the agent invokes a tool requiring credentials but no matching credential exists for the current user
- **THEN** the gateway returns an error indicating the credential is missing and guides the user to complete authentication (via a separate flow outside this capability)

#### Scenario: User isolation enforced
- **WHEN** User A has stored Google credentials and User B attempts to invoke a Gmail tool
- **THEN** the gateway checks User B's credential store, finds no match, and does not allow access to User A's credentials

### Requirement: Gateway supports progressive tool registration

New tools SHALL be addable to the gateway through configuration or code changes without modifying the agent session service or breaking existing tools. The gateway SHALL expose a registration mechanism (programmatic API or declarative config file) that allows developers to declare new in-process modules or standalone service endpoints. Tools registered later SHALL appear alongside previously registered tools with no restart of the agent session required (assuming the gateway supports hot-reload or dynamic reconnection).

#### Scenario: New tool added via config change
- **WHEN** a developer adds a new standalone service endpoint to the gateway configuration (e.g., Google Calendar integration)
- **THEN** the new tool becomes available to agents after the gateway reloads its configuration, without requiring changes to the agent session service code

#### Scenario: Existing tools unaffected by addition
- **WHEN** a new tool is registered with the gateway
- **THEN** all previously registered tools continue to function identically with unchanged behavior

### Requirement: Gateway handles transport failures gracefully

When a standalone HTTP service backend is unreachable, times out, or returns an error, the gateway SHALL return a structured error response to the agent indicating the failure mode (connection refused, timeout, upstream error). The gateway SHALL NOT crash or hang indefinitely; it SHALL enforce reasonable timeouts (configurable per-service, default 30 seconds) and clean up pending requests on failure.

#### Scenario: Backend unreachable returns error
- **WHEN** the agent invokes `gmail_search` but the Gmail service endpoint is down
- **THEN** the gateway attempts the connection, times out after the configured duration, and returns an error message explaining the backend is unavailable

#### Scenario: Timeout prevents hanging
- **WHEN** a standalone service accepts the request but never responds
- **THEN** the gateway enforces its timeout policy and terminates the request, freeing resources and returning an error to the agent