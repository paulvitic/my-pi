# Spec Delta

## MODIFIED Requirements

### Requirement: Extension pairing with a server instance
The extension SHALL only accept and act on commands from a server it has paired with, using a one-time pairing code that belongs to a browser-control session and that the user enters manually. The code SHALL be random, valid once and short-lived, and SHALL NOT be hardcoded or predictable. After pairing, the extension SHALL be able to resume its session after a dropped connection without a new code.

#### Scenario: Pairing succeeds
- **WHEN** the extension sends a pair message containing a valid unexpired session code
- **THEN** the server acknowledges with a success pairing response, binds the connection to that session, and subsequent commands for that session are accepted

#### Scenario: Pairing fails with wrong code
- **WHEN** the extension sends a pair message containing an incorrect, expired or already used code
- **THEN** the server rejects the pairing and the extension displays an error allowing the user to retry

#### Scenario: Unpaired server rejected
- **WHEN** a WebSocket client that has not completed pairing sends a command
- **THEN** the extension rejects the command and does not execute it against the page

#### Scenario: Resume after a drop
- **WHEN** the connection drops and the extension reconnects with its resume token while the session is alive
- **THEN** it is rebound to the session without entering a code

### Requirement: Server generates a pairing code at startup
The connection manager SHALL generate a random pairing code for each browser-control session when the session is created, and SHALL give it only to the session's owner through the web application. The code SHALL be unique per session, valid once, SHALL expire, and SHALL NOT be reused. A standalone single-session run (stdio, for Pi's own use) SHALL generate one code at startup and print it.

#### Scenario: Server starts and displays code
- **WHEN** a browser-control session is created for a user
- **THEN** a new random code exists for that session and is available to that user (a standalone stdio run creates one implicit session and prints its code to the console)

#### Scenario: Code is invalid after restart
- **WHEN** the connection manager is restarted, or a code has been used or its lifetime has passed
- **THEN** the code is no longer valid and a new code is needed
