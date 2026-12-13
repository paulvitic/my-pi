# Spec Delta

## Purpose

Defines the WebSocket control channel between the local control server and the browser extension: how the extension connects and pairs with a server instance, and the command/result message contract exchanged over that connection.

## ADDED Requirements

### Requirement: Extension connects to the control server
The browser extension SHALL establish a WebSocket connection to the local control server and remain connected for the duration of a session, reconnecting automatically if the connection drops.

#### Scenario: Successful connection
- **WHEN** the extension is activated and the control server is reachable
- **THEN** the extension opens a WebSocket connection and reports itself as connected to the server

#### Scenario: Connection drop and reconnect
- **WHEN** an established WebSocket connection is closed unexpectedly
- **THEN** the extension attempts to reconnect and marks itself disconnected until the connection is re-established

### Requirement: Extension pairing with a server instance
The extension SHALL only accept and act on commands from a server instance it has been paired with, so that an unrelated local process cannot drive the user's browser.

#### Scenario: Pairing succeeds
- **WHEN** the extension completes a pairing handshake with the control server
- **THEN** subsequent commands from that paired server are accepted

#### Scenario: Unpaired server rejected
- **WHEN** a WebSocket client that has not completed pairing sends a command
- **THEN** the extension rejects the command and does not execute it against the page

### Requirement: Command and result message contract
Commands and results exchanged over the channel SHALL carry a correlation identifier, a command name, a parameters object, and (for results) an execution outcome, so that each result can be matched to the command that produced it.

#### Scenario: Result correlates to command
- **WHEN** the extension finishes executing a command
- **THEN** it returns a result containing the same correlation identifier as the originating command and an execution outcome

#### Scenario: Unknown command name
- **WHEN** the extension receives a command whose name it does not recognize
- **THEN** it returns a result with an "unknown command" outcome and does not modify the page

### Requirement: Server tracks connection state
The control server SHALL track whether an extension is currently connected and paired, and SHALL NOT dispatch commands when no paired extension is available.

#### Scenario: Dispatch with no connected extension
- **WHEN** a command is requested while no paired extension is connected
- **THEN** the server reports that no executor is available and does not queue the command for silent loss