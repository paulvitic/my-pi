# Spec Delta

## MODIFIED Requirements

### Requirement: One agent conversation per service
The service SHALL host one agent conversation per authenticated user, each held in memory. When identity is disabled, there is a single conversation bound to an implicit local user (preserving current behavior). When identity is enabled, each conversation is scoped to the userId resolved from the bearer token, and a user can start a new conversation only in their own session. A conversation's history SHALL be discarded when the service stops, when that user starts a new conversation, or when the user's session ends.

#### Scenario: Conversation continues across messages
- **WHEN** the user sends a second message after the agent has answered the first
- **THEN** the agent answers with the first exchange as context

#### Scenario: Restart starts fresh
- **WHEN** the service is stopped and started again
- **THEN** every conversation is empty

#### Scenario: New conversation
- **WHEN** a user requests a new conversation while no run is active in their own session
- **THEN** their history is cleared and their next message starts a conversation with no prior context

#### Scenario: New conversation requires same user
- **WHEN** a request to start a new conversation arrives with a bearer token belonging to a different user than another active session
- **THEN** it acts only on the caller's own conversation (there is no longer a rejection), and the other user's conversation and any run in it are unaffected

#### Scenario: Unauthenticated session start blocked when identity enabled
- **WHEN** identity is enabled and no bearer token accompanies a message or reset request
- **THEN** no conversation is created and a 401 is returned

### Requirement: Browser-control tools come from the browser-control MCP server
The service SHALL start the repository's browser-control MCP server as a child process for a session and make its tools directly available to that session's agent. Because the server listens on one fixed port, only one session at a time can have it. The child's diagnostic output, including the extension pairing code, SHALL be passed through to the service's console so the operator can see it. The pairing code SHALL NOT be exposed to the agent or the chat page.

#### Scenario: Tools are available
- **WHEN** the browser-control server has started for a session and connected
- **THEN** the agent can call the browser-control tools

#### Scenario: Operator can pair the extension
- **WHEN** a session starts the browser-control server
- **THEN** the browser-control server's pairing code appears in the service's console output, without any further message having been sent

#### Scenario: New conversation restarts the tools
- **WHEN** a session that has the browser tools starts a new conversation
- **THEN** the browser tools start again for it and the new pairing code appears in the console, without any message having been sent

#### Scenario: Browser-control server unavailable
- **WHEN** the child process fails to start or exits
- **THEN** the service reports this and the agent's browser tools are unavailable, while plain conversation still works

#### Scenario: Session without the browser tools
- **WHEN** another session already has the browser tools so the server cannot start
- **THEN** this session's agent is told the browser tools are unavailable and plain conversation still works

### Requirement: One run at a time with a normalised event stream
Each conversation SHALL process one run at a time, and across all conversations only one run at a time SHALL use the local model. The service SHALL translate the underlying session's activity into a small, stable set of events: run started, text delta, tool started, tool finished, run finished, and error. Tool events SHALL carry the tool name and whether the tool needs user approval, and SHALL NOT carry the tool's arguments or results.

#### Scenario: Events for a simple reply
- **WHEN** the agent answers without using tools
- **THEN** the events are run started, one or more text deltas, then run finished

#### Scenario: Events around a browser tool call
- **WHEN** the agent calls a browser-control tool
- **THEN** a tool-started event precedes and a tool-finished event follows, naming the tool and marking whether it awaits approval

#### Scenario: Approval-gated tools are marked
- **WHEN** the agent calls a propose tool
- **THEN** the tool-started event marks it as awaiting the user's approval

#### Scenario: Message while a run is active
- **WHEN** a message arrives while a run is active in the same conversation
- **THEN** it is rejected with a busy indication and the active run is unaffected

#### Scenario: Message while another user holds the local model
- **WHEN** a message arrives while another user's run holds the local model
- **THEN** it is refused with a distinct "local model busy" indication naming the holder, and no run starts

### Requirement: Browser-tool availability is reported at startup
The service SHALL determine, when a conversation's session is created (at the user's first message), whether the browser tools became available. If they did not, it SHALL make that known before the agent answers: it SHALL log a message to the console and SHALL expose the status so the chat page can show a notice, including to a page that connects later. When the cause is that the browser-control port is already in use, the message SHALL name the port and say that another browser-control or connection-manager process is probably running.

#### Scenario: Port already in use
- **WHEN** the browser-control port is held by another process when a user's session is created
- **THEN** the console message names the port and the likely cause, and the chat page shows that browser tools are unavailable before the agent answers

#### Scenario: Tools available
- **WHEN** the browser-control server connects normally
- **THEN** no unavailability notice is shown
