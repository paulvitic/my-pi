# extension-command-channel Specification

## Purpose

Defines the WebSocket control channel between the local control server and the browser extension: how the extension connects and pairs with a server instance, and the command/result message contract exchanged over that connection.

## Requirements

### Requirement: Extension connects to the control server
The browser extension SHALL establish a WebSocket connection to the local control server only when the user explicitly initiates the connection. The extension SHALL NOT auto-connect on install, startup, or service worker restart. Once connected, the extension SHALL remain connected for the duration of the session and SHALL reconnect automatically if the connection drops unexpectedly, resuming until the user explicitly disconnects.

#### Scenario: User initiates connection
- **WHEN** the user enters a valid pairing code and clicks Connect in the extension popup
- **THEN** the extension opens a WebSocket connection to the control server

#### Scenario: No auto-connect on startup
- **WHEN** the extension is installed or the service worker starts
- **THEN** no WebSocket connection is opened until the user explicitly initiates one

#### Scenario: Connection drop and reconnect
- **WHEN** an established WebSocket connection is closed unexpectedly (not by user action)
- **THEN** the extension attempts to reconnect and marks itself disconnected until the connection is re-established

#### Scenario: User disconnects
- **WHEN** the user clicks Disconnect in the extension popup while connected
- **THEN** the extension closes the WebSocket, stops automatic reconnection, and returns to the pre-connection state

### Requirement: Extension pairing with a server instance
The extension SHALL only accept and act on commands from a server instance it has been paired with, using a server-generated pairing code that the user enters manually. The pairing code SHALL be generated fresh at each server startup and SHALL NOT be hardcoded or predictable.

#### Scenario: Pairing succeeds
- **WHEN** the extension sends a pair message containing the correct server-generated code
- **THEN** the server acknowledges with a success pairing response and subsequent commands from that server are accepted

#### Scenario: Pairing fails with wrong code
- **WHEN** the extension sends a pair message containing an incorrect code
- **THEN** the server rejects the pairing and the extension displays an error allowing the user to retry

#### Scenario: Unpaired server rejected
- **WHEN** a WebSocket client that has not completed pairing sends a command
- **THEN** the extension rejects the command and does not execute it against the page

### Requirement: Server generates a pairing code at startup
The control server SHALL generate a random pairing code at startup and display it in its output so the user can enter it into the extension. The code SHALL be unique per server session and SHALL NOT be reused across restarts.

#### Scenario: Server starts and displays code
- **WHEN** the control server starts
- **THEN** it generates a random code, logs it to the console, and waits for the extension to present that code

#### Scenario: Code is invalid after restart
- **WHEN** the server is restarted
- **THEN** a new code is generated and the previous code is no longer valid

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

### Requirement: Channel supports proposal message types
The control channel SHALL support additional message types for the approval flow: `propose` (server to extension, carrying an action awaiting user decision), `approval-response` (extension to server, carrying the user's accept or reject decision), and `execute` (server to extension, carrying an approved action to run). These messages SHALL use the same correlation identifier convention as existing command and result messages.

#### Scenario: Proposal flows over the channel
- **WHEN** the server sends a `propose` message
- **THEN** the paired extension receives it and holds the action pending user decision without executing it

#### Scenario: Decision flows back over the channel
- **WHEN** the user decides on a proposal
- **THEN** the extension sends an `approval-response` message carrying the same correlation identifier and the decision

#### Scenario: Approved action executes over the channel
- **WHEN** the server receives an acceptance for a proposal
- **THEN** it may send an `execute` message with the same correlation identifier, and the extension runs the action against the bridged tab

### Requirement: Existing command contract is preserved
The addition of proposal message types SHALL NOT change the behavior of existing `command` and `result` messages. Direct commands SHALL continue to work as before during the transition period.

#### Scenario: Direct command unaffected by proposals
- **WHEN** the server dispatches a direct `command` while no proposals are pending
- **THEN** the extension executes it exactly as it did before the approval flow was introduced

### Requirement: Port-in-use start failure is reported plainly
When the connection-manager cannot listen because its port is already in use, it SHALL exit with a single plain-language message that names the port and says that another instance is probably running. It SHALL NOT print an unhandled error stack trace.

#### Scenario: Second instance started
- **WHEN** a second connection-manager is started while the port is held
- **THEN** it prints one message naming the port and the likely cause and exits with a non-zero status
