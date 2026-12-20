# Spec Delta

## Purpose

Defines how the agent session service gives each authenticated user an isolated in-memory conversation: when sessions are created, what is scoped to the user, how many may exist, how the exclusive local model is shared, and how the browser tools are attached while the connection manager serves one browser session at a time.

## ADDED Requirements

### Requirement: Each user has their own conversation

The service SHALL keep a separate conversation for each authenticated user, with its own history, run state, event stream, stop and reset, and approval proposals. When identity is disabled there SHALL be a single implicit local user and behaviour SHALL be unchanged. Conversations SHALL NOT be persisted.

#### Scenario: Two users, two conversations
- **WHEN** two different users each send a message
- **THEN** each has their own conversation and neither sees the other's messages or replies

#### Scenario: A reset affects only the caller
- **WHEN** one user starts a new conversation
- **THEN** the other user's conversation is unaffected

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

### Requirement: The number of sessions is capped

The service SHALL limit the number of concurrent sessions. Sessions SHALL NOT be ended for idleness, except the one holding the browser tools (see below).

#### Scenario: Cap reached
- **WHEN** the session limit is reached and a new user sends a first message
- **THEN** the user is told the service is busy and no session is created

### Requirement: The local model serves one run at a time

Because the local inference server cannot run sessions in parallel, the service SHALL allow only one run at a time to use the local model across all users, first come first served. A message that would start a run while another user's run holds the model SHALL be refused with a distinct "local model busy, try later" answer and SHALL NOT be queued. The hold SHALL last from the start to the end of the run, including time spent waiting for an approval, and SHALL be released when the run finishes, is stopped or fails.

#### Scenario: Second user refused while the model is in use
- **WHEN** user A's run is active and user B sends a message
- **THEN** B's message is refused with the "local model busy" answer, B's conversation is unchanged, and A's run continues

#### Scenario: Model free again
- **WHEN** A's run ends and B sends a message
- **THEN** B's run starts

#### Scenario: Held through an approval
- **WHEN** A's run is waiting for an approval and B sends a message
- **THEN** B is refused until A's run ends

#### Scenario: Release on stop or failure
- **WHEN** the holder stops the run or it fails
- **THEN** the model is released

#### Scenario: Other actions are unaffected
- **WHEN** another user holds the model
- **THEN** a user can still read their history, open the event stream, reset their conversation, and use tools that do not call the model

### Requirement: Browser tools attach to one session at a time

Until the connection manager can route browser sessions by user, the service SHALL attach the browser-control tools to at most one user's session at a time. A session that cannot get them SHALL run without browser tools, SHALL tell the agent so for that conversation, and the chat page SHALL tell the user why. The attachment SHALL be released when its session resets or ends, or after the holder has been idle for a long time (default 30 minutes), in which case that conversation ends.

#### Scenario: Second user without browser tools
- **WHEN** a second user starts a conversation while another user's session holds the browser tools
- **THEN** the second conversation works without browser tools and says so plainly

#### Scenario: Release on new chat
- **WHEN** the holder starts a new conversation
- **THEN** the next session that needs the browser tools can attach

#### Scenario: Release after idle
- **WHEN** the holder stays idle beyond the configured time
- **THEN** their session ends, the browser tools are released, and their next message starts a new conversation

### Requirement: Credentialed tools use the session's own user

The tools gateway SHALL build credentialed remote services for the session's user when the session is created, so they are available from the user's first message.

#### Scenario: Credentialed service on the first message
- **WHEN** a user who has stored a service credential sends their first message
- **THEN** that service's tools are available in the conversation with that user's credential
