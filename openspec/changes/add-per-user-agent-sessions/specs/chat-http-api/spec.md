# Spec Delta

## MODIFIED Requirements

### Requirement: Send a message
The service SHALL accept a user message as JSON and start a run in the caller's own conversation. It SHALL reject empty messages and invalid JSON, SHALL reject a message while a run is active in that conversation, and SHALL refuse a message with a distinct "local model busy" answer that names the user holding the local model while that user's run holds it.

#### Scenario: Valid message
- **WHEN** a non-empty message is sent while idle
- **THEN** the service acknowledges it and a run starts

#### Scenario: Invalid message
- **WHEN** the body is not valid JSON or the message is empty
- **THEN** the service responds with a client error and no run starts

#### Scenario: Busy
- **WHEN** a message is sent while a run is active
- **THEN** the service responds with a conflict indication

#### Scenario: Local model busy
- **WHEN** a message is sent while another user's run holds the local model
- **THEN** the service responds with a conflict (409) whose body has `error: "model-busy"`, the holder's display name and a plain sentence for the page, distinct from the answer for the caller's own active run, and no run starts

### Requirement: Stream events
The service SHALL provide a server-sent event stream carrying the caller's own normalised run events and approval events, and SHALL deliver each event to every stream that user has connected and to no other user's stream.

#### Scenario: Events arrive in order
- **WHEN** a run produces events
- **THEN** a connected stream receives them in order as they happen

#### Scenario: Stream reconnects
- **WHEN** the page reconnects during a run
- **THEN** it receives subsequent events and can read the conversation so far to catch up

#### Scenario: Other users do not see the events
- **WHEN** a user's run produces events
- **THEN** no other user's stream receives them

### Requirement: Read the conversation so far
The service SHALL return the caller's own conversation's user and assistant text in order, so a reloaded page can show it, and an empty conversation when the caller has none. The response SHALL NOT include tool arguments or results.

#### Scenario: Reload shows history
- **WHEN** the page is reloaded after an exchange
- **THEN** the exchange's user and assistant text can be retrieved and displayed

#### Scenario: No conversation yet
- **WHEN** a signed-in user with no session reads the conversation
- **THEN** it is empty and no session is created

### Requirement: Stop and reset
The service SHALL provide a way to stop the caller's active run and a way to start a new conversation in the caller's own session. Starting a new conversation while the caller's run is active SHALL be rejected.

#### Scenario: Stop
- **WHEN** stop is requested during a run
- **THEN** the run ends and a stop outcome is reported on the stream

#### Scenario: Reset while idle
- **WHEN** a new conversation is requested while idle
- **THEN** the history is cleared

#### Scenario: Reset while running
- **WHEN** a new conversation is requested during a run
- **THEN** it is rejected
