# Spec Delta

## Purpose

Defines how the agent session service gives the agent access to external tool providers through a gateway layer, running inside the service, that routes tool calls to either in-process modules or standalone HTTP services, enabling progressive capability delivery without architectural rework.

## ADDED Requirements

### Requirement: Gateway tools are available in the agent's session

When the gateway is enabled, the agent session service SHALL register every tool in the gateway configuration into each conversation's Pi session, as an inline extension running inside the service process. Gateway tools SHALL be named `gateway__<tool>` and SHALL be permitted by the session's tool allowlist. The gateway SHALL NOT start a separate process for the agent connection. When the gateway is disabled, the session SHALL behave as it did before the gateway existed.

#### Scenario: Gateway tools appear in a new conversation
- **WHEN** a conversation starts with the gateway enabled and tools configured
- **THEN** each configured tool is available to the agent as `gateway__<tool>`

#### Scenario: Gateway disabled
- **WHEN** the gateway is not enabled
- **THEN** the agent has only its previous tools and no `gateway__*` tool exists

#### Scenario: Invalid configuration
- **WHEN** the gateway configuration is invalid at conversation start
- **THEN** no gateway tools are registered, the problem is reported to the operator, and the conversation and its other tools still work

### Requirement: Gateway routes tool calls based on registration

Each tool registered with the gateway SHALL be classified as either an **in-process module** or a **standalone HTTP service**. When the agent invokes a tool, the gateway SHALL route the call to the appropriate backend based on this classification. In-process modules execute directly within the gateway process; standalone services are invoked via HTTP using the MCP protocol or a defined RPC contract.

#### Scenario: In-process tool executes locally
- **WHEN** the agent invokes a tool registered as an in-process module (e.g., `knowledge_vault_query`)
- **THEN** the gateway executes the tool logic without making an outbound network call and returns the result to the agent

#### Scenario: Standalone service tool is proxied
- **WHEN** the agent invokes a tool registered as a standalone HTTP service (e.g., `gmail_search`)
- **THEN** the gateway forwards the tool invocation to the configured service endpoint, awaits the response, and relays it back to the agent

### Requirement: Tool classification includes read-only vs mutation-gated status

Every tool exposed through the gateway SHALL carry a classification of **read-only** or **mutation-gated**, consistent with the existing `agent-mcp-interface` and `browser-action-execution` specs. Read-only tools (queries, searches, status checks) SHALL execute immediately without user approval. Mutation-gated tools (create, update, delete actions) SHALL require explicit approval from the conversation's owner, requested in the chat page, before execution. Nothing SHALL execute before approval.

#### Scenario: Read-only tool executes without approval
- **WHEN** the agent invokes `gmail_search` classified as read-only
- **THEN** the gateway routes the call and returns results without prompting for user approval

#### Scenario: Mutation-gated tool requires approval
- **WHEN** the agent invokes `github_create_branch` classified as mutation-gated
- **THEN** the gateway creates a proposal with a description of the action, the chat page shows it with approve and reject controls, and the tool runs only if the owner approves

#### Scenario: Rejection is final for that call
- **WHEN** the owner rejects a proposal
- **THEN** the tool does not run and the agent receives a rejection result that tells it not to retry the same action

#### Scenario: Unanswered proposal times out
- **WHEN** no decision arrives within the timeout (default 5 minutes)
- **THEN** the tool does not run and the agent receives a timeout rejection result

#### Scenario: Only the owner can decide
- **WHEN** someone other than the conversation's owner, or an unauthenticated caller, submits a decision, or a decision names an unknown or already decided proposal
- **THEN** the decision is refused and the proposal is unchanged

### Requirement: Gateway enforces per-user credential scoping

The gateway SHALL maintain a per-user credential store scoped by the authenticated userId from the session context. When routing a tool call that requires credentials (OAuth tokens, API keys, PATs), the gateway SHALL retrieve the appropriate credential for the current user from the store and inject it into the outbound request. The current user SHALL be the authenticated owner of the session, read when the call is made. No tool implementation SHALL receive or trust a user-provided credential identifier; all credential resolution happens inside the gateway based on the session's authenticated identity.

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

New tools SHALL be addable to the gateway through a declarative configuration file (plus, for in-process tools, a handler module) without modifying the agent session's session-building code or breaking existing tools. The configuration SHALL be read when a conversation starts, so a change takes effect in the next conversation without restarting the service.

#### Scenario: New tool added via config change
- **WHEN** a developer adds a new standalone service endpoint to the gateway configuration (e.g., Google Calendar integration)
- **THEN** the new tool becomes available in the next conversation that starts, without requiring changes to the agent session service code or a restart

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