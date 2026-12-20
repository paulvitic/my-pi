# Spec Delta

## MODIFIED Requirements

### Requirement: Browser-control tools come from the browser-control MCP server
The service SHALL obtain a browser-control session for the user from the connection manager when the user's conversation needs browser control, and SHALL make the session's browser-control tools directly available to that user's agent over HTTP with the session's token. The service SHALL NOT start a browser-control process of its own. The pairing code SHALL be shown only to the session's owner in the chat page, and SHALL NOT be exposed to the agent, the conversation history, or the service console.

#### Scenario: Tools are available
- **WHEN** the user's browser-control session exists, is paired and the connection manager is reachable
- **THEN** the agent can call the browser-control tools through that session

#### Scenario: Operator can pair the extension
- **WHEN** a user's conversation needs browser control
- **THEN** the chat page shows that user's pairing code and the session's state (the code is not printed on the console)

#### Scenario: New conversation restarts the tools
- **WHEN** a user starts a new conversation
- **THEN** their browser-control session and pairing are unchanged and no new code is needed

#### Scenario: Browser-control server unavailable
- **WHEN** the connection manager cannot be reached
- **THEN** the service reports this, the agent's browser tools are unavailable, and plain conversation still works

#### Scenario: Session without the browser tools
- **WHEN** a user's browser-control session is not yet paired, or its extension is disconnected
- **THEN** the agent is told the browser is not connected, the chat page says so, and plain conversation still works

#### Scenario: Several users at once
- **WHEN** several users' conversations use browser control at the same time
- **THEN** each has their own session and tools, with no waiting for another user
