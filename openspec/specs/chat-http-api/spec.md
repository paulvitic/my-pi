# chat-http-api Specification

## Purpose

Defines the agent session service's local HTTP interface: the endpoints, the event stream, one-run-at-a-time behaviour, and the protections that keep other web pages from reaching it.

## Requirements

### Requirement: Local-only HTTP service
The service SHALL listen only on the loopback interface. Its port SHALL be configurable, and a port value that lets the operating system choose a free port SHALL be supported so tests do not collide.

#### Scenario: Loopback binding
- **WHEN** the service is running
- **THEN** it accepts connections from the local machine only

#### Scenario: Operating-system-assigned port
- **WHEN** the port is configured to let the system choose
- **THEN** the service starts on a free port and reports the actual address

### Requirement: Requests from other web pages are rejected
The service SHALL reject requests whose Host header is not a loopback name with the service's port, and SHALL reject state-changing requests whose Origin header is present and is not the service's own origin. State-changing requests SHALL require a JSON content type. The service SHALL NOT send permissive cross-origin headers.

#### Scenario: Cross-origin page tries to send a message
- **WHEN** a script on another website sends a message to the service
- **THEN** the request is rejected and no run starts

#### Scenario: Host header does not match
- **WHEN** a request arrives with a Host header naming a non-loopback host
- **THEN** it is rejected

#### Scenario: Own page works
- **WHEN** the chat page served by the service sends a message
- **THEN** it is accepted

### Requirement: Send a message
The service SHALL accept a user message as JSON and start a run. It SHALL reject empty messages and invalid JSON, and SHALL reject a message while a run is active.

#### Scenario: Valid message
- **WHEN** a non-empty message is sent while idle
- **THEN** the service acknowledges it and a run starts

#### Scenario: Invalid message
- **WHEN** the body is not valid JSON or the message is empty
- **THEN** the service responds with a client error and no run starts

#### Scenario: Busy
- **WHEN** a message is sent while a run is active
- **THEN** the service responds with a conflict indication

### Requirement: Stream events
The service SHALL provide a server-sent event stream carrying the normalised run events, and SHALL deliver each event to every connected stream.

#### Scenario: Events arrive in order
- **WHEN** a run produces events
- **THEN** a connected stream receives them in order as they happen

#### Scenario: Stream reconnects
- **WHEN** the page reconnects during a run
- **THEN** it receives subsequent events and can read the conversation so far to catch up

### Requirement: Read the conversation so far
The service SHALL return the conversation's user and assistant text in order, so a reloaded page can show it. The response SHALL NOT include tool arguments or results.

#### Scenario: Reload shows history
- **WHEN** the page is reloaded after an exchange
- **THEN** the exchange's user and assistant text can be retrieved and displayed

### Requirement: Stop and reset
The service SHALL provide a way to stop the active run and a way to start a new conversation. Starting a new conversation while a run is active SHALL be rejected.

#### Scenario: Stop
- **WHEN** stop is requested during a run
- **THEN** the run ends and a stop outcome is reported on the stream

#### Scenario: Reset while idle
- **WHEN** a new conversation is requested while idle
- **THEN** the history is cleared

#### Scenario: Reset while running
- **WHEN** a new conversation is requested during a run
- **THEN** it is rejected
