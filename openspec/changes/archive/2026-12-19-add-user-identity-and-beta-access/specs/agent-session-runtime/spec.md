# agent-session-runtime Specification (Delta)

## MODIFIED Requirements

### Requirement: One agent conversation per service
The service SHALL host one agent conversation, held in memory, for a single authenticated user. When identity is disabled, the conversation remains bound to an implicit local user (preserving current behavior). When identity is enabled, each conversation is scoped to the userId resolved from the bearer token; a new conversation may be started only by that same user. The conversation history SHALL be discarded when the service stops or when a new conversation is started.

#### Scenario: Conversation continues across messages
- **WHEN** the user sends a second message after the agent has answered the first
- **THEN** the agent answers with the first exchange as context

#### Scenario: Restart starts fresh
- **WHEN** the service is stopped and started again
- **THEN** the conversation is empty

#### Scenario: New conversation
- **WHEN** a new conversation is requested while no run is active by the same authenticated user
- **THEN** the history is cleared and the next message starts a conversation with no prior context

#### Scenario: New conversation requires same user
- **WHEN** a request to start a new conversation arrives with a bearer token belonging to a different user than the active session
- **THEN** the request is rejected with a 403 error

#### Scenario: Unauthenticated session start blocked when identity enabled
- **WHEN** identity is enabled and no bearer token accompanies a message or reset request
- **THEN** no conversation is created and a 401 is returned

### Requirement: Agent runs on the configured model
The agent SHALL use the model already configured for Pi on the host (the model definitions and default model), unless the operator selects another configured model through the service's configuration. The service SHALL keep its own credential and model-cache storage and SHALL NOT read the host user's stored provider credentials. If no usable model is configured, the service SHALL report this at startup and on first use instead of failing silently. Per-user model selection is out of scope for this change; all users share the operator-configured model.

#### Scenario: Default model
- **WHEN** the service starts with no model override
- **THEN** the agent uses the host's default Pi model

#### Scenario: Model is reported
- **WHEN** the service starts
- **THEN** the console states which provider and model the agent will use

#### Scenario: Operator selects a model
- **WHEN** the operator sets a model identifier in the service configuration and that model is configured
- **THEN** the agent uses that model

#### Scenario: Host credentials are not used
- **WHEN** the host's Pi directory holds stored credentials for other providers
- **THEN** the agent session cannot use them, and only models usable with the service's own credentials (such as a local server needing none) are available

#### Scenario: No model available
- **WHEN** no usable model is configured
- **THEN** the service reports a clear configuration error and does not accept messages as if it could answer

## ADDED Requirements

### Requirement: Sessions carry user attribution for audit
Every audit-log entry written by the connection-manager dispatch path while a conversation is active SHALL include the userId of the authenticated user owning that conversation. When identity is disabled, entries record the implicit local user identifier. This extends the existing `action-audit-log` capability without changing its append-only semantics.

#### Scenario: Attributed action logged
- **WHEN** an authenticated user triggers a browser action through their conversation
- **THEN** the audit entry records their userId alongside the correlation identifier

#### Scenario: Attribution absent when identity disabled
- **WHEN** identity is disabled and a browser action executes
- **THEN** the audit entry records the implicit local user identifier as before