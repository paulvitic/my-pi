# per-user-sessions Specification

## Purpose

Defines how the agent session service gives each authenticated user an isolated in-memory conversation: when sessions are created, what is scoped to the user, how the exclusive local model is shared and who is told about it, and how the browser tools behave while the connection manager serves one browser session at a time.

## Requirements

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

### Requirement: The local model serves one run at a time

Because the local inference server cannot run sessions in parallel, the service SHALL allow only one run at a time to use the local model across all users, first come first served. A message that would start a run while another user's run holds the model SHALL be refused, not queued, with a distinct "local model busy, try later" answer that names the user who holds the model and says briefly why only one person can use it at a time. The hold SHALL last from the start to the end of the run, including time spent waiting for an approval, and SHALL be released when the run finishes, is stopped or fails.

#### Scenario: Second user refused while the model is in use
- **WHEN** user A's run is active and user B sends a message
- **THEN** B's message is refused with the "local model busy" answer, B's conversation is unchanged, and A's run continues

#### Scenario: The refused user is told who holds it
- **WHEN** B is refused because A's run holds the model
- **THEN** the answer names A by display name and the chat page shows it in plain words

#### Scenario: Model free again
- **WHEN** A's run ends and B sends a message
- **THEN** B's run starts

#### Scenario: Held through an approval
- **WHEN** A's run is waiting for an approval and B sends a message
- **THEN** B is refused until A's run ends

#### Scenario: Release on stop or failure
- **WHEN** the holder stops the run, it fails, or it is stopped for taking too long
- **THEN** the model is released

#### Scenario: Other actions are unaffected
- **WHEN** another user holds the model
- **THEN** a user can still read their history, open the event stream, reset their conversation, and use tools that do not call the model

### Requirement: A run that takes too long is stopped

The service SHALL stop any run that exceeds a maximum run time (default 20 minutes, configurable), as if the user had stopped it. Stopping SHALL release the local model, leave the conversation usable, and tell the user plainly that the run took too long.

#### Scenario: Stuck run is stopped
- **WHEN** a run is still active after the maximum run time
- **THEN** it is aborted, the model is released, and the user is told it took too long

#### Scenario: Others can proceed afterwards
- **WHEN** a stuck run was stopped while it held the local model
- **THEN** another user's next message can start a run

#### Scenario: Conversation still usable
- **WHEN** a run was stopped for taking too long
- **THEN** the same user can send a new message in the same conversation

### Requirement: Browser tools serve one session at a time

Until the connection manager can route browser sessions by user, only one session at a time SHALL have the browser-control tools, because the browser-control server listens on a single port the extension is paired to. A session that cannot start the server SHALL run without browser tools, SHALL tell the agent so for that conversation, and the chat page SHALL tell the user why. The service SHALL NOT take over the tools from the session that has them.

#### Scenario: Second user without browser tools
- **WHEN** a second user starts a conversation while another user's session has the browser tools
- **THEN** the second conversation works without browser tools and says so plainly

#### Scenario: Freed when the holder's session ends
- **WHEN** the session that has the browser tools starts a new conversation or ends
- **THEN** a session started afterwards can have the browser tools

### Requirement: Credentialed tools use the session's own user

The session extras SHALL build credentialed remote services for the session's user when the session is created, so they are available from the user's first message.

#### Scenario: Credentialed service on the first message
- **WHEN** a user who has stored a service credential sends their first message
- **THEN** that service's tools are available in the conversation with that user's credential
