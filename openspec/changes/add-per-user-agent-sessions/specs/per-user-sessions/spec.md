# Spec Delta

## Purpose

Defines how the agent session service gives each authenticated user an isolated conversation: when sessions are created, what is scoped to the user, how many may exist, and how the browser tools are attached while the connection manager serves one browser session at a time.

## ADDED Requirements

### Requirement: Each user has their own conversation

The service SHALL keep a separate conversation for each authenticated user, with its own history, run state, event stream, stop and reset, and approval proposals. When identity is disabled there SHALL be a single implicit local user and behaviour SHALL be unchanged.

#### Scenario: Two users, two conversations
- **WHEN** two different users each send a message
- **THEN** each has their own conversation and neither sees the other's messages or replies

#### Scenario: A reset affects only the caller
- **WHEN** one user starts a new conversation
- **THEN** the other user's conversation and any run in it are unaffected

#### Scenario: Identity off
- **WHEN** identity is disabled
- **THEN** the service behaves as a single-conversation service for the implicit local user

### Requirement: A session is created when the user sends their first message

The service SHALL create a user's agent session when that user sends their first message, not at service start, so the session is built for a known user. Reading the history or opening the event stream for a user who has no session SHALL NOT create one.

#### Scenario: First message creates the session
- **WHEN** a signed-in user with no session sends a message
- **THEN** a session is created for that user and the message is answered in it

#### Scenario: Reading does not create a session
- **WHEN** a signed-in user with no session loads the chat page
- **THEN** the history is empty, the event stream connects, and no session or helper process is started

### Requirement: Nothing crosses between users

Events, history, stop and reset, and approval proposals and decisions SHALL be scoped to the authenticated user. A request SHALL NOT be able to read or affect another user's conversation, including by naming another user's proposal identifier.

#### Scenario: Event stream is private
- **WHEN** two users have streams open and user A's run produces events
- **THEN** user B's stream receives none of them

#### Scenario: Approval decisions are private
- **WHEN** user B submits a decision naming a proposal created in user A's conversation
- **THEN** the decision is refused and A's proposal is unchanged

#### Scenario: Unauthenticated access when identity is enabled
- **WHEN** a request without a valid token reaches a conversation endpoint
- **THEN** it is rejected and no conversation is created or read

### Requirement: Sessions are bounded and cleaned up

The service SHALL limit the number of concurrent sessions and SHALL end a session, with everything it started, after it has been idle (no run and no connected stream) for a configured time. A user whose session was ended SHALL start a fresh conversation on their next message.

#### Scenario: Idle session is ended
- **WHEN** a session stays idle beyond the configured time
- **THEN** it is disposed, its helper processes stop, and its browser attachment is released

#### Scenario: Cap reached
- **WHEN** the session limit is reached and a new user sends a first message
- **THEN** the user is told the service is busy and no session is created

### Requirement: Browser tools attach to one session at a time

Until the connection manager can route browser sessions by user, the service SHALL attach the browser-control tools to at most one user's session at a time. A session that cannot get them SHALL run without browser tools, SHALL tell the agent so for that conversation, and the chat page SHALL tell the user why. The attachment SHALL be released when its session ends.

#### Scenario: Second user without browser tools
- **WHEN** a second user starts a conversation while another user's session holds the browser tools
- **THEN** the second conversation works without browser tools and says so plainly

#### Scenario: Release on end
- **WHEN** the session holding the browser tools ends
- **THEN** the next session that needs them can attach

### Requirement: Credentialed tools use the session's own user

The tools gateway SHALL build credentialed remote services for the session's user when the session is created, so they are available from the user's first message.

#### Scenario: Credentialed service on the first message
- **WHEN** a user who has stored a service credential sends their first message
- **THEN** that service's tools are available in the conversation with that user's credential
