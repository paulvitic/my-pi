# Spec Delta

## MODIFIED Requirements

### Requirement: One agent conversation per service
The service SHALL host one agent conversation per authenticated user, each held in memory. When identity is disabled, there is a single conversation bound to an implicit local user (preserving current behavior). When identity is enabled, each conversation is scoped to the userId resolved from the bearer token, and a user can start a new conversation only in their own session. A conversation's history SHALL be discarded when the service stops, when that user starts a new conversation, or when the user's session ends from idleness.

#### Scenario: Conversation continues across messages
- **WHEN** the user sends a second message after the agent has answered the first
- **THEN** the agent answers with the first exchange as context

#### Scenario: Restart starts fresh
- **WHEN** the service is stopped and started again
- **THEN** every conversation is empty

#### Scenario: New conversation
- **WHEN** a user requests a new conversation while no run is active in their own session
- **THEN** their history is cleared and their next message starts a conversation with no prior context

#### Scenario: New conversation requires same user
- **WHEN** a request to start a new conversation arrives with a bearer token belonging to a different user than another active session
- **THEN** it acts only on the caller's own conversation (there is no longer a rejection), and the other user's conversation and any run in it are unaffected

#### Scenario: Unauthenticated session start blocked when identity enabled
- **WHEN** identity is enabled and no bearer token accompanies a message or reset request
- **THEN** no conversation is created and a 401 is returned
