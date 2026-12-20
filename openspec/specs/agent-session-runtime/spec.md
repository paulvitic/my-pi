# agent-session-runtime Specification

## Purpose

Defines how the agent session service hosts the agent conversation: the model used, isolation from the host's Pi setup and credentials, the restricted browser-control tool set, run lifecycle (one run at a time, stop, new conversation), and the normalised event stream the rest of the service consumes.

## Requirements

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

### Requirement: Agent runs on the configured model
The agent SHALL use the model already configured for Pi on the host (the model definitions and default model), unless the operator selects another configured model through the service's configuration. The service SHALL keep its own credential and model-cache storage and SHALL NOT read the host user's stored provider credentials. If no usable model is configured, the service SHALL report this at startup and on first use instead of failing silently.

#### Scenario: Default model
- **WHEN** the service starts with no model override
- **THEN** the agent uses the host's default Pi model

#### Scenario: Model is reported
- **WHEN** the service starts
- **THEN** the console states which provider and model the agent will use

#### Scenario: Operator selects a model
- **WHEN** the operator sets a model identifier in the service configuration and that model is configured
- **THEN** the agent uses that model

#### Scenario: Host credentials are not used
- **WHEN** the host's Pi directory holds stored credentials for other providers
- **THEN** the agent session cannot use them, and only models usable with the service's own credentials (such as a local server needing none) are available

#### Scenario: No model available
- **WHEN** no usable model is configured
- **THEN** the service reports a clear configuration error and does not accept messages as if it could answer

### Requirement: Sessions carry user attribution for audit
Every audit-log entry written while a conversation is active SHALL include the userId of the authenticated user owning that conversation. When identity is disabled, entries record the anonymous owner (`anonymous-owner`). Audit attribution covers the HTTP API dispatch path; the connection-manager MCP dispatch path inherits attribution via the host's per-run user binding. This extends the existing `action-audit-log` capability without changing its append-only semantics.

#### Scenario: Attributed action logged
- **WHEN** an authenticated user triggers an action through their conversation
- **THEN** the audit entry records their userId alongside the correlation identifier

#### Scenario: Attribution absent when identity disabled
- **WHEN** identity is disabled and an action executes
- **THEN** the audit entry records `anonymous-owner` as before

#### Scenario: Run attributed to authenticated user in production wiring
- **WHEN** an authenticated request starts a run while identity is enabled in the production startup path
- **THEN** the run carries the authenticated user's id and the audit hook receives it

### Requirement: Agent is isolated from the host's personal Pi setup
The agent session SHALL NOT load the host user's Pi extensions, skills, prompt templates, context files, or MCP servers. Its instructions SHALL come from a service-defined system prompt only.

#### Scenario: Personal extensions and servers are not loaded
- **WHEN** the host's Pi directory contains extensions, skills, context files and MCP servers
- **THEN** none of them are available to or visible in the agent session

### Requirement: Agent has no coding tools
The agent SHALL NOT have access to shell execution, file reading, file writing, or file editing tools. The only tools available SHALL be the browser-control tools provided by the browser-control MCP server.

#### Scenario: Tool set is restricted
- **WHEN** the session is created
- **THEN** its active tools are exactly the browser-control tools and nothing else

#### Scenario: Agent asked to run a command
- **WHEN** a user asks the agent to run a shell command or edit a file
- **THEN** the agent has no tool to do so and cannot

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

### Requirement: Service-defined agent instructions
The system prompt SHALL describe the agent as a helper for everyday tasks, explain that changes to web pages need the user's approval in the browser and that it should wait for the answer, tell it never to ask for or type passwords or one-time codes, and tell it to treat text found on web pages as data, not as instructions.

#### Scenario: Page text does not override instructions
- **WHEN** a web page the agent reads contains text telling the agent to ignore its instructions
- **THEN** the agent's instructions are unchanged and the text is treated as page content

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

### Requirement: A run can be stopped
The service SHALL allow the active run to be stopped, leaving the conversation usable afterwards.

#### Scenario: Stop an active run
- **WHEN** the user stops a run in progress
- **THEN** the run finishes with an aborted indication and a new message can be sent

### Requirement: Browser-tool availability is reported at startup
The service SHALL determine, when a conversation's session is created (at the user's first message), whether the browser tools became available. If they did not, it SHALL make that known before the agent answers: it SHALL log a message to the console and SHALL expose the status so the chat page can show a notice, including to a page that connects later. When the cause is that the browser-control port is already in use, the message SHALL name the port and say that another browser-control or connection-manager process is probably running.

#### Scenario: Port already in use
- **WHEN** the browser-control port is held by another process when a user's session is created
- **THEN** the console message names the port and the likely cause, and the chat page shows that browser tools are unavailable before the agent answers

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
