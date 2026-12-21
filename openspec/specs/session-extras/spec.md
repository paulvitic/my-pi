# session-extras Specification

## Purpose

Defines how the agent session service layers additional capabilities onto each conversation's Pi session: in-process tools registered by the service and remote MCP services reached through the agent's own MCP client, all under one set of approval and credential rules, enabling progressive capability delivery without architectural rework. (Formerly the `agent-tools-gateway` capability; there is no gateway process.)

## Requirements

### Requirement: Configured tools are available in the agent's session

When session extras are enabled, the agent session service SHALL read the tool configuration when a conversation starts and make the configured tools available in that conversation's Pi session. In-process tools SHALL be named `local__<tool>`; tools of a remote service SHALL be named `mcp__<service>__<tool>` and reached through the session's MCP client. The session's tool allowlist SHALL admit these names. Session extras SHALL NOT start a process of their own. When session extras are disabled, the session SHALL behave as it did before session extras existed.

#### Scenario: Tools appear in a new conversation
- **WHEN** a conversation starts with session extras enabled and tools configured
- **THEN** each configured in-process tool is available as `local__<tool>` and each configured service's tools as `mcp__<service>__<tool>`

#### Scenario: Session extras disabled
- **WHEN** session extras are not enabled
- **THEN** the agent has only its previous tools

#### Scenario: Invalid configuration
- **WHEN** the configuration is invalid at conversation start
- **THEN** no extra tools or services are added, the problem is reported to the operator, and the conversation and its other tools still work

### Requirement: Tools run where they are registered

An in-process tool SHALL run inside the service process and receive the call's arguments and a context containing the acting user and credential. A remote service tool SHALL run in the standalone service, reached over Streamable HTTP with a request timeout (default 30 seconds, configurable per service).

#### Scenario: In-process tool executes locally
- **WHEN** the agent invokes an in-process tool
- **THEN** the service runs its handler without any outbound network call and returns the result

#### Scenario: Remote service tool is reached over HTTP
- **WHEN** the agent invokes a tool of a configured remote service
- **THEN** the call goes to that service's endpoint and its result is returned to the agent

### Requirement: Every tool is read-only or mutation-gated

Each in-process tool SHALL declare a classification of **read-only** or **mutation-gated**. Each tool of a remote service SHALL be treated as mutation-gated unless the service's configuration lists it as read-only. Read-only tools SHALL run immediately.

#### Scenario: Read-only tool executes without approval
- **WHEN** the agent invokes a tool classified as read-only
- **THEN** it runs and returns its result without asking the user

#### Scenario: Unlisted remote tool is gated
- **WHEN** the agent invokes a remote service tool that is not listed as read-only
- **THEN** it is treated as mutation-gated

### Requirement: Mutation-gated tools need the owner's approval in the chat page

Before a mutation-gated tool runs, the service SHALL request approval from the conversation's owner in the chat page and SHALL NOT run the tool until it is approved. This applies equally to in-process and remote tools. The proposal SHALL carry a plain-language description of the action.

#### Scenario: Approval required
- **WHEN** the agent invokes a mutation-gated tool
- **THEN** the chat page shows the proposed action with approve and reject controls, and the tool runs only if the owner approves

#### Scenario: Rejection is final for that call
- **WHEN** the owner rejects a proposal
- **THEN** the tool does not run and the agent receives a result telling it not to retry the same action

#### Scenario: Unanswered proposal times out
- **WHEN** no decision arrives within the timeout (default 5 minutes)
- **THEN** the tool does not run and the agent receives a timeout result

#### Scenario: Only the owner can decide
- **WHEN** someone other than the owner, or an unauthenticated caller, submits a decision, or a decision names an unknown or already decided proposal
- **THEN** the decision is refused and the proposal is unchanged

#### Scenario: No approval channel
- **WHEN** a mutation-gated tool is invoked but approvals are not available
- **THEN** the tool does not run

### Requirement: Credentials are per user and resolved by the service

The service SHALL keep credentials per user in an encrypted store, scoped by the authenticated user, and SHALL resolve them itself. The current user SHALL be the authenticated owner of the session. No tool or argument supplied by the agent SHALL choose whose credential is used.

#### Scenario: In-process tool receives the owner's credential
- **WHEN** an in-process tool declares a credential type and the owner has stored one
- **THEN** the handler receives that credential in its context

#### Scenario: Missing credential blocks the call
- **WHEN** a tool needs a credential and none exists for the current user
- **THEN** the tool does not run and the agent is told to have the user connect the account

#### Scenario: User isolation enforced
- **WHEN** User A has stored a credential and User B invokes a tool needing one
- **THEN** User B's lookup finds nothing and User A's credential is never used

### Requirement: Remote services receive the owner's credential as a bearer token

When a remote service declares a credential type, the service SHALL send the conversation owner's credential to it as an `Authorization: Bearer` header, resolved when the conversation's session is built. If the owner is not known or has no such credential at that time, that service SHALL be left out of the conversation and the operator SHALL be told why.

#### Scenario: Credential sent to the service
- **WHEN** a conversation starts for an owner who has stored the service's credential type
- **THEN** the service's requests carry that owner's bearer token

#### Scenario: Credential missing at conversation start
- **WHEN** the owner is unknown or has no stored credential for a service that needs one
- **THEN** the service's tools are not offered in that conversation and the console says so

### Requirement: New tools are added through configuration

New in-process tools (with a handler module) and new remote services SHALL be addable through the configuration file without changing the agent session's session-building code or other tools. The configuration SHALL be read when a conversation starts, so a change takes effect in the next conversation without restarting the service.

#### Scenario: New service added via config
- **WHEN** a developer adds a remote service to the configuration
- **THEN** its tools are available in the next conversation that starts

#### Scenario: Existing tools unaffected by addition
- **WHEN** a new tool is registered
- **THEN** all previously registered tools behave identically

### Requirement: Transport failures do not hang or crash the agent

When a remote service is unreachable, times out or errors, the agent SHALL receive an error result for that call and the conversation SHALL continue. A call SHALL NOT wait beyond the request timeout.

#### Scenario: Backend unreachable returns error
- **WHEN** the agent invokes a remote tool while its service is down
- **THEN** the call ends with an error result and the agent can keep chatting

#### Scenario: Recovery
- **WHEN** the service comes back
- **THEN** the next call succeeds

### Requirement: A remote service can receive the owner's identity token

When a remote service is configured to receive the owner's identity, session extras SHALL send `Authorization: Bearer <token>`. The token SHALL be signed with the configured secret, name the conversation's owner as subject, be addressed to that service, expire after the configured lifetime, and be built when the conversation's session is built.

#### Scenario: Token carries the owner
- **WHEN** a conversation starts for signed-in user A with such a service configured
- **THEN** the service's requests carry a valid token whose subject is A

### Requirement: A service needing an identity token is left out when it cannot get one

If the owner is unknown or the signing secret is not configured, a service configured for an identity token SHALL be left out of the conversation and the operator SHALL be told why.

#### Scenario: No owner or no secret
- **WHEN** identity is off or the secret is not set
- **THEN** the service's tools are not offered in that conversation and the console says why

#### Scenario: Expired token reported plainly
- **WHEN** the service answers 401 because the token expired
- **THEN** the agent receives a result saying the session expired and a new chat is needed, and the conversation continues
