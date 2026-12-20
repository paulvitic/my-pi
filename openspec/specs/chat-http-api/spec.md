# chat-http-api Specification

## Purpose

Defines the agent session service's local HTTP interface: the endpoints, the event stream, one-run-at-a-time behaviour, and the protections that keep other web pages from reaching it.

## Requirements

### Requirement: Local-only HTTP service
The service SHALL listen only on the loopback interface. Its port SHALL be configurable, and a port value that lets the operating system choose a free port SHALL be supported so tests do not collide. When identity is enabled (`IDENTITY_ENABLED=true`), the service SHALL additionally accept connections from non-loopback interfaces as configured by deployment settings (ADR 005); the loopback default remains unchanged when identity is disabled.

#### Scenario: Loopback binding
- **WHEN** the service is running with identity disabled
- **THEN** it accepts connections from the local machine only

#### Scenario: Operating-system-assigned port
- **WHEN** the port is configured to let the system choose
- **THEN** the service starts on a free port and reports the actual address

#### Scenario: LAN access when identity enabled
- **WHEN** the service is running with identity enabled and configured for LAN binding
- **THEN** remote clients can reach the service, but unauthenticated requests are rejected per the auth requirement below

### Requirement: Requests from other web pages are rejected
The service SHALL reject requests whose Host header is not a loopback name with the service's port, and SHALL reject state-changing requests whose Origin header is present and is not the service's own origin. State-changing requests SHALL require a JSON content type. The service SHALL NOT send permissive cross-origin headers. When identity is enabled, this protection remains in force; authentication does not substitute for origin validation.

#### Scenario: Cross-origin page tries to send a message
- **WHEN** a script on another website sends a message to the service
- **THEN** the request is rejected and no run starts

#### Scenario: Host header does not match
- **WHEN** a request arrives with a Host header naming a non-loopback host (and identity is disabled)
- **THEN** it is rejected

#### Scenario: Own page works
- **WHEN** the chat page served by the service sends a message
- **THEN** it is accepted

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

### Requirement: Protected endpoints require a valid bearer token when identity is enabled
When `IDENTITY_ENABLED=true`, every endpoint except `/api/auth/*` (login, challenge, invite consumption) and static assets SHALL require an `Authorization: Bearer <token>` header carrying a valid session token issued by the identity module. Requests without or with invalid tokens receive 401. When identity is disabled, existing unauthenticated behavior is preserved exactly.

#### Scenario: Unauthenticated message blocked
- **WHEN** identity is enabled and POST /api/messages arrives without an Authorization header
- **THEN** the request is rejected with a 401 error

#### Scenario: Auth flow accessible without token
- **WHEN** identity is enabled and a request arrives at /api/auth/challenge
- **THEN** the request is processed without requiring a prior bearer token

#### Scenario: Identity disabled preserves current behavior
- **WHEN** identity is disabled
- **THEN** all endpoints behave as before this change (no auth required)
