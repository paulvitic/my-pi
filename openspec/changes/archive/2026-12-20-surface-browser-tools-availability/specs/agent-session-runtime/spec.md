# Spec Delta

## ADDED Requirements

### Requirement: Browser-tool availability is reported at startup
The service SHALL determine, when a conversation starts, whether the browser tools became available. If they did not, it SHALL make that known without waiting for a first message: it SHALL log a message to the console and SHALL expose the status so the chat page can show a notice. When the cause is that the browser-control port is already in use, the message SHALL name the port and say that another browser-control or connection-manager process is probably running.

#### Scenario: Port already in use
- **WHEN** the browser-control port is held by another process as the service starts
- **THEN** the console message names the port and the likely cause, and the chat page shows that browser tools are unavailable before any message is sent

#### Scenario: Tools available
- **WHEN** the browser-control server connects normally
- **THEN** no unavailability notice is shown

### Requirement: Agent instructions reflect tool availability
When the browser tools are unavailable for a conversation, the agent's instructions for that conversation SHALL state that the browser tools are not available now. The agent SHALL NOT present its listed capabilities as usable, and SHALL tell the user plainly that it cannot use their browser at the moment.

#### Scenario: Tools down
- **WHEN** a user asks the agent to open or read a page and the tools are unavailable
- **THEN** the agent says it cannot use the browser right now and does not describe page contents

#### Scenario: Tools up
- **WHEN** the tools are available
- **THEN** the instructions contain no unavailability statement
